import { existsSync, readFileSync } from 'node:fs';
import { inflateSync } from 'node:zlib';
import { decodeImagePixels, type DecodedImagePixels } from './DecodedImageVisibility.js';
import { luminanceFromRgb8 } from './LuminanceVerdict.js';

export interface RenderedIntricacyMeasure {
  readonly width: number;
  readonly height: number;
  readonly fineEdgeDensity: number;
  readonly activeMacroZones: number;
  readonly uniformFlatBlocks?: number;
  readonly tonalBandCount: number;
  readonly chromaticClusters: number;
  readonly sharpnessRatio?: number;
  readonly softGradDensity?: number;
  readonly temporalStructuralDelta?: number;
  readonly temporalPixelDelta?: number;
  readonly intricacyScore: number;
}

const PNG_SIGNATURE = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
const ANIMATED_INTRICACY_DOMAINS: ReadonlySet<string> = new Set([
  'p5', 'three', 'shader', 'glsl', 'hydra', 'html', 'freeform', 'custom', 'meta', 'kinetic', 'hyperframes', 'cinema', 'nbe',
]);

function paethPredictor(a: number, b: number, c: number): number {
  const p = a + b - c;
  const pa = Math.abs(p - a);
  const pb = Math.abs(p - b);
  const pc = Math.abs(p - c);
  if (pa <= pb && pa <= pc) return a;
  if (pb <= pc) return b;
  return c;
}

const MAX_PNG_DIM = 4096;
const MAX_PNG_PIXELS = 8_500_000;
/** Pure-Node synchronous decoder for non-interlaced 8-bit RGB/RGBA PNGs (used by sync RevisionBrief). */
export function decodePngSync(buffer: Buffer): DecodedImagePixels | null {
  try {
    if (buffer.length < 33 || !buffer.subarray(0, 8).equals(PNG_SIGNATURE)) return null;
    let offset = 8;
    let width = 0;
    let height = 0;
    let bitDepth = 0;
    let colorType = 0;
    let interlace = 0;
    const idatChunks: Buffer[] = [];
    while (offset + 8 <= buffer.length) {
      const length = buffer.readUInt32BE(offset);
      const type = buffer.toString('ascii', offset + 4, offset + 8);
      const dataStart = offset + 8;
      const dataEnd = dataStart + length;
      if (dataEnd + 4 > buffer.length) return null;
      if (type === 'IHDR' && length >= 13) {
        width = buffer.readUInt32BE(dataStart);
        height = buffer.readUInt32BE(dataStart + 4);
        bitDepth = buffer[dataStart + 8]!;
        colorType = buffer[dataStart + 9]!;
        interlace = buffer[dataStart + 12]!;
      } else if (type === 'IDAT') {
        idatChunks.push(buffer.subarray(dataStart, dataEnd));
      } else if (type === 'IEND') {
        break;
      }
      offset = dataEnd + 4;
    }
    if (width <= 0 || height <= 0 || width > MAX_PNG_DIM || height > MAX_PNG_DIM || width * height > MAX_PNG_PIXELS || bitDepth !== 8 || interlace !== 0) return null;
    if (colorType !== 2 && colorType !== 6) return null;
    if (idatChunks.length === 0) return null;
    const bpp = colorType === 6 ? 4 : 3;
    const stride = width * bpp;
    const expectedLen = height * (stride + 1);
    const inflated = inflateSync(Buffer.concat(idatChunks), { maxOutputLength: expectedLen });
    if (inflated.length < expectedLen) return null;

    const recon = new Uint8Array(height * stride);
    for (let y = 0; y < height; y++) {
      const filter = inflated[y * (stride + 1)]!;
      if (filter > 4) return null;
      const srcRow = y * (stride + 1) + 1;
      const dstRow = y * stride;
      const prevRow = (y - 1) * stride;
      for (let x = 0; x < stride; x++) {
        const raw = inflated[srcRow + x]!;
        const a = x >= bpp ? recon[dstRow + x - bpp]! : 0;
        const b = y > 0 ? recon[prevRow + x]! : 0;
        const c = (y > 0 && x >= bpp) ? recon[prevRow + x - bpp]! : 0;
        let val = raw;
        if (filter === 1) val = (raw + a) & 0xff;
        else if (filter === 2) val = (raw + b) & 0xff;
        else if (filter === 3) val = (raw + ((a + b) >> 1)) & 0xff;
        else if (filter === 4) val = (raw + paethPredictor(a, b, c)) & 0xff;
        recon[dstRow + x] = val;
      }
    }

    if (colorType === 6) return { width, height, data: recon };
    const rgba = new Uint8Array(width * height * 4);
    for (let i = 0, j = 0; i < recon.length; i += 3, j += 4) {
      rgba[j] = recon[i]!;
      rgba[j + 1] = recon[i + 1]!;
      rgba[j + 2] = recon[i + 2]!;
      rgba[j + 3] = 255;
    }
    return { width, height, data: rgba };
  } catch {
    return null;
  }
}

