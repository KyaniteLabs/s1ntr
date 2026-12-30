import { LUNA_MODEL_ID, isLunaIdentity, resolveExecutorAlias, } from './canonicalAlias.js';
import type { ConfigSourceLayer, EligibilityPhase, ExecutorIdentity, ModelRole, } from './types.js';
import { freezeTrace, verifyTraceDigest, type RoleResolutionTrace, type RoleResolutionTraceInput, } from './roleResolutionTrace.js';
export const ROLE_ELIGIBILITY_POLICY_VERSION = 'w8c-03.role-eligibility.v1';
export type RoleEligibilityRejectionReason =
  | 'role-luna-harness-forbidden'
  | 'identity-unknown'
  | 'identity-ambiguous'
  | 'identity-not-resolved'
  | 'identity-requested-resolved-mismatch'
  | 'effort-downgraded'
  | 'effort-unknown'
  | 'seat-mismatch'
  | 'trace-skipped-phase'
  | 'trace-tampered'
  | 'trace-policy-version-mismatch'
  | 'substitution-allowed'
  | 'unknown-resolved-identity';
export interface RoleEligibilityAllow { readonly ok: true; readonly trace: RoleResolutionTrace; readonly identity: ExecutorIdentity; }
export interface RoleEligibilityReject { readonly ok: false; readonly reason: RoleEligibilityRejectionReason; readonly trace: RoleResolutionTrace; readonly detail: string; }
export type RoleEligibilityDecision = RoleEligibilityAllow | RoleEligibilityReject;
export interface RoleEligibilityRequest {
  readonly role: ModelRole;
  readonly sourceLayer: ConfigSourceLayer;
  readonly phase: EligibilityPhase;
  readonly requestedIdentity: ExecutorIdentity;
  readonly resolvedIdentity: ExecutorIdentity;
  readonly fallbackOrdinal?: number;
  readonly retryOrdinal?: number;
  readonly priorDigest?: string | null;
  readonly policyInvokedAt: readonly EligibilityPhase[];
  readonly substitutionAllowed?: boolean;
}
function isUnknownIdentity(identity: ExecutorIdentity): boolean {
  if (identity.provider === 'unknown') return true;
  if (!identity.model || identity.model === 'unknown') return true;
  return false;
}
function isAmbiguousAlias(identity: ExecutorIdentity): boolean {
  if (!identity.alias) return false;
  const resolution = resolveExecutorAlias(identity.alias, { providerHint: identity.provider });
  if (!resolution.ok) return false;
  return resolution.canonicalModel !== identity.model;
}
const EFFORT_ORDER: Readonly<Record<string, number>> = { low: 0, medium: 1, high: 2, xhigh: 3, max: 4 };
function isUnknownEffort(identity: ExecutorIdentity): boolean { return !Object.prototype.hasOwnProperty.call(EFFORT_ORDER, identity.effort); }
function isEffortDowngrade(requested: ExecutorIdentity, resolved: ExecutorIdentity): boolean { return EFFORT_ORDER[resolved.effort] < EFFORT_ORDER[requested.effort]; }
export function decideRoleEligibility(request: RoleEligibilityRequest): RoleEligibilityDecision {
  const traceInput: RoleResolutionTraceInput = {
    policyVersion: ROLE_ELIGIBILITY_POLICY_VERSION,
    phase: request.phase,
    sourceLayer: request.sourceLayer,
    role: request.role,
    requestedIdentity: request.requestedIdentity,
    resolvedIdentity: request.resolvedIdentity,
    fallbackOrdinal: request.fallbackOrdinal ?? 0,
    retryOrdinal: request.retryOrdinal ?? 0,
    priorDigest: request.priorDigest ?? null,
    policyInvokedAt: request.policyInvokedAt,
  };
  let trace: RoleResolutionTrace;
  try {
    trace = freezeTrace(traceInput);
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    return reject('trace-skipped-phase', traceInput, message,);
  }
  if (!verifyTraceDigest(trace)) { return reject('trace-tampered', traceInput, 'trace digest did not match contents'); }
  if (trace.policyVersion !== ROLE_ELIGIBILITY_POLICY_VERSION) {
    return reject(
      'trace-policy-version-mismatch',
      traceInput,
      `trace policy ${trace.policyVersion} != current ${ROLE_ELIGIBILITY_POLICY_VERSION}`,
    );
  }
  if (isUnknownIdentity(request.resolvedIdentity)) {
    return reject(
      'unknown-resolved-identity',
      traceInput,
      `resolved identity ${request.resolvedIdentity.provider}/${request.resolvedIdentity.model} is unknown`,
    );
  }
  if (isAmbiguousAlias(request.resolvedIdentity)) {
    return reject(
      'identity-ambiguous',
      traceInput,
      `alias ${request.resolvedIdentity.alias} does not canonicalize to ${request.resolvedIdentity.model}`,
    );
  }
  if (request.role === 'harness') {
    if (isLunaIdentity(request.resolvedIdentity) || request.resolvedIdentity.model === LUNA_MODEL_ID) {
      return reject(
        'role-luna-harness-forbidden',
        traceInput,
        `resolved identity ${request.resolvedIdentity.model} is Luna; Luna is permanently harness-ineligible (source=${request.sourceLayer})`,
      );
    }
    if (isLunaIdentity(request.requestedIdentity) || request.requestedIdentity.model === LUNA_MODEL_ID) {
      return reject(
        'role-luna-harness-forbidden',
        traceInput,
        `requested identity ${request.requestedIdentity.model} is Luna; Luna may not be requested for the harness role (source=${request.sourceLayer})`,
      );
    }
    if (request.substitutionAllowed === true) {
      return reject('substitution-allowed', traceInput, 'harness routes must forbid substitution; a substitution-capable route is harness-ineligible',);
    }
  }
  if (isUnknownEffort(request.requestedIdentity) || isUnknownEffort(request.resolvedIdentity)) {
    return reject(
      'effort-unknown',
      traceInput,
      `effort ${String(request.requestedIdentity.effort)} -> ${String(request.resolvedIdentity.effort)} is not on the canonical scale; cannot prove no downgrade`,
    );
  }
  if (isEffortDowngrade(request.requestedIdentity, request.resolvedIdentity)) {
    return reject(
      'effort-downgraded',
      traceInput,
      `effort ${request.requestedIdentity.effort} downgraded to ${request.resolvedIdentity.effort}`,
    );
  }
  return { ok: true, trace, identity: request.resolvedIdentity, };
}
function reject(
  reason: RoleEligibilityRejectionReason, traceInput: RoleResolutionTraceInput, detail: string,
): RoleEligibilityReject {
  let trace: RoleResolutionTrace;
  try {
    trace = freezeTrace({ ...traceInput, policyInvokedAt: Array.from(new Set([...traceInput.policyInvokedAt, traceInput.phase])) });
  } catch {
    const fallbackInput = { ...traceInput, policyInvokedAt: [traceInput.phase] as const };
    trace = freezeTrace(fallbackInput);
  }
  return { ok: false, reason, trace, detail };
}
export function isHarnessEligibleIdentity(identity: ExecutorIdentity): boolean {
  if (isLunaIdentity(identity)) return false;
  if (isUnknownIdentity(identity)) return false;
  return true;
}
export function requiredHarnessPhases(): readonly EligibilityPhase[] {
  return [ 'config-mutation', 'provider-construction', 'post-merged-resolution', 'pre-primary-transport', 'pre-fallback-transport', 'pre-retry-transport', 'pre-harness-client-construction', 'pre-restart-hydration', ] as const;
}
