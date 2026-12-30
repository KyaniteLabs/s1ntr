import { existsSync } from 'node:fs';
import { Tool, type ToolResult, type CreateBackupParams, type CreateBackupResult, type RestoreBackupParams, type RestoreBackupResult } from './types.js';
import { createBackup, isBackupInsideDir, readBackupOriginalPath, restoreBackup } from './backup.js';
export class CreateBackupTool extends Tool {
  readonly name = 'createBackup';
  readonly description = 'Create a backup of a file';
  async execute(params: unknown): Promise<ToolResult<CreateBackupResult>> {
    const startTime = Date.now();
    const { path: filePath } = params as CreateBackupParams;
    try {
      if (!this.validatePath(filePath)) {
        return {
          success: false,
          error: `Path '${filePath}' is outside allowed directories`,
          duration: Date.now() - startTime,
        };
      }
      const result = await createBackup(filePath);
      return { success: result.success, data: result as CreateBackupResult, error: result.error, duration: Date.now() - startTime, };
    } catch (error) { return { success: false, error: this.formatError(error), duration: Date.now() - startTime, }; }
  }
}
export class RestoreBackupTool extends Tool {
  readonly name = 'restoreBackup';
  readonly description = 'Restore a file from backup';
  async execute(params: unknown): Promise<ToolResult<RestoreBackupResult>> {
    const startTime = Date.now();
    const { backupPath, originalPath } = params as RestoreBackupParams;
    try {
      if (originalPath && !this.validatePath(originalPath)) {
        return {
          success: false,
          error: `Path '${originalPath}' is outside allowed directories`,
          duration: Date.now() - startTime,
        };
      }
      if (!backupPath || !isBackupInsideDir(backupPath)) {
        const missingSuffix = backupPath && !existsSync(backupPath) ? ' (file does not exist)' : '';
        return {
          success: false,
          error: `Backup path '${backupPath}' is outside backup directory${missingSuffix}`,
          duration: Date.now() - startTime,
        };
      }
      const resolvedTarget = originalPath ?? await readBackupOriginalPath(backupPath);
      if (!resolvedTarget) {
        return {
          success: false,
          error: `Backup '${backupPath}' has no recorded originalPath metadata; pass originalPath explicitly`,
          duration: Date.now() - startTime,
        };
      }
      if (!this.validatePath(resolvedTarget)) {
        return {
          success: false,
          error: `Path '${resolvedTarget}' is outside allowed directories`,
          duration: Date.now() - startTime,
        };
      }
      const result = await restoreBackup(backupPath, resolvedTarget);
      return { success: result.success, data: { success: result.success }, error: result.error, duration: Date.now() - startTime, };
    } catch (error) { return { success: false, error: this.formatError(error), duration: Date.now() - startTime, }; }
  }
}
export const createBackupTool = new CreateBackupTool();
export const restoreBackupTool = new RestoreBackupTool();
