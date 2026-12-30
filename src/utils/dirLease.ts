import { randomUUID } from 'node:crypto';
import { link, mkdir, open, readFile, rename, rm, rmdir, stat, unlink, utimes } from 'node:fs/promises';
import { closeSync, fstatSync, linkSync, mkdirSync, openSync, readFileSync, renameSync, rmdirSync, rmSync, statSync, unlinkSync, writeSync } from 'node:fs';
import path from 'node:path';
import { canonicalLockPath } from './fileLock.js';
export const LEASE_STALE_MS = 20_000;
const RECLAIM_LOCK_STALE_MS = 10_000;
function ownerPidFromText(raw: string): number | null {
  const trimmed = raw.trim();
  if (!trimmed) return null;
  if (trimmed.startsWith('{')) {
    try {
      const parsed = JSON.parse(trimmed) as { pid?: number };
      return Number.isSafeInteger(parsed.pid) && parsed.pid! > 0 ? parsed.pid! : null;
    } catch { return null; }
  }
  const match = /^(\d+)(?:[:-]|$)/.exec(trimmed);
  if (!match) return null;
  const pid = Number.parseInt(match[1], 10);
  return Number.isSafeInteger(pid) && pid > 0 ? pid : null;
}
function fileIsStaleAndDead(filePath: string, staleMs: number): boolean {
  const fileStat = statSync(filePath);
  const age = Date.now() - fileStat.mtimeMs;
  if (age <= staleMs) return false;
  const pid = ownerPidFromText(readFileSync(filePath, 'utf8'));
  if (pid !== null) return !pidAlive(pid);
  return age > Math.max(staleMs * 2, 60_000);
}
function publishLockFileSync(lockPath: string, ownerPayload: string): number | null {
  const initPath = `${lockPath}.init-${process.pid}-${randomUUID()}`;
  let fd: number | undefined;
  try {
    fd = openSync(initPath, 'wx');
    writeSync(fd, ownerPayload);
    const ino = fstatSync(fd).ino;
    closeSync(fd);
    fd = undefined;
    try {
      linkSync(initPath, lockPath);
      return ino;
    } catch (error) {
      if (code(error) === 'EEXIST') return null;
      throw error;
    }
  } finally {
    if (fd !== undefined) { try { closeSync(fd); } catch { /* ignore */ } }
    try { unlinkSync(initPath); } catch { /* ignore */ }
  }
}
function unlinkIfSameInode(filePath: string, expectedIno: number): void {
  try {
    if (statSync(filePath).ino === expectedIno) unlinkSync(filePath);
  } catch { /* already gone or replaced */ }
}
export function takeOverStaleFileLock(lockPath: string, staleMs = LEASE_STALE_MS): boolean {
  const reclaimPath = `${lockPath}.reclaim`;
  const reclaimStaleMs = Math.min(RECLAIM_LOCK_STALE_MS, Math.max(1, staleMs));
  const reclaimOwner = `${process.pid}-${randomUUID()}\n`;
  let reclaimIno: number | undefined;
  try {
    let acquired = publishLockFileSync(reclaimPath, reclaimOwner);
    if (acquired === null) {
      try {
        if (!fileIsStaleAndDead(reclaimPath, reclaimStaleMs)) return false;
        const staleReclaim = `${reclaimPath}.stale-${process.pid}-${randomUUID()}`;
        renameSync(reclaimPath, staleReclaim);
        try {
          if (!fileIsStaleAndDead(staleReclaim, reclaimStaleMs)) {
            try { linkSync(staleReclaim, reclaimPath); } catch { /* newer reclaim won */ }
            return false;
          }
        } finally {
          try { unlinkSync(staleReclaim); } catch { /* already gone */ }
        }
        acquired = publishLockFileSync(reclaimPath, reclaimOwner);
        if (acquired === null) return false;
      } catch { return false; }
    }
    reclaimIno = acquired;

    if (!fileIsStaleAndDead(lockPath, staleMs)) return false;
    const stalePath = `${lockPath}.stale-${process.pid}-${randomUUID()}`;
    try {
      renameSync(lockPath, stalePath);
    } catch { return false; }
    try {
      if (!fileIsStaleAndDead(stalePath, staleMs)) {
        try { linkSync(stalePath, lockPath); } catch { /* newer owner already acquired */ }
        return false;
      }
      return true;
    } finally {
      try { unlinkSync(stalePath); } catch { /* already gone */ }
    }
  } catch {
    return false;
  } finally {
    if (reclaimIno !== undefined) unlinkIfSameInode(reclaimPath, reclaimIno);
  }
}
const realSetTimeout = globalThis.setTimeout.bind(globalThis);
const realPerformanceNow = globalThis.performance.now.bind(globalThis.performance);
const monotonicNow = () => realPerformanceNow();
const sleep = (ms: number) => new Promise(resolve => realSetTimeout(resolve, ms));
const code = (error: unknown) => (error as NodeJS.ErrnoException).code;
const sleepSyncMs = (ms: number) => {
  Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);
};
export class LeaseTimeoutError extends Error {
  constructor(readonly lease: string, readonly holder: string, readonly waitedMs: number) {
    super(`lease ${lease} held by ${holder} after ${waitedMs}ms`);
    this.name = 'LeaseTimeoutError';
  }
}
function parseOwnerRecord(raw: string): { pid: number | null; token: string | null } | null {
  const trimmed = raw.trim();
  if (!trimmed) return null;
  if (trimmed.startsWith('{')) {
    try {
      const owner = JSON.parse(trimmed) as { pid?: number; token?: string };
      const pid = Number.isSafeInteger(owner.pid) && owner.pid! > 0 ? owner.pid! : null;
      const token = typeof owner.token === 'string' && owner.token.length > 0 ? owner.token : null;
      if (pid === null && token === null) return null;
      return { pid, token };
    } catch {
      return null;
    }
  }
  const match = /^(\d+):(.+)$/.exec(trimmed);
  if (match) {
    const pid = Number.parseInt(match[1], 10);
    return Number.isSafeInteger(pid) && pid > 0 ? { pid, token: trimmed } : null;
  }
  const barePid = ownerPidFromText(trimmed);
  return barePid !== null ? { pid: barePid, token: trimmed } : null;
}
function readOwnerFileCandidates(lease: string): string[] {
  return [path.join(lease, 'owner.json'), path.join(lease, 'owner')];
}
async function readLeaseOwnerRaw(lease: string): Promise<{ file: string; raw: string } | 'missing' | 'unparseable'> {
  for (const file of readOwnerFileCandidates(lease)) {
    try {
      return { file, raw: await readFile(file, 'utf8') };
    } catch (error) {
      if (code(error) === 'ENOENT') continue;
      return 'unparseable';
    }
  }
  return 'missing';
}
function readLeaseOwnerRawSync(lease: string): { file: string; raw: string } | 'missing' | 'unparseable' {
  for (const file of readOwnerFileCandidates(lease)) {
    try {
      return { file, raw: readFileSync(file, 'utf8') };
    } catch (error) {
      if (code(error) === 'ENOENT') continue;
      return 'unparseable';
    }
  }
  return 'missing';
}
export async function leaseHolderPid(lease: string): Promise<number | null> {
  const found = await readLeaseOwnerRaw(lease);
  if (found === 'missing' || found === 'unparseable') return null;
  return parseOwnerRecord(found.raw)?.pid ?? null;
}
function pidAlive(pid: number): boolean {
  try { process.kill(pid, 0); return true; } catch (error) { return code(error) === 'EPERM'; }
}
export async function leaseOwnerAlive(lease: string): Promise<boolean> {
  const pid = await leaseHolderPid(lease);
  return pid !== null && pidAlive(pid);
}
export async function leaseHolderLabel(lease: string): Promise<string> {
  const pid = await leaseHolderPid(lease);
  return pid === null ? 'unknown holder' : `pid ${pid}`;
}
function leaseHolderLabelSync(lease: string): string {
  const found = readLeaseOwnerRawSync(lease);
  if (found === 'missing' || found === 'unparseable') return 'unknown holder';
  const pid = parseOwnerRecord(found.raw)?.pid ?? null;
  return pid === null ? 'unknown holder' : `pid ${pid}`;
}
async function dirLeaseOwnerState(lease: string): Promise<'live' | 'dead' | 'missing' | 'unparseable'> {
  const found = await readLeaseOwnerRaw(lease);
  if (found === 'missing' || found === 'unparseable') return found;
  const parsed = parseOwnerRecord(found.raw);
  if (!parsed || parsed.pid === null) return 'unparseable';
  return pidAlive(parsed.pid) ? 'live' : 'dead';
}
function dirLeaseOwnerStateSync(lease: string): 'live' | 'dead' | 'missing' | 'unparseable' {
  const found = readLeaseOwnerRawSync(lease);
  if (found === 'missing' || found === 'unparseable') return found;
  const parsed = parseOwnerRecord(found.raw);
  if (!parsed || parsed.pid === null) return 'unparseable';
  return pidAlive(parsed.pid) ? 'live' : 'dead';
}
function defaultMissingGraceMs(staleMs: number): number {
  return Math.max(staleMs * 2, 90_000);
}
async function dirLeaseCanReclaim(
  lease: string,
  staleMs: number,
  deadStaleMs = staleMs,
  missingGraceMs = defaultMissingGraceMs(staleMs),
): Promise<boolean> {
  const age = Date.now() - (await stat(lease)).mtimeMs;
  const state = await dirLeaseOwnerState(lease);
  if (state === 'live') return false;
  if (state === 'dead') return age >= deadStaleMs;
  return age >= missingGraceMs;
}
function dirLeaseCanReclaimSync(
  lease: string,
  staleMs: number,
  deadStaleMs = staleMs,
  missingGraceMs = defaultMissingGraceMs(staleMs),
): boolean {
  const age = Date.now() - statSync(lease).mtimeMs;
  const state = dirLeaseOwnerStateSync(lease);
  if (state === 'live') return false;
  if (state === 'dead') return age >= deadStaleMs;
  return age >= missingGraceMs;
}
async function publishDirOwnerAsync(
  lease: string,
  createdDirIno: number,
  ownerFileName: string,
  payload: string,
  expectedToken: string,
): Promise<boolean> {
  const extInit = `${lease}.owner-init-${process.pid}-${randomUUID()}`;
  const target = path.join(lease, ownerFileName);
  let handle;
  try {
    handle = await open(extInit, 'wx');
    await handle.writeFile(payload, 'utf8');
    await handle.close();
    handle = undefined;
    const beforeStat = await stat(lease);
    if (beforeStat.ino !== createdDirIno) return false;
    try {
      await link(extInit, target);
    } catch (error) {
      if (code(error) === 'EEXIST' || code(error) === 'ENOENT') return false;
      throw error;
    }
    const afterStat = await stat(lease);
    if (afterStat.ino !== createdDirIno) return false;
    const raw = await readFile(target, 'utf8');
    const parsed = parseOwnerRecord(raw);
    return parsed?.token === expectedToken;
  } catch (error) {
    if (code(error) === 'ENOENT') return false;
    throw error;
  } finally {
    if (handle) await handle.close().catch(() => undefined);
    await unlink(extInit).catch(() => undefined);
  }
}
function publishDirOwnerSync(
  lease: string,
  createdDirIno: number,
  ownerFileName: string,
  payload: string,
  expectedToken: string,
): boolean {
  const extInit = `${lease}.owner-init-${process.pid}-${randomUUID()}`;
  const target = path.join(lease, ownerFileName);
  let fd: number | undefined;
  try {
    fd = openSync(extInit, 'wx');
    writeSync(fd, payload);
    closeSync(fd);
    fd = undefined;
    const beforeStat = statSync(lease);
    if (beforeStat.ino !== createdDirIno) return false;
    try {
      linkSync(extInit, target);
    } catch (error) {
      if (code(error) === 'EEXIST' || code(error) === 'ENOENT') return false;
      throw error;
    }
    const afterStat = statSync(lease);
    if (afterStat.ino !== createdDirIno) return false;
    const raw = readFileSync(target, 'utf8');
    const parsed = parseOwnerRecord(raw);
    return parsed?.token === expectedToken;
  } catch (error) {
    if (code(error) === 'ENOENT') return false;
    throw error;
  } finally {
    if (fd !== undefined) { try { closeSync(fd); } catch { /* ignore */ } }
    try { unlinkSync(extInit); } catch { /* ignore */ }
  }
}
async function cleanupFailedOwnedDir(lease: string, createdDirIno: number, token: string): Promise<void> {
  try {
    const info = await stat(lease);
    if (info.ino !== createdDirIno) return;
    const found = await readLeaseOwnerRaw(lease);
    if (found !== 'missing' && found !== 'unparseable') {
      if (parseOwnerRecord(found.raw)?.token !== token) return;
    }
    const retired = `${lease}.rel-${process.pid}-${randomUUID()}`;
    await rename(lease, retired);
    const movedOwner = await readLeaseOwnerRaw(retired);
    if (movedOwner !== 'missing' && movedOwner !== 'unparseable' && parseOwnerRecord(movedOwner.raw)?.token !== token) {
      const targetExists = await stat(lease).then(() => true, () => false);
      if (!targetExists) {
        await rename(retired, lease).catch(() => undefined);
      }
      return;
    }
    await rm(retired, { recursive: true, force: true });
  } catch { /* already gone or replaced */ }
}
function cleanupFailedOwnedDirSync(lease: string, createdDirIno: number, token: string): void {
  try {
    const info = statSync(lease);
    if (info.ino !== createdDirIno) return;
    const found = readLeaseOwnerRawSync(lease);
    if (found !== 'missing' && found !== 'unparseable') {
      if (parseOwnerRecord(found.raw)?.token !== token) return;
    }
    const retired = `${lease}.rel-${process.pid}-${randomUUID()}`;
    renameSync(lease, retired);
    const movedOwner = readLeaseOwnerRawSync(retired);
    if (movedOwner !== 'missing' && movedOwner !== 'unparseable' && parseOwnerRecord(movedOwner.raw)?.token !== token) {
      let targetExists = false;
      try { statSync(lease); targetExists = true; } catch { targetExists = false; }
      if (!targetExists) {
        try { renameSync(retired, lease); } catch { /* ignore */ }
      }
      return;
    }
    rmSync(retired, { recursive: true, force: true });
  } catch { /* already gone or replaced */ }
}
async function reclaimIfStale(
  lease: string,
  staleMs: number,
  deadStaleMs = staleMs,
  missingGraceMs = defaultMissingGraceMs(staleMs),
): Promise<boolean> {
  const mutex = `${lease}.reclaim`;
  const mutexToken = randomUUID();
  const mutexOwner = `${JSON.stringify({ token: mutexToken, pid: process.pid })}\n`;
  let mutexIno: number | undefined;
  try {
    await mkdir(mutex);
    mutexIno = (await stat(mutex)).ino;
    const published = await publishDirOwnerAsync(mutex, mutexIno, 'owner.json', mutexOwner, mutexToken);
    if (!published) {
      await cleanupFailedOwnedDir(mutex, mutexIno, mutexToken);
      return false;
    }
  } catch (error) {
    if (code(error) !== 'EEXIST') {
      if (mutexIno !== undefined) {
        await cleanupFailedOwnedDir(mutex, mutexIno, mutexToken);
      }
      throw error;
    }
    try {
      if (await dirLeaseCanReclaim(mutex, RECLAIM_LOCK_STALE_MS)) {
        const staleMutex = `${mutex}.stale-${process.pid}-${randomUUID()}`;
        await rename(mutex, staleMutex);
        try {
          if (await dirLeaseCanReclaim(staleMutex, RECLAIM_LOCK_STALE_MS)) {
            await rm(staleMutex, { recursive: true, force: true });
          } else {
            const targetExists = await stat(mutex).then(() => true, () => false);
            if (!targetExists) {
              await rename(staleMutex, mutex).catch(() => undefined);
            }
          }
        } catch {
          await rm(staleMutex, { recursive: true, force: true });
        }
      }
    } catch (inner) { if (code(inner) !== 'ENOENT') throw inner; }
    return false;
  }
  try {
    if (!(await dirLeaseCanReclaim(lease, staleMs, deadStaleMs, missingGraceMs))) return false;
    const moved = `${lease}.stale-${process.pid}-${randomUUID()}`;
    await rename(lease, moved);
    try {
      if (!(await dirLeaseCanReclaim(moved, staleMs, deadStaleMs, missingGraceMs))) {
        const targetExists = await stat(lease).then(() => true, () => false);
        if (!targetExists) {
          try { await rename(moved, lease); } catch { /* newer lease already occupies path */ }
        }
        return false;
      }
    } finally {
      await rm(moved, { recursive: true, force: true });
    }
    return true;
  } catch (error) {
    if (code(error) !== 'ENOENT') throw error;
    return true;
  } finally {
    if (mutexIno !== undefined) {
      await releaseDirLease(mutex, mutexToken, undefined, mutexIno).catch(() => undefined);
    }
  }
}
function reclaimIfStaleSync(
  lease: string,
  staleMs: number,
  deadStaleMs = staleMs,
  missingGraceMs = defaultMissingGraceMs(staleMs),
): boolean {
  const mutex = `${lease}.reclaim`;
  const mutexToken = randomUUID();
  const mutexOwner = `${JSON.stringify({ token: mutexToken, pid: process.pid })}\n`;
  let mutexIno: number | undefined;
  try {
    mkdirSync(mutex);
    mutexIno = statSync(mutex).ino;
    const published = publishDirOwnerSync(mutex, mutexIno, 'owner.json', mutexOwner, mutexToken);
    if (!published) {
      cleanupFailedOwnedDirSync(mutex, mutexIno, mutexToken);
      return false;
    }
  } catch (error) {
    if (code(error) !== 'EEXIST') {
      if (mutexIno !== undefined) {
        cleanupFailedOwnedDirSync(mutex, mutexIno, mutexToken);
      }
      throw error;
    }
    try {
      if (dirLeaseCanReclaimSync(mutex, RECLAIM_LOCK_STALE_MS)) {
        const staleMutex = `${mutex}.stale-${process.pid}-${randomUUID()}`;
        renameSync(mutex, staleMutex);
        try {
          if (dirLeaseCanReclaimSync(staleMutex, RECLAIM_LOCK_STALE_MS)) {
            rmSync(staleMutex, { recursive: true, force: true });
          } else {
            let targetExists = false;
            try { statSync(mutex); targetExists = true; } catch { targetExists = false; }
            if (!targetExists) {
              try { renameSync(staleMutex, mutex); } catch { /* ignore */ }
            }
          }
        } catch {
          rmSync(staleMutex, { recursive: true, force: true });
        }
      }
    } catch (inner) { if (code(inner) !== 'ENOENT') throw inner; }
    return false;
  }
  try {
    if (!dirLeaseCanReclaimSync(lease, staleMs, deadStaleMs, missingGraceMs)) return false;
    const moved = `${lease}.stale-${process.pid}-${randomUUID()}`;
    renameSync(lease, moved);
    try {
      if (!dirLeaseCanReclaimSync(moved, staleMs, deadStaleMs, missingGraceMs)) {
        let targetExists = false;
        try { statSync(lease); targetExists = true; } catch { targetExists = false; }
        if (!targetExists) {
          try { renameSync(moved, lease); } catch { /* newer lease already occupies path */ }
        }
        return false;
      }
    } finally {
      rmSync(moved, { recursive: true, force: true });
    }
    return true;
  } catch (error) {
    if (code(error) !== 'ENOENT') throw error;
    return true;
  } finally {
    if (mutexIno !== undefined) {
      try { releaseDirLeaseSync(mutex, mutexToken, undefined, mutexIno); } catch { /* ignore */ }
    }
  }
}
export interface AcquireOptions {
  lease: string;
  token: string;
  pid?: number;
  timeoutMs: number;
  maxWaitMs?: number;
  staleMs?: number;
  deadStaleMs?: number;
  missingGraceMs?: number;
  pollMs?: number;
  ownerFileName?: string;
  ownerFormat?: 'json' | 'raw';
  onWait?: (holder: string) => void;
}
function formatOwnerPayload(token: string, pid: number, format: 'json' | 'raw'): string {
  return format === 'raw' ? `${token}` : `${JSON.stringify({ token, pid })}\n`;
}
export async function acquireDirLease(options: AcquireOptions): Promise<number> {
  const { token, timeoutMs, onWait } = options;
  const lease = canonicalLockPath(options.lease);
  const staleMs = options.staleMs ?? LEASE_STALE_MS;
  const deadStaleMs = options.deadStaleMs ?? staleMs;
  const missingGraceMs = options.missingGraceMs ?? defaultMissingGraceMs(staleMs);
  const maxWaitMs = Math.max(options.maxWaitMs ?? timeoutMs, timeoutMs);
  const poll = options.pollMs ?? 25;
  const ownerFileName = options.ownerFileName ?? 'owner.json';
  const ownerFormat = options.ownerFormat ?? 'json';
  const start = monotonicNow();
  let announced = false;
  for (;;) {
    try {
      await mkdir(lease);
      let createdDirIno: number | undefined;
      try {
        createdDirIno = (await stat(lease)).ino;
        const payload = formatOwnerPayload(token, options.pid ?? process.pid, ownerFormat);
        const published = await publishDirOwnerAsync(lease, createdDirIno, ownerFileName, payload, token);
        if (!published) {
          await cleanupFailedOwnedDir(lease, createdDirIno, token);
          continue;
        }
        return createdDirIno;
      } catch (error) {
        if (createdDirIno !== undefined) {
          await cleanupFailedOwnedDir(lease, createdDirIno, token);
        }
        if (code(error) === 'ENOENT') continue;
        throw error;
      }
    } catch (error) {
      if (code(error) !== 'EEXIST') throw error;
    }
    let healthy = false;
    try {
      const age = Date.now() - (await stat(lease)).mtimeMs;
      const state = await dirLeaseOwnerState(lease);
      if (
        state !== 'live'
        && await dirLeaseCanReclaim(lease, staleMs, deadStaleMs, missingGraceMs)
        && await reclaimIfStale(lease, staleMs, deadStaleMs, missingGraceMs)
      ) {
        continue;
      }
      healthy = age <= staleMs || state === 'live';
    } catch (error) {
      if (code(error) !== 'ENOENT') throw error;
      continue;
    }
    const waited = monotonicNow() - start;
    const budget = healthy ? maxWaitMs : timeoutMs;
    if (waited >= budget) { throw new LeaseTimeoutError(lease, await leaseHolderLabel(lease), budget); }
    if (!announced) { announced = true; onWait?.(await leaseHolderLabel(lease)); }
    await sleep(poll);
  }
}
export function acquireDirLeaseSync(options: AcquireOptions): number {
  const { token, timeoutMs, onWait } = options;
  const lease = canonicalLockPath(options.lease);
  const staleMs = options.staleMs ?? LEASE_STALE_MS;
  const deadStaleMs = options.deadStaleMs ?? staleMs;
  const missingGraceMs = options.missingGraceMs ?? defaultMissingGraceMs(staleMs);
  const maxWaitMs = Math.max(options.maxWaitMs ?? timeoutMs, timeoutMs);
  const poll = options.pollMs ?? 25;
  const ownerFileName = options.ownerFileName ?? 'owner.json';
  const ownerFormat = options.ownerFormat ?? 'json';
  const start = Date.now();
  let announced = false;
  for (;;) {
    try {
      mkdirSync(lease);
      let createdDirIno: number | undefined;
      try {
        createdDirIno = statSync(lease).ino;
        const payload = formatOwnerPayload(token, options.pid ?? process.pid, ownerFormat);
        const published = publishDirOwnerSync(lease, createdDirIno, ownerFileName, payload, token);
        if (!published) {
          cleanupFailedOwnedDirSync(lease, createdDirIno, token);
          continue;
        }
        return createdDirIno;
      } catch (error) {
        if (createdDirIno !== undefined) {
          cleanupFailedOwnedDirSync(lease, createdDirIno, token);
        }
        if (code(error) === 'ENOENT') continue;
        throw error;
      }
    } catch (error) {
      if (code(error) !== 'EEXIST') throw error;
    }
    let healthy = false;
    try {
      const age = Date.now() - statSync(lease).mtimeMs;
      const state = dirLeaseOwnerStateSync(lease);
      if (
        state !== 'live'
        && dirLeaseCanReclaimSync(lease, staleMs, deadStaleMs, missingGraceMs)
        && reclaimIfStaleSync(lease, staleMs, deadStaleMs, missingGraceMs)
      ) {
        continue;
      }
      healthy = age <= staleMs || state === 'live';
    } catch (error) {
      if (code(error) !== 'ENOENT') throw error;
      continue;
    }
    const waited = Date.now() - start;
    const budget = healthy ? maxWaitMs : timeoutMs;
    if (waited >= budget) { throw new LeaseTimeoutError(lease, leaseHolderLabelSync(lease), budget); }
    if (!announced) { announced = true; onWait?.(leaseHolderLabelSync(lease)); }
    sleepSyncMs(poll);
  }
}
export async function releaseDirLease(
  rawLease: string, token: string, onMismatch?: () => Error, acquiredIno?: number,
): Promise<void> {
  const lease = canonicalLockPath(rawLease);
  let missingOrReplaced = false;
  try {
    if (acquiredIno !== undefined) {
      const currentStat = await stat(lease);
      if (currentStat.ino !== acquiredIno) {
        missingOrReplaced = true;
      }
    }
    if (!missingOrReplaced) {
      const found = await readLeaseOwnerRaw(lease);
      if (found === 'missing' || found === 'unparseable') {
        missingOrReplaced = true;
      } else {
        const parsed = parseOwnerRecord(found.raw);
        if (!parsed || parsed.token !== token) {
          missingOrReplaced = true;
        } else {
          const retired = `${lease}.rel-${process.pid}-${randomUUID()}`;
          await rename(lease, retired);
          const moved = await readLeaseOwnerRaw(retired);
          const movedParsed = moved === 'missing' || moved === 'unparseable' ? null : parseOwnerRecord(moved.raw);
          if (moved === 'missing' || moved === 'unparseable' || !movedParsed || movedParsed.token !== token) {
            const targetExists = await stat(lease).then(() => true, () => false);
            if (!targetExists) {
              await rename(retired, lease).catch(() => undefined);
            }
            missingOrReplaced = true;
          } else {
            try {
              await unlink(moved.file);
              await rmdir(retired);
            } catch (inner) {
              if (code(inner) !== 'ENOENT') await rm(retired, { recursive: true, force: true });
            }
          }
        }
      }
    }
  } catch (error) {
    if (code(error) !== 'ENOENT') throw error;
    missingOrReplaced = true;
  }
  if (missingOrReplaced && onMismatch) throw onMismatch();
}
export function releaseDirLeaseSync(
  rawLease: string, token: string, onMismatch?: () => Error, acquiredIno?: number,
): void {
  const lease = canonicalLockPath(rawLease);
  let missingOrReplaced = false;
  try {
    if (acquiredIno !== undefined) {
      const currentStat = statSync(lease);
      if (currentStat.ino !== acquiredIno) {
        missingOrReplaced = true;
      }
    }
    if (!missingOrReplaced) {
      const found = readLeaseOwnerRawSync(lease);
      if (found === 'missing' || found === 'unparseable') {
        missingOrReplaced = true;
      } else {
        const parsed = parseOwnerRecord(found.raw);
        if (!parsed || parsed.token !== token) {
          missingOrReplaced = true;
        } else {
          const retired = `${lease}.rel-${process.pid}-${randomUUID()}`;
          renameSync(lease, retired);
          const moved = readLeaseOwnerRawSync(retired);
          const movedParsed = moved === 'missing' || moved === 'unparseable' ? null : parseOwnerRecord(moved.raw);
          if (moved === 'missing' || moved === 'unparseable' || !movedParsed || movedParsed.token !== token) {
            let targetExists = false;
            try { statSync(lease); targetExists = true; } catch { targetExists = false; }
            if (!targetExists) {
              try { renameSync(retired, lease); } catch { /* ignore */ }
            }
            missingOrReplaced = true;
          } else {
            try {
              unlinkSync(moved.file);
              rmdirSync(retired);
            } catch (inner) {
              if (code(inner) !== 'ENOENT') rmSync(retired, { recursive: true, force: true });
            }
          }
        }
      }
    }
  } catch (error) {
    if (code(error) !== 'ENOENT') throw error;
    missingOrReplaced = true;
  }
  if (missingOrReplaced && onMismatch) throw onMismatch();
}
export interface WithDirLeaseOptions extends Omit<AcquireOptions, 'lease' | 'token'> {
  heartbeatMs?: number;
  token?: string;
}
export async function withDirLease<T>(
  rawLease: string,
  fn: () => Promise<T>,
  options: WithDirLeaseOptions = { timeoutMs: 30_000 },
): Promise<T> {
  const lease = canonicalLockPath(rawLease);
  const token = options.token ?? randomUUID();
  const acquiredIno = await acquireDirLease({ ...options, lease, token });
  const ownerFileName = options.ownerFileName ?? 'owner.json';
  const ownerFormat = options.ownerFormat ?? 'json';
  const heartbeat = options.heartbeatMs && options.heartbeatMs > 0
    ? setInterval(() => {
      void (async () => {
        try {
          if ((await stat(lease)).ino !== acquiredIno) return;
          const rawOwner = await readFile(path.join(lease, ownerFileName), 'utf8');
          const matchesToken = ownerFormat === 'raw'
            ? rawOwner.trim() === token
            : (JSON.parse(rawOwner) as { token?: string }).token === token;
          if (!matchesToken) return;
          const now = new Date();
          await utimes(lease, now, now);
        } catch { /* lease gone or replaced */ }
      })();
    }, options.heartbeatMs)
    : undefined;
  heartbeat?.unref?.();
  try {
    return await fn();
  } finally {
    if (heartbeat) clearInterval(heartbeat);
    await releaseDirLease(lease, token, undefined, acquiredIno).catch(() => undefined);
  }
}
export function withDirLeaseSync<T>(
  rawLease: string,
  fn: () => T,
  options: Omit<WithDirLeaseOptions, 'heartbeatMs'> = { timeoutMs: 30_000 },
): T {
  const lease = canonicalLockPath(rawLease);
  const token = options.token ?? randomUUID();
  const acquiredIno = acquireDirLeaseSync({ ...options, lease, token });
  try {
    return fn();
  } finally {
    try { releaseDirLeaseSync(lease, token, undefined, acquiredIno); } catch { /* ignore */ }
  }
}
