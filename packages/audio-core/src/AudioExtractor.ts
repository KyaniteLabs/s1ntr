import { createRequire } from 'node:module';
import type { AudioFeatures } from './types.js';
import { Logger } from './Logger.js';
interface MeydaExtractResult {
  rms?: unknown;
  energy?: unknown;
  spectralCentroid?: unknown;
  spectralFlatness?: unknown;
  zcr?: unknown;
  mfcc?: unknown;
  loudness?: unknown;
  chroma?: unknown;
  perceptualSharpness?: unknown;
  [key: string]: unknown;
}
interface MeydaModule { bufferSize: number; extract: (features: readonly string[], buffer: Float32Array) => MeydaExtractResult | null; }
interface LoudnessResult { total?: number; specific?: number[]; }
function isLoudnessResult(value: unknown): value is LoudnessResult { return typeof value === 'object' && value !== null && 'total' in value; }
function sanitizeBuffer(buffer: Float32Array): Float32Array {
  for (let i = 0; i < buffer.length; i++) {
    if (!Number.isFinite(buffer[i])) {
      const clean = new Float32Array(buffer.length);
      for (let j = 0; j < buffer.length; j++) { clean[j] = Number.isFinite(buffer[j]) ? buffer[j] : 0; }
      return clean;
    }
  }
  return buffer;
}
function extractNumber(value: unknown, defaultValue = 0): number { return typeof value === 'number' && Number.isFinite(value) ? value : defaultValue; }
function extractNumberArray(value: unknown): number[] { return Array.isArray(value) ? value.filter((v): v is number => typeof v === 'number').map((v) => (Number.isFinite(v) ? v : 0)) : []; }
let MeydaSync: MeydaModule | null = null;
let meydaLoaded = false;
function getMeydaSync(): MeydaModule | null {
  if (meydaLoaded) return MeydaSync;
  try {
    const req = createRequire(import.meta.url);
    const mod = req('meyda') as { default?: MeydaModule } & MeydaModule;
    MeydaSync = mod.default ?? mod;
    meydaLoaded = true;
    return MeydaSync;
  } catch {
    Logger.warn('AudioExtractor', 'Meyda not available. Using lightweight built-in audio feature fallback. Install with: npm install meyda for richer features.');
    return null;
  }
}
const DEFAULTS: AudioFeatures = { rms: 0, energy: 0, spectralCentroid: 0, spectralFlatness: 0, zcr: 0, mfcc: [], loudness: -100, spectralFlux: 0, chroma: new Float32Array(12), perceptualSharpness: 0, };
const FEATURES = ['rms', 'energy', 'spectralCentroid', 'spectralFlatness', 'zcr', 'mfcc', 'loudness', 'chroma', 'perceptualSharpness',] as const;
function extractFallbackFeatures(buffer: Float32Array): AudioFeatures {
  if (buffer.length < 2) return { ...DEFAULTS, chroma: new Float32Array(12) };
  let sumSquares = 0;
  let zeroCrossings = 0;
  let absSum = 0;
  for (let i = 0; i < buffer.length; i++) {
    const value = buffer[i];
    sumSquares += value * value;
    absSum += Math.abs(value);
    if (i > 0 && Math.sign(value) !== Math.sign(buffer[i - 1])) zeroCrossings++;
  }
  const rms = Math.sqrt(sumSquares / buffer.length);
  const energy = sumSquares;
  const zcr = zeroCrossings / (buffer.length - 1);
  const spectralCentroid = zcr * 22_050;
  const loudness = rms > 0 ? 20 * Math.log10(rms) : -100;
  const spectralFlatness = rms > 0 ? Math.min(1, absSum / buffer.length / rms) : 0;
  const chroma = new Float32Array(12);
  if (rms > 0) chroma[0] = rms;
  return { rms, energy, spectralCentroid, spectralFlatness, zcr, mfcc: [], loudness, spectralFlux: 0, chroma, perceptualSharpness: Math.min(1, spectralCentroid / 8000), };
}
export function extractFeatures(rawBuffer: Float32Array): AudioFeatures {
  if (!rawBuffer || rawBuffer.length < 2) return { ...DEFAULTS, chroma: new Float32Array(12) };
  let buffer = sanitizeBuffer(rawBuffer);
  const M = getMeydaSync();
  if (!M) return extractFallbackFeatures(buffer);
  try {
    if ((buffer.length & (buffer.length - 1)) !== 0) {
      const size = 2 ** Math.floor(Math.log2(buffer.length));
      const start = Math.floor((buffer.length - size) / 2);
      buffer = buffer.subarray(start, start + size);
    }
    if (M.bufferSize !== buffer.length) { M.bufferSize = buffer.length; }
    const result = M.extract(FEATURES, buffer);
    if (!result) return { ...DEFAULTS, chroma: new Float32Array(12) };
    const loudnessRaw = result.loudness;
    let loudnessTotal = 0;
    if (isLoudnessResult(loudnessRaw)) { loudnessTotal = loudnessRaw.total ?? 0; } else if (typeof loudnessRaw === 'number') { loudnessTotal = loudnessRaw; }
    const LOUDNESS_REFERENCE = 100;
    const loudnessDb = loudnessTotal > 0 ? 20 * Math.log10(loudnessTotal / LOUDNESS_REFERENCE) : -100;
    const chromaArray = extractNumberArray(result.chroma);
    return {
      rms: extractNumber(result.rms),
      energy: extractNumber(result.energy),
      spectralCentroid: extractNumber(result.spectralCentroid),
      spectralFlatness: extractNumber(result.spectralFlatness),
      zcr: extractNumber(result.zcr),
      mfcc: extractNumberArray(result.mfcc),
      loudness: loudnessDb,
      spectralFlux: 0, // requires inter-frame state, not available in single-frame extraction
      chroma: chromaArray.length > 0 ? new Float32Array(chromaArray) : new Float32Array(12),
      perceptualSharpness: extractNumber(result.perceptualSharpness),
    };
  } catch (err) {
    Logger.warn('AudioExtractor', 'Feature extraction failed, using lightweight fallback:', err instanceof Error ? err.message : err);
    return extractFallbackFeatures(buffer);
  }
}
