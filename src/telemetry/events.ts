export interface GenerationScoredPayload {
  schemaVersion: 1;
  timestamp: string;
  runId: string;
  episodeId: string | null;
  domain: string;
  provider: string | null;
  model: string | null;
  sourceFingerprint: string;
  score: number;
  confidence: number;
  failureClass: string;
  honest: boolean;
  graduationEligible: boolean;
  activeAdaptationIds: string[];
  cohort: 'control' | 'treatment';
}
export interface EvalVerdictPayload { score?: number; confidence?: number; failureClass?: string; degraded: boolean; reason?: string; visionEvidenceRefs?: string[]; }
export interface HarnessActionPayload {
  tool: string;
  argsHash: string;
  outcome: 'success' | 'failure' | 'error';
  errorClass?: | 'string_not_found' | 'timeout' | 'rate_limit' | 'permission_denied' | 'not_found' | 'tool_error';
  durationMs?: number;
}
export interface HarnessCallStartPayload { phase: 'plan' | 'complete' | 'recover'; step?: number; }
export interface HarnessCallEndPayload {
  phase: 'plan' | 'complete' | 'recover';
  step?: number;
  success: boolean;
  latencyMs: number;
  inputTokens?: number;
  outputTokens?: number;
  thinkingTokens?: number;
  errorClass?: string;
}
export interface HarnessStepPayload {
  phase: 'planned' | 'executed';
  step: number;
  tool: string;
  argsHash?: string;
  outcome?: 'success' | 'failure' | 'error' | 'skipped';
  errorClass?: string;
  durationMs?: number;
}
export interface HarnessPassCompletePayload { steps: number; verifiedEdit: boolean; rollback: boolean; status: string; telemetryGap?: boolean; }
export interface HarnessTelemetryGapPayload { failedEvent: string; reason: string; }
export interface SeatObservationPayload { note: string; seat: string; actorModel: string; }
export interface AuditionResultPayload { configLabel: string; domain: string; scores: Record<string, number>; blindPick: string | null; }
export type EventPayloadByName = {
  'generation.scored': GenerationScoredPayload;
  'eval.verdict': EvalVerdictPayload;
  'harness.action': HarnessActionPayload;
  'harness.call.start': HarnessCallStartPayload;
  'harness.call.end': HarnessCallEndPayload;
  'harness.step': HarnessStepPayload;
  'harness.pass.complete': HarnessPassCompletePayload;
  'harness.telemetryGap': HarnessTelemetryGapPayload;
  'seat.observation': SeatObservationPayload;
  'audition.result': AuditionResultPayload;
};
export type KnownEventName = keyof EventPayloadByName;
export function laneForEvent(event: string): string {
  const dot = event.indexOf('.');
  return dot === -1 ? event : event.slice(0, dot);
}
