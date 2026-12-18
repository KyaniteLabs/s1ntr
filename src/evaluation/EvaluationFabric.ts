/**
 * EvaluationFabric — Phase 11 Increment 4
 *
 * Top-level orchestrator for the evaluation pipeline.
 * Takes a candidate + optional golden suite, runs the HybridJudge,
 * and returns a unified EvaluationFabricResult.
 *
 * Usage:
 *   const fabric = new EvaluationFabric();
 *   const result = await fabric.evaluate(candidate);
 *   // result.judgment.score, result.judgment.passed, etc.
 *
 * With golden suite:
 *   const result = await fabric.evaluateWithSuite(candidate, suite);
 *   // result.suiteResult has per-case pass/fail
 */

import type { AestheticCritic } from '../aesthetic/AestheticCritic.js';
import { goldenCaseRange, hasTrustedJudgment } from './goldenCaseRange.js';
import { HybridJudge } from './HybridJudge.js';
import type {
  EvaluationCandidate,
  EvaluationFabricConfig,
  EvaluationFabricResult,
  GoldenSuite,
  GoldenSuiteResult,
  GoldenCaseResult,
} from './types.js';

const DEFAULT_CONFIG: Required<EvaluationFabricConfig> = {
  qualityThreshold: 0.6,
  minConfidence: 0.3,
  scoringStrategy: 'comprehensive',
  hybridWeights: { code: 0.5, creative: 0.5 },
  useLLM: false,
};

export class EvaluationFabric {
  private judge: HybridJudge;
  private config: Required<EvaluationFabricConfig>;

  constructor(config?: EvaluationFabricConfig, private readonly aestheticCritic?: AestheticCritic) {
    this.config = resolveConfig(DEFAULT_CONFIG, config);
    this.judge = this.createJudge(this.config);
  }

  private createJudge(config: Required<EvaluationFabricConfig>): HybridJudge {
    return new HybridJudge({
      threshold: config.qualityThreshold,
      weights: config.hybridWeights,
      strategy: config.scoringStrategy,
      useLLM: config.useLLM,
      aestheticCritic: this.aestheticCritic,
    });
  }

  /**
   * Evaluate a single candidate.
   * Returns the hybrid judgment with timing metadata.
   */
  async evaluate(candidate: EvaluationCandidate): Promise<EvaluationFabricResult> {
    const start = Date.now();
    const { minConfidence } = this.config;
    const raw = await this.judge.judge(candidate);
    const judgment = { ...raw, passed: raw.passed && hasTrustedJudgment(raw, minConfidence) };
    const durationMs = Date.now() - start;

    return {
      judgment,
      durationMs,
      timestamp: new Date().toISOString(),
    };
  }

  /**
   * Evaluate a candidate against a golden suite.
   * Each golden case defines its own prompt and threshold — the candidate
   * is checked against every case's requirements.
   *
   * Note: the candidate is evaluated once; the same judgment is compared
   * against each golden case's thresholds. For suite runs where each case
   * needs its own generation, use a dedicated suite runner.
   *
   * The result is labelled `evaluationMode: 'single-judgment-threshold-sweep'`
   * and PromotionGate refuses it: it is not per-case task execution or
   * regression coverage (#1317).
   */
  async evaluateWithSuite(
    candidate: EvaluationCandidate,
    suite: GoldenSuite,
  ): Promise<EvaluationFabricResult> {
    const start = Date.now();
    const { minConfidence } = this.config;
    const { judgment } = await this.evaluate(candidate);
    const trusted = hasTrustedJudgment(judgment, minConfidence);

    // Compare the single judgment against each golden case
    const caseResults: GoldenCaseResult[] = suite.cases.map(goldenCase => {
      const range = goldenCaseRange(judgment.score, goldenCase);

      return {
        caseId: goldenCase.id,
        candidate,
        judgment,
        passed: trusted && range.passed,
        margin: range.margin,
      };
    });

    const passedCount = caseResults.filter(r => r.passed).length;
    const failedCount = caseResults.length - passedCount;
    const averageScore = caseResults.length > 0
      ? caseResults.reduce((sum, r) => sum + r.judgment.score, 0) / caseResults.length
      : 0;

    const suiteResult: GoldenSuiteResult = {
      suiteName: suite.name,
      caseResults,
      passed: passedCount,
      failed: failedCount,
      total: caseResults.length,
      averageScore: Math.round(averageScore * 1000) / 1000,
      suitePassed: caseResults.length > 0 && failedCount === 0,
      evaluationMode: 'single-judgment-threshold-sweep',
    };

    return {
      judgment,
      suiteResult,
      durationMs: Date.now() - start,
      timestamp: new Date().toISOString(),
    };
  }

  /** Quick quality check — returns just the score */
  async quickScore(code: string): Promise<number> {
    const result = await this.evaluate({ code });
    return result.judgment.score;
  }

  /** Get the current configuration */
  getConfig(): Required<EvaluationFabricConfig> {
    return { ...this.config, hybridWeights: { ...this.config.hybridWeights } };
  }

  /** Update configuration */
  setConfig(update: Partial<EvaluationFabricConfig>): void {
    const next = resolveConfig(this.config, update);
    this.judge = this.createJudge(next);
    this.config = next;
  }
}

function resolveConfig(
  base: Required<EvaluationFabricConfig>,
  config?: EvaluationFabricConfig,
): Required<EvaluationFabricConfig> {
  const qualityThreshold = config?.qualityThreshold ?? base.qualityThreshold;
  const minConfidence = config?.minConfidence ?? base.minConfidence;
  if (![qualityThreshold, minConfidence].every(v => Number.isFinite(v) && v >= 0 && v <= 1)) {
    throw new RangeError('Quality and confidence thresholds must be within [0, 1]');
  }
  const hybridWeights = { ...(config?.hybridWeights ?? base.hybridWeights) };
  const { code, creative } = hybridWeights;
  if (!Number.isFinite(code + creative) || code < 0 || creative < 0 || code + creative <= 0) {
    throw new RangeError('Hybrid weights must be non-negative with a positive finite total');
  }
  return {
    qualityThreshold, minConfidence, hybridWeights,
    scoringStrategy: config?.scoringStrategy ?? base.scoringStrategy,
    useLLM: config?.useLLM ?? base.useLLM,
  };
}
