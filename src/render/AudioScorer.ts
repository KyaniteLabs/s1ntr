import { audioFloorFailure, measureAudio } from './AudioFloor.js';
export interface AudioScoreResult {
  score: number;
  frequencyVariety: number;
  dynamics: number;
  rhythm: number;
  harmonic: number;
  metrics: { spectralEntropy: number; dynamicRange: number; onsetCount: number; zeroCrossingRate: number; };
  warnings?: string[];
  failed?: boolean;
}
export interface AudioScorerOptions { frequencyWeight?: number; dynamicsWeight?: number; rhythmWeight?: number; harmonicWeight?: number; }
const DEFAULT_OPTIONS: Required<AudioScorerOptions> = { frequencyWeight: 0.25, dynamicsWeight: 0.25, rhythmWeight: 0.25, harmonicWeight: 0.25, };
export class AudioScorer {
  private options: Required<AudioScorerOptions>;
  constructor(options: AudioScorerOptions = {}) { this.options = { ...DEFAULT_OPTIONS, ...options }; }
  score(samples: Float32Array, sampleRate: number = 44100): AudioScoreResult {
    try {
      if (samples.length === 0) { return this.getEmptyResult('Audio scoring skipped: no samples provided'); }
      let peak = 0;
      for (let i = 0; i < samples.length; i++) {
        const a = Math.abs(samples[i]);
        if (Number.isFinite(a) && a > peak) peak = a;
      }
      const normalized = peak > 1e-4 ? new Float32Array(samples.length) : samples;
      if (peak > 1e-4) {
        const scale = 1 / peak;
        for (let i = 0; i < samples.length; i++) {
          const v = samples[i];
          normalized[i] = Number.isFinite(v) ? v * scale : 0;
        }
      }
      const frequencyVariety = this.calculateFrequencyVariety(normalized, sampleRate);
      const dynamics = this.calculateDynamics(normalized);
      const rhythm = this.calculateRhythm(normalized, sampleRate);
      const harmonic = this.calculateHarmonicContent(normalized, sampleRate);
      let score =
        this.options.frequencyWeight * frequencyVariety + this.options.dynamicsWeight * dynamics + this.options.rhythmWeight * rhythm +
        this.options.harmonicWeight * harmonic;
      const warnings: string[] = [];
      const measured = measureAudio(samples, sampleRate);
      const floorFailure = audioFloorFailure(measured);
      if (floorFailure) {
        score = Math.min(score * 0.35, 0.35);
        warnings.push(`Audio floor penalty: ${floorFailure}`);
      }
      return {
        score: Math.max(0, Math.min(1, score)),
        frequencyVariety,
        dynamics,
        rhythm,
        harmonic,
        metrics: {
          spectralEntropy: frequencyVariety,
          dynamicRange: this.calculateDynamicRange(normalized),
          onsetCount: this.detectOnsets(normalized, sampleRate).length,
          zeroCrossingRate: this.calculateZeroCrossingRate(normalized),
        },
        ...(warnings.length ? { warnings } : {}),
      };
    } catch (error) {
      return { ...this.getEmptyResult(`Audio scoring failed: ${error instanceof Error ? error.message : 'unknown error'}`), failed: true };
    }
  }
  private getEmptyResult(warning?: string): AudioScoreResult {
    return {
      score: 0,
      frequencyVariety: 0,
      dynamics: 0,
      rhythm: 0,
      harmonic: 0,
      metrics: { spectralEntropy: 0, dynamicRange: 0, onsetCount: 0, zeroCrossingRate: 0, },
      warnings: warning ? [warning] : undefined,
    };
  }
  private calculateFrequencyVariety(samples: Float32Array, _sampleRate: number): number {
    const rawSize = Math.min(2048, samples.length);
    let fftSize = 1;
    while (fftSize * 2 <= rawSize) fftSize *= 2;
    if (fftSize < 16) return 0;
    const maxWindows = 8;
    const maxStart = Math.max(0, samples.length - fftSize);
    const windowCount = maxStart === 0 ? 1 : maxWindows;
    const avgMag = new Float32Array(fftSize / 2);
    for (let w = 0; w < windowCount; w++) {
      const start = windowCount === 1 ? 0 : Math.floor((w * maxStart) / (windowCount - 1));
      const mags = this.performFFT(samples.subarray(start, start + fftSize), fftSize);
      for (let k = 0; k < avgMag.length; k++) avgMag[k] += mags[k];
    }
    const totalEnergy = avgMag.reduce((sum, m) => sum + m, 0);
    if (totalEnergy === 0) return 0;
    let entropy = 0;
    for (const mag of avgMag) {
      const prob = mag / totalEnergy;
      if (prob > 0) entropy -= prob * Math.log2(prob);
    }
    const maxEntropy = Math.log2(fftSize / 2);
    return Math.max(0, Math.min(1, entropy / maxEntropy));
  }
  private performFFT(samples: Float32Array, size: number): Float32Array {
    const windowed = this.applyHannWindow(samples);
    const re = new Float32Array(size);
    const im = new Float32Array(size);
    for (let i = 0; i < size; i++) re[i] = windowed[i];
    for (let i = 1, j = 0; i < size; i++) {
      let bit = size >> 1;
      for (; j & bit; bit >>= 1) j ^= bit;
      j ^= bit;
      if (i < j) {
        const tmp = re[i];
        re[i] = re[j];
        re[j] = tmp;
      }
    }
    for (let len = 2; len <= size; len <<= 1) {
      const half = len >> 1;
      const angle = (-2 * Math.PI) / len;
      const wLenR = Math.cos(angle);
      const wLenI = Math.sin(angle);
      for (let i = 0; i < size; i += len) {
        let wR = 1;
        let wI = 0;
        for (let j = 0; j < half; j++) {
          const uR = re[i + j];
          const uI = im[i + j];
          const vR = re[i + j + half] * wR - im[i + j + half] * wI;
          const vI = re[i + j + half] * wI + im[i + j + half] * wR;
          re[i + j] = uR + vR;
          im[i + j] = uI + vI;
          re[i + j + half] = uR - vR;
          im[i + j + half] = uI - vI;
          const nextWR = wR * wLenR - wI * wLenI;
          wI = wR * wLenI + wI * wLenR;
          wR = nextWR;
        }
      }
    }
    const magnitudes = new Float32Array(size / 2);
    for (let k = 0; k < size / 2; k++) { magnitudes[k] = Math.hypot(re[k], im[k]); }
    return magnitudes;
  }
  private applyHannWindow(samples: Float32Array): Float32Array {
    const windowed = new Float32Array(samples.length);
    for (let i = 0; i < samples.length; i++) {
      const hann = 0.5 * (1 - Math.cos(2 * Math.PI * i / (samples.length - 1)));
      windowed[i] = samples[i] * hann;
    }
    return windowed;
  }
  private calculateDynamics(samples: Float32Array): number {
    const frameSize = 1024;
    const hopSize = 512;
    const rmsValues: number[] = [];
    for (let i = 0; i < samples.length - frameSize; i += hopSize) {
      const frame = samples.subarray(i, i + frameSize);
      const rms = Math.sqrt(frame.reduce((sum, s) => sum + s * s, 0) / frameSize);
      rmsValues.push(rms);
    }
    if (rmsValues.length === 0) return 0;
    const mean = rmsValues.reduce((sum, r) => sum + r, 0) / rmsValues.length;
    if (mean === 0) return 0;
    const variance = rmsValues.reduce((sum, r) => sum + Math.pow(r - mean, 2), 0) / rmsValues.length;
    const std = Math.sqrt(variance);
    const cv = std / mean;
    if (cv < 0.1) return cv * 5;
    if (cv > 3) return Math.max(0, 1 - (cv - 3) / 3);
    return 0.5 + cv / 6;
  }
  private calculateDynamicRange(samples: Float32Array): number {
    const noiseFloor = 0.001;
    let max = 0;
    let min = Infinity;
    for (let i = 0; i < samples.length; i++) {
      const a = Math.abs(samples[i]);
      if (!Number.isFinite(a)) continue;
      if (a > max) max = a;
      if (a > noiseFloor && a < min) min = a;
    }
    if (min === Infinity || min === 0 || max === 0) return 0;
    const rangeDb = 20 * Math.log10(max / min);
    return Math.min(rangeDb / 60, 1);
  }
  private calculateRhythm(samples: Float32Array, sampleRate: number): number {
    const onsets = this.detectOnsets(samples, sampleRate);
    if (onsets.length < 2) { return onsets.length === 0 ? 0 : 0.3; }
    const iois: number[] = [];
    for (let i = 1; i < onsets.length; i++) { iois.push(onsets[i] - onsets[i - 1]); }
    const meanIOI = iois.reduce((sum, ioi) => sum + ioi, 0) / iois.length;
    if (meanIOI === 0) return 0;
    const variance = iois.reduce((sum, ioi) => sum + Math.pow(ioi - meanIOI, 2), 0) / iois.length;
    const regularity = 1 / (1 + variance / (meanIOI * meanIOI));
    const onsetDensity = Math.min(onsets.length / (samples.length / sampleRate * 4), 1);
    return regularity * 0.7 + onsetDensity * 0.3;
  }
  private detectOnsets(samples: Float32Array, sampleRate: number): number[] {
    const onsets: number[] = [];
    const frameSize = 512;
    const hopSize = 256;
    let prevEnergy = 0;
    const threshold = 0.1;
    for (let i = 0; i < samples.length - frameSize; i += hopSize) {
      const frame = samples.subarray(i, i + frameSize);
      const energy = frame.reduce((sum, s) => sum + s * s, 0) / frameSize;
      if (prevEnergy > 0 && energy / prevEnergy > 2 && energy > threshold) {
        const time = i / sampleRate;
        if (onsets.length === 0 || time - onsets[onsets.length - 1] > 0.1) { onsets.push(time); }
      }
      prevEnergy = energy * 0.9 + prevEnergy * 0.1;
    }
    return onsets;
  }
  private calculateHarmonicContent(samples: Float32Array, sampleRate: number): number {
    const zcr = this.calculateZeroCrossingRate(samples);
    const centroid = this.calculateSpectralCentroid(samples, sampleRate);
    const zcrScore = Math.max(0, 1 - zcr / 0.2);
    const normalizedCentroid = centroid / (sampleRate / 2);
    const centroidScore = normalizedCentroid > 0.02 && normalizedCentroid < 0.3 ? 1 : 0.5;
    return zcrScore * 0.6 + centroidScore * 0.4;
  }
  private calculateZeroCrossingRate(samples: Float32Array): number {
    let crossings = 0;
    for (let i = 1; i < samples.length; i++) {
      if ((samples[i] >= 0) !== (samples[i - 1] >= 0)) { crossings++; }
    }
    return crossings / samples.length;
  }
  private calculateSpectralCentroid(samples: Float32Array, sampleRate: number): number {
    const fftSize = Math.min(512, samples.length);
    if (fftSize < 16) return 0;
    const maxStart = Math.max(0, samples.length - fftSize);
    const windowCount = maxStart === 0 ? 1 : Math.min(8, Math.max(1, Math.floor(samples.length / fftSize)));
    const centroids: number[] = [];
    for (let w = 0; w < windowCount; w++) {
      const start = windowCount === 1 ? 0 : Math.floor((w * maxStart) / (windowCount - 1));
      const slice = samples.subarray(start, start + fftSize);
      const magnitudes = this.performFFT(slice, fftSize);
      let sumWeighted = 0;
      let sumMag = 0;
      const binFreq = sampleRate / 2 / magnitudes.length;
      for (let i = 0; i < magnitudes.length; i++) {
        sumWeighted += i * binFreq * magnitudes[i];
        sumMag += magnitudes[i];
      }
      if (sumMag > 1e-4) centroids.push(sumWeighted / sumMag);
    }
    if (centroids.length === 0) return 0;
    centroids.sort((a, b) => a - b);
    return centroids[centroids.length >> 1];
  }
}
export default AudioScorer;
