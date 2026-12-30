import { existsSync, lstatSync, realpathSync } from 'fs';
import path from 'path';
import { logPathTraversalAttempt } from './SecurityLogger.js';
export class PathSanitizationError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'PathSanitizationError';
  }
}
const DANGEROUS_CHARS = /[;|&$`\\<>{}[\]]/;
// Security: These characters can be used for injection attacks and must be filtered
// eslint-disable-next-line no-control-regex
const CONTROL_CHARS = /[\x00-\x1f\x7f-\x9f]/
export function sanitizeFilename(filename: string): string {
  if (DANGEROUS_CHARS.test(filename)) {
    logPathTraversalAttempt(filename, { details: { reason: 'dangerous_chars' } });
    throw new PathSanitizationError(
      `Filename contains dangerous characters: ${filename}`
    );
  }
  if (CONTROL_CHARS.test(filename)) {
    logPathTraversalAttempt(filename, { details: { reason: 'control_chars' } });
    throw new PathSanitizationError(
      `Filename contains control characters: ${filename}`
    );
  }
  const normalized = path.normalize(filename);
  if (
    normalized === '..' || normalized.startsWith('..' + path.sep) || normalized.startsWith('../') || path.isAbsolute(normalized)
  ) {
    logPathTraversalAttempt(filename, { details: { reason: 'path_traversal' } });
    throw new PathSanitizationError(
      `Filename must be a relative path without traversal: ${filename}`
    );
  }
  return normalized;
}
function resolveCanonicalPath(targetPath: string): string {
  const missing: string[] = [];
  let cursor = path.resolve(targetPath);
  while (!existsSync(cursor)) {
    try {
      if (lstatSync(cursor).isSymbolicLink()) {
        throw new PathSanitizationError(`Refusing dangling symlink path: ${targetPath}`);
      }
    } catch (err) {
      if (err instanceof PathSanitizationError) throw err;
    }
    const parent = path.dirname(cursor);
    if (parent === cursor) break;
    missing.unshift(path.basename(cursor));
    cursor = parent;
  }
  const canonicalBase = existsSync(cursor) ? realpathSync(cursor) : cursor;
  return missing.length > 0 ? path.join(canonicalBase, ...missing) : canonicalBase;
}
export function validateFilePath(
  filepath: string, allowedBaseDir: string
): string {
  const resolved = resolveCanonicalPath(filepath);
  const baseResolved = resolveCanonicalPath(allowedBaseDir);
  const relative = path.relative(baseResolved, resolved);
  if (
    relative === '..' || relative.startsWith('..' + path.sep) || path.isAbsolute(relative)
  ) {
    logPathTraversalAttempt(filepath, { details: { reason: 'escapes_allowed_directory', baseDir: allowedBaseDir } });
    throw new PathSanitizationError(
      `Path escapes allowed directory: ${filepath}`
    );
  }
  const segments = relative ? relative.split(path.sep).filter(Boolean) : [path.basename(filepath)];
  for (const segment of segments) { sanitizeFilename(segment); }
  return path.resolve(filepath);
}
export function sanitizeFFmpegArg(arg: string): string {
  if (DANGEROUS_CHARS.test(arg) || CONTROL_CHARS.test(arg)) {
    logPathTraversalAttempt(arg, { details: { reason: 'dangerous_chars_in_ffmpeg_arg' } });
    throw new PathSanitizationError(
      `FFmpeg argument contains dangerous characters: ${arg}`
    );
  }
  return arg;
}
