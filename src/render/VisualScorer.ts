import { analyzeDecodedPixels, decodeImagePixels } from './DecodedImageVisibility.js';
import { BRIGHT_LUMINANCE_THRESHOLD, CLIPPED_HIGHLIGHT_LUMINANCE_THRESHOLD, DARK_LUMINANCE_THRESHOLD, verdictFromMeasure, type LuminanceVerdict, } from './LuminanceVerdict.js';
export interface VisualScoreResult {
  score: number;
  colorVariety: number;
  edgeComplexity: number;
  composition: number;
  contrast: number;
  luminanceVerdict?: LuminanceVerdict;
  metrics: { uniqueColors: number; edgeDensity: number; brightnessMean: number; brightnessStd: number; };
  warnings?: string[];
  failed?: boolean;
}
export interface VisualScorerOptions { colorWeight?: number; edgeWeight?: number; compositionWeight?: number; contrastWeight?: number; }
const DEFAULT_OPTIONS: Required<VisualScorerOptions> = { colorWeight: 0.25, edgeWeight: 0.25, compositionWeight: 0.25, contrastWeight: 0.25, };
export class VisualScorer {
  private options: Required<VisualScorerOptions>;
  constructor(options: VisualScorerOptions = {}) { this.options = { ...DEFAULT_OPTIONS, ...options }; }
  async score(screenshotBuffer: Buffer): Promise<VisualScoreResult> {
    try {
      if (!screenshotBuffer || screenshotBuffer.length < 16) { return this.getEmptyResult('Visual scoring skipped: screenshot buffer too small'); }
      const { width, height, data } = await decodeImagePixels(screenshotBuffer);
      if (!data || data.length === 0 || width === 0 || height === 0) { return this.getEmptyResult('Visual scoring skipped: decoded image data unavailable'); }
      const lum = this.measureLuminance(data, width, height);
      const visibility = analyzeDecodedPixels({ width, height, data });
      const luminanceVerdict = verdictFromMeasure({ ...lum, brightnessStd: visibility.brightnessStd, clippedBoundsFill: visibility.clippedBoundsFill, }, { lowContrast: true },);
      if (!visibility.hasVisibleContent) {
        const empty = this.getEmptyResult(`Visual scoring skipped: ${visibility.reason ?? 'decoded screenshot lacks visible content'}`);
        if (luminanceVerdict !== 'ok') {
          return {
            ...empty,
            luminanceVerdict,
            warnings: [...(empty.warnings ?? []), `luminance verdict: ${luminanceVerdict} (mean ${lum.meanLuminance.toFixed(3)}, bright ${lum.brightFraction.toFixed(3)}, dark ${lum.darkFraction.toFixed(3)})`],
          };
        }
        return empty;
      }
      const colorVariety = this.clamp(this.calculateColorVariety(data));
      const edgeComplexity = this.clamp(this.calculateEdgeComplexity(data, width, height));
      const composition = this.clamp(this.calculateComposition(data, width, height));
      const contrast = this.clamp(this.calculateContrast(data, width, height));
      const brightnessMean = lum.meanLuminance * 255;
      const brightnessStd = this.calculateBrightnessStd(data, width, height);
      const rawScore =
        this.options.colorWeight * colorVariety + this.options.edgeWeight * edgeComplexity + this.options.compositionWeight * composition +
        this.options.contrastWeight * contrast;
      const score = this.clamp(luminanceVerdict === 'ok' ? rawScore : rawScore * 0.5,);
      const warnings: string[] = [];
      if (luminanceVerdict !== 'ok') {
        warnings.push(`luminance verdict: ${luminanceVerdict} (mean ${lum.meanLuminance.toFixed(3)}, bright ${lum.brightFraction.toFixed(3)}, dark ${lum.darkFraction.toFixed(3)}, std ${brightnessStd.toFixed(1)})`);
      }
      return {
        score,
        colorVariety,
        edgeComplexity,
        composition,
        contrast,
        luminanceVerdict,
        metrics: { uniqueColors: this.countUniqueColors(data), edgeDensity: edgeComplexity, brightnessMean, brightnessStd, },
        warnings: warnings.length > 0 ? warnings : undefined,
      };
    } catch (error) {
      return { ...this.getEmptyResult(`Visual scoring failed: ${error instanceof Error ? error.message : 'unknown error'}`), failed: true };
    }
  }
  private getEmptyResult(warning?: string): VisualScoreResult {
    return {
      score: 0,
      colorVariety: 0,
      edgeComplexity: 0,
      composition: 0,
      contrast: 0,
      metrics: { uniqueColors: 0, edgeDensity: 0, brightnessMean: 0, brightnessStd: 0, },
      warnings: warning ? [warning] : undefined,
    };
  }
  private clamp(value: number): number {
    if (Number.isNaN(value) || !Number.isFinite(value)) { return 0; }
    return Math.max(0, Math.min(1, value));
  }
  private calculateColorVariety(data: Uint8Array): number {
    const uniqueColors = this.countUniqueColors(data);
    return Math.min(uniqueColors / 1000, 1);
  }
  private countUniqueColors(data: Uint8Array): number {
    const colorSet = new Set<number>();
    for (let i = 0; i < data.length; i += 4) {
      const r = data[i] || 0;
      const g = data[i + 1] || 0;
      const b = data[i + 2] || 0;
      const colorHash = (r << 16) | (g << 8) | b;
      colorSet.add(colorHash);
      if (colorSet.size > 10000) break;
    }
    return colorSet.size;
  }
  private calculateEdgeComplexity(data: Uint8Array, width: number, height: number): number {
    if (width < 2 || height < 2) return 0;
    let edgeCount = 0;
    let totalSamples = 0;
    const samplesPerRow = Math.min(width, 100);
    const samplesPerCol = Math.min(height, 100);
    const stepX = Math.floor(width / samplesPerRow);
    const stepY = Math.floor(height / samplesPerCol);
    for (let y = 1; y < height - 1; y += stepY) {
      for (let x = 1; x < width - 1; x += stepX) {
        const idx = (y * width + x) * 4;
        const rightIdx = (y * width + (x + 1)) * 4;
        const downIdx = ((y + 1) * width + x) * 4;
        const gray = this.toGrayscale(data[idx], data[idx + 1], data[idx + 2]);
        const grayRight = this.toGrayscale(data[rightIdx], data[rightIdx + 1], data[rightIdx + 2]);
        const grayDown = this.toGrayscale(data[downIdx], data[downIdx + 1], data[downIdx + 2]);
        const dx = Math.abs(gray - grayRight);
        const dy = Math.abs(gray - grayDown);
        const gradient = Math.sqrt(dx * dx + dy * dy);
        if (gradient > 30) { edgeCount++; }
        totalSamples++;
      }
    }
    const edgeDensity = totalSamples > 0 ? edgeCount / totalSamples : 0;
    if (edgeDensity < 0.05) return edgeDensity * 10;
    if (edgeDensity > 0.3) return Math.max(0, 1 - (edgeDensity - 0.3) * 2);
    return 1;
  }
  private calculateComposition(data: Uint8Array, width: number, height: number): number {
    if (width < 2 || height < 2) return 0;
    const halfW = Math.floor(width / 2);
    const halfH = Math.floor(height / 2);
    const quadrantSums = [0, 0, 0, 0];
    const quadrantCounts = [0, 0, 0, 0];
    const strideX = Math.max(1, Math.floor(width / 50));
    const strideY = Math.max(1, Math.floor(height / 50));
    let totalSum = 0;
    let totalSumSq = 0;
    let totalCount = 0;
    for (let y = 0; y < height; y += strideY) {
      for (let x = 0; x < width; x += strideX) {
        const idx = (y * width + x) * 4;
        if ((data[idx + 3] ?? 255) <= 8) continue;
        const gray = this.toGrayscale(data[idx], data[idx + 1], data[idx + 2]);
        const q = (x < halfW ? 0 : 1) + (y < halfH ? 0 : 2);
        quadrantSums[q] += gray;
        quadrantCounts[q]++;
        totalSum += gray;
        totalSumSq += gray * gray;
        totalCount++;
      }
    }
    if (totalCount === 0) return 0;
    const globalMean = totalSum / totalCount;
    const globalStd = Math.sqrt(Math.max(0, totalSumSq / totalCount - globalMean * globalMean));
    const quadrantAvgs = quadrantSums.map((sum, i) => quadrantCounts[i] > 0 ? sum / quadrantCounts[i] : 0);
    const mean = quadrantAvgs.reduce((a, b) => a + b, 0) / 4;
    const variance = quadrantAvgs.reduce((sum, val) => sum + Math.pow(val - mean, 2), 0) / 4;
    const balance = Math.max(0, 1 - variance / 16256.25);
    // Penalize near-zero variance uniform dark frames instead of rewarding flat balance
    if (globalStd < 2 && globalMean < 25) return balance * 0.1;
    const hasContent = mean > 10 && mean < 245;
    return hasContent ? balance : balance * 0.5;
  }
  private calculateContrast(data: Uint8Array, width: number, height: number): number {
    const std = this.calculateBrightnessStd(data, width, height);
    if (std < 20) return (std / 20) * 0.7;
    if (std > 100) return Math.max(0.5, 1 - (std - 100) / 155);
    return 0.7 + (std - 20) / 80 * 0.3;
  }
  private calculateBrightnessMean(data: Uint8Array, width: number, height: number): number {
    const pixelCount = width * height;
    if (pixelCount === 0 || data.length === 0) return 0;
    const strideX = Math.max(1, Math.floor(Math.sqrt((pixelCount / 10000) * (width / height))));
    const strideY = Math.max(1, Math.floor(Math.sqrt((pixelCount / 10000) * (height / width))));
    let sum = 0;
    let count = 0;
    for (let y = 0; y < height; y += strideY) {
      for (let x = 0; x < width; x += strideX) {
        const i = (y * width + x) * 4;
        if ((data[i + 3] ?? 255) <= 8) continue;
        sum += this.toGrayscale(data[i] || 0, data[i + 1] || 0, data[i + 2] || 0);
        count++;
      }
    }
    return count > 0 ? sum / count : 0;
  }
  private calculateBrightnessStd(data: Uint8Array, width: number, height: number): number {
    const pixelCount = width * height;
    if (pixelCount === 0 || data.length === 0) return 0;
    const mean = this.calculateBrightnessMean(data, width, height);
    const strideX = Math.max(1, Math.floor(Math.sqrt((pixelCount / 10000) * (width / height))));
    const strideY = Math.max(1, Math.floor(Math.sqrt((pixelCount / 10000) * (height / width))));
    let sumSq = 0;
    let count = 0;
    for (let y = 0; y < height; y += strideY) {
      for (let x = 0; x < width; x += strideX) {
        const i = (y * width + x) * 4;
        if ((data[i + 3] ?? 255) <= 8) continue;
        const gray = this.toGrayscale(data[i] || 0, data[i + 1] || 0, data[i + 2] || 0);
        const diff = gray - mean;
        sumSq += diff * diff;
        count++;
      }
    }
    return count > 0 ? Math.sqrt(sumSq / count) : 0;
  }
  private toGrayscale(r: number, g: number, b: number): number { return 0.299 * r + 0.587 * g + 0.114 * b; }
  private measureLuminance(data: Uint8Array, width: number, height: number): { meanLuminance: number; brightFraction: number; darkFraction: number; clippedHighlightFraction?: number; brightnessStd?: number; } {
    const pixelCount = width * height;
    if (pixelCount === 0) { return { meanLuminance: 0, brightFraction: 0, darkFraction: 0 }; }
    const strideX = Math.max(1, Math.floor(Math.sqrt((pixelCount / 10000) * (width / height))));
    const strideY = Math.max(1, Math.floor(Math.sqrt((pixelCount / 10000) * (height / width))));
    let lumSum = 0;
    let bright = 0;
    let dark = 0;
    let clippedHighlights = 0;
    let count = 0;
    for (let y = 0; y < height; y += strideY) {
      for (let x = 0; x < width; x += strideX) {
        const i = (y * width + x) * 4;
        if ((data[i + 3] ?? 255) <= 8) continue;
        const r = data[i] || 0;
        const g = data[i + 1] || 0;
        const b = data[i + 2] || 0;
        const lum = (0.299 * r + 0.587 * g + 0.114 * b) / 255;
        lumSum += lum;
        if (lum > BRIGHT_LUMINANCE_THRESHOLD) bright++;
        if (lum < DARK_LUMINANCE_THRESHOLD) dark++;
        if (lum >= CLIPPED_HIGHLIGHT_LUMINANCE_THRESHOLD) clippedHighlights++;
        count++;
      }
    }
    const meanLuminance = count > 0 ? lumSum / count : 0;
    const brightFraction = count > 0 ? bright / count : 0;
    const darkFraction = count > 0 ? dark / count : 0;
    const clippedHighlightFraction = count > 0 ? clippedHighlights / count : 0;
    return { meanLuminance, brightFraction, darkFraction, clippedHighlightFraction };
  }
}
export default VisualScorer;
