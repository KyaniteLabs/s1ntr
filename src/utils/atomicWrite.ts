import fsp from 'node:fs/promises';
import * as nodeFs from 'node:fs';
import { dirname, resolve } from 'node:path';
import { randomUUID } from 'node:crypto';
import { Logger } from './Logger.js';
import { isEnoent } from './errors.js';
import { canonicalStorePath } from './fileLock.js';
function tempPath(targetPath: string): string {
  return `${targetPath}.tmp-${process.pid}-${randomUUID()}`;
}
function resolveAtomicTarget(filePath: string): { targetPath: string; ensureTargetParent: boolean } {
  try {
    const lstatFn = nodeFs.lstatSync;
    if (typeof lstatFn === 'function') {
      const st = lstatFn(filePath);
      if (st.isSymbolicLink()) {
        const targetPath = canonicalStorePath(filePath);
        try {
          const targetStat = lstatFn(targetPath);
          if (targetStat.isSymbolicLink()) {
            throw Object.assign(new Error(`ELOOP: too many symbolic links encountered, open '${filePath}'`), { code: 'ELOOP' });
          }
        } catch (targetErr) {
          if ((targetErr as NodeJS.ErrnoException)?.code === 'ELOOP') throw targetErr;
          if ((targetErr as NodeJS.ErrnoException)?.code !== 'ENOENT') throw targetErr;
        }
        const callerParent = dirname(resolve(filePath));
        let ensureTargetParent = false;
        try {
          const existsFn = nodeFs.existsSync;
          ensureTargetParent = typeof existsFn === 'function' && existsFn(callerParent) && !existsFn(dirname(targetPath));
        } catch {
          ensureTargetParent = false;
        }
        return { targetPath, ensureTargetParent };
      }
    }
  } catch (err) {
    if ((err as NodeJS.ErrnoException)?.code === 'ELOOP') throw err;
    // Missing, inaccessible, or partially mocked fs; preserve caller's original path.
  }
  return { targetPath: filePath, ensureTargetParent: false };
}
export interface AtomicWriteOptions { mode?: number; }
export async function writeFileAtomic(
  path: string, data: string | Uint8Array, opts: AtomicWriteOptions = {},
): Promise<void> {
  const { targetPath, ensureTargetParent } = resolveAtomicTarget(path);
  if (ensureTargetParent) {
    await fsp.mkdir(dirname(targetPath), { recursive: true });
  }
  const tmp = tempPath(targetPath);
  try {
    await fsp.writeFile(tmp, data, typeof data === 'string' ? { encoding: 'utf-8', mode: opts.mode } : { mode: opts.mode });
    await fsp.rename(tmp, targetPath);
  } catch (err) {
    await fsp.rm(tmp, { force: true }).catch(() => {});
    throw err;
  }
}
export function writeFileAtomicSync(
  path: string, data: string | Uint8Array, opts: AtomicWriteOptions = {},
): void {
  const { targetPath, ensureTargetParent } = resolveAtomicTarget(path);
  if (ensureTargetParent) {
    nodeFs.mkdirSync(dirname(targetPath), { recursive: true });
  }
  const tmp = tempPath(targetPath);
  try {
    nodeFs.writeFileSync(tmp, data, typeof data === 'string' ? { encoding: 'utf-8', mode: opts.mode } : { mode: opts.mode });
    nodeFs.renameSync(tmp, targetPath);
  } catch (err) {
    try {
      nodeFs.unlinkSync(tmp);
    } catch (cleanupErr) {
      if (!isEnoent(cleanupErr)) Logger.warn('atomicWrite', `could not remove temp file ${tmp}:`, cleanupErr);
    }
    throw err;
  }
}
