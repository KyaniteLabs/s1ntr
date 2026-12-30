import type { SinterObjectRef } from '../fs/types.js';
export const STALE_IN_PROGRESS_MS = 30 * 60 * 1000;
export const TASK_STATUSES = ['pending', 'in-progress', 'completed', 'failed', 'skipped'] as const;
export type TaskStatus = (typeof TASK_STATUSES)[number];
export const TASK_STATUS_TRANSITIONS: Readonly<Record<TaskStatus, readonly TaskStatus[]>> = { pending: ['in-progress', 'completed', 'failed', 'skipped'], 'in-progress': ['pending', 'completed', 'failed', 'skipped'], failed: ['completed'], completed: [], skipped: [], };
export function isTaskStatus(value: unknown): value is TaskStatus { return typeof value === 'string' && (TASK_STATUSES as readonly string[]).includes(value); }
export function normalizeTaskStatus(value: unknown): TaskStatus { return isTaskStatus(value) ? value : 'pending'; }
export function canTransitionTask(from: unknown, to: TaskStatus): boolean { return TASK_STATUS_TRANSITIONS[normalizeTaskStatus(from)].includes(to); }
export class IllegalTaskTransitionError extends Error {
  constructor(readonly taskId: string, readonly from: unknown, readonly to: TaskStatus) {
    super(`Illegal task transition for ${taskId}: ${String(from)} -> ${to}`);
    this.name = 'IllegalTaskTransitionError';
  }
}
export type TaskClass = 'leaf' | 'wiring' | 'harness-quality' | 'orchestrator';
export interface FileAccessPolicy { allowlist: string[]; denylist: string[]; }
export interface TaskManifest {
  id: string;
  title: string;
  description: string;
  taskClass: TaskClass;
  status: TaskStatus;
  files: FileAccessPolicy;
  verifyCommand: string;
  scoringCriteria: string[];
  lane: number;
  attemptCount: number;
  maxAttempts: number;
  createdAt: string;
  updatedAt: string;
}
export interface TaskAttempt {
  id: string;
  taskId: string;
  prompt: string;
  runId: string;
  startedAt: string;
  completedAt: string;
  duration: number;
  iterations: number;
  completed: boolean;
  reason: string;
  finalScore: number;
  artifactRef: SinterObjectRef | null;
}
export interface TaskCandidate {
  id: string;
  taskId: string;
  attemptId: string;
  code: string;
  semanticScore: number;
  testPassed: boolean;
  evaluatedAt: string;
  verifyStdout?: string;
  verifyStderr?: string;
}
export interface TaskDecision { id: string; taskId: string; candidateId: string; decision: 'accepted' | 'rejected'; rationale: string; score: number; decidedAt: string; }
export type FailureClass = | 'generator-weakness' | 'verifier-opacity' | 'harness-issue' | 'task-spec-issue' | 'provider-issue';
export interface FileCoverage { path: string; statementPct: number; branchPct: number; functionPct: number; statementTotal: number; }
export interface SourceAnnotation { file: string; line: number; kind: 'TODO' | 'FIXME' | 'HACK'; text: string; }
export interface ConveyorTaskResult {
  taskId: string;
  status: 'accepted' | 'failed' | 'escalated';
  attempts: number;
  finalScore: number;
  testPassed: boolean;
  durationMs: number;
  failureClass?: FailureClass;
}
export interface ConveyorBatchResult {
  batchId: string;
  startedAt: string;
  completedAt: string;
  tasksAttempted: number;
  tasksAccepted: number;
  tasksFailed: number;
  tasksEscalated: number;
  acceptanceRate: number;
  coverageBefore: { statements: number; branches: number; functions: number; lines: number };
  coverageAfter: { statements: number; branches: number; functions: number; lines: number };
  failureBreakdown: Record<FailureClass, number>;
  results: ConveyorTaskResult[];
}
export type LedgerCLIAction =
  | { command: 'list'; lane?: number }
  | { command: 'show'; taskId: string }
  | { command: 'run'; taskId: string; dryRun?: boolean }
  | { command: 'verify'; taskId: string }
  | { command: 'accept'; taskId: string; candidateId: string }
  | { command: 'reject'; taskId: string; candidateId: string; reason?: string }
  | { command: 'status'; verbose?: boolean }
  | { command: 'load'; path: string }
  | { command: 'intake'; coveragePath?: string; outputPath?: string; minTasks?: number }
  | { command: 'batch'; maxTasks?: number; dryRun?: boolean }
  | { command: 'dashboard'; format?: 'text' | 'json' };
