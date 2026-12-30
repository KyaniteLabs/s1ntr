import * as fs from 'fs';
import * as path from 'path';
function formatFsError(context: string, error: unknown): string {
  const message = error instanceof Error ? error.message : 'Unknown error';
  return `${context}: ${message}`;
}
export function ensureDir(dir: string): void {
  try {
    fs.mkdirSync(dir, { recursive: true });
  } catch (error) { throw new Error(formatFsError('Failed to create directory', error), { cause: error }); }
}
export async function ensureDirAsync(dir: string): Promise<void> {
  try {
    await fs.promises.mkdir(dir, { recursive: true });
  } catch (error) { throw new Error(formatFsError('Failed to create directory', error), { cause: error }); }
}
export function writeFileEnsuringDir(filePath: string, content: string): void {
  try {
    ensureDir(path.dirname(filePath));
    fs.writeFileSync(filePath, content, 'utf-8');
  } catch (error) { throw new Error(formatFsError('Failed to write file', error), { cause: error }); }
}
export async function writeFileEnsuringDirAsync(filePath: string, content: string): Promise<void> {
  try {
    await ensureDirAsync(path.dirname(filePath));
    await fs.promises.writeFile(filePath, content, 'utf-8');
  } catch (error) { throw new Error(formatFsError('Failed to write file', error), { cause: error }); }
}
