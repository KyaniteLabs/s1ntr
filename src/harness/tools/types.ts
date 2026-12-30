export interface ToolResult<T = unknown> { success: boolean; data?: T; error?: string; duration?: number; }
export interface ReadFileParams {
  path: string;
  maxLines?: number;
  offset?: number;
  startLine?: number;
  limit?: number;
  pattern?: string;
  symbol?: string;
  before?: number;
  after?: number;
}
export interface ReadFileResult {
  content: string;
  exists: boolean;
  lineCount: number;
  truncated?: boolean;
  startLine?: number;
  endLine?: number;
  matchLine?: number;
  additionalMatchesExist?: boolean;
}
export interface WriteFileParams { path: string; content: string; mode?: 'overwrite' | 'append'; createBackup?: boolean; }
export interface WriteFileResult { bytesWritten: number; backupPath?: string; createdNew?: boolean; }
export interface ApplyEditParams {
  path: string;
  oldString?: string;
  newString?: string;
  search?: string;
  replace?: string;
  oldText?: string;
  newText?: string;
  createBackup?: boolean;
}
export interface ApplyEditResult { replacements: number; backupPath?: string; verificationHint?: string; }
export interface RunBuildParams { timeoutMs?: number; }
export interface RunBuildResult { exitCode: number; stdout: string; stderr: string; success: boolean; }
export interface RunTestsParams { pattern?: string; timeoutMs?: number; }
export interface RunTestsResult { exitCode: number; passed: number; failed: number; stdout: string; stderr: string; success: boolean; }
export interface GitStatusParams { path?: string; }
export interface GitLogParams { path?: string; ref?: string; maxCount?: number; file?: string; }
export interface GitLogResult { commits: string; count: number; ref: string; }
export interface GitDiffParams { path?: string; base?: string; head?: string; ref?: string; file?: string; stat?: boolean; maxChars?: number; }
export interface GitDiffResult { diff: string; truncated: boolean; range: string; }
export interface RenderArtifactParams { code?: string; path?: string; domain?: string; width?: number; height?: number; timeout?: number; }
export interface RenderArtifactScreenshot { mimeType: string; dataBase64: string; width?: number; height?: number; }
export interface RenderArtifactResult {
  domain: string;
  timingMs: number;
  infraUnavailable: boolean;
  candidateFailure: boolean;
  screenshot?: RenderArtifactScreenshot;
  lateScreenshot?: RenderArtifactScreenshot;
  logs: string[];
  errors: string[];
}
export interface GitStatusResult { branch: string; commitSha: string; shortSha: string; hasHeadCommit: boolean; short: string; clean: boolean; root: string; }
export interface LocalCheckpointParams { message: string; taskId?: string; verifyBuild?: boolean; }
export interface LocalCheckpointResult { commitHash: string; shortHash: string; branch: string; filesChanged: number; buildVerified: boolean; }
export interface CreateBackupParams { path: string; }
export interface CreateBackupResult { backupPath: string; originalPath: string; success: boolean; }
export interface RestoreBackupParams { backupPath: string; originalPath?: string; }
export interface RestoreBackupResult { success: boolean; }
export interface ToolCall { id: string; tool: string; params: unknown; }
export interface ToolResponse { id: string; result: ToolResult; }
export interface CommandRunnerResult { stdout: string; stderr: string; }
export type CommandRunner = (command: string, args: string[], options: { cwd: string; timeout: number },) => Promise<CommandRunnerResult>;
import path from 'node:path';
import { canonicalPath, isContained } from './ValidationGuard.js';
const FORBIDDEN_ROOTS = ['.quality', 'node_modules', '.git'];
export abstract class Tool {
  abstract readonly name: string;
  abstract readonly description: string;
  abstract execute(params: unknown): Promise<ToolResult>;
  protected validatePath(filePath: string): boolean {
    // Security: Only allow paths within project
    const resolved = path.resolve(filePath);
    const cwd = process.cwd();
    const rel = path.relative(cwd, resolved).replace(/\\/g, '/');
    if (FORBIDDEN_ROOTS.some(root => rel === root || rel.startsWith(`${root}/`))) { return false; }
    const allowedPrefixes = [
      path.join(cwd, 'src'),
      path.join(cwd, 'test'),
      path.join(cwd, 'docs'),
      path.join(cwd, 'scripts'),
      path.join(cwd, 'harness-tasks'),
      path.join(cwd, '.omx'),
      path.join(cwd, 'output'),
      path.join(cwd, 'gallery'),
      path.join(cwd, 'tmp'),
    ];
    const allowedFiles = [path.join(cwd, 'package.json'), path.join(cwd, 'package-lock.json'), path.join(cwd, 'pnpm-lock.yaml'),];
    if (resolved === cwd) return true;
    const real = canonicalPath(resolved);
    if (real === null) return false;
    const realCwd = canonicalPath(cwd) ?? cwd;
    const realRel = path.relative(realCwd, real).replace(/\\/g, '/');
    if (FORBIDDEN_ROOTS.some(root => realRel === root || realRel.startsWith(`${root}/`))) { return false; }
    if (allowedFiles.includes(resolved)) { return allowedFiles.some(file => real === (canonicalPath(file) ?? file)); }
    return isContained(resolved, allowedPrefixes);
  }
  protected formatError(error: unknown): string {
    if (error instanceof Error) return error.message;
    return String(error);
  }
}
