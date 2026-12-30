import type { DecodedImagePixels } from './DecodedImageVisibility.js';
export interface FrameCoverageMeasure {
  coverageShare: number;
  boundsCoverageShare: number;
  backgroundRgb: readonly [number, number, number];
  sparse: boolean;
  borderTouchShare: number;
  edgeClipped: boolean;
  occupiedQuadrants: number;
  quadrantImbalance: boolean;
}
export const FRAME_COVERAGE_MIN_DIMENSION = 32;
export const FRAME_COVERAGE_COLOR_DISTANCE = 28;
export const SPARSE_COVERAGE_MIN_SHARE = 0.06;
export const EDGE_CLIP_MIN_BORDER_SHARE = 0.55;
const MAX_INTERIOR_SAMPLES = 20_000;
const MAX_BORDER_SAMPLES_PER_EDGE = 400;
const BIN_COUNT = 32_768;
const BIN_COUNTS = new Uint32Array(BIN_COUNT);
const BIN_SUM_R = new Uint32Array(BIN_COUNT);
const BIN_SUM_G = new Uint32Array(BIN_COUNT);
const BIN_SUM_B = new Uint32Array(BIN_COUNT);
const TOUCHED_BINS = new Uint16Array(BIN_COUNT);
function estimateModeColor(
  decoded: DecodedImagePixels,
  coords: Int32Array,
  coordCount: number,
): { rgb: [number, number, number]; total: number; modeShare: number } | undefined {
  const { width, data } = decoded;
  let total = 0;
  let touched = 0;
  for (let i = 0; i < coordCount; i += 2) {
    const x = coords[i]!;
    const y = coords[i + 1]!;
    const idx = (y * width + x) * 4;
    if ((data[idx + 3] ?? 255) <= 8) continue;
    const r = data[idx] ?? 0;
    const g = data[idx + 1] ?? 0;
    const b = data[idx + 2] ?? 0;
    const key = ((r >> 3) << 10) | ((g >> 3) << 5) | (b >> 3);
    total++;
    if (BIN_COUNTS[key] === 0) {
      TOUCHED_BINS[touched] = key;
      touched += 1;
    }
    BIN_COUNTS[key] += 1;
    BIN_SUM_R[key] += r;
    BIN_SUM_G[key] += g;
    BIN_SUM_B[key] += b;
  }
  if (total === 0) {
    for (let k = 0; k < touched; k += 1) {
      const key = TOUCHED_BINS[k]!;
      BIN_COUNTS[key] = 0; BIN_SUM_R[key] = 0; BIN_SUM_G[key] = 0; BIN_SUM_B[key] = 0;
    }
    return undefined;
  }
  let bestKey = 0;
  let bestCount = -1;
  for (let k = 0; k < touched; k += 1) {
    const key = TOUCHED_BINS[k]!;
    const count = BIN_COUNTS[key]!;
    if (count > bestCount) { bestCount = count; bestKey = key; }
  }
  const sumR = BIN_SUM_R[bestKey]!;
  const sumG = BIN_SUM_G[bestKey]!;
  const sumB = BIN_SUM_B[bestKey]!;
  for (let k = 0; k < touched; k += 1) {
    const key = TOUCHED_BINS[k]!;
    BIN_COUNTS[key] = 0; BIN_SUM_R[key] = 0; BIN_SUM_G[key] = 0; BIN_SUM_B[key] = 0;
  }
  if (bestCount <= 0) return undefined;
  return {
    rgb: [Math.round(sumR / bestCount), Math.round(sumG / bestCount), Math.round(sumB / bestCount)],
    total,
    modeShare: bestCount / total,
  };
}
function fillBorderCoords(x0: number, x1: number, y0: number, y1: number, stepX: number, stepY: number): { coords: Int32Array; count: number } {
  const horiz = Math.max(0, Math.ceil((x1 - x0 + 1) / stepX));
  const vert = y1 - y0 >= 2 ? Math.max(0, Math.ceil((y1 - y0 - 1) / stepY)) : 0;
  const coords = new Int32Array((horiz * 2 + vert * 2) * 2);
  let p = 0;
  for (let x = x0; x <= x1; x += stepX) {
    coords[p++] = x; coords[p++] = y0;
    coords[p++] = x; coords[p++] = y1;
  }
  for (let y = y0 + 1; y < y1; y += stepY) {
    coords[p++] = x0; coords[p++] = y;
    coords[p++] = x1; coords[p++] = y;
  }
  return { coords, count: p };
}
export function measureFrameCoverage(decoded: DecodedImagePixels): FrameCoverageMeasure | undefined {
  const { width, height, data } = decoded;
  const pixelCount = width * height;
  if (
    width < FRAME_COVERAGE_MIN_DIMENSION || height < FRAME_COVERAGE_MIN_DIMENSION || pixelCount <= 0 || data.length < pixelCount * 4
  ) { return undefined; }
  const borderStepX = Math.max(1, Math.floor(width / MAX_BORDER_SAMPLES_PER_EDGE));
  const borderStepY = Math.max(1, Math.floor(height / MAX_BORDER_SAMPLES_PER_EDGE));
  const { coords: borderCoords, count: borderCount } = fillBorderCoords(0, width - 1, 0, height - 1, borderStepX, borderStepY);
  let bgEstimate = estimateModeColor(decoded, borderCoords, borderCount);
  if (!bgEstimate) return undefined;
  // When border mode is weak (subject heavily touches edges), fall back to an interior-ring estimate
  if (bgEstimate.modeShare < 0.45) {
    const padX = Math.max(2, Math.floor(width * 0.12));
    const padY = Math.max(2, Math.floor(height * 0.12));
    const { coords: ringCoords, count: ringCount } = fillBorderCoords(padX, width - 1 - padX, padY, height - 1 - padY, borderStepX, borderStepY);
    const ringEstimate = estimateModeColor(decoded, ringCoords, ringCount);
    if (ringEstimate && ringEstimate.modeShare > bgEstimate.modeShare) bgEstimate = ringEstimate;
  }
  const [bgR, bgG, bgB] = bgEstimate.rgb;
  const distSqThreshold = FRAME_COVERAGE_COLOR_DISTANCE * FRAME_COVERAGE_COLOR_DISTANCE;
  let borderFg = 0;
  for (let i = 0; i < borderCount; i += 2) {
    const x = borderCoords[i]!;
    const y = borderCoords[i + 1]!;
    const idx = (y * width + x) * 4;
    if ((data[idx + 3] ?? 255) <= 8) continue;
    const dr = (data[idx] ?? 0) - bgR;
    const dg = (data[idx + 1] ?? 0) - bgG;
    const db = (data[idx + 2] ?? 0) - bgB;
    if (dr * dr + dg * dg + db * db >= distSqThreshold) borderFg++;
  }
  const borderTouchShare = bgEstimate.total > 0 ? borderFg / bgEstimate.total : 0;
  const strideX = Math.max(1, Math.floor(Math.sqrt((pixelCount / MAX_INTERIOR_SAMPLES) * (width / height))));
  const strideY = Math.max(1, Math.floor(Math.sqrt((pixelCount / MAX_INTERIOR_SAMPLES) * (height / width))));
  const halfW = width / 2;
  const halfH = height / 2;
  const quadFg = [0, 0, 0, 0];
  let opaqueSamples = 0;
  let foregroundSamples = 0;
  let minX = width;
  let maxX = -1;
  let minY = height;
  let maxY = -1;
  for (let y = 0; y < height; y += strideY) {
    const rowOffset = y * width;
    for (let x = 0; x < width; x += strideX) {
      const idx = (rowOffset + x) * 4;
      if ((data[idx + 3] ?? 255) <= 8) continue;
      opaqueSamples++;
      const dr = (data[idx] ?? 0) - bgR;
      const dg = (data[idx + 1] ?? 0) - bgG;
      const db = (data[idx + 2] ?? 0) - bgB;
      if (dr * dr + dg * dg + db * db >= distSqThreshold) {
        foregroundSamples++;
        quadFg[(x < halfW ? 0 : 1) + (y < halfH ? 0 : 2)]++;
        if (x < minX) minX = x;
        if (x > maxX) maxX = x;
        if (y < minY) minY = y;
        if (y > maxY) maxY = y;
      }
    }
  }
  if (opaqueSamples === 0) return undefined;
  const coverageShare = foregroundSamples / opaqueSamples;
  const boundsCoverageShare = foregroundSamples > 0 ? Math.min(1, (Math.min(width, maxX - minX + strideX) * Math.min(height, maxY - minY + strideY)) / pixelCount) : 0;
  const occupiedQuadrants = quadFg.filter((count) => count > 0).length;
  const maxQuad = Math.max(...quadFg);
  const quadrantImbalance = foregroundSamples > 0 && occupiedQuadrants <= 1 && maxQuad / foregroundSamples > 0.9;
  const edgeClipped = borderTouchShare >= EDGE_CLIP_MIN_BORDER_SHARE;
  return {
    coverageShare,
    boundsCoverageShare,
    backgroundRgb: [bgR, bgG, bgB],
    sparse: coverageShare < SPARSE_COVERAGE_MIN_SHARE,
    borderTouchShare,
    edgeClipped,
    occupiedQuadrants,
    quadrantImbalance,
  };
}
export function frameCoverageSummary(m: FrameCoverageMeasure): string {
  return `coverage=${(m.coverageShare * 100).toFixed(1)}%, bounds=${(m.boundsCoverageShare * 100).toFixed(1)}%, border=${(m.borderTouchShare * 100).toFixed(1)}%, quads=${m.occupiedQuadrants}/4, bg=rgb(${m.backgroundRgb.join(',')})`;
}
export function sparseFrameRepairAdvice(m: FrameCoverageMeasure) {
  return {
    issue: `Sparse frame coverage: visible subject covers only ${(m.coverageShare * 100).toFixed(1)}% of the canvas (${frameCoverageSummary(m)}), leaving most of the frame empty.`,
    fix: 'Scale up the composition and distribute primary and secondary visual elements across the full viewport so the subject fills the frame instead of floating as a small isolated cluster.',
    constraint: `Non-background visual content should cover at least ${(SPARSE_COVERAGE_MIN_SHARE * 100).toFixed(0)}% of the frame with intentional negative space rather than empty margin.`,
  };
}
