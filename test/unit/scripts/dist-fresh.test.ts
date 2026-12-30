import { mkdtempSync, mkdirSync, utimesSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { staleDistPairs } from '../../../scripts/ci/dist-fresh.mjs';

describe('staleDistPairs', () => {
  it('names a compiled file older than its source and ignores a fresh pair', () => {
    const repo = mkdtempSync(path.join(tmpdir(), 'dist-fresh-'));
    mkdirSync(path.join(repo, 'src'), { recursive: true });
    mkdirSync(path.join(repo, 'dist'), { recursive: true });
    const src = path.join(repo, 'src', 'a.ts');
    const dist = path.join(repo, 'dist', 'a.js');
    writeFileSync(src, 'export const a = 1;\n');
    writeFileSync(dist, 'export const a = 1;\n');
    const old = new Date(Date.now() - 60_000);
    utimesSync(dist, old, old);
    utimesSync(src, new Date(), new Date());
    expect(staleDistPairs(repo)).toEqual(['a.js']);
    const now = new Date();
    utimesSync(src, now, now);
    utimesSync(dist, now, now);
    expect(staleDistPairs(repo)).toEqual([]);
  });
});
