export type FixType = 'file-error' | 'test-failures' | 'natural-language';
export type ConfirmLevel = 'auto' | 'ask' | 'never';
export interface FixRequest { type: FixType; target?: string; errorDescription?: string; dryRun?: boolean; confirmLevel?: ConfirmLevel; }
export interface FileChange { path: string; backupPath?: string; diff?: string; }
export interface FixResult { success: boolean; taskId: string; changes: FileChange[]; buildPassed: boolean; testsPassed: boolean; rolledBack: boolean; error?: string; }
