import { stat } from 'node:fs/promises';
export class OperatorStateFileCorruptError extends Error {
  readonly code = 'OPERATOR_STATE_FILE_CORRUPT';
  constructor(readonly file: string, cause: unknown) {
    super(`OPERATOR_STATE_FILE_CORRUPT: ${file} is not valid JSON. Restore it from a backup before retrying.`, { cause });
    this.name = 'OperatorStateFileCorruptError';
  }
}
export function parseOperatorStateFile<T = unknown>(file: string, text: string): T {
  try {
    return JSON.parse(text) as T;
  } catch (error) { throw new OperatorStateFileCorruptError(file, error); }
}
export interface OperatorStateFileStamp { readonly ino: number; readonly size: number; readonly mtimeMs: number; }
export async function operatorStateFileStamp(file: string): Promise<OperatorStateFileStamp | null> {
  try {
    const stats = await stat(file);
    return { ino: stats.ino, size: stats.size, mtimeMs: stats.mtimeMs };
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return null;
    throw error;
  }
}
export function sameOperatorStateFileStamp(a: OperatorStateFileStamp | null, b: OperatorStateFileStamp | null): boolean { return a === b || (a !== null && b !== null && a.ino === b.ino && a.size === b.size && a.mtimeMs === b.mtimeMs); }
