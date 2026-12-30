import { existsSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import type { SinterFS } from '../fs/SinterFS.js';
import { IllegalTaskTransitionError, STALE_IN_PROGRESS_MS, canTransitionTask } from './types.js';
import type { TaskManifest, TaskAttempt, TaskCandidate, TaskDecision, TaskStatus, } from './types.js';
const TASK_PREFIX = 'task';
export class TaskLedger {
  constructor(private fs: SinterFS) {}
  getFs(): SinterFS { return this.fs; }
  createTask(def: Omit<TaskManifest, 'attemptCount' | 'createdAt' | 'updatedAt' | 'status'>): TaskManifest {
    const now = new Date().toISOString();
    const task: TaskManifest = { ...def, status: 'pending', attemptCount: 0, createdAt: now, updatedAt: now, };
    this.fs.writeManifest(`${TASK_PREFIX}/${task.id}/manifest`, task as unknown as Record<string, unknown>);
    return task;
  }
  loadTask(taskId: string): TaskManifest | null {
    const data = this.fs.readManifest(`${TASK_PREFIX}/${taskId}/manifest`);
    return data as unknown as TaskManifest | null;
  }
  listTasks(filter?: { lane?: number; status?: TaskStatus }): TaskManifest[] {
    const manifestsDir = join(this.fs.getProjectRoot(), '.sinter', 'manifests', TASK_PREFIX);
    if (!existsSync(manifestsDir)) { return []; }
    const entries = readdirSync(manifestsDir, { withFileTypes: true });
    const tasks: TaskManifest[] = [];
    for (const entry of entries) {
      if (!entry.isDirectory()) continue;
      const data = this.fs.readManifest(`${TASK_PREFIX}/${entry.name}/manifest`);
      if (!data) continue;
      const task = this.requeueIfStale(data as unknown as TaskManifest);
      if (filter?.lane !== undefined && task.lane !== filter.lane) continue;
      if (filter?.status !== undefined && task.status !== filter.status) continue;
      tasks.push(task);
    }
    return tasks;
  }
  updateTaskStatus(taskId: string, status: TaskStatus): void {
    const task = this.loadTask(taskId);
    if (!task) {
      throw new Error(`Task not found: ${taskId}`);
    }
    this.applyStatus(task, status);
    this.writeTask(task);
  }
  private requeueIfStale(task: TaskManifest): TaskManifest {
    if (task.status !== 'in-progress') return task;
    const latest = this.loadAttempts(task.id).at(-1);
    if (!latest || latest.completed) return task;
    const started = Date.parse(latest.startedAt);
    if (!Number.isFinite(started) || Date.now() - started < STALE_IN_PROGRESS_MS) return task;
    this.applyStatus(task, 'pending');
    this.writeTask(task);
    return task;
  }
  private applyStatus(task: TaskManifest, status: TaskStatus): void {
    if (!canTransitionTask(task.status, status)) { throw new IllegalTaskTransitionError(task.id, task.status, status); }
    task.status = status;
    task.updatedAt = new Date().toISOString();
  }
  private writeTask(task: TaskManifest): void {
    this.fs.writeManifest(`${TASK_PREFIX}/${task.id}/manifest`, task as unknown as Record<string, unknown>);
  }
  recordAttempt(attempt: TaskAttempt): void {
    this.fs.writeManifest(
      `${TASK_PREFIX}/${attempt.taskId}/attempt/${attempt.id}`,
      attempt as unknown as Record<string, unknown>,
    );
    this.fs.writeRef(`${TASK_PREFIX}/${attempt.taskId}/attempt/${attempt.id}`, {
      uri: `sinter://task/${attempt.taskId}/attempt/${attempt.id}`,
      kind: 'run',
    });
    const task = this.loadTask(attempt.taskId);
    if (task) {
      task.attemptCount += 1;
      task.updatedAt = new Date().toISOString();
      if (task.status === 'pending') this.applyStatus(task, 'in-progress');
      this.writeTask(task);
    }
  }
  loadAttempts(taskId: string): TaskAttempt[] {
    const attemptsDir = join(this.fs.getProjectRoot(), '.sinter', 'manifests', TASK_PREFIX, taskId, 'attempt');
    if (!existsSync(attemptsDir)) { return []; }
    const entries = readdirSync(attemptsDir) .filter(f => f.endsWith('.json'));
    const attempts: TaskAttempt[] = [];
    for (const entry of entries) {
      const attemptId = entry.replace('.json', '');
      const data = this.fs.readManifest(`${TASK_PREFIX}/${taskId}/attempt/${attemptId}`);
      if (data) { attempts.push(data as unknown as TaskAttempt); }
    }
    return attempts.sort((a, b) => a.startedAt.localeCompare(b.startedAt));
  }
  recordCandidate(candidate: TaskCandidate): void {
    const artifactRef = this.fs.writeArtifact({
      kind: 'task-candidate',
      content: candidate.code,
      filename: `candidate-${candidate.id}.txt`,
      metadata: { taskId: candidate.taskId, attemptId: candidate.attemptId, },
    });
    this.fs.writeManifest(
      `${TASK_PREFIX}/${candidate.taskId}/candidate/${candidate.id}`,
      { ...candidate, artifactUri: artifactRef.uri, artifactHash: artifactRef.hash, },
    );
    this.fs.writeRef(`${TASK_PREFIX}/${candidate.taskId}/candidate/${candidate.id}`, artifactRef);
  }
  loadCandidates(taskId: string): TaskCandidate[] {
    const candidatesDir = join(this.fs.getProjectRoot(), '.sinter', 'manifests', TASK_PREFIX, taskId, 'candidate');
    if (!existsSync(candidatesDir)) { return []; }
    const entries = readdirSync(candidatesDir) .filter(f => f.endsWith('.json')) .sort();
    const candidates: TaskCandidate[] = [];
    for (const entry of entries) {
      const candidateId = entry.replace('.json', '');
      const data = this.fs.readManifest(`${TASK_PREFIX}/${taskId}/candidate/${candidateId}`);
      if (data) {
        const d = data as Record<string, unknown>;
        candidates.push({
          id: (d.id as string) ?? candidateId,
          taskId: (d.taskId as string) ?? taskId,
          attemptId: (d.attemptId as string) ?? '',
          code: (d.code as string) ?? '',
          semanticScore: (d.semanticScore as number) ?? 0,
          testPassed: (d.testPassed as boolean) ?? false,
          evaluatedAt: (d.evaluatedAt as string) ?? '',
        });
      }
    }
    return candidates;
  }
  recordDecision(decision: TaskDecision): void {
    if (decision.decision === 'accepted') {
      const task = this.loadTask(decision.taskId);
      if (task && !canTransitionTask(task.status, 'completed')) { throw new IllegalTaskTransitionError(decision.taskId, task.status, 'completed'); }
    }
    this.fs.writeManifest(
      `${TASK_PREFIX}/${decision.taskId}/decision/${decision.id}`,
      decision as unknown as Record<string, unknown>,
    );
    if (decision.decision === 'accepted') { this.updateTaskStatus(decision.taskId, 'completed'); }
  }
  loadLatestDecision(taskId: string): TaskDecision | null {
    const decisionsDir = join(this.fs.getProjectRoot(), '.sinter', 'manifests', TASK_PREFIX, taskId, 'decision');
    if (!existsSync(decisionsDir)) { return null; }
    const entries = readdirSync(decisionsDir) .filter(f => f.endsWith('.json'));
    if (entries.length === 0) return null;
    const decisions: TaskDecision[] = [];
    for (const entry of entries) {
      const decisionId = entry.replace('.json', '');
      const data = this.fs.readManifest(`${TASK_PREFIX}/${taskId}/decision/${decisionId}`);
      if (data) { decisions.push(data as unknown as TaskDecision); }
    }
    if (decisions.length === 0) return null;
    decisions.sort((a, b) => a.decidedAt.localeCompare(b.decidedAt));
    return decisions[decisions.length - 1];
  }
}
