/**
 * TaskLedger — Core persistence layer for the Self-Hosting Task Ledger.
 *
 * Manages the full lifecycle of task manifests, attempts, candidates,
 * and decisions via SinterFS manifests, refs, and artifacts.
 *
 * Storage layout:
 *   .sinter/manifests/task/<id>/manifest.json          — task manifest
 *   .sinter/manifests/task/<id>/attempt/<attempt-id>.json — attempt record
 *   .sinter/refs/task/<id>/attempt/<attempt-id>.json    — attempt ref
 *   .sinter/refs/task/<id>/candidate/<cand-id>.json     — candidate ref
 *   .sinter/manifests/task/<id>/decision/<dec-id>.json  — decision record
 */

import { existsSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { isDeepStrictEqual } from 'node:util';

import type { SinterFS } from '../fs/SinterFS.js';
import { IllegalTaskTransitionError, canTransitionTask } from './types.js';
import type {
  TaskManifest,
  TaskAttempt,
  TaskCandidate,
  TaskDecision,
  TaskStatus,
} from './types.js';

const TASK_PREFIX = 'task';

export class TaskLedger {
  constructor(private fs: SinterFS) {}

  /** Expose the underlying SinterFS for artifact storage. */
  getFs(): SinterFS {
    return this.fs;
  }

  // ─── Task CRUD ─────────────────────────────────────────────────

  /**
   * Create a new task from a partial definition.
   * Auto-fills status, attemptCount, and timestamps.
   */
  createTask(def: Omit<TaskManifest, 'attemptCount' | 'createdAt' | 'updatedAt' | 'status'>): TaskManifest {
    const now = new Date().toISOString();
    const task: TaskManifest = {
      ...def,
      status: 'pending',
      attemptCount: 0,
      createdAt: now,
      updatedAt: now,
    };

    this.fs.writeManifest(`${TASK_PREFIX}/${task.id}/manifest`, task as unknown as Record<string, unknown>);
    return task;
  }

  /** Load a task manifest by ID. Returns null if not found. */
  loadTask(taskId: string): TaskManifest | null {
    const data = this.fs.readManifest(`${TASK_PREFIX}/${taskId}/manifest`);
    return data as unknown as TaskManifest | null;
  }

  /** List all tasks, optionally filtered by lane or status. */
  listTasks(filter?: { lane?: number; status?: TaskStatus }): TaskManifest[] {
    const manifestsDir = join(this.fs.getProjectRoot(), '.sinter', 'manifests', TASK_PREFIX);
    if (!existsSync(manifestsDir)) {
      return [];
    }

    const entries = readdirSync(manifestsDir, { withFileTypes: true });
    const tasks: TaskManifest[] = [];

    for (const entry of entries) {
      if (!entry.isDirectory()) continue;
      const data = this.fs.readManifest(`${TASK_PREFIX}/${entry.name}/manifest`);
      if (!data) continue;

      const task = data as unknown as TaskManifest;

      if (filter?.lane !== undefined && task.lane !== filter.lane) continue;
      if (filter?.status !== undefined && task.status !== filter.status) continue;

      tasks.push(task);
    }

    return tasks;
  }

  /**
   * Move a task to a new status. This is the only status writer after
   * createTask. Throws if the task does not exist, or
   * {@link IllegalTaskTransitionError} if the move is not in
   * TASK_STATUS_TRANSITIONS.
   */
  updateTaskStatus(taskId: string, status: TaskStatus): void {
    const task = this.loadTask(taskId);
    if (!task) {
      throw new Error(`Task not found: ${taskId}`);
    }
    this.applyStatus(task, status);
    this.writeTask(task);
  }

  private applyStatus(task: TaskManifest, status: TaskStatus): void {
    if (!canTransitionTask(task.status, status)) {
      throw new IllegalTaskTransitionError(task.id, task.status, status);
    }
    task.status = status;
    task.updatedAt = new Date().toISOString();
  }

  private writeTask(task: TaskManifest): void {
    this.fs.writeManifest(`${TASK_PREFIX}/${task.id}/manifest`, task as unknown as Record<string, unknown>);
  }

  // ─── Attempt Recording ─────────────────────────────────────────

  /** Record an attempt. Stores both a manifest and a ref. */
  recordAttempt(attempt: TaskAttempt): void {
    const name = `${TASK_PREFIX}/${attempt.taskId}/attempt/${attempt.id}`;
    const existing = this.fs.readManifest(name);
    if (existing) {
      if (isDeepStrictEqual(existing, JSON.parse(JSON.stringify(attempt)))) return;
      throw new Error(`Attempt ${attempt.id} already exists for task ${attempt.taskId}`);
    }
    this.fs.writeManifest(
      name,
      attempt as unknown as Record<string, unknown>,
    );

    // Write a ref pointing to the attempt (for discoverability)
    this.fs.writeRef(`${TASK_PREFIX}/${attempt.taskId}/attempt/${attempt.id}`, {
      uri: `sinter://task/${attempt.taskId}/attempt/${attempt.id}`,
      kind: 'run',
    });

    // Increment attempt count on the task
    const task = this.loadTask(attempt.taskId);
    if (task) {
      task.attemptCount += 1;
      task.updatedAt = new Date().toISOString();
      if (task.status === 'pending') this.applyStatus(task, 'in-progress');
      this.writeTask(task);
    }
  }

  /** Load all attempts for a task, ordered by start time. */
  loadAttempts(taskId: string): TaskAttempt[] {
    const attemptsDir = join(this.fs.getProjectRoot(), '.sinter', 'manifests', TASK_PREFIX, taskId, 'attempt');
    if (!existsSync(attemptsDir)) {
      return [];
    }

    const entries = readdirSync(attemptsDir)
      .filter(f => f.endsWith('.json'));

    const attempts: TaskAttempt[] = [];
    for (const entry of entries) {
      const attemptId = entry.replace('.json', '');
      const data = this.fs.readManifest(`${TASK_PREFIX}/${taskId}/attempt/${attemptId}`);
      if (data) {
        attempts.push(data as unknown as TaskAttempt);
      }
    }

    return attempts.sort((a, b) => a.startedAt.localeCompare(b.startedAt));
  }

  // ─── Candidate Recording ───────────────────────────────────────

  /** Record a candidate. Stores code as an artifact, metadata as a manifest, and a ref for discoverability. */
  recordCandidate(candidate: TaskCandidate): void {
    // Store the candidate code as an artifact
    const artifactRef = this.fs.writeArtifact({
      kind: 'task-candidate',
      content: candidate.code,
      filename: `candidate-${candidate.id}.txt`,
      metadata: {
        taskId: candidate.taskId,
        attemptId: candidate.attemptId,
      },
    });

    // Store candidate metadata as a manifest (scores, test result)
    this.fs.writeManifest(
      `${TASK_PREFIX}/${candidate.taskId}/candidate/${candidate.id}`,
      {
        ...candidate,
        artifactUri: artifactRef.uri,
        artifactHash: artifactRef.hash,
      },
    );

    // Write a ref for discoverability
    this.fs.writeRef(`${TASK_PREFIX}/${candidate.taskId}/candidate/${candidate.id}`, artifactRef);
  }

  /** Load all candidates for a task. Reads from manifests (which contain metadata). */
  loadCandidates(taskId: string): TaskCandidate[] {
    const candidatesDir = join(this.fs.getProjectRoot(), '.sinter', 'manifests', TASK_PREFIX, taskId, 'candidate');
    if (!existsSync(candidatesDir)) {
      return [];
    }

    const entries = readdirSync(candidatesDir)
      .filter(f => f.endsWith('.json'))
      .sort();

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
          ...(typeof d.verifyStdout === 'string' ? { verifyStdout: d.verifyStdout } : {}),
          ...(typeof d.verifyStderr === 'string' ? { verifyStderr: d.verifyStderr } : {}),
        });
      }
    }

    return candidates;
  }

  // ─── Decision Recording ────────────────────────────────────────

  /** Record an acceptance or rejection decision. */
  recordDecision(decision: TaskDecision): void {
    // Refuse an acceptance the task cannot take BEFORE writing the decision,
    // so a refused move never leaves an orphan 'accepted' decision on disk.
    const task = this.loadTask(decision.taskId);
    if (!task) throw new Error(`Task not found: ${decision.taskId}`);
    if (decision.decision === 'accepted' && !canTransitionTask(task.status, 'completed')) {
      throw new IllegalTaskTransitionError(decision.taskId, task.status, 'completed');
    }

    this.fs.writeManifest(
      `${TASK_PREFIX}/${decision.taskId}/decision/${decision.id}`,
      decision as unknown as Record<string, unknown>,
    );

    // Update task status based on decision
    if (decision.decision === 'accepted') {
      this.updateTaskStatus(decision.taskId, 'completed');
    }
  }

  /** Load the latest decision for a task. */
  loadLatestDecision(taskId: string): TaskDecision | null {
    const decisionsDir = join(this.fs.getProjectRoot(), '.sinter', 'manifests', TASK_PREFIX, taskId, 'decision');
    if (!existsSync(decisionsDir)) {
      return null;
    }

    const entries = readdirSync(decisionsDir)
      .filter(f => f.endsWith('.json'));

    if (entries.length === 0) return null;

    const decisions: TaskDecision[] = [];
    for (const entry of entries) {
      const decisionId = entry.replace('.json', '');
      const data = this.fs.readManifest(`${TASK_PREFIX}/${taskId}/decision/${decisionId}`);
      if (data) {
        decisions.push(data as unknown as TaskDecision);
      }
    }

    if (decisions.length === 0) return null;

    decisions.sort((a, b) => a.decidedAt.localeCompare(b.decidedAt));
    return decisions[decisions.length - 1];
  }
}
