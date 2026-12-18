/**
 * Backup Utilities for Meta-Harness Tools
 */

import fs from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import { randomUUID } from 'node:crypto';
import { Logger } from '../../utils/Logger.js';
import { formatErrorWithFallback } from '../../utils/errors.js';

// Legacy snapshots used only the timestamp.
const BACKUP_SUFFIX = /\.\d+(?:\.[a-f0-9-]{36})?\.backup$/;
const BACKUP_DIR = path.join(os.tmpdir(), 'sinter-harness-backups');

export interface BackupResult {
  success: boolean;
  backupPath?: string;
  originalPath?: string;
  error?: string;
}

/**
 * Create a backup of a file
 */
export async function createBackup(filePath: string): Promise<BackupResult> {
  try {
    // Ensure backup directory exists
    await fs.mkdir(BACKUP_DIR, { recursive: true });
    
    // Generate backup filename
    const timestamp = Date.now();
    const basename = path.basename(filePath);
    const backupPath = path.join(BACKUP_DIR, `${basename}.${timestamp}.${randomUUID()}.backup`);
    
    // Copy file to backup location
    await fs.copyFile(filePath, backupPath);
    
    return {
      success: true,
      backupPath,
      originalPath: filePath,
    };
  } catch (error) {
    return {
      success: false,
      error: formatErrorWithFallback('createBackup', error),
    };
  }
}

/**
 * Restore a file from backup
 */
export async function restoreBackup(backupPath: string, originalPath?: string): Promise<BackupResult> {
  try {
    // Validate backup exists
    const stats = await fs.stat(backupPath).catch((error: NodeJS.ErrnoException) => {
      if (error.code === 'ENOENT') throw new Error(`Backup '${backupPath}' does not exist`, { cause: error });
      throw error;
    });
    if (!stats.isFile()) throw new Error(`Backup '${backupPath}' is not a file`);
    
    // If original path not provided, derive from backup name
    let targetPath = originalPath;
    if (!targetPath) {
      const basename = path.basename(backupPath);
      targetPath = basename.replace(BACKUP_SUFFIX, '');
    }
    
    // Restore file
    await fs.copyFile(backupPath, targetPath);
    
    return {
      success: true,
      backupPath,
    };
  } catch (error) {
    Logger.error('Backup', `Restore failed: ${error}`);
    throw new Error(formatErrorWithFallback('Backup restore failed', error));
  }
}

/**
 * Clean up old backups (older than 24 hours)
 */
export async function cleanupOldBackups(maxAgeHours: number = 24): Promise<void> {
  let files: string[];
  try {
    files = await fs.readdir(BACKUP_DIR);
  } catch (error) {
    // No backup dir yet means nothing to clean; anything else is worth knowing.
    if (!isEnoent(error)) Logger.warn('Backup', `Cleanup could not read backup dir: ${error}`);
    return;
  }
  const now = Date.now();
  const maxAgeMs = maxAgeHours * 60 * 60 * 1000;

  for (const file of files) {
    const filePath = path.join(BACKUP_DIR, file);
    try {
      const stats = await fs.stat(filePath);
      if (now - stats.mtime.getTime() > maxAgeMs) {
        await fs.unlink(filePath);
      }
    } catch (error) {
      // ENOENT: another cleanup removed it first, so the goal is already met.
      if (isEnoent(error)) continue;
      Logger.warn('Backup', `Failed to delete old backup ${filePath}: ${formatErrorWithFallback('cleanup failed', error)}`);
    }
  }
}

function isEnoent(error: unknown): boolean {
  return (error as NodeJS.ErrnoException | null)?.code === 'ENOENT';
}

/**
 * List available backups for a file
 */
export async function listBackups(filePath?: string): Promise<string[]> {
  try {
    const files = await fs.readdir(BACKUP_DIR);
    
    if (filePath) {
      const basename = path.basename(filePath);
      return files.filter(f => f.replace(BACKUP_SUFFIX, '') === basename);
    }
    
    return files;
  } catch (err) {
    if (!isEnoent(err)) Logger.warn('Backup', 'Failed to list backups:', err);
    return [];
  }
}
