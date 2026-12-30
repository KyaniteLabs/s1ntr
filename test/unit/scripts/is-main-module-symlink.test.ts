import { spawnSync } from 'node:child_process';
import { mkdtempSync, readdirSync, readFileSync, rmSync, statSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { describe, expect, it } from 'vitest';
import { isMainModule } from '../../../scripts/lib/isMainModule.mjs';

const SCRIPTS_DIR = resolve('scripts');

function listScriptFiles(dir: string): string[] {
  const out: string[] = [];
  for (const entry of readdirSync(dir)) {
    const full = join(dir, entry);
    const st = statSync(full);
    if (st.isDirectory()) {
      out.push(...listScriptFiles(full));
    } else if (/\.(?:mjs|js|ts)$/.test(entry)) {
      out.push(full);
    }
  }
  return out;
}

const UNSAFE_ENTRYPOINT_PATTERNS: ReadonlyArray<RegExp> = [
  /import\.meta\.url\s*===\s*(?:`file:\/\/\$\{process\.argv\[1\]\}`|pathToFileURL\s*\(\s*process\.argv\[1\])/,
  /process\.argv\[1\]\s*===\s*fileURLToPath\s*\(\s*import\.meta\.url\s*\)/,
  /fileURLToPath\s*\(\s*import\.meta\.url\s*\)\s*===\s*(?:path\.)?resolve\s*\(\s*process\.argv\[1\]\s*\)/,
  /(?:path\.)?resolve\s*\(\s*process\.argv\[1\]\s*\)\s*===\s*(?:fileURLToPath\s*\(\s*import\.meta\.url\s*\)|(?:path\.)?resolve\s*\(\s*new URL\s*\(\s*import\.meta\.url\s*\)\.pathname\s*\))/,
  /(?:path\.)?resolve\s*\(\s*process\.argv\[1\]\s*\)\.endsWith\s*\(/,
  /process\.argv\[1\]\??\.endsWith\s*\(/,
];

describe('isMainModule symlink safety', () => {
  it('returns true when invoked through a symlink and false for unrelated paths or undefined argv1', () => {
    const dir = mkdtempSync(join(tmpdir(), 'is-main-symlink-'));
    try {
      const target = join(dir, 'real-script.mjs');
      const link = join(dir, 'linked-script.mjs');
      const helperUrl = pathToFileURL(resolve('scripts/lib/isMainModule.mjs')).href;
      writeFileSync(
        target,
        `import { isMainModule } from ${JSON.stringify(helperUrl)};\n` +
        `console.log(isMainModule(import.meta.url, process.argv[1]) ? 'IS_MAIN' : 'NOT_MAIN');\n`,
        'utf8',
      );
      symlinkSync(target, link);

      expect(isMainModule(pathToFileURL(target).href, link)).toBe(true);
      expect(isMainModule(pathToFileURL(target).href, target)).toBe(true);
      expect(isMainModule(pathToFileURL(target).href, join(dir, 'other.mjs'))).toBe(false);
      expect(isMainModule(pathToFileURL(target).href, '')).toBe(false);
      expect(isMainModule(pathToFileURL(target).href, undefined)).toBe(false);

      const res = spawnSync(process.execPath, [link], { encoding: 'utf8' });
      expect(res.status).toBe(0);
      expect(res.stdout.trim()).toBe('IS_MAIN');
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it('has zero symlink-unsafe process.argv[1] entrypoint comparisons under scripts/', () => {
    const offenders: string[] = [];
    for (const file of listScriptFiles(SCRIPTS_DIR)) {
      const src = readFileSync(file, 'utf8');
      const lines = src.split('\n');
      for (let i = 0; i < lines.length; i += 1) {
        const line = lines[i];
        if (!line.includes('process.argv[1]')) continue;
        if (UNSAFE_ENTRYPOINT_PATTERNS.some((re) => re.test(line))) {
          offenders.push(`${file}:${i + 1}: ${line.trim()}`);
        }
      }
    }
    expect(offenders).toEqual([]);
  });
});