function rgbHueBucket(r: number, g: number, b: number): number {
  const max = Math.max(r, g, b);
  const min = Math.min(r, g, b);
  const delta = max - min;
  if (delta / 255 < 0.12) return -1;
  let h = 0;
  if (max === r) h = ((g - b) / delta) % 6;
  else if (max === g) h = (b - r) / delta + 2;
  else h = (r - g) / delta + 4;
  const deg = (h * 60 + 360) % 360;
  return Math.min(11, Math.floor(deg / 30));
}

function macroBlockStats(decoded: DecodedImagePixels, step: number): { means: Float64Array; stds: Float64Array } {
  const sums = new Float64Array(16);
  const sqs = new Float64Array(16);
  const counts = new Float64Array(16);
  const { width, height, data } = decoded;
  for (let y = 0; y < height; y += step) {
    const gy = Math.min(3, Math.floor((y / height) * 4));
    for (let x = 0; x < width; x += step) {
      const gx = Math.min(3, Math.floor((x / width) * 4));
      const idx = (y * width + x) * 4;
      const lum = luminanceFromRgb8(data[idx]!, data[idx + 1]!, data[idx + 2]!);
      const cell = gy * 4 + gx;
      sums[cell] += lum;
      sqs[cell] += lum * lum;
      counts[cell] += 1;
    }
  }
  const means = new Float64Array(16);
  const stds = new Float64Array(16);
  for (let i = 0; i < 16; i++) {
    const n = counts[i]!;
    if (n <= 0) continue;
    const mean = sums[i]! / n;
    means[i] = mean;
    stds[i] = Math.sqrt(Math.max(0, sqs[i]! / n - mean * mean));
  }
  return { means, stds };
}

