import type { LiminalEffectKind } from './LiminalCommandService.js';
export const LIMINAL_EFFECT_OUTCOMES = ['succeeded', 'failed', 'ambiguous', 'unsent'] as const;
export type LiminalEffectOutcome = (typeof LIMINAL_EFFECT_OUTCOMES)[number];
export const LIMINAL_EFFECT_STATES = ['reserved', 'started', ...LIMINAL_EFFECT_OUTCOMES] as const;
export type LiminalEffectState = (typeof LIMINAL_EFFECT_STATES)[number];
export const LIMINAL_EFFECT_TRANSITIONS: Readonly<Record<LiminalEffectState, readonly LiminalEffectState[]>> = { reserved: ['started'], started: LIMINAL_EFFECT_OUTCOMES, succeeded: [], failed: [], ambiguous: [], unsent: [], };
export function canTransitionEffect(from: LiminalEffectState, to: LiminalEffectState): boolean { return LIMINAL_EFFECT_TRANSITIONS[from].includes(to); }
export class IllegalEffectTransitionError extends Error {
  constructor(readonly code: string, readonly from: LiminalEffectState, readonly to: LiminalEffectState) {
    super(code);
    this.name = 'IllegalEffectTransitionError';
  }
}
export function assertEffectReattempt(kind: LiminalEffectKind, prior: LiminalEffectState): void {
  if (prior === 'reserved' || prior === 'unsent' || (kind === 'render' && prior === 'failed')) return;
  throw new IllegalEffectTransitionError('EFFECT_OUTCOME_UNRESOLVED', prior, 'reserved');
}
export function assertEffectTransition(from: LiminalEffectState, expected: 'reserved' | 'started', next: LiminalEffectState): void {
  if (from === expected) return;
  throw new IllegalEffectTransitionError(expected === 'reserved' ? 'EFFECT_RESERVATION_ALREADY_CLAIMED' : 'EFFECT_NOT_STARTED', from, next);
}
export function assertEffectFinalOutcome(outcome: LiminalEffectOutcome): void {
  if (outcome === 'succeeded') { throw new IllegalEffectTransitionError('EFFECT_SUCCEEDED_REQUIRES_RESULT', 'started', outcome); }
}
export function effectAlreadyCompleted(from: LiminalEffectState, resultDigest: string, priorDigest: string | undefined): boolean {
  if (from === 'succeeded') {
    if (resultDigest === priorDigest) return true;
    throw new IllegalEffectTransitionError('EFFECT_RESULT_DIGEST_MISMATCH', from, 'succeeded');
  }
  assertEffectTransition(from, 'started', 'succeeded');
  return false;
}
