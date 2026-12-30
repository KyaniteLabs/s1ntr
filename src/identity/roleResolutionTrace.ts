import { createHash } from 'node:crypto';
import type { ConfigSourceLayer, EligibilityPhase, ExecutorIdentity, ModelRole, } from './types.js';
export interface RoleResolutionTraceInput {
  readonly policyVersion: string;
  readonly phase: EligibilityPhase;
  readonly sourceLayer: ConfigSourceLayer;
  readonly role: ModelRole;
  readonly requestedIdentity: ExecutorIdentity;
  readonly resolvedIdentity: ExecutorIdentity;
  readonly fallbackOrdinal: number;
  readonly retryOrdinal: number;
  readonly priorDigest: string | null;
  readonly policyInvokedAt: readonly EligibilityPhase[];
}
export interface RoleResolutionTrace {
  readonly policyVersion: string;
  readonly phase: EligibilityPhase;
  readonly sourceLayer: ConfigSourceLayer;
  readonly role: ModelRole;
  readonly requestedIdentity: ExecutorIdentity;
  readonly resolvedIdentity: ExecutorIdentity;
  readonly fallbackOrdinal: number;
  readonly retryOrdinal: number;
  readonly priorDigest: string | null;
  readonly policyInvokedAt: readonly EligibilityPhase[];
  readonly digest: string;
}
function canonicalJson(value: unknown): string {
  if (value === null || typeof value !== 'object') { return JSON.stringify(value); }
  if (Array.isArray(value)) {
    return `[${value.map(canonicalJson).join(',')}]`;
  }
  const record = value as Record<string, unknown>;
  const keys = Object.keys(record).sort();
  return `{${keys.map((k) => `${JSON.stringify(k)}:${canonicalJson(record[k])}`).join(',')}}`;
}
export function computeTraceDigest(input: Omit<RoleResolutionTraceInput, never>): string {
  const payload = {
    policyVersion: input.policyVersion,
    phase: input.phase,
    sourceLayer: input.sourceLayer,
    role: input.role,
    requestedIdentity: input.requestedIdentity,
    resolvedIdentity: input.resolvedIdentity,
    fallbackOrdinal: input.fallbackOrdinal,
    retryOrdinal: input.retryOrdinal,
    priorDigest: input.priorDigest,
    policyInvokedAt: [...input.policyInvokedAt].sort(),
  };
  return createHash('sha256').update(canonicalJson(payload)).digest('hex');
}
export function freezeTrace(input: RoleResolutionTraceInput): RoleResolutionTrace {
  if (!input.policyInvokedAt.includes(input.phase)) {
    throw new Error(
      `ROLE_TRACE_PHASE_SKIPPED: phase ${input.phase} not present in policyInvokedAt`,
    );
  }
  if (input.fallbackOrdinal < 0 || input.retryOrdinal < 0) { throw new Error('ROLE_TRACE_ORDINAL_NEGATIVE'); }
  const digest = computeTraceDigest(input);
  return Object.freeze({ ...input, policyInvokedAt: Object.freeze([...input.policyInvokedAt]), digest, });
}
export function verifyTraceDigest(trace: RoleResolutionTrace): boolean {
  const { digest, ...rest } = trace;
  void rest;
  const recomputed = computeTraceDigest({
    policyVersion: trace.policyVersion,
    phase: trace.phase,
    sourceLayer: trace.sourceLayer,
    role: trace.role,
    requestedIdentity: trace.requestedIdentity,
    resolvedIdentity: trace.resolvedIdentity,
    fallbackOrdinal: trace.fallbackOrdinal,
    retryOrdinal: trace.retryOrdinal,
    priorDigest: trace.priorDigest,
    policyInvokedAt: trace.policyInvokedAt,
  });
  return recomputed === digest;
}
export function chainTrace(
  previous: RoleResolutionTrace, nextPhase: EligibilityPhase, policyInvokedAt: readonly EligibilityPhase[],
): RoleResolutionTrace {
  return freezeTrace({
    policyVersion: previous.policyVersion,
    phase: nextPhase,
    sourceLayer: previous.sourceLayer,
    role: previous.role,
    requestedIdentity: previous.requestedIdentity,
    resolvedIdentity: previous.resolvedIdentity,
    fallbackOrdinal: previous.fallbackOrdinal,
    retryOrdinal: previous.retryOrdinal,
    priorDigest: previous.digest,
    policyInvokedAt: policyInvokedAt,
  });
}
