import type { PitchData } from './types.js';
import { frequencyToMidi, frequencyToNoteName, clampFrequency } from './PitchUtils.js';
import { Logger } from './Logger.js';
import { createRequire } from 'module';
let yinDetector: ((buffer: Float32Array) => number | null) | null = null;
let lastSampleRate = 0;
function getYinDetector(
  sampleRate: number,
): (buffer: Float32Array) => number | null {
  if (yinDetector && lastSampleRate === sampleRate) return yinDetector;
  const req = createRequire(import.meta.url);
  const pitchfinder = req('pitchfinder');
  yinDetector = pitchfinder.YIN({ sampleRate, threshold: 0.2 });
  lastSampleRate = sampleRate;
  return yinDetector!;
}
export function detectPitch(
  buffer: Float32Array, sampleRate: number,
): PitchData | null {
  if (!buffer || buffer.length === 0) return null;
  let clean = buffer;
  for (let i = 0; i < buffer.length; i++) {
    if (!Number.isFinite(buffer[i])) {
      clean = new Float32Array(buffer.length);
      for (let j = 0; j < buffer.length; j++) clean[j] = Number.isFinite(buffer[j]) ? buffer[j] : 0;
      break;
    }
  }
  const rms = Math.sqrt(clean.reduce((sum, s) => sum + s * s, 0) / clean.length,);
  if (!Number.isFinite(rms) || rms < 0.01) return null;
  try {
    const detect = getYinDetector(sampleRate);
    const freq = detect(clean);
    if (!freq || freq < 20 || freq > 8000) return null;
    const clampedFreq = clampFrequency(freq);
    const midi = frequencyToMidi(clampedFreq);
    const noteName = frequencyToNoteName(clampedFreq);
    const clarity = Math.min(1, rms * 3);
    return { frequency: clampedFreq, clarity, midi, noteName };
  } catch (err) {
    Logger.warn('PitchExtractor', 'pitchfinder not available. Pitch detection disabled. Install with: npm install pitchfinder');
    return null;
  }
}
