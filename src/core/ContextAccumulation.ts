export interface IterationContext {
  iteration: number;
  prompt: string;
  usedPrompt: string;
  code: string;
  evaluation: { score: number; issues: string[]; [key: string]: unknown };
  timestamp: string;
  maxIterations?: number;
  stageTimings?: Array<{ label: 'Generate' | 'Evaluate'; durationMs: number }>;
}
export type State = IterationContext;
import fs from 'fs';
import path from 'path';
import { AsyncLocalStorage } from 'async_hooks';
import { safeJsonParse, PersistedLoopStateSchema } from '../security/JsonSchemas.js';
import { ensureDir } from '../utils/fs.js';
import { Logger } from '../utils/Logger.js';
import { Result, ok, err } from 'neverthrow';
import { PersistenceError } from '../errors/PersistenceError.js';
export interface PersistedLoopState { bestFitness: number; iterationsSinceLastImprovement: number; budgetUsed: number; totalIterations: number; savedAt: string; }
const contextStorage = new AsyncLocalStorage<ContextAccumulation>();
export class ContextAccumulation {
  private history: State[] = [];
  private static readonly MAX_HISTORY_SIZE = 50;
  private static readonly defaultInstance = new ContextAccumulation();
  private static getCurrentInstance(): ContextAccumulation {
    const existing = contextStorage.getStore();
    if (existing) { return existing; }
    return ContextAccumulation.defaultInstance;
  }
  static async runWithContext<T>(fn: () => Promise<T>): Promise<T> {
    const context = new ContextAccumulation();
    return contextStorage.run(context, fn);
  }
  save(state: State): void {
    this.history.push(state);
    if (this.history.length > ContextAccumulation.MAX_HISTORY_SIZE) { this.history = this.history.slice(-ContextAccumulation.MAX_HISTORY_SIZE); }
  }
  load(): State | null {
    if (this.history.length === 0) { return null; }
    const mostRecent = this.history[this.history.length - 1];
    return structuredClone(mostRecent);
  }
  getHistory(): State[] { return this.history.map(state => structuredClone(state)); }
  clear(): void { this.history = []; }
  saveState(filePath: string, state: PersistedLoopState): void {
    try {
      const data = JSON.stringify(state, null, 2);
      ensureDir(path.dirname(filePath));
      fs.writeFileSync(filePath, data, 'utf-8');
    } catch (error) {
      const message = error instanceof Error ? error.message : 'Unknown error';
      throw new Error(`Failed to save loop state: ${message}`);
    }
  }
  loadState(filePath: string): Result<PersistedLoopState, PersistenceError> {
    if (!fs.existsSync(filePath)) { return err(new PersistenceError('Loop state file does not exist', { retryable: false })); }
    try {
      const raw = fs.readFileSync(filePath, 'utf-8');
      const parsed = safeJsonParse(raw, PersistedLoopStateSchema, 'ContextAccumulation');
      if (!parsed) { return err(new PersistenceError('Loop state file contains invalid JSON', { retryable: false })); }
      return ok(parsed);
    } catch (error) {
      Logger.warn('ContextAccumulation', 'Failed to load loop state:', error);
      return err(new PersistenceError('Failed to load loop state', { cause: error instanceof Error ? error : new Error(String(error)), retryable: true, }));
    }
  }
  static save(state: State): void { ContextAccumulation.getCurrentInstance().save(state); }
  static load(): State | null { return ContextAccumulation.getCurrentInstance().load(); }
  static getHistory(): State[] { return ContextAccumulation.getCurrentInstance().getHistory(); }
  static clear(): void { ContextAccumulation.getCurrentInstance().clear(); }
}
