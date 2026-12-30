import { randomUUID } from 'node:crypto';
import { link, mkdir, open, readFile, rename, stat, unlink } from 'node:fs/promises';
import { promises as fsPromises, openSync, closeSync, existsSync, fstatSync, linkSync, lstatSync, mkdirSync, readFileSync, readlinkSync, realpathSync, renameSync, statSync, writeSync, unlinkSync } from 'node:fs';
import { dirname, basename, join, resolve } from 'node:path';
import { takeOverStaleFileLock } from './dirLease.js';

function canonicalizeLexicalParents(absPath: string): string {
  let cur = absPath;
  const lexTail: string[] = [];
  for (;;) {
    try {
      const real = realpathSync(cur);
      return lexTail.length > 0 ? join(real, ...lexTail) : real;
    } catch {
      const parent = dirname(cur);
      if (parent === cur) return absPath;
      lexTail.unshift(basename(cur));
      cur = parent;
    }
  }
}

export function canonicalStorePath(filePath: string): string {
  const abs = resolve(filePath);
  if (typeof realpathSync !== 'function' || typeof lstatSync !== 'function') return abs;
  let cur = abs;
  const tail: string[] = [];
  let hops = 0;
  while (hops < 16) {
    try {
      const real = realpathSync(cur);
      return tail.length > 0 ? join(real, ...tail) : real;
    } catch {
      try {
        const st = lstatSync(cur);
        if (st.isSymbolicLink()) {
          const linkTarget = readlinkSync(cur);
          cur = resolve(canonicalizeLexicalParents(dirname(cur)), linkTarget);
          hops += 1;
          continue;
        }
      } catch {
        // Entry does not exist yet; walk up to the deepest existing ancestor.
      }
      const parent = dirname(cur);
      if (parent === cur) return abs;
      tail.unshift(basename(cur));
      cur = parent;
    }
  }
  const canonicalCur = canonicalizeLexicalParents(cur);
  return tail.length > 0 ? join(canonicalCur, ...tail) : canonicalCur;
}

