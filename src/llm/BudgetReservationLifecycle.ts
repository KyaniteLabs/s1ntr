export const BUDGET_HOLD_MAX_AGE_MS = 24 * 60 * 60 * 1000;
export const BUDGET_RESERVATION_STATES = ['held', 'settled'] as const;
export type BudgetReservationState = (typeof BUDGET_RESERVATION_STATES)[number];
export const BUDGET_RESERVATION_TRANSITIONS: Readonly<Record<BudgetReservationState,
  readonly BudgetReservationState[]>> = { held: ['settled'], settled: [], };
export interface BudgetReservation { readonly state: BudgetReservationState; readonly usd: number; readonly heldAtMs: number; }
export function canTransitionBudgetReservation(from: BudgetReservationState, to: BudgetReservationState): boolean { return BUDGET_RESERVATION_TRANSITIONS[from].includes(to); }
export function isStaleBudgetReservation(hold: BudgetReservation, nowMs: number): boolean { return hold.state === 'held' && nowMs - hold.heldAtMs > BUDGET_HOLD_MAX_AGE_MS; }
