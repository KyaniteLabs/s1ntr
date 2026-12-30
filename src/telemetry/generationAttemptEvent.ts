import type { ExecutorAttestationRef } from '../identity/harnessTransportGuard.js';
export const GENERATION_ATTEMPT_EVENT_SCHEMA_VERSION = 1 as const;
export const GENERATION_ATTEMPT_EVENT_NAME = 'generation.attempt' as const;
export type GenerationAttemptStage =
  | 'request' | 'tool_selection' | 'tool_call' | 'tool_result' | 'assistant_payload' | 'extracted_artifact' | 'validation' | 'failure_class' | 'recovery_decision' | 'terminal';
export type GenerationAttemptFailureReason =
  | 'empty-artifact'
  | 'malformed_assistant_payload'
  | 'tool_call_without_artifact'
  | 'malformed_tool_result'
  | 'extraction_failed'
  | 'validation_failed'
  | 'timeout'
  | 'provider_denied'
  | 'recovery_exhausted'
  | 'consumer_abort'
  | 'unknown';
export type GenerationAttemptToolStatus = 'success' | 'error' | 'skipped' | 'forbidden';
export type GenerationAttemptOutcome = 'pass' | 'fail' | 'skip';
export type GenerationAttemptRecoveryDecision = | 'no_recovery' | 'repaired_tools' | 'recovered_no_tools' | 'terminal_failure';
export interface GenerationAttemptRedactionMetadata {
  schemaVersion: typeof GENERATION_ATTEMPT_EVENT_SCHEMA_VERSION;
  redactedPrompts: true;
  redactedSecrets: true;
  redactedMemory: true;
  redactedToolPayloads: true;
}
export interface GenerationAttemptEventV1 {
  schemaVersion: typeof GENERATION_ATTEMPT_EVENT_SCHEMA_VERSION;
  runId: string;
  candidateId: string;
  attemptId: string;
  attemptOrdinal: number;
  lineageId: string;
  stage: GenerationAttemptStage;
  timestamp?: string;
  requestedExecutor?: string;
  resolvedExecutor?: string;
  executorReservationDigest?: string;
  campaignFundingReservationDigest?: string;
  requestDigest?: string;
  routeDigest?: string;
  attemptDigest?: string;
  attestationDigest?: string;
  toolName?: string;
  toolStatus?: GenerationAttemptToolStatus;
  payloadByteLength?: number;
  payloadDigest?: string;
  extractionOutcome?: GenerationAttemptOutcome;
  validationOutcome?: GenerationAttemptOutcome;
  failureReason?: GenerationAttemptFailureReason;
  recoveryDecision?: GenerationAttemptRecoveryDecision;
  recoveryOfAttemptId?: string;
  recoveredByAttemptId?: string;
  durationMs?: number;
  domain?: string;
  providerFamily?: string;
}
export interface GenerationAttemptCounterDelta {
  providerCalls?: number;
  inputTokens?: number;
  outputTokens?: number;
  retries?: number;
  activeTimeMs?: number;
  quotaUnits?: number;
}
export interface GenerationAttemptTelemetryContext {
  runId: string;
  candidateId: string;
  attemptId: string;
  attemptOrdinal: number;
  domain?: string;
  recoveryOfAttemptId?: string;
  executorReservationDigest?: string;
  campaignFundingReservationDigest?: string;
  executorAttestations?: readonly ExecutorAttestationRef[];
  emit: (event: GenerationAttemptEventV1, counters?: GenerationAttemptCounterDelta, attestations?: readonly ExecutorAttestationRef[],) => void | Promise<void>;
}
export const GENERATION_ATTEMPT_EVENT_REDACTION: GenerationAttemptRedactionMetadata = { schemaVersion: GENERATION_ATTEMPT_EVENT_SCHEMA_VERSION, redactedPrompts: true, redactedSecrets: true, redactedMemory: true, redactedToolPayloads: true, };
const SHA256_HEX_LENGTH = 64;
function isHex64(s: unknown): s is string {
  return typeof s === 'string' && s.length === SHA256_HEX_LENGTH
    && /^[0-9a-f]{64}$/.test(s);
}
function asNonEmptyString(value: unknown, field: string): string {
  if (typeof value !== 'string' || value.trim().length === 0) {
    throw new Error(`GenerationAttemptEvent: ${field} must be a non-empty string`);
  }
  return value;
}
export function buildGenerationAttemptEventV1(
  partial: Omit<GenerationAttemptEventV1, 'schemaVersion' | 'lineageId' | 'attemptOrdinal'> & { runId: string; candidateId: string; attemptId: string; attemptOrdinal?: number; stage: GenerationAttemptStage; }
): GenerationAttemptEventV1 {
  const runId = asNonEmptyString(partial.runId, 'runId');
  const candidateId = asNonEmptyString(partial.candidateId, 'candidateId');
  const attemptId = asNonEmptyString(partial.attemptId, 'attemptId');
  const attemptOrdinal = partial.attemptOrdinal ?? 1;
  if (!Number.isSafeInteger(attemptOrdinal) || attemptOrdinal < 1) { throw new Error('GenerationAttemptEvent: attemptOrdinal must be a positive integer'); }
  if (partial.executorReservationDigest !== undefined && !isHex64(partial.executorReservationDigest)) { throw new Error( 'GenerationAttemptEvent: executorReservationDigest must be 64-character hex SHA-256' ); }
  if (partial.campaignFundingReservationDigest !== undefined && !isHex64(partial.campaignFundingReservationDigest)) { throw new Error( 'GenerationAttemptEvent: campaignFundingReservationDigest must be 64-character hex SHA-256' ); }
  for (const digestField of ['requestDigest', 'routeDigest', 'attemptDigest', 'attestationDigest', 'payloadDigest',] as const) {
    const value = (partial as Record<string, unknown>)[digestField];
    if (value !== undefined && !isHex64(value)) {
      throw new Error(
        `GenerationAttemptEvent: ${digestField} must be 64-character hex SHA-256`
      );
    }
  }
  if (partial.payloadByteLength !== undefined) {
    if (!Number.isInteger(partial.payloadByteLength) || partial.payloadByteLength < 0) { throw new Error( 'GenerationAttemptEvent: payloadByteLength must be a non-negative integer' ); }
  }
  if (partial.durationMs !== undefined && (!Number.isFinite(partial.durationMs) || partial.durationMs < 0)) { throw new Error('GenerationAttemptEvent: durationMs must be a non-negative finite number'); }
  const FORBIDDEN_KEYS = ['password', 'secret', 'apiKey', 'authorization', 'cookie', 'session'] as const;
  const record = partial as unknown as Record<string, unknown>;
  for (const key of FORBIDDEN_KEYS) {
    if (key in record) {
      throw new Error(`GenerationAttemptEvent: redaction rejected forbidden field "${key}"`);
    }
  }
  const event: GenerationAttemptEventV1 = {
    schemaVersion: GENERATION_ATTEMPT_EVENT_SCHEMA_VERSION,
    runId,
    candidateId,
    attemptId,
    attemptOrdinal,
    lineageId: `${runId}/${candidateId}/${attemptId}`,
    stage: partial.stage,
    timestamp: partial.timestamp ?? new Date().toISOString(),
  };
  if (partial.requestedExecutor !== undefined) event.requestedExecutor = partial.requestedExecutor;
  if (partial.resolvedExecutor !== undefined) event.resolvedExecutor = partial.resolvedExecutor;
  if (partial.executorReservationDigest !== undefined) { event.executorReservationDigest = partial.executorReservationDigest; }
  if (partial.campaignFundingReservationDigest !== undefined) { event.campaignFundingReservationDigest = partial.campaignFundingReservationDigest; }
  if (partial.requestDigest !== undefined) event.requestDigest = partial.requestDigest;
  if (partial.routeDigest !== undefined) event.routeDigest = partial.routeDigest;
  if (partial.attemptDigest !== undefined) event.attemptDigest = partial.attemptDigest;
  if (partial.attestationDigest !== undefined) event.attestationDigest = partial.attestationDigest;
  if (partial.toolName !== undefined) event.toolName = partial.toolName;
  if (partial.toolStatus !== undefined) event.toolStatus = partial.toolStatus;
  if (partial.payloadByteLength !== undefined) event.payloadByteLength = partial.payloadByteLength;
  if (partial.payloadDigest !== undefined) event.payloadDigest = partial.payloadDigest;
  if (partial.extractionOutcome !== undefined) event.extractionOutcome = partial.extractionOutcome;
  if (partial.validationOutcome !== undefined) event.validationOutcome = partial.validationOutcome;
  if (partial.failureReason !== undefined) event.failureReason = partial.failureReason;
  if (partial.recoveryDecision !== undefined) event.recoveryDecision = partial.recoveryDecision;
  if (partial.recoveryOfAttemptId !== undefined) event.recoveryOfAttemptId = partial.recoveryOfAttemptId;
  if (partial.recoveredByAttemptId !== undefined) event.recoveredByAttemptId = partial.recoveredByAttemptId;
  if (partial.durationMs !== undefined) event.durationMs = partial.durationMs;
  if (partial.domain !== undefined) event.domain = partial.domain;
  if (partial.providerFamily !== undefined) event.providerFamily = partial.providerFamily;
  return event;
}
