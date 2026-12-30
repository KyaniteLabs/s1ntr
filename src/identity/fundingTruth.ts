import { createHash } from 'node:crypto';
import type { ExhaustionClass, FundingMode, FundingTruth, QuotaCounters, QuotaSurface } from './types.js';
export function computeSeatDigest(secret: string): string { return createHash('sha256').update(secret).digest('hex'); }
export function computeResourceBudgetDigest(counters: QuotaCounters): string {
  return createHash('sha256')
    .update(
      JSON.stringify({ calls: counters.calls, inputTokens: counters.inputTokens, outputTokens: counters.outputTokens, activeSeconds: counters.activeSeconds, }),
    )
    .digest('hex');
}
export function subscriptionFunding(input: { seatDigest: string; quotaCounters: QuotaCounters; quotaSurface?: QuotaSurface; }): FundingTruth {
  return {
    mode: 'subscription-seat',
    quotaSurface: input.quotaSurface ?? 'subscription-seat',
    seatDigest: input.seatDigest,
    resourceBudgetDigest: computeResourceBudgetDigest(input.quotaCounters),
    quotaCounters: Object.freeze({ ...input.quotaCounters }),
  };
}
export function meteredFunding(input: { meteredReceiptDigest: string; approvedUsdCeiling: number; quotaCounters: QuotaCounters; }): FundingTruth {
  if (!Number.isFinite(input.approvedUsdCeiling) || input.approvedUsdCeiling <= 0) {
    throw new Error(`METERED_CEILING_INVALID: approvedUsdCeiling must be positive finite (got ${input.approvedUsdCeiling})`);
  }
  return {
    mode: 'metered-api',
    quotaSurface: 'metered-api',
    meteredReceiptDigest: input.meteredReceiptDigest,
    approvedUsdCeiling: input.approvedUsdCeiling,
    quotaCounters: Object.freeze({ ...input.quotaCounters }),
  };
}
export function offlineFunding(input: { quotaCounters: QuotaCounters }): FundingTruth { return { mode: 'offline-local', quotaSurface: 'local', quotaCounters: Object.freeze({ ...input.quotaCounters }), }; }
export type FundingTerminalReason =
  | { readonly class: 'subscription-quota-exhausted'; readonly quotaSurface: QuotaSurface; readonly resetTime?: string }
  | { readonly class: 'metered-spend-exhausted'; readonly approvedUsdCeiling: number }
  | { readonly class: 'rate-limited'; readonly quotaSurface: QuotaSurface }
  | { readonly class: 'seat-unavailable'; readonly quotaSurface: QuotaSurface }
  | { readonly class: 'capacity-unknown'; readonly quotaSurface: QuotaSurface };
export function terminalReasonForExhaustion(
  mode: FundingMode, exhaustion: ExhaustionClass, options?: { quotaSurface?: QuotaSurface; resetTime?: string; approvedUsdCeiling?: number },
): FundingTerminalReason {
  if (exhaustion === 'subscription-quota-exhausted' || (mode === 'subscription-seat' && exhaustion === 'seat-unavailable')) {
    return { class: 'subscription-quota-exhausted', quotaSurface: options?.quotaSurface ?? 'subscription-seat', resetTime: options?.resetTime, };
  }
  if (exhaustion === 'metered-spend-exhausted') { return { class: 'metered-spend-exhausted', approvedUsdCeiling: options?.approvedUsdCeiling ?? 0, }; }
  if (exhaustion === 'rate-limited') { return { class: 'rate-limited', quotaSurface: options?.quotaSurface ?? 'metered-api' }; }
  if (exhaustion === 'seat-unavailable') { return { class: 'seat-unavailable', quotaSurface: options?.quotaSurface ?? 'cliproxy-seat' }; }
  return { class: 'capacity-unknown', quotaSurface: options?.quotaSurface ?? 'metered-api' };
}
export function isFundingTruthComplete(funding: FundingTruth): boolean {
  if (funding.mode === 'subscription-seat') { return Boolean(funding.seatDigest) && Boolean(funding.resourceBudgetDigest); }
  if (funding.mode === 'metered-api') {
    return (
      Boolean(funding.meteredReceiptDigest) && typeof funding.approvedUsdCeiling === 'number' && Number.isFinite(funding.approvedUsdCeiling) &&
      funding.approvedUsdCeiling > 0
    );
  }
  return true;
}
