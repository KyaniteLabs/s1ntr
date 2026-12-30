import { ThompsonSampler, domainArmKey } from './ThompsonSampler.js';
import { DomainPrototype } from './DomainPrototype.js';
import { CreativeWorldModel } from './CreativeWorldModel.js';
import type { BehaviorVector } from './CreativeWorldModel.js';
import type { ConsolidatedPattern } from './MemoryConsolidator.js';
import { Logger } from '../utils/Logger.js';
export type RoutineConfidence = 'high' | 'medium' | 'low';
export interface ProceduralRoutine {
  key: string;
  domain: string;
  model: string;
  strategy: string;
  confidence: RoutineConfidence;
  expectedQuality: number;
  successCount: number;
  totalApplications: number;
  lastApplied: string;
  sourcePatternKey: string;
}
export interface ProceduralTierConfig {
  highConfidenceThreshold?: number;
  mediumConfidenceThreshold?: number;
  minEpisodeCount?: number;
  minPredictionQuality?: number;
  minSuccessRate?: number;
  maxRoutines?: number;
}
export interface PromotionResult { promoted: Array<{ pattern: ConsolidatedPattern; routine: ProceduralRoutine }>; demoted: string[]; totalRoutines: number; }
export interface ProceduralTierState { version: number; routines: ProceduralRoutine[]; config: ProceduralTierConfig; updatedAt: string; }
const DEFAULT_CONFIG: Required<ProceduralTierConfig> = { highConfidenceThreshold: 0.8, mediumConfidenceThreshold: 0.6, minEpisodeCount: 10, minPredictionQuality: 0.7, minSuccessRate: 0.8, maxRoutines: 50, };
export class ProceduralTier {
  private routines = new Map<string, ProceduralRoutine>();
  private readonly config: Required<ProceduralTierConfig>;
  private readonly modelSampler: ThompsonSampler<string>;
  private readonly _strategySampler: ThompsonSampler<string>;
  private readonly _prototype: DomainPrototype;
  private readonly worldModel?: CreativeWorldModel;
  constructor(
    deps: { modelSampler: ThompsonSampler<string>; strategySampler: ThompsonSampler<string>; prototype: DomainPrototype; worldModel?: CreativeWorldModel; },
    config?: ProceduralTierConfig,
  ) {
    this.config = { ...DEFAULT_CONFIG, ...config };
    this.modelSampler = deps.modelSampler;
    this._strategySampler = deps.strategySampler;
    this._prototype = deps.prototype;
    this.worldModel = deps.worldModel;
  }
  evaluateAndPromote(patterns: ConsolidatedPattern[]): PromotionResult {
    const promoted: Array<{ pattern: ConsolidatedPattern; routine: ProceduralRoutine }> = [];
    const demoted: string[] = [];
    for (const pattern of patterns) {
      if (!pattern.model || !pattern.strategy) continue;
      const key = pattern.key;
      const modelConfidence = this.modelSampler.getConfidence(domainArmKey(pattern.domain, pattern.model));
      if (modelConfidence < this.config.mediumConfidenceThreshold) continue;
      if (pattern.episodeCount < this.config.minEpisodeCount) continue;
      if (this.worldModel) {
        const prediction = this.worldModel.predict(this.makeBehaviorVector(pattern),);
        if (prediction && prediction.confidence > 0 && prediction.predicted < this.config.minPredictionQuality) continue;
      }
      const successRate = pattern.alpha / (pattern.alpha + pattern.beta);
      if (successRate < this.config.minSuccessRate) continue;
      if (pattern.strategy) {
        const strategyConfidence = this._strategySampler.getConfidence(domainArmKey(pattern.domain, pattern.strategy));
        if (strategyConfidence < this.config.mediumConfidenceThreshold) continue;
      }
      if (pattern.domain) {
        const centroid = this._prototype.getCentroid(pattern.domain);
        if (centroid && centroid.exampleCount > 0 && pattern.avgQuality < centroid.avgQuality * 0.5) continue;
      }
      const confidence: RoutineConfidence = modelConfidence >= this.config.highConfidenceThreshold ? 'high' : 'medium';
      const existing = this.routines.get(key);
      if (existing) {
        existing.confidence = confidence;
        existing.expectedQuality = pattern.avgQuality;
        existing.successCount++;
        existing.totalApplications++;
        existing.lastApplied = new Date().toISOString();
      } else {
        const routine: ProceduralRoutine = {
          key,
          domain: pattern.domain,
          model: pattern.model,
          strategy: pattern.strategy,
          confidence,
          expectedQuality: pattern.avgQuality,
          successCount: 1,
          totalApplications: 1,
          lastApplied: new Date().toISOString(),
          sourcePatternKey: pattern.key,
        };
        this.routines.set(key, routine);
        promoted.push({ pattern, routine });
      }
    }
    for (const [key, routine] of this.routines) {
      if (routine.confidence === 'low' || (routine.successCount / routine.totalApplications < this.config.minSuccessRate)) { demoted.push(key); }
    }
    if (this.routines.size > this.config.maxRoutines) {
      const sorted = Array.from(this.routines.entries()) .sort(([, a], [, b]) => this.routineValue(a) - this.routineValue(b));
      const excess = this.routines.size - this.config.maxRoutines;
      for (let i = 0; i < excess; i++) { demoted.push(sorted[i][0]); }
    }
    for (const key of demoted) { this.routines.delete(key); }
    Logger.info('ProceduralTier',
      `Promotion pass: ${promoted.length} promoted, ${demoted.length} demoted, ${this.routines.size} total`);
    return { promoted, demoted, totalRoutines: this.routines.size };
  }
  lookup(domain: string): ProceduralRoutine | null {
    let best: ProceduralRoutine | null = null;
    for (const routine of this.routines.values()) {
      if (routine.domain !== domain) continue;
      if (!best || this.routineValue(routine) > this.routineValue(best)) { best = routine; }
    }
    return best;
  }
  recordApplication(key: string, success: boolean): void {
    const routine = this.routines.get(key);
    if (!routine) return;
    routine.totalApplications++;
    if (success) { routine.successCount++; }
    routine.lastApplied = new Date().toISOString();
    const successRate = routine.successCount / routine.totalApplications;
    if (successRate < this.config.minSuccessRate * 0.5) { // 50% tolerance
      routine.confidence = 'low';
    }
  }
  getRoutine(key: string): ProceduralRoutine | null { return this.routines.get(key) ?? null; }
  getDomainRoutines(domain: string): ProceduralRoutine[] {
    const results: ProceduralRoutine[] = [];
    for (const routine of this.routines.values()) {
      if (routine.domain === domain) results.push(routine);
    }
    return results;
  }
  getAllRoutines(): ProceduralRoutine[] { return Array.from(this.routines.values()); }
  removeRoutines(keys: readonly string[]): string[] { return keys.filter(key => this.routines.delete(key)); }
  get routineCount(): number { return this.routines.size; }
  serialize(): ProceduralTierState { return { version: 1, routines: Array.from(this.routines.values()), config: this.config, updatedAt: new Date().toISOString(), }; }
  deserialize(state: ProceduralTierState): void {
    this.routines.clear();
    for (const r of state.routines) { this.routines.set(r.key, r); }
    Logger.info('ProceduralTier', `Loaded ${this.routines.size} routines`);
  }
  reset(): void { this.routines.clear(); }
  private routineValue(routine: ProceduralRoutine): number {
    const confidenceMultiplier = routine.confidence === 'high' ? 1.0 : routine.confidence === 'medium' ? 0.6 : 0.3;
    const successRate = routine.totalApplications > 0 ? routine.successCount / routine.totalApplications : 0;
    return routine.expectedQuality * confidenceMultiplier * successRate;
  }
  private makeBehaviorVector(pattern: ConsolidatedPattern): BehaviorVector {
    return {
      domain: pattern.domain,
      lineCount: 50, // Default estimate
      techniqueDiversity: 3,
      hasInteraction: 1,
      hasColor: 1,
      hasLoops: 1,
      hasFunctions: 0,
      hasClasses: 0,
      commentDensity: 0.1,
    };
  }
}
