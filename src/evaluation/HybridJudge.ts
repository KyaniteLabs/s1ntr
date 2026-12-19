/**
 * HybridJudge — Phase 11 Increment 4
 *
 * Scores candidates on both code quality (via ScoringEngine) and
 * creative/aesthetic quality (via AestheticCritic), then synthesizes
 * into a single HybridJudgment.
 *
 * By default the aesthetic critique runs synchronously before code scoring is
 * awaited; the paths are sequential, not parallel, and both read the same
 * code, so they are not independent channels. The judge delegates synthesis
 * to ConfidenceSynthesizer, whose confidence is a divergence heuristic, not a
 * calibrated probability. A blended score cannot pass when the two critics
 * majorly diverge.
 */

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
  private useLLM: boolean;

  constructor(options?: {
    scoringEngine?: ScoringEngine;
    aestheticCritic?: AestheticCritic;
    threshold?: number;
    weights?: HybridWeights;
    strategy?: string;
    useLLM?: boolean;
  }) {
    this.scoringEngine = options?.scoringEngine ?? new ScoringEngine();
    this.aestheticCritic = options?.aestheticCritic ?? new AestheticCritic();
    this.threshold = options?.threshold ?? DEFAULT_THRESHOLD;
    this.weights = { ...(options?.weights ?? DEFAULT_HYBRID_WEIGHTS) };
    this.useLLM = options?.useLLM ?? false;
    this.strategy = options?.strategy ?? 'comprehensive';
  }

  /**
   * Judge a candidate on both scoring paths (aesthetic first, then code).
   *
   * Returns a HybridJudgment with blended score, confidence report,
   * and pass/fail determination. Major divergence between the critics
   * blocks a pass regardless of the blended average.
   */
  async judge(candidate: EvaluationCandidate): Promise<HybridJudgment> {
    const scoringInput: ScoringInput = {
      output: candidate.code,
      domain: candidate.domain as import('../types/domains.js').Domain,
      prompt: candidate.prompt,
      previousOutputs: candidate.previousOutputs,
    };

    const aestheticReport = this.useLLM
      ? await this.aestheticCritic.critiqueWithLLM(candidate.code, candidate.domain, undefined, undefined, candidate.prompt)
      : this.aestheticCritic.critique(candidate.code);
    if (this.useLLM && !('usedLLM' in aestheticReport && aestheticReport.usedLLM)) {
      throw new Error('LLM evaluation requested but the critic returned only heuristic evidence');
    }
    const scoringResult = await this.scoringEngine.score(scoringInput, this.strategy);

    // Synthesize into confidence report
    // Map hybrid weights to synthesizer weights
    const synthWeights = {
      scoring: this.weights.code,
      aesthetic: this.weights.creative,
    };
    const confidence = synthesize(scoringResult, aestheticReport, synthWeights);

    // Blended score from the confidence report's quality
    const score = confidence.quality;
    const blendPasses = score >= this.threshold;
    const blockedByDisagreement = blendPasses && confidence.agreement === 'major-divergence';

    return {
      score,
      confidence,
      passed: blendPasses && !blockedByDisagreement,
      blockedByDisagreement,
      strategies: [scoringResult.strategy, this.useLLM ? 'aesthetic-llm' : 'aesthetic'],
    };
  }

  /**
   * Score a candidate using only the code quality path.
   * Useful for quick checks without aesthetic evaluation.
   */
  async judgeCodeOnly(candidate: EvaluationCandidate): Promise<HybridJudgment> {
    const scoringInput: ScoringInput = {
      output: candidate.code,
      domain: candidate.domain as import('../types/domains.js').Domain,
      prompt: candidate.prompt,
      previousOutputs: candidate.previousOutputs,
    };

    const scoringResult = await this.scoringEngine.score(scoringInput, this.strategy);

    // Create a minimal aesthetic report (neutral) for synthesis
    const neutralAesthetic: import('../aesthetic/types.js').AestheticReport = {
      score: 0.5,
      violations: [],
      passed: true,
      timestamp: Date.now(),
    };

    const confidence = synthesize(scoringResult, neutralAesthetic, { scoring: 1.0, aesthetic: 0.0 });

    return {
      score: scoringResult.score,
      confidence,
      passed: scoringResult.score >= this.threshold,
      blockedByDisagreement: false,
      strategies: [scoringResult.strategy],
    };
  }

  /** Update the quality threshold */
  setThreshold(threshold: number): void {
    this.threshold = threshold;
  }

  /** Get the current threshold */
  getThreshold(): number {
    return this.threshold;
  }
}
