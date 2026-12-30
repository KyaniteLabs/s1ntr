import { readFile, mkdir, stat } from 'node:fs/promises';
import { join } from 'node:path';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { writeFileAtomic } from '../utils/atomicWrite.js';
import { isEnoent } from '../utils/errors.js';
import { withFileLock } from '../utils/fileLock.js';
import { Logger } from '../utils/Logger.js';
import { Status, describeStatusLifecycle, formatStatusNextAction, isResumableStatus } from '../types/status.js';
const execFileAsync = promisify(execFile);
export enum SemanticBoundary {
  RUN_CREATED = 'run_created',
  PLAN_COMMITTED = 'plan_committed',
  MUTATION_APPLIED = 'mutation_applied',
  VERIFICATION_STARTED = 'verification_started',
  VERIFICATION_FINISHED = 'verification_finished',
  INTERRUPTED = 'interrupted',
  COMPLETED = 'completed',
  FAILED = 'failed',
}
export interface VerificationState { passed: boolean; type: string; error?: string; timestamp: string; }
export interface WorkspaceFingerprint { gitHead: string; gitBranch: string; workingTreeClean: boolean; timestamp: string; }
export interface RunState {
  runId: string;
  taskId: string;
  taskTitle: string;
  taskDescription: string;
  status: Status.SUSPENDED;
  phase: SemanticBoundary;
  stepsCompleted: number;
  maxSteps: number;
  continueUntilDone: boolean;
  startedAt: string;
  suspendedAt: string;
  lastCheckpointHash?: string;
  exploredPaths: string[];
  progressSummary: string;
  hadMutations: boolean;
  mutationApplied: boolean;
  lastVerification?: VerificationState;
  lastPlanError?: string;
  workspaceFingerprint?: WorkspaceFingerprint;
  interruptionReason?: string;
  mutatedFiles: string[];
  activeFocusFile?: string;
  activeFocusIndex?: number;
  focusInspectionBudgetRemaining?: number;
  focusStatus?: 'unresolved' | 'committed' | 'rejected';
  focusAdjacentFileUsed?: boolean;
  focusDecision?: 'reject' | 'resolve';
  focusDecisionAt?: string;
}
const RUN_STATE_DIR = '.omx';
const RUN_STATE_FILE = 'run-state.json';
const KNOWN_STATUS_VALUES = new Set<string>(Object.values(Status));
function isPlainObj(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}
function isValidResumableRunState(value: unknown): value is RunState {
  if (!isPlainObj(value)) return false;
  const s = value as Partial<RunState>;
  const fpOk = s.workspaceFingerprint === undefined || (
    isPlainObj(s.workspaceFingerprint)
    && typeof s.workspaceFingerprint.gitHead === 'string' && s.workspaceFingerprint.gitHead.length > 0
    && typeof s.workspaceFingerprint.gitBranch === 'string'
    && typeof s.workspaceFingerprint.workingTreeClean === 'boolean'
    && typeof s.workspaceFingerprint.timestamp === 'string'
  );
  const verOk = s.lastVerification === undefined || (
    isPlainObj(s.lastVerification)
    && typeof s.lastVerification.passed === 'boolean'
    && typeof s.lastVerification.type === 'string'
    && typeof s.lastVerification.timestamp === 'string'
    && (s.lastVerification.error === undefined || typeof s.lastVerification.error === 'string')
  );
  return fpOk && verOk
    && typeof s.runId === 'string' && s.runId.length > 0
    && typeof s.taskId === 'string' && s.taskId.length > 0
    && typeof s.taskTitle === 'string'
    && typeof s.taskDescription === 'string'
    && typeof s.phase === 'string'
    && typeof s.stepsCompleted === 'number' && Number.isFinite(s.stepsCompleted)
    && typeof s.maxSteps === 'number' && Number.isFinite(s.maxSteps)
    && typeof s.continueUntilDone === 'boolean'
    && typeof s.startedAt === 'string'
    && typeof s.suspendedAt === 'string'
    && Array.isArray(s.exploredPaths) && s.exploredPaths.every(p => typeof p === 'string')
    && typeof s.progressSummary === 'string'
    && typeof s.hadMutations === 'boolean'
    && typeof s.mutationApplied === 'boolean'
    && Array.isArray(s.mutatedFiles) && s.mutatedFiles.every(p => typeof p === 'string');
}
function parseStoredRunState(content: string, path: string): RunState | null {
  let parsed: unknown;
  try {
    parsed = JSON.parse(content);
  } catch (cause) {
    throw new Error(`Corrupt run-state file at ${path}. Inspect it before resuming.`, { cause });
  }
  if (!isPlainObj(parsed) || typeof (parsed as { status?: unknown }).status !== 'string') {
    throw new Error(`Corrupt run-state file at ${path}. Inspect it before resuming.`);
  }
  const status = (parsed as { status: string }).status;
  if (!KNOWN_STATUS_VALUES.has(status)) {
    throw new Error(`Corrupt run-state file at ${path}. Inspect it before resuming.`);
  }
  if (!isResumableStatus(status as Status)) return null;
  if (!isValidResumableRunState(parsed)) {
    throw new Error(`Corrupt run-state file at ${path}. Inspect it before resuming.`);
  }
  return parsed;
}
function runStatePath(cwd?: string): string { return join(cwd ?? process.cwd(), RUN_STATE_DIR, RUN_STATE_FILE); }
export async function saveRunState(
  state: RunState,
  cwd?: string,
  options?: { expectedTaskId?: string; refuseForeignOverwrite?: boolean },
): Promise<void> {
  const dir = join(cwd ?? process.cwd(), RUN_STATE_DIR);
  await mkdir(dir, { recursive: true });
  const path = runStatePath(cwd);
  await withFileLock(`${path}.lock`, async () => {
    let existing: string | undefined;
    try {
      existing = await readFile(path, 'utf-8');
    } catch (error) {
      if (!isEnoent(error)) throw error;
    }
    if (existing !== undefined && existing.trim().length > 0) {
      const prior = parseStoredRunState(existing, path);
      if ((options?.refuseForeignOverwrite || options?.expectedTaskId !== undefined)
        && prior !== null && prior.taskId !== (options.expectedTaskId ?? state.taskId)) {
        throw new Error(`Refusing to overwrite foreign suspended run-state owned by task ${prior.taskId}`);
      }
    }
    Logger.debug('RunStateStore', `Saving run state to ${path}`);
    await writeFileAtomic(path, JSON.stringify(state, null, 2));
  });
}
export async function readRunState(cwd?: string): Promise<RunState | null> {
  const path = runStatePath(cwd);
  let content: string;
  try {
    content = await readFile(path, 'utf-8');
  } catch (error) {
    if (isEnoent(error)) return null;
    throw error;
  }
  if (!content.trim()) return null;
  return parseStoredRunState(content, path);
}
export async function clearRunState(cwd?: string, expectedTaskId?: string): Promise<void> {
  const dir = join(cwd ?? process.cwd(), RUN_STATE_DIR);
  const path = runStatePath(cwd);
  try {
    const dirStat = await stat(dir);
    if (!dirStat.isDirectory()) {
      throw Object.assign(new Error(`ENOTDIR: ${dir}`), { code: 'ENOTDIR' });
    }
  } catch (err) {
    if (isEnoent(err)) return;
    Logger.warn('RunStateStore', `could not clear run state ${path}:`, err);
    throw err;
  }
  try {
    await withFileLock(`${path}.lock`, async () => {
      let existing: string;
      try {
        existing = await readFile(path, 'utf-8');
      } catch (err) {
        if (isEnoent(err)) return;
        throw err;
      }
      if (existing.trim().length > 0) {
        const stored = parseStoredRunState(existing, path);
        if (expectedTaskId !== undefined && stored !== null && stored.taskId !== expectedTaskId) return;
      }
      await writeFileAtomic(path, '');
    });
  } catch (err) {
    Logger.warn('RunStateStore', `could not clear run state ${path}:`, err);
    throw err;
  }
}
export async function captureWorkspaceFingerprint(cwd?: string): Promise<WorkspaceFingerprint> {
  const repoPath = cwd ?? process.cwd();
  const [{ stdout: head }, { stdout: branch }, { stdout: short }] = await Promise.all([
    execFileAsync('git', ['rev-parse', 'HEAD'], { cwd: repoPath, timeout: 10_000 }),
    execFileAsync('git', ['branch', '--show-current'], { cwd: repoPath, timeout: 10_000 }),
    execFileAsync('git', ['status', '--short'], { cwd: repoPath, timeout: 10_000 }),
  ]);
  return { gitHead: head.trim(), gitBranch: branch.trim(), workingTreeClean: short.trim().length === 0, timestamp: new Date().toISOString(), };
}
export async function validateWorkspaceFingerprint(
  saved: WorkspaceFingerprint, cwd?: string,
): Promise<{ valid: true } | { valid: false; reason: string }> {
  const current = await captureWorkspaceFingerprint(cwd);
  if (current.gitHead !== saved.gitHead) {
    return {
      valid: false,
      reason: `HEAD mismatch: saved=${saved.gitHead.slice(0, 8)}, current=${current.gitHead.slice(0, 8)}`,
    };
  }
  if (current.gitBranch !== saved.gitBranch) {
    return {
      valid: false,
      reason: `Branch mismatch: saved=${saved.gitBranch}, current=${current.gitBranch}`,
    };
  }
  if (saved.workingTreeClean && !current.workingTreeClean) { return { valid: false, reason: 'Working tree was clean at suspension but is now dirty - external modifications detected', }; }
  return { valid: true };
}
export async function hasResumableRun(taskId?: string, cwd?: string): Promise<RunState | null> {
  try {
    const state = await readRunState(cwd);
    if (taskId && state?.taskId !== taskId) return null;
    return state;
  } catch (error) {
    Logger.warn('RunStateStore', `Could not read the checkpoint for task ${taskId ?? '(any)'}:`, error);
    return null;
  }
}
function formatVerificationSummary(lastVerification?: VerificationState): string | null {
  if (!lastVerification) return null;
  const outcome = lastVerification.passed ? 'passed' : 'failed';
  const errorSuffix = lastVerification.error ? ` — ${lastVerification.error}` : '';
  return `Last verification: ${lastVerification.type} ${outcome} at ${lastVerification.timestamp}${errorSuffix}`;
}
export function formatResumeContext(state: RunState): string {
  const mutatedFiles = Array.isArray(state.mutatedFiles) ? state.mutatedFiles : [];
  const exploredPaths = Array.isArray(state.exploredPaths) ? state.exploredPaths : [];
  const verificationSummary = formatVerificationSummary(state.lastVerification);
  const lifecycle = describeStatusLifecycle(state.status, state.lastPlanError, { lastVerification: state.lastVerification, mutatedFiles, });
  const lines = [
    `## Resume Context`,
    ``,
    `A previous run of this task was suspended after ${state.stepsCompleted}/${state.maxSteps} steps.`,
    `Run ID: ${state.runId}`,
    `Task ID: ${state.taskId}`,
    `Started: ${state.startedAt}`,
    `Suspended: ${state.suspendedAt}`,
    `Phase at suspension: ${state.phase}`,
    state.lastCheckpointHash ? `Last checkpoint: ${state.lastCheckpointHash.slice(0, 8)}` : 'No checkpoint was created',
    state.hadMutations
      ? (state.lastCheckpointHash ? 'Mutations were made and checkpointed.' : 'Mutations were made without a recorded checkpoint. Inspect the existing changes.')
      : 'No mutations were made.',
    state.mutationApplied && !state.lastVerification?.passed ? 'Verify the applied changes before making another edit.' : '',
    mutatedFiles.length > 0 ? `Files already mutated: ${mutatedFiles.join(', ')}. Do not re-apply these edits.` : '',
    exploredPaths.length > 0 ? `Paths already explored: ${exploredPaths.join(', ')}` : '',
    state.activeFocusFile ? `Active focus file: ${state.activeFocusFile}` : '',
    state.focusStatus ? `Focus status: ${state.focusStatus}` : '',
    typeof state.focusInspectionBudgetRemaining === 'number' ? `Focus inspection reads remaining: ${state.focusInspectionBudgetRemaining}` : '',
    state.focusDecision ? `Last focus decision: ${state.focusDecision}${state.focusDecisionAt ? ` at ${state.focusDecisionAt}` : ''}` : '',
    verificationSummary ?? '',
    state.lastPlanError ? `Last planning failure: ${state.lastPlanError}` : '',
    `Recommended next action: ${formatStatusNextAction(lifecycle.nextAction, ' — ')}`,
    ``,
    `Progress: ${state.progressSummary}`,
    ``,
    `Continue from where the previous run left off. Do NOT re-explore files already examined.`,
    `Pick up the implementation at the next logical step.`,
  ];
  return lines.filter(l => l !== '' || lines.indexOf(l) < 3).join('\n');
}
