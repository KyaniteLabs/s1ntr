export interface LuminanceMeasure {
  meanLuminance: number;
  brightFraction: number;
  darkFraction: number;
  clippedHighlightFraction?: number;
  clippedBoundsFill?: number;
  brightnessStd?: number;
}
export type LuminanceVerdict = 'ok' | 'washout' | 'too-dark' | 'low-contrast' | 'highlight-clipped';
export const WASHOUT_MEAN_LUMINANCE = 0.8;
export const DARK_MEAN_LUMINANCE = 0.1;
export const DARK_MIN_BRIGHT_FRACTION = 0.02;
export const BRIGHT_LUMINANCE_THRESHOLD = 0.5;
export const DARK_LUMINANCE_THRESHOLD = 0.12;
export const CLIPPED_HIGHLIGHT_LUMINANCE_THRESHOLD = 0.95;
export const CLIPPED_HIGHLIGHT_MIN_FRACTION = 0.15;
export const CLIPPED_HIGHLIGHT_MIN_DARK_FRACTION = 0.12;
export const CLIPPED_SOLID_PANEL_MIN_FILL = 0.9;
export const WASHOUT_MAX_STD = 15;
export const DARK_MAX_STD = 5;
export const NEAR_FLAT_MAX_STD = 4;
export const FOG_MIN_BRIGHT_FRACTION = 0.98;
export const FOG_MAX_STD = 10;
export const MUD_MAX_STD = 12;
export const MUD_MIN_MEAN_LUMINANCE = 0.15;
export const MUD_MAX_DARK_FRACTION = 0.05;
export const MUD_MAX_BRIGHT_FRACTION = 0.9;
export const SPARSE_DIM_MAX_MEAN_LUMINANCE = 0.035;
export const SPARSE_DIM_MIN_DARK_FRACTION = 0.98;
export const SPARSE_DIM_MAX_BRIGHT_FRACTION = 0.005;
export const GLOOM_MAX_MEAN_LUMINANCE = 0.085;
export const GLOOM_MIN_DARK_FRACTION = 0.85;
export const GLOOM_MAX_BRIGHT_FRACTION = 0.005;
export function luminanceFromRgb8(r: number, g: number, b: number): number { return (0.299 * r + 0.587 * g + 0.114 * b) / 255; }
export function verdictFromMeasure(
  measure: LuminanceMeasure, options: { lowContrast?: boolean } = {},
): LuminanceVerdict {
  const std = validStd(measure.brightnessStd);
  if (
    measure.meanLuminance >= WASHOUT_MEAN_LUMINANCE && (std === undefined || std < WASHOUT_MAX_STD)
  ) return 'washout';
  if (
    std !== undefined && measure.brightFraction >= FOG_MIN_BRIGHT_FRACTION && std < FOG_MAX_STD
  ) return 'washout';
  if (
    (measure.clippedHighlightFraction ?? 0) >= CLIPPED_HIGHLIGHT_MIN_FRACTION && measure.darkFraction >= CLIPPED_HIGHLIGHT_MIN_DARK_FRACTION
    && (measure.clippedBoundsFill ?? 0) < CLIPPED_SOLID_PANEL_MIN_FILL
  ) return 'highlight-clipped';
  if (
    measure.meanLuminance < SPARSE_DIM_MAX_MEAN_LUMINANCE && measure.darkFraction > SPARSE_DIM_MIN_DARK_FRACTION
    && measure.brightFraction < SPARSE_DIM_MAX_BRIGHT_FRACTION
  ) { return 'too-dark'; }
  if (
    measure.meanLuminance <= DARK_MEAN_LUMINANCE && measure.brightFraction < DARK_MIN_BRIGHT_FRACTION && (std === undefined || std < DARK_MAX_STD)
  ) { return 'too-dark'; }
  if (
    measure.meanLuminance <= GLOOM_MAX_MEAN_LUMINANCE && measure.darkFraction >= GLOOM_MIN_DARK_FRACTION && measure.brightFraction < GLOOM_MAX_BRIGHT_FRACTION
  ) { return 'too-dark'; }
  if (
    options.lowContrast && std !== undefined && std < MUD_MAX_STD
    && measure.meanLuminance > DARK_MEAN_LUMINANCE
    && measure.meanLuminance < WASHOUT_MEAN_LUMINANCE
    && measure.darkFraction < MUD_MAX_DARK_FRACTION
    && measure.brightFraction < MUD_MAX_BRIGHT_FRACTION
  ) { return 'low-contrast'; }
  return 'ok';
}
function validStd(value: number | undefined): number | undefined {
  if (value === undefined || !Number.isFinite(value)) return undefined;
  return value;
}
