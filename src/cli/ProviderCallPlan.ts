export const DEFAULT_CREATE_ATTEMPTS = 2;
export interface ReverseCallPlan { readonly createCap: number; }
export function planReverseCalls(cap: number | undefined, visionCalls: number): ReverseCallPlan {
  if (cap === undefined) return { createCap: DEFAULT_CREATE_ATTEMPTS };
  if (!Number.isInteger(cap) || cap < 1) throw new Error('PROVIDER_CAP_INVALID: --max-provider-calls must be a positive integer');
  const left = cap - visionCalls;
  if (left < 1) throw new Error(`PROVIDER_CAP_EXHAUSTED: --max-provider-calls ${cap} is spent by the image read (${visionCalls}); raise the cap`);
  return { createCap: left };
}
export function revisionCap(cap: number | undefined, visionCalls: number, createConsumed: number): number | null {
  if (cap === undefined) return DEFAULT_CREATE_ATTEMPTS;
  const left = cap - visionCalls - createConsumed;
  return left >= 1 ? left : null;
}
