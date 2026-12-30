import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { expect, it } from 'vitest';
import { isolatedCliEnv } from '../../helpers/isolatedCli.js';

// A compost run without executor authority scores fragments on neutral defaults. It must not
// exit 0, or loops and CI promote those fabricated scores as a good run.
it('exits 3 when compost runs degraded without executor authority', () => {
  const authorityRoot = mkdtempSync(path.join(tmpdir(), 'sinter-authority-'));
  // bootstrapExecutorAuthority refuses a trust key that is not a regular file.
  mkdirSync(path.join(authorityRoot, 'trust-key.json'));
  const { env, home } = isolatedCliEnv({ SINTER_EXECUTOR_AUTHORITY_ROOT: authorityRoot });
  try {
    const result = spawnSync(process.execPath, [path.resolve('bin/sinter'), 'compost', 'seeds', 'list'], {
      cwd: home,
      env,
      encoding: 'utf8',
      timeout: 120_000,
    });
    expect(result.stderr).toContain('executor authority unavailable');
    expect(result.status, result.stderr).toBe(3);
  } finally {
    rmSync(home, { recursive: true, force: true });
    rmSync(authorityRoot, { recursive: true, force: true });
  }
});
