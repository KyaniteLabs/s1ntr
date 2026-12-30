import type { ArchiveEntry, PreferenceAction } from '../emergence/types.js';
export interface PreferencePair {
  winner: { id: string; descriptor: number[]; quality: number };
  loser: { id: string; descriptor: number[]; quality: number };
  source: PreferenceAction;
  channel: PreferenceChannel;
  confidence: number;
  capturedAt: string;
}
export type PreferenceChannel = 'human' | 'pseudo';
export interface PreferenceDataset {
  pairs: PreferencePair[];
  stats: { totalPairs: number; uniqueArtifacts: number; sources: Record<string, number>; avgConfidence: number; channels: Record<PreferenceChannel, number>; pseudoMassFraction: number; };
}
export interface PreferenceDatasetBuilderConfig {
  minConfidence?: number;
  includeInferred?: boolean;
  includeScoreGapPairs?: boolean;
  scoreGapThreshold?: number;
  maxPseudoMassRatio?: number;
}
const DEFAULT_MIN_CONFIDENCE = 0.3;
const DEFAULT_SCORE_GAP_THRESHOLD = 0.2;
const SCORE_GAP_CONFIDENCE = 0.4;
const SCORE_GAP_MAX_PAIRS_PER_WINNER = 2;
const DEFAULT_MAX_PSEUDO_MASS_RATIO = 0.5;
function descriptorDistance(a: ArchiveEntry, b: ArchiveEntry): number {
  const av = a.descriptor.values;
  const bv = b.descriptor.values;
  let sum = 0;
  for (let i = 0; i < Math.max(av.length, bv.length); i++) {
    const d = (av[i]?.value ?? 0) - (bv[i]?.value ?? 0);
    sum += d * d;
  }
  return Math.sqrt(sum);
}
function nearestNeighbors(anchor: ArchiveEntry, candidates: ArchiveEntry[], k: number): ArchiveEntry[] {
  return candidates .map(c => ({ c, d: descriptorDistance(anchor, c) })) .sort((x, y) => x.d - y.d || x.c.id.localeCompare(y.c.id)) .slice(0, k) .map(x => x.c);
}
function unorderedKey(a: string, b: string): string {
  return a < b ? `${a}\u0000${b}` : `${b}\u0000${a}`;
}
export class PreferenceDatasetBuilder {
  private readonly minConfidence: number;
  private readonly includeInferred: boolean;
  private readonly includeScoreGapPairs: boolean;
  private readonly scoreGapThreshold: number;
  private readonly maxPseudoMassRatio: number;
  constructor(config: PreferenceDatasetBuilderConfig = {}) {
    this.minConfidence = config.minConfidence ?? DEFAULT_MIN_CONFIDENCE;
    this.includeInferred = config.includeInferred ?? true;
    this.includeScoreGapPairs = config.includeScoreGapPairs ?? true;
    this.scoreGapThreshold = config.scoreGapThreshold ?? DEFAULT_SCORE_GAP_THRESHOLD;
    this.maxPseudoMassRatio = config.maxPseudoMassRatio ?? DEFAULT_MAX_PSEUDO_MASS_RATIO;
  }
  build(entries: ArchiveEntry[]): PreferenceDataset {
    const pairs: PreferencePair[] = [];
    for (const entry of entries) {
      if (!entry.preference) continue;
      if (entry.preference.action === 'pairwise-a' || entry.preference.action === 'pairwise-b') {
        const other = entries.find(e => e.id === entry.preference!.comparedTo);
        if (!other) continue;
        const winner = entry.preference.action === 'pairwise-a' ? entry : other;
        const loser = entry.preference.action === 'pairwise-a' ? other : entry;
        pairs.push(this.makePair(winner, loser, entry.preference.action, 1.0, entry.preference.capturedAt, 'human'));
      }
      if (entry.preference.action === 'pin' || entry.preference.action === 'favorite') {
        if (!this.includeInferred) continue;
        const unpinned = entries.filter(e => e.id !== entry.id && e.preference?.action !== 'pin' && e.preference?.action !== 'favorite',);
        const neighbors = nearestNeighbors(entry, unpinned, 3);
        for (const neighbor of neighbors) {
          pairs.push(this.makePair(
            entry, neighbor, entry.preference.action,
            0.6, // Inferred preference has lower confidence
            entry.preference!.capturedAt, 'human',
          ));
        }
      }
      if (entry.preference.action === 'branch' && this.includeInferred) {
        const others = entries.filter(e => e.id !== entry.id);
        const neighbors = nearestNeighbors(entry, others, 2);
        for (const neighbor of neighbors) { pairs.push(this.makePair( entry, neighbor, 'branch', 0.5, entry.preference!.capturedAt, 'human', )); }
      }
      if (entry.preference.action === 'reject') {
        const others = entries.filter(e => e.id !== entry.id && e.preference?.action !== 'reject');
        for (const neighbor of nearestNeighbors(entry, others, 3)) { pairs.push(this.makePair(neighbor, entry, 'reject', 0.8, entry.preference.capturedAt, 'human')); }
      }
      if (entry.preference.action === 'more-like-this') {
        if (!this.includeInferred) continue;
        const rejected = entries.filter(e => e.id !== entry.id && e.preference?.action === 'less-like-this',);
        for (const r of rejected.slice(0, 2)) { pairs.push(this.makePair( entry, r, 'more-like-this', 0.8, entry.preference!.capturedAt, 'human', )); }
      }
    }
    const humanPairs = pairs.filter(p => p.confidence >= this.minConfidence);
    const pseudoPairs: PreferencePair[] = [];
    if (this.includeInferred && this.includeScoreGapPairs) {
      const humanKeys = new Set(humanPairs.map(p => unorderedKey(p.winner.id, p.loser.id)));
      const candidates: Array<{ pair: PreferencePair; gap: number }> = [];
      const byScore = entries.filter(e => e.preference?.action !== 'reject').sort((a, b) => b.qualityScore - a.qualityScore);
      for (let i = 0; i < byScore.length; i++) {
        const winner = byScore[i];
        let made = 0;
        for (let j = byScore.length - 1; j > i && made < SCORE_GAP_MAX_PAIRS_PER_WINNER; j--) {
          const loser = byScore[j];
          const gap = winner.qualityScore - loser.qualityScore;
          if (gap < this.scoreGapThreshold) break;
          if (humanKeys.has(unorderedKey(winner.id, loser.id))) continue;
          candidates.push({ pair: this.makePair(winner, loser, 'score-gap', SCORE_GAP_CONFIDENCE, winner.archivedAt ?? new Date().toISOString(), 'pseudo',), gap, });
          made++;
        }
      }
      const humanMass = humanPairs.reduce((sum, p) => sum + p.confidence, 0);
      const budget = humanPairs.length > 0 ? humanMass * this.maxPseudoMassRatio : Infinity;
      let pseudoMass = 0;
      for (const { pair } of candidates.sort((a, b) => b.gap - a.gap)) {
        if (pair.confidence < this.minConfidence) continue;
        if (pseudoMass + pair.confidence > budget + 1e-9) break;
        pseudoPairs.push(pair);
        pseudoMass += pair.confidence;
      }
    }
    const filtered = [...humanPairs, ...pseudoPairs];
    const uniqueIds = new Set<string>();
    for (const p of filtered) {
      uniqueIds.add(p.winner.id);
      uniqueIds.add(p.loser.id);
    }
    const sources: Record<string, number> = {};
    const channels: Record<PreferenceChannel, number> = { human: 0, pseudo: 0 };
    let totalConf = 0;
    let pseudoConf = 0;
    for (const p of filtered) {
      sources[p.source] = (sources[p.source] ?? 0) + 1;
      channels[p.channel]++;
      totalConf += p.confidence;
      if (p.channel === 'pseudo') pseudoConf += p.confidence;
    }
    return {
      pairs: filtered,
      stats: {
        totalPairs: filtered.length,
        uniqueArtifacts: uniqueIds.size,
        sources,
        avgConfidence: filtered.length > 0 ? totalConf / filtered.length : 0,
        channels,
        pseudoMassFraction: totalConf > 0 ? pseudoConf / totalConf : 0,
      },
    };
  }
  addSyntheticPair(
    winner: ArchiveEntry, loser: ArchiveEntry, confidence: number,
  ): PreferencePair { return this.makePair(winner, loser, 'score-gap', confidence, new Date().toISOString(), 'pseudo'); }
  private makePair(
    winner: ArchiveEntry, loser: ArchiveEntry, source: PreferenceAction, confidence: number, capturedAt: string, channel: PreferenceChannel,
  ): PreferencePair {
    return {
      winner: { id: winner.id, descriptor: winner.descriptor.values.map(v => v.value), quality: winner.qualityScore, },
      loser: { id: loser.id, descriptor: loser.descriptor.values.map(v => v.value), quality: loser.qualityScore, },
      source,
      channel,
      confidence,
      capturedAt,
    };
  }
}
