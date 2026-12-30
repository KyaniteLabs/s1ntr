export interface PitchDetectionResult { frequency: number | null; clarity: number; midi: number | null; noteName: string | null; }
const MIN_FREQ = 50;
const MAX_FREQ = 2000;
export function detectPitch(buffer: Float32Array, sampleRate: number): PitchDetectionResult {
  if (!buffer || buffer.length === 0) { return { frequency: null, clarity: 0, midi: null, noteName: null }; }
  const rms = Math.sqrt(buffer.reduce((sum, s) => sum + s * s, 0) / buffer.length);
  if (rms < 0.01) { return { frequency: null, clarity: 0, midi: null, noteName: null }; }
  const emphasized = new Float32Array(buffer.length);
  emphasized[0] = buffer[0];
  for (let i = 1; i < buffer.length; i++) { emphasized[i] = buffer[i] - 0.97 * buffer[i - 1]; }
  const windowed = applyHannWindow(emphasized);
  const { lag, clarity } = autocorrelation(windowed, sampleRate);
  if (lag === null || clarity < 0.1) { return { frequency: null, clarity, midi: null, noteName: null }; }
  const frequency = sampleRate / lag;
  if (frequency < MIN_FREQ || frequency > MAX_FREQ) { return { frequency: null, clarity: clarity * 0.5, midi: null, noteName: null }; }
  const midi = Math.round(69 + 12 * Math.log2(frequency / 440));
  const noteName = midiToNoteName(midi);
  return { frequency, clarity, midi, noteName };
}
function autocorrelation(
  buffer: Float32Array, sampleRate: number,
): { lag: number | null; clarity: number } {
  const minLag = Math.floor(sampleRate / MAX_FREQ);
  const maxLag = Math.min(Math.floor(sampleRate / MIN_FREQ), Math.floor(buffer.length / 2));
  if (maxLag <= minLag) { return { lag: null, clarity: 0 }; }
  let bestLag = minLag;
  let bestCorrelation = -Infinity;
  let sumSq = 0;
  for (let i = 0; i < buffer.length; i++) { sumSq += buffer[i] * buffer[i]; }
  const norm = Math.sqrt(sumSq);
  if (norm < 1e-10) return { lag: null, clarity: 0 };
  for (let lag = minLag; lag <= maxLag; lag++) {
    let correlation = 0;
    const n = buffer.length - lag;
    for (let i = 0; i < n; i++) { correlation += buffer[i] * buffer[i + lag]; }
    correlation /= (n * norm * norm);
    if (correlation > bestCorrelation) {
      bestCorrelation = correlation;
      bestLag = lag;
    }
  }
  const clarity = Math.max(0, bestCorrelation);
  return { lag: bestLag, clarity };
}
function applyHannWindow(buffer: Float32Array): Float32Array {
  const windowed = new Float32Array(buffer.length);
  const n = buffer.length;
  for (let i = 0; i < n; i++) {
    const window = 0.5 * (1 - Math.cos((2 * Math.PI * i) / (n - 1)));
    windowed[i] = buffer[i] * window;
  }
  return windowed;
}
function midiToNoteName(midi: number): string {
  const noteNames = ['C', 'C#', 'D', 'D#', 'E', 'F', 'F#', 'G', 'G#', 'A', 'A#', 'B'];
  const octave = Math.floor(midi / 12) - 1;
  const noteIndex = ((midi % 12) + 12) % 12;
  return `${noteNames[noteIndex]}${octave}`;
}
