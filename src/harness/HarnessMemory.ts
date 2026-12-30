import { promises as fs } from 'fs';
import { homedir } from 'os';
import { basename, join } from 'path';
import { Result, ok, err } from 'neverthrow';
import { writeFileAtomic } from '../utils/atomicWrite.js';
import { acquireFileLock, quarantineCorruptFile } from '../utils/fileLock.js';
function mergeByKey<T>(
  disk: T[],
  incoming: T[],
  keyOf: (item: T) => string | undefined,
  mergeDuplicate: (diskItem: T, incomingItem: T) => T = (diskItem, incomingItem) => ({ ...diskItem, ...incomingItem }),
): T[] {
  const indexByKey = new Map<string, number>();
  const out: T[] = [];
  for (const item of disk) {
    if (!item || typeof item !== 'object' || Array.isArray(item)) continue;
    const key = keyOf(item);
    if (typeof key === 'string' && key.length > 0) {
      if (indexByKey.has(key)) {
        const idx = indexByKey.get(key)!;
        out[idx] = mergeDuplicate(out[idx], item);
        continue;
      }
      indexByKey.set(key, out.length);
    }
    out.push(item);
  }
  for (const item of incoming) {
    if (!item || typeof item !== 'object' || Array.isArray(item)) continue;
    const key = keyOf(item);
    if (typeof key === 'string' && key.length > 0 && indexByKey.has(key)) {
      const idx = indexByKey.get(key)!;
      out[idx] = mergeDuplicate(out[idx], item);
      continue;
    }
    if (typeof key === 'string' && key.length > 0) {
      indexByKey.set(key, out.length);
    }
    out.push(item);
  }
  return out;
}
function taskStatusRank(status: HarnessTask['status'] | undefined): number {
  if (status === Status.COMPLETED || status === Status.FAILED || status === Status.SKIPPED) return 2;
  if (status === Status.IN_PROGRESS) return 1;
  return 0;
}
function mergeTaskRecord(diskTask: HarnessTask, incomingTask: HarnessTask): HarnessTask {
  const diskRank = taskStatusRank(diskTask.status);
  const incRank = taskStatusRank(incomingTask.status);
  if (incRank > diskRank) return { ...diskTask, ...incomingTask };
  if (diskRank > incRank) return { ...incomingTask, ...diskTask };
  return { ...diskTask, ...incomingTask };
}
function mergeEpisodeRecord(diskEp: MemoryEpisode, incomingEp: MemoryEpisode): MemoryEpisode {
  const embedding = incomingEp.embedding && incomingEp.embedding.length > 0
    ? incomingEp.embedding
    : diskEp.embedding;
  return {
    ...diskEp,
    ...incomingEp,
    ...(embedding ? { embedding } : {}),
  };
}
function normalizePatternEntry(raw: unknown): PatternHistory | null {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
  const item = raw as Partial<PatternHistory>;
  if (typeof item.patternName !== 'string' || item.patternName.length === 0) return null;
  const fallbackIso = new Date(0).toISOString();
  const firstSeen = typeof item.firstSeen === 'string' && item.firstSeen.length > 0
    ? item.firstSeen
    : (typeof item.lastSeen === 'string' && item.lastSeen.length > 0 ? item.lastSeen : fallbackIso);
  const lastSeen = typeof item.lastSeen === 'string' && item.lastSeen.length > 0 ? item.lastSeen : firstSeen;
  const occurrences = typeof item.occurrences === 'number' && Number.isFinite(item.occurrences) && item.occurrences >= 0
    ? item.occurrences
    : 0;
  const affectedDomains = Array.isArray(item.affectedDomains)
    ? [...new Set(item.affectedDomains.filter((d): d is string => typeof d === 'string'))]
    : [];
  return {
    patternName: item.patternName,
    firstSeen,
    lastSeen,
    occurrences,
    affectedDomains,
    ...(typeof item.resolution === 'string' ? { resolution: item.resolution } : {}),
  };
}
function mergePatternHistory(
  disk: PatternHistory[],
  incoming: PatternHistory[],
  initializedFromDisk = false,
  pendingDelta?: ReadonlyMap<string, number>,
): PatternHistory[] {
  const byName = new Map<string, PatternHistory>();
  for (const rawItem of disk) {
    const item = normalizePatternEntry(rawItem);
    if (!item) continue;
    byName.set(item.patternName, item);
  }
  for (const rawItem of incoming) {
    const item = normalizePatternEntry(rawItem);
    if (!item) continue;
    const prev = byName.get(item.patternName);
    if (!prev) {
      byName.set(item.patternName, item);
      continue;
    }
    const prevFirst = Date.parse(prev.firstSeen);
    const incFirst = Date.parse(item.firstSeen);
    const prevLast = Date.parse(prev.lastSeen);
    const incLast = Date.parse(item.lastSeen);
    const delta = pendingDelta?.get(item.patternName) ?? 0;
    byName.set(item.patternName, {
      ...prev,
      firstSeen: Number.isFinite(incFirst) && (!Number.isFinite(prevFirst) || incFirst < prevFirst) ? item.firstSeen : prev.firstSeen,
      lastSeen: Number.isFinite(incLast) && (!Number.isFinite(prevLast) || incLast > prevLast) ? item.lastSeen : prev.lastSeen,
      occurrences: !initializedFromDisk ? prev.occurrences + item.occurrences : Math.max(prev.occurrences, item.occurrences - delta) + delta,
      affectedDomains: [...new Set([...prev.affectedDomains, ...item.affectedDomains])],
      resolution: item.resolution ?? prev.resolution,
    });
  }
  return [...byName.values()];
}
import { Logger } from '../utils/Logger.js';
import { Status } from '../types/status.js';
import { getGlobalEmbeddingService } from '../embeddings/EmbeddingService.js';
import { findKNearestNeighbors } from '../utils/vectors.js';
import { PersistenceError } from '../errors/PersistenceError.js';
export interface HarnessTask {
  id: string;
  type: 'M1' | 'M2' | 'M3' | 'M4' | 'M5' | 'M6' | 'M7' | 'M8' | 'M9' | 'M10' | 'M11' | 'custom';
  description: string;
  status: Status.PENDING | Status.IN_PROGRESS | Status.COMPLETED | Status.FAILED | Status.SKIPPED;
  startedAt?: string;
  completedAt?: string;
  error?: string;
  outcome?: string;
  artifacts?: string[];
}
export interface AdaptationRecord {
  id: string;
  patternName: string;
  patternSeverity: 'low' | 'medium' | 'high' | 'critical';
  fixType: 'prompt' | 'template' | 'guardrail' | 'config' | 'code' | 'manual';
  targetFile?: string;
  description: string;
  appliedAt: string;
  success: boolean;
  error?: string;
  diff?: string;
}
export interface MemoryEpisode {
  id: string;
  type: 'conversation' | 'generation' | 'feedback' | 'command';
  timestamp: string;
  domain?: string;
  prompt?: string;
  code?: string;
  score?: number;
  comment?: string;
  tags?: string[];
  embedding?: number[];
}
export interface PatternHistory { patternName: string; firstSeen: string; lastSeen: string; occurrences: number; affectedDomains: string[]; resolution?: string; }
export interface HarnessMemoryState {
  version: number;
  lastUpdated: string;
  tasks: HarnessTask[];
  adaptations: AdaptationRecord[];
  episodes: MemoryEpisode[];
  patterns: PatternHistory[];
  stats: { totalGenerations: number; totalConversations: number; totalFailures: number; totalAdaptations: number; };
}
const MEMORY_VERSION = 2;
export const MAX_EPISODE_CODE_BYTES = 64 * 1024;
export const MAX_RETAINED_EPISODES = 500;
export const MAX_RETAINED_TASKS = 1000;
export const MAX_RETAINED_ADAPTATIONS = 1000;
export const MAX_RETAINED_PATTERNS = 500;
export const EPISODE_CODE_TRUNCATION_MARKER = '\n[... episode code truncated ...]';
export function truncateEpisodeCodeForCompact(code: string | undefined): string | undefined { return truncateEpisodeCode(code); }
function truncateEpisodeCode(code: unknown): string | undefined {
  if (typeof code !== 'string' || Buffer.byteLength(code, 'utf8') <= MAX_EPISODE_CODE_BYTES) {
    return typeof code === 'string' ? code : undefined;
  }
  let bytes = 0;
  let prefix = '';
  for (const character of code) {
    const characterBytes = Buffer.byteLength(character, 'utf8');
    if (bytes + characterBytes > MAX_EPISODE_CODE_BYTES) { break; }
    prefix += character;
    bytes += characterBytes;
  }
  return prefix + EPISODE_CODE_TRUNCATION_MARKER;
}
function createDefaultState(): HarnessMemoryState {
  return {
    version: MEMORY_VERSION,
    lastUpdated: new Date().toISOString(),
    tasks: [],
    adaptations: [],
    episodes: [],
    patterns: [],
    stats: { totalGenerations: 0, totalConversations: 0, totalFailures: 0, totalAdaptations: 0, },
  };
}
export class HarnessMemory {
  private state: HarnessMemoryState;
  private memoryDir: string;
  private memoryFile: string;
  private dirty = false;
  private mutationEpoch = 0;
  private lastSaveFailed = false;
  private initializedFromDisk = false;
  private pendingStatsDelta = { totalGenerations: 0, totalConversations: 0, totalFailures: 0, totalAdaptations: 0 };
  private pendingPatternDelta = new Map<string, number>();
  private saveInterval?: NodeJS.Timeout;
  private initPromise?: Promise<void>;
  private markDirty(): void {
    this.dirty = true;
    this.mutationEpoch += 1;
  }
  constructor(memoryDir: string = join(homedir(), '.sinter', 'memory')) {
    this.memoryDir = memoryDir;
    this.memoryFile = join(this.memoryDir, 'harness-memory.json');
    this.state = createDefaultState();
  }
  get hasSaveError(): boolean { return this.lastSaveFailed; }
  async initialize(): Promise<void> {
    if (this.initPromise) return this.initPromise;
    this.initPromise = this.initializeOnce();
    try {
      await this.initPromise;
    } finally {
      this.initPromise = undefined;
    }
  }
  private async initializeOnce(): Promise<void> {
    try {
      await fs.mkdir(this.memoryDir, { recursive: true });
      try {
        const prefix = `${basename(this.memoryFile)}.tmp-`;
        const entries = await fs.readdir(this.memoryDir);
        const staleCutoffMs = Date.now() - 5 * 60 * 1000;
        await Promise.all(
          entries .filter(entry => entry.startsWith(prefix))
            .map(async (entry) => {
              const full = join(this.memoryDir, entry);
              if (typeof fs.stat === 'function') {
                const stat = await fs.stat(full).catch(() => null);
                if (stat && stat.mtimeMs < staleCutoffMs) { await fs.unlink(full).catch(() => undefined); }
              } else { await fs.unlink(full).catch(() => undefined); }
            }),
        );
      } catch (err) {
        Logger.warn('HarnessMemory', `Failed to clean temporary memory files: ${err instanceof Error ? err.message : err}`);
      }
      let content: string | undefined;
      try {
        content = await fs.readFile(this.memoryFile, 'utf-8');
      } catch (err: unknown) {
        const code = err instanceof Error ? (err as NodeJS.ErrnoException).code : undefined;
        if (code === 'ENOENT') {
          Logger.debug('HarnessMemory', 'No previous memory found, starting fresh');
          let releaseInitLock: (() => Promise<void>) | null = null;
          try {
            if (typeof fs.open === 'function' && typeof fs.link === 'function') {
              releaseInitLock = await acquireFileLock(`${this.memoryFile}.lock`, { timeoutMs: 2000, staleMs: 30_000 });
            }
            let existingRaw: string | undefined;
            let innerReadFailed = false;
            try {
              existingRaw = await fs.readFile(this.memoryFile, 'utf-8');
            } catch (reReadErr: unknown) {
              if ((reReadErr as NodeJS.ErrnoException).code !== 'ENOENT') {
                innerReadFailed = true;
                this.lastSaveFailed = true;
                this.state = createDefaultState();
                Logger.warn('HarnessMemory', `Memory file became unreadable during init (${(reReadErr as NodeJS.ErrnoException).code ?? 'error'})`);
                existingRaw = undefined;
              }
            }
            if (existingRaw !== undefined) {
              try {
                this.state = this.migrate(JSON.parse(existingRaw));
                this.initializedFromDisk = true;
                this.lastSaveFailed = false;
              } catch {
                this.lastSaveFailed = true;
                this.state = createDefaultState();
              }
            } else if (!innerReadFailed) {
              this.initializedFromDisk = true;
              this.lastSaveFailed = false;
              this.state = createDefaultState();
              const initSave = await this.save(true);
              if (initSave.isErr()) {
                Logger.warn('HarnessMemory', `Initial save failed: ${initSave.error.message}`);
              }
            }
          } catch (lockErr) {
            this.lastSaveFailed = true;
            this.state = createDefaultState();
            Logger.warn('HarnessMemory', `Could not acquire lock for initial memory save: ${lockErr instanceof Error ? lockErr.message : lockErr}`);
          } finally {
            if (releaseInitLock) await releaseInitLock().catch(() => undefined);
          }
        } else {
          this.lastSaveFailed = true;
          this.state = createDefaultState();
          Logger.warn('HarnessMemory', `Memory file temporarily unreadable (${code ?? 'error'}), refusing to quarantine or overwrite: ${err instanceof Error ? err.message : err}`);
        }
      }
      if (content !== undefined) {
        try {
          const loaded = JSON.parse(content);
          this.state = this.migrate(loaded);
          this.initializedFromDisk = true;
          this.lastSaveFailed = false;
          Logger.debug('HarnessMemory', `Loaded ${this.state.tasks.length} tasks, ${this.state.adaptations.length} adaptations, ${this.state.episodes.length} episodes`);
        } catch (err: unknown) {
          let needsInitialSave = false;
          let releaseLock: (() => Promise<void>) | null = null;
          try {
            if (typeof fs.open === 'function' && typeof fs.link === 'function') {
              releaseLock = await acquireFileLock(`${this.memoryFile}.lock`, { timeoutMs: 2000, staleMs: 30_000 });
            }
            let latestRaw: string | undefined;
            try {
              latestRaw = await fs.readFile(this.memoryFile, 'utf-8');
            } catch (readErr: unknown) {
              const readCode = readErr instanceof Error ? (readErr as NodeJS.ErrnoException).code : undefined;
              if (readCode === 'ENOENT') {
                this.initializedFromDisk = true;
                this.lastSaveFailed = false;
                this.state = createDefaultState();
                needsInitialSave = true;
              } else {
                this.lastSaveFailed = true;
                this.state = createDefaultState();
                Logger.warn('HarnessMemory', `Memory file became unreadable during quarantine (${readCode ?? 'error'}), refusing to rename`);
              }
            }
            if (latestRaw !== undefined) {
              let validLatest: HarnessMemoryState | null = null;
              try {
                validLatest = this.migrate(JSON.parse(latestRaw));
              } catch {
                validLatest = null;
              }
              if (validLatest) {
                this.state = validLatest;
                this.initializedFromDisk = true;
                this.lastSaveFailed = false;
                Logger.debug('HarnessMemory', `Memory file recovered concurrently; skipping quarantine`);
              } else {
                try {
                  const quarantinePath = await quarantineCorruptFile(this.memoryFile, '-');
                  Logger.warn('HarnessMemory', `Memory file corrupt (quarantined to ${quarantinePath}), starting fresh: ${err instanceof Error ? err.message : err}`);
                  this.initializedFromDisk = true;
                  this.lastSaveFailed = false;
                  this.state = createDefaultState();
                  needsInitialSave = true;
                } catch (renameErr) {
                  this.lastSaveFailed = true;
                  this.state = createDefaultState();
                  Logger.warn('HarnessMemory', `Failed to quarantine corrupt memory file (${renameErr instanceof Error ? renameErr.message : renameErr}); refusing to overwrite`);
                }
              }
            }
            if (needsInitialSave) {
              const initSave = await this.save(true);
              if (initSave.isErr()) {
                Logger.warn('HarnessMemory', `Initial save failed: ${initSave.error.message}`);
              }
            }
          } catch (lockErr) {
            this.lastSaveFailed = true;
            this.state = createDefaultState();
            Logger.warn('HarnessMemory', `Could not acquire lock to quarantine memory file: ${lockErr instanceof Error ? lockErr.message : lockErr}`);
          } finally {
            if (releaseLock) await releaseLock().catch(() => undefined);
          }
        }
      }
      if (this.saveInterval) { clearInterval(this.saveInterval); }
      this.saveInterval = setInterval(() => {
        if (this.dirty) {
          void this.save().then((result) => {
            if (result.isErr()) {
              Logger.warn('HarnessMemory', `Auto-save failed: ${result.error.message}`);
            }
          });
        }
      }, 30000);
      this.saveInterval.unref?.();
    } catch (err) {
      Logger.error('HarnessMemory', `Initialization failed: ${err}`);
      this.state = createDefaultState();
    }
  }
  async shutdown(): Promise<void> {
    if (this.saveInterval) { clearInterval(this.saveInterval); }
    if (this.dirty) {
      const result = await this.save();
      if (result.isErr()) {
        Logger.warn('HarnessMemory', `Final save during shutdown failed: ${result.error.message}`);
      }
    }
  }
  async save(holdsLock = false): Promise<Result<void, PersistenceError>> {
    return this.saveInternal(holdsLock, false);
  }
  private async saveInternal(holdsLock = false, replaceDisk = false): Promise<Result<void, PersistenceError>> {
    const lockFile = `${this.memoryFile}.lock`;
    let releaseLock: (() => Promise<void>) | null = null;
    try {
      this.lastSaveFailed = false;
      await fs.mkdir(this.memoryDir, { recursive: true });
      if (!holdsLock && typeof fs.open === 'function' && typeof fs.link === 'function') {
        releaseLock = await acquireFileLock(lockFile, { timeoutMs: 2000, staleMs: 30_000 });
      }
      let diskRaw: string | undefined;
      try {
        diskRaw = await fs.readFile(this.memoryFile, 'utf-8');
      } catch (readErr: unknown) {
        const readCode = readErr instanceof Error ? (readErr as NodeJS.ErrnoException).code : undefined;
        if (readCode !== 'ENOENT') {
          this.lastSaveFailed = true;
          return err(new PersistenceError('Refusing to overwrite unreadable harness memory file', { cause: readErr instanceof Error ? readErr : undefined, retryable: true }));
        }
        this.initializedFromDisk = true;
      }
      if (diskRaw !== undefined) {
        let diskState: HarnessMemoryState;
        try {
          diskState = this.migrate(JSON.parse(diskRaw));
        } catch (parseErr: unknown) {
          this.lastSaveFailed = true;
          return err(new PersistenceError('Refusing to overwrite unreadable harness memory file', { cause: parseErr instanceof Error ? parseErr : undefined, retryable: true }));
        }
        if (!replaceDisk) {
          this.state = {
            ...diskState,
            tasks: mergeByKey(diskState.tasks, this.state.tasks, t => t.id, mergeTaskRecord),
            adaptations: mergeByKey(diskState.adaptations, this.state.adaptations, a => a.id),
            patterns: mergePatternHistory(diskState.patterns, this.state.patterns, this.initializedFromDisk, this.pendingPatternDelta),
            episodes: mergeByKey(diskState.episodes, this.state.episodes, e => e.id, mergeEpisodeRecord),
            stats: !this.initializedFromDisk ? {
              totalGenerations: diskState.stats.totalGenerations + this.state.stats.totalGenerations,
              totalConversations: diskState.stats.totalConversations + this.state.stats.totalConversations,
              totalFailures: diskState.stats.totalFailures + this.state.stats.totalFailures,
              totalAdaptations: diskState.stats.totalAdaptations + this.state.stats.totalAdaptations,
            } : {
              totalGenerations: Math.max(diskState.stats.totalGenerations, this.state.stats.totalGenerations - this.pendingStatsDelta.totalGenerations) + this.pendingStatsDelta.totalGenerations,
              totalConversations: Math.max(diskState.stats.totalConversations, this.state.stats.totalConversations - this.pendingStatsDelta.totalConversations) + this.pendingStatsDelta.totalConversations,
              totalFailures: Math.max(diskState.stats.totalFailures, this.state.stats.totalFailures - this.pendingStatsDelta.totalFailures) + this.pendingStatsDelta.totalFailures,
              totalAdaptations: Math.max(diskState.stats.totalAdaptations, this.state.stats.totalAdaptations - this.pendingStatsDelta.totalAdaptations) + this.pendingStatsDelta.totalAdaptations,
            },
          };
        }
        this.initializedFromDisk = true;
      }
      this.state.tasks = this.state.tasks.slice(-MAX_RETAINED_TASKS);
      this.state.adaptations = this.state.adaptations.slice(-MAX_RETAINED_ADAPTATIONS);
      this.state.patterns = this.state.patterns .sort((a, b) => new Date(a.lastSeen).getTime() - new Date(b.lastSeen).getTime()) .slice(-MAX_RETAINED_PATTERNS);
      this.state.episodes = this.state.episodes .map(episode => ({ ...episode, code: truncateEpisodeCode(episode.code) })) .slice(-MAX_RETAINED_EPISODES);
      this.state.lastUpdated = new Date().toISOString();
      const epochAtSnapshot = this.mutationEpoch;
      const savedStatsDelta = { ...this.pendingStatsDelta };
      const savedPatternDelta = new Map(this.pendingPatternDelta);
      const serialized = JSON.stringify(this.state, null, 2);
      await writeFileAtomic(this.memoryFile, serialized);
      this.pendingStatsDelta = {
        totalGenerations: Math.max(0, this.pendingStatsDelta.totalGenerations - savedStatsDelta.totalGenerations),
        totalConversations: Math.max(0, this.pendingStatsDelta.totalConversations - savedStatsDelta.totalConversations),
        totalFailures: Math.max(0, this.pendingStatsDelta.totalFailures - savedStatsDelta.totalFailures),
        totalAdaptations: Math.max(0, this.pendingStatsDelta.totalAdaptations - savedStatsDelta.totalAdaptations),
      };
      for (const [name, count] of savedPatternDelta) {
        const remaining = (this.pendingPatternDelta.get(name) ?? 0) - count;
        if (remaining > 0) this.pendingPatternDelta.set(name, remaining);
        else this.pendingPatternDelta.delete(name);
      }
      if (this.mutationEpoch === epochAtSnapshot) {
        this.dirty = false;
      }
      return ok(undefined);
    } catch (e) {
      this.lastSaveFailed = true;
      return err(new PersistenceError('Failed to save harness memory', { cause: e instanceof Error ? e : undefined, retryable: true, }));
    } finally {
      if (releaseLock) {
        await releaseLock().catch(() => undefined);
      }
    }
  }
  private migrate(loaded: unknown): HarnessMemoryState {
    if (!loaded || typeof loaded !== 'object' || Array.isArray(loaded)) { throw new Error('HarnessMemory file root must be a JSON object'); }
    const defaults = createDefaultState();
    const data = loaded as Partial<HarnessMemoryState> & { version?: number };
    const version = !data.version || data.version < MEMORY_VERSION ? MEMORY_VERSION : data.version;
    return {
      version,
      lastUpdated: typeof data.lastUpdated === 'string' ? data.lastUpdated : defaults.lastUpdated,
      tasks: Array.isArray(data.tasks) ? data.tasks.filter(x => x !== null && typeof x === 'object' && !Array.isArray(x)) : [],
      adaptations: Array.isArray(data.adaptations) ? data.adaptations.filter(x => x !== null && typeof x === 'object' && !Array.isArray(x)) : [],
      episodes: Array.isArray(data.episodes)
        ? data.episodes
          .filter(x => x !== null && typeof x === 'object' && !Array.isArray(x))
          .map((ep) => {
            const { code, ...rest } = ep as MemoryEpisode & { code?: unknown };
            return typeof code === 'string' ? { ...rest, code } : rest;
          })
        : [],
      patterns: Array.isArray(data.patterns) ? data.patterns.map(normalizePatternEntry).filter((p): p is PatternHistory => p !== null) : [],
      stats: data.stats && typeof data.stats === 'object' && !Array.isArray(data.stats)
        ? {
            totalGenerations: Number.isFinite(data.stats.totalGenerations) ? data.stats.totalGenerations : 0,
            totalConversations: Number.isFinite(data.stats.totalConversations) ? data.stats.totalConversations : 0,
            totalFailures: Number.isFinite(data.stats.totalFailures) ? data.stats.totalFailures : 0,
            totalAdaptations: Number.isFinite(data.stats.totalAdaptations) ? data.stats.totalAdaptations : 0,
          }
        : defaults.stats,
    };
  }
  startTask(task: Omit<HarnessTask, 'id' | 'status' | 'startedAt'>): string {
    const id = `task_${Date.now()}_${Math.random().toString(36).substr(2, 9)}`;
    const newTask: HarnessTask = { ...task, id, status: Status.IN_PROGRESS, startedAt: new Date().toISOString(), };
    this.state.tasks.push(newTask);
    this.markDirty();
    return id;
  }
  completeTask(id: string, outcome: { status: HarnessTask['status']; error?: string; outcome?: string; artifacts?: string[] }): void {
    const task = this.state.tasks.find(t => t.id === id);
    if (task) {
      task.status = outcome.status;
      task.completedAt = new Date().toISOString();
      if (outcome.error) task.error = outcome.error;
      if (outcome.outcome) task.outcome = outcome.outcome;
      if (outcome.artifacts) task.artifacts = outcome.artifacts;
      if (outcome.status === Status.FAILED) { this.state.stats.totalFailures++; this.pendingStatsDelta.totalFailures++; }
      this.markDirty();
    }
  }
  getTasks(): HarnessTask[] { return [...this.state.tasks]; }
  getPendingTasks(): HarnessTask[] { return this.state.tasks.filter(t => t.status === Status.PENDING); }
  getIncompleteTasks(): HarnessTask[] { return this.state.tasks.filter(t => t.status === Status.PENDING || t.status === Status.IN_PROGRESS); }
  getTasksByType(type: HarnessTask['type']): HarnessTask[] { return this.state.tasks.filter(t => t.type === type); }
  recordAdaptation(adaptation: Omit<AdaptationRecord, 'id' | 'appliedAt'>): string {
    const id = `adapt_${Date.now()}_${Math.random().toString(36).substr(2, 9)}`;
    const record: AdaptationRecord = { ...adaptation, id, appliedAt: new Date().toISOString(), };
    this.state.adaptations.push(record);
    this.state.stats.totalAdaptations++;
    this.pendingStatsDelta.totalAdaptations++;
    if (!adaptation.success) { this.state.stats.totalFailures++; this.pendingStatsDelta.totalFailures++; }
    this.markDirty();
    return id;
  }
  getAdaptations(): AdaptationRecord[] { return [...this.state.adaptations]; }
  getSuccessfulAdaptations(): AdaptationRecord[] { return this.state.adaptations.filter(a => a.success); }
  getAdaptationsForPattern(patternName: string): AdaptationRecord[] { return this.state.adaptations.filter(a => a.patternName === patternName); }
  recordEpisode(episode: Omit<MemoryEpisode, 'id' | 'timestamp'>): string {
    const id = `ep_${Date.now()}_${Math.random().toString(36).substr(2, 9)}`;
    const record: MemoryEpisode = { ...episode, code: truncateEpisodeCode(episode.code), id, timestamp: new Date().toISOString(), };
    this.state.episodes.push(record);
    if (episode.type === 'generation') { this.state.stats.totalGenerations++; this.pendingStatsDelta.totalGenerations++; } else if (episode.type === 'conversation') { this.state.stats.totalConversations++; this.pendingStatsDelta.totalConversations++; }
    this.markDirty();
    return id;
  }
  getRecentEpisodes(limit: number = 50): MemoryEpisode[] { return [...this.state.episodes] .sort((a, b) => new Date(b.timestamp).getTime() - new Date(a.timestamp).getTime()) .slice(0, limit); }
  getEpisodesByType(type: MemoryEpisode['type']): MemoryEpisode[] { return this.state.episodes.filter(e => e.type === type); }
  getEpisodesByDomain(domain: string): MemoryEpisode[] { return this.state.episodes.filter(e => e.domain === domain); }
  async getRelevantEpisodes(query: string, k: number = 5): Promise<MemoryEpisode[]> {
    const episodes = this.state.episodes.filter(e => e.prompt && e.prompt.length > 0);
    if (episodes.length === 0) { return []; }
    if (episodes.length <= k) { return episodes; }
    try {
      const embeddingService = getGlobalEmbeddingService();
      await embeddingService.initialize();
      const queryResult = await embeddingService.embed(query);
      const queryVec = queryResult.vector;
      const unembedded = episodes.filter(e => !e.embedding);
      if (unembedded.length > 0) {
        const toEmbed = unembedded.slice(-100);
        for (const episode of toEmbed) {
          if (episode.prompt) {
            const result = await embeddingService.embed(episode.prompt);
            episode.embedding = result.vector;
          }
        }
        this.markDirty();
      }
      const embedded: Array<{ episode: MemoryEpisode; vector: number[] }> = [];
      for (const ep of episodes) {
        if (ep.embedding) { embedded.push({ episode: ep, vector: ep.embedding }); }
      }
      if (embedded.length === 0) { return this.getRecentEpisodes(k); }
      const vectors = embedded.map(e => e.vector);
      const neighborIndices = findKNearestNeighbors(queryVec, vectors, k);
      return neighborIndices.map(idx => embedded[idx].episode);
    } catch (error) {
      Logger.warn('HarnessMemory', `Semantic retrieval failed, using chronological fallback: ${error}`);
      return this.getRecentEpisodes(k);
    }
  }
  async getRelevantEpisodesByDomain(
    query: string, domain: string, k: number = 5,
  ): Promise<MemoryEpisode[]> {
    const domainEpisodes = this.getEpisodesByDomain(domain).filter(e => e.prompt && e.prompt.length > 0);
    if (domainEpisodes.length <= k) { return domainEpisodes; }
    try {
      const embeddingService = getGlobalEmbeddingService();
      await embeddingService.initialize();
      const queryResult = await embeddingService.embed(query);
      const queryVec = queryResult.vector;
      const unembedded = domainEpisodes.filter(e => !e.embedding);
      if (unembedded.length > 0) {
        for (const episode of unembedded.slice(-50)) {
          if (episode.prompt) {
            const result = await embeddingService.embed(episode.prompt);
            episode.embedding = result.vector;
          }
        }
        this.markDirty();
      }
      const embedded: Array<{ episode: MemoryEpisode; vector: number[] }> = [];
      for (const ep of domainEpisodes) {
        if (ep.embedding) { embedded.push({ episode: ep, vector: ep.embedding }); }
      }
      if (embedded.length === 0) { return domainEpisodes.slice(-k); }
      const vectors = embedded.map(e => e.vector);
      const neighborIndices = findKNearestNeighbors(queryVec, vectors, k);
      return neighborIndices.map(idx => embedded[idx].episode);
    } catch (err) {
      Logger.warn('HarnessMemory', 'Embedding similarity failed, falling back to chronological order:', err);
      return domainEpisodes.slice(-k);
    }
  }
  recordPatternOccurrence(patternName: string, domain: string): void {
    const existing = this.state.patterns.find(p => p.patternName === patternName);
    if (existing) {
      existing.lastSeen = new Date().toISOString();
      existing.occurrences++;
      if (!existing.affectedDomains.includes(domain)) { existing.affectedDomains.push(domain); }
    } else {
      this.state.patterns.push({ patternName, firstSeen: new Date().toISOString(), lastSeen: new Date().toISOString(), occurrences: 1, affectedDomains: [domain], });
    }
    this.pendingPatternDelta.set(patternName, (this.pendingPatternDelta.get(patternName) ?? 0) + 1);
    this.markDirty();
  }
  getPatternHistory(): PatternHistory[] { return [...this.state.patterns]; }
  getFrequentPatterns(minOccurrences: number = 3): PatternHistory[] { return this.state.patterns .filter(p => p.occurrences >= minOccurrences) .sort((a, b) => b.occurrences - a.occurrences); }
  getStats(): HarnessMemoryState['stats'] { return { ...this.state.stats }; }
  getStatus(): {
    initialized: boolean;
    tasksTotal: number;
    tasksPending: number;
    tasksInProgress: number;
    tasksCompleted: number;
    adaptationsTotal: number;
    adaptationsSuccessful: number;
    episodesTotal: number;
    patternsTracked: number;
    lastUpdated: string;
  } {
    return {
      initialized: true,
      tasksTotal: this.state.tasks.length,
      tasksPending: this.state.tasks.filter(t => t.status === Status.PENDING).length,
      tasksInProgress: this.state.tasks.filter(t => t.status === Status.IN_PROGRESS).length,
      tasksCompleted: this.state.tasks.filter(t => t.status === Status.COMPLETED).length,
      adaptationsTotal: this.state.adaptations.length,
      adaptationsSuccessful: this.state.adaptations.filter(a => a.success).length,
      episodesTotal: this.state.episodes.length,
      patternsTracked: this.state.patterns.length,
      lastUpdated: this.state.lastUpdated,
    };
  }
  getState(): HarnessMemoryState { return JSON.parse(JSON.stringify(this.state)); }
  async clear(): Promise<Result<void, PersistenceError>> {
    const prevState = structuredClone(this.state);
    const prevDelta = { ...this.pendingStatsDelta };
    const prevPatternDelta = new Map(this.pendingPatternDelta);
    const prevDirty = this.dirty;
    this.state = createDefaultState();
    this.pendingStatsDelta = { totalGenerations: 0, totalConversations: 0, totalFailures: 0, totalAdaptations: 0 };
    this.pendingPatternDelta.clear();
    this.markDirty();
    try {
      const res = await this.saveInternal(false, true);
      if (res.isErr()) {
        this.state = prevState;
        this.pendingStatsDelta = prevDelta;
        this.pendingPatternDelta = prevPatternDelta;
        this.dirty = prevDirty;
      }
      return res;
    } catch (err) {
      this.state = prevState;
      this.pendingStatsDelta = prevDelta;
      this.pendingPatternDelta = prevPatternDelta;
      this.dirty = prevDirty;
      throw err;
    }
  }
}
export const harnessMemory = new HarnessMemory();
