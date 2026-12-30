export type ModelRole = 'generator' | 'evaluator' | 'harness' | 'studio';
export type ProviderSurface =
  | 'openai-direct'
  | 'anthropic-direct'
  | 'google-direct'
  | 'glm-direct'
  | 'glm-coding-plan-seat'
  | 'minimax-token-plan-seat'
  | 'minimax-direct'
  | 'moonshot-direct'
  | 'kimi-cliproxy'
  | 'codex-cli-seat'
  | 'claude-cli-seat'
  | 'agy-cli-seat'
  | 'command-code-cli-seat'
  | 'grok-cli-seat'
  | 'hermes-cli-seat'
  | 'hermes-codex-seat'
  | 'kilo-web-balance'
  | 'kilo-gateway-entitlement'
  | 'kilo-cli-entitlement'
  | 'cliproxy-seat'
  | 'ollama-cloud'
  | 'lmstudio-local'
  | 'lan-gateway-litellm'
  | 'openrouter'
  | 'unknown';
export type ProviderFamily = | 'openai' | 'anthropic' | 'google' | 'glm' | 'minimax' | 'moonshot' | 'kimi' | 'kilo' | 'ollama' | 'lmstudio' | 'openrouter' | 'unknown';
export type ModelEffort = 'low' | 'medium' | 'high' | 'xhigh' | 'max';
export type FundingMode = 'subscription-seat' | 'metered-api' | 'offline-local';
export type QuotaSurface =
  | 'hermes-codex-seat'
  | 'cliproxy-seat'
  | 'codex-cli-seat'
  | 'claude-cli-seat'
  | 'agy-cli-seat'
  | 'command-code-cli-seat'
  | 'grok-cli-seat'
  | 'kilo-gateway-entitlement'
  | 'kilo-cli-entitlement'
  | 'kilo-web-balance'
  | 'metered-api'
  | 'glm-coding-plan-seat'
  | 'minimax-token-plan-seat'
  | 'subscription-seat'
  | 'local';
export type ExhaustionClass = | 'subscription-quota-exhausted' | 'metered-spend-exhausted' | 'rate-limited' | 'seat-unavailable' | 'capacity-unknown';
export interface SeatBinding { readonly seatId: string; readonly seatDigest: string; readonly surface: ProviderSurface; }
export interface ExecutorIdentity { readonly provider: ProviderFamily; readonly model: string; readonly effort: ModelEffort; readonly alias?: string; }
export interface FundingTruth {
  readonly mode: FundingMode;
  readonly quotaSurface: QuotaSurface;
  readonly seatDigest?: string;
  readonly resourceBudgetDigest?: string;
  readonly quotaCounters: Readonly<QuotaCounters>;
  readonly meteredReceiptDigest?: string;
  readonly approvedUsdCeiling?: number;
}
export interface QuotaCounters { readonly calls: number; readonly inputTokens: number; readonly outputTokens: number; readonly activeSeconds: number; }
export type ConfigSourceLayer =
  | 'project-config'
  | 'user-config'
  | 'role-specific-env-override'
  | 'generic-env-override'
  | 'default-inheritance'
  | 'generator-to-harness-inheritance'
  | 'fallbacks-harness'
  | 'internal-retry'
  | 'persisted-restart-hydration'
  | 'explicit-harness-client'
  | 'legacy-config-conversion';
export type EligibilityPhase =
  | 'config-mutation'
  | 'provider-construction'
  | 'post-merged-resolution'
  | 'pre-primary-transport'
  | 'pre-fallback-transport'
  | 'pre-retry-transport'
  | 'pre-harness-client-construction'
  | 'pre-restart-hydration';
export type PostconditionFailureReason =
  | 'signature-invalid'
  | 'schema-version-mismatch'
  | 'wrong-trust-key'
  | 'expired'
  | 'wrong-adapter'
  | 'wrong-surface'
  | 'effort-mismatch'
  | 'seat-mismatch'
  | 'identity-mismatch'
  | 'fallback-chain-incomplete'
  | 'hidden-fallback'
  // Transport-specific postcondition failures.
  | 'attestation-unsigned'
  | 'attestation-replayed'
  | 'attestation-nonce-burned'
  | 'attestation-effort-downgraded'
  | 'attestation-policy-rejection'
  | 'reservation-not-consumed'
  | 'reservation-self-asserted';
