import { sampleBeta } from '../compost/ModelRouter.js';
import { Logger } from '../utils/Logger.js';
export interface ThompsonConfig { minPulls: number; successThreshold: number; maxArms: number; explorationFloor: boolean; }
export interface ArmState { alpha: number; beta: number; pulls: number; totalReward: number; }
export interface SamplerState { version: number; arms: Array<{ key: string } & ArmState>; updatedAt: string; }
const DEFAULT_CONFIG: ThompsonConfig = { minPulls: 5, successThreshold: 0.7, maxArms: 100, explorationFloor: true, };
export const DOMAIN_ARM_SEPARATOR = '::';
export function domainArmKey(domain: string, arm: string): string {
  return `${domain}${DOMAIN_ARM_SEPARATOR}${arm}`;
}
export function armName(key: string): string {
  const i = key.indexOf(DOMAIN_ARM_SEPARATOR);
  return i === -1 ? key : key.slice(i + DOMAIN_ARM_SEPARATOR.length);
}
export function inDomain(domain: string): (key: string) => boolean {
  const prefix = `${domain}${DOMAIN_ARM_SEPARATOR}`;
  return key => key.startsWith(prefix);
}
export class ThompsonSampler<K extends string = string> {
  private arms = new Map<K, ArmState>();
  private readonly config: ThompsonConfig;
  constructor(config?: Partial<ThompsonConfig>) { this.config = { ...DEFAULT_CONFIG, ...config }; }
  select(include?: (key: K) => boolean): K | null {
    const candidates: Array<{ key: K; arm: ArmState }> = [];
    let underExplored: { key: K; pulls: number } | null = null;
    for (const [key, arm] of this.arms) {
      if (include && !include(key)) continue;
      if (arm.pulls >= this.config.minPulls) { candidates.push({ key, arm }); } else if (!underExplored || arm.pulls < underExplored.pulls) { underExplored = { key, pulls: arm.pulls }; }
    }
    if (candidates.length === 0) return null;
    if (this.config.explorationFloor && underExplored) return underExplored.key;
    let bestKey: K = candidates[0].key;
    let bestSample = -Infinity;
    for (const { key, arm } of candidates) {
      const sample = sampleBeta(arm.alpha, arm.beta);
      if (sample > bestSample) {
        bestSample = sample;
        bestKey = key;
      }
    }
    return bestKey;
  }
  bestByMean(include?: (key: K) => boolean): K | null {
    let bestKey: K | null = null;
    let bestMean = -Infinity;
    for (const [key, arm] of this.arms) {
      if (include && !include(key)) continue;
      if (arm.pulls === 0) continue;
      const mean = arm.totalReward / arm.pulls;
      if (mean > bestMean) {
        bestMean = mean;
        bestKey = key;
      }
    }
    return bestKey;
  }
  update(key: K, score: number): void {
    if (typeof score !== 'number' || !Number.isFinite(score)) {
      throw new RangeError(`ThompsonSampler.update: score must be finite (got ${String(score)})`);
    }
    const arm = this.getOrCreateArm(key);
    if (!arm) {
      Logger.warn('ThompsonSampler', `Arm cap (${this.config.maxArms}) reached with no explored arm to evict; outcome for "${key}" not recorded`);
      return;
    }
    arm.pulls++;
    arm.totalReward += score;
    if (score >= this.config.successThreshold) { arm.alpha += 1; } else { arm.beta += 1; }
  }
  getConfidence(key: K): number {
    const arm = this.arms.get(key);
    if (!arm || arm.pulls === 0) return 0;
    return arm.alpha / (arm.alpha + arm.beta);
  }
  getSample(key: K): number {
    const arm = this.arms.get(key);
    if (!arm) return 0.5;
    return sampleBeta(arm.alpha, arm.beta);
  }
  getArms(): Map<K, ArmState> { return new Map(this.arms); }
  getArmStats(key: K): ArmState | null {
    const arm = this.arms.get(key);
    return arm ? { ...arm } : null;
  }
  isReady(include?: (key: K) => boolean): boolean {
    for (const [key, arm] of this.arms) {
      if (include && !include(key)) continue;
      if (arm.pulls >= this.config.minPulls) return true;
    }
    return false;
  }
  get totalPulls(): number {
    let total = 0;
    for (const arm of this.arms.values()) total += arm.pulls;
    return total;
  }
  serialize(): SamplerState {
    return { version: 1, arms: Array.from(this.arms.entries()).map(([key, arm]) => ({ key: key as string, ...arm, })), updatedAt: new Date().toISOString(), };
  }
  deserialize(state: SamplerState): void {
    if (!state || typeof state !== 'object' || !Array.isArray(state.arms)) {
      throw new RangeError('ThompsonSampler.deserialize: state.arms must be an array');
    }
    const nextArms = new Map<K, ArmState>();
    for (const arm of state.arms) {
      if (!arm || typeof arm !== 'object' || typeof arm.key !== 'string' || arm.key.length === 0
        || typeof arm.alpha !== 'number' || !Number.isFinite(arm.alpha) || arm.alpha <= 0
        || typeof arm.beta !== 'number' || !Number.isFinite(arm.beta) || arm.beta <= 0
        || typeof arm.pulls !== 'number' || !Number.isFinite(arm.pulls) || arm.pulls < 0
        || typeof arm.totalReward !== 'number' || !Number.isFinite(arm.totalReward)) {
        throw new RangeError(`ThompsonSampler.deserialize: invalid arm state for "${arm?.key}"`);
      }
      nextArms.set(arm.key as K, { alpha: arm.alpha, beta: arm.beta, pulls: arm.pulls, totalReward: arm.totalReward, });
    }
    this.arms.clear();
    for (const [key, arm] of nextArms) this.arms.set(key, arm);
    Logger.info('ThompsonSampler', `Loaded ${this.arms.size} arms from persisted state`);
  }
  reset(): void { this.arms.clear(); }
  private getOrCreateArm(key: K): ArmState | null {
    let arm = this.arms.get(key);
    if (!arm) {
      if (this.arms.size >= this.config.maxArms) {
        let worstMean = Infinity;
        let worstKey: K | null = null;
        for (const [k, a] of this.arms) {
          if (a.pulls < this.config.minPulls) continue;
          const mean = a.totalReward / a.pulls;
          if (mean < worstMean) {
            worstMean = mean;
            worstKey = k;
          }
        }
        if (worstKey === null) return null;
        this.arms.delete(worstKey);
      }
      arm = { alpha: 1, beta: 1, pulls: 0, totalReward: 0 };
      this.arms.set(key, arm);
    }
    return arm;
  }
}
