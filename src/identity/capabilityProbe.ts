import type { ExhaustionClass, ProviderSurface, QuotaSurface } from './types.js';
export interface CapabilityProbeResult {
  readonly surface: ProviderSurface;
  readonly state: 'available' | 'denied' | 'capability-unknown';
  readonly exhaustionClass?: ExhaustionClass;
  readonly resetTime?: string;
  readonly detail?: string;
  readonly evidence?: CapabilityProbeEvidence;
}
export interface CapabilityProbeEvidence { readonly probeClass: string; readonly probedAt: string; readonly endpoint?: string; }
export interface CapabilitySnapshot { readonly results: readonly CapabilityProbeResult[]; }
export function probeResult(snapshot: CapabilitySnapshot, surface: ProviderSurface): CapabilityProbeResult | undefined { return snapshot.results.find((r) => r.surface === surface); }
export function isSurfaceAvailable(snapshot: CapabilitySnapshot, surface: ProviderSurface): boolean { return probeResult(snapshot, surface)?.state === 'available'; }
export function isSurfaceAttestedAvailable(
  snapshot: CapabilitySnapshot, surface: ProviderSurface, options: { now: Date; maxAgeMs: number },
): boolean {
  const result = probeResult(snapshot, surface);
  if (result?.state !== 'available' || !result.evidence) return false;
  if (!Number.isFinite(options.maxAgeMs) || options.maxAgeMs < 0) return false;
  const { probeClass, probedAt } = result.evidence;
  if (probeClass.trim() === '') return false;
  const probedMs = Date.parse(probedAt);
  if (!Number.isFinite(probedMs)) return false;
  const ageMs = options.now.getTime() - probedMs;
  return ageMs >= 0 && ageMs <= options.maxAgeMs;
}
export function isSurfaceDenied(snapshot: CapabilitySnapshot, surface: ProviderSurface): boolean { return probeResult(snapshot, surface)?.state === 'denied'; }
export function buildCapabilitySnapshot(results: readonly CapabilityProbeResult[]): CapabilitySnapshot {
  const seen = new Set<ProviderSurface>();
  for (const result of results) {
    if (seen.has(result.surface)) {
      throw new Error(`CAPABILITY_PROBE_DUPLICATE: surface ${result.surface} appears twice`);
    }
    seen.add(result.surface);
  }
  return { results: Object.freeze([...results]) };
}
export function quotaSurfaceFor(providerSurface: ProviderSurface): QuotaSurface | null {
  switch (providerSurface) {
    case 'cliproxy-seat':
      return 'cliproxy-seat';
    case 'kilo-gateway-entitlement':
      return 'kilo-gateway-entitlement';
    case 'kilo-cli-entitlement':
      return 'kilo-cli-entitlement';
    case 'kilo-web-balance':
      return 'kilo-web-balance';
    case 'glm-coding-plan-seat':
      return 'glm-coding-plan-seat';
    case 'minimax-token-plan-seat':
      return 'minimax-token-plan-seat';
    case 'openai-direct':
    case 'anthropic-direct':
    case 'google-direct':
    case 'glm-direct':
    case 'minimax-direct':
    case 'moonshot-direct':
      return 'metered-api';
    case 'lmstudio-local':
    case 'ollama-cloud':
      return 'local';
    default:
      return null;
  }
}
export function kiloGatewayDenied(options: {
  gatewayExhaustionClass?: ExhaustionClass;
  resetTime?: string;
  webBalanceState?: 'available' | 'denied' | 'capability-unknown';
  cliState?: 'available' | 'denied' | 'capability-unknown';
}): CapabilitySnapshot {
  return buildCapabilitySnapshot([
    { surface: 'kilo-web-balance', state: options.webBalanceState ?? 'capability-unknown' },
    { surface: 'kilo-gateway-entitlement', state: 'denied', exhaustionClass: options.gatewayExhaustionClass ?? 'subscription-quota-exhausted', resetTime: options.resetTime, },
    { surface: 'kilo-cli-entitlement', state: options.cliState ?? 'capability-unknown' },
  ]);
}
