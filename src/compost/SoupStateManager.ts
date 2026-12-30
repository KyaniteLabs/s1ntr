import fs from 'node:fs/promises';
import path from 'node:path';
import { writeFileAtomic } from '../utils/atomicWrite.js';
import { canonicalStorePath, quarantineCorruptFile, withFileLock } from '../utils/fileLock.js';
import type { CompostConfig, SoupState, CompostFragment } from './types.js';
import { safeJsonParse, SoupStateSchema } from '../security/JsonSchemas.js';
import { Logger } from '../utils/Logger.js';
function freshDefaultState(): SoupState {
  return { population: [], generation: 0, bestSeed: null, totalSeedsPromoted: 0, domainHeatmap: {}, lastCycleAt: '' };
}
const stateBaseMap = new WeakMap<SoupState, SoupState>();
function propagateBase(prev: SoupState, next: SoupState): SoupState {
  const base = stateBaseMap.get(prev);
  if (base) stateBaseMap.set(next, base);
  return next;
}
function mergeSoupStates(base: SoupState, disk: SoupState, incoming: SoupState): SoupState {
  const generation = disk.generation + Math.max(0, incoming.generation - base.generation);
  const totalSeedsPromoted = disk.totalSeedsPromoted + Math.max(0, incoming.totalSeedsPromoted - base.totalSeedsPromoted);
  const domainHeatmap: Record<string, number> = { ...disk.domainHeatmap };
  for (const [key, value] of Object.entries(incoming.domainHeatmap)) {
    if (base.domainHeatmap[key] !== value) {
      domainHeatmap[key] = Math.max(domainHeatmap[key] ?? 0, value);
    }
  }
  const bestSeed = (() => {
    if (!disk.bestSeed) return incoming.bestSeed;
    if (!incoming.bestSeed) return disk.bestSeed;
    return (incoming.bestSeed.score ?? 0) >= (disk.bestSeed.score ?? 0) ? incoming.bestSeed : disk.bestSeed;
  })();
  const baseIds = new Set(base.population.map(f => f.id));
  const diskExtras = disk.population.filter(f => !baseIds.has(f.id));
  const population = (() => {
    if (diskExtras.length === 0) return incoming.population;
    const byId = new Map<string, CompostFragment>();
    for (const frag of [...disk.population, ...incoming.population]) {
      const prior = byId.get(frag.id);
      if (!prior || (frag.score ?? 0) >= (prior.score ?? 0)) byId.set(frag.id, frag);
    }
    const maxLen = Math.max(disk.population.length, incoming.population.length);
    return [...byId.values()].sort((a, b) => (b.score ?? 0) - (a.score ?? 0)).slice(0, maxLen);
  })();
  const lastCycleAt = [disk.lastCycleAt, incoming.lastCycleAt].sort().at(-1) ?? incoming.lastCycleAt;
  return { population, generation, bestSeed, totalSeedsPromoted, domainHeatmap, lastCycleAt };
}
export interface SoupStateLoadIssue { kind: 'invalid' | 'unreadable'; detail: string; quarantinedTo?: string; }
export class SoupStateManager {
  private statePath: string;
  private lastLoadIssue: SoupStateLoadIssue | null = null;
  constructor(_config: CompostConfig, statePath?: string) { this.statePath = statePath ?? 'compost/soup-state.json'; }
  async load(): Promise<SoupState> {
    this.lastLoadIssue = null;
    let raw: string;
    try {
      raw = await fs.readFile(this.statePath, 'utf-8');
    } catch (err: unknown) {
      const code = err instanceof Error ? (err as NodeJS.ErrnoException).code : undefined;
      if (code === 'ENOENT') {
        Logger.debug('SoupStateManager', 'No saved state found, starting fresh');
        const fresh = freshDefaultState();
        stateBaseMap.set(fresh, structuredClone(fresh));
        return fresh;
      }
      const detail = err instanceof Error ? err.message : String(err);
      this.lastLoadIssue = { kind: 'unreadable', detail };
      Logger.error('SoupStateManager', `Soup state temporarily unreadable (${detail}); refusing to quarantine or overwrite`);
      const fresh = freshDefaultState();
      stateBaseMap.set(fresh, structuredClone(fresh));
      return fresh;
    }
    const parsed = safeJsonParse(raw, SoupStateSchema, 'SoupStateManager');
    if (!parsed) { return this.quarantine('invalid', 'state file failed JSON/schema validation'); }
    stateBaseMap.set(parsed, structuredClone(parsed));
    return parsed;
  }
  getLastLoadIssue(): SoupStateLoadIssue | null { return this.lastLoadIssue ? { ...this.lastLoadIssue } : null; }
  private async quarantine(kind: SoupStateLoadIssue['kind'], detail: string): Promise<SoupState> {
    let quarantinedTo: string | undefined;
    if (kind === 'invalid') {
      try {
        const reparsed = await withFileLock(`${this.statePath}.lock`, async (): Promise<SoupState | 'missing' | 'unreadable' | 'quarantined'> => {
          let latestRaw: string;
          try {
            latestRaw = await fs.readFile(this.statePath, 'utf-8');
          } catch (readErr: unknown) {
            const code = readErr instanceof Error ? (readErr as NodeJS.ErrnoException).code : undefined;
            if (code === 'ENOENT') return 'missing';
            detail = readErr instanceof Error ? readErr.message : String(readErr);
            return 'unreadable';
          }
          const valid = safeJsonParse(latestRaw, SoupStateSchema, 'SoupStateManager');
          if (valid) return valid;
          const realPath = canonicalStorePath(this.statePath);
          if ((await fs.lstat(realPath)).isFile()) {
            quarantinedTo = await quarantineCorruptFile(this.statePath, '-');
          }
          return 'quarantined';
        });
        if (reparsed && typeof reparsed === 'object') {
          this.lastLoadIssue = null;
          stateBaseMap.set(reparsed, structuredClone(reparsed));
          return reparsed;
        }
        if (reparsed === 'missing') {
          const fresh = freshDefaultState();
          stateBaseMap.set(fresh, structuredClone(fresh));
          return fresh;
        }
        if (reparsed === 'unreadable') {
          kind = 'unreadable';
        }
      } catch (err: unknown) { Logger.error('SoupStateManager', 'Failed to quarantine bad soup state:', err instanceof Error ? err.message : err); }
    }
    this.lastLoadIssue = { kind, detail, ...(quarantinedTo ? { quarantinedTo } : {}) };
    Logger.error(
      'SoupStateManager',
      `Soup state ${kind} (${detail}); starting fresh${quarantinedTo ? `, original preserved at ${quarantinedTo}` : ''}`,
    );
    const fresh = freshDefaultState();
    stateBaseMap.set(fresh, structuredClone(fresh));
    return fresh;
  }
  async save(state: SoupState): Promise<void> {
    if (this.lastLoadIssue?.kind === 'invalid' && !this.lastLoadIssue.quarantinedTo) {
      throw new Error(`SOUP_STATE_UNQUARANTINED_CORRUPT: refusing to overwrite ${this.statePath}`);
    }
    if (this.lastLoadIssue?.kind === 'unreadable') {
      throw new Error(`SOUP_STATE_UNREADABLE: refusing to overwrite ${this.statePath}`);
    }
    await fs.mkdir(path.dirname(this.statePath), { recursive: true });
    await withFileLock(`${this.statePath}.lock`, async () => {
      const base = stateBaseMap.get(state);
      let toWrite = state;
      let disk: SoupState | null = null;
      let diskExists = false;
      try {
        const raw = await fs.readFile(this.statePath, 'utf-8');
        diskExists = true;
        disk = safeJsonParse(raw, SoupStateSchema, 'SoupStateManager');
      } catch (err: unknown) {
        if ((err as NodeJS.ErrnoException).code !== 'ENOENT') throw err;
      }
      if (diskExists && !disk) {
        throw new Error(`SOUP_STATE_UNQUARANTINED_CORRUPT: refusing to overwrite ${this.statePath}`);
      }
      if (base && disk) toWrite = mergeSoupStates(base, disk, state);
      await writeFileAtomic(this.statePath, JSON.stringify(toWrite, null, 2));
      this.lastLoadIssue = null;
      stateBaseMap.set(state, structuredClone(state));
    });
  }
  updateGeneration(state: SoupState): SoupState { return propagateBase(state, { ...state, generation: state.generation + 1, lastCycleAt: new Date().toISOString(), }); }
  recordPromotion(state: SoupState, seed: CompostFragment): SoupState {
    const isBest = !state.bestSeed || (seed.score ?? 0) > (state.bestSeed.score ?? 0);
    return propagateBase(state, { ...state, totalSeedsPromoted: state.totalSeedsPromoted + 1, bestSeed: isBest ? seed : state.bestSeed, });
  }
  updateHeatmap(state: SoupState, domainA: string, domainB: string, score: number): SoupState {
    if (typeof score !== 'number' || !Number.isFinite(score)) {
      throw new RangeError(`SoupStateManager.updateHeatmap: score must be finite (got ${String(score)})`);
    }
    const key = [domainA, domainB].sort().join('-');
    const current = state.domainHeatmap[key] ?? 0;
    return propagateBase(state, { ...state, domainHeatmap: { ...state.domainHeatmap, [key]: Math.max(current, score), }, });
  }
  replaceWorst(state: SoupState, candidate: CompostFragment): SoupState {
    if (state.population.length === 0) { return propagateBase(state, { ...state, population: [candidate] }); }
    const worstIdx = state.population.reduce((minIdx, frag, idx) => (frag.score ?? 0) < (state.population[minIdx].score ?? 0) ? idx : minIdx, 0);
    if ((candidate.score ?? 0) > (state.population[worstIdx].score ?? 0)) {
      const newPop = [...state.population];
      newPop[worstIdx] = candidate;
      return propagateBase(state, { ...state, population: newPop });
    }
    return state;
  }
}
