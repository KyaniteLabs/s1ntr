import { describe, expect, it, vi } from 'vitest';
import { TasteModelTrainer } from '../../../src/learning/TasteModelTrainer.js';
import { TasteModelRuntime } from '../../../src/learning/TasteModelRuntime.js';
import { experiments, benchmarkTrial } from '../../../scripts/quality/taste-experiments.js';

describe('offline taste experiments', () => {
  it('defaults to doing nothing and keeps midpoint training outside the live runtime', () => {
    const train = vi.spyOn(TasteModelTrainer.prototype, 'train');
    const load = vi.spyOn(TasteModelRuntime.prototype, 'load');
    try {
      expect(experiments([])).toEqual({});
      expect(train).not.toHaveBeenCalled();
      const { midpoint } = experiments(['--midpoint']);
      expect(midpoint?.linearWins).toBeLessThan(2);
      expect(midpoint?.quadraticWins).toBe(2);
      expect(load).not.toHaveBeenCalled();
    } finally {
      vi.restoreAllMocks();
    }
  });

  it('uses equal budgets, no repeated votes, and disjoint evaluation candidates', () => {
    const rows = benchmarkTrial(7);
    expect(rows).toEqual(benchmarkTrial(7));
    expect(rows.map(row => row.strategy)).toEqual(['informative', 'random', 'distant']);
    for (const row of rows) {
      expect(row.votes).toHaveLength(32);
      expect(new Set(row.votes).size).toBe(32);
      expect(row.votes.every(key => /^train-\d+:train-\d+$/.test(key))).toBe(true);
      expect(row.scores.map(s => s.budget)).toEqual([4, 8, 16, 32]);
      expect(row.scores.every(s => s.pairCount === 496 && s.agreement >= 0 && s.agreement <= 1)).toBe(true);
      expect(row.testIds).toHaveLength(32);
      expect(row.testIds.every(id => id.startsWith('test-'))).toBe(true);
      expect(row.testIds).toEqual(rows[0].testIds);
    }
  });
});
