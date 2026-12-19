import { spawnSync } from 'node:child_process';
import { expect, it } from 'vitest';
import { PUBLIC_MEDIUMS } from '../../src/types/mediumNames.js';

const run = (...args: string[]) => spawnSync(process.execPath, ['scripts/domains/gauntlet.mjs', ...args], {
  env: { ...process.env, LIMINAL_LOG_LEVEL: 'error' }, encoding: 'utf8', timeout: 20_000,
});

it('checks every public medium through the real registry and the cycle templates', () => {
  const result = run('--all', '--ratchet');
  expect(result.status, result.stderr).toBe(0);
  const report = JSON.parse(result.stdout.trim().split('\n').at(-1)!);
  expect(report.total).toBe(PUBLIC_MEDIUMS.length);
  expect(report.passed).toBe(report.total);
  expect(report.domains.every((d: { id: string; routes: string[] }) =>
    d.routes.length === 3 && d.routes.every(actual => actual === d.id))).toBe(true);
});

it('accepts the public shader alias and fails for a missing or unknown domain', () => {
  const result = run('--domain', 'shader');
  expect(result.status, result.stderr).toBe(0);
  expect(JSON.parse(result.stdout.trim().split('\n').at(-1)!).domains[0].id).toBe('glsl');
  for (const args of [['--domain'], ['--domain', 'garbage'], ['--bogus']]) {
    expect(run(...args).status).toBe(2);
  }
});
