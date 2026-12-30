import { copyFileSync, mkdirSync, readFileSync, existsSync } from 'node:fs';
import { dirname } from 'node:path';
import { writeAtomicSync } from '../shared/fsAtomic.js';
import { quarantineCorruptFileSync, withFileLockSync } from '../utils/fileLock.js';
import { Logger } from '../utils/Logger.js';
import { isEnoent } from '../utils/errors.js';
export const SPU_SCORING_CONTRACT = 'spu-2.0-literal-v1' as const;
export interface ScoreContractFields { scoreScale: 10; scoringContract: typeof SPU_SCORING_CONTRACT; }
export function hasScoreContract(value: unknown): value is ScoreContractFields {
  if (!value || typeof value !== 'object') return false;
  const row = value as Partial<ScoreContractFields>;
  return row.scoreScale === 10 && row.scoringContract === SPU_SCORING_CONTRACT;
}
export interface EloEntry extends Partial<ScoreContractFields> { rating: number; games: number; lastPlayed: string; }
export interface EloTableOptions { contract?: ScoreContractFields; }
const K = 24;
const START = 1000;
function parseEloTableObject(raw: unknown): Record<string, EloEntry> {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    throw new SyntaxError('invalid elo table');
  }
  const out: Record<string, EloEntry> = {};
  for (const [k, v] of Object.entries(raw as Record<string, unknown>)) {
    if (!v || typeof v !== 'object' || Array.isArray(v)) {
      throw new SyntaxError(`invalid elo entry for ${k}`);
    }
    const entry = v as Partial<EloEntry>;
    if (typeof entry.rating !== 'number' || !Number.isFinite(entry.rating)
      || typeof entry.games !== 'number' || !Number.isFinite(entry.games) || entry.games < 0) {
      throw new SyntaxError(`invalid elo stats for ${k}`);
    }
    out[k] = entry as EloEntry;
  }
  return out;
}
export class EloTable {
  private entries = new Map<string, EloEntry>();
  private legacyReplaced = false;
  constructor(private readonly path: string, private readonly options: EloTableOptions = {}) {
    if (!existsSync(path)) return;
    let rawText: string;
    try {
      rawText = readFileSync(path, 'utf8');
    } catch (readErr) {
      if (isEnoent(readErr)) return;
      throw readErr;
    }
    try {
      const raw = parseEloTableObject(JSON.parse(rawText));
      for (const [k, v] of Object.entries(raw)) this.entries.set(k, v);
    } catch {
      mkdirSync(dirname(path), { recursive: true });
      withFileLockSync(`${path}.lock`, () => {
        let latestRaw: string;
        try {
          latestRaw = readFileSync(path, 'utf8');
        } catch (readErr) {
          if (isEnoent(readErr)) return;
          throw readErr;
        }
        try {
          const raw = parseEloTableObject(JSON.parse(latestRaw));
          for (const [k, v] of Object.entries(raw)) this.entries.set(k, v);
          return;
        } catch {
          try { quarantineCorruptFileSync(path, '-'); } catch (renameErr) {
            if (!isEnoent(renameErr)) Logger.warn('EloTable', `could not quarantine corrupt table ${path}:`, renameErr);
          }
        }
      });
    }
  }
  save(): boolean {
    mkdirSync(dirname(this.path), { recursive: true });
    return withFileLockSync(`${this.path}.lock`, () => {
      try {
        const existingRaw = readFileSync(this.path, 'utf8');
        parseEloTableObject(JSON.parse(existingRaw));
      } catch (err) {
        if (!isEnoent(err)) {
          Logger.warn('EloTable', `refusing to overwrite unquarantined corrupt table ${this.path}`);
          return false;
        }
      }
      if (this.legacyReplaced && existsSync(this.path)) {
        copyFileSync(this.path, `${this.path}.archive-${Date.now()}-${process.pid}`);
        this.legacyReplaced = false;
      }
      const out: Record<string, EloEntry> = {};
      for (const [k, v] of this.entries) out[k] = v;
      writeAtomicSync(this.path, JSON.stringify(out, null, 1));
      return true;
    });
  }
  private trusted(entry: EloEntry | undefined): boolean {
    if (!entry) return false;
    if (!this.options.contract) return true;
    return hasScoreContract(entry) && Number.isFinite(entry.rating) && Number.isFinite(entry.games) && entry.games >= 0;
  }
  rating(id: string): number {
    const entry = this.entries.get(id);
    if (!entry || !this.trusted(entry)) return START;
    return entry.rating;
  }
  games(id: string): number {
    const entry = this.entries.get(id);
    if (!entry || !this.trusted(entry)) return 0;
    return entry.games;
  }
  record(winnerId: string, loserId: string): void { this.apply(winnerId, loserId, 1); }
  apply(aId: string, bId: string, aScore: number): void {
    if (typeof aScore !== 'number' || !Number.isFinite(aScore) || aScore < 0 || aScore > 1) {
      throw new RangeError(`EloTable.apply requires a finite score in [0, 1], got ${String(aScore)}`);
    }
    const prevEntries = new Map(Array.from(this.entries, ([k, v]) => [k, { ...v }]));
    const prevLegacy = this.legacyReplaced;
    let ok = false;
    try {
      mkdirSync(dirname(this.path), { recursive: true });
      ok = withFileLockSync(`${this.path}.lock`, () => {
        try {
          const existingRaw = readFileSync(this.path, 'utf8');
          const disk = parseEloTableObject(JSON.parse(existingRaw));
          for (const [k, v] of Object.entries(disk)) this.entries.set(k, v);
        } catch (err) {
          if (!isEnoent(err)) {
            Logger.warn('EloTable', `refusing to overwrite unquarantined corrupt table ${this.path}`);
            return false;
          }
        }
        const ra = this.rating(aId), rb = this.rating(bId);
        const expected = 1 / (1 + Math.pow(10, (rb - ra) / 400));
        const delta = K * (aScore - expected);
        this.upsert(aId, ra + delta, aScore === 0.5 ? 0.5 : 1);
        this.upsert(bId, rb - delta, aScore === 0.5 ? 0.5 : 1);
        if (this.legacyReplaced && existsSync(this.path)) {
          copyFileSync(this.path, `${this.path}.archive-${Date.now()}-${process.pid}`);
          this.legacyReplaced = false;
        }
        const out: Record<string, EloEntry> = {};
        for (const [k, v] of this.entries) out[k] = v;
        writeAtomicSync(this.path, JSON.stringify(out, null, 1));
        return true;
      });
    } finally {
      if (!ok) {
        this.entries = prevEntries;
        this.legacyReplaced = prevLegacy;
      }
    }
  }
  private upsert(id: string, rating: number, games = 1): void {
    const existing = this.entries.get(id);
    if (existing && !this.trusted(existing)) this.legacyReplaced = true;
    const e = this.trusted(existing) ? existing! : { rating: START, games: 0, lastPlayed: '' };
    this.entries.set(id, { rating: Math.round(rating * 10) / 10, games: e.games + games, lastPlayed: new Date().toISOString(), ...(this.options.contract ?? {}), });
  }
  ladder(minGames = 5): { id: string; rating: number; games: number }[] {
    return [...this.entries.entries()] .filter(([, e]) => this.trusted(e) && e.games >= minGames) .sort((a, b) => b[1].rating - a[1].rating)
      .map(([id, e]) => ({ id, rating: e.rating, games: e.games }));
  }
}
