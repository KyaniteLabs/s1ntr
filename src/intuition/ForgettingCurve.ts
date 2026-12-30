export interface DecayableItem { lastUpdated: string; quality: number; reinforcementCount?: number; }
export interface DecayResult { retention: number; daysSinceUpdate: number; effectiveStability: number; value: number; shouldPrune: boolean; }
export interface ForgettingCurveConfig {
  stability?: number;
  pruneThreshold?: number;
  maxAgeDays?: number;
  spacingEffect?: boolean;
  reinforcementBoost?: number;
  maxStability?: number;
  now?: () => number;
}
export interface DecaySummary { totalItems: number; strongItems: number; weakItems: number; criticalItems: number; avgRetention: number; avgValue: number; }
const DEFAULT_CONFIG: Required<ForgettingCurveConfig> = { stability: 10, pruneThreshold: 0.05, maxAgeDays: 90, spacingEffect: true, reinforcementBoost: 0.2, maxStability: 100, now: () => Date.now(), };
const MS_PER_DAY = 1000 * 60 * 60 * 24;
export class ForgettingCurve {
  private readonly config: Required<ForgettingCurveConfig>;
  constructor(config?: ForgettingCurveConfig) { this.config = { ...DEFAULT_CONFIG, ...config }; }
  computeRetention(item: DecayableItem, nowMs: number = this.config.now()): DecayResult {
    const daysSinceUpdate = this.daysSince(item, nowMs);
    const effectiveStability = this.getEffectiveStability(item.reinforcementCount ?? 1);
    const retention = Math.exp(-daysSinceUpdate / effectiveStability);
    const value = retention * item.quality;
    const shouldPrune = retention < this.config.pruneThreshold || daysSinceUpdate > this.config.maxAgeDays;
    return { retention, daysSinceUpdate, effectiveStability, value, shouldPrune };
  }
  computeRetentionBatch(items: DecayableItem[], nowMs: number = this.config.now()): DecayResult[] { return items.map(item => this.computeRetention(item, nowMs)); }
  timeToThreshold(item: DecayableItem, threshold: number = 0.5): string | null {
    const current = this.computeRetention(item);
    if (current.retention <= threshold) return null;
    const daysToThreshold = -current.effectiveStability * Math.log(threshold);
    const targetDate = new Date(new Date(item.lastUpdated).getTime() + daysToThreshold * 24 * 60 * 60 * 1000);
    return targetDate.toISOString();
  }
  daysUntilPrune(item: DecayableItem, nowMs: number = this.config.now()): number {
    const effectiveStability = this.getEffectiveStability(item.reinforcementCount ?? 1);
    const retentionDays = -effectiveStability * Math.log(this.config.pruneThreshold);
    const pruneAtDays = Math.min(retentionDays, this.config.maxAgeDays);
    return Math.max(0, pruneAtDays - this.daysSince(item, nowMs));
  }
  private daysSince(item: DecayableItem, nowMs: number): number { return Math.max(0, (nowMs - new Date(item.lastUpdated).getTime()) / MS_PER_DAY); }
  summarize(items: DecayableItem[]): DecaySummary {
    if (items.length === 0) { return { totalItems: 0, strongItems: 0, weakItems: 0, criticalItems: 0, avgRetention: 0, avgValue: 0 }; }
    const results = this.computeRetentionBatch(items, this.config.now());
    let strong = 0, weak = 0, critical = 0;
    let retentionSum = 0, valueSum = 0;
    for (const r of results) {
      retentionSum += r.retention;
      valueSum += r.value;
      if (r.retention >= 0.5) strong++;
      else if (r.retention >= this.config.pruneThreshold) weak++;
      else critical++;
    }
    return { totalItems: items.length, strongItems: strong, weakItems: weak, criticalItems: critical, avgRetention: retentionSum / items.length, avgValue: valueSum / items.length, };
  }
  rankByValue<T extends DecayableItem>(items: T[], nowMs: number = this.config.now()): Array<{ item: T; result: DecayResult }> { return items .map(item => ({ item, result: this.computeRetention(item, nowMs) })) .sort((a, b) => b.result.value - a.result.value); }
  findPruneCandidates(items: DecayableItem[], nowMs: number = this.config.now()): Array<{ item: DecayableItem; result: DecayResult }> { return this.rankByValue(items, nowMs) .filter(({ result }) => result.shouldPrune) .reverse(); }
  getEffectiveStability(reinforcementCount: number): number {
    let stability = this.config.stability;
    if (this.config.spacingEffect && reinforcementCount > 1) {
      stability *= (1 + this.config.reinforcementBoost * (reinforcementCount - 1));
      stability = Math.min(stability, this.config.maxStability);
    }
    return stability;
  }
  getConfig(): Required<ForgettingCurveConfig> { return { ...this.config }; }
  static retention(daysSinceUpdate: number, stability: number = 10): number { return Math.exp(-daysSinceUpdate / stability); }
  static daysToThreshold(stability: number, threshold: number = 0.5): number { return -stability * Math.log(threshold); }
}
