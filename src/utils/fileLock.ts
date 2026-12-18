/**
 * Cross-process exclusive lock on a sidecar `.lock` file.
 *
 * `open(path, 'wx')` fails when the file exists, so only one process (or one
 * caller in this process) holds the lock at a time. A lock left behind by a
 * crashed holder is taken over once it is older than `staleMs`.
 */

import { open, stat, unlink } from 'node:fs/promises';
import { openSync, closeSync, writeSync, statSync, unlinkSync, readFileSync, fstatSync, type Stats } from 'node:fs';

export interface FileLockOptions {
  /** Give up waiting after this long (default 10s). */
  timeoutMs?: number;
  /** Treat a lock file older than this as abandoned (default 30s). */
  staleMs?: number;
}

const sleep = (ms: number) => new Promise(resolve => setTimeout(resolve, ms));

function ignoreMissing(error: unknown): void {
  if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error;
}

function sameLock(a: Stats, b: Stats): boolean {
  return a.ino === b.ino && a.dev === b.dev;
}

// Recheck under a per-inode mutex so two contenders cannot both unlink a stale
// sidecar. Only the abandoned-lock path needs these synchronous operations.
function reclaim(lockPath: string, staleMs: number, observed: Stats): boolean {
  if (Date.now() - observed.mtimeMs <= staleMs) return false;
  const guard = lockPath + '.reclaim-' + observed.ino;
  let fd: number;
  try {
    fd = openSync(guard, 'wx');
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== 'EEXIST') throw error;
    try {
      if (Date.now() - statSync(guard).mtimeMs > 30_000) unlinkSync(guard);
    } catch (missing) { ignoreMissing(missing); }
    return false;
  }
  try {
    const current = statSync(lockPath);
    if (!sameLock(observed, current) || Date.now() - current.mtimeMs <= staleMs) return false;
    const pid = Number(readFileSync(lockPath, 'utf8').trim());
    if (Number.isSafeInteger(pid) && pid > 0 && pid <= 0x7fffffff) {
      try {
        process.kill(pid, 0);
        return false;
      } catch (error) {
        const code = (error as NodeJS.ErrnoException).code;
        if (code === 'EPERM') return false;
        if (code !== 'ESRCH') throw error;
      }
    }
    unlinkSync(lockPath);
    return true;
  } catch (error) {
    ignoreMissing(error);
    return false;
  } finally {
    try { closeSync(fd); } finally { unlinkSync(guard); }
  }
}

function limits(options: FileLockOptions) {
  const { timeoutMs = 10_000, staleMs = 30_000 } = options;
  if (![timeoutMs, staleMs].every(n => Number.isFinite(n) && n >= 0)) {
    throw new RangeError('Lock timeoutMs and staleMs must be finite and non-negative');
  }
  return { timeoutMs, staleMs };
}

export async function withFileLock<T>(
  lockPath: string,
  fn: () => Promise<T>,
  options: FileLockOptions = {},
): Promise<T> {
  const { timeoutMs, staleMs } = limits(options);
  const startedAt = Date.now();
  for (;;) {
    let handle;
    try {
      handle = await open(lockPath, 'wx');
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'EEXIST') throw error;
      const lockStat = await stat(lockPath).catch(ignoreMissing);
      if (lockStat && reclaim(lockPath, staleMs, lockStat)) continue;
      if (Date.now() - startedAt >= timeoutMs) {
        throw new Error(`FILE_LOCK_TIMEOUT: ${lockPath}`);
      }
      await sleep(10 + Math.floor(Math.random() * 15));
      continue;
    }
    try {
      await handle.writeFile(`${process.pid}\n`);
      return await fn();
    } finally {
      try {
        const current = await stat(lockPath).catch(ignoreMissing);
        if (current && sameLock(current, await handle.stat())) await unlink(lockPath).catch(ignoreMissing);
      } finally {
        await handle.close();
      }
    }
  }
}

/**
 * Synchronous variant of {@link withFileLock} for read-modify-write code that
 * cannot be async (e.g. static, synchronous ledgers). Same `wx` lock file and
 * stale-takeover rules; waits by blocking on a short `Atomics.wait`.
 */
export function withFileLockSync<T>(
  lockPath: string,
  fn: () => T,
  options: FileLockOptions = {},
): T {
  const { timeoutMs, staleMs } = limits(options);
  const startedAt = Date.now();
  const pause = new Int32Array(new SharedArrayBuffer(4));
  for (;;) {
    let fd: number;
    try {
      fd = openSync(lockPath, 'wx');
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'EEXIST') throw error;
      try {
        if (reclaim(lockPath, staleMs, statSync(lockPath))) continue;
      } catch (missing) { ignoreMissing(missing); }
      if (Date.now() - startedAt >= timeoutMs) {
        throw new Error(`FILE_LOCK_TIMEOUT: ${lockPath}`);
      }
      Atomics.wait(pause, 0, 0, 5 + Math.floor(Math.random() * 10));
      continue;
    }
    try {
      writeSync(fd, `${process.pid}\n`);
      return fn();
    } finally {
      try {
        if (sameLock(statSync(lockPath), fstatSync(fd))) unlinkSync(lockPath);
      } catch (error) {
        ignoreMissing(error);
      } finally {
        closeSync(fd);
      }
    }
  }
}