export function analyzePixelsForIntricacy(early: DecodedImagePixels, late?: DecodedImagePixels): RenderedIntricacyMeasure {
  const { width, height, data } = early;
  const step = Math.max(1, Math.floor(Math.sqrt((width * height) / 16384)));
  const cols = Math.ceil(width / step);
  const rows = Math.ceil(height / step);
  const lumGrid = new Float32Array(cols * rows);
  const tonalBins = new Uint32Array(16);
  const hueBins = new Uint32Array(12);
  let total = 0;
  let lumSum = 0;

  for (let r = 0; r < rows; r++) {
    const y = r * step;
    for (let c = 0; c < cols; c++) {
      const x = c * step;
      const idx = (y * width + x) * 4;
      const rr = data[idx]!;
      const gg = data[idx + 1]!;
      const bb = data[idx + 2]!;
      const lum = luminanceFromRgb8(rr, gg, bb);
      lumGrid[r * cols + c] = lum;
      lumSum += lum;
      tonalBins[Math.min(15, Math.floor(lum * 16))] += 1;
      const hb = rgbHueBucket(rr, gg, bb);
      if (hb >= 0) hueBins[hb] += 1;
      total += 1;
    }
  }

  let edgeHits = 0;
  let softGradHits = 0;
  let edgeSamples = 0;
  let lapSumOnGrad = 0;
  let gradSumOnGrad = 0;
  let gradCount = 0;
  for (let r = 1; r < rows - 1; r++) {
    for (let c = 1; c < cols - 1; c++) {
      const idx = r * cols + c;
      const cur = lumGrid[idx]!;
      const left = lumGrid[idx - 1]!;
      const right = lumGrid[idx + 1]!;
      const up = lumGrid[idx - cols]!;
      const down = lumGrid[idx + cols]!;
      const dx = Math.abs(right - cur);
      const dy = Math.abs(down - cur);
      const gMag = Math.max(dx, dy);
      if (gMag >= 0.08) edgeHits += 1;
      if (gMag >= 0.015) {
        softGradHits += 1;
        const lap = Math.abs(4 * cur - left - right - up - down);
        lapSumOnGrad += lap;
        gradSumOnGrad += gMag;
        gradCount += 1;
      }
      edgeSamples += 1;
    }
  }
  const sharpnessRatio = gradCount > 0 ? lapSumOnGrad / (gradSumOnGrad + 1e-5) : 0;
  const softGradDensity = edgeSamples > 0 ? softGradHits / edgeSamples : 0;

  const globalMean = total > 0 ? lumSum / total : 0;
  const earlyBlocks = macroBlockStats(early, step);
  let activeMacroZones = 0;
  let uniformFlatBlocks = 0;
  for (let i = 0; i < 16; i++) {
    const std = earlyBlocks.stds[i]!;
    if (std < 0.010) uniformFlatBlocks += 1;
    if (std >= 0.032 || (std >= 0.012 && Math.abs(earlyBlocks.means[i]! - globalMean) >= 0.14)) {
      activeMacroZones += 1;
    }
  }

  const shareFloor = Math.max(1, total * 0.015);
  let tonalBandCount = 0;
  for (let i = 0; i < 16; i++) if (tonalBins[i]! >= shareFloor) tonalBandCount += 1;
  let chromaticClusters = 0;
  for (let i = 0; i < 12; i++) if (hueBins[i]! >= shareFloor) chromaticClusters += 1;

  let temporalStructuralDelta: number | undefined;
  let temporalPixelDelta: number | undefined;
  if (late && late.width === width && late.height === height && late.data.length === data.length) {
    const lateBlocks = macroBlockStats(late, step);
    let blockDiff = 0;
    for (let i = 0; i < 16; i++) blockDiff += Math.abs(lateBlocks.means[i]! - earlyBlocks.means[i]!);
    temporalStructuralDelta = Math.round((blockDiff / 16) * 10000) / 10000;
    let moved = 0;
    let compared = 0;
    for (let y = 0; y < height; y += step) {
      for (let x = 0; x < width; x += step) {
        const idx = (y * width + x) * 4;
        const l0 = luminanceFromRgb8(data[idx]!, data[idx + 1]!, data[idx + 2]!);
        const l1 = luminanceFromRgb8(late.data[idx]!, late.data[idx + 1]!, late.data[idx + 2]!);
        if (Math.abs(l1 - l0) >= 0.05) moved += 1;
        compared += 1;
      }
    }
    temporalPixelDelta = compared > 0 ? Math.round((moved / compared) * 10000) / 10000 : 0;
  }

  const fineEdgeDensity = edgeSamples > 0 ? Math.round((edgeHits / edgeSamples) * 10000) / 10000 : 0;
  const edgeScore = Math.min(1, fineEdgeDensity / 0.14);
  const zoneScore = Math.min(1, activeMacroZones / 12);
  const bandScore = Math.min(1, tonalBandCount / 8);
  const chromaScore = Math.min(1, chromaticClusters / 4);
  let rawIntricacy = edgeScore * 0.3 + zoneScore * 0.25 + bandScore * 0.25 + chromaScore * 0.2;
  // Detect Gaussian/low-pass blurry blobs: strong smooth gradients yet starved Laplacian crispness.
  const isBlurryField = width >= 240 && height >= 240 && softGradDensity > 0.15 && sharpnessRatio < 0.72;
  if (isBlurryField) {
    rawIntricacy = Math.min(rawIntricacy, 0.48);
  }
  // Reject flat minimalist slabs: mostly uniform blocks with minimal geometric edge density.
  const isMostlyFlatSlab = width >= 240 && height >= 240 && uniformFlatBlocks >= 10 && fineEdgeDensity < 0.022;
  if (isMostlyFlatSlab) {
    rawIntricacy = Math.min(rawIntricacy, 0.46);
  }
  const intricacyScore = Math.round(rawIntricacy * 1000) / 1000;

  return {
    width,
    height,
    fineEdgeDensity,
    activeMacroZones,
    uniformFlatBlocks,
    tonalBandCount,
    chromaticClusters,
    sharpnessRatio: Math.round(sharpnessRatio * 1000) / 1000,
    softGradDensity: Math.round(softGradDensity * 10000) / 10000,
    ...(temporalStructuralDelta !== undefined ? { temporalStructuralDelta } : {}),
    ...(temporalPixelDelta !== undefined ? { temporalPixelDelta } : {}),
    intricacyScore,
  };
}

