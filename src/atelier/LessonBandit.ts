import { readFileSync, existsSync } from 'node:fs';
import { writeAtomicSync } from '../shared/fsAtomic.js';
import { quarantineCorruptFileSync, withFileLockSync } from '../utils/fileLock.js';
import { dirname, join } from 'node:path';
import { mkdirSync } from 'node:fs';
import { Logger } from '../utils/Logger.js';
import { isEnoent } from '../utils/errors.js';
export interface LessonPosterior { readonly id: string; a: number; b: number; outcomes: number; recent: boolean[]; updatedAt: string; }
export interface BanditOutcome { readonly turn: number; readonly domain: string; readonly lessonIds: readonly string[]; readonly win: boolean; readonly at: string; }
const WINDOW = 25;
function parseLessonBanditState(raw: unknown): { posteriors: LessonPosterior[]; history: BanditOutcome[] } {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    throw new SyntaxError('invalid bandit state');
  }
  const parsed = raw as { posteriors?: unknown; history?: unknown };
  if (parsed.posteriors !== undefined && !Array.isArray(parsed.posteriors)) {
    throw new SyntaxError('invalid bandit posteriors');
  }
  if (parsed.history !== undefined && !Array.isArray(parsed.history)) {
    throw new SyntaxError('invalid bandit history');
  }
  const posteriors = (parsed.posteriors ?? []) as unknown[];
  for (const item of posteriors) {
    if (!item || typeof item !== 'object' || Array.isArray(item)) throw new SyntaxError('invalid bandit posterior entry');
    const p = item as Partial<LessonPosterior>;
    if (typeof p.id !== 'string' || typeof p.a !== 'number' || !Number.isFinite(p.a) || p.a <= 0
      || typeof p.b !== 'number' || !Number.isFinite(p.b) || p.b <= 0
      || typeof p.outcomes !== 'number' || !Number.isFinite(p.outcomes) || p.outcomes < 0
      || !Array.isArray(p.recent)) {
      throw new SyntaxError('invalid bandit posterior fields');
    }
  }
  const history = (parsed.history ?? []) as unknown[];
  for (const item of history) {
    if (!item || typeof item !== 'object' || Array.isArray(item)) throw new SyntaxError('invalid bandit history entry');
    const h = item as Partial<BanditOutcome>;
    if (!Array.isArray(h.lessonIds) || typeof h.win !== 'boolean') {
      throw new SyntaxError('invalid bandit history fields');
    }
  }
  return { posteriors: posteriors as LessonPosterior[], history: history as BanditOutcome[] };
}
export class LessonBandit {
  private posteriors = new Map<string, LessonPosterior>();
  private history: BanditOutcome[] = [];
  constructor(private readonly statePath: string) { this.load(); }
  private load(): void {
    if (!existsSync(this.statePath)) return;
    let rawText: string;
    try {
      rawText = readFileSync(this.statePath, 'utf8');
    } catch (readErr) {
      if (isEnoent(readErr)) return;
      throw readErr;
    }
    try {
      const parsed = parseLessonBanditState(JSON.parse(rawText));
      for (const p of parsed.posteriors) this.posteriors.set(p.id, p);
      this.history = parsed.history;
    } catch {
      mkdirSync(dirname(this.statePath), { recursive: true });
      withFileLockSync(`${this.statePath}.lock`, () => {
        let latestRaw: string;
        try {
          latestRaw = readFileSync(this.statePath, 'utf8');
        } catch (readErr) {
          if (isEnoent(readErr)) return;
          throw readErr;
        }
        try {
          const parsed = parseLessonBanditState(JSON.parse(latestRaw));
          for (const p of parsed.posteriors) this.posteriors.set(p.id, p);
          this.history = parsed.history;
          return;
        } catch {
          try { quarantineCorruptFileSync(this.statePath, '-'); } catch (renameErr) {
            if (!isEnoent(renameErr)) Logger.warn('LessonBandit', `could not quarantine corrupt state ${this.statePath}:`, renameErr);
          }
        }
      });
    }
  }
  save(): boolean {
    const payload = { schema: 'sinter.lesson-bandit.v1', posteriors: [...this.posteriors.values()], history: this.history.slice(-WINDOW * 4), savedAt: new Date().toISOString(), };
    mkdirSync(dirname(this.statePath), { recursive: true });
    return withFileLockSync(`${this.statePath}.lock`, () => {
      try {
        const existingRaw = readFileSync(this.statePath, 'utf8');
        parseLessonBanditState(JSON.parse(existingRaw));
      } catch (err) {
        if (!isEnoent(err)) {
          Logger.warn('LessonBandit', `refusing to overwrite unquarantined corrupt state ${this.statePath}`);
          return false;
        }
      }
      writeAtomicSync(this.statePath, JSON.stringify(payload, null, 2));
      return true;
    });
  }
  private posterior(id: string): LessonPosterior {
    let p = this.posteriors.get(id);
    if (!p) {
      p = { id, a: 1, b: 1, outcomes: 0, recent: [], updatedAt: new Date().toISOString() };
      this.posteriors.set(id, p);
    }
    return p;
  }
  private shapleyWeights(lessonIds: readonly string[], perms = 20): Map<string, number> {
    const weights = new Map<string, number>();
    for (const id of lessonIds) weights.set(id, 0);
    if (lessonIds.length <= 1) {
      for (const id of lessonIds) weights.set(id, 1);
      return weights;
    }
    for (let p = 0; p < perms; p += 1) {
      const order = [...lessonIds];
      for (let i = order.length - 1; i > 0; i -= 1) {
        const j = Math.floor(Math.random() * (i + 1));
        [order[i], order[j]] = [order[j], order[i]];
      }
      order.forEach((id, idx) => { const credit = 1 / (idx + 1); weights.set(id, (weights.get(id) ?? 0) + credit); });
    }
    const total = [...weights.values()].reduce((s, v) => s + v, 0) || 1;
    for (const [id, w] of weights) weights.set(id, w / total);
    return weights;
  }
  recordOutcome(input: { turn: number; domain: string; lessonIds: readonly string[]; win: boolean }): void {
    const prevPosteriors = new Map(Array.from(this.posteriors, ([k, v]) => [k, { ...v, recent: [...v.recent] }]));
    const prevHistory = [...this.history];
    const outcome: BanditOutcome = { ...input, at: new Date().toISOString() };
    const weights = this.shapleyWeights(input.lessonIds);
    let ok = false;
    try {
      mkdirSync(dirname(this.statePath), { recursive: true });
      ok = withFileLockSync(`${this.statePath}.lock`, () => {
        try {
          const existingRaw = readFileSync(this.statePath, 'utf8');
          const parsed = parseLessonBanditState(JSON.parse(existingRaw));
          this.posteriors = new Map(parsed.posteriors.map((p) => [p.id, { ...p, recent: [...p.recent] }]));
          this.history = [...parsed.history];
        } catch (err) {
          if (!isEnoent(err)) {
            Logger.warn('LessonBandit', `refusing to overwrite unquarantined corrupt state ${this.statePath}`);
            return false;
          }
        }
        this.history.push(outcome);
        if (this.history.length > WINDOW * 4) this.history = this.history.slice(-WINDOW * 4);
        for (const [id, weight] of weights) {
          const p = this.posterior(id);
          p.a += input.win ? weight : 0;
          p.b += input.win ? 0 : weight;
          p.outcomes += 1;
          p.recent.push(input.win);
          if (p.recent.length > 15) p.recent.shift();
          p.updatedAt = new Date().toISOString();
        }
        const payload = { schema: 'sinter.lesson-bandit.v1', posteriors: [...this.posteriors.values()], history: this.history.slice(-WINDOW * 4), savedAt: new Date().toISOString(), };
        writeAtomicSync(this.statePath, JSON.stringify(payload, null, 2));
        return true;
      });
    } finally {
      if (!ok) {
        this.posteriors = prevPosteriors;
        this.history = prevHistory;
      }
    }
  }
  selectLessons(domain: string, allLessons: readonly { id: string; domains: string[] | 'all' }[]): string[] {
    const eligible = allLessons.filter(l => l.domains === 'all' || l.domains.includes(domain));
    const withCred = eligible.map(l => ({ id: l.id, cred: this.credibility(l.id) })) .sort((x, y) => x.cred - y.cred);
    const dropCount = Math.min(withCred.length > 4 ? 1 + (Math.random() < 0.5 ? 1 : 0) : 0, 2);
    const dropped = new Set(withCred.slice(0, dropCount).map(x => x.id));
    return eligible.filter(l => !dropped.has(l.id)).map(l => l.id);
  }
  credibility(id: string): number {
    const p = this.posterior(id);
    const mean = p.a / (p.a + p.b);
    const sd = Math.sqrt(mean * (1 - mean) / (p.a + p.b));
    return mean - 1.96 * sd;
  }
  outcomesFor(id: string): number { return this.posterior(id).outcomes; }
  verdict(id: string): 'promote' | 'demote' | 'pending' {
    const p = this.posterior(id);
    if (p.recent.length < 15) return 'pending';
    const wins = p.recent.filter(Boolean).length;
    const rate = wins / p.recent.length;
    const cred = rate - 1.96 * Math.sqrt(Math.max(rate * (1 - rate), 1e-4) / p.recent.length);
    if (cred > 0.55) return 'promote';
    if (cred < 0.35) return 'demote';
    return 'pending';
  }
  stats(): { lessons: number; history: number; promoted: string[]; pending: number } {
    const promoted: string[] = [];
    let pending = 0;
    for (const id of this.posteriors.keys()) {
      const v = this.verdict(id);
      if (v === 'promote') promoted.push(id);
      else pending += 1;
    }
    return { lessons: this.posteriors.size, history: this.history.length, promoted, pending };
  }
}
export function banditStatePath(root = process.cwd()): string { return join(root, '.omx', 'atelier', 'lessons', 'bandit.json'); }
