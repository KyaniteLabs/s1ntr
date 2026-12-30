import type { AestheticReport, AestheticViolation, ColorConstraints, DesignConstraints, PerceptualFrameInput, PerceptualMediaInput, } from '../types.js';
import type { LIRCodeToken } from '../../core/lir/types.js';
import type { VisualMappingParams } from '../../audio/types.js';
import { decodePngSync } from '../../render/RenderedIntricacy.js';
import { parseHexColor, rgbToOklch } from '../ColorTheoryEngine.js';
const NAMED_COLOR_HUES: Record<string, number> = { red: 0, orange: 30, yellow: 60, lime: 90, green: 120, teal: 160, cyan: 180, blue: 240, indigo: 260, violet: 280, purple: 300, magenta: 320, pink: 340, white: -1, black: -1, gray: -1, grey: -1, };
function extractHexColors(code: string): string[] {
  const re = /#([0-9a-fA-F]{3}|[0-9a-fA-F]{6}|[0-9a-fA-F]{8})\b/g;
  return [...code.matchAll(re)].map(m => m[0]);
}
function extractRgbColors(code: string): string[] {
  const re = /rgba?\s*\(\s*[\d.]+\s*,\s*[\d.]+\s*,\s*[\d.]+/gi;
  return [...code.matchAll(re)].map(m => m[0]);
}
function extractHslHues(code: string): number[] {
  const re = /hsla?\s*\(\s*([\d.]+)/gi;
  return [...code.matchAll(re)].map(m => parseFloat(m[1]));
}
function extractNamedColorHues(code: string): number[] {
  const hues: number[] = [];
  const namedPattern = new RegExp(
    `\\b(${Object.keys(NAMED_COLOR_HUES).join('|')})\\b`,
    'gi',
  );
  for (const match of code.matchAll(namedPattern)) {
    const name = match[1].toLowerCase();
    if (NAMED_COLOR_HUES[name] !== undefined) { hues.push(NAMED_COLOR_HUES[name]); }
  }
  return hues;
}
function extractExtendedCodeHues(code: string): number[] {
  const hues: number[] = [];
  for (const m of code.matchAll(/\b0x([0-9a-fA-F]{6})\b/g)) {
    hues.push(hexToHue(`#${m[1]}`));
  }
  for (const m of code.matchAll(/\boklch\(\s*[\d.]+\s+[\d.]+\s+([\d.]+)/gi)) {
    const h = parseFloat(m[1]);
    if (Number.isFinite(h)) hues.push(((h % 360) + 360) % 360);
  }
  for (const m of code.matchAll(/\bvec3\s*\(\s*([\d.]+)\s*,\s*([\d.]+)\s*,\s*([\d.]+)\s*\)/g)) {
    const r = parseFloat(m[1]);
    const g = parseFloat(m[2]);
    const b = parseFloat(m[3]);
    if (r >= 0 && r <= 1 && g >= 0 && g <= 1 && b >= 0 && b <= 1 && (Math.abs(r - g) > 1e-3 || Math.abs(g - b) > 1e-3)) {
      hues.push(rgbToHue(r, g, b));
    }
  }
  return hues;
}
function resolveFrameRgba(frame: PerceptualFrameInput): { width: number; height: number; data: Uint8Array } | null {
  if (frame.rgba && frame.width && frame.height && frame.rgba.length >= frame.width * frame.height * 4) {
    return { width: frame.width, height: frame.height, data: frame.rgba };
  }
  if (frame.pngBuffer) {
    const decoded = decodePngSync(frame.pngBuffer);
    if (decoded) return { width: decoded.width, height: decoded.height, data: decoded.data };
  }
  return null;
}
function analyzePerceptualFramesColor(
  frames: readonly PerceptualFrameInput[], constraints: DesignConstraints,
): { score: number; violations: AestheticViolation[] } | null {
  const lightnesses: number[] = [];
  const chromaHues: number[] = [];
  let sampled = 0;
  let muddy = 0;
  for (const frame of frames) {
    const img = resolveFrameRgba(frame);
    if (!img || img.width <= 0 || img.height <= 0) continue;
    const total = img.width * img.height;
    const stride = Math.max(1, Math.floor(Math.sqrt(total / 2400)));
    for (let y = 0; y < img.height; y += stride) {
      for (let x = 0; x < img.width; x += stride) {
        const idx = (y * img.width + x) * 4;
        const ok = rgbToOklch({ r: img.data[idx]!, g: img.data[idx + 1]!, b: img.data[idx + 2]! });
        sampled += 1;
        lightnesses.push(ok.l);
        if (ok.l >= 0.22 && ok.l <= 0.62 && ok.c >= 0.018 && ok.c <= 0.065) {
          muddy += 1;
        }
        if (ok.c >= 0.04) chromaHues.push(((ok.h % 360) + 360) % 360);
      }
    }
  }
  if (sampled === 0) return null;
  lightnesses.sort((a, b) => a - b);
  const p10 = lightnesses[Math.floor(lightnesses.length * 0.1)]!;
  const p90 = lightnesses[Math.min(lightnesses.length - 1, Math.floor(lightnesses.length * 0.9))]!;
  const contrastDeltaL = p90 - p10;
  const mudRatio = muddy / sampled;
  const clusters: number[] = [];
  const buckets = new Int32Array(24);
  for (const h of chromaHues) buckets[Math.min(23, Math.floor(h / 15))] += 1;
  const minCluster = Math.max(1, Math.floor(chromaHues.length * 0.03));
  for (let b = 0; b < 24; b++) {
    if (buckets[b]! >= minCluster) {
      const deg = b * 15 + 7.5;
      if (!clusters.some(existing => huesMatch(existing, deg, 22))) clusters.push(deg);
    }
  }
  const violations: AestheticViolation[] = [];
  let score = clusters.length > 0 ? assessHarmony(clusters).harmonyScore : 0.72;
  if (contrastDeltaL < 0.22) {
    violations.push({ rule: 'low-perceptual-contrast', severity: 'warning', message: `Rendered OKLCH lightness span is only ${contrastDeltaL.toFixed(2)} (target >= 0.22)` });
    score -= (0.22 - contrastDeltaL) * 1.4;
  } else if (contrastDeltaL >= 0.5) {
    score += 0.1;
  }
  if (mudRatio > 0.35) {
    violations.push({ rule: 'perceptual-mud', severity: 'warning', message: `Perceptual mud ratio ${(mudRatio * 100).toFixed(1)}% exceeds 35% threshold` });
    score -= Math.min(0.35, (mudRatio - 0.35) * 0.8);
  }
  if (clusters.length > constraints.color.maxColors) {
    violations.push({ rule: 'max-colors', severity: 'warning', message: `Found ${clusters.length} distinct hues, exceeding max of ${constraints.color.maxColors}` });
    score -= ((clusters.length - constraints.color.maxColors) / constraints.color.maxColors) * 0.2;
  }
  return { score: Math.max(0, Math.min(1, score)), violations };
}
function hexToHue(hex: string): number {
  let cleaned = hex.replace('#', '');
  if (cleaned.length === 3 || cleaned.length === 4) { cleaned = cleaned[0] + cleaned[0] + cleaned[1] + cleaned[1] + cleaned[2] + cleaned[2]; }
  const r = parseInt(cleaned.substring(0, 2), 16) / 255;
  const g = parseInt(cleaned.substring(2, 4), 16) / 255;
  const b = parseInt(cleaned.substring(4, 6), 16) / 255;
  return rgbToHue(r, g, b);
}
function rgbStringToHue(rgb: string): number {
  const nums = rgb.match(/[\d.]+/g);
  if (!nums || nums.length < 3) return -1;
  return rgbToHue(parseFloat(nums[0]) / 255, parseFloat(nums[1]) / 255, parseFloat(nums[2]) / 255,);
}
function rgbToHue(r: number, g: number, b: number): number {
  const max = Math.max(r, g, b);
  const min = Math.min(r, g, b);
  const delta = max - min;
  if (delta === 0) return -1;
  let h = 0;
  if (max === r) { h = ((g - b) / delta) % 6; } else if (max === g) { h = (b - r) / delta + 2; } else { h = (r - g) / delta + 4; }
  h = Math.round(h * 60);
  if (h < 0) h += 360;
  return h;
}
function hueDistance(a: number, b: number): number {
  if (a < 0 || b < 0) return 999;
  const d = Math.abs(a - b);
  return d > 180 ? 360 - d : d;
}
function huesMatch(a: number, b: number, tolerance: number): boolean { return hueDistance(a, b) <= tolerance; }
function assessHarmony(hues: number[], lightnesses: readonly number[] = []): { harmonyScore: number; isComplementary: boolean; isAnalogous: boolean } {
  if (hues.length <= 1) return { harmonyScore: 1, isComplementary: false, isAnalogous: true };
  const chromaticHues = hues.filter(h => h >= 0);
  if (chromaticHues.length === 0) return { harmonyScore: 1, isComplementary: false, isAnalogous: false };
  let complementaryPairs = 0;
  let analogousPairs = 0;
  let totalPairs = 0;
  for (let i = 0; i < chromaticHues.length; i++) {
    for (let j = i + 1; j < chromaticHues.length; j++) {
      const dist = hueDistance(chromaticHues[i], chromaticHues[j]);
      totalPairs++;
      if (dist >= 155 && dist <= 205) complementaryPairs++;
      if (dist <= 62) analogousPairs++;
    }
  }
  const isComplementary = totalPairs > 0 && complementaryPairs / totalPairs >= 0.5;
  const isAnalogous = totalPairs > 0 && analogousPairs / totalPairs >= 0.5;
  let harmonyScore = 0.5;
  if (isAnalogous) harmonyScore = 0.8;
  if (isComplementary) harmonyScore = 0.9;
  if (chromaticHues.length === 1) harmonyScore = 1;
  if (!isAnalogous && !isComplementary && totalPairs > 0) harmonyScore = Math.max(0.3, harmonyScore - 0.2);
  if (lightnesses.length >= 3) {
    const span = Math.max(...lightnesses) - Math.min(...lightnesses);
    if (span >= 0.35) harmonyScore = Math.min(1, harmonyScore + 0.08);
    else if (span < 0.10) harmonyScore = Math.max(0.25, harmonyScore - 0.16);
  }
  return { harmonyScore, isComplementary, isAnalogous };
}
function hexToOklchHue(hex: string): { h: number; l: number } {
  try {
    const ok = rgbToOklch(parseHexColor(hex));
    return { h: ok.c < 0.02 ? -1 : ((ok.h % 360) + 360) % 360, l: ok.l };
  } catch {
    return { h: hexToHue(hex), l: 0.5 };
  }
}
function hasNeonCyanMagentaCliche(hexColors: readonly string[], uniqueHueCount: number): boolean {
  if (uniqueHueCount > 5) return false;
  const lower = new Set(hexColors.map(h => h.toLowerCase()));
  const hasMagenta = lower.has('#ff00ff') || lower.has('#f0f') || lower.has('#ff00aa') || lower.has('#ff2df7');
  const hasCyan = lower.has('#00ffff') || lower.has('#0ff') || lower.has('#00f0ff');
  return hasMagenta && hasCyan;
}
export function analyzeColorHarmony(
  code: string, constraints: DesignConstraints, media?: PerceptualMediaInput,
): AestheticReport {
  const pixelResult = media?.frames?.length ? analyzePerceptualFramesColor(media.frames, constraints) : null;
  const violations: AestheticViolation[] = [];
  const colorConstraints: ColorConstraints = constraints.color;
  const hexColors = extractHexColors(code);
  const rgbColors = extractRgbColors(code);
  const hslHues = extractHslHues(code);
  const namedHues = extractNamedColorHues(code);
  const extendedHues = extractExtendedCodeHues(code);
  const hexOklch = hexColors.map(hexToOklchHue);
  const allHues: number[] = [...hexOklch.map(c => c.h), ...rgbColors.map(rgbStringToHue), ...hslHues, ...namedHues, ...extendedHues];
  if (allHues.length === 0 && !pixelResult) { return { score: 0.5, violations: [], passed: true, timestamp: Date.now(), applicable: false, }; }
  if (allHues.length === 0 && pixelResult) {
    const rounded = Math.round(pixelResult.score * 1000) / 1000;
    const passed = pixelResult.violations.every(v => v.severity !== 'error') && rounded >= constraints.general.minAestheticScore;
    return { score: rounded, violations: pixelResult.violations, passed, timestamp: Date.now() };
  }
  const uniqueHues: number[] = [];
  for (const hue of allHues) {
    if (hue < 0) continue;
    const isDupe = uniqueHues.some(existing => huesMatch(existing, hue, 15));
    if (!isDupe) uniqueHues.push(hue);
  }
  const maxColors = colorConstraints.maxColors;
  const totalColorCount = uniqueHues.length;
  if (totalColorCount > maxColors) {
    violations.push({
      rule: 'max-colors',
      severity: 'warning',
      message: `Found ${totalColorCount} distinct hues, exceeding max of ${maxColors}`,
    });
  }
  const { harmonyScore } = assessHarmony(allHues, hexOklch.map(c => c.l));
  let score = harmonyScore;
  if (hasNeonCyanMagentaCliche(hexColors, totalColorCount)) {
    violations.push({
      rule: 'neon-cliche',
      severity: 'warning',
      message: 'Unrequested pure #ff00ff + #00ffff neon cyan-magenta pairing detected',
    });
    score -= 0.2;
  }
  if (totalColorCount > maxColors) {
    const overRatio = (totalColorCount - maxColors) / maxColors;
    score -= overRatio * 0.2;
  }
  if (pixelResult) {
    score = score * 0.35 + pixelResult.score * 0.65;
    violations.push(...pixelResult.violations);
  }
  score = Math.max(0, Math.min(1, score));
  const passed = violations.every(v => v.severity !== 'error') && score >= constraints.general.minAestheticScore;
  return { score: Math.round(score * 1000) / 1000, violations, passed, timestamp: Date.now(), };
}
const COLOR_APIS = ['fill', 'stroke', 'background', 'tint', 'color', 'strokeWeight'];
export function analyzeColorHarmonyLIR(
  tokens: LIRCodeToken[], constraints: DesignConstraints, visualIntent?: VisualMappingParams,
): AestheticReport {
  const violations: AestheticViolation[] = [];
  const colorConstraints: ColorConstraints = constraints.color;
  const colorTokens = tokens.filter(t => t.relationships.calls.some(c => COLOR_APIS.includes(c)),);
  const allHues: number[] = [];
  for (const token of colorTokens) {
    const hexColors = extractHexColors(token.source);
    const rgbColors = extractRgbColors(token.source);
    const hslHues = extractHslHues(token.source);
    const namedHues = extractNamedColorHues(token.source);
    allHues.push(...hexColors.map(hexToHue), ...rgbColors.map(rgbStringToHue), ...hslHues, ...namedHues,);
  }
  if (allHues.length === 0) { return { score: 0.5, violations: [], passed: true, timestamp: Date.now(), applicable: false, }; }
  const uniqueHues: number[] = [];
  for (const hue of allHues) {
    if (hue < 0) continue;
    const isDupe = uniqueHues.some(existing => huesMatch(existing, hue, 15));
    if (!isDupe) uniqueHues.push(hue);
  }
  if (uniqueHues.length > colorConstraints.maxColors) {
    violations.push({
      rule: 'max-colors',
      severity: 'warning',
      message: `Found ${uniqueHues.length} distinct hues, exceeding max of ${colorConstraints.maxColors}`,
    });
  }
  const { harmonyScore } = assessHarmony(allHues);
  let score = harmonyScore;
  if (uniqueHues.length > colorConstraints.maxColors) {
    const overRatio = (uniqueHues.length - colorConstraints.maxColors) / colorConstraints.maxColors;
    score -= overRatio * 0.2;
  }
  if (visualIntent?.palette?.hues && visualIntent.palette.hues.length > 0) {
    const intentHuesDeg = visualIntent.palette.hues.map(h => h * 360);
    let matchingHues = 0;
    for (const actualHue of uniqueHues) {
      if (intentHuesDeg.some(intent => hueDistance(actualHue, intent) < 30)) { matchingHues++; }
    }
    const coherenceRatio = uniqueHues.length > 0 ? matchingHues / uniqueHues.length : 0;
    score += coherenceRatio * 0.1;
  }
  score = Math.max(0, Math.min(1, score));
  const passed = violations.every(v => v.severity !== 'error') && score >= constraints.general.minAestheticScore;
  return { score: Math.round(score * 1000) / 1000, violations, passed, timestamp: Date.now(), };
}
