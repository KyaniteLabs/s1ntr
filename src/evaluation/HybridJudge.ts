import { ScoringEngine, type ScoringInput } from '../core/ScoringEngine.js';
import { AestheticCritic } from '../aesthetic/AestheticCritic.js';
import { synthesize } from './ConfidenceSynthesizer.js';
import type { HybridJudgment, HybridWeights, EvaluationCandidate } from './types.js';
const DEFAULT_THRESHOLD = 0.6;
const DEFAULT_HYBRID_WEIGHTS: HybridWeights = { code: 0.5, creative: 0.5 };
export class HybridJudge {
  private scoringEngine: ScoringEngine;
  private aestheticCritic: AestheticCritic;
  private threshold: number;
  private weights: HybridWeights;
  private strategy: string;
  constructor(options?: { scoringEngine?: ScoringEngine; aestheticCritic?: AestheticCritic; threshold?: number; weights?: HybridWeights; strategy?: string; }) {
    this.scoringEngine = options?.scoringEngine ?? new ScoringEngine();
    this.aestheticCritic = options?.aestheticCritic ?? new AestheticCritic();
    this.threshold = options?.threshold ?? DEFAULT_THRESHOLD;
    this.weights = options?.weights ?? DEFAULT_HYBRID_WEIGHTS;
    this.strategy = options?.strategy ?? 'comprehensive';
  }
  async judge(candidate: EvaluationCandidate): Promise<HybridJudgment> {
    const scoringInput: ScoringInput = { output: candidate.code, domain: candidate.domain as import('../types/domains.js').Domain, prompt: candidate.prompt, previousOutputs: candidate.previousOutputs, };
    const aestheticReport = this.scoreAesthetic(candidate.code);
    const scoringResult = await this.scoringEngine.score(scoringInput, this.strategy);
    const synthWeights = { scoring: this.weights.code / (this.weights.code + this.weights.creative), aesthetic: this.weights.creative / (this.weights.code + this.weights.creative), };
    const confidence = synthesize(scoringResult, aestheticReport, synthWeights);
    const score = confidence.quality;
    const blendPasses = score >= this.threshold;
    const blockedByDisagreement = blendPasses && confidence.agreement === 'major-divergence';
    return { score, confidence, passed: blendPasses && !blockedByDisagreement, blockedByDisagreement, strategies: [scoringResult.strategy, 'aesthetic'], };
  }
  async judgeCodeOnly(candidate: EvaluationCandidate): Promise<HybridJudgment> {
    const scoringInput: ScoringInput = { output: candidate.code, domain: candidate.domain as import('../types/domains.js').Domain, prompt: candidate.prompt, previousOutputs: candidate.previousOutputs, };
    const scoringResult = await this.scoringEngine.score(scoringInput, this.strategy);
    const neutralAesthetic: import('../aesthetic/types.js').AestheticReport = { score: 0.5, violations: [], passed: true, timestamp: Date.now(), };
    const confidence = synthesize(scoringResult, neutralAesthetic, { scoring: 1.0, aesthetic: 0.0 });
    return { score: scoringResult.score, confidence, passed: scoringResult.score >= this.threshold, blockedByDisagreement: false, strategies: [scoringResult.strategy], };
  }
  private scoreAesthetic(code: string): import('../aesthetic/types.js').AestheticReport { return this.aestheticCritic.critique(code); }
  setThreshold(threshold: number): void { this.threshold = threshold; }
  getThreshold(): number { return this.threshold; }
}
