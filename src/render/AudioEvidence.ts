import type { RenderEvidence } from '../core/types/GenerationEvaluation.js';
import type { AudioCaptureResult } from './HeadlessRenderer.js';
import { audioFloorFailure, measureAudio, measureAudioLevels } from './AudioFloor.js';

/** Version 3 requires a complete recording from the single owning context introduced in version 2. */
export const AUDIO_CAPTURE_VERSION = 3;

/** Summarize measured samples without retaining the raw capture in evidence. */
export function summarizeAudioCapture(audio?: AudioCaptureResult, fitDurationSec?: number): RenderEvidence['audio'] {
  if (!audio) return undefined;
  const metadata = {
    sampleRate: audio.sampleRate,
    durationSeconds: audio.duration,
    warningCount: audio.warnings?.length ?? 0,
    captureVersion: AUDIO_CAPTURE_VERSION,
  };
  const levels = measureAudioLevels(audio.samples);
  if (levels.error) {
    return { ...metadata, success: false, error: audio.error ?? levels.error, floorFailure: levels.error };
  }
  const { peakAmplitude, rmsAmplitude } = levels;
  // A fixed capture includes time after an explicitly short composition.
  // Keep peak and non-finite checks above on the full capture, including tails.
  const window = fitDurationSec && fitDurationSec > 0 && audio.sampleRate > 0
    ? audio.samples.subarray(0, Math.ceil(fitDurationSec * audio.sampleRate)) : audio.samples;
  const measured = audio.success ? measureAudio(window) : null;
  // Check the raw output before rounding or conversion to a bounded file format.
  const floorFailure = audioFloorFailure(measured, peakAmplitude);
  return {
    ...metadata,
    // A clipped mix can still be audible. The floor controls admission separately.
    success: audio.success && peakAmplitude > 0,
    peakAmplitude: peakAmplitude > 1 ? peakAmplitude : Math.round(peakAmplitude * 1_000_000) / 1_000_000,
    rmsAmplitude: Math.round(rmsAmplitude * 1_000_000) / 1_000_000,
    error: audio.error,
    ...(measured ? { silentShare: measured.silentShare, loudnessDb: measured.loudnessDb,
      noisiness: measured.noisiness } : {}),
    ...(floorFailure ? { floorFailure } : {}),
  };
}
