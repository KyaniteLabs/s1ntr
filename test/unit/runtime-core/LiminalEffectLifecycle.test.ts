import { mkdtemp, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { FileLiminalOperationJournal } from '../../../src/runtime-core/LiminalCommandFilePersistence.js';
import { InMemoryLiminalOperationJournal } from '../../../src/runtime-core/LiminalCommandService.js';
import { canTransitionEffect } from '../../../src/runtime-core/LiminalEffectLifecycle.js';

type Journal = InMemoryLiminalOperationJournal | FileLiminalOperationJournal;

const admit = (journal: Journal, operationId: string): Promise<unknown> => journal.begin(operationId, {
  operationId, lineageId: `lineage:${operationId}`, commandDigest: 'a'.repeat(64), attemptsConsumed: 0 });

describe.each(['memory', 'file'] as const)('effect lifecycle (%s journal)', backend => {
  const roots: string[] = [];
  const open = async (): Promise<Journal> => {
    if (backend === 'memory') return new InMemoryLiminalOperationJournal();
    const root = await mkdtemp(path.join(os.tmpdir(), 'effect-lifecycle-'));
    roots.push(root);
    return new FileLiminalOperationJournal(path.join(root, 'journal.json'));
  };
  afterEach(async () => {
    await Promise.all(roots.splice(0).map(root => rm(root, { recursive: true, force: true })));
  });

  it('walks reserved → started → succeeded once and replays the same result', async () => {
    const journal = await open();
    await admit(journal, 'operation:ok');
    const reservation = await journal.reserveEffect('operation:ok', 'generation', {});
    expect(await journal.reserveEffect('operation:ok', 'generation', {})).toEqual(reservation);
    await expect(journal.completeEffect(reservation, { n: 1 })).rejects.toThrow('EFFECT_NOT_STARTED');
    await expect(journal.finishEffect(reservation, 'ambiguous', {})).rejects.toThrow('EFFECT_NOT_STARTED');
    await journal.startEffect(reservation);
    await expect(journal.startEffect(reservation)).rejects.toThrow('EFFECT_RESERVATION_ALREADY_CLAIMED');
    await journal.completeEffect(reservation, { n: 1 });
    await journal.completeEffect(reservation, { n: 1 });
    expect(await journal.completedEffect('operation:ok', 'generation')).toEqual({ n: 1 });
    await expect(journal.reserveEffect('operation:ok', 'generation', {})).rejects.toThrow('EFFECT_OUTCOME_UNRESOLVED');
  });

  it('refuses to finish an effect as succeeded without a result', async () => {
    const journal = await open();
    await admit(journal, 'operation:void');
    const reservation = await journal.reserveEffect('operation:void', 'generation', {});
    await journal.startEffect(reservation);
    await expect(journal.finishEffect(reservation, 'succeeded', {})).rejects.toThrow('EFFECT_SUCCEEDED_REQUIRES_RESULT');
    expect(await journal.completedEffect('operation:void', 'generation')).toBeNull();
  });

  it('rejects a second, different result for a succeeded effect', async () => {
    const journal = await open();
    await admit(journal, 'operation:digest');
    const reservation = await journal.reserveEffect('operation:digest', 'generation', {});
    await journal.startEffect(reservation);
    await journal.completeEffect(reservation, { n: 1 });
    await expect(journal.completeEffect(reservation, { n: 2 })).rejects.toThrow('EFFECT_RESULT_DIGEST_MISMATCH');
    expect(await journal.completedEffect('operation:digest', 'generation')).toEqual({ n: 1 });
  });

  it.each([
    ['generation', 'unsent', true],
    ['generation', 'failed', false],
    ['generation', 'ambiguous', false],
    ['render', 'failed', true],
  ] as const)('re-reserves a %s effect that ended %s only with proof it never left (allowed: %s)',
    async (kind, outcome, allowed) => {
      const journal = await open();
      await admit(journal, `operation:${kind}-${outcome}`);
      const reservation = await journal.reserveEffect(`operation:${kind}-${outcome}`, kind, {});
      await journal.startEffect(reservation);
      await journal.finishEffect(reservation, outcome, {});
      const again = journal.reserveEffect(`operation:${kind}-${outcome}`, kind, {});
      if (allowed) expect((await again).effectId).not.toBe(reservation.effectId);
      else await expect(again).rejects.toThrow('EFFECT_OUTCOME_UNRESOLVED');
    });
});

describe('effect lifecycle table', () => {
  it('gives every outcome state no exit', () => {
    for (const state of ['succeeded', 'failed', 'ambiguous', 'unsent'] as const) {
      expect(canTransitionEffect(state, 'reserved')).toBe(false);
      expect(canTransitionEffect(state, 'started')).toBe(false);
    }
    expect(canTransitionEffect('reserved', 'started')).toBe(true);
  });
});
