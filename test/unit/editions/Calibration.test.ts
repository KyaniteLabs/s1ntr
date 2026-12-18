import { describe, expect, it } from 'vitest';
import { calibrate, type Vote } from '../../../src/editions/Calibration.js';

const makeVote = (
  pair: string,
  overrides: Partial<Omit<Vote, 'pair'>> = {},
): Vote => ({
  artist: 'artist-a',
  domain: 'domain-a',
  family: `family-${pair}`,
  pair,
  choice: 'revision',
  prediction: 'revision',
  axis: 'brightness',
  direction: 'increase',
  split: 'fit',
  ...overrides,
});

const EMPTY_SUMMARY = {
  total: 0,
  decisive: 0,
  both: 0,
  neither: 0,
  agreements: 0,
  misses: 0,
  ties: 0,
  accuracy: null,
  families: 0,
};

const guidanceFor = (...votes: Vote[]): string[] =>
  calibrate(votes, 'artist-a', 'domain-a').guidance;

describe('calibrate', () => {
  it('summarizes fit and holdout with unique families, ties, and non-decisive votes', () => {
    const votes: Vote[] = [
      makeVote('f1', { family: 'alpha', choice: 'revision', prediction: 'revision' }),
      makeVote('f2', { family: 'alpha', choice: 'original', prediction: 'tie' }),
      makeVote('f3', { family: 'beta', choice: 'revision', prediction: 'original' }),
      makeVote('f4', { family: 'gamma', choice: 'both', prediction: 'revision' }),
      makeVote('f5', { family: 'delta', choice: 'neither', prediction: 'tie' }),
      makeVote('h1', {
        family: 'hold-a',
        split: 'holdout',
        choice: 'original',
        prediction: 'original',
      }),
      makeVote('h2', {
        family: 'hold-b',
        split: 'holdout',
        choice: 'both',
        prediction: 'original',
      }),
      makeVote('h3', {
        family: 'hold-c',
        split: 'holdout',
        choice: 'neither',
        prediction: 'tie',
      }),
      makeVote('h4', {
        family: 'hold-a',
        split: 'holdout',
        choice: 'revision',
        prediction: 'tie',
      }),
    ];

    const result = calibrate(votes, 'artist-a', 'domain-a');

    expect(result.fit).toEqual({
      total: 5,
      decisive: 3,
      both: 1,
      neither: 1,
      agreements: 1,
      misses: 1,
      ties: 1,
      accuracy: 1 / 3,
      families: 4,
    });
    expect(result.holdout).toEqual({
      total: 4,
      decisive: 2,
      both: 1,
      neither: 1,
      agreements: 1,
      misses: 0,
      ties: 1,
      accuracy: 0.5,
      families: 3,
    });
    expect(result.guidance).toEqual([]);
  });

  it('returns null accuracy when there are no decisive votes and zero accuracy for all ties', () => {
    expect(calibrate([], 'artist-a', 'domain-a')).toEqual({
      fit: EMPTY_SUMMARY,
      holdout: EMPTY_SUMMARY,
      guidance: [],
    });

    expect(
      calibrate([makeVote('other', { artist: 'artist-b' })], 'artist-a', 'domain-a'),
    ).toEqual({
      fit: EMPTY_SUMMARY,
      holdout: EMPTY_SUMMARY,
      guidance: [],
    });

    const nonDecisive = calibrate(
      [
        makeVote('b', { family: 'b-fam', choice: 'both' }),
        makeVote('n', { family: 'n-fam', split: 'holdout', choice: 'neither' }),
      ],
      'artist-a',
      'domain-a',
    );

    expect(nonDecisive.fit).toEqual({
      total: 1,
      decisive: 0,
      both: 1,
      neither: 0,
      agreements: 0,
      misses: 0,
      ties: 0,
      accuracy: null,
      families: 1,
    });
    expect(nonDecisive.holdout).toEqual({
      total: 1,
      decisive: 0,
      both: 0,
      neither: 1,
      agreements: 0,
      misses: 0,
      ties: 0,
      accuracy: null,
      families: 1,
    });

    const allTies = calibrate(
      [makeVote('t', { choice: 'revision', prediction: 'tie' })],
      'artist-a',
      'domain-a',
    );
    expect(allTies.fit).toMatchObject({
      decisive: 1,
      ties: 1,
      agreements: 0,
      misses: 0,
      accuracy: 0,
    });
  });

  it('rejects duplicate pair ids only within the requested scope', () => {
    const duplicate = [
      makeVote('pair-1', { family: 'first', split: 'fit' }),
      makeVote('pair-1', { family: 'second', split: 'holdout' }),
    ];
    expect(() => calibrate(duplicate, 'artist-a', 'domain-a')).toThrow(
      'Duplicate pair id: pair-1',
    );

    const outsideDuplicate = [
      makeVote('target-pair'),
      makeVote('pair-1', { artist: 'artist-b', family: 'one' }),
      makeVote('pair-1', { artist: 'artist-b', family: 'two' }),
    ];
    expect(() => calibrate(outsideDuplicate, 'artist-a', 'domain-a')).not.toThrow();
    expect(() => calibrate(outsideDuplicate, 'artist-b', 'domain-a')).toThrow(
      'Duplicate pair id: pair-1',
    );
  });

  it('rejects a family split across fit and holdout within a scope', () => {
    const mixed = [
      makeVote('a', { family: 'mixed', split: 'fit' }),
      makeVote('b', { family: 'mixed', split: 'holdout' }),
    ];
    expect(() => calibrate(mixed, 'artist-a', 'domain-a')).toThrow(
      'Family crosses fit and holdout: mixed',
    );

    const nonDecisiveMixed = [
      makeVote('a', { family: 'mixed', split: 'fit', choice: 'both' }),
      makeVote('b', { family: 'mixed', split: 'holdout', choice: 'neither' }),
    ];
    expect(() => calibrate(nonDecisiveMixed, 'artist-a', 'domain-a')).toThrow(
      'Family crosses fit and holdout: mixed',
    );

    const consistent = [
      makeVote('a', { family: 'mixed', split: 'fit' }),
      makeVote('b', { family: 'mixed', split: 'fit' }),
      makeVote('c', { family: 'held', split: 'holdout' }),
      makeVote('d', { family: 'held', split: 'holdout' }),
    ];
    expect(() => calibrate(consistent, 'artist-a', 'domain-a')).not.toThrow();
  });

  it('isolates summaries, guidance, duplicate detection, and family splits by artist and domain', () => {
    const votes = [
      makeVote('shared-pair', { family: 'shared-family', axis: 'contrast' }),
      makeVote('shared-pair', {
        domain: 'domain-b',
        family: 'shared-family',
        split: 'holdout',
        choice: 'both',
        prediction: 'tie',
        axis: 'contrast',
      }),
      makeVote('b-1', { domain: 'domain-b', family: 'b-one', axis: 'contrast' }),
      makeVote('b-2', { domain: 'domain-b', family: 'b-two', axis: 'contrast' }),
      makeVote('shared-pair', {
        artist: 'artist-b',
        domain: 'domain-a',
        family: 'c-one',
        axis: 'contrast',
      }),
      makeVote('c-2', {
        artist: 'artist-b',
        domain: 'domain-a',
        family: 'c-two',
        axis: 'contrast',
      }),
    ];

    const a = calibrate(votes, 'artist-a', 'domain-a');
    expect(a.fit).toEqual({
      total: 1,
      decisive: 1,
      both: 0,
      neither: 0,
      agreements: 1,
      misses: 0,
      ties: 0,
      accuracy: 1,
      families: 1,
    });
    expect(a.holdout).toEqual(EMPTY_SUMMARY);
    expect(a.guidance).toEqual([]);

    const b = calibrate(votes, 'artist-a', 'domain-b');
    expect(b.fit).toEqual({
      total: 2,
      decisive: 2,
      both: 0,
      neither: 0,
      agreements: 2,
      misses: 0,
      ties: 0,
      accuracy: 1,
      families: 2,
    });
    expect(b.holdout).toEqual({
      total: 1,
      decisive: 0,
      both: 1,
      neither: 0,
      agreements: 0,
      misses: 0,
      ties: 0,
      accuracy: null,
      families: 1,
    });
    expect(b.guidance).toEqual(['increase contrast (2/2 families)']);

    const c = calibrate(votes, 'artist-b', 'domain-a');
    expect(c.fit.total).toBe(2);
    expect(c.fit.families).toBe(2);
    expect(c.guidance).toEqual(['increase contrast (2/2 families)']);
  });

  it('requires at least two families and at least two-thirds family support', () => {
    const voteSet = (
      entries: ReadonlyArray<readonly [string, 'original' | 'revision']>,
    ): Vote[] =>
      entries.map(([family, choice], index) =>
        makeVote(`threshold-${index}`, {
          family,
          axis: 'contrast',
          choice,
          prediction: choice,
        }),
      );

    expect(
      guidanceFor(
        ...voteSet([
          ['a', 'revision'],
          ['b', 'revision'],
          ['c', 'original'],
        ]),
      ),
    ).toEqual(['increase contrast (2/3 families)']);

    expect(
      guidanceFor(
        ...voteSet([
          ['a', 'revision'],
          ['b', 'revision'],
          ['c', 'original'],
          ['d', 'original'],
        ]),
      ),
    ).toEqual([]);

    expect(guidanceFor(...voteSet([['a', 'revision']]))).toEqual([]);

    expect(
      guidanceFor(
        ...voteSet([
          ['a', 'revision'],
          ['b', 'revision'],
          ['c', 'revision'],
          ['d', 'original'],
          ['e', 'original'],
        ]),
      ),
    ).toEqual([]);

    expect(
      guidanceFor(
        ...voteSet([
          ['a', 'revision'],
          ['b', 'revision'],
          ['c', 'revision'],
          ['d', 'revision'],
          ['e', 'original'],
          ['f', 'original'],
        ]),
      ),
    ).toEqual(['increase contrast (4/6 families)']);
  });

  it('nets support per family and ignores non-decisive, change, and zero-score votes', () => {
    const votes = [
      makeVote('a1', {
        family: 'alpha',
        axis: 'brightness',
        choice: 'revision',
        prediction: 'tie',
        direction: 'increase',
      }),
      makeVote('a2', {
        family: 'alpha',
        axis: 'brightness',
        choice: 'revision',
        direction: 'increase',
      }),
      makeVote('a3', {
        family: 'alpha',
        axis: 'brightness',
        choice: 'original',
        direction: 'increase',
      }),
      makeVote('b1', {
        family: 'beta',
        axis: 'brightness',
        choice: 'revision',
        prediction: 'tie',
        direction: 'increase',
      }),
      makeVote('g1', {
        family: 'gamma',
        axis: 'brightness',
        choice: 'revision',
        direction: 'increase',
      }),
      makeVote('g2', {
        family: 'gamma',
        axis: 'brightness',
        choice: 'original',
        direction: 'increase',
      }),
      makeVote('d1', {
        family: 'delta',
        axis: 'brightness',
        choice: 'both',
        direction: 'increase',
      }),
      makeVote('e1', {
        family: 'epsilon',
        axis: 'brightness',
        choice: 'revision',
        direction: 'change',
      }),
      makeVote('z1', {
        family: 'zeta',
        axis: 'brightness',
        choice: 'neither',
        direction: 'decrease',
      }),
    ];

    expect(guidanceFor(...votes)).toEqual(['increase brightness (2/2 families)']);
  });

  it('maps choice and direction signs and sorts guidance by axis', () => {
    const votes = [
      makeVote('contrast-1', {
        family: 'a',
        axis: 'contrast',
        choice: 'original',
        direction: 'decrease',
      }),
      makeVote('contrast-2', {
        family: 'b',
        axis: 'contrast',
        choice: 'original',
        direction: 'decrease',
      }),
      makeVote('contrast-3', {
        family: 'c',
        axis: 'contrast',
        choice: 'revision',
        direction: 'decrease',
      }),
      makeVote('depth-1', {
        family: 'a',
        axis: 'depth',
        choice: 'revision',
        direction: 'decrease',
      }),
      makeVote('depth-2', {
        family: 'b',
        axis: 'depth',
        choice: 'revision',
        direction: 'decrease',
      }),
      makeVote('brightness-1', {
        family: 'alpha',
        axis: 'brightness',
        choice: 'revision',
        direction: 'increase',
      }),
      makeVote('brightness-2', {
        family: 'beta',
        axis: 'brightness',
        choice: 'revision',
        direction: 'increase',
      }),
    ];

    expect(guidanceFor(...votes)).toEqual([
      'increase brightness (2/2 families)',
      'increase contrast (2/3 families)',
      'decrease depth (2/2 families)',
    ]);
  });

  it('derives guidance from fit votes only', () => {
    const votes = [
      makeVote('fit', {
        family: 'fit-family',
        axis: 'contrast',
        choice: 'revision',
        direction: 'increase',
      }),
      makeVote('h1', {
        family: 'hold-one',
        axis: 'contrast',
        split: 'holdout',
        choice: 'revision',
        direction: 'increase',
      }),
      makeVote('h2', {
        family: 'hold-two',
        axis: 'contrast',
        split: 'holdout',
        choice: 'revision',
        direction: 'increase',
      }),
    ];

    const result = calibrate(votes, 'artist-a', 'domain-a');
    expect(result.fit.total).toBe(1);
    expect(result.holdout.total).toBe(2);
    expect(result.guidance).toEqual([]);
  });
});