import { randomUUID } from 'node:crypto';
import fs from 'fs';
import os from 'node:os';
import path from 'path';
import { Logger } from '../utils/Logger.js';
import { isEnoent } from '../utils/errors.js';
import { canonicalStorePath, quarantineCorruptFileSync, withFileLockSync } from '../utils/fileLock.js';
import type { CompositionDreamPlan, CompositionDreamRecord, DreamFailureRecord, } from './CompositionDreamTypes.js';
import type { DomainType } from '../composition/types.js';
export type DreamStrategy = | 'elite-x-elite' | 'elite-x-compost' | 'distant-niche-x-distant' | 'cross-modal';
export type DreamTaskKind = 'artifact' | 'composition';
export const DREAM_TASK_STATUSES = ['queued', 'running', 'completed', 'failed'] as const;
export type DreamTaskStatus = (typeof DREAM_TASK_STATUSES)[number];
export const DREAM_TASK_TRANSITIONS: Readonly<Record<DreamTaskStatus, readonly DreamTaskStatus[]>> = { queued: ['running'], running: ['completed', 'failed', 'queued'], completed: [], failed: [], };
export function isDreamTaskStatus(value: unknown): value is DreamTaskStatus { return typeof value === 'string' && (DREAM_TASK_STATUSES as readonly string[]).includes(value); }
export function isTerminalDreamTaskStatus(status: DreamTaskStatus): boolean { return DREAM_TASK_TRANSITIONS[status].length === 0; }
export class IllegalDreamTaskTransitionError extends Error {
  constructor(readonly taskId: string, readonly from: unknown, readonly to: DreamTaskStatus) {
    super(`Illegal dream task transition for ${taskId}: ${String(from)} -> ${to}`);
    this.name = 'IllegalDreamTaskTransitionError';
  }
}
export function transitionDreamTask(
  task: DreamTask, to: DreamTaskStatus, now: string = new Date().toISOString(),
): DreamTask {
  const from = task.status;
  if (!isDreamTaskStatus(from) || !DREAM_TASK_TRANSITIONS[from].includes(to)) { throw new IllegalDreamTaskTransitionError(task.id, from, to); }
  task.status = to;
  if (to === 'running') task.startedAt = now;
  if (isTerminalDreamTaskStatus(to)) task.completedAt = now;
  return task;
}
export interface DreamTask {
  id: string;
  kind: DreamTaskKind;
  strategy: DreamStrategy;
  sources: Array<{ id: string; descriptor: number[]; quality: number; artifact?: { domain: DomainType; prompt: string; code: string }; }>;
  priority: number;
  status: DreamTaskStatus;
  result?: { candidateDescriptor: number[]; parentIds: string[]; composition?: CompositionDreamRecord; failure?: DreamFailureRecord; };
  compositionPlan?: CompositionDreamPlan;
  enqueuedAt: string;
  startedAt?: string;
  completedAt?: string;
  ownerPid?: number;
  ownerId?: string;
}
const liveClaimsByScope = new Map<string, Set<string>>();
function markLiveClaim(scope: string, ownerId: string, taskId: string): void {
  let claims = liveClaimsByScope.get(scope);
  if (!claims) {
    claims = new Set<string>();
    liveClaimsByScope.set(scope, claims);
  }
  claims.add(`${ownerId}:${taskId}`);
}
function clearLiveClaim(scope: string, ownerId: string, taskId: string): void {
  const claims = liveClaimsByScope.get(scope);
  if (!claims) return;
  claims.delete(`${ownerId}:${taskId}`);
  if (claims.size === 0) liveClaimsByScope.delete(scope);
}
function hasLiveClaim(scope: string, ownerId: string | undefined, taskId: string): boolean {
  if (!ownerId) return false;
  return liveClaimsByScope.get(scope)?.has(`${ownerId}:${taskId}`) ?? false;
}
function isPidAlive(pid: number): boolean {
  if (!Number.isSafeInteger(pid) || pid <= 0) return false;
  try {
    process.kill(pid, 0);
    return true;
  } catch (error) {
    return (error as NodeJS.ErrnoException).code === 'EPERM';
  }
}
export interface DreamQueueConfig { maxConcurrent?: number; maxQueueSize?: number; persistPath?: string; }
const DEFAULT_MAX_CONCURRENT = 3;
const MIN_MEM_PER_DREAM_WORKER_BYTES = 1.5 * 1024 ** 3;
const DEFAULT_MAX_QUEUE = 50;
const STALE_QUEUED_TASK_MS = 14 * 24 * 60 * 60 * 1000;
export function defaultDreamMaxConcurrent(freeMemBytes: number = os.freemem()): number {
  if (!Number.isFinite(freeMemBytes) || freeMemBytes <= 0) return 1;
  return Math.max(1, Math.min(DEFAULT_MAX_CONCURRENT, Math.floor(freeMemBytes / MIN_MEM_PER_DREAM_WORKER_BYTES)));
}
export class DreamQueue {
  private readonly queue: DreamTask[] = [];
  private readonly maxConcurrent: number;
  private readonly maxQueueSize: number;
  private readonly persistPath?: string;
  private readonly instanceId = randomUUID();
  private readonly queueScope: string;
  private taskIdCounter = 0;
  private unquarantinedCorrupt = false;
  constructor(config: DreamQueueConfig = {}) {
    this.maxConcurrent = config.maxConcurrent ?? defaultDreamMaxConcurrent();
    this.maxQueueSize = config.maxQueueSize ?? DEFAULT_MAX_QUEUE;
    this.persistPath = config.persistPath;
    this.queueScope = this.persistPath ? canonicalStorePath(this.persistPath) : `mem:${this.instanceId}`;
    if (this.persistPath) this.loadFromDisk(this.persistPath);
  }
  private withPersistLock<T>(fn: () => T): T {
    if (!this.persistPath) return fn();
    fs.mkdirSync(path.dirname(this.persistPath), { recursive: true });
    return withFileLockSync(`${this.persistPath}.lock`, fn);
  }
  private applyParsedTasks(tasks: DreamTask[]): void {
    const nextQueue: DreamTask[] = [];
    for (const task of tasks) {
      task.kind ??= 'artifact';
      if (!isDreamTaskStatus(task.status)) {
        task.status = 'failed';
        task.completedAt ??= new Date().toISOString();
      }
      const ownerAlive = task.ownerPid === process.pid
        ? hasLiveClaim(this.queueScope, task.ownerId, task.id)
        : (typeof task.ownerPid === 'number' && isPidAlive(task.ownerPid));
      if (task.status === 'running' && !ownerAlive) {
        delete task.ownerPid;
        delete task.ownerId;
        transitionDreamTask(task, 'queued');
      }
      nextQueue.push(task);
      const idNum = Number(/^dream-(\d+)-/.exec(task.id)?.[1] ?? 0);
      if (idNum > this.taskIdCounter) this.taskIdCounter = idNum;
    }
    nextQueue.sort((a, b) => b.priority - a.priority);
    this.queue.splice(0, this.queue.length, ...nextQueue);
  }
  private loadFromDisk(persistPath: string, replace = false, strict = false, holdsLock = false): void {
    let raw: string;
    try {
      raw = fs.readFileSync(persistPath, 'utf-8');
    } catch (readErr) {
      const code = (readErr as NodeJS.ErrnoException | null)?.code;
      if (isEnoent(readErr) || code === 'ENOTDIR') {
        this.unquarantinedCorrupt = false;
        if (replace) this.queue.length = 0;
        return;
      }
      Logger.warn('DreamQueue', `could not read queue ${persistPath}:`, readErr);
      if (strict) throw readErr;
      return;
    }
    let tasks: DreamTask[];
    try {
      const data = JSON.parse(raw) as { tasks?: unknown };
      if (!Array.isArray(data.tasks)) throw new Error('missing tasks array');
      tasks = (data.tasks as DreamTask[]).filter(t => t && typeof t.id === 'string' && Array.isArray(t.sources) && typeof t.priority === 'number',);
    } catch {
      const quarantineUnderLock = (): void => {
        let latestRaw: string;
        const realPersistPath = canonicalStorePath(persistPath);
        try {
          latestRaw = fs.readFileSync(realPersistPath, 'utf-8');
        } catch (readErr) {
          const code = (readErr as NodeJS.ErrnoException | null)?.code;
          if (isEnoent(readErr) || code === 'ENOTDIR') {
            this.unquarantinedCorrupt = false;
            if (replace) this.queue.length = 0;
            return;
          }
          Logger.warn('DreamQueue', `could not re-read corrupt queue ${persistPath}:`, readErr);
          if (strict) throw readErr;
          return;
        }
        try {
          const latestData = JSON.parse(latestRaw) as { tasks?: unknown };
          if (!Array.isArray(latestData.tasks)) throw new Error('missing tasks array');
          const latestTasks = (latestData.tasks as DreamTask[]).filter(t => t && typeof t.id === 'string' && Array.isArray(t.sources) && typeof t.priority === 'number',);
          this.unquarantinedCorrupt = false;
          this.applyParsedTasks(latestTasks);
          return;
        } catch {
          try {
            quarantineCorruptFileSync(persistPath, '-');
            this.unquarantinedCorrupt = false;
          } catch (renameErr) {
            if (isEnoent(renameErr)) {
              this.unquarantinedCorrupt = false;
            } else {
              this.unquarantinedCorrupt = true;
              Logger.warn('DreamQueue', `could not quarantine corrupt queue ${persistPath}:`, renameErr);
              if (strict) throw renameErr;
            }
          }
          if (replace) this.queue.length = 0;
        }
      };
      if (holdsLock) {
        quarantineUnderLock();
        return;
      }
      try {
        fs.mkdirSync(path.dirname(persistPath), { recursive: true });
        withFileLockSync(`${persistPath}.lock`, quarantineUnderLock, { timeoutMs: 1_500 });
      } catch (lockErr) {
        Logger.warn('DreamQueue', `could not lock corrupt queue ${persistPath} for quarantine:`, lockErr);
        if (replace) this.queue.length = 0;
        if (strict) throw lockErr;
      }
      return;
    }
    this.unquarantinedCorrupt = false;
    this.applyParsedTasks(tasks);
  }
  private persist(throwOnError = false): void {
    if (!this.persistPath) return;
    let writeTarget = this.persistPath;
    try {
      if (fs.lstatSync(this.persistPath).isSymbolicLink()) {
        writeTarget = canonicalStorePath(this.persistPath);
      }
    } catch { /* absent or regular file */ }
    const tmpPath = `${writeTarget}.tmp-${process.pid}-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
    try {
      let existingRaw: string | undefined;
      try {
        existingRaw = fs.readFileSync(writeTarget, 'utf-8');
      } catch (readErr) {
        if (isEnoent(readErr)) {
          this.unquarantinedCorrupt = false;
        } else {
          throw readErr;
        }
      }
      if (existingRaw !== undefined) {
        try {
          const data = JSON.parse(existingRaw) as { tasks?: unknown };
          if (!data || typeof data !== 'object' || !Array.isArray(data.tasks)) {
            throw new Error('missing tasks array');
          }
          this.unquarantinedCorrupt = false;
        } catch {
          this.unquarantinedCorrupt = true;
          throw new Error(`Refusing to overwrite unquarantined corrupt queue: ${writeTarget}`);
        }
      } else if (this.unquarantinedCorrupt) {
        this.unquarantinedCorrupt = false;
      }
      fs.mkdirSync(path.dirname(writeTarget), { recursive: true });
      fs.writeFileSync(tmpPath, JSON.stringify({ version: 1, tasks: this.queue }, null, 2), 'utf-8');
      fs.renameSync(tmpPath, writeTarget);
    } catch (err) {
      try { fs.rmSync(tmpPath, { force: true }); } catch { /* ignore */ }
      Logger.warn('DreamQueue', `queue persistence failed: ${this.persistPath}:`, err);
      if (throwOnError) throw err;
    }
  }
  enqueue(
    strategy: DreamStrategy, sources: DreamTask['sources'], priority: number,
  ): string | undefined { return this.admit({ kind: 'artifact', strategy, sources, priority }); }
  enqueueComposition(
    plan: CompositionDreamPlan, sources: DreamTask['sources'], priority: number,
  ): string | undefined { return this.admit({ kind: 'composition', strategy: 'cross-modal', sources, priority, compositionPlan: plan, }); }
  private tryWithPersistLock<T>(fn: () => T): { ok: true; value: T } | { ok: false } {
    try {
      return { ok: true, value: this.withPersistLock(fn) };
    } catch (err) {
      Logger.warn('DreamQueue', `queue persistence failed: ${this.persistPath}:`, err);
      return { ok: false };
    }
  }
  private admit(
    fields: Omit<DreamTask, 'id' | 'status' | 'enqueuedAt'>,
  ): string | undefined {
    const locked = this.tryWithPersistLock(() => {
      if (this.persistPath) {
        try { this.loadFromDisk(this.persistPath, true, true, true); } catch { return undefined; }
      }
      const snapshot = [...this.queue];
      this.pruneUnlocked();
      if (this.queue.length >= this.maxQueueSize && !this.evictStaleQueuedTask()) { return undefined; }
      const id = `dream-${++this.taskIdCounter}-${Date.now()}`;
      const { compositionPlan, ...rest } = fields;
      this.queue.push({ id, ...rest, status: 'queued', ...(compositionPlan ? { compositionPlan } : {}), enqueuedAt: new Date().toISOString(), });
      this.queue.sort((a, b) => b.priority - a.priority);
      try {
        this.persist(true);
      } catch {
        this.queue.splice(0, this.queue.length, ...snapshot);
        return undefined;
      }
      return id;
    });
    return locked.ok ? locked.value : undefined;
  }
  private evictStaleQueuedTask(): boolean {
    const cutoff = Date.now() - STALE_QUEUED_TASK_MS;
    const parsedTime = (iso: string): number => {
      const t = Date.parse(iso);
      return Number.isFinite(t) ? t : 0;
    };
    const stale = this.queue.filter(task => task.status === 'queued' && parsedTime(task.enqueuedAt) < cutoff)
      .sort((a, b) =>
        a.priority - b.priority || parsedTime(a.enqueuedAt) - parsedTime(b.enqueuedAt)
      )[0];
    if (!stale) return false;
    this.queue.splice(this.queue.indexOf(stale), 1);
    return true;
  }
  private runningCount(): number { return this.queue.reduce((n, task) => n + (task.status === 'running' ? 1 : 0), 0); }
  dequeue(kind: DreamTaskKind = 'artifact'): DreamTask | undefined { return this.claim(t => t.status === 'queued' && t.kind === kind); }
  dequeueExact(taskId: string): DreamTask | undefined { return this.claim(t => t.id === taskId && t.status === 'queued'); }
  private claim(match: (task: DreamTask) => boolean): DreamTask | undefined {
    const locked = this.tryWithPersistLock(() => {
      if (this.persistPath) {
        try { this.loadFromDisk(this.persistPath, true, true, true); } catch { return undefined; }
      }
      if (this.runningCount() >= this.maxConcurrent) return undefined;
      const task = this.queue.find(match);
      if (!task) return undefined;
      const prevStatus = task.status;
      const prevStartedAt = task.startedAt;
      const prevOwnerPid = task.ownerPid;
      const prevOwnerId = task.ownerId;
      transitionDreamTask(task, 'running');
      task.ownerPid = process.pid;
      task.ownerId = this.instanceId;
      try {
        this.persist(true);
      } catch {
        task.status = prevStatus;
        task.startedAt = prevStartedAt;
        task.ownerPid = prevOwnerPid;
        task.ownerId = prevOwnerId;
        return undefined;
      }
      markLiveClaim(this.queueScope, this.instanceId, task.id);
      return task;
    });
    return locked.ok ? locked.value : undefined;
  }
  abandonClaim(taskId: string): void {
    const resetTaskInMemory = (): boolean => {
      const task = this.queue.find(t => t.id === taskId);
      if (!task || task.status !== 'running') return false;
      if (task.ownerId !== undefined && task.ownerId !== this.instanceId) return false;
      if (task.ownerPid !== undefined && task.ownerPid !== process.pid) return false;
      delete task.ownerPid;
      delete task.ownerId;
      delete task.startedAt;
      transitionDreamTask(task, 'queued');
      return true;
    };
    try {
      if (this.persistPath) {
        try {
          this.withPersistLock(() => {
            let loaded = true;
            try { this.loadFromDisk(this.persistPath!, true, true, true); } catch { loaded = false; }
            if (resetTaskInMemory() && loaded) {
              try { this.persist(true); } catch { /* best-effort persisted requeue under lock */ }
            }
          });
        } catch {
          // Never persist outside the file lock on lock acquisition failure.
          resetTaskInMemory();
        }
      } else {
        resetTaskInMemory();
      }
    } finally {
      clearLiveClaim(this.queueScope, this.instanceId, taskId);
    }
  }
  complete(taskId: string, result: DreamTask['result']): boolean { return this.finish(taskId, 'completed', result); }
  fail(taskId: string, result?: DreamTask['result']): boolean { return this.finish(taskId, 'failed', result); }
  private finish(
    taskId: string, to: 'completed' | 'failed', result: DreamTask['result'],
  ): boolean {
    const locked = this.tryWithPersistLock(() => {
      if (this.persistPath) {
        try { this.loadFromDisk(this.persistPath, true, true, true); } catch { return false; }
      }
      const task = this.queue.find(t => t.id === taskId);
      if (!task || task.status !== 'running') return false;
      if (task.ownerPid !== undefined && task.ownerPid !== process.pid) return false;
      if (task.ownerId !== undefined && task.ownerId !== this.instanceId) return false;
      const prevStatus = task.status;
      const prevCompletedAt = task.completedAt;
      const prevResult = task.result;
      const prevOwnerPid = task.ownerPid;
      const prevOwnerId = task.ownerId;
      transitionDreamTask(task, to);
      task.result = result;
      delete task.ownerPid;
      delete task.ownerId;
      try {
        this.persist(true);
      } catch {
        task.status = prevStatus;
        task.completedAt = prevCompletedAt;
        task.result = prevResult;
        task.ownerPid = prevOwnerPid;
        task.ownerId = prevOwnerId;
        return false;
      }
      clearLiveClaim(this.queueScope, this.instanceId, taskId);
      return true;
    });
    return locked.ok ? locked.value : false;
  }
  getStatus(): Record<DreamTaskStatus, number> {
    const counts = Object.fromEntries(DREAM_TASK_STATUSES.map(s => [s, 0])) as Record<DreamTaskStatus, number>;
    for (const task of this.queue) counts[task.status]++;
    return counts;
  }
  getTasks(status?: DreamTaskStatus): DreamTask[] {
    if (status) return this.queue.filter(t => t.status === status);
    return [...this.queue];
  }
  prune(): number {
    const locked = this.tryWithPersistLock(() => {
      const snapshot = [...this.queue];
      try {
        if (this.persistPath) this.loadFromDisk(this.persistPath, true, true, true);
        const removed = this.pruneUnlocked();
        if (removed > 0 || (this.persistPath && !fs.existsSync(this.persistPath))) this.persist(true);
        return removed;
      } catch {
        this.queue.splice(0, this.queue.length, ...snapshot);
        return 0;
      }
    });
    return locked.ok ? locked.value : 0;
  }
  private pruneUnlocked(): number {
    const before = this.queue.length;
    const prunable = this.queue.filter(t => isTerminalDreamTaskStatus(t.status));
    for (const t of prunable) {
      const idx = this.queue.indexOf(t);
      if (idx >= 0) this.queue.splice(idx, 1);
    }
    return before - this.queue.length;
  }
}
