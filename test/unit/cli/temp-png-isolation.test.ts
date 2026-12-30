import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../..');

describe('bin/sinter temp screenshot paths', () => {
  it('uses private mkdtempSync directories instead of predictable /tmp/sj- or /tmp/sss- filenames', () => {
    const src = readFileSync(path.join(repoRoot, 'bin', 'sinter'), 'utf8');
    expect(src).not.toMatch(/path\.join\(['"]\/tmp['"],\s*`(?:sj|sss)-\$\{Date\.now\(\)\}\.png`\)/);
    expect(src).toContain("fs.mkdtempSync(path.join(os.tmpdir(), 'sinter-sj-'))");
    expect(src).toContain("fs.mkdtempSync(path.join(os.tmpdir(), 'sinter-sss-'))");
  });
});
