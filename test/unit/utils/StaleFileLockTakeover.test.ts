import { spawnSync } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, rmSync, utimesSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { LEASE_STALE_MS, takeOverStaleFileLock } from '../../../src/utils/dirLease.js';

describe('stale takeover of plain lock files', () => {
  const roots: string[] = [];
  const lockWith = (pid: number | null): string => {
    const dir = mkdtempSync(path.join(os.tmpdir(), 'stale-lock-'));
    roots.push(dir);
    const lock = path.join(dir, 'ledger.json.lock');
    writeFileSync(lock, pid === null ? '' : String(pid), { mode: 0o600 });
    const stale = new Date(Date.now() - LEASE_STALE_MS - 60_000);
    utimesSync(lock, stale, stale);
    return lock;
  };
  afterEach(() => {
    roots.splice(0).forEach(dir => rmSync(dir, { recursive: true, force: true }));
  });

  it('takes over a lock whose holder is dead', () => {
    const dead = spawnSync(process.execPath, ['-e', 'process.exit(0)']).pid;
    expect(dead).toBeTypeOf('number');
    const lock = lockWith(dead as number);
    expect(takeOverStaleFileLock(lock)).toBe(true);
    expect(existsSync(lock)).toBe(false);
  });

  it("does not take over a live holder's lock, however old", () => {
    const lock = lockWith(process.pid);
    expect(takeOverStaleFileLock(lock)).toBe(false);
    expect(readFileSync(lock, 'utf8')).toBe(String(process.pid));
  });

  it('takes over a stale lock whose holder is unknown', () => {
    expect(takeOverStaleFileLock(lockWith(null))).toBe(true);
  });

  it('leaves a fresh lock alone even when its holder is unknown', () => {
    const lock = lockWith(null);
    utimesSync(lock, new Date(), new Date());
    expect(takeOverStaleFileLock(lock)).toBe(false);
  });
});
