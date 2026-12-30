import { buildExecutorIdentity } from './canonicalAlias.js';
import { decideRoleEligibility, type RoleEligibilityDecision } from './roleEligibilityPolicy.js';
import type { ConfigSourceLayer, EligibilityPhase, ModelEffort, ModelRole, } from './types.js';
export interface RoleConfigIntegrationInput {
  readonly role: ModelRole;
  readonly sourceLayer: ConfigSourceLayer;
  readonly phase: EligibilityPhase;
  readonly requestedModelAlias: string;
  readonly requestedEffort: ModelEffort;
  readonly resolvedModelAlias?: string;
  readonly resolvedEffort?: ModelEffort;
  readonly fallbackOrdinal?: number;
  readonly retryOrdinal?: number;
  readonly priorTraceDigest?: string | null;
  readonly policyInvokedAt: readonly EligibilityPhase[];
  readonly substitutionAllowed?: boolean;
  readonly providerHint?: import('./types.js').ProviderFamily;
}
export interface RoleConfigIntegrationResult { readonly decision: RoleEligibilityDecision; readonly allowed: boolean; }
export function resolveRoleConfig(input: RoleConfigIntegrationInput): RoleConfigIntegrationResult {
  const requested = buildExecutorIdentity(input.requestedModelAlias, input.requestedEffort, { providerHint: input.providerHint, });
  if (!requested) {
    const decision = decideRoleEligibility({
      role: input.role,
      sourceLayer: input.sourceLayer,
      phase: input.phase,
      requestedIdentity: { provider: 'unknown', model: input.requestedModelAlias, effort: input.requestedEffort, },
      resolvedIdentity: { provider: 'unknown', model: input.requestedModelAlias, effort: input.requestedEffort, },
      fallbackOrdinal: input.fallbackOrdinal,
      retryOrdinal: input.retryOrdinal,
      priorDigest: input.priorTraceDigest,
      policyInvokedAt: input.policyInvokedAt,
      substitutionAllowed: input.substitutionAllowed,
    });
    return { decision, allowed: false };
  }
  const resolvedAlias = input.resolvedModelAlias ?? input.requestedModelAlias;
  const resolvedEffort = input.resolvedEffort ?? input.requestedEffort;
  const resolved = buildExecutorIdentity(resolvedAlias, resolvedEffort, { providerHint: input.providerHint, }) ?? { ...requested, effort: resolvedEffort, alias: resolvedAlias, };
  const decision = decideRoleEligibility({
    role: input.role,
    sourceLayer: input.sourceLayer,
    phase: input.phase,
    requestedIdentity: requested,
    resolvedIdentity: resolved,
    fallbackOrdinal: input.fallbackOrdinal,
    retryOrdinal: input.retryOrdinal,
    priorDigest: input.priorTraceDigest,
    policyInvokedAt: input.policyInvokedAt,
    substitutionAllowed: input.substitutionAllowed,
  });
  return { decision, allowed: decision.ok };
}
