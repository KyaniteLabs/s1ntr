import type { AestheticReport, AestheticViolation, DesignConstraints, PerceptualAudioInput, PerceptualMediaInput, SoundConstraints, } from '../types.js';
import type { LIRCodeToken } from '../../core/lir/types.js';
const GAIN_WARNING_THRESHOLD = 0.8;
const CONSONANT_INTERVALS = new Set([0, 3, 4, 5, 7, 8, 9, 12]);
const DISSONANT_INTERVALS = new Set([1, 6, 11]);
function extractFrequencies(code: string): number[] {
  const freqs: number[] = [];
  const freqValueRe = /\.frequency(?:\.value)?\s*=\s*([\d.]+)/g;
  for (const m of code.matchAll(freqValueRe)) {
    const val = parseFloat(m[1]);
    if (val > 0 && val < 20000) freqs.push(val);
  }
  const freqMethodRe = /(?:setFrequency|frequency\.setTargetAtTime)\s*\(\s*([\d.]+)/g;
  for (const m of code.matchAll(freqMethodRe)) {
    const val = parseFloat(m[1]);
    if (val > 0 && val < 20000) freqs.push(val);
  }
  return freqs;
}
function extractGainValues(code: string): number[] {
  const gains: number[] = [];
  const gainRe = /\.gain(?:\.value)?\s*=\s*([\d.]+)/g;
  for (const m of code.matchAll(gainRe)) { gains.push(parseFloat(m[1])); }
  return gains;
}
function freqToMidi(freq: number): number { return 69 + 12 * Math.log2(freq / 440); }
function getSemitoneInterval(midiA: number, midiB: number): number {
  const semitones = Math.abs(Math.round(midiA) - Math.round(midiB));
  return semitones % 12;
}
interface HarmonyResult { consonantRatio: number; dissonantIntervals: number[]; }
function analyzeHarmony(frequencies: number[]): HarmonyResult {
  if (frequencies.length < 2) { return { consonantRatio: 1.0, dissonantIntervals: [] }; }
  const midiNotes = frequencies.map(freqToMidi);
  let totalPairs = 0;
  let consonantPairs = 0;
  const dissonantIntervals: number[] = [];
  for (let i = 0; i < midiNotes.length; i++) {
    for (let j = i + 1; j < midiNotes.length; j++) {
      const interval = getSemitoneInterval(midiNotes[i], midiNotes[j]);
      totalPairs++;
      if (CONSONANT_INTERVALS.has(interval)) { consonantPairs++; }
      if (DISSONANT_INTERVALS.has(interval)) { dissonantIntervals.push(interval); }
    }
  }
  const consonantRatio = totalPairs > 0 ? consonantPairs / totalPairs : 1.0;
  return { consonantRatio, dissonantIntervals };
}
const NOTE_OFFSETS: Readonly<Record<string, number>> = { c: 0, d: 2, e: 4, f: 5, g: 7, a: 9, b: 11 };
function extractNoteFrequencies(code: string): number[] {
  const freqs: number[] = [];
  for (const m of code.matchAll(/\bnote\s*\(\s*['"]([^'"]+)['"]/gi)) {
    for (const tok of m[1]!.matchAll(/\b([a-g])([#b]?)(-?\d)\b/gi)) {
      const base = NOTE_OFFSETS[tok[1]!.toLowerCase()];
      if (base === undefined) continue;
      const acc = tok[2] === '#' ? 1 : tok[2] === 'b' ? -1 : 0;
      const oct = parseInt(tok[3]!, 10);
      const midi = (oct + 1) * 12 + base + acc;
      freqs.push(440 * Math.pow(2, (midi - 69) / 12));
    }
  }
  return freqs;
}
function radix2FftMag(frame: Float32Array): Float32Array {
  const n = frame.length;
  const re = new Float64Array(n);
  const im = new Float64Array(n);
  for (let i = 0; i < n; i++) re[i] = frame[i]! * (0.5 - 0.5 * Math.cos((2 * Math.PI * i) / (n - 1)));
  for (let i = 1, j = 0; i < n; i++) {
    let bit = n >> 1;
    for (; j & bit; bit >>= 1) j ^= bit;
    j ^= bit;
    if (i < j) { const t = re[i]!; re[i] = re[j]!; re[j] = t; }
  }
  for (let len = 2; len <= n; len <<= 1) {
    const ang = (-2 * Math.PI) / len;
    const wlenRe = Math.cos(ang);
    const wlenIm = Math.sin(ang);
    for (let i = 0; i < n; i += len) {
      let wRe = 1;
      let wIm = 0;
      for (let j = 0; j < len / 2; j++) {
        const uRe = re[i + j]!;
        const uIm = im[i + j]!;
        const vRe = re[i + j + len / 2]! * wRe - im[i + j + len / 2]! * wIm;
        const vIm = re[i + j + len / 2]! * wIm + im[i + j + len / 2]! * wRe;
        re[i + j] = uRe + vRe; im[i + j] = uIm + vIm;
        re[i + j + len / 2] = uRe - vRe; im[i + j + len / 2] = uIm - vIm;
        const nextWRe = wRe * wlenRe - wIm * wlenIm;
        wIm = wRe * wlenIm + wIm * wlenRe;
        wRe = nextWRe;
      }
    }
  }
  const mag = new Float32Array(n / 2);
  for (let k = 0; k < n / 2; k++) mag[k] = Math.hypot(re[k]!, im[k]!);
  return mag;
}
function analyzePerceptualAudio(
  audio: PerceptualAudioInput, constraints: SoundConstraints,
): { score: number; violations: AestheticViolation[] } {
  const { samples, sampleRate } = audio;
  const violations: AestheticViolation[] = [];
  if (samples.length === 0 || sampleRate <= 0) return { score: 0, violations: [{ rule: 'empty-audio', severity: 'warning', message: 'Audio buffer is empty' }] };
  let sumSq = 0;
  let sum = 0;
  let peak = 0;
  let clipped = 0;
  for (let i = 0; i < samples.length; i++) {
    const v = samples[i]!;
    if (!Number.isFinite(v)) {
      return { score: 0.05, violations: [{ rule: 'audio-non-finite', severity: 'error', message: 'Audio buffer contains non-finite (NaN/Infinity) samples' }] };
    }
    sum += v;
    sumSq += v * v;
    const av = Math.abs(v);
    if (av > peak) peak = av;
    if (av >= 0.999) clipped += 1;
  }
  const rms = Math.sqrt(sumSq / samples.length);
  const dcOffset = Math.abs(sum / samples.length);
  const clipRatio = clipped / samples.length;
  const winLen = Math.max(64, Math.floor(sampleRate * 0.01));
  let winCount = 0;
  let winMin = Infinity;
  let winMax = -Infinity;
  for (let s = 0; s + winLen <= samples.length; s += winLen) {
    let w = 0;
    for (let i = 0; i < winLen; i++) w += samples[s + i]! * samples[s + i]!;
    const r = Math.sqrt(w / winLen);
    if (r > 1e-4) {
      winCount += 1;
      if (r < winMin) winMin = r;
      if (r > winMax) winMax = r;
    }
  }
  const dynDb = winCount >= 2 && winMin > 0 ? 20 * Math.log10(winMax / winMin) : 0;
  const fftSize = 1024;
  const hop = 512;
  const frame = new Float32Array(fftSize);
  let roughnessSum = 0;
  let frameCount = 0;
  for (let pos = 0; pos === 0 || pos + fftSize <= samples.length; pos += hop) {
    frame.fill(0);
    const copyLen = Math.min(fftSize, samples.length - pos);
    frame.set(samples.subarray(pos, pos + copyLen));
    const mag = radix2FftMag(frame);
    const peaks: Array<{ f: number; a: number }> = [];
    for (let k = 2; k < mag.length - 1; k++) {
      if (mag[k]! > mag[k - 1]! && mag[k]! >= mag[k + 1]! && mag[k]! > 0.5) {
        peaks.push({ f: (k * sampleRate) / fftSize, a: mag[k]! });
      }
    }
    peaks.sort((a, b) => b.a - a.a);
    const top = peaks.slice(0, 8);
    let rFrame = 0;
    for (let i = 0; i < top.length; i++) {
      for (let j = i + 1; j < top.length; j++) {
        const fMin = Math.min(top[i]!.f, top[j]!.f);
        const df = Math.abs(top[i]!.f - top[j]!.f);
        const s = 0.24 / (0.021 * fMin + 19);
        const x = s * df;
        const diss = Math.exp(-3.5 * x) - Math.exp(-5.75 * x);
        rFrame += Math.min(top[i]!.a, top[j]!.a) * Math.max(0, diss);
      }
    }
    const maxA = top[0]?.a ?? 1;
    roughnessSum += Math.min(1, rFrame / Math.max(1e-3, maxA * 2));
    frameCount += 1;
    if (samples.length < fftSize) break;
  }
  const roughness = frameCount > 0 ? roughnessSum / frameCount : 0;
  let score = 0.9 - roughness * 0.45;
  if (rms < 1e-4) {
    violations.push({ rule: 'audio-silent', severity: 'warning', message: 'Audio buffer is effectively silent' });
    score = 0.1;
  }
  if (clipRatio > 0.005) {
    violations.push({ rule: 'audio-clipping', severity: 'warning', message: `Digital clipping detected on ${(clipRatio * 100).toFixed(2)}% of samples` });
    score -= Math.min(0.35, clipRatio * 10);
  }
  if (dcOffset > 0.05) {
    violations.push({ rule: 'dc-offset', severity: 'warning', message: `DC offset ${dcOffset.toFixed(3)} exceeds 0.05 threshold` });
    score -= 0.15;
  }
  if (roughness > constraints.maxDissonance) {
    violations.push({ rule: 'spectral-roughness', severity: 'warning', message: `STFT Plomp-Levelt roughness ${roughness.toFixed(2)} exceeds ${constraints.maxDissonance}` });
  }
  if (dynDb >= 12) score += 0.08;
  return { score: Math.max(0, Math.min(1, score)), violations };
}
function hasAudioContent(code: string): boolean {
  return (
    /\.frequency/.test(code) ||
    /\.gain/.test(code) ||
    /OscillatorNode|AudioContext|oscillator/i.test(code) ||
    /createOscillator|createGain/i.test(code) ||
    /\b(?:setcpm|stage\.score)\s*\(/.test(code) ||
    /\bTone\.(?:Synth|PolySynth|FMSynth|Transport)\b/.test(code) ||
    /\bnote\s*\(\s*['"]/.test(code)
  );
}
export function analyzeSoundHarmony(
  code: string, constraints: DesignConstraints, media?: PerceptualMediaInput,
): AestheticReport {
  const audioResult = media?.audio ? analyzePerceptualAudio(media.audio, constraints.sound) : null;
  const violations: AestheticViolation[] = [];
  const soundConstraints: SoundConstraints = constraints.sound;
  if (!hasAudioContent(code) && !audioResult) { return { score: 0.5, violations: [], passed: true, timestamp: Date.now(), applicable: false, }; }
  const frequencies = [...extractFrequencies(code), ...extractNoteFrequencies(code)];
  const { consonantRatio, dissonantIntervals } = analyzeHarmony(frequencies);
  if (hasAudioContent(code) && dissonantIntervals.length > 0 && consonantRatio < (1 - soundConstraints.maxDissonance)) {
    violations.push({
      rule: 'dissonance',
      severity: 'warning',
      message: `Dissonant interval(s) detected: ${dissonantIntervals.map(i => `${i} semitones`).join(', ')}`,
    });
  }
  const gains = extractGainValues(code);
  for (const gain of gains) {
    if (gain > GAIN_WARNING_THRESHOLD) {
      violations.push({
        rule: 'excessive-gain',
        severity: 'warning',
        message: `Gain value ${gain} exceeds safe threshold of ${GAIN_WARNING_THRESHOLD}`,
      });
    }
  }
  let score = 0.5;
  if (frequencies.length >= 2) {
    score = consonantRatio;
  } else if (frequencies.length === 1) {
    score = 0.62;
    violations.push({
      rule: 'static-drone',
      severity: 'info',
      message: 'Only one pitch/frequency detected; add harmonic motion or rhythmic phrasing',
    });
  }
  const hasReverbWash = /\.room\s*\(\s*(0?\.[6-9]\d*|1(?:\.0+)?)\s*\)/.test(code)
    || /reverb[\s\S]{0,60}wet\s*:\s*(0?\.[7-9]\d*|1(?:\.0+)?)/i.test(code);
  if (hasReverbWash) {
    violations.push({
      rule: 'reverb-mask-wash',
      severity: 'warning',
      message: 'Heavy reverb/wet wash (>= 0.65 room / 0.70 wet) masks articulation and dry transients',
    });
    score -= 0.28;
  }
  const isLoopPattern = /\b(?:setcpm|note\s*\(|s\s*\(|Tone\.(?:Sequence|Loop|Pattern))\b/.test(code);
  const hasRestsOrVariation = /~|\bnull\b|\.every\s*\(|\.sometimes\s*\(|\.mask\s*\(/.test(code);
  if (isLoopPattern && !hasRestsOrVariation) {
    violations.push({
      rule: 'unphrased-zero-rest-loop',
      severity: 'warning',
      message: 'Pattern lacks rests (~ / null) or structural phrase variation (.every / .mask)',
    });
    score -= 0.18;
  }
  if (gains.some(g => g > GAIN_WARNING_THRESHOLD)) { score -= 0.15; }
  if (audioResult) {
    score = hasAudioContent(code) ? score * 0.3 + audioResult.score * 0.7 : audioResult.score;
    violations.push(...audioResult.violations);
  }
  score = Math.max(0, Math.min(1, score));
  const passed = violations.every(v => v.severity !== 'error') && score >= constraints.general.minAestheticScore;
  return { score: Math.round(score * 1000) / 1000, violations, passed, timestamp: Date.now(), };
}
const AUDIO_API_PATTERNS = ['OscillatorNode', 'AudioContext', 'createOscillator', 'createGain'];
export function analyzeSoundHarmonyLIR(
  tokens: LIRCodeToken[], constraints: DesignConstraints,
): AestheticReport {
  const violations: AestheticViolation[] = [];
  const soundConstraints: SoundConstraints = constraints.sound;
  const audioTokens = tokens.filter(t => {
    const hasAudioCalls = t.relationships.calls.some(c => AUDIO_API_PATTERNS.some(p => c.includes(p)),);
    const hasAudioImports = t.relationships.imports.some(imp =>
      /audio|sound|oscillator|tone/i.test(imp),
    );
    const hasFreqInSource = /\.frequency/.test(t.source) || /\.gain/.test(t.source);
    return hasAudioCalls || hasAudioImports || hasFreqInSource;
  });
  if (audioTokens.length === 0) { return { score: 0.5, violations: [], passed: true, timestamp: Date.now(), applicable: false, }; }
  const combinedSource = audioTokens.map(t => t.source).join('\n');
  const frequencies = extractFrequencies(combinedSource);
  const { consonantRatio, dissonantIntervals } = analyzeHarmony(frequencies);
  if (dissonantIntervals.length > 0 && consonantRatio < (1 - soundConstraints.maxDissonance)) {
    violations.push({
      rule: 'dissonance',
      severity: 'warning',
      message: `Dissonant interval(s) detected: ${dissonantIntervals.map(i => `${i} semitones`).join(', ')}`,
    });
  }
  const gains = extractGainValues(combinedSource);
  for (const gain of gains) {
    if (gain > GAIN_WARNING_THRESHOLD) {
      violations.push({
        rule: 'excessive-gain',
        severity: 'warning',
        message: `Gain value ${gain} exceeds safe threshold of ${GAIN_WARNING_THRESHOLD}`,
      });
    }
  }
  let score = 0.5;
  if (frequencies.length >= 2) { score = consonantRatio; } else if (frequencies.length === 1) {
    score = 0.62;
    violations.push({
      rule: 'static-drone',
      severity: 'info',
      message: 'Only one pitch/frequency detected; add harmonic motion or rhythmic phrasing',
    });
  }
  const audioChainComplete = audioTokens.some(t =>
    t.relationships.importGraph.some(ig =>
      /audio|sound|oscillator/i.test(ig.module),
    ),
  );
  if (audioChainComplete) score += 0.05;
  if (gains.some(g => g > GAIN_WARNING_THRESHOLD)) score -= 0.15;
  score = Math.max(0, Math.min(1, score));
  const passed = violations.every(v => v.severity !== 'error') && score >= constraints.general.minAestheticScore;
  return { score: Math.round(score * 1000) / 1000, violations, passed, timestamp: Date.now(), };
}