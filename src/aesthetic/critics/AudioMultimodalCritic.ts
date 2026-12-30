import { AudioScorer } from '../../render/AudioScorer.js';
import { audioFloorFailure, measureAudio, type AudioMeasurements } from '../../render/AudioFloor.js';
import type { LLMClientLike } from './LLMJudgeCritic.js';
import { answerJson } from '../../llm/ModelOutput.js';
export interface EncodedAudioAttachment { readonly mimeType: 'audio/wav'; readonly dataBase64: string; readonly sampleRate: number; readonly durationSeconds: number; }
export interface AudioMultimodalDimensions { musicality: number; groove: number; harmony: number; soundDesign: number; phoneSurvivability: number; overall: number; }
export interface AudioMultimodalReport {
  score: number;
  passed: boolean;
  usedMultimodalAudio: boolean;
  floorFailure?: string;
  measurements: AudioMeasurements | null;
  dimensions?: AudioMultimodalDimensions;
  defects: string[];
  summary: string;
}
export interface AudioMultimodalOptions {
  passingThreshold?: number;
  brief?: string;
  maxSeconds?: number;
  targetSampleRate?: number;
  assumeAudioCapable?: boolean;
  signal?: AbortSignal;
}
const MAX_AUDIO_SECONDS = 60;
const AUDIO_JUDGE_SYSTEM_PROMPT = `You are a ruthless, ears-on film music supervisor and audio critic evaluating AI-generated electronic/ambient music (Tone.js / Strudel).
LISTEN CAREFULLY to the attached WAV audio and grade ONLY what you actually hear.

Hard penalties (score overall <= 0.35 if present):
- Static single-note or single-chord drone with no meaningful progression or evolution
- Sub-only rumble/mud that disappears on phone/laptop speakers
- Piercing high-frequency tinnitus whine, harsh digital clipping, or white-noise ocean static
- Long dead-silence voids between isolated pings or singing-bowl strikes
- Cheesy toy-synth/arcade-menu loops with zero harmonic depth

Reward:
- Real harmonic movement, atmospheric depth, crisp modern sound design, tight groove or intentional evolving ambient arc, and clean midrange translation on small speakers.

Respond with ONLY valid JSON matching:
{
  "musicality": 0.0,
  "groove": 0.0,
  "harmony": 0.0,
  "soundDesign": 0.0,
  "phoneSurvivability": 0.0,
  "overall": 0.0,
  "defects": ["short specific audio defect if any"],
  "summary": "one blunt ears-on sentence describing what you hear"
}`;
export function isAudioCapableClient(llmClient?: LLMClientLike): boolean {
  if (!llmClient) return false;
  const cfg = llmClient.getConfig?.();
  if (!cfg) return false;
  const provider = (cfg.provider ?? '').toLowerCase();
  const baseUrl = (cfg.baseUrl ?? '').toLowerCase();
  return provider === 'google' || baseUrl.includes('generativelanguage.googleapis.com');
}
export function encodePcmToWavBase64(
  samples: Float32Array, sampleRate: number, options: { targetSampleRate?: number; maxSeconds?: number } = {},
): EncodedAudioAttachment {
  const srcRate = sampleRate > 0 ? sampleRate : 44_100;
  const targetRate = Math.max(8_000, Math.min(srcRate, options.targetSampleRate ?? 16_000));
  const maxSeconds = Math.max(1, Math.min(MAX_AUDIO_SECONDS, options.maxSeconds ?? 24));
  let peak = 0;
  for (let i = 0; i < samples.length; i++) {
    const a = Math.abs(samples[i]);
    if (Number.isFinite(a) && a > peak) peak = a;
  }
  let startIdx = 0;
  if (peak > 1e-4) {
    const thr = Math.max(1e-4, 0.005 * peak);
    for (let i = 0; i < samples.length; i++) {
      if (Math.abs(samples[i]) > thr) {
        startIdx = Math.max(0, i - Math.floor(0.05 * srcRate));
        break;
      }
    }
  }
  const maxSrcSamples = Math.min(samples.length - startIdx, Math.floor(maxSeconds * srcRate));
  const ratio = srcRate / targetRate;
  const outLen = Math.max(1, Math.floor(maxSrcSamples / ratio));
  const gain = peak > 1e-6 ? 0.89125 / peak : 0;
  const pcmBytes = outLen * 2;
  const buf = new ArrayBuffer(44 + pcmBytes);
  const view = new DataView(buf);
  const writeStr = (offset: number, text: string) => { for (let i = 0; i < text.length; i++) view.setUint8(offset + i, text.charCodeAt(i)); };
  writeStr(0, 'RIFF');
  view.setUint32(4, 36 + pcmBytes, true);
  writeStr(8, 'WAVE');
  writeStr(12, 'fmt ');
  view.setUint32(16, 16, true);
  view.setUint16(20, 1, true);
  view.setUint16(22, 1, true);
  view.setUint32(24, targetRate, true);
  view.setUint32(28, targetRate * 2, true);
  view.setUint16(32, 2, true);
  view.setUint16(34, 16, true);
  writeStr(36, 'data');
  view.setUint32(40, pcmBytes, true);
  const fadeIn = Math.min(Math.floor(0.015 * targetRate), outLen);
  const fadeOut = Math.min(Math.floor(0.06 * targetRate), outLen);
  for (let i = 0; i < outLen; i++) {
    const a = startIdx + Math.floor(i * ratio);
    const b = Math.min(startIdx + maxSrcSamples, Math.max(a + 1, startIdx + Math.floor((i + 1) * ratio)));
    let sum = 0;
    for (let j = a; j < b; j++) {
      const v = samples[j];
      sum += Number.isFinite(v) ? v : 0;
    }
    let sample = (sum / (b - a)) * gain;
    if (fadeIn > 1 && i < fadeIn) sample *= i / fadeIn;
    if (fadeOut > 1 && i >= outLen - fadeOut) sample *= (outLen - 1 - i) / fadeOut;
    const clamped = Math.max(-1, Math.min(1, sample));
    view.setInt16(44 + i * 2, Math.round(clamped * 32767), true);
  }
  return { mimeType: 'audio/wav', dataBase64: Buffer.from(buf).toString('base64'), sampleRate: targetRate, durationSeconds: Math.round((outLen / targetRate) * 100) / 100, };
}
function strictUnitNumber(value: unknown, fallback: number): number {
  if (typeof value !== 'number' || !Number.isFinite(value)) return fallback;
  return Math.max(0, Math.min(1, Math.round(value * 1000) / 1000));
}
function parseJudgeJson(raw: string): { dimensions: AudioMultimodalDimensions; defects: string[]; summary: string; } | null {
  const jsonText = answerJson(raw);
  if (!jsonText) return null;
  let parsed: Record<string, unknown>;
  try {
    const val: unknown = JSON.parse(jsonText);
    if (!val || typeof val !== 'object' || Array.isArray(val)) return null;
    parsed = val as Record<string, unknown>;
  } catch { return null; }
  if (typeof parsed.overall !== 'number' || !Number.isFinite(parsed.overall)) return null;
  const overall = strictUnitNumber(parsed.overall, 0);
  return {
    dimensions: {
      musicality: strictUnitNumber(parsed.musicality, overall),
      groove: strictUnitNumber(parsed.groove, overall),
      harmony: strictUnitNumber(parsed.harmony, overall),
      soundDesign: strictUnitNumber(parsed.soundDesign, overall),
      phoneSurvivability: strictUnitNumber(parsed.phoneSurvivability, overall),
      overall,
    },
    defects: Array.isArray(parsed.defects) ? parsed.defects.map((d) => String(d).trim()).filter(Boolean) : [],
    summary: typeof parsed.summary === 'string' ? parsed.summary.trim() : '',
  };
}
export async function evaluateAudioWithMultimodalJudge(
  samples: Float32Array, sampleRate: number, llmClient?: LLMClientLike, options: AudioMultimodalOptions = {},
): Promise<AudioMultimodalReport> {
  const threshold = options.passingThreshold ?? 0.65;
  const measurements = measureAudio(samples, sampleRate);
  if (!measurements) {
    const reason = 'capture too short to evaluate (< 2048 samples)';
    return {
      score: 0,
      passed: false,
      usedMultimodalAudio: false,
      floorFailure: reason,
      measurements: null,
      defects: [reason],
      summary: `Rejected at deterministic audio floor: ${reason}.`,
    };
  }
  const floorFailure = audioFloorFailure(measurements);
  if (floorFailure) {
    return {
      score: 0.1,
      passed: false,
      usedMultimodalAudio: false,
      floorFailure,
      measurements,
      defects: [floorFailure],
      summary: `Rejected at deterministic audio floor: ${floorFailure}.`,
    };
  }
  const canUseMultimodal = Boolean(llmClient && (options.assumeAudioCapable || isAudioCapableClient(llmClient)));
  if (canUseMultimodal && llmClient) {
    try {
      const attachment = encodePcmToWavBase64(samples, sampleRate, { targetSampleRate: options.targetSampleRate, maxSeconds: options.maxSeconds, });
      const briefLine = options.brief ? `Creative brief: ${options.brief}\n` : '';
      const userPrompt = `${briefLine}Listen to the attached ${attachment.durationSeconds}s audio capture and return ONLY the JSON evaluation.`;
      const res = await llmClient.generate(AUDIO_JUDGE_SYSTEM_PROMPT, userPrompt, options.signal, false, [attachment], { jsonMode: true },);
      const provenance = res.provenance;
      const usedFallback = provenance?.fallbackUsed === true;
      const answeredBy = provenance?.provider?.toLowerCase();
      const nativeAudioResponse = !usedFallback && (!answeredBy || answeredBy === 'google');
      if (res.success && res.code && nativeAudioResponse) {
        const parsed = parseJudgeJson(res.code);
        if (parsed) {
          return {
            score: parsed.dimensions.overall,
            passed: parsed.dimensions.overall >= threshold,
            usedMultimodalAudio: true,
            measurements,
            dimensions: parsed.dimensions,
            defects: parsed.defects,
            summary: parsed.summary || 'Evaluated by multimodal audio judge.',
          };
        }
      }
    } catch {
      // Fall through cleanly to deterministic fallback below
    }
  }
  const fallback = new AudioScorer().score(samples, sampleRate);
  return {
    score: fallback.score,
    passed: fallback.score >= threshold,
    usedMultimodalAudio: false,
    measurements,
    defects: fallback.warnings ?? [],
    summary: 'Evaluated with deterministic AudioScorer fallback (no audio-capable multimodal judge active).',
  };
}
