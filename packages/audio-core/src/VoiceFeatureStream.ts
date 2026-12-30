import { magnitudeSpectrum } from './dsp/fft.js';
import { detectPitchYin } from './dsp/yin.js';
import { hannWindow, applyWindow } from './dsp/window.js';
import { computeMfcc } from './dsp/mfcc.js';
import { estimateFormants, type FormantData, type PhonemeCategory } from './FormantAnalyzer.js';
import { frequencyToMidi, midiToPitchClass } from './PitchColorMapper.js';
export interface VoiceFeatureFrame {
  rms: number;
  pitchHz: number;
  centroid: number;
  spectralFlux: number;
  onset: boolean;
  voiced: boolean;
  confidence: number;
  pitchClass: number;
  octave: number;
  brightness: number;
  breathiness: number;
  formants: FormantData;
  vowel: PhonemeCategory;
  capturedAt: number;
  spectrum: Float32Array;
}
export interface VoiceFeatureInput { samples: Float32Array; sampleRate: number; previousSpectrum: Float32Array | null; nowMs?: number; }
export function analyzeVoiceFrame(input: VoiceFeatureInput): VoiceFeatureFrame {
  const samples = sanitizeSamples(input.samples);
  const rms = computeRms(samples);
  const pitch = detectPitchYin(samples, input.sampleRate);
  const spectrum = computeSpectrum(samples);
  const centroid = computeCentroid(spectrum);
  const spectralFlux = input.previousSpectrum ? computeSpectralFlux(spectrum, input.previousSpectrum) : 0;
  const voiced = rms > 0.015 && pitch.frequency !== null && pitch.clarity > 0.1;
  const onset = rms > 0.03 && spectralFlux > 0.002;
  const formants = estimateFormants(computeMfcc(spectrum, input.sampleRate));
  const midi = pitch.frequency ? frequencyToMidi(pitch.frequency) : null;
  const pitchClass = midi !== null ? midiToPitchClass(midi) : 0;
  const octave = midi !== null ? Math.floor(Math.round(midi) / 12) - 1 : 0;
  const brightness = computeBrightness(spectrum, input.sampleRate);
  const breathiness = computeBreathiness(spectrum, pitch.clarity);
  return {
    rms,
    pitchHz: pitch.frequency ?? 0,
    centroid,
    spectralFlux,
    onset,
    voiced,
    confidence: pitch.clarity,
    pitchClass,
    octave,
    brightness,
    breathiness,
    formants,
    vowel: formants.phonemeCategory,
    capturedAt: input.nowMs ?? Date.now(),
    spectrum,
  };
}
function sanitizeSamples(samples: Float32Array): Float32Array {
  if (!samples || samples.length === 0) return new Float32Array(0);
  for (let i = 0; i < samples.length; i++) {
    if (!Number.isFinite(samples[i])) {
      const clean = new Float32Array(samples.length);
      for (let j = 0; j < samples.length; j++) { clean[j] = Number.isFinite(samples[j]) ? samples[j] : 0; }
      return clean;
    }
  }
  return samples;
}
function largestPowerOfTwoLE(n: number): number {
  let p = 1;
  while (p * 2 <= n) p *= 2;
  return p;
}
function computeRms(samples: Float32Array): number {
  if (samples.length === 0) return 0;
  let sum = 0;
  for (const sample of samples) sum += sample * sample;
  return Math.sqrt(sum / samples.length);
}
function computeSpectrum(samples: Float32Array): Float32Array {
  const p2 = largestPowerOfTwoLE(samples.length);
  if (p2 < 2) return new Float32Array(0);
  const slice = samples.length === p2 ? samples : samples.slice(samples.length - p2);
  const windowed = applyWindow(slice, hannWindow(p2));
  return magnitudeSpectrum(windowed, 0);
}
function computeCentroid(spectrum: Float32Array): number {
  let total = 0;
  let weighted = 0;
  for (let i = 0; i < spectrum.length; i++) {
    total += spectrum[i];
    weighted += spectrum[i] * i;
  }
  return total === 0 || spectrum.length === 0 ? 0 : weighted / total / spectrum.length;
}
function computeSpectralFlux(current: Float32Array, previous: Float32Array): number {
  const count = Math.min(current.length, previous.length);
  if (count === 0) return 0;
  let sum = 0;
  for (let i = 0; i < count; i++) {
    const delta = Math.max(0, current[i] - previous[i]);
    sum += delta * delta;
  }
  return Math.sqrt(sum / count);
}
function computeBrightness(spectrum: Float32Array, sampleRate: number): number {
  if (spectrum.length === 0) return 0;
  let total = 0;
  let weighted = 0;
  for (let i = 0; i < spectrum.length; i++) {
    total += spectrum[i];
    weighted += spectrum[i] * i;
  }
  if (total === 0) return 0;
  const centroidHz = (weighted / total) * (sampleRate / (spectrum.length * 2));
  return clamp01((centroidHz - 200) / (8000 - 200));
}
function computeBreathiness(spectrum: Float32Array, clarity: number): number { return clamp01(0.5 * (1 - clamp01(clarity)) + 0.5 * spectralFlatness(spectrum)); }
function spectralFlatness(spectrum: Float32Array): number {
  let logSum = 0;
  let sum = 0;
  let count = 0;
  for (let i = 0; i < spectrum.length; i++) {
    const v = spectrum[i];
    if (v > 0) {
      logSum += Math.log(v);
      sum += v;
      count += 1;
    }
  }
  if (count === 0 || sum === 0) return 0;
  const geometricMean = Math.exp(logSum / count);
  const arithmeticMean = sum / count;
  return clamp01(geometricMean / arithmeticMean);
}
function clamp01(value: number): number { return Math.max(0, Math.min(1, value)); }
