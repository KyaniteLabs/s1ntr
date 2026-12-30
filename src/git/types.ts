export interface GitConfig { enabled: boolean; autoCommit: boolean; branchPerRun: boolean; branchPrefix: string; autoPush: boolean; commitMessageTemplate: string; }
export const DEFAULT_GIT_CONFIG: GitConfig = { enabled: false, autoCommit: true, branchPerRun: true, branchPrefix: 'liminal/', autoPush: false, commitMessageTemplate: 'sinter: {prompt} iteration {n} (score: {score})', };
export interface CommitInfo { hash: string; date: string; message: string; author: string; files?: string[]; }
export interface BranchInfo { name: string; current: boolean; commit: string; }
export interface DiffResult { from: string; to: string; filesChanged: number; insertions: number; deletions: number; files: DiffFile[]; }
export interface DiffFile { path: string; insertions: number; deletions: number; binary: boolean; }
export interface IterationCommitContext { prompt: string; score: number; model?: string; iteration: number; code: string; filePath: string; }
export interface GitTimelineEntry { timestamp: string; source: 'git' | 'compost'; type: string; data: Record<string, unknown>; }
export interface LogOptions { maxCount?: number; branch?: string; file?: string; }
