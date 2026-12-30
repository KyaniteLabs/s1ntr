import { createHash } from 'node:crypto';
import { CHORD_INTERVALS, EXTENDED_CHORD_INTERVALS, deriveParametricMusicPlan, generateExtendedProgression, getScaleNotes, noteToMidi } from './TheoryEngine.js';
import { generateEuclideanPattern } from './EuclideanRhythm.js';
import { MUSIC_SOUND_SUPPORTED_CONTRACT_IDS, creativeThesisIdentity, CREATIVE_PRINCIPLE_MANIFEST, projectCreativePrinciple, type CreativeThesis } from '../creative-intelligence/CreativeIntelligence.js';

export const MUSIC_SOUND_ARTIFACT_SCHEMA = 'sinter.music-sound-artifact' as const;
export const MUSIC_SOUND_ARTIFACT_VERSION = 1 as const;
export const MUSIC_SOUND_RUNTIME_ID = 'sinter.deterministic-audio-runtime/v1' as const;
export const MUSIC_SOUND_AUDIO_CLOCK_ID = 'sample-clock:8000hz/mono/pcm16' as const;
export function audioClockIdForRate(sampleRate: number): string {
  return `sample-clock:${sampleRate}hz/mono/pcm16`;
}
export const MUSIC_SOUND_REVISION_MAX = 1 as const;
const SAMPLE_RATE = 8000;
const PARAMETRIC_SAMPLE_RATE = 22050;
const DURATION_SECONDS = 4;
const BPM = 96;
const KEY = 'C';
const SCALE = 'major';
const PROGRESSION = 'I-V-vi-IV';

export interface MusicSoundTarget {
  readonly bpm: number;
  readonly key: string;
  readonly scale: string;
  readonly progression: string;
  readonly rhythm: { readonly steps: number; readonly pulses: number; readonly pattern: readonly number[] };
  readonly dynamics: { readonly baselineAccent: number; readonly revisedAccent: number };
  readonly timbre: { readonly waveform: 'additive-sine'; readonly harmonics: readonly number[] };
}
export interface MusicSoundMeasurements {
  readonly sampleRate: number;
  readonly durationSeconds: number;
  readonly sampleCount: number;
  readonly rms: number;
  readonly peak: number;
  readonly dynamicRangeDb: number;
  readonly onsetCount: number;
  readonly spectralCentroidHz: number;
  readonly spectralFlatness?: number;
  readonly harmonicEnergyRatio?: number;
  readonly restRatio?: number;
}
export interface MusicSoundProvenance {
  readonly artifactId: string;
  readonly artifactDigest: string;
  readonly runtimeId: typeof MUSIC_SOUND_RUNTIME_ID;
  readonly audioClockId: string;
  readonly capture: { readonly sampleRate: number; readonly channels: 1; readonly format: 'pcm16-le'; readonly schedule: string };
  readonly thesisId: string;
  readonly selectedContractIds: readonly string[];
  readonly contractProjectionDigests: Readonly<Record<string, string>>;
}
export interface MusicSoundEvidence {
  readonly schema: typeof MUSIC_SOUND_ARTIFACT_SCHEMA;
  readonly artifactDigest: string;
  readonly target: MusicSoundTarget;
  readonly observed: MusicSoundMeasurements;
  readonly provenance: MusicSoundProvenance;
  readonly observedDimensions: readonly string[];
  readonly unmeasuredDimensions: readonly string[];
}
export interface MusicSoundRevisionEvidence {
  readonly attempted: boolean;
  readonly revisionCount: number;
  readonly maximum: typeof MUSIC_SOUND_REVISION_MAX;
  readonly trigger: string;
  readonly before: MusicSoundEvidence;
  readonly after: MusicSoundEvidence;
}
export interface DeterministicMusicArtifact {
  readonly schema: typeof MUSIC_SOUND_ARTIFACT_SCHEMA;
  readonly version: typeof MUSIC_SOUND_ARTIFACT_VERSION;
  readonly mimeType: 'audio/wav';
  readonly audioBase64: string;
  readonly playableDataUri: string;
  readonly code: string;
  readonly evidence: MusicSoundEvidence;
  readonly revision: MusicSoundRevisionEvidence;
}

