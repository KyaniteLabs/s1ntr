import { NoveltyIndex } from './NoveltyIndex.js';
import { TemporalStructureAnalyzer } from './TemporalStructureAnalyzer.js';
import { PerturbationProbe } from './PerturbationProbe.js';
import type { ArchiveEntry, BehaviorDescriptor, EmergenceSignals, LineageRecord } from './types.js';
export interface EmergenceCriticConfig {
  noveltyWeight?: number;
  structureWeight?: number;
  temporalWeight?: number;
  resilienceWeight?: number;
  fertilityWeight?: number;
  aestheticWeight?: number;
}
const DEFAULT_WEIGHTS = { novelty: 0.25, structure: 0.2, temporal: 0.15, resilience: 0.15, fertility: 0.15, aesthetic: 0.1, };
export interface CriticResult {
  signals: EmergenceSignals;
  composite: number;
  breakdown: Array<{ signal: string; value: number; weight: number; contribution: number }>;
  mode: 'full' | 'quick';
}
export class EmergenceCritic {
  private readonly noveltyIndex: NoveltyIndex;
  private readonly temporalAnalyzer: TemporalStructureAnalyzer;
  private readonly perturbationProbe: PerturbationProbe;
  private readonly weights: typeof DEFAULT_WEIGHTS;
  constructor(config: EmergenceCriticConfig = {}) {
    this.noveltyIndex = new NoveltyIndex();
    this.temporalAnalyzer = new TemporalStructureAnalyzer();
    this.perturbationProbe = new PerturbationProbe();
    const weights = {
      novelty: config.noveltyWeight ?? DEFAULT_WEIGHTS.novelty,
      structure: config.structureWeight ?? DEFAULT_WEIGHTS.structure,
      temporal: config.temporalWeight ?? DEFAULT_WEIGHTS.temporal,
      resilience: config.resilienceWeight ?? DEFAULT_WEIGHTS.resilience,
      fertility: config.fertilityWeight ?? DEFAULT_WEIGHTS.fertility,
      aesthetic: config.aestheticWeight ?? DEFAULT_WEIGHTS.aesthetic,
    };
    for (const [key, value] of Object.entries(weights)) {
      if (!Number.isFinite(value) || value < 0) {
        throw new Error(`EmergenceCritic: ${key} weight must be a finite non-negative number`);
      }
    }
    const total = Object.values(weights).reduce((a, b) => a + b, 0);
    if (total <= 0) throw new Error('EmergenceCritic: at least one weight must be positive');
    this.weights = {
      novelty: weights.novelty / total,
      structure: weights.structure / total,
      temporal: weights.temporal / total,
      resilience: weights.resilience / total,
      fertility: weights.fertility / total,
      aesthetic: weights.aesthetic / total,
    };
  }
  evaluateFull(params: { output: string; descriptor: BehaviorDescriptor; qualityScore: number; archive: ArchiveEntry[]; lineage?: LineageRecord; extractFn?: (output: string) => BehaviorDescriptor; }): CriticResult {
    const { output, descriptor, qualityScore, archive, lineage, extractFn } = params;
    const noveltyAssessment = this.noveltyIndex.assess(descriptor, archive);
    const novelty = noveltyAssessment.score;
    const temporalResult = this.temporalAnalyzer.analyze(output);
    const structure = temporalResult.structure;
    const temporalRichness = temporalResult.temporalRichness;
    let perturbationResilience: number;
    if (extractFn) {
      const probeResult = this.perturbationProbe.probe(output, descriptor, extractFn);
      perturbationResilience = probeResult.resilience;
    } else { perturbationResilience = this.perturbationProbe.quickEstimate(descriptor); }
    const fertility = this.computeFertility(novelty, qualityScore, descriptor, archive, lineage);
    const aesthetic = this.computeAesthetic(qualityScore, descriptor);
    const signals: EmergenceSignals = {
      novelty: this.clamp(novelty),
      noveltyInsufficient: noveltyAssessment.insufficient,
      structure: this.clamp(structure),
      temporalRichness: this.clamp(temporalRichness),
      perturbationResilience: this.clamp(perturbationResilience),
      fertility: this.clamp(fertility),
      aesthetic: this.clamp(aesthetic),
    };
    return this.buildResult(signals, 'full');
  }
  evaluateQuick(params: { descriptor: BehaviorDescriptor; qualityScore: number; archive: ArchiveEntry[]; output: string; lineage?: LineageRecord; }): CriticResult {
    const { descriptor, qualityScore, archive, output, lineage } = params;
    const noveltyAssessment = this.noveltyIndex.assess(descriptor, archive);
    const novelty = noveltyAssessment.score;
    const temporalResult = this.temporalAnalyzer.analyze(output);
    const perturbationResilience = this.perturbationProbe.quickEstimate(descriptor);
    const fertility = this.computeFertility(novelty, qualityScore, descriptor, archive, lineage);
    const aesthetic = this.computeAesthetic(qualityScore, descriptor);
    const signals: EmergenceSignals = {
      novelty: this.clamp(novelty),
      noveltyInsufficient: noveltyAssessment.insufficient,
      structure: this.clamp(temporalResult.structure),
      temporalRichness: this.clamp(temporalResult.temporalRichness),
      perturbationResilience: this.clamp(perturbationResilience),
      fertility: this.clamp(fertility),
      aesthetic: this.clamp(aesthetic),
    };
    return this.buildResult(signals, 'quick');
  }
  private computeFertility(
    novelty: number, quality: number, descriptor: BehaviorDescriptor, archive: ArchiveEntry[], lineage?: LineageRecord,
  ): number {
    const values = descriptor.values.map(v => v.value);
    const mean = values.reduce((a, b) => a + b, 0) / values.length;
    const variance = values.reduce((sum, v) => sum + (v - mean) ** 2, 0) / values.length;
    const diversityBonus = Math.min(1, variance * 4);
    let lineageBonus = 0;
    if (lineage?.parentIds && lineage.parentIds.length > 0) {
      const parentEntries = archive.filter(e => lineage.parentIds.includes(e.lineage.artifactId));
      if (parentEntries.length > 0) {
        const parentFertility = parentEntries.reduce((s, e) => s + e.signals.fertility, 0) / parentEntries.length;
        lineageBonus = parentFertility * 0.2;
      }
    }
    const nearest = this.noveltyIndex.findNearest(descriptor, archive, 3);
    const avgNearestDist = nearest.length > 0 ? nearest.reduce((s, n) => s + n.distance, 0) / nearest.length : 1;
    const nicheBonus = Math.min(0.3, avgNearestDist * 0.3);
    return (novelty * 0.25) + (quality * 0.25) + (diversityBonus * 0.2) + (lineageBonus) + (nicheBonus);
  }
  private computeAesthetic(qualityScore: number, descriptor: BehaviorDescriptor): number {
    const values = descriptor.values.map(v => v.value);
    const extremes = values.filter(v => v < 0.1 || v > 0.9).length;
    const balance = 1 - (extremes / values.length) * 0.5;
    return (qualityScore * 0.7) + (balance * 0.3);
  }
  private buildResult(signals: EmergenceSignals, mode: 'full' | 'quick'): CriticResult {
    const breakdown = [
      { signal: 'novelty', value: signals.novelty, weight: this.weights.novelty, contribution: signals.novelty * this.weights.novelty },
      { signal: 'structure', value: signals.structure, weight: this.weights.structure, contribution: signals.structure * this.weights.structure },
      { signal: 'temporalRichness', value: signals.temporalRichness, weight: this.weights.temporal, contribution: signals.temporalRichness * this.weights.temporal },
      { signal: 'perturbationResilience', value: signals.perturbationResilience, weight: this.weights.resilience, contribution: signals.perturbationResilience * this.weights.resilience },
      { signal: 'fertility', value: signals.fertility, weight: this.weights.fertility, contribution: signals.fertility * this.weights.fertility },
      { signal: 'aesthetic', value: signals.aesthetic, weight: this.weights.aesthetic, contribution: signals.aesthetic * this.weights.aesthetic },
    ];
    if (signals.noveltyInsufficient) {
      const novelty = breakdown[0];
      const total = breakdown.reduce((sum, b) => sum + b.weight, 0);
      const remaining = total - novelty.weight;
      novelty.weight = 0;
      novelty.contribution = 0;
      if (remaining > 0) {
        for (const b of breakdown.slice(1)) {
          b.weight = (b.weight * total) / remaining;
          b.contribution = b.value * b.weight;
        }
      }
    }
    const composite = breakdown.reduce((sum, b) => sum + b.contribution, 0);
    return { signals, composite, breakdown, mode };
  }
  private clamp(value: number): number {
    if (!Number.isFinite(value)) return 0;
    return Math.min(1, Math.max(0, value));
  }
  getNoveltyIndex(): NoveltyIndex { return this.noveltyIndex; }
  getTemporalAnalyzer(): TemporalStructureAnalyzer { return this.temporalAnalyzer; }
  getPerturbationProbe(): PerturbationProbe { return this.perturbationProbe; }
}
