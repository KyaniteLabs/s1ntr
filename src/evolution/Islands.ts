import { basename } from 'node:path';
import type { TrendScorePoint } from './PhaseTransitions.js';
export interface IslandResident { id: string; domain: string; score: number; seq?: number; }
export interface Island { domain: string; residents: IslandResident[]; immigrants: IslandResident[]; }
export interface MigrationRecord { epoch: number; from: string; to: string; migrants: IslandResident[]; }
export function islandsFromPoints(points: TrendScorePoint[]): Island[] {
  const byDomain = new Map<string, Map<string, IslandResident>>();
  for (const p of points) {
    if (!p.artifact) continue;
    let island = byDomain.get(p.domain);
    if (!island) { island = new Map(); byDomain.set(p.domain, island); }
    island.set(basename(p.artifact), { id: basename(p.artifact), domain: p.domain, score: p.score, seq: p.seq, });
  }
  const islands: Island[] = [];
  for (const [domain, residents] of byDomain) { islands.push({ domain, residents: Array.from(residents.values()).sort((a, b) => b.score - a.score), immigrants: [], }); }
  return islands.sort((a, b) => a.domain.localeCompare(b.domain));
}
export function ringNeighbor(islands: Island[], island: Island): Island {
  if (islands.length < 2) return island;
  const idx = islands.findIndex((i) => i.domain === island.domain);
  return islands[(idx + 1) % islands.length];
}
export function migrateOnce(islands: Island[], k: number, epoch: number): MigrationRecord[] {
  const records: MigrationRecord[] = [];
  for (const island of islands) {
    if (island.residents.length === 0) continue;
    const target = ringNeighbor(islands, island);
    if (target === island) continue;
    const migrants = island.residents.slice(0, k).map((m) => ({ ...m }));
    const known = new Set(target.immigrants.map((m) => m.id));
    for (const m of migrants) {
      if (!known.has(m.id)) target.immigrants.push(m);
    }
    records.push({ epoch, from: island.domain, to: target.domain, migrants });
  }
  return records;
}
export function runMigration(islands: Island[], epochs: number, k: number): MigrationRecord[] {
  const all: MigrationRecord[] = [];
  for (let e = 1; e <= epochs; e++) { all.push(...migrateOnce(islands, k, e)); }
  return all;
}
export function islandSummary(island: Island): { domain: string; residents: number; immigrants: number; top: IslandResident | null; } {
  return { domain: island.domain, residents: island.residents.length, immigrants: island.immigrants.length, top: island.residents[0] ?? null, };
}