function freeze<T>(value: T): T {
  if (value && typeof value === 'object' && !Object.isFrozen(value)) {
    Object.freeze(value);
    for (const child of Object.values(value as Record<string, unknown>)) freeze(child);
  }
  return value;
}
function target(principleId: string): MusicSoundTarget {
  const rhythm = principleId === 'music-rhythm' ? { bpm: 132, steps: 12, pulses: 5 } : { bpm: BPM, steps: 8, pulses: 3 };
  return freeze({
    bpm: rhythm.bpm,
    key: principleId === 'music-harmony' ? 'D' : KEY,
    scale: principleId === 'music-harmony' ? 'minor' : SCALE,
    progression: principleId === 'music-harmony' ? 'I-vi-IV-V' : PROGRESSION,
    rhythm: { steps: rhythm.steps, pulses: rhythm.pulses, pattern: generateEuclideanPattern(rhythm.steps, rhythm.pulses) },
    dynamics: principleId === 'music-dynamics' ? { baselineAccent: 0.08, revisedAccent: 0.95 } : { baselineAccent: 0.15, revisedAccent: 0.65 },
    timbre: { waveform: 'additive-sine', harmonics: principleId === 'music-timbre' ? [1, 0.7, 0.45, 0.3] : [1, 0.2, 0.06] },
  });
}
function contractProvenance(id: string): Readonly<Record<string, string>> {
  return { [id]: createHash('sha256').update(projectCreativePrinciple(CREATIVE_PRINCIPLE_MANIFEST.contracts[id])).digest('hex') };
}
function selectedContract(thesis: CreativeThesis): { thesisId: string; principleId: string } {
  const identity = creativeThesisIdentity(thesis);
  if (!(MUSIC_SOUND_SUPPORTED_CONTRACT_IDS as readonly string[]).includes(identity.principleId)) {
    throw new Error('Music artifact requires an exact supported music/sound Creative Thesis');
  }
  return { thesisId: identity.thesisId, principleId: identity.principleId };
}
function frequency(midi: number): number { return 440 * Math.pow(2, (midi - 69) / 12); }
function harmonicVoice(freq: number, time: number, harmonics: readonly number[], sampleRate: number): number {
  const nyquist = sampleRate * 0.45;
  return harmonics.reduce((sum, weight, index) => {
    const f = freq * (index + 1);
    return f >= nyquist ? sum : sum + weight * Math.sin(2 * Math.PI * f * time);
  }, 0);
}

export function renderSamples(
  accent: number,
  musicalTarget: MusicSoundTarget = target('music-dynamics'),
  sampleRate: number = SAMPLE_RATE,
  withPhraseRests: boolean = false,
): Float32Array {
  const samples = new Float32Array(sampleRate * DURATION_SECONDS);
  const progression = generateExtendedProgression(musicalTarget.key, musicalTarget.progression, 2);
  const scaleNotes = getScaleNotes(musicalTarget.key, musicalTarget.scale, 3, 5);
  const stepSeconds = 60 / musicalTarget.bpm / 2;
  const chordNotes = progression.map((chord) => {
    const root = noteToMidi(chord.root, 3);
    const intervals = EXTENDED_CHORD_INTERVALS[chord.type] ?? CHORD_INTERVALS[chord.type] ?? CHORD_INTERVALS.major;
    return intervals.map((interval) => root + interval);
  });
  for (let index = 0; index < samples.length; index++) {
    const time = index / sampleRate;
    const beat = (time * musicalTarget.bpm) / 60;
    const step = Math.floor(beat * 2);
    const phase = (time % stepSeconds) / stepSeconds;
    const totalBeats = (DURATION_SECONDS * musicalTarget.bpm) / 60;
    const phraseBeats = totalBeats < 8 ? 4 : 8;
    const inPhraseBreath = withPhraseRests && ((beat % phraseBeats) >= phraseBeats - 0.85);
    const isOnset = !inPhraseBreath && musicalTarget.rhythm.pattern[step % musicalTarget.rhythm.steps] === 1 && phase < 0.92;
    const chord = chordNotes[Math.floor(beat / 2) % chordNotes.length]!;
    const chordRoot = frequency(chord[0]!);
    const note = scaleNotes[Math.floor(beat * 2) % scaleNotes.length]!;
    const attack = Math.min(1, phase / 0.08);
    const release = Math.max(0, 1 - Math.max(0, phase - 0.6) / 0.32);
    const envelope = isOnset ? attack * release : 0;
    const breathGate = inPhraseBreath ? 0.08 : 1;
    const pad = harmonicVoice(chordRoot / 2, time, [0.4, 0.12], sampleRate) * 0.08 * breathGate;
    const harmony = chord.reduce((sum, midi) => sum + harmonicVoice(frequency(midi), time, musicalTarget.timbre.harmonics, sampleRate), 0) / chord.length;
    const melody = harmonicVoice(frequency(note), time, musicalTarget.timbre.harmonics, sampleRate) * envelope * (0.22 + accent * 0.42);
    const bass = Math.sin((2 * Math.PI * chordRoot) / 2 * time) * (0.06 * breathGate + envelope * 0.08);
    samples[index] = Math.max(-0.95, Math.min(0.95, pad + harmony * envelope * (0.08 + accent * 0.14) + melody + bass));
  }
  return samples;
}