export function canonicalLockPath(lockPath: string): string {
  const parentDir = dirname(lockPath);
  const parentBase = basename(parentDir);
  if (parentBase.endsWith('.leases') && parentBase !== '.leases') {
    const canonicalParentStore = canonicalStorePath(parentDir.slice(0, -'.leases'.length));
    return join(`${canonicalParentStore}.leases`, basename(lockPath));
  }
  const base = basename(lockPath);
  if (lockPath.endsWith('.lock') && base !== '.lock') {
    return `${canonicalStorePath(lockPath.slice(0, -'.lock'.length))}.lock`;
  }
  if (lockPath.endsWith('.lease') && base !== '.lease') {
    return `${canonicalStorePath(lockPath.slice(0, -'.lease'.length))}.lease`;
  }
  return canonicalStorePath(lockPath);
}
let quarantineSeq = 0;
export function nextQuarantinePath(
  filePath: string,
  sep: '-' | '.' = '-',
  options?: { skipDirectories?: boolean },
): string {
  const base = `${filePath}.corrupt${sep}${Date.now()}`;
  try {
    const st = lstatSync(base);
    if (st.isDirectory() && !options?.skipDirectories) return base;
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code === 'ENOENT') return base;
    return base;
  }
  for (;;) {
    const candidate = `${base}${sep}${process.pid}${sep}${++quarantineSeq}`;
    try {
      lstatSync(candidate);
    } catch (err) {
      if ((err as NodeJS.ErrnoException).code === 'ENOENT') return candidate;
      return candidate;
    }
  }
}
export function quarantineCorruptFileSync(
  filePath: string,
  sep: '-' | '.' = '-',
  options?: { skipDirectories?: boolean },
): string {
  const targetPath = canonicalStorePath(filePath);
  const st = lstatSync(targetPath);
  if (!st.isFile()) {
    throw Object.assign(
      new Error(`Cannot quarantine non-regular file: ${targetPath}`),
      { code: st.isSymbolicLink() ? 'ELOOP' : 'EISDIR' },
    );
  }
  const qPath = nextQuarantinePath(targetPath, sep, options);
  renameSync(targetPath, qPath);
  return qPath;
}
export async function quarantineCorruptFile(
  filePath: string,
  sep: '-' | '.' = '-',
  options?: { skipDirectories?: boolean },
): Promise<string> {
  const targetPath = canonicalStorePath(filePath);
  const st = await fsPromises.lstat(targetPath);
  if (!st.isFile()) {
    throw Object.assign(
      new Error(`Cannot quarantine non-regular file: ${targetPath}`),
      { code: st.isSymbolicLink() ? 'ELOOP' : 'EISDIR' },
    );
  }
  const qPath = nextQuarantinePath(targetPath, sep, options);
  await fsPromises.rename(targetPath, qPath);
  return qPath;
}
export interface FileLockOptions {
  timeoutMs?: number;
  staleMs?: number;
  timeoutError?: (lockPath: string) => Error;
}
const realSetTimeout = globalThis.setTimeout.bind(globalThis);
const realPerformanceNow = globalThis.performance.now.bind(globalThis.performance);
const monotonicNow = () => realPerformanceNow();
const sleep = (ms: number) => new Promise(resolve => realSetTimeout(resolve, ms));
async function publishFileLockAsync(lockPath: string, ownerPayload: string, allowCreateTargetDir: boolean): Promise<number | null> {
  const initPath = `${lockPath}.init-${process.pid}-${randomUUID()}`;
  let handle;
  try {
    try {
      handle = await open(initPath, 'wx');
    } catch (openErr) {
      if (!allowCreateTargetDir || (openErr as NodeJS.ErrnoException).code !== 'ENOENT') throw openErr;
      await mkdir(dirname(lockPath), { recursive: true });
      handle = await open(initPath, 'wx');
    }
    await handle.writeFile(ownerPayload);
    const ino = (await handle.stat()).ino;
    await handle.close();
    handle = undefined;
    try {
      await link(initPath, lockPath);
      return ino;
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === 'EEXIST') return null;
      throw error;
    }
  } finally {
    if (handle) await handle.close().catch(() => undefined);
    await unlink(initPath).catch(() => undefined);
  }
}
function publishFileLockSync(lockPath: string, ownerPayload: string, allowCreateTargetDir: boolean): number | null {
  const initPath = `${lockPath}.init-${process.pid}-${randomUUID()}`;
  let fd: number | undefined;
  try {
    try {
      fd = openSync(initPath, 'wx');
    } catch (openErr) {
      if (!allowCreateTargetDir || (openErr as NodeJS.ErrnoException).code !== 'ENOENT') throw openErr;
      mkdirSync(dirname(lockPath), { recursive: true });
      fd = openSync(initPath, 'wx');
    }
    writeSync(fd, ownerPayload);
    const ino = fstatSync(fd).ino;
    closeSync(fd);
    fd = undefined;
    try {
      linkSync(initPath, lockPath);
      return ino;
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === 'EEXIST') return null;
      throw error;
    }
  } finally {
    if (fd !== undefined) { try { closeSync(fd); } catch { /* ignore */ } }
    try { unlinkSync(initPath); } catch { /* ignore */ }
  }
}
async function releaseOwnedLock(lockPath: string, acquiredIno: number, ownerPayload: string): Promise<void> {
  try {
    const currentStat = await stat(lockPath);
    if (currentStat.ino !== acquiredIno) return;
    const current = await readFile(lockPath, 'utf8');
    if (current !== ownerPayload) return;
    const retired = `${lockPath}.rel-${process.pid}-${randomUUID()}`;
    await rename(lockPath, retired);
    try {
      const moved = await readFile(retired, 'utf8');
      if (moved !== ownerPayload) {
        try { await link(retired, lockPath); } catch { /* 3rd holder already occupies lockPath; never overwrite */ }
        return;
      }
    } finally {
      await unlink(retired).catch(() => undefined);
    }
  } catch { /* already gone or replaced */ }
}
function releaseOwnedLockSync(lockPath: string, acquiredIno: number, ownerPayload: string): void {
  try {
    const currentStat = statSync(lockPath);
    if (currentStat.ino !== acquiredIno) return;
    const current = readFileSync(lockPath, 'utf8');
    if (current !== ownerPayload) return;
    const retired = `${lockPath}.rel-${process.pid}-${randomUUID()}`;
    renameSync(lockPath, retired);
    try {
      const moved = readFileSync(retired, 'utf8');
      if (moved !== ownerPayload) {
        try { linkSync(retired, lockPath); } catch { /* 3rd holder already occupies lockPath; never overwrite */ }
        return;
      }
    } finally {
      try { unlinkSync(retired); } catch { /* already gone */ }
    }
  } catch { /* already gone or replaced */ }
}
export async function acquireFileLock(
  lockPath: string, options: FileLockOptions = {},
): Promise<() => Promise<void>> {
  const timeoutMs = options.timeoutMs ?? 10_000;
  const staleMs = options.staleMs ?? 30_000;
  const resolvedLockPath = canonicalLockPath(lockPath);
  const callerParent = dirname(resolve(lockPath));
  const targetParent = dirname(resolvedLockPath);
  const allowCreateTargetDir = callerParent !== targetParent && typeof existsSync === 'function' && existsSync(callerParent);
  const startedAt = monotonicNow();
  for (;;) {
    const ownerPayload = `${process.pid}-${randomUUID()}\n`;
    const acquiredIno = await publishFileLockAsync(resolvedLockPath, ownerPayload, allowCreateTargetDir);
    if (acquiredIno === null) {
      if (takeOverStaleFileLock(resolvedLockPath, staleMs)) {
        continue;
      }
      if (monotonicNow() - startedAt >= timeoutMs) {
        throw options.timeoutError ? options.timeoutError(lockPath) : new Error(`FILE_LOCK_TIMEOUT: ${lockPath}`);
      }
      await sleep(10 + Math.floor(Math.random() * 15));
      continue;
    }
    let released = false;
    return async () => {
      if (released) return;
      released = true;
      await releaseOwnedLock(resolvedLockPath, acquiredIno, ownerPayload);
    };
  }
}
export function acquireFileLockSync(
  lockPath: string, options: FileLockOptions = {},
): () => void {
  const timeoutMs = options.timeoutMs ?? 10_000;
  const staleMs = options.staleMs ?? 30_000;
  const resolvedLockPath = canonicalLockPath(lockPath);
  const callerParent = dirname(resolve(lockPath));
  const targetParent = dirname(resolvedLockPath);
  const allowCreateTargetDir = callerParent !== targetParent && typeof existsSync === 'function' && existsSync(callerParent);
  const startedAt = Date.now();
  const pause = new Int32Array(new SharedArrayBuffer(4));
  for (;;) {
    const ownerPayload = `${process.pid}-${randomUUID()}\n`;
    const acquiredIno = publishFileLockSync(resolvedLockPath, ownerPayload, allowCreateTargetDir);
    if (acquiredIno === null) {
      if (takeOverStaleFileLock(resolvedLockPath, staleMs)) {
        continue;
      }
      if (Date.now() - startedAt >= timeoutMs) {
        throw options.timeoutError ? options.timeoutError(lockPath) : new Error(`FILE_LOCK_TIMEOUT: ${lockPath}`);
      }
      Atomics.wait(pause, 0, 0, 5 + Math.floor(Math.random() * 10));
      continue;
    }
    let released = false;
    return () => {
      if (released) return;
      released = true;
      releaseOwnedLockSync(resolvedLockPath, acquiredIno, ownerPayload);
    };
  }
}
export async function withFileLock<T>(
  lockPath: string, fn: () => Promise<T>, options: FileLockOptions = {},
): Promise<T> {
  const release = await acquireFileLock(lockPath, options);
  try {
    return await fn();
  } finally {
    await release();
  }
}
export function withFileLockSync<T>(
  lockPath: string, fn: () => T, options: FileLockOptions = {},
): T {
  const release = acquireFileLockSync(lockPath, options);
  try {
    return fn();
  } finally {
    release();
  }
}