export async function measureRenderedIntricacy(
  earlyBuffer: Buffer,
  lateBuffer?: Buffer,
): Promise<RenderedIntricacyMeasure | null> {
  try {
    const early = await decodeImagePixels(earlyBuffer);
    if (early.width <= 0 || early.height <= 0) return null;
    const late = lateBuffer && lateBuffer.length > 0 ? await decodeImagePixels(lateBuffer).catch(() => undefined) : undefined;
    return analyzePixelsForIntricacy(early, late);
  } catch {
    return null;
  }
}

export function measureRenderedIntricacySyncFromFiles(framePaths: readonly string[]): RenderedIntricacyMeasure | null {
  if (!framePaths.length) return null;
  try {
    const existing = framePaths.filter((p) => existsSync(p));
    if (!existing.length) return null;
    const early = decodePngSync(readFileSync(existing[0]!));
    if (!early) return null;
    const late = existing[1] ? decodePngSync(readFileSync(existing[1])) ?? undefined : undefined;
    return analyzePixelsForIntricacy(early, late);
  } catch {
    return null;
  }
}

export function formatRenderedIntricacyFacts(measure: RenderedIntricacyMeasure, _domain?: string): string {
  const parts = [
    `edge detail ${(measure.fineEdgeDensity * 100).toFixed(1)}%`,
    `${measure.activeMacroZones}/16 active zones`,
    `${measure.tonalBandCount}/16 tonal bands`,
    `${measure.chromaticClusters} hue cluster(s)`,
    `score ${measure.intricacyScore.toFixed(2)}`,
  ];
  if (measure.temporalStructuralDelta !== undefined) {
    parts.push(`early->late block shift ${(measure.temporalStructuralDelta * 100).toFixed(2)}%`);
  }
  return parts.join(', ');
}

export function renderedIntricacyProblem(domain: string, measure: RenderedIntricacyMeasure | null): string | null {
  if (!measure || measure.width < 240 || measure.height < 240) return null;
  if (measure.tonalBandCount < 2 && measure.fineEdgeDensity < 0.004) {
    return `your rendered frame is visually barren (${formatRenderedIntricacyFacts(measure, domain)}): it shows almost no geometric structure or tonal separation. Add layered Macro silhouette, Meso structural rhythm, and Micro detail across the frame.`;
  }
  if ((measure.softGradDensity ?? 0) > 0.15 && (measure.sharpnessRatio ?? 1) < 0.72) {
    return `your rendered frame reads as soft low-pass blurred gradients (sharpness ratio ${(measure.sharpnessRatio ?? 0).toFixed(2)} < 0.72, ${formatRenderedIntricacyFacts(measure, domain)}). Sharpen edges into crisp filaments, contour ribs, or geometric articulation.`;
  }
  if ((measure.uniformFlatBlocks ?? 0) >= 10 && measure.fineEdgeDensity < 0.022) {
    return `your rendered frame leaves too much of the canvas as unarticulated flat fill (${formatRenderedIntricacyFacts(measure, domain)}). Layer Meso structural subdivisions (calibrated rings/ticks, contour ribs, section hatching, streamlines, or small-multiple axes) and Micro surface detail while keeping one intentional margin.`;
  }
  if (
    ANIMATED_INTRICACY_DOMAINS.has(domain)
    && measure.temporalStructuralDelta !== undefined
    && measure.temporalStructuralDelta < 0.0015
    && (measure.temporalPixelDelta ?? 0) < 0.003
  ) {
    return `your animation barely moves structurally between early and late frames (${formatRenderedIntricacyFacts(measure, domain)}). Drive visible multi-rate composition change across time — not tiny imperceptible shimmer.`;
  }
  return null;
}
