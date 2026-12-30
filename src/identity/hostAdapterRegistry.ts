import { stableStringify as canonicalJson } from '../utils/canonicalJson.js';
import { createHmac, randomBytes, timingSafeEqual } from 'node:crypto';
import type { ProviderFamily, ProviderSurface } from './types.js';
export interface HostAdapterDescriptor {
  readonly adapterId: string;
  readonly surface: ProviderSurface;
  readonly provider: ProviderFamily;
  readonly canEnforceNoSubstitution: boolean;
}
export interface HostTrustKey { readonly keyId: string; readonly secret: Uint8Array; }
function signJson(key: HostTrustKey, payload: unknown): string { return createHmac('sha256', key.secret).update(canonicalJson(payload)).digest('base64url'); }
function verifyJsonSignature(key: HostTrustKey, payload: unknown, signature: string): boolean {
  const expected = Buffer.from(signJson(key, payload), 'base64url');
  const supplied = Buffer.from(signature, 'base64url');
  if (expected.byteLength !== supplied.byteLength) return false;
  return timingSafeEqual(expected, supplied);
}
export function mintNonce(): string { return randomBytes(16).toString('base64url'); }
export function mintTrustKey(keyId: string): HostTrustKey { return { keyId, secret: randomBytes(32) }; }
export class HostAdapterRegistry {
  readonly #key: HostTrustKey;
  readonly #adapters: ReadonlyMap<string, HostAdapterDescriptor>;
  constructor(key: HostTrustKey, adapters: readonly HostAdapterDescriptor[]) {
    this.#key = key;
    const map = new Map<string, HostAdapterDescriptor>();
    for (const adapter of adapters) { map.set(adapter.adapterId, Object.freeze({ ...adapter })); }
    this.#adapters = map;
  }
  get keyId(): string { return this.#key.keyId; }
  listAdapters(): readonly HostAdapterDescriptor[] { return [...this.#adapters.values()]; }
  adapterForSurface(surface: ProviderSurface): HostAdapterDescriptor | undefined {
    for (const adapter of this.#adapters.values()) {
      if (adapter.surface === surface) return adapter;
    }
    return undefined;
  }
  canEnforceNoSubstitution(surface: ProviderSurface): boolean { return this.adapterForSurface(surface)?.canEnforceNoSubstitution ?? false; }
  issueReservationSignature(payload: { readonly schemaVersion: 'executor-reservation.v1' }): string {
    if (payload.schemaVersion !== 'executor-reservation.v1') throw new Error('INVALID_RESERVATION_ENVELOPE');
    return signJson(this.#key, payload);
  }
  issueAttestationSignature(payload: { readonly schemaVersion: 'executor-attestation.v1' | 'executor-attestation.v2' | 'executor-attestation.v3'; }): string {
    if (payload.schemaVersion !== 'executor-attestation.v1' && payload.schemaVersion !== 'executor-attestation.v2'
      && payload.schemaVersion !== 'executor-attestation.v3') { throw new Error('INVALID_ATTESTATION_ENVELOPE'); }
    return signJson(this.#key, payload);
  }
  issueCampaignFundingSignature(payload: { readonly schemaVersion: 'campaign-funding-reservation.v1' | 'campaign-funding-release.v1'; }): string {
    if (payload.schemaVersion !== 'campaign-funding-reservation.v1' && payload.schemaVersion !== 'campaign-funding-release.v1') { throw new Error('INVALID_CAMPAIGN_FUNDING_ENVELOPE'); }
    return signJson(this.#key, payload);
  }
  issueGLMCodingPlanSeatSignature(payload: { readonly schemaVersion: 'glm-coding-plan-seat.v1' | 'glm-coding-plan-invocation.v1'; }): string {
    if (payload.schemaVersion !== 'glm-coding-plan-seat.v1' && payload.schemaVersion !== 'glm-coding-plan-invocation.v1') { throw new Error('INVALID_GLM_CODING_PLAN_SEAT_ENVELOPE'); }
    return signJson(this.#key, payload);
  }
  verify(payload: unknown, signature: string): boolean { return verifyJsonSignature(this.#key, payload, signature); }
}
