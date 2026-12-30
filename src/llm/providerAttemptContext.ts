import { AsyncLocalStorage } from 'node:async_hooks';
import { LLMError } from './errors.js';
import { hasCurrentCampaignFundingContext } from '../creative-run/CampaignExecutionAuthority.js';
import { verifyCreativeAdmission, type CreativeAdmissionProof } from '../runtime-core/CreativeAdmissionAuthority.js';
import type { ModelRole } from '../config/RoleConfig.js';
import type { HarnessTransportAuthority } from '../identity/harnessTransportGuard.js';
export type ProviderAttemptGuard = () => void | Promise<void>;
const providerAttemptGuards = new AsyncLocalStorage<ProviderAttemptGuard>();
const harnessTransportAuthorities = new AsyncLocalStorage<HarnessTransportAuthority>();
export type ProductTransportPurpose = 'generation' | 'evaluation' | 'studio' | 'harness';
export function productPurposeForRole(role: ModelRole | undefined): ProductTransportPurpose | undefined {
  if (role === 'generator') return 'generation';
  if (role === 'evaluator') return 'evaluation';
  if (role === 'studio' || role === 'harness') return role;
  return undefined;
}
export interface LiminalProductTransportGrant {
  readonly scope: {
    readonly schema: 'sinter.product-transport-scope';
    readonly schemaVersion: 1;
    readonly operationId: string;
    readonly effectId: string;
    readonly reservationDigest: string;
    readonly purpose: ProductTransportPurpose;
    readonly role: ModelRole;
  };
  readonly proof: CreativeAdmissionProof;
  readonly reserveAttempt?: (requestDigest: string) => Promise<void>;
}
const productTransportAuthority = new AsyncLocalStorage<LiminalProductTransportGrant>();
export function withProviderAttemptGuard<T>(
  guard: ProviderAttemptGuard | undefined, operation: () => Promise<T>,
): Promise<T> { return guard ? providerAttemptGuards.run(guard, operation) : operation(); }
export function withHarnessTransportAuthority<T>(
  authority: HarnessTransportAuthority, operation: () => Promise<T>,
): Promise<T> { return harnessTransportAuthorities.run(authority, operation); }
export function withLiminalProductTransportAuthority<T>(
  grant: LiminalProductTransportGrant, operation: () => Promise<T>,
): Promise<T> { return productTransportAuthority.run(grant, operation); }
export function currentHarnessTransportAuthority(): HarnessTransportAuthority | undefined { return harnessTransportAuthorities.getStore(); }
export function currentProductTransportGrant(): LiminalProductTransportGrant | undefined { return productTransportAuthority.getStore(); }
const providerAttemptLimits = new AsyncLocalStorage<{ remaining: number; additionalAttempts: () => number }>();
export async function withProviderAttemptLimit<T>(
  maximum: number, operation: (callsUsed: () => number) => Promise<T>, additionalAttempts: () => number = () => 0,
): Promise<{ result: T; providerCallsUsed: number }> {
  if (!Number.isSafeInteger(maximum) || maximum < 1) throw new Error('PROVIDER_CALL_LIMIT_INVALID');
  if (providerAttemptLimits.getStore()) throw new Error('PROVIDER_CALL_LIMIT_ALREADY_ACTIVE');
  const limit = { remaining: maximum, additionalAttempts };
  const callsUsed = () => maximum - limit.remaining + additionalAttempts();
  const result = await providerAttemptLimits.run(limit, () => operation(callsUsed));
  return { result, providerCallsUsed: callsUsed() };
}
export function assertProviderAttemptAllowed(): void | Promise<void> {
  const limit = providerAttemptLimits.getStore();
  if (limit) {
    if (limit.remaining <= limit.additionalAttempts()) throw new Error('PROVIDER_CALL_LIMIT_EXHAUSTED');
    limit.remaining--;
  }
  return providerAttemptGuards.getStore()?.();
}
export function assertRoleBoundProviderAttempt(
  role: ModelRole | undefined, environment = process.env.NODE_ENV,
): void {
  if (!role && environment !== 'test') { throw new LLMError('Roleless provider transport is forbidden', 'authority', undefined, false); }
  const grant = productTransportAuthority.getStore();
  const expectedPurpose = productPurposeForRole(role);
  if (environment !== 'test' && !hasCurrentCampaignFundingContext()
    && (!grant || !expectedPurpose || grant.scope.role !== role || grant.scope.purpose !== expectedPurpose
      || !verifyCreativeAdmission(grant.scope, grant.proof))) { throw new LLMError('Provider transport requires Liminal product command authority', 'authority', undefined, false); }
}
