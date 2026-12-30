// src/guardrails/AccessibilityGuardrails.ts): 0.299R + 0.587G + 0.114B.
export function relativeLuminance(r, g, b) { return (0.299 * r + 0.587 * g + 0.114 * b) / 255; }
export const DARK_LUMINANCE_THRESHOLD = 0.12;
export const BRIGHT_PIXEL_LUMINANCE = 0.5;
export const MIN_BRIGHT_FRACTION = 0.005;
export const WHITE_LUMINANCE = 0.9;
export const WHITE_SATURATION_MAX = 40;
export const WASHOUT_WHITE_FRACTION = 0.7;
export const HARD_BLANK_COLOR_STDEV_THRESHOLD = 5;
export const HARD_BLANK_EDGE_DENSITY_THRESHOLD = 0.2;
export const SUSPECT_BLANK_COLOR_STDEV_THRESHOLD = 15;
export const SUSPECT_BLANK_EDGE_DENSITY_THRESHOLD = 0.3;
export const WASHOUT_MEAN_GRAY_THRESHOLD = 240;
export const WASHOUT_COLOR_STDEV_THRESHOLD = 10;
export function classifyRenderQuality({ meanGray, colorStdev, edgeDensity, meanLuminance, brightFraction, whiteFraction, }) {
  if (
    whiteFraction > WASHOUT_WHITE_FRACTION || (meanGray > WASHOUT_MEAN_GRAY_THRESHOLD && colorStdev < WASHOUT_COLOR_STDEV_THRESHOLD)
  ) {
    return `Render is washed out (mean gray: ${meanGray.toFixed(1)}, color stdev: ${colorStdev.toFixed(1)}, near-white fraction: ${whiteFraction.toFixed(3)})`;
  }
  if (colorStdev < HARD_BLANK_COLOR_STDEV_THRESHOLD && edgeDensity < HARD_BLANK_EDGE_DENSITY_THRESHOLD) {
    return `Render is blank/flat (color stdev: ${colorStdev.toFixed(1)}, edge density: ${edgeDensity.toFixed(2)})`;
  }
  if (colorStdev < SUSPECT_BLANK_COLOR_STDEV_THRESHOLD && edgeDensity < SUSPECT_BLANK_EDGE_DENSITY_THRESHOLD) {
    return `Render is low-detail / likely failed (color stdev: ${colorStdev.toFixed(1)}, edge density: ${edgeDensity.toFixed(2)})`;
  }
  if (meanLuminance < DARK_LUMINANCE_THRESHOLD && brightFraction < MIN_BRIGHT_FRACTION) {
    return `Render is too dark / likely blank (mean luminance: ${meanLuminance.toFixed(3)}, bright fraction: ${brightFraction.toFixed(4)})`;
  }
  return null;
}
