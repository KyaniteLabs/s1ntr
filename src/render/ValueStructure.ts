import type { DecodedImagePixels } from './DecodedImageVisibility.js';
export interface ValueStructureMeasure {
  lightP98: number;
  lightP02: number;
  lumaSpread: number;
  chromaP95: number;
  meanChroma: number;
  localContrast: number;
  muddyHueShare: number;
  accentShare: number;
  overmixed: boolean;
  muddyFrame: boolean;
}
export const OVERMIXED_MAX_LIGHT_P98 = 0.8;
export const OVERMIXED_MAX_CHROMA_P95 = 0.2;
export const OVERMIXED_MIN_MUDDY_HUE_SHARE = 0.3;
export const OVERMIXED_MIN_ACCENT_SHARE = 0.0005;
export const OVERMIXED_SCORE_CAP = 0.29;
export const MUDDY_FRAME_MAX_LUMA_SPREAD = 0.25;
export const MUDDY_FRAME_MAX_MEAN_CHROMA = 0.06;
export const MUDDY_FRAME_MAX_LOCAL_CONTRAST = 0.06;
const MAX_SAMPLES = 20_000;
function fmt(v: number | undefined): string {
  return typeof v === 'number' && Number.isFinite(v) ? v.toFixed(2) : 'n/a';
}
const SRGB_TO_LINEAR = new Float64Array(256);
for (let i = 0; i < 256; i += 1) {
  const v = i / 255;
  SRGB_TO_LINEAR[i] = v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4;
}
function percentile(sorted: Float64Array, q: number): number {
  if (sorted.length === 0) return 0;
  return sorted[Math.min(sorted.length - 1, Math.max(0, Math.round(q * (sorted.length - 1))))] ?? 0;
}
export function measureValueStructure(decoded: DecodedImagePixels): ValueStructureMeasure | undefined {
  const { width, height, data } = decoded;
  const pixelCount = width * height;
  if (pixelCount <= 0 || data.length < pixelCount * 4) return undefined;
  const strideX = Math.max(1, Math.floor(Math.sqrt((pixelCount / MAX_SAMPLES) * (width / height))));
  const strideY = Math.max(1, Math.floor(Math.sqrt((pixelCount / MAX_SAMPLES) * (height / width))));
  const gridW = Math.ceil(width / strideX);
  const gridH = Math.ceil(height / strideY);
  const maxCells = gridW * gridH;
  const gridL = new Float64Array(maxCells).fill(Number.NaN);
  const lights = new Float64Array(maxCells);
  const chromas = new Float64Array(maxCells);
  let sampleCount = 0;
  let chromaSum = 0;
  let hueWeight = 0;
  let muddyWeight = 0;
  let accentPixels = 0;
  let gy = 0;
  for (let y = 0; y < height; y += strideY, gy++) {
    const rowOffset = y * width;
    let gx = 0;
    for (let x = 0; x < width; x += strideX, gx++) {
      const i = (rowOffset + x) * 4;
      if ((data[i + 3] ?? 255) <= 8) continue;
      const r8 = data[i] ?? 0;
      const g8 = data[i + 1] ?? 0;
      const b8 = data[i + 2] ?? 0;
      const r = SRGB_TO_LINEAR[r8]!;
      const g = SRGB_TO_LINEAR[g8]!;
      const b = SRGB_TO_LINEAR[b8]!;
      const l = Math.cbrt(0.4122214708 * r + 0.5363325363 * g + 0.0514459929 * b);
      const m = Math.cbrt(0.2119034982 * r + 0.6806995451 * g + 0.1073969566 * b);
      const s = Math.cbrt(0.0883024619 * r + 0.2817188376 * g + 0.6299787005 * b);
      const light = 0.2104542553 * l + 0.793617785 * m - 0.0040720468 * s;
      const chroma = Math.hypot(1.9779984951 * l - 2.428592205 * m + 0.4505937099 * s, 0.0259040371 * l + 0.7827717662 * m - 0.808675766 * s,);
      lights[sampleCount] = light;
      chromas[sampleCount] = chroma;
      sampleCount += 1;
      chromaSum += chroma;
      gridL[gy * gridW + gx] = light;
      if (light >= OVERMIXED_MAX_LIGHT_P98 || chroma >= OVERMIXED_MAX_CHROMA_P95) accentPixels++;
      const mx = Math.max(r8, g8, b8) / 255;
      const d = mx - Math.min(r8, g8, b8) / 255;
      if (mx > 0) {
        const w = d;
        hueWeight += w;
        if (d > 0) {
          const rr = r8 / 255;
          const gg = g8 / 255;
          const bb = b8 / 255;
          const h = (mx === rr ? (((gg - bb) / d) % 6 + 6) % 6 : mx === gg ? (bb - rr) / d + 2 : (rr - gg) / d + 4) / 6;
          if (h >= 0.15 && h <= 0.55) muddyWeight += w;
        }
      }
    }
  }
  if (sampleCount === 0) return undefined;
  let contrastSum = 0;
  let contrastCount = 0;
  for (let y = 0; y < gridH; y++) {
    const rowOffset = y * gridW;
    for (let x = 0; x < gridW; x++) {
      const a = gridL[rowOffset + x] ?? Number.NaN;
      if (!Number.isFinite(a)) continue;
      if (x + 1 < gridW) {
        const b = gridL[rowOffset + x + 1] ?? Number.NaN;
        if (Number.isFinite(b)) {
          contrastSum += Math.abs(b - a);
          contrastCount++;
        }
      }
      if (y + 1 < gridH) {
        const b = gridL[rowOffset + gridW + x] ?? Number.NaN;
        if (Number.isFinite(b)) {
          contrastSum += Math.abs(b - a);
          contrastCount++;
        }
      }
    }
  }
  const sortedL = lights.subarray(0, sampleCount).sort();
  const sortedC = chromas.subarray(0, sampleCount).sort();
  const lightP98 = percentile(sortedL, 0.98);
  const lightP02 = percentile(sortedL, 0.02);
  const lumaSpread = percentile(sortedL, 0.95) - percentile(sortedL, 0.05);
  const chromaP95 = percentile(sortedC, 0.95);
  const meanChroma = chromaSum / sampleCount;
  const localContrast = contrastCount > 0 ? contrastSum / contrastCount : 0;
  const muddyHueShare = hueWeight > 1e-9 ? muddyWeight / hueWeight : 0;
  const accentShare = accentPixels / sampleCount;
  const meanSrgbChroma = hueWeight / sampleCount;
  const achromaticMidtoneCollapse = meanSrgbChroma < 0.03 && lightP02 >= 0.25 && lightP98 <= 0.65 && lightP98 - lightP02 < 0.18;
  const overmixed = accentShare < OVERMIXED_MIN_ACCENT_SHARE && lightP98 < OVERMIXED_MAX_LIGHT_P98 && chromaP95 < OVERMIXED_MAX_CHROMA_P95
    && (muddyHueShare >= OVERMIXED_MIN_MUDDY_HUE_SHARE || achromaticMidtoneCollapse);
  const muddyFrame = overmixed || (accentShare < OVERMIXED_MIN_ACCENT_SHARE && lightP98 < OVERMIXED_MAX_LIGHT_P98
    && lumaSpread < MUDDY_FRAME_MAX_LUMA_SPREAD && meanChroma < MUDDY_FRAME_MAX_MEAN_CHROMA && localContrast < MUDDY_FRAME_MAX_LOCAL_CONTRAST);
  return {
    lightP98,
    lightP02,
    lumaSpread,
    chromaP95,
    meanChroma,
    localContrast,
    muddyHueShare,
    accentShare,
    overmixed,
    muddyFrame,
  };
}
export function valueStructureSummary(m: ValueStructureMeasure): string {
  const base = `lightP98=${fmt(m.lightP98)}, lumaSpread=${fmt(m.lumaSpread)}, meanChroma=${fmt(m.meanChroma)}, chromaP95=${fmt(m.chromaP95)}, localContrast=${fmt(m.localContrast)}, muddyHue=${fmt(m.muddyHueShare)}`;
  return m.muddyFrame ? `${base}, muddy-frame` : base;
}
export function overmixedRepairAdvice(m: ValueStructureMeasure) {
  return {
    issue: `Overmixed / lost value structure: the frame has no real lightest light and no clean colour (${valueStructureSummary(m)}); every layer averaged into its neighbours.`,
    fix: 'Stop overworking: blend/modulate/feedback average toward grey, and .color() multipliers below 1 darken and desaturate. Fewer layers; one anchor at full strength (a real light, a clean saturated hue with its complement kept apart); separate shapes by value and keep edges crisp instead of re-blending them.',
    constraint: 'Keep the subject and composition; pick 2-3 intentional hues, a real darkest dark and lightest light, and one focal cluster.',
  };
}