function hannFftMagnitude(frame: Float32Array): Float32Array {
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

export function measureAudio(
  samples: Float32Array,
  sampleRate: number = SAMPLE_RATE,
  includeExtendedMetrics: boolean = false,
): MusicSoundMeasurements {
  if (samples.length === 0) {
    return freeze({
      sampleRate, durationSeconds: 0, sampleCount: 0, rms: 0, peak: 0, dynamicRangeDb: 0, onsetCount: 0, spectralCentroidHz: 0,
      ...(includeExtendedMetrics ? { spectralFlatness: 0, harmonicEnergyRatio: 0, restRatio: 1 } : {}),
    });
  }
  let sumSq = 0;
  let peak = 0;
  for (let i = 0; i < samples.length; i++) {
    const raw = samples[i]!;
    const value = Number.isFinite(raw) ? raw : 0;
    sumSq += value * value;
    const av = Math.abs(value);
    if (av > peak) peak = av;
  }
  const rms = Math.sqrt(sumSq / samples.length);
  const windowSize = Math.max(80, Math.round(sampleRate * 0.01));
  const windows: number[] = [];
  let nonZeroCount = 0;
  let quietWindows = 0;
  let nonZeroMin = Infinity;
  let nonZeroMax = -Infinity;
  for (let start = 0; start + windowSize <= samples.length; start += windowSize) {
    let wSum = 0;
    for (let i = 0; i < windowSize; i++) {
      const raw = samples[start + i]!;
      const value = Number.isFinite(raw) ? raw : 0;
      wSum += value * value;
    }
    const wRms = Math.sqrt(wSum / windowSize);
    windows.push(wRms);
    if (wRms < 0.025) quietWindows += 1;
    if (wRms > 0.0001) {
      nonZeroCount += 1;
      if (wRms < nonZeroMin) nonZeroMin = wRms;
      if (wRms > nonZeroMax) nonZeroMax = wRms;
    }
  }
  const dynamicRangeDb = nonZeroCount === 0 || nonZeroMin <= 0 ? 0 : 20 * Math.log10(nonZeroMax / nonZeroMin);
  const fftSize = sampleRate >= 16000 ? 1024 : 512;
  const hop = fftSize;
  const frameBuf = new Float32Array(fftSize);
  let weightedFrequency = 0;
  let magnitudeTotal = 0;
  let onsetCount = 0;
  let flatnessSum = 0;
  let harmonicRatioSum = 0;
  let frameCount = 0;
  let prevMag: Float32Array | null = null;
  for (let start = 0; start === 0 || start + fftSize <= samples.length; start += hop) {
    frameBuf.fill(0);
    const len = Math.min(fftSize, samples.length - start);
    for (let i = 0; i < len; i++) {
      const raw = samples[start + i]!;
      frameBuf[i] = Number.isFinite(raw) ? raw : 0;
    }
    const mag = hannFftMagnitude(frameBuf);
    let flux = 0;
    let logSum = 0;
    let arithSum = 0;
    let totalE = 0;
    const peakMags: number[] = [];
    for (let bin = 1; bin < mag.length; bin++) {
      const m = mag[bin]!;
      weightedFrequency += (m * bin * sampleRate) / fftSize;
      magnitudeTotal += m;
      logSum += Math.log(m + 1e-9);
      arithSum += m;
      totalE += m * m;
      if (bin > 1 && bin < mag.length - 1 && m > mag[bin - 1]! && m >= mag[bin + 1]!) peakMags.push(m * m);
      if (prevMag && m > prevMag[bin]!) flux += m - prevMag[bin]!;
    }
    const bins = mag.length - 1;
    if (bins > 0 && arithSum > 1e-8) flatnessSum += Math.exp(logSum / bins) / (arithSum / bins);
    if (totalE > 1e-9) {
      peakMags.sort((a, b) => b - a);
      const topE = peakMags.slice(0, 6).reduce((acc, v) => acc + v, 0);
      harmonicRatioSum += Math.min(1, topE / totalE);
    }
    frameCount += 1;
    if (prevMag && flux > 12) onsetCount += 1;
    prevMag = mag;
    if (samples.length < fftSize) break;
  }
  if (onsetCount === 0) {
    for (let index = 1; index < windows.length; index++) if (windows[index]! > windows[index - 1]! * 1.35) onsetCount++;
  }
  return freeze({
    sampleRate,
    durationSeconds: samples.length / sampleRate,
    sampleCount: samples.length,
    rms,
    peak,
    dynamicRangeDb,
    onsetCount,
    spectralCentroidHz: magnitudeTotal === 0 ? 0 : weightedFrequency / magnitudeTotal,
    ...(includeExtendedMetrics ? {
      spectralFlatness: frameCount > 0 ? Math.round((flatnessSum / frameCount) * 10000) / 10000 : 0,
      harmonicEnergyRatio: frameCount > 0 ? Math.round((harmonicRatioSum / frameCount) * 10000) / 10000 : 0,
      restRatio: windows.length > 0 ? Math.round((quietWindows / windows.length) * 10000) / 10000 : 0,
    } : {}),
  });
}

function wavBytes(samples: Float32Array, sampleRate: number = SAMPLE_RATE): Uint8Array {
  const bytes = new Uint8Array(44 + samples.length * 2);
  const view = new DataView(bytes.buffer);
  const write = (offset: number, value: string) => [...value].forEach((char, index) => view.setUint8(offset + index, char.charCodeAt(0)));
  write(0, 'RIFF'); view.setUint32(4, bytes.length - 8, true); write(8, 'WAVE'); write(12, 'fmt ');
  view.setUint32(16, 16, true); view.setUint16(20, 1, true); view.setUint16(22, 1, true);
  view.setUint32(24, sampleRate, true); view.setUint32(28, sampleRate * 2, true); view.setUint16(32, 2, true); view.setUint16(34, 16, true); write(36, 'data'); view.setUint32(40, samples.length * 2, true);
  samples.forEach((sample, index) => view.setInt16(44 + index * 2, Math.round(sample * 32767), true));
  return bytes;
}

function evidenceFor(
  bytes: Uint8Array,
  samples: Float32Array,
  thesis: CreativeThesis,
  musicalTarget: MusicSoundTarget,
  opts: { sampleRate?: number; schedule?: string; measureAll?: boolean } = {},
): MusicSoundEvidence {
  const sampleRate = opts.sampleRate ?? SAMPLE_RATE;
  const schedule = opts.schedule ?? 'sample-index = floor(time * 8000), fixed 80-sample RMS windows, 256-sample centroid DFT';
  const measureAll = opts.measureAll ?? false;
  const artifactDigest = createHash('sha256').update(bytes).digest('hex');
  const selected = selectedContract(thesis);
  const provenance = freeze({
    artifactId: `${MUSIC_SOUND_ARTIFACT_SCHEMA}:${artifactDigest.slice(0, 24)}`,
    artifactDigest,
    runtimeId: MUSIC_SOUND_RUNTIME_ID,
    audioClockId: audioClockIdForRate(sampleRate),
    capture: { sampleRate, channels: 1 as const, format: 'pcm16-le' as const, schedule },
    thesisId: selected.thesisId,
    selectedContractIds: [selected.principleId],
    contractProjectionDigests: contractProvenance(selected.principleId),
  });
  return freeze({
    schema: MUSIC_SOUND_ARTIFACT_SCHEMA,
    artifactDigest,
    target: musicalTarget,
    observed: measureAudio(samples, sampleRate, measureAll),
    provenance,
    observedDimensions: measureAll ? ['rhythm', 'dynamics', 'spectral-content', 'harmony', 'timbre'] : ['rhythm', 'dynamics', 'spectral-content'],
    unmeasuredDimensions: measureAll ? [] : ['harmony', 'timbre'],
  });
}

function htmlForEvidence(evidence: MusicSoundEvidence, audioBase64: string): string {
  const ids = evidence.provenance.selectedContractIds.join(',');
  return `<!DOCTYPE html><html><head><meta charset="utf-8"><title>Sinter deterministic music</title></head><body><audio controls preload="auto" data-artifact-digest="${evidence.artifactDigest}" data-runtime-id="${MUSIC_SOUND_RUNTIME_ID}" data-audio-clock-id="${evidence.provenance.audioClockId}" data-contract-ids="${ids}" src="data:audio/wav;base64,${audioBase64}"></audio></body></html>`;
}

export function createDeterministicMusicArtifact(thesis: CreativeThesis): DeterministicMusicArtifact {
  const selected = selectedContract(thesis);
  const musicalTarget = target(selected.principleId);
  const baselineSamples = renderSamples(musicalTarget.dynamics.baselineAccent, musicalTarget, SAMPLE_RATE, false);
  const baselineBytes = wavBytes(baselineSamples, SAMPLE_RATE);
  const before = evidenceFor(baselineBytes, baselineSamples, thesis, musicalTarget);
  const trigger = before.observed.dynamicRangeDb < 16 ? 'observed.dynamicRangeDb < 16; increase-accent operator selected' : 'observed evidence met the dynamics floor; bounded revision not required';
  const shouldRevise = before.observed.dynamicRangeDb < 16;
  const finalAccent = shouldRevise ? musicalTarget.dynamics.revisedAccent : musicalTarget.dynamics.baselineAccent;
  const finalSamples = shouldRevise ? renderSamples(finalAccent, musicalTarget, SAMPLE_RATE, false) : baselineSamples;
  const finalBytes = shouldRevise ? wavBytes(finalSamples, SAMPLE_RATE) : baselineBytes;
  const after = evidenceFor(finalBytes, finalSamples, thesis, musicalTarget);
  const revision = freeze({ attempted: shouldRevise, revisionCount: shouldRevise ? 1 : 0, maximum: MUSIC_SOUND_REVISION_MAX, trigger, before, after });
  if (revision.revisionCount > MUSIC_SOUND_REVISION_MAX) throw new Error('Music sound revision bound exceeded');
  const audioBase64 = Buffer.from(finalBytes).toString('base64');
  return freeze({ schema: MUSIC_SOUND_ARTIFACT_SCHEMA, version: MUSIC_SOUND_ARTIFACT_VERSION, mimeType: 'audio/wav', audioBase64, playableDataUri: `data:audio/wav;base64,${audioBase64}`, code: htmlForEvidence(after, audioBase64), evidence: after, revision });
}

export function createParametricMusicArtifact(thesis: CreativeThesis, brief: string): DeterministicMusicArtifact {
  selectedContract(thesis);
  const plan = deriveParametricMusicPlan(brief);
  const musicalTarget: MusicSoundTarget = freeze({
    bpm: plan.bpm,
    key: plan.key,
    scale: plan.scale,
    progression: plan.progression,
    rhythm: {
      steps: plan.euclidean.steps,
      pulses: plan.euclidean.pulses,
      pattern: generateEuclideanPattern(plan.euclidean.steps, plan.euclidean.pulses),
    },
    dynamics: { baselineAccent: 0.12 + plan.density * 0.12, revisedAccent: 0.65 + plan.density * 0.25 },
    timbre: { waveform: 'additive-sine' as const, harmonics: plan.harmonics },
  });
  const schedule = `sample-index = floor(time * ${PARAMETRIC_SAMPLE_RATE}), full-buffer Hann STFT fftSize=1024 hop=1024, phrase-rests=true`;
  const baselineSamples = renderSamples(musicalTarget.dynamics.baselineAccent, musicalTarget, PARAMETRIC_SAMPLE_RATE, true);
  const baselineBytes = wavBytes(baselineSamples, PARAMETRIC_SAMPLE_RATE);
  const before = evidenceFor(baselineBytes, baselineSamples, thesis, musicalTarget, { sampleRate: PARAMETRIC_SAMPLE_RATE, schedule, measureAll: true });
  const shouldRevise = before.observed.dynamicRangeDb < 16;
  const trigger = shouldRevise ? 'observed.dynamicRangeDb < 16; parametric accent boost applied' : 'observed evidence met the dynamics floor; bounded revision not required';
  const finalSamples = shouldRevise ? renderSamples(musicalTarget.dynamics.revisedAccent, musicalTarget, PARAMETRIC_SAMPLE_RATE, true) : baselineSamples;
  const finalBytes = shouldRevise ? wavBytes(finalSamples, PARAMETRIC_SAMPLE_RATE) : baselineBytes;
  const after = evidenceFor(finalBytes, finalSamples, thesis, musicalTarget, { sampleRate: PARAMETRIC_SAMPLE_RATE, schedule, measureAll: true });
  const revision = freeze({ attempted: shouldRevise, revisionCount: shouldRevise ? 1 : 0, maximum: MUSIC_SOUND_REVISION_MAX, trigger, before, after });
  const audioBase64 = Buffer.from(finalBytes).toString('base64');
  return freeze({ schema: MUSIC_SOUND_ARTIFACT_SCHEMA, version: MUSIC_SOUND_ARTIFACT_VERSION, mimeType: 'audio/wav', audioBase64, playableDataUri: `data:audio/wav;base64,${audioBase64}`, code: htmlForEvidence(after, audioBase64), evidence: after, revision });
}
