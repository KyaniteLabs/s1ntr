import { readFileSync, existsSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { join } from 'node:path';
import { readValidatedJsonSync, writeValidatedJsonSync } from '../utils/safeJsonStore.js';
import { Logger } from '../utils/Logger.js';
import { loadGameJsonArray, parseGameBeads, parseGameMoves, saveGameJsonArray, withGameLock } from './GlassBeadGame.js';
export interface Plate { silk: string; name: string; subtitle: string; partner?: string; prosody?: Record<string, number>; deniability?: unknown; discipline_pass?: boolean; }
export interface PlateEntry { key: string; kind: 'best' | 'move'; domain: string; domains: string[]; plate: Plate; at: string; }
export function plateDomainsFor(kind: 'best' | 'move', domain: string, thread?: { domainA: string; domainB: string }): string[] { return kind === 'move' && thread ? [thread.domainA, thread.domainB] : [domain]; }
type FetchLike = (url: string, init?: { method?: string; headers?: Record<string, string>; body?: string; signal?: AbortSignal }) => Promise<{ ok: boolean; json(): Promise<unknown>; body?: { cancel?: () => Promise<unknown> } | null }>;
const DEFAULT_GAME_URL = 'http://localhost:3110/api/game';
const DEFAULT_NAMING_URL = 'http://localhost:3110/api/naming';
function elixisUrl(): string { return process.env.ELIXIS_URL || DEFAULT_GAME_URL; }
function namingUrl(): string { return process.env.ELIXIS_NAMING_URL || DEFAULT_NAMING_URL; }
function parsePlateEntries(raw: unknown): PlateEntry[] {
  if (!Array.isArray(raw)) throw new SyntaxError('plates.json must be a JSON array');
  for (const item of raw) {
    if (!item || typeof item !== 'object' || Array.isArray(item)) throw new SyntaxError('invalid plate entry');
    const e = item as Partial<PlateEntry>;
    if (typeof e.key !== 'string' || typeof e.kind !== 'string' || typeof e.domain !== 'string'
      || !Array.isArray(e.domains) || !e.domains.every((d) => typeof d === 'string')
      || !e.plate || typeof e.plate !== 'object' || Array.isArray(e.plate)
      || typeof e.plate.name !== 'string' || typeof e.plate.silk !== 'string') {
      throw new SyntaxError('invalid plate fields');
    }
  }
  return raw as PlateEntry[];
}
function parseBestRecord(raw: unknown): Record<string, { dir?: string; mean?: number }> {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) throw new SyntaxError('best record must be a JSON object');
  for (const v of Object.values(raw as Record<string, unknown>)) {
    if (!v || typeof v !== 'object' || Array.isArray(v)) throw new SyntaxError('invalid best entry');
    const entry = v as { dir?: unknown; mean?: unknown };
    if ((entry.dir !== undefined && typeof entry.dir !== 'string')
      || (entry.mean !== undefined && (typeof entry.mean !== 'number' || !Number.isFinite(entry.mean)))) {
      throw new SyntaxError('invalid best entry fields');
    }
  }
  return raw as Record<string, { dir?: string; mean?: number }>;
}
function loadPlates(cwd: string): PlateEntry[] {
  const p = join(cwd, '.omx', 'atelier', 'game', 'plates.json');
  return withGameLock(cwd, () => readValidatedJsonSync(p, parsePlateEntries, () => [], { tag: 'NamingOrgan', holdsLock: true }));
}
interface GameOutcome { threads?: Array<{ isomorphic?: boolean }>; cross_domain_thread_count?: number; tensions?: unknown[]; }
async function postJson(url: string, body: unknown, fetchImpl: FetchLike, timeoutMs = 150000): Promise<unknown | null> {
  try {
    const res = await fetchImpl(url, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body), signal: AbortSignal.timeout(timeoutMs), });
    if (!res.ok) {
      await res.body?.cancel?.().catch(() => undefined);
      return null;
    }
    return await res.json();
  } catch { return null; }
}
export function disciplineCheck(names: string[]): { pass: Record<string, boolean> } | null {
  const home = process.env.ELIXIS_HOME ?? join(process.env.HOME || '', 'workspaces', 'kyanite-labs', 'Elixis');
  if (!existsSync(join(home, 'elixis', 'discipline.py'))) return null;
  try {
    const script = 'import sys,json;sys.path.insert(0,sys.argv[2]);from elixis.discipline import kill_list_violations;print(json.dumps({n: len(kill_list_violations(n))==0 for n in json.loads(sys.argv[1])}))';
    const out = execFileSync('python3', ['-c', script, JSON.stringify(names), home], { timeout: 30000 }).toString();
    return { pass: JSON.parse(out.trim()) };
  } catch (err) {
    Logger.warn('NamingOrgan', `Elixis discipline check failed: ${err instanceof Error ? err.message : String(err)}`);
    return null;
  }
}
export async function nameChampions(
  cwd: string, options: { fetchImpl?: FetchLike; maxPerWave?: number } = {},
): Promise<{ named: PlateEntry[]; skipped: string; elixisUp: boolean }> {
  const fetchImpl = options.fetchImpl ?? (globalThis.fetch as unknown as FetchLike);
  const maxPerWave = options.maxPerWave ?? 2;
  const plates = loadPlates(cwd);
  const plated = new Set(plates.map(e => e.key));
  interface Target { key: string; kind: 'best' | 'move'; domain: string; domains: string[]; seed: string; silk: string; brain: string }
  const targets: Target[] = [];
  const readBests = (file: string): Record<string, { dir?: string; mean?: number }> => (
    readValidatedJsonSync(join(cwd, '.omx', 'atelier', file), parseBestRecord, () => ({}), { tag: 'NamingOrgan' })
  );
  const bests = { ...readBests('governed-best.json'), ...readBests('best-per-domain.json') };
  for (const [domain, entry] of Object.entries(bests)) {
    const key = `best:${domain}`;
    if (plated.has(key) || !entry?.dir) continue;
    let prompt = '';
    try {
      prompt = readFileSync(join(entry.dir, 'prompt.txt'), 'utf8').slice(0, 160);
    } catch { /* optional */ }
    const seedWord = (prompt.split(/\s+/).filter(w => w.length > 3)[Math.min(1, Math.max(0, prompt.split(/\s+/).length - 1))] || domain);
    targets.push({
      key, kind: 'best', domain, domains: plateDomainsFor('best', domain),
      seed: seedWord.toLowerCase().replace(/[^a-z]/g, '') || domain,
      silk: `${domain.toUpperCase()} · CRAFT ${Number(entry.mean ?? 0).toFixed(1)} · RECEIPTS`,
      brain: `An artwork champion in the ${domain} domain of a generative-art system. Receipts: judged mean ${Number(entry.mean ?? 0).toFixed(2)} of 5. Prompt intent: ${prompt || `a ${domain} composition`}.`,
    });
  }
  const moves = withGameLock(cwd, () => readValidatedJsonSync(
    join(cwd, '.omx', 'atelier', 'game', 'moves.json'),
    parseGameMoves,
    () => [],
    { tag: 'NamingOrgan', holdsLock: true },
  ));
  const last = moves[moves.length - 1];
  if (last) {
    const key = `move:${last.at}`;
    if (!plated.has(key)) {
      targets.push({
        key, kind: 'move', domain: `${last.thread.domainA}x${last.thread.domainB}`,
        domains: plateDomainsFor('move', `${last.thread.domainA}x${last.thread.domainB}`, last.thread),
        seed: `${last.thread.domainA}${last.thread.domainB}`.slice(0, 14),
        silk: `${last.thread.domainA.toUpperCase()} x ${last.thread.domainB.toUpperCase()} · ISO ${last.thread.similarity.toFixed(3)}`,
        brain: `A Glass Bead Game move pairing a ${last.thread.domainA} artwork with a ${last.thread.domainB} artwork found structurally isomorphic.`,
      });
    }
  }
  const batch = targets.slice(0, maxPerWave);
  if (batch.length === 0) return { named: [], skipped: 'nothing to name', elixisUp: true };
  const named: PlateEntry[] = [];
  let elixisUp = true;
  for (const target of batch) {
    const report = await postJson(namingUrl(), { name: target.seed, context: target.brain, generate_variants: true }, fetchImpl) as
      { variants?: Array<{ name: string; availability_score?: number; reasoning?: string }> } | null;
    if (report === null) { elixisUp = false; break; }
    const engineVariants = report.variants ?? [];
    if (engineVariants.length === 0) continue;
    const variants = [...engineVariants, { name: target.seed, availability_score: 0.5, reasoning: '' }] .sort((a, b) => (b.availability_score ?? 0) - (a.availability_score ?? 0));
    const discipline = disciplineCheck(variants.map(v => v.name));
    const chosen = variants.find(v => !discipline || discipline.pass[v.name]) ?? null;
    if (!chosen) continue;
    const plate: Plate = { name: chosen.name, silk: target.silk, subtitle: (chosen.reasoning ?? '').slice(0, 120), discipline_pass: discipline ? Boolean(discipline.pass[chosen.name]) : false, };
    named.push({ key: target.key, kind: target.kind, domain: target.domain, domains: target.domains, plate, at: new Date().toISOString() });
    plates.push(named[named.length - 1]);
  }
  const platesPath = join(cwd, '.omx', 'atelier', 'game', 'plates.json');
  if (named.length > 0) {
    withGameLock(cwd, () => {
      const current = readValidatedJsonSync(platesPath, parsePlateEntries, () => [], { tag: 'NamingOrgan', holdsLock: true });
      const seen = new Set(current.map(e => e.key));
      for (const entry of named) {
        if (!seen.has(entry.key)) {
          current.push(entry);
          seen.add(entry.key);
        }
      }
      writeValidatedJsonSync(platesPath, current, parsePlateEntries, { holdsLock: true, indent: 1 });
    });
  }
  return { named, skipped: elixisUp ? 'engine declined remaining candidates' : 'elixis unreachable', elixisUp };
}
export async function confirmThreadSemantically(
  cwd: string, options: { fetchImpl?: FetchLike } = {},
): Promise<{ confirmed: boolean; threads: number; tensions: number } | null> {
  const fetchImpl = options.fetchImpl ?? (globalThis.fetch as unknown as FetchLike);
  const movesPath = join(cwd, '.omx', 'atelier', 'game', 'moves.json');
  const beadsPath = join(cwd, '.omx', 'atelier', 'game', 'beads.json');
  const target = withGameLock(cwd, () => {
    const moves = loadGameJsonArray(movesPath, 'NamingOrgan', parseGameMoves) as unknown as Array<Record<string, unknown>>;
    const beads = new Map(loadGameJsonArray(beadsPath, 'NamingOrgan', parseGameBeads).map(b => [b.id, b]));
    const last = moves[moves.length - 1];
    if (!last || last.semantic) return null;
    const thread = last.thread as { a: string; b: string };
    const beadA = beads.get(thread.a);
    const beadB = beads.get(thread.b);
    if (!beadA || !beadB) return null;
    return { at: last.at, beadA, beadB };
  });
  if (!target) return null;
  let excerptA = '', excerptB = '';
  try {
    excerptA = readFileSync(join(target.beadA.dir, 'source.txt'), 'utf8').slice(0, 500);
    excerptB = readFileSync(join(target.beadB.dir, 'source.txt'), 'utf8').slice(0, 500);
  } catch { return null; }
  const game = await postJson(elixisUrl(), { brain_dump: `Two artworks from different domains judged structurally isomorphic. A (${target.beadA.domain}): ${excerptA}\n\nB (${target.beadB.domain}): ${excerptB}\n\nFind the structural bridges between A and B.` }, fetchImpl) as GameOutcome | null;
  if (game === null) return null;
  const isomorphic = Array.isArray(game.threads) ? game.threads.filter(t => t.isomorphic === true).length : 0;
  const crossDomain = game.cross_domain_thread_count ?? 0;
  const threads = isomorphic + crossDomain;
  const tensions = Array.isArray(game.tensions) ? game.tensions.length : 0;
  const confirmed = threads > 0;
  withGameLock(cwd, () => {
    const moves = loadGameJsonArray(movesPath, 'NamingOrgan', parseGameMoves) as unknown as Array<Record<string, unknown>>;
    const match = moves.find(m => m.at === target.at && !m.semantic);
    if (!match) return;
    match.semantic = { confirmed, threads, tensions, at: new Date().toISOString() };
    saveGameJsonArray(movesPath, moves, parseGameMoves);
  });
  return { confirmed, threads, tensions };
}
