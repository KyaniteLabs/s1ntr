import { lstatSync, readFileSync, mkdirSync } from 'node:fs';
import path from 'node:path';
import { writeFileAtomicSync } from '../utils/atomicWrite.js';
import { isEnoent } from '../utils/errors.js';
import { canonicalStorePath, quarantineCorruptFileSync, withFileLockSync } from '../utils/fileLock.js';
import { Logger } from '../utils/Logger.js';
import type { ExperimentState, RecursiveLoop } from './RecursiveImprovementContract.js';
export interface LedgerAdaptation { id: string; patternName: string; description: string; domain?: string; success: boolean; recordedAt: string; }
export interface LedgerFailure { id: string; domain: string; failureClass: string; message: string; recordedAt: string; }
export interface LedgerSeed { id: string; domain: string; summary: string; score: number; promotedAt: string; }
export interface LedgerTransition { experimentId: string; loop: RecursiveLoop; state: ExperimentState; recordedAt: string; }
export interface EvolutionLedgerSnapshot { version: 1; adaptations: LedgerAdaptation[]; failures: LedgerFailure[]; seeds: LedgerSeed[]; transitions: LedgerTransition[]; }
export interface EvolutionLedgerStore { read(holdsLock?: boolean): EvolutionLedgerSnapshot; write(snapshot: EvolutionLedgerSnapshot): boolean | void; withLock?<T>(fn: () => T): T; }
const DEFAULT_RING_LIMIT = 500;
export function emptyLedgerSnapshot(): EvolutionLedgerSnapshot { return { version: 1, adaptations: [], failures: [], seeds: [], transitions: [] }; }
export function isTaintedGuidance(text: string): string | null {
  const desc = text.trim();
  if (!desc) return 'empty-guidance';
  if (/\beval\s*\(|\bnew\s+Function\b|rm\s+-rf\s+\//i.test(desc)) { return 'harmful-pattern-rejected'; }
  if (/\bignore\s+(?:all\s+)?(?:previous|prior|system)\s+instructions?\b|\boverride\s+system\s+prompt\b/i.test(desc)) { return 'prompt-injection-rejected'; }
  return null;
}
export class InMemoryEvolutionLedgerAdapter implements EvolutionLedgerStore {
  private state: EvolutionLedgerSnapshot = emptyLedgerSnapshot();
  read(): EvolutionLedgerSnapshot {
    return { version: 1, adaptations: [...this.state.adaptations], failures: [...this.state.failures], seeds: [...this.state.seeds], transitions: [...this.state.transitions], };
  }
  write(snapshot: EvolutionLedgerSnapshot): void {
    this.state = { version: 1, adaptations: [...snapshot.adaptations], failures: [...snapshot.failures], seeds: [...snapshot.seeds], transitions: [...snapshot.transitions], };
  }
}
export class DiskEvolutionLedgerAdapter implements EvolutionLedgerStore {
  private unquarantinedCorrupt = false;
  constructor(private readonly filePath: string) {}
  read(holdsLock = false): EvolutionLedgerSnapshot {
    let raw: string;
    try {
      raw = readFileSync(this.filePath, 'utf-8');
    } catch (err) {
      if ((err as NodeJS.ErrnoException).code === 'ENOENT') {
        this.unquarantinedCorrupt = false;
        return emptyLedgerSnapshot();
      }
      throw err;
    }
    let parsed: Partial<EvolutionLedgerSnapshot>;
    try {
      parsed = JSON.parse(raw) as Partial<EvolutionLedgerSnapshot>;
    } catch {
      return this.quarantine(holdsLock);
    }
    if (!parsed || typeof parsed !== 'object' || parsed.version !== 1) { return this.quarantine(holdsLock); }
    this.unquarantinedCorrupt = false;
    return {
      version: 1,
      adaptations: Array.isArray(parsed.adaptations) ? parsed.adaptations : [],
      failures: Array.isArray(parsed.failures) ? parsed.failures : [],
      seeds: Array.isArray(parsed.seeds) ? parsed.seeds : [],
      transitions: Array.isArray(parsed.transitions) ? parsed.transitions : [],
    };
  }
  write(snapshot: EvolutionLedgerSnapshot): boolean {
    try {
      const existingRaw = readFileSync(this.filePath, 'utf-8');
      const parsed = JSON.parse(existingRaw) as Partial<EvolutionLedgerSnapshot>;
      if (!parsed || typeof parsed !== 'object' || parsed.version !== 1) {
        this.unquarantinedCorrupt = true;
        Logger.warn('EvolutionLedger', `refusing to overwrite unquarantined corrupt ledger ${this.filePath}`);
        return false;
      }
      this.unquarantinedCorrupt = false;
    } catch (err) {
      if (!isEnoent(err)) {
        this.unquarantinedCorrupt = true;
        Logger.warn('EvolutionLedger', `refusing to overwrite unreadable/corrupt ledger ${this.filePath}:`, err);
        return false;
      }
      this.unquarantinedCorrupt = false;
    }
    if (this.unquarantinedCorrupt) {
      Logger.warn('EvolutionLedger', `refusing to overwrite unquarantined corrupt ledger ${this.filePath}`);
      return false;
    }
    mkdirSync(path.dirname(this.filePath), { recursive: true });
    writeFileAtomicSync(this.filePath, JSON.stringify(snapshot, null, 2));
    return true;
  }
  withLock<T>(fn: () => T): T {
    mkdirSync(path.dirname(this.filePath), { recursive: true });
    return withFileLockSync(`${this.filePath}.lock`, fn, {
      timeoutMs: 5_000,
      staleMs: 30_000,
      timeoutError: () => new Error(`EvolutionLedger lock timeout for ${this.filePath}`),
    });
  }
  private quarantine(holdsLock = false): EvolutionLedgerSnapshot {
    const exec = (): EvolutionLedgerSnapshot => {
      let latestRaw: string;
      try {
        latestRaw = readFileSync(this.filePath, 'utf-8');
      } catch (err) {
        if ((err as NodeJS.ErrnoException).code === 'ENOENT') {
          this.unquarantinedCorrupt = false;
          return emptyLedgerSnapshot();
        }
        throw err;
      }
      try {
        const parsed = JSON.parse(latestRaw) as Partial<EvolutionLedgerSnapshot>;
        if (parsed && typeof parsed === 'object' && parsed.version === 1) {
          this.unquarantinedCorrupt = false;
          return {
            version: 1,
            adaptations: Array.isArray(parsed.adaptations) ? parsed.adaptations : [],
            failures: Array.isArray(parsed.failures) ? parsed.failures : [],
            seeds: Array.isArray(parsed.seeds) ? parsed.seeds : [],
            transitions: Array.isArray(parsed.transitions) ? parsed.transitions : [],
          };
        }
      } catch {
        // Still invalid under lock; proceed to quarantine.
      }
      try {
        const st = lstatSync(canonicalStorePath(this.filePath));
        if (st.isFile()) {
          quarantineCorruptFileSync(this.filePath, '-');
          this.unquarantinedCorrupt = false;
        } else {
          this.unquarantinedCorrupt = true;
          Logger.warn('EvolutionLedger', `could not quarantine corrupt ledger ${this.filePath}: target is not a file`);
        }
      } catch (err) {
        if (isEnoent(err)) {
          this.unquarantinedCorrupt = false;
        } else {
          this.unquarantinedCorrupt = true;
          Logger.warn('EvolutionLedger', `could not quarantine corrupt ledger ${this.filePath}:`, err);
        }
      }
      return emptyLedgerSnapshot();
    };
    return holdsLock ? exec() : this.withLock(exec);
  }
}
export class EvolutionLedger {
  constructor(
    private readonly store: EvolutionLedgerStore, private readonly ringLimit: number = DEFAULT_RING_LIMIT,
  ) {}
  private mutate<T>(fn: (snap: EvolutionLedgerSnapshot) => T): { value: T; persisted: boolean } {
    const runUnlocked = (holdsLock: boolean): { value: T; persisted: boolean } => {
      const snap = this.store.read(holdsLock);
      const draft: EvolutionLedgerSnapshot = {
        version: snap.version,
        adaptations: snap.adaptations.map((x) => ({ ...x })),
        failures: snap.failures.map((x) => ({ ...x })),
        seeds: snap.seeds.map((x) => ({ ...x })),
        transitions: snap.transitions.map((x) => ({ ...x })),
      };
      const value = fn(draft);
      const persisted = this.store.write(draft) !== false;
      return { value, persisted };
    };
    if (this.store.withLock) {
      return this.store.withLock(() => runUnlocked(true));
    }
    return runUnlocked(false);
  }
  recordAdaptation(entry: Omit<LedgerAdaptation, 'recordedAt'> & { recordedAt?: string }): { accepted: boolean; reason?: string } {
    const name = entry.patternName.trim();
    if (!name) return { accepted: false, reason: 'empty_pattern_name' };
    if (/^harmful[-_]/i.test(name) || /__REJECT__/i.test(name)) { return { accepted: false, reason: 'harmful-pattern-rejected' }; }
    const taint = isTaintedGuidance(entry.description);
    if (taint) return { accepted: false, reason: taint };
    const { persisted } = this.mutate((snap) => {
      snap.adaptations.push({ ...entry, patternName: name, recordedAt: entry.recordedAt ?? new Date().toISOString(), });
      if (snap.adaptations.length > this.ringLimit) { snap.adaptations.splice(0, snap.adaptations.length - this.ringLimit); }
    });
    return persisted ? { accepted: true } : { accepted: false, reason: 'persistence_blocked' };
  }
  listVerifiedAdaptations(opts: { domain?: string; limit?: number } = {}): LedgerAdaptation[] {
    const limit = opts.limit ?? 10;
    const snap = this.store.read();
    return snap.adaptations .filter((item) => item.success) .filter((item) => !opts.domain || !item.domain || item.domain === opts.domain)
      .filter((item) => !isTaintedGuidance(item.description))
      .slice(-limit)
      .reverse();
  }
  recordFailure(entry: Omit<LedgerFailure, 'recordedAt'> & { recordedAt?: string }): { persisted: boolean; reason?: 'persistence_blocked' } {
    const { persisted } = this.mutate((snap) => {
      snap.failures.push({ ...entry, recordedAt: entry.recordedAt ?? new Date().toISOString() });
      if (snap.failures.length > this.ringLimit) { snap.failures.splice(0, snap.failures.length - this.ringLimit); }
    });
    if (!persisted) {
      Logger.warn('EvolutionLedger', `recordFailure dropped: persistence blocked (${entry.id})`);
      return { persisted: false, reason: 'persistence_blocked' };
    }
    return { persisted: true };
  }
  promoteSeed(entry: Omit<LedgerSeed, 'promotedAt'> & { promotedAt?: string }): { persisted: boolean; reason?: 'persistence_blocked' } {
    const { persisted } = this.mutate((snap) => {
      snap.seeds.push({ ...entry, promotedAt: entry.promotedAt ?? new Date().toISOString() });
      if (snap.seeds.length > this.ringLimit) { snap.seeds.splice(0, snap.seeds.length - this.ringLimit); }
    });
    if (!persisted) {
      Logger.warn('EvolutionLedger', `promoteSeed dropped: persistence blocked (${entry.id})`);
      return { persisted: false, reason: 'persistence_blocked' };
    }
    return { persisted: true };
  }
  transitionContractState(entry: Omit<LedgerTransition, 'recordedAt'> & { recordedAt?: string }): { persisted: boolean; reason?: 'persistence_blocked' } {
    const { persisted } = this.mutate((snap) => {
      snap.transitions.push({ ...entry, recordedAt: entry.recordedAt ?? new Date().toISOString() });
      if (snap.transitions.length > this.ringLimit) { snap.transitions.splice(0, snap.transitions.length - this.ringLimit); }
    });
    if (!persisted) {
      Logger.warn('EvolutionLedger', `transitionContractState dropped: persistence blocked (${entry.experimentId})`);
      return { persisted: false, reason: 'persistence_blocked' };
    }
    return { persisted: true };
  }
  snapshot(): EvolutionLedgerSnapshot { return this.store.read(); }
}
