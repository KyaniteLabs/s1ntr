export const CREATIVE_RUN_STATUSES = ['reserved', 'completed', 'failed'] as const;
export type CreativeRunStatus = (typeof CREATIVE_RUN_STATUSES)[number];
export const CREATIVE_RUN_TRANSITIONS: Readonly<Record<CreativeRunStatus, readonly CreativeRunStatus[]>> = { reserved: ['failed', 'completed'], failed: ['completed'], completed: [], };
export function canTransitionCreativeRun(from: CreativeRunStatus, to: CreativeRunStatus): boolean { return CREATIVE_RUN_TRANSITIONS[from].includes(to); }
export class IllegalCreativeRunTransitionError extends Error {
  constructor(readonly from: CreativeRunStatus, readonly to: CreativeRunStatus) {
    super(`Creative run is ${from}; cannot move it to ${to}.`);
    this.name = 'IllegalCreativeRunTransitionError';
  }
}
export function transitionCreativeRun(from: CreativeRunStatus, to: 'completed' | 'failed'): CreativeRunStatus {
  if (canTransitionCreativeRun(from, to)) return to;
  throw new IllegalCreativeRunTransitionError(from, to);
}
