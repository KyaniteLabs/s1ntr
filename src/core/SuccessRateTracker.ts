export interface SuccessRateConfig { windowSize?: number; explorationThreshold?: number; recoveryThreshold?: number; }
export interface SuccessRateSnapshot { successRate: number; attempts: number; successes: number; isHighExploration: boolean; highExplorationDuration: number; }
export class SuccessRateTracker {
  private readonly windowSize: number;
  private readonly explorationThreshold: number;
  private readonly recoveryThreshold: number;
  private readonly attempts: boolean[] = [];
  private isHighExploration = false;
  private highExplorationStartIndex = 0;
  constructor(config: SuccessRateConfig = {}) {
    this.windowSize = config.windowSize ?? 20;
    this.explorationThreshold = config.explorationThreshold ?? 0.2;
    this.recoveryThreshold = config.recoveryThreshold ?? 0.3;
  }
  recordAttempt(success: boolean): void {
    this.attempts.push(success);
    if (this.attempts.length > this.windowSize) { this.attempts.shift(); }
    this.updateExplorationMode();
  }
  getSuccessRate(): number {
    if (this.attempts.length === 0) { return 0; }
    const successes = this.attempts.filter(a => a).length;
    return successes / this.attempts.length;
  }
  getAttemptCount(): number { return this.attempts.length; }
  getSuccessCount(): number { return this.attempts.filter(a => a).length; }
  shouldExploreAggressively(): boolean { return this.isHighExploration; }
  getSnapshot(): SuccessRateSnapshot {
    return {
      successRate: this.getSuccessRate(),
      attempts: this.getAttemptCount(),
      successes: this.getSuccessCount(),
      isHighExploration: this.isHighExploration,
      highExplorationDuration: this.getHighExplorationDuration(),
    };
  }
  reset(): void {
    this.attempts.length = 0;
    this.isHighExploration = false;
    this.highExplorationStartIndex = 0;
  }
  getRecommendedCandidates(baseCandidates: number): number {
    if (this.isHighExploration) { return Math.max(baseCandidates + 2, Math.ceil(baseCandidates * 1.5)); }
    return baseCandidates;
  }
  getQualityThresholdMultiplier(): number {
    if (this.isHighExploration) { return 0.85; }
    return 1.0;
  }
  private updateExplorationMode(): void {
    const successRate = this.getSuccessRate();
    if (!this.isHighExploration) {
      if (this.attempts.length >= 5 && successRate < this.explorationThreshold) {
        this.isHighExploration = true;
        this.highExplorationStartIndex = this.attempts.length;
      }
    } else {
      if (successRate >= this.recoveryThreshold) {
        this.isHighExploration = false;
        this.highExplorationStartIndex = 0;
      }
    }
  }
  private getHighExplorationDuration(): number {
    if (!this.isHighExploration) { return 0; }
    return this.attempts.length - this.highExplorationStartIndex;
  }
}
export function createSuccessRateTracker(config?: SuccessRateConfig): SuccessRateTracker { return new SuccessRateTracker(config); }
