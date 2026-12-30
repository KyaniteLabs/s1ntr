import { compileMusicCreativeThesis, generateMusic } from '../music/generateMusic.js';
import { generateVisuals } from '../generateVisuals.js';
import type { CreativeThesis } from '../creative-intelligence/CreativeIntelligence.js';
import type { DeterministicMusicArtifact, MusicSoundEvidence } from '../music/MusicSoundArtifact.js';
export interface GenerateMusicToVisualOptions { musicPlatform?: string; visualPlatform?: string; traits?: { bpm?: number; palette?: string }; audioFilePath?: string; allowTemplateFallback?: boolean; }
export interface AudioInput { bpm: number; fft: number[]; artifactDigest: string; features?: { spectralCentroid?: number; rms?: number; zcr?: number; }; }
function decodePcm16Wav(base64: string, fallbackRate: number): { samples: Float32Array; sampleRate: number } {
  const buf = Buffer.from(base64, 'base64');
  if (
    buf.length < 44
    || buf.subarray(0, 4).toString('ascii') !== 'RIFF'
    || buf.subarray(8, 12).toString('ascii') !== 'WAVE'
  ) {
    return { samples: new Float32Array(0), sampleRate: fallbackRate };
  }
  let offset = 12;
  let sampleRate = fallbackRate;
  let channels = 0;
  let foundFmt = false;
  let foundData = false;
  let dataStart = 0;
  let dataLen = 0;
  while (offset + 8 <= buf.length) {
    const id = buf.subarray(offset, offset + 4).toString('ascii');
    const size = buf.readUInt32LE(offset + 4);
    const payloadStart = offset + 8;
    if (payloadStart > buf.length) break;
    if (id === 'fmt ') {
      if (size < 16 || payloadStart + 16 > buf.length) return { samples: new Float32Array(0), sampleRate: fallbackRate };
      const audioFormat = buf.readUInt16LE(payloadStart);
      channels = buf.readUInt16LE(payloadStart + 2);
      const parsedRate = buf.readUInt32LE(payloadStart + 4);
      const bitsPerSample = buf.readUInt16LE(payloadStart + 14);
      if (audioFormat !== 1 || bitsPerSample !== 16 || channels < 1 || parsedRate <= 0) {
        return { samples: new Float32Array(0), sampleRate: fallbackRate };
      }
      sampleRate = parsedRate;
      foundFmt = true;
    } else if (id === 'data') {
      dataStart = payloadStart;
      dataLen = Math.min(size, buf.length - dataStart);
      foundData = true;
    }
    if (foundFmt && foundData) break;
    offset = payloadStart + size + (size % 2);
  }
  if (!foundFmt || !foundData || channels < 1) {
    return { samples: new Float32Array(0), sampleRate: fallbackRate };
  }
  const frameBytes = channels * 2;
  const count = Math.max(0, Math.floor(dataLen / frameBytes));
  const samples = new Float32Array(count);
  for (let i = 0; i < count; i++) {
    let acc = 0;
    for (let ch = 0; ch < channels; ch++) acc += buf.readInt16LE(dataStart + i * frameBytes + ch * 2) / 32768;
    samples[i] = acc / channels;
  }
  return { samples, sampleRate };
}
function computeLogBandsStft(samples: Float32Array, sampleRate: number, bandCount: number): number[] {
  if (samples.length === 0) return new Array(bandCount).fill(0);
  const fftSize = 512;
  const hop = 256;
  const bins = fftSize / 2;
  const avgMag = new Float64Array(bins);
  const re = new Float64Array(fftSize);
  const im = new Float64Array(fftSize);
  let frames = 0;
  for (let start = 0; start === 0 || start + fftSize <= samples.length; start += hop) {
    re.fill(0);
    im.fill(0);
    const len = Math.min(fftSize, samples.length - start);
    for (let i = 0; i < len; i++) re[i] = samples[start + i]! * (0.5 - 0.5 * Math.cos((2 * Math.PI * i) / (fftSize - 1)));
    for (let i = 1, j = 0; i < fftSize; i++) {
      let bit = fftSize >> 1;
      for (; j & bit; bit >>= 1) j ^= bit;
      j ^= bit;
      if (i < j) { const t = re[i]!; re[i] = re[j]!; re[j] = t; }
    }
    for (let size = 2; size <= fftSize; size <<= 1) {
      const ang = (-2 * Math.PI) / size;
      const wr = Math.cos(ang);
      const wi = Math.sin(ang);
      for (let i = 0; i < fftSize; i += size) {
        let cr = 1;
        let ci = 0;
        for (let j = 0; j < size / 2; j++) {
          const ur = re[i + j]!;
          const ui = im[i + j]!;
          const vr = re[i + j + size / 2]! * cr - im[i + j + size / 2]! * ci;
          const vi = re[i + j + size / 2]! * ci + im[i + j + size / 2]! * cr;
          re[i + j] = ur + vr; im[i + j] = ui + vi;
          re[i + j + size / 2] = ur - vr; im[i + j + size / 2] = ui - vi;
          const ncr = cr * wr - ci * wi;
          ci = cr * wi + ci * wr;
          cr = ncr;
        }
      }
    }
    for (let k = 1; k < bins; k++) avgMag[k] += Math.hypot(re[k]!, im[k]!);
    frames += 1;
    if (samples.length < fftSize) break;
  }
  const minFreq = 50;
  const maxFreq = Math.max(minFreq * 2, sampleRate / 2);
  const bands: number[] = [];
  for (let b = 0; b < bandCount; b++) {
    const f0 = minFreq * Math.pow(maxFreq / minFreq, b / bandCount);
    const f1 = minFreq * Math.pow(maxFreq / minFreq, (b + 1) / bandCount);
    const k0 = Math.max(1, Math.min(bins - 1, Math.floor((f0 * fftSize) / sampleRate)));
    const k1 = Math.max(k0, Math.min(bins - 1, Math.ceil((f1 * fftSize) / sampleRate)));
    let energy = 0;
    for (let k = k0; k <= k1; k++) energy += avgMag[k]! / Math.max(1, frames);
    bands.push(energy / (k1 - k0 + 1));
  }
  const maxBand = Math.max(1e-6, ...bands);
  return bands.map(v => Number(Math.max(0, Math.min(1, v / maxBand)).toFixed(4)));
}
function audioInputFromArtifact(artifact: DeterministicMusicArtifact): AudioInput {
  const { evidence } = artifact;
  const { samples, sampleRate } = decodePcm16Wav(artifact.audioBase64, evidence.observed.sampleRate);
  const fft = computeLogBandsStft(samples, sampleRate, DEFAULT_FFT_LEN);
  let crossings = 0;
  for (let i = 1; i < samples.length; i++) {
    if ((samples[i - 1]! >= 0 && samples[i]! < 0) || (samples[i - 1]! < 0 && samples[i]! >= 0)) crossings += 1;
  }
  const zcr = samples.length > 1 ? Number((crossings / (samples.length - 1)).toFixed(4)) : 0;
  return {
    bpm: evidence.target.bpm,
    fft,
    artifactDigest: evidence.artifactDigest,
    features: { spectralCentroid: evidence.observed.spectralCentroidHz, rms: evidence.observed.rms, zcr },
  };
}
export interface GenerateMusicToVisualResult {
  musicCode: string;
  visualCode: string;
  audioInput?: AudioInput;
  audioArtifact: DeterministicMusicArtifact;
  audioEvidence: MusicSoundEvidence;
  creativeThesis: CreativeThesis;
}
const DEFAULT_BPM = 120;
const DEFAULT_FFT_LEN = 16;
export async function generateMusicToVisual(
  prompt: string, options?: GenerateMusicToVisualOptions
): Promise<GenerateMusicToVisualResult> {
  if (options?.audioFilePath) { throw new Error('External audio cannot replace the governed generated audio artifact'); }
  const musicPlatform = options?.musicPlatform;
  const visualPlatform = options?.visualPlatform;
  const traits = options?.traits;
  const bpm = traits?.bpm ?? DEFAULT_BPM;
  const creativeThesis = compileMusicCreativeThesis(prompt);
  const musicResult = await generateMusic({ prompt, bpm, platform: musicPlatform === 'strudel' || musicPlatform === 'p5-webaudio' ? musicPlatform : 'strudel', creativeThesis, deterministicArtifact: true, });
  if (!musicResult.artifact || !musicResult.evidence) { throw new Error('Governed music-to-visual generation requires artifact-bound audio evidence'); }
  const audioArtifact = musicResult.artifact;
  const musicCode = musicResult.code;
  const audioInput = audioInputFromArtifact(audioArtifact);
  const visualResult = await generateVisuals({ prompt, audioInput, platform: visualPlatform === 'hydra' || visualPlatform === 'p5' ? visualPlatform : 'hydra', allowTemplateFallback: options?.allowTemplateFallback ?? false, });
  const visualCode = visualResult.code;
  const result: GenerateMusicToVisualResult = { musicCode, visualCode, audioInput: musicCode ? audioInput : undefined, audioArtifact, audioEvidence: musicResult.evidence, creativeThesis, };
  return result;
}
