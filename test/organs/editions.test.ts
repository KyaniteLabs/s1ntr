import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { describe as describeMedia } from '../../src/editions/Judge.js';
import { verifyPair, type artifact } from '../../src/editions/Artifact.js';
import { materialize, sha } from '../../src/editions/Preservation.js';

describe('editions', () => {
  it('presents exact text and verifies the reversible delta', () => {
    const source = '  ***\n  *é*\n  ***';
    const parent: ReturnType<typeof artifact> = {
      source, domain: 'ascii', digest: sha(source), family: sha(source), dir: '.', libraries: [], edition: undefined,
    };
    const plan = {
      sourceDigest: parent.digest, request: 'hollow out the center', axis: 'density', direction: 'decrease',
      slot: { kind: 'text', find: 'é' },
    } as const;
    const result = materialize({ ...parent, plan }, JSON.stringify({ replacement: ' ' }));
    const child = { ...parent, ...result, digest: sha(result.source) };
    expect(verifyPair(parent, child)).toEqual(plan);
    expect(() => verifyPair(parent, { ...child, source: child.source.trim() })).toThrow();
    expect(describeMedia(['data:text/plain;base64,' + Buffer.from(child.source).toString('base64')], []))
      .toEqual(['  ***\n  * *\n  ***']);
  });
  it('retains the live order disagreement without passing it to calibration', () => {
    const { ascii, input, undo } = JSON.parse(readFileSync('test/organs/outputs/editions.txt', 'utf8'));
    expect(ascii.answers).toEqual([]);
    expect(ascii.excluded[0].results[0].normalized).not.toEqual(ascii.excluded[0].results[1].normalized);
    expect(input).toEqual({ ballot: ascii.ballot, submitted: 0, omitted: 1 });
    expect(new Set(undo).size).toBe(16);
  });
});
