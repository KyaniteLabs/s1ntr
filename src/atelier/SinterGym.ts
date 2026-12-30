import { readFileSync, existsSync, mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { readValidatedJsonSync, writeValidatedJsonSync } from '../utils/safeJsonStore.js';
function parseControlMap(raw: unknown): Record<string, { q: number }[]> {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) throw new SyntaxError('invalid control.json');
  for (const entries of Object.values(raw as Record<string, unknown>)) {
    if (!Array.isArray(entries)) throw new SyntaxError('invalid control.json domain entries');
    for (const item of entries) {
      if (!item || typeof item !== 'object' || Array.isArray(item) || typeof (item as { q?: unknown }).q !== 'number' || !Number.isFinite((item as { q: number }).q)) {
        throw new SyntaxError('invalid control.json score entry');
      }
    }
  }
  return raw as Record<string, { q: number }[]>;
}
function parsePolicyManifest(raw: unknown): Record<string, unknown> {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) throw new SyntaxError('invalid policy-manifest.json');
  const p = raw as { name?: unknown; domain?: unknown; ablateLessonIds?: unknown };
  if (typeof p.name !== 'string' || typeof p.domain !== 'string' || !Array.isArray(p.ablateLessonIds) || !p.ablateLessonIds.every(id => typeof id === 'string')) {
    throw new SyntaxError('invalid policy-manifest.json fields');
  }
  return raw as Record<string, unknown>;
}
export interface GymTurn {
  readonly turn: number;
  readonly domain: string;
  readonly axes: { D: number; A: number; R: number; N: number };
  readonly arm: string;
  readonly lessonIds: readonly string[];
}
export interface SinterGymOptions { readonly rootDir?: string; readonly seed?: number; }
function parseAxes(raw: string): GymTurn['axes'] | null {
  try {
    const kv = Object.fromEntries(raw.split(/\s+/).filter(x => x.includes('=')).map(x => {
      const [k, v] = x.split('=');
      return [k, Number(v)];
    }));
    if (Number.isFinite(kv.D) && Number.isFinite(kv.A)) { return { D: kv.D, A: kv.A, R: kv.R ?? 0, N: kv.N ?? 0 }; }
  } catch { /* malformed line */ }
  return null;
}
export class SinterGym {
  readonly actionSpace = { type: 'multi_binary', desc: '1 = ablate this lesson this turn' } as const;
  readonly observationSpace = { type: 'dict', keys: ['domain', 'control_median', 'lessons', 'turn'] } as const;
  private readonly episodes: GymTurn[] = [];
  private readonly controlMedians = new Map<string, number>();
  private cursor = 0;
  constructor(options: SinterGymOptions = {}) {
    const root = options.rootDir ?? process.cwd();
    const trendPath = join(root, '.omx', 'atelier', 'lessons', 'trend.jsonl');
    const controlPath = join(root, '.omx', 'atelier', 'lessons', 'control.json');
    if (existsSync(trendPath)) {
      const seenDomains = new Map<string, number[]>();
      for (const line of readFileSync(trendPath, 'utf8').split('\n')) {
        if (!line.trim()) continue;
        try {
          const t = JSON.parse(line) as { turn: number; domain?: string; axes: string; arm?: string };
          const axes = parseAxes(t.axes);
          if (!axes) continue;
          const domain = t.domain ?? 'p5';
          const q = (axes.D + axes.A) / 2;
          const list = seenDomains.get(domain) ?? [];
          list.push(q); seenDomains.set(domain, list);
          this.episodes.push({ turn: t.turn, domain, axes, arm: t.arm ?? '?', lessonIds: [] });
        } catch { /* skip */ }
      }
      for (const [domain, list] of seenDomains) { this.controlMedians.set(domain, list.sort((a, b) => a - b)[Math.floor(list.length / 2)]); }
    }
    const controls = readValidatedJsonSync<Record<string, { q: number }[]>>(controlPath, parseControlMap, () => ({}), { tag: 'SinterGym' });
    for (const [domain, entries] of Object.entries(controls)) {
      const qs = entries.map(e => e.q).sort((a, b) => a - b);
      if (qs.length) this.controlMedians.set(domain, qs[Math.floor(qs.length / 2)]);
    }
  }
  get episodeCount(): number { return this.episodes.length; }
  reset(): { domain: string; control_median: number; turn: number } | null {
    this.cursor = 0;
    return this.observe();
  }
  private observe(): { domain: string; control_median: number; turn: number } | null {
    const ep = this.episodes[this.cursor];
    if (!ep) return null;
    return { domain: ep.domain, control_median: this.controlMedians.get(ep.domain) ?? 0, turn: ep.turn };
  }
  step(_action: number[] | null):
    { observation: ReturnType<SinterGym['observe']>; reward: number; done: boolean } {
    const ep = this.episodes[this.cursor];
    if (!ep) return { observation: null, reward: 0, done: true };
    const q = (ep.axes.D + ep.axes.A) / 2;
    const median = this.controlMedians.get(ep.domain) ?? q;
    const reward = Math.round((q - median) * 100) / 100;
    this.cursor += 1;
    const done = this.cursor >= this.episodes.length;
    return { observation: this.observe(), reward, done };
  }
  static zeroAction(lessonCount: number): number[] { return new Array(lessonCount).fill(0); }
}
export function writePolicyManifest(root: string, policy: { name: string; domain: string; ablateLessonIds: string[]; note: string; recommendations?: readonly { id: string; weight: number }[]; }): string {
  const path = join(root, '.omx', 'atelier', 'lessons', 'policy-manifest.json');
  mkdirSync(join(root, '.omx', 'atelier', 'lessons'), { recursive: true });
  const recommendations = policy.recommendations ?? policy.ablateLessonIds.map(id => ({ id, weight: 1 / Math.max(1, policy.ablateLessonIds.length) }));
  writeValidatedJsonSync(
    path,
    { ...policy, recommendations, writtenAt: new Date().toISOString() },
    parsePolicyManifest,
    { indent: 2 },
  );
  return path;
}
