export const LEARNING_AUTHORIZATION_EXECUTION_TTL_MS = 24 * 60 * 60 * 1000;
export const LEARNING_AUTHORIZATION_STATES = ['active', 'executing', 'revoked', 'consumed', 'expired'] as const;
export type LearningAuthorizationState = (typeof LEARNING_AUTHORIZATION_STATES)[number];
export const LEARNING_AUTHORIZATION_TRANSITIONS: Readonly<Record<LearningAuthorizationState,
  readonly LearningAuthorizationState[]>> = { active: ['executing', 'revoked', 'expired'], executing: ['active', 'consumed', 'revoked', 'expired'], revoked: [], consumed: [], expired: [], };
export function isLearningAuthorizationState(value: unknown): value is LearningAuthorizationState { return typeof value === 'string' && (LEARNING_AUTHORIZATION_STATES as readonly string[]).includes(value); }
export function canTransitionLearningAuthorization(from: LearningAuthorizationState, to: LearningAuthorizationState): boolean { return LEARNING_AUTHORIZATION_TRANSITIONS[from].includes(to); }
export class IllegalLearningAuthorizationTransitionError extends Error {
  constructor(readonly authorizationId: string, readonly from: LearningAuthorizationState, readonly to: LearningAuthorizationState) {
    super(`CAMPAIGN_LEARNING_AUTHORIZATION_NOT_ACTIVE: authorization "${authorizationId}" is ${from}; `
      + `cannot move it to ${to}.`);
    this.name = 'IllegalLearningAuthorizationTransitionError';
  }
}
export function assertLearningAuthorizationTransition(id: string, from: LearningAuthorizationState, to: LearningAuthorizationState): void {
  if (!canTransitionLearningAuthorization(from, to)) { throw new IllegalLearningAuthorizationTransitionError(id, from, to); }
}
export function isStaleLearningAuthorizationExecution(beganAt: string, nowMs: number): boolean {
  const beganAtMs = Date.parse(beganAt);
  return Number.isFinite(beganAtMs) && nowMs - beganAtMs > LEARNING_AUTHORIZATION_EXECUTION_TTL_MS;
}
