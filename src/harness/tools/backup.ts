import { randomInt } from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import { Logger } from '../../utils/Logger.js';
import { formatErrorWithFallback } from '../../utils/errors.js';
import { writeFileAtomic } from '../../utils/atomicWrite.js';
import { canonicalStorePath } from '../../utils/fileLock.js';
const BACKUP_DIR = path.join(os.tmpdir(), 'sinter-harness-backups');
export function isBackupInsideDir(backupPath: string): boolean {
  const resolvedBackupDir = path.resolve(BACKUP_DIR) + path.sep;
  const resolvedBackupPath = path.resolve(backupPath);
  return resolvedBackupPath.startsWith(resolvedBackupDir);
}
export async function readBackupOriginalPath(backupPath: string): Promise<string | undefined> {
  try {
    const raw = await fs.readFile(`${backupPath}.meta.json`, 'utf-8');
    const parsed = JSON.parse(raw) as { originalPath?: unknown };
    return typeof parsed.originalPath === 'string' && parsed.originalPath.trim() ? parsed.originalPath : undefined;
  } catch (error) {
    if (isEnoent(error)) return undefined;
    Logger.warn('Backup', `Could not read backup metadata for ${backupPath}: ${formatErrorWithFallback('meta read', error)}`);
    return undefined;
  }
}
export interface BackupResult { success: boolean; backupPath?: string; originalPath?: string; error?: string; }
export async function createBackup(filePath: string): Promise<BackupResult> {
  try {
    await fs.mkdir(BACKUP_DIR, { recursive: true });
    const timestamp = Date.now();
    const nonce = randomInt(100000, 999999);
    const basename = path.basename(filePath);
    const backupPath = path.join(BACKUP_DIR, `${basename}.${timestamp}${nonce}.backup`);
    const resolvedOriginal = path.resolve(filePath);
    await fs.copyFile(filePath, backupPath);
    await writeFileAtomic(`${backupPath}.meta.json`, JSON.stringify({ originalPath: resolvedOriginal }));
    return { success: true, backupPath, originalPath: filePath, };
  } catch (error) { return { success: false, error: formatErrorWithFallback('createBackup', error), }; }
}
export async function restoreBackup(backupPath: string, originalPath?: string): Promise<BackupResult> {
  try {
    if (!isBackupInsideDir(backupPath)) {
      throw new Error(`Backup '${backupPath}' is outside backup directory`);
    }
    let stats;
    try {
      stats = await fs.stat(backupPath);
    } catch (statError) {
      if (isEnoent(statError)) {
        throw new Error(`Backup '${backupPath}' does not exist`);
      }
      throw statError;
    }
    if (!stats || !stats.isFile()) {
      throw new Error(`Backup '${backupPath}' does not exist`);
    }
    if (typeof fs.realpath === 'function') {
      const realDir = await fs.realpath(BACKUP_DIR).catch(() => path.resolve(BACKUP_DIR));
      const realBackup = await fs.realpath(backupPath).catch(() => path.resolve(backupPath));
      if (!realBackup.startsWith(realDir + path.sep)) {
        throw new Error(`Backup '${backupPath}' escapes backup directory via symlink`);
      }
    }
    const targetPath = originalPath || await readBackupOriginalPath(backupPath);
    if (!targetPath) {
      throw new Error(`Backup '${backupPath}' has no recorded originalPath metadata; pass originalPath explicitly`);
    }
    let resolvedTarget = targetPath;
    if (typeof fs.lstat === 'function') {
      try {
        const targetStat = await fs.lstat(targetPath);
        if (targetStat && targetStat.isSymbolicLink()) {
          resolvedTarget = canonicalStorePath(targetPath);
        }
      } catch (targetErr) {
        if (!isEnoent(targetErr)) throw targetErr;
      }
    }
    await fs.mkdir(path.dirname(resolvedTarget), { recursive: true });
    const tmpTarget = `${resolvedTarget}.tmp-${process.pid}-${randomInt(100000, 999999)}`;
    try {
      await fs.copyFile(backupPath, tmpTarget);
      await fs.rename(tmpTarget, resolvedTarget);
    } catch (writeError) {
      await fs.unlink(tmpTarget).catch(() => {});
      throw writeError;
    }
    return { success: true, backupPath, originalPath: targetPath, };
  } catch (error) {
    Logger.error('Backup', `Restore failed: ${error}`);
    throw new Error(formatErrorWithFallback('Backup restore failed', error));
  }
}
export async function cleanupOldBackups(maxAgeHours: number = 24): Promise<void> {
  let files: string[];
  try {
    files = await fs.readdir(BACKUP_DIR);
  } catch (error) {
    if (!isEnoent(error)) Logger.warn('Backup', `Cleanup could not read backup dir: ${error}`);
    return;
  }
  const now = Date.now();
  const maxAgeMs = maxAgeHours * 60 * 60 * 1000;
  for (const file of files) {
    const filePath = path.join(BACKUP_DIR, file);
    try {
      const stats = await fs.stat(filePath);
      if (now - stats.mtime.getTime() > maxAgeMs) { await fs.unlink(filePath); }
    } catch (error) {
      if (isEnoent(error)) continue;
      Logger.warn('Backup', `Failed to delete old backup ${filePath}: ${formatErrorWithFallback('cleanup failed', error)}`);
    }
  }
}
function isEnoent(error: unknown): boolean { return (error as NodeJS.ErrnoException | null)?.code === 'ENOENT'; }
export async function listBackups(filePath?: string): Promise<string[]> {
  try {
    const files = await fs.readdir(BACKUP_DIR);
    if (filePath) {
      const basename = path.basename(filePath);
      return files.filter(f => f.startsWith(basename));
    }
    return files;
  } catch (err) {
    Logger.debug('Backup', 'Failed to list backups:', err);
    return [];
  }
}
