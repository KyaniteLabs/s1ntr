/**
 * Unit tests for ReplayBiasPolicy — Phase 15
 *
 * Tests taste-blended replay selection and alignment checks.
 */

import { describe, it, expect, beforeEach } from 'vitest';
import { ReplayBiasPolicy } from '../../../src/learning/ReplayBiasPolicy.js';
import { TasteModelTrainer } from '../../../src/learning/TasteModelTrainer.js';
import { DESCRIPTOR_AXES } from '../../../src/emergence/BehaviorDescriptorExtractor.js';
import type { ArchiveEntry } from '../../../src/emergence/types.js';

function makeDescriptor(values: number[]): import('../../../src/emergence/types.js').BehaviorDescriptor {
  return {
    values: values.map((v, i) => ({ axis: DESCRIPTOR_AXES[i], value: v })),
    source: 'test',
    extractedAt: new Date().toISOString(),
  };
}

function makeEntry(id: string, descValues: number[], quality: number, fertility: number = 0.5): ArchiveEntry {
  return {
    id,
    artifactRef: { kind: 'test', path: `test/${id}` },
    descriptor: makeDescriptor(descValues),
    lineage: { artifactId: id, parentIds: [], provenance: 'fresh-generation', createdAt: new Date().toISOString() },
    qualityScore: quality,
    signals: { novelty: 0.5, structure: 0.5, temporalRichness: 0.5, perturbationResilience: 0.5, fertility, aesthetic: 0.5 },
    archivedAt: new Date().toISOString(),
  };
}

const WEIGHTS = {
  axisWeights: [0.7, 0.3],
  qualityWeight: 0.4,
  trainedAt: new Date().toISOString(),
  pairCount: 10,
  trainingAgreement: 0.9,
};

describe('ReplayBiasPolicy', () => {
  let policy: ReplayBiasPolicy;

  beforeEach(() => {
    policy = new ReplayBiasPolicy({ minTasteScore: 0.1 });
  });

  it.each([
    { winner: 'A', dimensions: 6, low: 0.1, high: 0.9, quality: 0.5 },
    { winner: 'B', dimensions: 6, low: 0.1, high: 0.9, quality: 0.5 },
    { winner: 'A', dimensions: 2, low: 0.48, high: 0.52, quality: 0.6 },
    { winner: 'B', dimensions: 2, low: 0.48, high: 0.52, quality: 0.6 },
  ])('learns and replays a single vote for $winner on $dimensions axes', ({
    winner, dimensions, low, high, quality,
  }) => {
    const rest = Array(dimensions - 1).fill(0.5);
    const a = { id: 'A', descriptor: [low, ...rest], quality };
    const b = { id: 'B', descriptor: [high, ...rest], quality };
    const pool = [a, b].map(c => makeEntry(c.id, c.descriptor, c.quality));
    const weights = new TasteModelTrainer().train([{
      winner: winner === 'A' ? a : b,
      loser: winner === 'A' ? b : a,
      channel: 'human', source: winner === 'A' ? 'pairwise-a' : 'pairwise-b',
      confidence: 1, capturedAt: '2026-01-01T00:00:00Z',
    }]);
    expect(weights.trainingAgreement).toBe(1);
    expect(weights.trainingTieRate).toBe(0);
    expect(Math.sign(weights.axisWeights[0])).toBe(winner === 'A' ? -1 : 1);

    const replay = new ReplayBiasPolicy();
    replay.loadModel(JSON.parse(JSON.stringify(weights)));
    const selected = replay.selectForReplay(pool, 2).map(entry => entry.id);
    expect(selected[0]).toBe(winner);
    if (dimensions === 6) {
      expect(selected).toEqual([winner]);
      const strict = new ReplayBiasPolicy({ minTasteScore: 0.95 });
      strict.loadModel(JSON.parse(JSON.stringify(weights)));
      expect(strict.selectForReplay(pool, 2)).toEqual([]);
    }
  });

  it('falls back to quality + fertility when no model loaded', () => {
    const entries = [
      makeEntry('low', [0.2], 0.3, 0.3),
      makeEntry('high', [0.8], 0.9, 0.8),
    ];
    const selected = policy.selectForReplay(entries, 1);
    expect(selected).toHaveLength(1);
    expect(selected[0].id).toBe('high');
  });

  it('uses taste model when loaded', () => {
    policy.loadModel(WEIGHTS);
    const entries = [
      makeEntry('aligned', [0.9, 0.8, 0.5], 0.7),
      makeEntry('unaligned', [0.1, 0.1, 0.5], 0.9),
    ];
    const selected = policy.selectForReplay(entries, 1);
    expect(selected).toHaveLength(1);
    expect(selected[0].id).toBe('aligned');
  });

  it('selects requested count of entries', () => {
    policy.loadModel(WEIGHTS);
    const entries = Array.from({ length: 10 }, (_, i) =>
      makeEntry(`e${i}`, [i / 10, 0.5, 0.5], 0.5),
    );
    const selected = policy.selectForReplay(entries, 3);
    expect(selected).toHaveLength(3);
  });

  it('blendedScore returns number in valid range', () => {
    policy.loadModel(WEIGHTS);
    const entry = makeEntry('a', [0.5, 0.5, 0.5], 0.6);
    const score = policy.blendedScore(entry);
    expect(typeof score).toBe('number');
    expect(isFinite(score)).toBe(true);
  });

  it('isTasteAligned returns true for high-scoring entries', () => {
    policy.loadModel(WEIGHTS);
    const entry = makeEntry('a', [0.9, 0.8, 0.5], 0.9);
    expect(policy.isTasteAligned(entry)).toBe(true);
  });

  it('handles empty entries gracefully', () => {
    policy.loadModel(WEIGHTS);
    expect(policy.selectForReplay([], 5)).toEqual([]);
  });

  it('isModelLoaded reflects model state', () => {
    expect(policy.isModelLoaded()).toBe(false);
    policy.loadModel(WEIGHTS);
    expect(policy.isModelLoaded()).toBe(true);
  });
});
