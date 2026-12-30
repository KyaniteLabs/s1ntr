import { readFileSync, statSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';

export interface SlopSignal {
  id: string;
  name?: string;
  category: string;
  severity: string;
  tell: string;
  why?: string;
  replace_with: string;
  applies_to?: string[];
  status?: string;
}

export interface SlopAvoidExample {
  signalId: string;
  category: string;
  severity: string;
  avoid: string;
  instead: string;
}

export interface SlopExamplesOptions {
  dbPath?: string;
}

export interface SlopAvoidSelectionOptions extends SlopExamplesOptions {
  categories?: readonly string[];
  appliesTo?: readonly string[];
  maxCount?: number;
}

const SEVERITY_RANK: Record<string, number> = { critical: 0, high: 1, medium: 2, low: 3 };
const liveCache = new Map<string, { mtimeMs: number; signals: SlopSignal[] }>();
let bundledCache: SlopSignal[] | null = null;

function normalizeSignals(raw: unknown): SlopSignal[] {
  if (!raw || typeof raw !== 'object') return [];
  const rows = (raw as { signals?: unknown }).signals;
  if (!Array.isArray(rows)) return [];
  const out: SlopSignal[] = [];
  for (const row of rows) {
    if (!row || typeof row !== 'object') continue;
    const s = row as Record<string, unknown>;
    if (s.status === 'deprecated') continue;
    if (typeof s.id !== 'string' || typeof s.tell !== 'string' || typeof s.replace_with !== 'string') continue;
    if (typeof s.category !== 'string' || typeof s.severity !== 'string') continue;
    out.push({
      id: s.id,
      name: typeof s.name === 'string' ? s.name : undefined,
      category: s.category,
      severity: s.severity,
      tell: s.tell,
      why: typeof s.why === 'string' ? s.why : undefined,
      replace_with: s.replace_with,
      applies_to: Array.isArray(s.applies_to) ? s.applies_to.filter((x): x is string => typeof x === 'string') : undefined,
      status: typeof s.status === 'string' ? s.status : 'active',
    });
  }
  return out;
}

function readJsonFile(path: string): unknown {
  return JSON.parse(readFileSync(path, 'utf8'));
}

export function loadSlopSignals(options: SlopExamplesOptions = {}): SlopSignal[] {
  const livePath = options.dbPath ?? process.env.SLOP_SIGNALS_DB ?? join(homedir(), '.agents/rules/slop-signals.json');
  try {
    const mtimeMs = statSync(livePath).mtimeMs;
    const cached = liveCache.get(livePath);
    if (cached && cached.mtimeMs === mtimeMs) return cached.signals;
    const live = normalizeSignals(readJsonFile(livePath));
    if (live.length > 0) {
      liveCache.set(livePath, { mtimeMs, signals: live });
      return live;
    }
  } catch {
    // Missing or unreadable live DB: use bundled snapshot below.
  }
  if (bundledCache) return bundledCache;
  try {
    bundledCache = normalizeSignals(JSON.parse(readFileSync(new URL('./slop-signals.json', import.meta.url), 'utf8')));
  } catch {
    bundledCache = [];
  }
  return bundledCache;
}

function oneLine(text: string): string {
  return text.replace(/\s+/g, ' ').trim();
}

export function selectSlopAvoidExamples(options: SlopAvoidSelectionOptions = {}): SlopAvoidExample[] {
  const categories = options.categories && options.categories.length > 0 ? new Set(options.categories) : null;
  const appliesTo = options.appliesTo && options.appliesTo.length > 0 ? new Set(options.appliesTo) : null;
  const filtered = loadSlopSignals(options).filter((s) => {
    if (categories && !categories.has(s.category)) return false;
    if (appliesTo && !(s.applies_to ?? []).some((a) => appliesTo.has(a))) return false;
    return true;
  });
  filtered.sort((a, b) => {
    const ra = SEVERITY_RANK[a.severity] ?? 4;
    const rb = SEVERITY_RANK[b.severity] ?? 4;
    if (ra !== rb) return ra - rb;
    return a.id < b.id ? -1 : a.id > b.id ? 1 : 0;
  });
  const maxCount = Math.max(0, Math.floor(options.maxCount ?? 8));
  return filtered.slice(0, maxCount).map((s) => ({
    signalId: s.id,
    category: s.category,
    severity: s.severity,
    avoid: oneLine(s.tell),
    instead: oneLine(s.replace_with),
  }));
}

export function formatSlopAvoidExamples(examples: readonly SlopAvoidExample[]): string {
  if (examples.length === 0) return '';
  return [
    '<slop_avoid_examples>',
    'Live fleet slop database examples of things to avoid (never emit the avoid pattern; apply the instead fix):',
    ...examples.map((e) => `- AVOID: ${e.avoid} -> INSTEAD: ${e.instead} [${e.signalId}]`),
    '</slop_avoid_examples>',
  ].join('\n');
}
