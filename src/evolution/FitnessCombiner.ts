export interface FitnessWeights { novelty: number; quality: number; technical: number; diversity: number; engagement: number; }
export const DEFAULT_FITNESS_WEIGHTS: FitnessWeights = {
  novelty: 0.375,
  quality: 0.375,
  technical: 0.15,
  diversity: 0.10,
  engagement: 0, // opt-in sensorium axis (ADR 0002); freed weight split across novelty+quality
};
export interface FitnessComponents { novelty: number; quality: number; technical: number; diversity: number; engagement: number; }
export interface RankedItem { id: string; fitness: number; components: FitnessComponents; }
export class FitnessCombiner {
  private weights: FitnessWeights;
  constructor(weights?: Partial<FitnessWeights>) {
    const next: FitnessWeights = { ...DEFAULT_FITNESS_WEIGHTS, ...weights };
    FitnessCombiner.assertValidWeights(next);
    this.weights = next;
  }
  calculate(components: FitnessComponents): number {
    const c = this.clampComponents(components);
    return c.novelty * this.weights.novelty + c.quality * this.weights.quality + c.technical * this.weights.technical + c.diversity * this.weights.diversity
      + c.engagement * this.weights.engagement;
  }
  calculateBatch(items: Array<{ id: string; components: FitnessComponents }>): RankedItem[] { return items.map(item => ({ id: item.id, fitness: this.calculate(item.components), components: item.components, })); }
  rank(items: Array<{ id: string; components: FitnessComponents }>): RankedItem[] { return this.calculateBatch(items).sort((a, b) => b.fitness - a.fitness); }
  setWeights(weights: Partial<FitnessWeights>): void {
    const next: FitnessWeights = { ...this.weights, ...weights };
    FitnessCombiner.assertValidWeights(next);
    this.weights = next;
  }
  getWeights(): FitnessWeights { return { ...this.weights }; }
  private static assertValidWeights(w: FitnessWeights): void {
    const vals = [w.novelty, w.quality, w.technical, w.diversity, w.engagement];
    if (!vals.every((v) => typeof v === 'number' && Number.isFinite(v) && v >= 0)) {
      throw new RangeError('Fitness weights must be non-negative finite numbers');
    }
    const sum = w.novelty + w.quality + w.technical + w.diversity + w.engagement;
    if (Math.abs(sum - 1.0) > 0.01) {
      throw new Error(`Fitness weights must sum to 1.0, got ${sum.toFixed(3)}`);
    }
  }
  private clampComponents(c: FitnessComponents): FitnessComponents {
    const vals = [c.novelty, c.quality, c.technical, c.diversity, c.engagement];
    if (!vals.every((v) => typeof v === 'number' && Number.isFinite(v))) {
      throw new RangeError('Fitness components must be finite numbers');
    }
    return {
      novelty: Math.max(0, Math.min(1, c.novelty)),
      quality: Math.max(0, Math.min(1, c.quality)),
      technical: Math.max(0, Math.min(1, c.technical)),
      diversity: Math.max(0, Math.min(1, c.diversity)),
      engagement: Math.max(0, Math.min(1, c.engagement)),
    };
  }
}
