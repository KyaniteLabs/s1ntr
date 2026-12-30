import path from 'path';
import fs from 'fs';
import os from 'os';
const MAX_SYMLINK_HOPS = 40;
function isWithin(base: string, candidate: string): boolean {
  const rel = path.relative(base, candidate);
  return rel === '' || (!rel.startsWith('..') && !path.isAbsolute(rel));
}
function realpathWithExistingAncestor(target: string, remainingHops = MAX_SYMLINK_HOPS): string {
  if (remainingHops < 0) { throw new Error('Path traversal or escape not allowed'); }
  const missingSegments: string[] = [];
  let cursor = path.resolve(target);
  while (cursor.length > 0) {
    try {
      const resolved = fs.realpathSync(cursor);
      return missingSegments.length > 0 ? path.join(resolved, ...missingSegments.reverse()) : resolved;
    } catch {
      try {
        if (fs.lstatSync(cursor).isSymbolicLink()) {
          const linkTarget = fs.readlinkSync(cursor);
          const resolvedLink = path.resolve(path.dirname(cursor), linkTarget);
          const nextTarget = missingSegments.length > 0 ? path.join(resolvedLink, ...missingSegments.reverse()) : resolvedLink;
          return realpathWithExistingAncestor(nextTarget, remainingHops - 1);
        }
      } catch {
        // cursor genuinely does not exist; walk up to its parent directory.
      }
      const parent = path.dirname(cursor);
      if (parent === cursor) return path.resolve(target);
      missingSegments.push(path.basename(cursor));
      cursor = parent;
    }
  }
  return path.resolve(target);
}
export function normalizePath(baseDir: string, subPath: string): string {
  if (baseDir.includes('\0') || subPath.includes('\0')) { throw new Error('Path traversal or escape not allowed'); }
  const baseAbs = path.resolve(baseDir);
  const baseReal = realpathWithExistingAncestor(baseAbs);
  let full: string;
  if (path.isAbsolute(subPath)) {
    const subAbs = path.resolve(subPath);
    if (isWithin(baseAbs, subAbs)) { full = path.resolve(baseReal, path.relative(baseAbs, subAbs)); } else { full = subAbs; }
  } else { full = path.resolve(baseReal, subPath); }
  if (!isWithin(baseReal, full)) { throw new Error('Path traversal or escape not allowed'); }
  const fullReal = realpathWithExistingAncestor(full);
  if (!isWithin(baseReal, fullReal)) { throw new Error('Path traversal or escape not allowed'); }
  return full;
}
export function resolveOutputPath(baseDir: string, userPath: string): string {
  if (userPath.includes('\0')) { throw new Error('Path traversal or escape not allowed'); }
  if (!path.isAbsolute(userPath)) { return normalizePath(baseDir, userPath); }
  const target = path.resolve(userPath);
  const targetReal = realpathWithExistingAncestor(target);
  const allowedBases = [path.resolve(baseDir), path.join(os.homedir(), '.sinter')];
  for (const base of allowedBases) {
    const baseReal = realpathWithExistingAncestor(base);
    if (
      (isWithin(base, target) || isWithin(baseReal, target)) && isWithin(baseReal, targetReal)
    ) { return target; }
  }
  throw new Error(`Output path must be inside the project directory or ~/.sinter (got: ${target})`);
}
export function assertSafeSegment(name: string, kind: string = 'name'): void {
  if (name.includes('..')) {
    throw new Error(`${kind} must not contain ".."`);
  }
  if (name.includes(path.sep) || (path.sep !== '/' && name.includes('/'))) {
    throw new Error(`${kind} must not contain path separators`);
  }
}
