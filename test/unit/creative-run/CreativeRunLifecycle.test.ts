import { describe, expect, it } from 'vitest';
import { CREATIVE_RUN_TRANSITIONS, IllegalCreativeRunTransitionError, canTransitionCreativeRun,
  transitionCreativeRun } from '../../../src/creative-run/CreativeRunLifecycle.js';

describe('creative run lifecycle', () => {
  it('walks reserved → failed → completed and reserves straight to completed', () => {
    expect(transitionCreativeRun('reserved', 'failed')).toBe('failed');
    expect(transitionCreativeRun('failed', 'completed')).toBe('completed');
    expect(transitionCreativeRun('reserved', 'completed')).toBe('completed');
  });

  it('rejects an out-of-order write with a typed error', () => {
    expect(() => transitionCreativeRun('completed', 'failed')).toThrowError(IllegalCreativeRunTransitionError);
    expect(canTransitionCreativeRun('completed', 'completed')).toBe(false);
    expect(CREATIVE_RUN_TRANSITIONS.completed).toEqual([]);
  });
});
