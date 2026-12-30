import type { HarmonyMode, TemperatureBalance } from './types.js';
export interface RGBColor { r: number; g: number; b: number; }
export interface HSLColor { h: number; s: number; l: number; }
export interface OKLCHColor { l: number; c: number; h: number; }
export type PaletteRole = 'background' | 'primary' | 'secondary' | 'accent' | 'highlight';
export type PalettePolarity = 'dark' | 'light';
export interface PaletteColor { role: PaletteRole; hex: string; hsl: HSLColor; }
export interface ColorTheoryRequest { seed: string; harmonyMode?: HarmonyMode; temperatureBalance?: TemperatureBalance; count?: number; contrastTarget?: number; polarity?: PalettePolarity; colorSpace?: 'hsl' | 'oklch'; }
export interface ColorTheoryEvaluation {
  score: number;
  contrastRatio: number;
  passedContrast: boolean;
  harmonyMode: HarmonyMode;
  temperatureBalance: TemperatureBalance;
  notes: string[];
}
export interface ColorTheoryPalette {
  seed: string;
  harmonyMode: HarmonyMode;
  temperatureBalance: TemperatureBalance;
  colors: PaletteColor[];
  evaluation: ColorTheoryEvaluation;
  guidance: string;
}
const DEFAULT_CONTRAST_TARGET = 4.5;
const ROLES: PaletteRole[] = ['background', 'primary', 'secondary', 'accent', 'highlight'];
function clamp(value: number, min: number, max: number): number { return Math.min(max, Math.max(min, value)); }
function normalizeHue(hue: number): number { return ((hue % 360) + 360) % 360; }
function channelToHex(value: number): string { return Math.round(clamp(value, 0, 255)).toString(16).padStart(2, '0'); }
export function rgbToHex(color: RGBColor): string {
  return `#${channelToHex(color.r)}${channelToHex(color.g)}${channelToHex(color.b)}`;
}
export function parseHexColor(hex: string): RGBColor {
  const cleaned = hex.trim().replace(/^#/, '');
  if (!/^([0-9a-fA-F]{3}|[0-9a-fA-F]{6})$/.test(cleaned)) {
    throw new Error(`Invalid hex color: ${hex}`);
  }
  const expanded = cleaned.length === 3 ? cleaned.split('').map(char => char + char).join('') : cleaned;
  return { r: parseInt(expanded.slice(0, 2), 16), g: parseInt(expanded.slice(2, 4), 16), b: parseInt(expanded.slice(4, 6), 16), };
}
export function rgbToHsl(color: RGBColor): HSLColor {
  const r = color.r / 255;
  const g = color.g / 255;
  const b = color.b / 255;
  const max = Math.max(r, g, b);
  const min = Math.min(r, g, b);
  const delta = max - min;
  const l = (max + min) / 2;
  if (delta === 0) return { h: 0, s: 0, l };
  const s = delta / (1 - Math.abs(2 * l - 1));
  let h = 0;
  if (max === r) h = 60 * (((g - b) / delta) % 6);
  if (max === g) h = 60 * ((b - r) / delta + 2);
  if (max === b) h = 60 * ((r - g) / delta + 4);
  return { h: normalizeHue(h), s, l };
}
export function hslToRgb(color: HSLColor): RGBColor {
  const h = normalizeHue(color.h);
  const s = clamp(color.s, 0, 1);
  const l = clamp(color.l, 0, 1);
  const c = (1 - Math.abs(2 * l - 1)) * s;
  const x = c * (1 - Math.abs((h / 60) % 2 - 1));
  const m = l - c / 2;
  let channels: [number, number, number] = [0, 0, 0];
  if (h < 60) channels = [c, x, 0];
  else if (h < 120) channels = [x, c, 0];
  else if (h < 180) channels = [0, c, x];
  else if (h < 240) channels = [0, x, c];
  else if (h < 300) channels = [x, 0, c];
  else channels = [c, 0, x];
  return { r: (channels[0] + m) * 255, g: (channels[1] + m) * 255, b: (channels[2] + m) * 255, };
}
function relativeLuminance(color: RGBColor): number {
  const [r, g, b] = [color.r, color.g, color.b].map(channel => { const value = channel / 255; return value <= 0.03928 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4; });
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}
export function contrastRatio(a: string, b: string): number {
  const first = relativeLuminance(parseHexColor(a));
  const second = relativeLuminance(parseHexColor(b));
  const lighter = Math.max(first, second);
  const darker = Math.min(first, second);
  return Number(((lighter + 0.05) / (darker + 0.05)).toFixed(2));
}
function srgbToLinear(channel: number): number {
  const value = channel / 255;
  return value <= 0.04045 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4;
}
function linearToSrgb(channel: number): number {
  const value = clamp(channel, 0, 1);
  return Math.round((value <= 0.0031308 ? 12.92 * value : 1.055 * (value ** (1 / 2.4)) - 0.055) * 255);
}
function oklchToLinearRgb(l: number, c: number, h: number): [number, number, number] {
  const hr = (normalizeHue(h) * Math.PI) / 180;
  const a = c * Math.cos(hr);
  const b = c * Math.sin(hr);
  const l_ = l + 0.3963377774 * a + 0.2158037573 * b;
  const m_ = l - 0.1055613458 * a - 0.0638541728 * b;
  const s_ = l - 0.0894841775 * a - 1.2914855480 * b;
  const lv = l_ * l_ * l_;
  const mv = m_ * m_ * m_;
  const sv = s_ * s_ * s_;
  return [
    4.0767416621 * lv - 3.3077115913 * mv + 0.2309699292 * sv,
    -1.2684380046 * lv + 2.6097574011 * mv - 0.3413193965 * sv,
    -0.0041960863 * lv - 0.7034186147 * mv + 1.7076147010 * sv,
  ];
}
export function rgbToOklch(color: RGBColor): OKLCHColor {
  const lr = srgbToLinear(color.r);
  const lg = srgbToLinear(color.g);
  const lb = srgbToLinear(color.b);
  const l = Math.cbrt(0.4122214708 * lr + 0.5363325363 * lg + 0.0514459929 * lb);
  const m = Math.cbrt(0.2119034982 * lr + 0.6806995451 * lg + 0.1073969566 * lb);
  const s = Math.cbrt(0.0883024619 * lr + 0.2817188376 * lg + 0.6299787005 * lb);
  const L = 0.2104542553 * l + 0.7936177850 * m - 0.0040720468 * s;
  const a = 1.9779984951 * l - 2.4285922050 * m + 0.4505937099 * s;
  const b = 0.0259040371 * l + 0.7827717662 * m - 0.8086757660 * s;
  return { l: clamp(L, 0, 1), c: Math.hypot(a, b), h: normalizeHue((Math.atan2(b, a) * 180) / Math.PI) };
}
export function oklchToRgb(color: OKLCHColor): RGBColor {
  const lVal = clamp(color.l, 0, 1);
  const cTarget = Math.max(0, color.c);
  const inGamut = (rgb: [number, number, number]) => rgb[0] >= 0 && rgb[0] <= 1 && rgb[1] >= 0 && rgb[1] <= 1 && rgb[2] >= 0 && rgb[2] <= 1;
  let lin = oklchToLinearRgb(lVal, cTarget, color.h);
  if (!inGamut(lin)) {
    let lo = 0;
    let hi = cTarget;
    for (let i = 0; i < 16; i++) {
      const mid = (lo + hi) * 0.5;
      if (inGamut(oklchToLinearRgb(lVal, mid, color.h))) lo = mid;
      else hi = mid;
    }
    lin = oklchToLinearRgb(lVal, lo, color.h);
  }
  return { r: linearToSrgb(lin[0]), g: linearToSrgb(lin[1]), b: linearToSrgb(lin[2]) };
}
export function oklchToHex(l: number, c: number, h: number): string {
  return rgbToHex(oklchToRgb({ l, c, h }));
}
function stableBriefHash(text: string): number {
  let h = 2166136261;
  for (let i = 0; i < text.length; i++) { h ^= text.charCodeAt(i); h = Math.imul(h, 16777619); }
  return h >>> 0;
}
export function inferBriefPolarity(brief: string): PalettePolarity {
  const lower = String(brief ?? '').toLowerCase();
  const darkHits = (lower.match(/\b(night|noir|dark|midnight|obsidian|deep space|cosmos|galaxy|crt|oscilloscope|radar|sonar|terminal|cyber|neon|bioluminesc|abyss|shadow|vhs|demoscene|amiga|twilight|dusk|eclipse|black background|glow)\b/g) ?? []).length;
  const lightHits = (lower.match(/\b(daylight|sunlight|morning|gallery|high[- ]key|paper|parchment|linen|cream|ivory|swiss|editorial|minimal|bauhaus|riso|risograph|print|poster|botanical|watercolor|pastel|chalk|airy|bright|white background|architectural|ceramic|alabaster|marble)\b/g) ?? []).length;
  if (lightHits > darkHits) return 'light';
  if (darkHits > lightHits) return 'dark';
  return stableBriefHash(lower) % 2 === 0 ? 'light' : 'dark';
}
function hueOffsets(mode: HarmonyMode): number[] {
  const offsets: Record<HarmonyMode, number[]> = { analogous: [0, -28, 28, -52, 52], complementary: [0, 180, -24, 156, 204], triadic: [0, 120, 240, 24, 216], 'split-complementary': [0, 150, 210, -24, 24], monochromatic: [0, 0, 0, 0, 0], free: [0, 45, 160, 245, 310], };
  return offsets[mode];
}
function temperatureOffset(balance: TemperatureBalance): number {
  if (balance === 'warm') return 14;
  if (balance === 'cool') return -14;
  return 0;
}
function colorForRole(role: PaletteRole, seed: HSLColor, offset: number, index: number, balance: TemperatureBalance): PaletteColor {
  const lightness: Record<PaletteRole, number> = { background: 0.12, primary: 0.78, secondary: 0.6, accent: 0.66, highlight: 0.88, };
  const saturation: Record<PaletteRole, number> = { background: 0.34, primary: 0.72, secondary: 0.62, accent: 0.82, highlight: 0.7, };
  const hsl = { h: normalizeHue(seed.h + offset + temperatureOffset(balance)), s: clamp((seed.s + saturation[role]) / 2 + index * 0.012, 0.16, 0.9), l: lightness[role], };
  return { role, hsl, hex: rgbToHex(hslToRgb(hsl)) };
}
function oklchColorForRole(role: PaletteRole, baseHue: number, offset: number, polarity: PalettePolarity, harmonyMode: HarmonyMode): PaletteColor {
  const lightSpec: Record<PaletteRole, { l: number; c: number }> = {
    background: { l: 0.955, c: 0.014 },
    primary: { l: 0.21, c: 0.025 },
    secondary: { l: 0.49, c: 0.12 },
    accent: { l: 0.56, c: 0.19 },
    highlight: { l: 0.72, c: 0.13 },
  };
  const darkSpec: Record<PaletteRole, { l: number; c: number }> = {
    background: { l: 0.175, c: 0.028 },
    primary: { l: 0.92, c: 0.018 },
    secondary: { l: 0.68, c: 0.11 },
    accent: { l: 0.68, c: 0.2 },
    highlight: { l: 0.84, c: 0.12 },
  };
  const spec = polarity === 'light' ? lightSpec[role] : darkSpec[role];
  const hue = harmonyMode === 'monochromatic' ? normalizeHue(baseHue) : normalizeHue(baseHue + offset);
  const rgb = oklchToRgb({ l: spec.l, c: spec.c, h: hue });
  return { role, hsl: rgbToHsl(rgb), hex: rgbToHex(rgb) };
}
export function createColorTheoryPalette(request: ColorTheoryRequest): ColorTheoryPalette {
  const count = Math.round(clamp(request.count ?? 5, 3, 5));
  const harmonyMode = request.harmonyMode ?? 'split-complementary';
  const temperatureBalance = request.temperatureBalance ?? 'balanced';
  const seed = rgbToHex(parseHexColor(request.seed));
  const seedRgb = parseHexColor(seed);
  const seedHsl = rgbToHsl(seedRgb);
  const useOklch = request.colorSpace === 'oklch' || request.polarity !== undefined;
  const polarity: PalettePolarity = request.polarity ?? 'dark';
  const baseHue = normalizeHue(rgbToOklch(seedRgb).h + temperatureOffset(temperatureBalance));
  const colors = hueOffsets(harmonyMode).slice(0, count).map((offset, index) => (
    useOklch
      ? oklchColorForRole(ROLES[index], baseHue, offset, polarity, harmonyMode)
      : colorForRole(ROLES[index], seedHsl, offset, index, temperatureBalance)
  ));
  const evaluation = evaluateColorTheoryPalette(colors, { harmonyMode, temperatureBalance, contrastTarget: request.contrastTarget ?? DEFAULT_CONTRAST_TARGET, });
  return { seed, harmonyMode, temperatureBalance, colors, evaluation, guidance: buildColorTheoryGuidance(colors, evaluation), };
}
const BRIEF_HUE_CUES: ReadonlyArray<{ re: RegExp; hue: number; temp: TemperatureBalance }> = [
  { re: /\b(ocean|sea|cobalt|cerulean|glacier|ice|blueprint|cyanotype|arctic|rain)\b/i, hue: 238, temp: 'cool' },
  { re: /\b(botanical|forest|moss|sage|emerald|jade|garden|fern|leaf|flora|oscilloscope)\b/i, hue: 152, temp: 'cool' },
  { re: /\b(coral|vermilion|terracotta|amber|sunset|copper|rust|desert|ochre|gold|saffron|saul bass)\b/i, hue: 36, temp: 'warm' },
  { re: /\b(dusk|late afternoon|evening glow)\b/i, hue: 214, temp: 'warm' },
  { re: /\b(twilight|blue hour|horizon dusk)\b/i, hue: 234, temp: 'cool' },
  { re: /\b(indigo|midnight ink|prussian)\b/i, hue: 252, temp: 'cool' },
  { re: /\b(vhs|broadcast|camcorder)\b/i, hue: 204, temp: 'balanced' },
  { re: /\b(plum|iris|violet|lavender|orchid|amethyst)\b/i, hue: 288, temp: 'cool' },
  { re: /\b(glass|refract|caustic|crystal|prism|silver|ceramic|marble|stone|concrete)\b/i, hue: 212, temp: 'balanced' },
  { re: /\b(crimson|scarlet|lacquer|ruby|magma|ember|fire|neon|synthwave)\b/i, hue: 18, temp: 'warm' },
];
export function deriveBriefColorPalette(
  brief: string,
  options: { harmonyMode?: HarmonyMode; polarity?: PalettePolarity; contrastTarget?: number } = {},
): ColorTheoryPalette {
  const text = String(brief ?? '');
  const hash = stableBriefHash(text);
  const cue = BRIEF_HUE_CUES.find((entry) => entry.re.test(text));
  const baseHue = cue ? normalizeHue(cue.hue + ((hash % 29) - 14)) : hash % 360;
  const temperatureBalance: TemperatureBalance = cue?.temp ?? (hash % 3 === 0 ? 'warm' : hash % 3 === 1 ? 'cool' : 'balanced');
  const modes: readonly HarmonyMode[] = ['split-complementary', 'analogous', 'complementary', 'triadic'];
  const harmonyMode = options.harmonyMode ?? modes[(hash >>> 5) % modes.length];
  const polarity = options.polarity ?? inferBriefPolarity(text);
  const seed = oklchToHex(0.62, 0.16, baseHue);
  return createColorTheoryPalette({ seed, harmonyMode, temperatureBalance, polarity, colorSpace: 'oklch', count: 5, contrastTarget: options.contrastTarget ?? DEFAULT_CONTRAST_TARGET });
}
export function evaluateColorTheoryPalette(
  colors: PaletteColor[], options: { harmonyMode: HarmonyMode; temperatureBalance: TemperatureBalance; contrastTarget?: number },
): ColorTheoryEvaluation {
  const background = colors.find(color => color.role === 'background') ?? colors[0];
  const primary = colors.find(color => color.role === 'primary') ?? colors[1] ?? colors[0];
  const ratio = contrastRatio(background.hex, primary.hex);
  const target = options.contrastTarget ?? DEFAULT_CONTRAST_TARGET;
  const hueBuckets = new Set(colors.map(color => Math.round(color.hsl.h / 15) * 15));
  const harmonyScore = options.harmonyMode === 'monochromatic'
    ? 1 - Math.min(0.35, Math.max(0, hueBuckets.size - 2) * 0.08)
    : Math.min(1, 0.58 + hueBuckets.size * 0.09);
  const contrastScore = Math.min(1, ratio / target);
  const score = Number((contrastScore * 0.6 + harmonyScore * 0.4).toFixed(3));
  const notes = [
    `${options.harmonyMode} palette with ${colors.length} colors`,
    `background/primary contrast ${ratio}:1`,
    `${options.temperatureBalance} temperature target`,
  ];
  if (ratio < target) notes.push(`contrast below ${target}:1 target`);
  return { score, contrastRatio: ratio, passedContrast: ratio >= target, harmonyMode: options.harmonyMode, temperatureBalance: options.temperatureBalance, notes, };
}
export function buildColorTheoryGuidance(colors: PaletteColor[], evaluation: ColorTheoryEvaluation): string {
  const palette = colors.map(color => `${color.role} ${color.hex}`).join(', ');
  return [
    `Use a ${evaluation.harmonyMode} palette: ${palette}.`,
    `Keep primary foregrounds near ${evaluation.contrastRatio}:1 contrast against the background.`,
    'Use accent and highlight colors sparingly for focal points, motion trails, state changes, or interaction feedback.',
    'Keep guidance principle-based: harmony, contrast, hierarchy, rhythm, balance, and accessibility.',
  ].join(' ');
}
