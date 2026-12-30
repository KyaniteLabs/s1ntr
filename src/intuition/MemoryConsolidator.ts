import { createHash } from 'node:crypto';
import { ThompsonSampler, domainArmKey } from './ThompsonSampler.js';
import { DomainPrototype } from './DomainPrototype.js';
import { IntuitionCache } from './IntuitionCache.js';
import { ForgettingCurve } from './ForgettingCurve.js';
import { Logger } from '../utils/Logger.js';
import { EvidenceConsolidationCoordinator, type ConsolidationEvidence, type EvidenceConsolidationResult, } from './EvidenceConsolidationCoordinator.js';
export interface ConsolidationEpisode {
  id?: string;
  domain: string;
  output: string;
  qualityScore: number;
  model?: string;
  strategy?: string;
  timestamp: string;
  embedding?: number[];
}
export interface ConsolidatedPattern {
  key: string;
  domain: string;
  model?: string;
  strategy?: string;
  alpha: number;
  beta: number;
  episodeCount: number;
  avgQuality: number;
  qualityVariance: number;
  bestQuality: number;
  worstQuality: number;
  retention: number;
  lastUpdated: string;
  createdAt: string;
}
export interface ConsolidationResult {
  episodesProcessed: number;
  duplicatesSkipped: number;
  patternsCreated: number;
  patternsPruned: number;
  prototypeUpdates: number;
  durationMs: number;
  byDomain: Record<string, { episodes: number; patterns: number; avgQuality: number; }>;
}
export interface ConsolidatorConfig {
  successThreshold?: number;
  minEpisodesForPattern?: number;
  maxPatterns?: number;
  retentionStability?: number;
  maxAgeDays?: number;
  updatePrototypes?: boolean;
}
interface PatternStore { version: number; patterns: ConsolidatedPattern[]; lastConsolidation: string; totalEpisodesProcessed: number; episodeIds?: string[]; }
const DEFAULT_CONFIG: Required<ConsolidatorConfig> = { successThreshold: 0.7, minEpisodesForPattern: 2, maxPatterns: 200, retentionStability: 10, maxAgeDays: 90, updatePrototypes: true, };
export class MemoryConsolidator {
  private patterns = new Map<string, ConsolidatedPattern>();
  private readonly config: Required<ConsolidatorConfig>;
  private readonly evidenceCoordinator = new EvidenceConsolidationCoordinator();
  private totalEpisodesProcessed = 0;
  private readonly seenEpisodes = new Set<string>();
  private readonly modelSampler?: ThompsonSampler<string>;
  private readonly strategySampler?: ThompsonSampler<string>;
  private readonly prototype?: DomainPrototype;
  private readonly _cache?: IntuitionCache;
  private readonly clock: () => number;
  private readonly forgettingCurve: ForgettingCurve;
  constructor(
    deps?: { modelSampler?: ThompsonSampler<string>; strategySampler?: ThompsonSampler<string>; prototype?: DomainPrototype; cache?: IntuitionCache; clock?: () => number; },
    config?: ConsolidatorConfig,
  ) {
    this.config = { ...DEFAULT_CONFIG, ...config };
    this.clock = deps?.clock ?? (() => Date.now());
    this.forgettingCurve = new ForgettingCurve({ stability: this.config.retentionStability, maxAgeDays: this.config.maxAgeDays, now: this.clock, });
    this.modelSampler = deps?.modelSampler;
    this.strategySampler = deps?.strategySampler;
    this.prototype = deps?.prototype;
    this._cache = deps?.cache;
  }
  consolidate(batch: ConsolidationEpisode[]): ConsolidationResult {
    const start = Date.now();
    const episodes: ConsolidationEpisode[] = [];
    for (const ep of batch) {
      const identity = MemoryConsolidator.episodeIdentity(ep);
      if (this.seenEpisodes.has(identity)) continue;
      this.seenEpisodes.add(identity);
      episodes.push(ep);
    }
    const duplicatesSkipped = batch.length - episodes.length;
    const byDomain: Record<string, { episodes: number; patterns: number; qualitySum: number }> = {};
    for (const ep of episodes) {
      if (!byDomain[ep.domain]) byDomain[ep.domain] = { episodes: 0, patterns: 0, qualitySum: 0 };
      byDomain[ep.domain].episodes++;
      byDomain[ep.domain].qualitySum += ep.qualityScore;
    }
    const groups = this.groupEpisodes(episodes);
    let patternsCreated = 0;
    let prototypeUpdates = 0;
    const qualifiedKeys = new Set<string>();
    for (const [key, groupEpisodes] of groups.entries()) {
      if (groupEpisodes.length < this.config.minEpisodesForPattern) continue;
      qualifiedKeys.add(key);
      const pattern = this.extractPattern(key, groupEpisodes);
      const existing = this.patterns.get(key);
      if (existing) { this.mergePattern(existing, pattern); } else {
        this.patterns.set(key, pattern);
        patternsCreated++;
      }
      if (byDomain[pattern.domain]) byDomain[pattern.domain].patterns++;
    }
    for (const ep of episodes) {
      this.updateThompsonFromEpisode(ep, qualifiedKeys);
      if (this.config.updatePrototypes && qualifiedKeys.has(ep.domain)) { prototypeUpdates += this.updatePrototypeFromEpisode(ep); }
    }
    this.applyRetentionDecay();
    const patternsPruned = this.pruneStale();
    this.totalEpisodesProcessed += episodes.length;
    const domainSummary: ConsolidationResult['byDomain'] = {};
    for (const [domain, stats] of Object.entries(byDomain)) {
      domainSummary[domain] = { episodes: stats.episodes, patterns: stats.patterns, avgQuality: stats.episodes > 0 ? stats.qualitySum / stats.episodes : 0, };
    }
    const durationMs = Date.now() - start;
    Logger.info('MemoryConsolidator',
      `Consolidated ${episodes.length} episodes (${duplicatesSkipped} duplicates skipped) → ${patternsCreated} patterns, ` +
      `${patternsPruned} pruned, ${prototypeUpdates} prototype updates (${durationMs}ms)`);
    return { episodesProcessed: episodes.length, duplicatesSkipped, patternsCreated, patternsPruned, prototypeUpdates, durationMs, byDomain: domainSummary, };
  }
  consolidateEvidence(
    evidence: readonly ConsolidationEvidence[], now?: Date,
  ): EvidenceConsolidationResult { return this.evidenceCoordinator.consolidate(evidence, now); }
  getPattern(key: string): ConsolidatedPattern | null { return this.patterns.get(key) ?? null; }
  getPatternsByDomain(domain: string): ConsolidatedPattern[] {
    const results: ConsolidatedPattern[] = [];
    for (const pattern of this.patterns.values()) {
      if (pattern.domain === domain) results.push(pattern);
    }
    return results;
  }
  getAllPatterns(): ConsolidatedPattern[] { return Array.from(this.patterns.values()); }
  removePatterns(keys: readonly string[]): string[] { return keys.filter(key => this.patterns.delete(key)); }
  get patternCount(): number { return this.patterns.size; }
  get processedCount(): number { return this.totalEpisodesProcessed; }
  getCache(): IntuitionCache | undefined { return this._cache; }
  reset(): void {
    this.patterns.clear();
    this.seenEpisodes.clear();
    this.totalEpisodesProcessed = 0;
  }
  serialize(): PatternStore {
    return {
      version: 1,
      patterns: Array.from(this.patterns.values()),
      lastConsolidation: new Date(this.clock()).toISOString(),
      totalEpisodesProcessed: this.totalEpisodesProcessed,
      episodeIds: Array.from(this.seenEpisodes),
    };
  }
  deserialize(state: PatternStore): void {
    this.patterns.clear();
    for (const p of state.patterns) { this.patterns.set(p.key, p); }
    this.totalEpisodesProcessed = state.totalEpisodesProcessed ?? 0;
    this.seenEpisodes.clear();
    for (const id of state.episodeIds ?? []) this.seenEpisodes.add(id);
    Logger.info('MemoryConsolidator', `Loaded ${this.patterns.size} consolidated patterns`);
  }
  private static episodeIdentity(ep: ConsolidationEpisode): string {
    if (ep.id) return `id:${ep.id}`;
    const content = JSON.stringify([ep.domain, ep.model ?? null, ep.strategy ?? null, ep.timestamp, ep.qualityScore, ep.output,]);
    return `sha256:${createHash('sha256').update(content).digest('hex')}`;
  }
  private groupEpisodes(episodes: ConsolidationEpisode[]): Map<string, ConsolidationEpisode[]> {
    const groups = new Map<string, ConsolidationEpisode[]>();
    for (const ep of episodes) {
      const keys: string[] = [ep.domain];
      if (ep.model) {
        keys.push(`${ep.domain}:${ep.model}`);
        if (ep.strategy) {
          keys.push(`${ep.domain}:${ep.model}:${ep.strategy}`);
        }
      }
      for (const key of keys) {
        const group = groups.get(key) ?? [];
        group.push(ep);
        groups.set(key, group);
      }
    }
    return groups;
  }
  private extractPattern(key: string, episodes: ConsolidationEpisode[]): ConsolidatedPattern {
    const parts = key.split(':');
    const domain = parts[0];
    const model = parts[1];
    const strategy = parts[2];
    const scores = episodes.map(e => e.qualityScore);
    const successes = scores.filter(s => s >= this.config.successThreshold).length;
    const failures = scores.length - successes;
    const avgQuality = scores.reduce((a, b) => a + b, 0) / scores.length;
    const variance = scores.length > 1 ? scores.reduce((sum, s) => sum + (s - avgQuality) ** 2, 0) / scores.length : 0;
    const latestTimestamp = episodes .map(e => e.timestamp) .sort() .pop() ?? new Date(this.clock()).toISOString();
    const now = new Date(this.clock()).toISOString();
    return {
      key,
      domain,
      model,
      strategy,
      alpha: successes + 1,   // Beta prior α=1
      beta: failures + 1,     // Beta prior β=1
      episodeCount: episodes.length,
      avgQuality,
      qualityVariance: Math.min(1, variance * 4), // Scale variance to 0-1
      bestQuality: Math.max(...scores),
      worstQuality: Math.min(...scores),
      retention: 1.0,
      lastUpdated: latestTimestamp,
      createdAt: now,
    };
  }
  private mergePattern(existing: ConsolidatedPattern, incoming: ConsolidatedPattern): void {
    const n1 = existing.episodeCount;
    const n2 = incoming.episodeCount;
    const total = n1 + n2;
    const meanShift = existing.avgQuality - incoming.avgQuality;
    const pooledScaledVariance = total > 0 ? (existing.qualityVariance * n1 + incoming.qualityVariance * n2) / total + 4 * (n1 * n2 * meanShift * meanShift) / (total * total) : 0;
    existing.alpha += incoming.alpha - 1;
    existing.beta += incoming.beta - 1;
    existing.episodeCount = total;
    existing.avgQuality = total > 0 ? (existing.avgQuality * n1 + incoming.avgQuality * n2) / total : 0;
    existing.bestQuality = Math.max(existing.bestQuality, incoming.bestQuality);
    existing.worstQuality = Math.min(existing.worstQuality, incoming.worstQuality);
    existing.qualityVariance = Math.min(1, pooledScaledVariance);
    if (new Date(incoming.lastUpdated).getTime() > new Date(existing.lastUpdated).getTime()) { existing.lastUpdated = incoming.lastUpdated; }
    existing.retention = 1.0;
  }
  private updateThompsonFromEpisode(ep: ConsolidationEpisode, qualifiedKeys: ReadonlySet<string>): void {
    if (!ep.model) return;
    const success = ep.qualityScore >= this.config.successThreshold;
    const reward = success ? this.config.successThreshold + 0.1 : this.config.successThreshold - 0.2;
    if (this.modelSampler && qualifiedKeys.has(`${ep.domain}:${ep.model}`)) { this.modelSampler.update(domainArmKey(ep.domain, ep.model), reward); }
    if (this.strategySampler && ep.strategy && qualifiedKeys.has(`${ep.domain}:${ep.model}:${ep.strategy}`)) { this.strategySampler.update(domainArmKey(ep.domain, ep.strategy), reward); }
  }
  private updatePrototypeFromEpisode(ep: ConsolidationEpisode): number {
    if (!this.prototype || !ep.embedding || ep.qualityScore < this.config.successThreshold) return 0;
    return this.prototype.addExample(ep.domain, ep.embedding, ep.qualityScore) ? 1 : 0;
  }
  private applyRetentionDecay(): void {
    const now = this.clock();
    for (const pattern of this.patterns.values()) {
      pattern.retention = this.forgettingCurve.computeRetention({ lastUpdated: pattern.lastUpdated, quality: pattern.avgQuality }, now,).retention;
    }
  }
  private pruneStale(): number {
    let pruned = 0;
    const now = this.clock();
    const maxAgeMs = this.config.maxAgeDays * 24 * 60 * 60 * 1000;
    const toDelete: string[] = [];
    for (const [key, pattern] of this.patterns.entries()) {
      const age = now - new Date(pattern.lastUpdated).getTime();
      if (age > maxAgeMs && pattern.retention < 0.05) { toDelete.push(key); }
    }
    for (const key of toDelete) {
      this.patterns.delete(key);
      pruned++;
    }
    if (this.patterns.size > this.config.maxPatterns) {
      const sorted = Array.from(this.patterns.entries()) .sort(([, a], [, b]) => a.retention - b.retention);
      const excess = this.patterns.size - this.config.maxPatterns;
      for (let i = 0; i < excess && i < sorted.length; i++) {
        this.patterns.delete(sorted[i][0]);
        pruned++;
      }
    }
    return pruned;
  }
}
