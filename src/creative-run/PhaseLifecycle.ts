export const PHASE_STATUSES = ['pending', 'running', 'completed', 'failed'] as const;
export type PhaseStatus = (typeof PHASE_STATUSES)[number];
export const PHASE_TRANSITIONS: Readonly<Record<PhaseStatus, readonly PhaseStatus[]>> = {
  pending: ['running', 'completed'],
  running: ['completed', 'failed'],
  failed: ['running', 'completed'],
  completed: [],
};
export function isPhaseStatus(value: unknown): value is PhaseStatus {
  return typeof value === 'string' && (PHASE_STATUSES as readonly string[]).includes(value);
}
export function canTransitionPhase(from: unknown, to: PhaseStatus): boolean {
  if (!isPhaseStatus(from)) return false;
  return PHASE_TRANSITIONS[from].includes(to);
}
export class IllegalPhaseTransitionError extends Error {
  constructor(readonly phase: string, readonly from: unknown, readonly to: PhaseStatus) {
    super(`Campaign phase "${phase}" is ${String(from)}; cannot move it to ${to}.`);
    this.name = 'IllegalPhaseTransitionError';
  }
}
export function assertPhaseTransition(phase: string, from: unknown, to: PhaseStatus): void {
  if (!canTransitionPhase(from, to)) {
    throw new IllegalPhaseTransitionError(phase, from, to);
  }
}
