import { mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { withFileLockSync } from '../utils/fileLock.js';
import { readValidatedJsonSync, writeValidatedJsonSync } from '../utils/safeJsonStore.js';
export const PRIOR_PAIRS: Array<[string, string]> = [['three', 'glsl'], ['p5', 'hydra'], ['strudel', 'tone'],];
const AUDIO_DOMAINS = new Set(['strudel', 'tone', 'audio']);
export function usablePriorPairs(): Array<[string, string]> { return PRIOR_PAIRS.filter(([a, b]) => !(AUDIO_DOMAINS.has(a) && AUDIO_DOMAINS.has(b))); }
export interface RecipePair { primary: string; secondary: string; weight: number; label: 'prior'; libraries?: string[]; }
export interface LearnedRecipe { n: number; weight?: number; libraries?: string[]; }
export interface RecipesFile {
  schema: 'sinter.recipes/0.1';
  version: 1;
  priors: RecipePair[];
  learned: Record<string, LearnedRecipe>;
  stats: { distinctDomainsPerWave: Record<string, number> };
}
export interface TrendRowLike { ts?: string; domain?: string; domains?: string[]; axes?: string; libraries?: string[]; }
const RECIPES = (cwd: string) => join(cwd, '.omx', 'atelier', 'game', 'recipes.json');
function parseRecipesFile(raw: unknown): RecipesFile {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) throw new SyntaxError('invalid recipes file');
  const parsed = raw as Partial<RecipesFile>;
  if (parsed.schema !== 'sinter.recipes/0.1'
    || !Array.isArray(parsed.priors)
    || !parsed.learned || typeof parsed.learned !== 'object' || Array.isArray(parsed.learned)
    || !parsed.stats || typeof parsed.stats !== 'object' || Array.isArray(parsed.stats)) {
    throw new SyntaxError('invalid recipes schema');
  }
  for (const item of parsed.priors) {
    if (!item || typeof item !== 'object' || Array.isArray(item)) throw new SyntaxError('invalid recipe prior entry');
    const p = item as Partial<RecipePair>;
    if (typeof p.primary !== 'string' || typeof p.secondary !== 'string' || typeof p.weight !== 'number' || !Number.isFinite(p.weight)) {
      throw new SyntaxError('invalid recipe prior fields');
    }
  }
  for (const v of Object.values(parsed.learned as Record<string, unknown>)) {
    if (!v || typeof v !== 'object' || Array.isArray(v)) throw new SyntaxError('invalid learned recipe entry');
    const l = v as Partial<LearnedRecipe>;
    if (typeof l.n !== 'number' || !Number.isFinite(l.n)) throw new SyntaxError('invalid learned recipe count');
  }
  const dd = (parsed.stats as { distinctDomainsPerWave?: unknown }).distinctDomainsPerWave;
  if (!dd || typeof dd !== 'object' || Array.isArray(dd) || !Object.values(dd as Record<string, unknown>).every((n) => typeof n === 'number' && Number.isFinite(n))) {
    throw new SyntaxError('invalid recipes distinctDomainsPerWave');
  }
  return parsed as RecipesFile;
}
function freshRecipesBook(): RecipesFile {
  return {
    schema: 'sinter.recipes/0.1',
    version: 1,
    priors: usablePriorPairs().map(([primary, secondary]) => ({ primary, secondary, weight: 1, label: 'prior' as const })),
    learned: {},
    stats: { distinctDomainsPerWave: {} },
  };
}
function loadOrCreateUnlocked(cwd: string): RecipesFile {
  const file = RECIPES(cwd);
  const existing = readValidatedJsonSync<RecipesFile | null>(file, parseRecipesFile, () => null, { tag: 'RecipeBook', holdsLock: true });
  if (existing) return existing;
  const fresh = freshRecipesBook();
  writeValidatedJsonSync(file, fresh, parseRecipesFile, { holdsLock: true, indent: 1 });
  return fresh;
}
export function loadOrCreate(cwd: string): RecipesFile {
  const file = RECIPES(cwd);
  mkdirSync(join(cwd, '.omx', 'atelier', 'game'), { recursive: true });
  return withFileLockSync(`${file}.lock`, () => loadOrCreateUnlocked(cwd));
}
export function rowMean(axes?: string): number | null {
  const m = /D=([\d.]+) A=([\d.]+) R=([\d.]+) N=([\d.]+)/.exec(axes ?? '');
  if (!m) return null;
  return m.slice(1).map(Number).reduce((a, b) => a + b, 0) / 4;
}
export function learnedKey(primary: string, secondary: string): string {
  return `${primary}>${secondary}`;
}
export function updateFromTrend(cwd: string, trendRows: TrendRowLike[]): RecipesFile {
  const file = RECIPES(cwd);
  mkdirSync(join(cwd, '.omx', 'atelier', 'game'), { recursive: true });
  return withFileLockSync(`${file}.lock`, () => {
    const book = loadOrCreateUnlocked(cwd);
    const tally = new Map<string, { primary: string; secondary: string; means: number[]; libraries: Set<string> }>();
    const waveDomains = new Map<string, Set<string>>();
    for (const row of trendRows) {
      const domains = Array.isArray(row?.domains) ? row.domains.filter(d => typeof d === 'string' && d) : [];
      if (domains.length < 2) continue;
      const mean = rowMean(row.axes);
      if (mean === null) continue;
      const [primary, secondary] = domains;
      const key = learnedKey(primary, secondary);
      if (!tally.has(key)) tally.set(key, { primary, secondary, means: [], libraries: new Set() });
      const entry = tally.get(key)!;
      entry.means.push(mean);
      for (const lib of Array.isArray(row.libraries) ? row.libraries : []) {
        if (typeof lib === 'string' && lib) entry.libraries.add(lib);
      }
      const wave = (row.ts ?? '').slice(0, 10);
      if (wave) {
        if (!waveDomains.has(wave)) waveDomains.set(wave, new Set());
        for (const d of domains) waveDomains.get(wave)!.add(d);
      }
    }
    const learned: Record<string, LearnedRecipe> = {};
    for (const [key, entry] of tally) {
      const rec: LearnedRecipe = { n: entry.means.length };
      if (entry.means.length >= 3) {
        const mean = entry.means.reduce((a, b) => a + b, 0) / entry.means.length;
        rec.weight = Math.round(mean * 100) / 100;
      }
      if (entry.libraries.size > 0) rec.libraries = [...entry.libraries];
      learned[key] = rec;
    }
    book.learned = learned;
    const distinctPerWave: Record<string, number> = {};
    for (const [wave, set] of waveDomains) distinctPerWave[wave] = set.size;
    book.stats.distinctDomainsPerWave = distinctPerWave;
    writeValidatedJsonSync(file, book, parseRecipesFile, { holdsLock: true, indent: 1 });
    return book;
  });
}
export interface RankedRecipe { primary: string; secondary: string; weight: number; label: 'prior' | 'learned'; libraries?: string[]; }
export function topRecipes(book: RecipesFile, n: number): RankedRecipe[] {
  const learnedRanked: RankedRecipe[] = Object.entries(book.learned) .filter(([, rec]) => (rec.n ?? 0) >= 3 && typeof rec.weight === 'number')
    .map(([key, rec]) => {
      const [primary, secondary] = key.split('>');
      return { primary, secondary, weight: rec.weight!, label: 'learned' as const, libraries: rec.libraries };
    })
    .sort((a, b) => b.weight - a.weight);
  const priorRanked: RankedRecipe[] = book.priors.map(p => ({ primary: p.primary, secondary: p.secondary, weight: p.weight, label: 'prior' as const, libraries: p.libraries, }));
  return [...learnedRanked, ...priorRanked].slice(0, Math.max(0, n));
}
export function librariesFor(book: RecipesFile, primary: string, secondary: string): string[] {
  const learned = book.learned[learnedKey(primary, secondary)];
  if (learned && (learned.n ?? 0) >= 3 && Array.isArray(learned.libraries) && learned.libraries.length > 0) { return learned.libraries; }
  const prior = book.priors.find(p => p.primary === primary && p.secondary === secondary);
  if (prior && Array.isArray(prior.libraries) && prior.libraries.length > 0) return prior.libraries;
  return [];
}
