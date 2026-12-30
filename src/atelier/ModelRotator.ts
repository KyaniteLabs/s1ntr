import { readFileSync, mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { hostname } from 'node:os';
import { withFileLockSync } from '../utils/fileLock.js';
import { readValidatedJsonSync, writeValidatedJsonSync } from '../utils/safeJsonStore.js';
import type { RotationLane } from './DispatchRotation.js';
interface RotationState { currentIndex: number; waveCount: number; modelScores: Record<string, { total: number; count: number; domains: Record<string, number[]> }>; }
const STATE_PATH = (cwd: string) => join(cwd, '.omx', 'atelier', 'prompts', 'rotation-state.json');
const MATRIX_PATH = (cwd: string) => join(cwd, '.omx', 'atelier', 'prompts', 'model-rotation.json');
function emptyRotationState(): RotationState {
  return { currentIndex: 0, waveCount: 0, modelScores: {} };
}
function parseRotationState(raw: unknown): RotationState {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) throw new SyntaxError('invalid rotation state');
  const s = raw as Partial<RotationState>;
  if (typeof s.currentIndex !== 'number' || !Number.isInteger(s.currentIndex) || s.currentIndex < 0
    || typeof s.waveCount !== 'number' || !Number.isInteger(s.waveCount) || s.waveCount < 0
    || !s.modelScores || typeof s.modelScores !== 'object' || Array.isArray(s.modelScores)) {
    throw new SyntaxError('invalid rotation state fields');
  }
  for (const v of Object.values(s.modelScores as Record<string, unknown>)) {
    if (!v || typeof v !== 'object' || Array.isArray(v)) throw new SyntaxError('invalid modelScore entry');
    const entry = v as { total?: unknown; count?: unknown; domains?: unknown };
    if (typeof entry.total !== 'number' || !Number.isFinite(entry.total)
      || typeof entry.count !== 'number' || !Number.isInteger(entry.count) || entry.count < 0
      || !entry.domains || typeof entry.domains !== 'object' || Array.isArray(entry.domains)) {
      throw new SyntaxError('invalid modelScore stats');
    }
    for (const arr of Object.values(entry.domains as Record<string, unknown>)) {
      if (!Array.isArray(arr) || !arr.every((n) => typeof n === 'number' && Number.isFinite(n))) {
        throw new SyntaxError('invalid modelScore domain scores');
      }
    }
  }
  return s as RotationState;
}
export class ModelRotator {
  private state: RotationState;
  private matrix: RotationLane[];
  constructor(private cwd: string) {
    this.state = readValidatedJsonSync(STATE_PATH(cwd), parseRotationState, emptyRotationState, { tag: 'ModelRotator' });
    try {
      const full = JSON.parse(readFileSync(MATRIX_PATH(cwd), 'utf8'));
      const norm = (h: string): string => h.toLowerCase().replace(/\.(local|lan)$/, '');
      const host = norm(hostname());
      type MatrixModel = { modelId?: string; id?: string; provider?: string; baseUrl?: string; base?: string; note?: string; dispatchExecutor?: string };
      type MachineEntry = { hostname?: unknown; hostRegex?: string; models?: MatrixModel[] };
      const values = Object.values(full as Record<string, MachineEntry | null | undefined>);
      const machineEntry =
        values.find(m => norm(String(m?.hostname ?? '')) === host)
        ?? values.find(m => { try { return m?.hostRegex ? new RegExp(m.hostRegex).test(host) : false; } catch { return false; } });
      this.matrix = (machineEntry?.models ?? []).flatMap(m => {
        const modelId = m.modelId ?? m.id;
        if (!modelId || !m.provider) return [];
        return [{ modelId, provider: m.provider, baseUrl: m.baseUrl ?? m.base ?? undefined, note: m.note, dispatchExecutor: m.dispatchExecutor, }];
      });
    } catch { this.matrix = []; }
  }
  private withStateLock<T>(fn: () => T): T {
    const dir = join(this.cwd, '.omx', 'atelier', 'prompts');
    mkdirSync(dir, { recursive: true });
    return withFileLockSync(`${STATE_PATH(this.cwd)}.lock`, () => {
      this.state = readValidatedJsonSync(STATE_PATH(this.cwd), parseRotationState, emptyRotationState, { tag: 'ModelRotator', holdsLock: true });
      return fn();
    });
  }
  lanes(): readonly RotationLane[] { return this.matrix; }
  nextEligible(eligible: ReadonlySet<string>): RotationLane | null {
    if (this.matrix.length === 0) return null;
    return this.withStateLock(() => {
      for (let offset = 1; offset <= this.matrix.length; offset++) {
        const index = (this.state.currentIndex + offset) % this.matrix.length;
        const lane = this.matrix[index];
        if (!eligible.has(`${lane.modelId}|${lane.baseUrl ?? ''}`)) continue;
        this.state.currentIndex = index;
        this.state.waveCount += 1;
        this.saveUnlocked();
        return lane;
      }
      return null;
    });
  }
  recordOutcome(modelId: string, domain: string, mean: number): void {
    if (typeof mean !== 'number' || !Number.isFinite(mean)) {
      throw new RangeError(`ModelRotator.recordOutcome requires a finite score, got ${String(mean)}`);
    }
    this.withStateLock(() => {
      if (!this.state.modelScores[modelId]) { this.state.modelScores[modelId] = { total: 0, count: 0, domains: {} }; }
      const s = this.state.modelScores[modelId];
      s.total += mean;
      s.count += 1;
      if (!s.domains[domain]) s.domains[domain] = [];
      s.domains[domain].push(mean);
      this.saveUnlocked();
    });
  }
  bestForDomain(domain: string): string | null {
    let best: string | null = null;
    let bestScore = 0;
    for (const [modelId, s] of Object.entries(this.state.modelScores)) {
      const domainScores = s.domains[domain] ?? [];
      if (domainScores.length < 2) continue;
      const avg = domainScores.reduce((a, b) => a + b, 0) / domainScores.length;
      if (avg > bestScore) {
        bestScore = avg;
        best = modelId;
      }
    }
    return best;
  }
  stats(): { models: Array<{ id: string; avgScore: number; turns: number; bestDomain: string }>; currentModel: string } {
    const models = Object.entries(this.state.modelScores).map(([id, s]) => {
      const avg = s.count > 0 ? s.total / s.count : 0;
      let bestDomain = '';
      let bestAvg = 0;
      for (const [dom, scores] of Object.entries(s.domains)) {
        if (scores.length < 1) continue;
        const dAvg = scores.reduce((a, b) => a + b, 0) / scores.length;
        if (dAvg > bestAvg) { bestAvg = dAvg; bestDomain = dom; }
      }
      return { id, avgScore: Number(avg.toFixed(2)), turns: s.count, bestDomain };
    }).sort((a, b) => b.avgScore - a.avgScore);
    const current = this.matrix[this.state.currentIndex]?.modelId ?? 'unknown';
    return { models, currentModel: current };
  }
  private saveUnlocked(): void {
    writeValidatedJsonSync(STATE_PATH(this.cwd), this.state, parseRotationState, { holdsLock: true, indent: 1 });
  }
  save(): void {
    mkdirSync(join(this.cwd, '.omx', 'atelier', 'prompts'), { recursive: true });
    writeValidatedJsonSync(STATE_PATH(this.cwd), this.state, parseRotationState, { indent: 1 });
  }
}
