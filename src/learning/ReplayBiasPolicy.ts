import type { ArchiveEntry } from '../emergence/types.js';
import type { TasteModelWeights } from './TasteModelTrainer.js';
import { TasteModelRuntime } from './TasteModelRuntime.js';
export interface ReplayBiasConfig { biasStrength?: number; minTasteScore?: number; }
const DEFAULT_BIAS_STRENGTH = 0.7;
const DEFAULT_MIN_TASTE = 0.5;
export class ReplayBiasPolicy {
  private readonly runtime: TasteModelRuntime;
  private readonly biasStrength: number;
  private readonly minTasteScore: number;
  constructor(config: ReplayBiasConfig = {}) {
    this.runtime = new TasteModelRuntime();
    this.biasStrength = config.biasStrength ?? DEFAULT_BIAS_STRENGTH;
    this.minTasteScore = config.minTasteScore ?? DEFAULT_MIN_TASTE;
  }
  loadModel(weights: TasteModelWeights): void { this.runtime.load(weights); }
  isModelLoaded(): boolean { return this.runtime.isLoaded(); }
  selectForReplay(entries: ArchiveEntry[], count: number): ArchiveEntry[] {
    if (!this.runtime.isLoaded()) { return entries .sort((a, b) => (b.signals.fertility + b.qualityScore) - (a.signals.fertility + a.qualityScore)) .slice(0, count); }
    return entries .map(entry => ({ entry, blendedScore: this.blendedScore(entry), })) .sort((a, b) => b.blendedScore - a.blendedScore) .filter(x => x.blendedScore >= this.minTasteScore)
      .slice(0, count)
      .map(x => x.entry);
  }
  blendedScore(entry: ArchiveEntry): number {
    const tasteScore = this.runtime.score(entry);
    const emergenceScore = (entry.signals.fertility * 0.4) + (entry.signals.novelty * 0.3) + (entry.qualityScore * 0.3);
    return (tasteScore * this.biasStrength) + (emergenceScore * (1 - this.biasStrength));
  }
  isTasteAligned(entry: ArchiveEntry): boolean {
    if (!this.runtime.isLoaded()) return true;
    return this.runtime.score(entry) >= this.minTasteScore;
  }
}
