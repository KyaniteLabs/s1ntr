import { frequencyToMidi, frequencyToNoteName } from './PitchUtils.js';

export interface PitchDetectionResult {
  /** Detected fundamental frequency in Hz, or null if unpitched */
  frequency: number | null;
  /** Confidence score (0-1): peak clarity of autocorrelation */
  clarity: number;
  /** MIDI note number if frequency detected */
  midi: number | null;
  /** Human-readable note name if frequency detected */
  noteName: string | null;
}

/** Minimum detectable frequency (Hz) */
const MIN_FREQ = 50;
/** Maximum detectable frequency (Hz) */
const MAX_FREQ = 2000;

/**
 * Detect pitch using autocorrelation with pre-processing.
 *
 * @param buffer - Audio sample buffer (Float32Array)
 * @param sampleRate - Sample rate in Hz
 * @returns Pitch detection result with confidence
 */
export function detectPitch(buffer: Float32Array, sampleRate: number): PitchDetectionResult {
  const unpitched = { frequency: null, clarity: 0, midi: null, noteName: null };
  if (!buffer || buffer.length < 4 || !Number.isFinite(sampleRate) || sampleRate <= 0) return unpitched;

  // Subtract the DC component before estimating both signal level and period.
  const mean = buffer.reduce((sum, sample) => sum + sample, 0) / buffer.length;
  const centered = buffer.map(sample => sample - mean);
  const energy = centered.reduce((sum, sample) => sum + sample * sample, 0);
  if (!Number.isFinite(energy) || energy / buffer.length < 0.01 ** 2) return unpitched;

  const peak = firstStrongPeak(centered, sampleRate);
  if (!peak) return unpitched;
  const frequency = sampleRate / peak.lag;
  // Allow half a cent of interpolation error at the band edges.
  const edge = 2 ** (0.5 / 1200);
  if (frequency < MIN_FREQ / edge || frequency > MAX_FREQ * edge) return unpitched;
  const hz = Math.max(MIN_FREQ, Math.min(MAX_FREQ, frequency));
  return {
    frequency: hz, clarity: peak.clarity,
    midi: Math.round(frequencyToMidi(hz)), noteName: frequencyToNoteName(hz),
  };
}

/**
 * McLeod-style normalized square difference. Normalize by the energy of
 * overlapping samples only. Dividing again by frame length would drive
 * even a pure tone's clarity towards zero on ordinary audio buffers.
 */
function firstStrongPeak(buffer: Float32Array, sampleRate: number): { lag: number; clarity: number } | null {
  const maxLag = Math.min(Math.ceil(sampleRate / MIN_FREQ), Math.floor(buffer.length / 2));
  const values = new Float64Array(maxLag + 2);
  values[0] = 1;
  let crossedZero = false;
  let strongest = 0;
  const peaks: number[] = [];
  for (let lag = 1; lag <= maxLag + 1; lag++) {
    let product = 0;
    let energy = 0;
    for (let i = 0; i < buffer.length - lag; i++) {
      const x = buffer[i];
      const y = buffer[i + lag];
      product += x * y;
      energy += x * x + y * y;
    }
    values[lag] = energy > 0 ? 2 * product / energy : 0;
    if (values[lag] <= 0) crossedZero = true;
    const prev = values[lag - 1];
    if (crossedZero && lag > 1 && prev > values[lag - 2] && prev >= values[lag] && prev >= 0.5) {
      peaks.push(lag - 1);
      strongest = Math.max(strongest, prev);
    }
  }
  // Prefer the earliest comparable peak to avoid octave errors. Refine
  // its position between samples with a parabola through the neighbors.
  const peak = peaks.find(index => values[index] >= strongest * 0.9);
  if (peak === undefined) return null;
  const left = values[peak - 1], center = values[peak], right = values[peak + 1];
  const shift = 0.5 * (left - right) / (left - 2 * center + right);
  return { lag: peak + shift, clarity: Math.min(1, center) };
}
