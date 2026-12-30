import type { LuminanceMeasure, LuminanceVerdict } from '../../render/LuminanceVerdict.js';
import type { ValueStructureMeasure } from '../../render/ValueStructure.js';
import type { GlitchLivenessMeasure } from '../../render/GlitchLiveness.js';
import type { FrameCoverageMeasure } from '../../render/FrameCoverage.js';
export type RenderMeasure = LuminanceMeasure & { verdict: LuminanceVerdict; temporalDecay?: boolean; valueStructure?: ValueStructureMeasure; glitchLiveness?: GlitchLivenessMeasure; frameCoverage?: FrameCoverageMeasure; };
export interface RenderEvidence {
  rendered?: boolean;
  rendererEnvironmentDigest?: string;
  screenshotRef?: string;
  screenshot?: { mimeType: string; dataBase64: string; width?: number; height?: number; };
  lateScreenshot?: { mimeType: string; dataBase64: string; width?: number; height?: number; };
  arc?: { horizonMs: number; reachedMs: number; wallMs: number };
  logRef?: string;
  audio?: {
    success: boolean;
    sampleRate?: number;
    durationSeconds?: number;
    peakAmplitude?: number;
    rmsAmplitude?: number;
    error?: string;
    warningCount?: number;
    silentShare?: number;
    loudnessDb?: number;
    noisiness?: number | null;
    midBandShare?: number | null;
    spectralChange?: number | null;
    highShrillShare?: number | null;
    longestSilentGapShare?: number;
    floorFailure?: string;
    captureVersion?: number;
  };
  playback?: { controlsAccessible: boolean; started: boolean };
  interaction?: { actions: number; stateChanged: boolean | null; animated?: boolean; target?: 'control' | 'canvas-pointer' | 'none' | 'error' };
  video?: { fps?: number; durationSeconds?: number; };
  timingMs: number;
  infraUnavailable: boolean;
  candidateFailure: boolean;
  failure?: string;
  logs?: string[];
  errors?: string[];
  renderMeasure?: RenderMeasure;
  containment?: {
    networkIsolated: boolean;
    permissionsDenied: boolean;
    cleanupSucceeded: boolean;
    blockedRequests?: number;
    routeInstalled?: boolean;
    timeoutEnforced?: boolean;
    outputLimitEnforced?: boolean;
    outputBytes?: number;
    assetDigests?: readonly string[];
    runtimeDigest?: string;
    postRunCensus?: {
      durationMs: number;
      usedHeapBytes: number | null;
      eventListeners: number;
      eventsDispatched: number;
      timers: number;
      audioContexts: number;
      pagesBefore: number;
      pagesAfter: number;
    };
  };
}
export interface ConcreteRepairAdvice { issue: string; fix: string; constraint: string; }
export interface GenerationEvaluation {
  score: number;
  confidence: number;
  failureClass: 'none' | 'render' | 'validator' | 'parse' | 'scorer' | 'infra' | 'legacy';
  repairAdvice?: ConcreteRepairAdvice;
  reasoning?: string;
  scoreState?: 'unscored';
  unscoredReason?: string;
  renderMeasure?: RenderMeasure;
  dimensionScores?: Record<string, number>;
  calibrationDigest?: string;
  difficulty?: number;
}
