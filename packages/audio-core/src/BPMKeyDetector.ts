export interface TempoResult { bpm: number; confidence: number; }
export interface KeyResult { key: string; root: number; mode: 'major' | 'minor'; confidence: number; }
const MAJOR_PROFILE = [6.35, 2.23, 3.48, 2.33, 4.38, 4.09, 2.52, 5.19, 2.39, 3.66, 2.29, 2.88];
const MINOR_PROFILE = [6.33, 2.68, 3.52, 5.38, 2.60, 3.53, 2.54, 4.75, 3.98, 2.69, 3.34, 3.17];
const NOTE_NAMES = ['C', 'C#', 'D', 'D#', 'E', 'F', 'F#', 'G', 'G#', 'A', 'A#', 'B'];
export function detectBPM(rmsValues: number[], hopDuration: number = 0.01): TempoResult {
  if (rmsValues.length < 10) { return { bpm: 120, confidence: 0 }; }
  const onsetFunction: number[] = [];
  for (let i = 1; i < rmsValues.length; i++) { onsetFunction.push(Math.max(0, rmsValues[i] - rmsValues[i - 1])); }
  const minBPM = 60;
  const maxBPM = 200;
  const minLag = Math.floor(60 / (maxBPM * hopDuration));
  const maxLag = Math.floor(60 / (minBPM * hopDuration));
  let bestLag = minLag;
  let bestCorrelation = -Infinity;
  for (let lag = minLag; lag <= Math.min(maxLag, onsetFunction.length / 2); lag++) {
    let correlation = 0;
    const n = onsetFunction.length - lag;
    for (let i = 0; i < n; i++) { correlation += onsetFunction[i] * onsetFunction[i + lag]; }
    if (correlation > bestCorrelation) {
      bestCorrelation = correlation;
      bestLag = lag;
    }
  }
  const bpm = Math.round(60 / (bestLag * hopDuration));
  const confidence = Math.min(1, bestCorrelation / (rmsValues.length * 0.01));
  return { bpm: Math.max(minBPM, Math.min(maxBPM, bpm)), confidence };
}
export function detectKey(chroma: number[]): KeyResult {
  if (!chroma || chroma.length < 12) { return { key: 'C major', root: 0, mode: 'major', confidence: 0 }; }
  const chromaSum = chroma.reduce((a, b) => a + b, 0);
  if (chromaSum < 1e-10) { return { key: 'C major', root: 0, mode: 'major', confidence: 0 }; }
  const normalizedChroma = chroma.map(c => c / chromaSum);
  let bestRoot = 0;
  let bestMode: 'major' | 'minor' = 'major';
  let bestCorrelation = -Infinity;
  for (let root = 0; root < 12; root++) {
    const rotated = new Array(12);
    for (let i = 0; i < 12; i++) { rotated[i] = normalizedChroma[(i + root) % 12]; }
    const majorCorr = pearsonCorrelation(rotated, MAJOR_PROFILE);
    if (majorCorr > bestCorrelation) {
      bestCorrelation = majorCorr;
      bestRoot = root;
      bestMode = 'major';
    }
    const minorCorr = pearsonCorrelation(rotated, MINOR_PROFILE);
    if (minorCorr > bestCorrelation) {
      bestCorrelation = minorCorr;
      bestRoot = root;
      bestMode = 'minor';
    }
  }
  const key = `${NOTE_NAMES[bestRoot]} ${bestMode}`;
  const confidence = Math.max(0, bestCorrelation);
  return { key, root: bestRoot, mode: bestMode, confidence };
}
function pearsonCorrelation(a: number[], b: number[]): number {
  const n = Math.min(a.length, b.length);
  if (n === 0) return 0;
  const meanA = a.reduce((s, v) => s + v, 0) / n;
  const meanB = b.reduce((s, v) => s + v, 0) / n;
  let num = 0, denA = 0, denB = 0;
  for (let i = 0; i < n; i++) {
    const da = a[i] - meanA;
    const db = b[i] - meanB;
    num += da * db;
    denA += da * da;
    denB += db * db;
  }
  const den = Math.sqrt(denA * denB);
  return den < 1e-10 ? 0 : num / den;
}
