import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { readValidatedJsonSync, writeValidatedJsonSync } from '../utils/safeJsonStore.js';
import { parseGameBeads, withGameLock } from './GlassBeadGame.js';
function parsePlatesArray(raw: unknown): StoredPlate[] {
  if (!Array.isArray(raw)) throw new SyntaxError('plates.json must be a JSON array');
  for (const item of raw) {
    if (!item || typeof item !== 'object' || Array.isArray(item)) throw new SyntaxError('invalid plate entry');
    const p = item as Partial<StoredPlate>;
    const domain = p.primary_domain ?? p.domain;
    if (!p.plate || typeof p.plate !== 'object' || Array.isArray(p.plate) || typeof p.plate.name !== 'string' || typeof domain !== 'string') {
      throw new SyntaxError('invalid plate fields');
    }
  }
  return raw as StoredPlate[];
}
function parseTaxonomyObject(raw: unknown): Taxonomy {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) throw new SyntaxError('taxonomy.json must be a JSON object');
  const t = raw as Partial<Taxonomy>;
  if (!t.domains || typeof t.domains !== 'object' || Array.isArray(t.domains)
    || !t.totals || typeof t.totals !== 'object' || Array.isArray(t.totals)) {
    throw new SyntaxError('taxonomy.json missing domains/totals');
  }
  const totals = t.totals as Record<string, unknown>;
  for (const field of ['coined', 'accepted', 'store', 'beads', 'domains'] as const) {
    if (totals[field] !== undefined && (typeof totals[field] !== 'number' || !Number.isFinite(totals[field]))) {
      throw new SyntaxError(`taxonomy.json invalid totals.${field}`);
    }
  }
  return raw as Taxonomy;
}
import type { PlateEntry } from './NamingOrgan.js';
type StoredPlate = PlateEntry & { primary_domain?: string };
const plateDomain = (p: StoredPlate): string => p.primary_domain ?? p.domain;
const NAME_LOG = (cwd: string) => join(cwd, '.omx', 'atelier', 'lessons', 'game.log');
const PLATES = (cwd: string) => join(cwd, '.omx', 'atelier', 'game', 'plates.json');
const BEADS = (cwd: string) => join(cwd, '.omx', 'atelier', 'game', 'beads.json');
export const TAXONOMY_PATH = (cwd: string) => join(cwd, '.omx', 'atelier', 'game', 'taxonomy.json');
export interface NameEvent { kind: 'best' | 'move'; rawDomain: string; domains: string[]; name: string; subtitle: string; }
export interface LexicalCluster { label: string; members: string[]; count: number; }
export interface StyleAxis { tag: string; kind: 'adjective' | 'noun'; weight: number; }
export interface DomainTaxonomy {
  coined: number;
  accepted: number;
  acceptanceRate: number;
  store: number;
  beads: number;
  names: string[];
  clusters: LexicalCluster[];
  styleAxes: StyleAxis[];
}
export interface Taxonomy { domains: Record<string, DomainTaxonomy>; totals: { coined: number; accepted: number; store: number; beads: number; domains: number }; }
const STOPWORDS = new Set([ 'the', 'a', 'an', 'and', 'or', 'of', 'for', 'from', 'with', 'into', 'onto', 'in', 'on', 'at', 'to', 'is', 'are', 'was', 'were', 'be', 'as', 'it', 'its', 'this', 'that', 'by', 'plus', 'via', 'not', 'adds', 'add', 'artistic', 'likely', 'available', 'captures', 'capturing', 'gives', 'fitting', ]);
const ADJECTIVE_SUFFIXES = ['ous', 'ful', 'ical', 'ive', 'less', 'ish', 'able', 'ible', 'esque', 'ary', 'oid', 'ic', 'al',];
export function tokenize(text: string): string[] {
  return text
    .replace(/([a-z])([A-Z])/g, '$1 $2')
    .normalize('NFD')
    .replace(/\p{M}/gu, '')
    .toLowerCase()
    .split(/[^a-z]+/)
    .filter(w => w.length >= 3 && !STOPWORDS.has(w));
}
export function stem(token: string): string {
  if (token.length > 4 && token.endsWith('ies')) return `${token.slice(0, -3)}y`;
  if (token.length > 4 && token.endsWith('es')) return token.slice(0, -2);
  if (token.length > 3 && token.endsWith('s') && !token.endsWith('ss')) return token.slice(0, -1);
  if (token.length > 5 && token.endsWith('ing')) return token.slice(0, -3);
  if (token.length > 4 && token.endsWith('ed')) return token.slice(0, -2);
  return token;
}
function isAdjective(token: string): boolean { return ADJECTIVE_SUFFIXES.some(s => token.endsWith(s) && token.length > s.length + 1); }
export function parseNameLog(log: string): NameEvent[] {
  const events: NameEvent[] = [];
  for (const line of log.split('\n')) {
    const m = /^\[name\] (best|move) (\S+) -> "(.+?)" · silk "[^"]*"(?: · (.*))?$/.exec(line.trim());
    if (!m) continue;
    const rawDomain = m[2];
    const xParts = rawDomain.split('x').filter(d => d.length > 0);
    const knownDomain = /^[a-z][a-z0-9]{1,11}$/;
    const domains = rawDomain.includes('x') && xParts.length >= 2 && xParts.every(d => knownDomain.test(d)) ? xParts : [rawDomain];
    events.push({ kind: m[1] as 'best' | 'move', rawDomain, domains, name: m[3], subtitle: m[4] ?? '' });
  }
  return events;
}
function clusterTokens(tokens: string[]): LexicalCluster[] {
  const parent = new Map<string, string>();
  const find = (t: string): string => { let root = t; while (parent.get(root) !== root) root = parent.get(root)!; return root; };
  const union = (a: string, b: string): void => { const ra = find(a); const rb = find(b); if (ra !== rb) parent.set(rb, ra); };
  const uniq = [...new Set(tokens)].sort();
  for (const t of uniq) parent.set(t, t);
  const stems = new Map(uniq.map(t => [t, stem(t)]));
  for (let i = 0; i < uniq.length; i++) {
    for (let j = i + 1; j < uniq.length; j++) {
      const a = uniq[i];
      const b = uniq[j];
      const prefixLen = (() => { let n = 0; while (n < Math.min(a.length, b.length) && a[n] === b[n]) n += 1; return n; })();
      if (stems.get(a) === stems.get(b) || prefixLen >= 4) union(a, b);
    }
  }
  const groups = new Map<string, string[]>();
  for (const t of uniq) {
    const root = find(t);
    const group = groups.get(root) ?? [];
    group.push(t);
    groups.set(root, group);
  }
  const clusters = [...groups.values()].map(members => {
    const sorted = [...members].sort((a, b) => a.length - b.length || a.localeCompare(b));
    return { label: sorted[0], members: [...members].sort(), count: members.length };
  });
  clusters.sort((a, b) => b.count - a.count || a.label.localeCompare(b.label));
  return clusters;
}
function styleAxes(weights: Map<string, number>, topN: number): StyleAxis[] {
  const axes = [...weights.entries()].map(([tag, weight]) => ({ tag, kind: (isAdjective(tag) ? 'adjective' : 'noun') as 'adjective' | 'noun', weight, }));
  axes.sort((a, b) => b.weight - a.weight || a.tag.localeCompare(b.tag));
  return axes.slice(0, topN);
}
export interface TaxonomyInputs { log: string; plates: StoredPlate[]; beads: Array<{ domain?: string }>; topAxes?: number; }
export function buildTaxonomy(inputs: TaxonomyInputs): Taxonomy {
  const topAxes = inputs.topAxes ?? 8;
  const events = parseNameLog(inputs.log);
  const storeNames = new Set(inputs.plates.map(p => p.plate.name));
  const coinedByDomain = new Map<string, Map<string, NameEvent>>();
  for (const event of events) {
    for (const domain of event.domains) {
      const names = coinedByDomain.get(domain) ?? new Map<string, NameEvent>();
      if (!names.has(event.name)) names.set(event.name, event);
      coinedByDomain.set(domain, names);
    }
  }
  const storeByDomain = new Map<string, number>();
  for (const plate of inputs.plates) {
    const domain = plateDomain(plate);
    storeByDomain.set(domain, (storeByDomain.get(domain) ?? 0) + 1);
  }
  const beadsByDomain = new Map<string, number>();
  for (const bead of inputs.beads) {
    if (!bead.domain) continue;
    beadsByDomain.set(bead.domain, (beadsByDomain.get(bead.domain) ?? 0) + 1);
  }
  const domains: Record<string, DomainTaxonomy> = {};
  const allDomains = new Set<string>([...coinedByDomain.keys(), ...storeByDomain.keys(), ...beadsByDomain.keys(),]);
  for (const domain of [...allDomains].sort()) {
    const coined = coinedByDomain.get(domain) ?? new Map<string, NameEvent>();
    const names = [...coined.keys()].sort();
    const acceptedNames = names.filter(n => storeNames.has(n));
    const weights = new Map<string, number>();
    for (const plate of inputs.plates) {
      if (plateDomain(plate) !== domain) continue;
      if (!coined.has(plate.plate.name)) continue;
      for (const token of tokenize(plate.plate.name)) weights.set(token, (weights.get(token) ?? 0) + 3);
      for (const token of tokenize(plate.plate.subtitle ?? '')) weights.set(token, (weights.get(token) ?? 0) + 1);
    }
    const clusters = clusterNames(acceptedNames);
    domains[domain] = {
      coined: names.length,
      accepted: acceptedNames.length,
      acceptanceRate: names.length === 0 ? 0 : acceptedNames.length / names.length,
      store: storeByDomain.get(domain) ?? 0,
      beads: beadsByDomain.get(domain) ?? 0,
      names,
      clusters,
      styleAxes: styleAxes(weights, topAxes),
    };
  }
  const byKey = (get: (d: DomainTaxonomy) => number) => Object.values(domains).reduce((sum, d) => sum + get(d), 0);
  return {
    domains,
    totals: { coined: byKey(d => d.coined), accepted: byKey(d => d.accepted), store: inputs.plates.length, beads: inputs.beads.length, domains: Object.keys(domains).length, },
  };
}
function clusterNames(names: string[]): LexicalCluster[] {
  const tokens: string[] = [];
  for (const name of names) tokens.push(...tokenize(name));
  return clusterTokens(tokens);
}
export function growTaxonomy(cwd: string, options: { topAxes?: number } = {}): Taxonomy {
  let log = '';
  try {
    log = readFileSync(NAME_LOG(cwd), 'utf8');
  } catch (err) {
    if ((err as NodeJS.ErrnoException)?.code !== 'ENOENT') throw err;
  }
  const { plates, beads } = withGameLock(cwd, () => ({
    plates: readValidatedJsonSync(PLATES(cwd), parsePlatesArray, () => [], { tag: 'TaxonomyGrowth', holdsLock: true }),
    beads: readValidatedJsonSync(BEADS(cwd), parseGameBeads, () => [], { tag: 'TaxonomyGrowth', holdsLock: true }),
  }));
  return buildTaxonomy({ log, plates, beads, topAxes: options.topAxes });
}
export function writeTaxonomy(cwd: string, taxonomy: Taxonomy): string {
  const path = TAXONOMY_PATH(cwd);
  withGameLock(cwd, () => {
    writeValidatedJsonSync(path, taxonomy, parseTaxonomyObject, { holdsLock: true, indent: 1, trailingNewline: true });
  });
  return path;
}
export function formatTaxonomyReport(taxonomy: Taxonomy): string {
  const lines: string[] = [];
  const t = taxonomy.totals;
  lines.push(`[taxonomy] ${t.domains} domains | coined ${t.coined} | accepted ${t.accepted} | store ${t.store} plates | ${t.beads} beads`);
  for (const domain of Object.keys(taxonomy.domains).sort()) {
    const d = taxonomy.domains[domain];
    const top = d.styleAxes.slice(0, 3).map(a => `${a.tag}(${a.kind[0]})`).join(', ') || '—';
    lines.push(
      `[taxonomy] ${domain}: coined ${d.coined}, accepted ${d.accepted} (${(d.acceptanceRate * 100).toFixed(0)}%), ` +
      `store ${d.store}, beads ${d.beads} | axes: ${top}`,
    );
  }
  return lines.join('\n');
}
