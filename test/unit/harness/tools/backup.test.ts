import { describe, it, expect, vi, beforeEach } from 'vitest';
import fs from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import { createBackup, restoreBackup, cleanupOldBackups, listBackups } from '../../../../src/harness/tools/backup.js';
import { Logger } from '../../../../src/utils/Logger.js';

vi.mock('node:fs/promises');
vi.mock('../../../../src/utils/Logger.js', () => ({
  Logger: {
    error: vi.fn(),
    debug: vi.fn(),
    info: vi.fn(),
    warn: vi.fn(),
  },
}));

const BACKUP_DIR = path.join(os.tmpdir(), 'sinter-harness-backups');

describe('backup utilities', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.mocked(fs.mkdir).mockResolvedValue(undefined);
    vi.mocked(fs.copyFile).mockResolvedValue(undefined);
    vi.mocked(fs.readdir).mockResolvedValue([]);
    vi.mocked(fs.stat).mockResolvedValue({
      mtime: new Date(),
      isFile: () => true,
    } as any);
    vi.mocked(fs.unlink).mockResolvedValue(undefined);
    vi.mocked(fs.rename).mockResolvedValue(undefined);
  });

  describe('createBackup', () => {
    it('creates backup successfully', async () => {
      const result = await createBackup('/project/src/awesome.ts');
      expect(result.success).toBe(true);
      expect(result.originalPath).toBe('/project/src/awesome.ts');
      expect(result.backupPath).toContain('awesome.ts');
      expect(result.backupPath).toContain(BACKUP_DIR);
      expect(fs.mkdir).toHaveBeenCalledWith(BACKUP_DIR, { recursive: true });
      expect(fs.copyFile).toHaveBeenCalledWith(
        '/project/src/awesome.ts',
        expect.stringContaining('awesome.ts'),
      );
    });

    it('returns failure when copyFile fails', async () => {
      vi.mocked(fs.copyFile).mockRejectedValue(new Error('permission denied'));
      const result = await createBackup('/protected/file.ts');
      expect(result.success).toBe(false);
      expect(result.error).toContain('createBackup');
    });

    it('returns failure when mkdir fails', async () => {
      vi.mocked(fs.mkdir).mockRejectedValue(new Error('disk full'));
      const result = await createBackup('/some/file.ts');
      expect(result.success).toBe(false);
    });
  });

  describe('restoreBackup', () => {
    it('restores with explicit target path inside BACKUP_DIR', async () => {
      const backupPath = path.join(BACKUP_DIR, 'file.ts.1234567890.abcd1234.backup');
      vi.mocked(fs.realpath).mockImplementation(async (p) => String(p));
      const result = await restoreBackup(backupPath, '/project/file.ts');
      expect(result.success).toBe(true);
      expect(result.backupPath).toBe(backupPath);
      expect(result.originalPath).toBe('/project/file.ts');
      expect(fs.copyFile).toHaveBeenCalledWith(backupPath, expect.stringContaining('/project/file.ts.tmp-'));
      expect(fs.rename).toHaveBeenCalledWith(expect.stringContaining('/project/file.ts.tmp-'), '/project/file.ts');
    });

    it('restores originalPath from .meta.json sidecar when not provided', async () => {
      const backupPath = path.join(BACKUP_DIR, 'config.json.9999999999.abcd1234.backup');
      vi.mocked(fs.realpath).mockImplementation(async (p) => String(p));
      vi.mocked(fs.readFile).mockResolvedValue(JSON.stringify({ originalPath: '/project/dir/config.json' }));
      const result = await restoreBackup(backupPath);
      expect(result.success).toBe(true);
      expect(result.originalPath).toBe('/project/dir/config.json');
      expect(fs.copyFile).toHaveBeenCalledWith(backupPath, expect.stringContaining('/project/dir/config.json.tmp-'));
      expect(fs.rename).toHaveBeenCalledWith(expect.stringContaining('/project/dir/config.json.tmp-'), '/project/dir/config.json');
    });

    it('refuses to strip directory when originalPath and metadata are missing', async () => {
      const backupPath = path.join(BACKUP_DIR, 'config.json.9999999999.backup');
      vi.mocked(fs.realpath).mockImplementation(async (p) => String(p));
      vi.mocked(fs.readFile).mockRejectedValue(Object.assign(new Error('ENOENT'), { code: 'ENOENT' }));
      await expect(restoreBackup(backupPath)).rejects.toThrow(/originalPath metadata/);
    });

    it('throws when backup does not exist (stat returns null)', async () => {
      vi.mocked(fs.stat).mockRejectedValue(new Error('ENOENT'));
      await expect(restoreBackup('/no/such/file.backup')).rejects.toThrow('Backup restore failed');
    });

    it('throws when copyFile fails during restore', async () => {
      const backupPath = path.join(BACKUP_DIR, 'file.ts.111.backup');
      vi.mocked(fs.realpath).mockImplementation(async (p) => String(p));
      vi.mocked(fs.copyFile).mockRejectedValue(new Error('write error'));
      await expect(
        restoreBackup(backupPath, '/target/file.ts'),
      ).rejects.toThrow('Backup restore failed');
    });
  });

  describe('cleanupOldBackups', () => {
    it('deletes files older than max age', async () => {
      const oldFile = 'old-config.ts.1000000000.backup';
      vi.mocked(fs.readdir).mockResolvedValue([oldFile] as any);
      const oldMtime = new Date(Date.now() - 48 * 60 * 60 * 1000);
      vi.mocked(fs.stat).mockResolvedValue({ mtime: oldMtime } as any);

      await cleanupOldBackups(24);
      expect(fs.unlink).toHaveBeenCalledWith(path.join(BACKUP_DIR, oldFile));
    });

    it('keeps files newer than max age', async () => {
      const recentFile = 'recent-config.ts.9999999999.backup';
      vi.mocked(fs.readdir).mockResolvedValue([recentFile] as any);
      const recentMtime = new Date(Date.now() - 1 * 60 * 60 * 1000);
      vi.mocked(fs.stat).mockResolvedValue({ mtime: recentMtime } as any);

      await cleanupOldBackups(24);
      expect(fs.unlink).not.toHaveBeenCalled();
    });

    it('ignores errors during cleanup (e.g. readdir fails)', async () => {
      vi.mocked(fs.readdir).mockRejectedValue(new Error('dir missing'));
      await expect(cleanupOldBackups()).resolves.toBeUndefined();
    });

    it('handles unlink failure within loop', async () => {
      const oldFile = 'stale.ts.100.backup';
      vi.mocked(fs.readdir).mockResolvedValue([oldFile] as any);
      vi.mocked(fs.stat).mockResolvedValue({
        mtime: new Date(Date.now() - 48 * 60 * 60 * 1000),
      } as any);
      vi.mocked(fs.unlink).mockRejectedValue(new Error('permission denied'));

      await expect(cleanupOldBackups()).resolves.toBeUndefined();
    });

    it('logs a warning naming the file when unlink fails with a real error', async () => {
      const oldFile = 'locked.ts.100.backup';
      vi.mocked(fs.readdir).mockResolvedValue([oldFile] as any);
      vi.mocked(fs.stat).mockResolvedValue({
        mtime: new Date(Date.now() - 48 * 60 * 60 * 1000),
      } as any);
      vi.mocked(fs.unlink).mockRejectedValue(Object.assign(new Error('EACCES: denied'), { code: 'EACCES' }));

      await cleanupOldBackups();
      expect(Logger.warn).toHaveBeenCalledTimes(1);
      expect(vi.mocked(Logger.warn).mock.calls[0][1]).toContain(path.join(BACKUP_DIR, oldFile));
    });

    it('keeps cleaning later files after one unlink fails', async () => {
      vi.mocked(fs.readdir).mockResolvedValue(['a.backup', 'b.backup'] as any);
      vi.mocked(fs.stat).mockResolvedValue({
        mtime: new Date(Date.now() - 48 * 60 * 60 * 1000),
      } as any);
      vi.mocked(fs.unlink)
        .mockRejectedValueOnce(Object.assign(new Error('EACCES'), { code: 'EACCES' }))
        .mockResolvedValueOnce(undefined);

      await cleanupOldBackups();
      expect(fs.unlink).toHaveBeenCalledTimes(2);
      expect(Logger.warn).toHaveBeenCalledTimes(1);
    });

    it('stays silent when the file vanished (ENOENT race)', async () => {
      vi.mocked(fs.readdir).mockResolvedValue(['gone.backup'] as any);
      vi.mocked(fs.stat).mockResolvedValue({
        mtime: new Date(Date.now() - 48 * 60 * 60 * 1000),
      } as any);
      vi.mocked(fs.unlink).mockRejectedValue(Object.assign(new Error('ENOENT'), { code: 'ENOENT' }));

      await cleanupOldBackups();
      expect(Logger.warn).not.toHaveBeenCalled();
    });

    it('stays silent when the backup dir does not exist, warns on other readdir errors', async () => {
      vi.mocked(fs.readdir).mockRejectedValueOnce(Object.assign(new Error('ENOENT'), { code: 'ENOENT' }));
      await cleanupOldBackups();
      expect(Logger.warn).not.toHaveBeenCalled();

      vi.mocked(fs.readdir).mockRejectedValueOnce(Object.assign(new Error('EACCES'), { code: 'EACCES' }));
      await cleanupOldBackups();
      expect(Logger.warn).toHaveBeenCalledTimes(1);
    });

    it('uses default 24-hour max age', async () => {
      vi.mocked(fs.readdir).mockResolvedValue([]);
      await cleanupOldBackups();
      expect(fs.readdir).toHaveBeenCalledWith(BACKUP_DIR);
    });
  });

  describe('listBackups', () => {
    it('lists all backups when no filter', async () => {
      vi.mocked(fs.readdir).mockResolvedValue([
        'file1.ts.100.backup',
        'file2.ts.200.backup',
      ] as any);
      const result = await listBackups();
      expect(result).toEqual(['file1.ts.100.backup', 'file2.ts.200.backup']);
    });

    it('filters backups by file path', async () => {
      vi.mocked(fs.readdir).mockResolvedValue([
        'config.json.100.backup',
        'config.json.200.backup',
        'other.ts.300.backup',
      ] as any);
      const result = await listBackups('/project/config.json');
      expect(result).toEqual(['config.json.100.backup', 'config.json.200.backup']);
    });

    it('returns empty array on readdir failure', async () => {
      vi.mocked(fs.readdir).mockRejectedValue(new Error('not found'));
      const result = await listBackups();
      expect(result).toEqual([]);
    });

    it('returns empty array when no matching files', async () => {
      vi.mocked(fs.readdir).mockResolvedValue(['other.ts.100.backup'] as any);
      const result = await listBackups('/project/missing.json');
      expect(result).toEqual([]);
    });
  });
});
