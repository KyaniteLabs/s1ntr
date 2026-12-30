import { HybridJudge } from './HybridJudge.js';
import type { EvaluationCandidate, EvaluationFabricConfig, EvaluationFabricResult, GoldenSuite, GoldenSuiteResult, GoldenCaseResult, } from './types.js';
const DEFAULT_CONFIG: Required<EvaluationFabricConfig> = { qualityThreshold: 0.6, minConfidence: 0.3, scoringStrategy: 'comprehensive', hybridWeights: { code: 0.5, creative: 0.5 }, useLLM: false, };
export class EvaluationFabric {
  private judge: HybridJudge;
  private config: Required<EvaluationFabricConfig>;
  constructor(config?: EvaluationFabricConfig) {
    this.config = { ...DEFAULT_CONFIG, ...config };
    this.judge = new HybridJudge({ threshold: this.config.qualityThreshold, weights: this.config.hybridWeights, strategy: this.config.scoringStrategy, });
  }
  async evaluate(candidate: EvaluationCandidate): Promise<EvaluationFabricResult> {
    const start = Date.now();
    const judgment = await this.judge.judge(candidate);
    const durationMs = Date.now() - start;
    return { judgment, durationMs, timestamp: new Date().toISOString(), };
  }
  async evaluateWithSuite(
    candidate: EvaluationCandidate, suite: GoldenSuite,
  ): Promise<EvaluationFabricResult> {
    const start = Date.now();
    const judgment = await this.judge.judge(candidate);
    const caseResults: GoldenCaseResult[] = suite.cases.map(goldenCase => {
      const passed = judgment.score >= goldenCase.minScore;
      const margin = judgment.score - goldenCase.minScore;
      return { caseId: goldenCase.id, candidate, judgment, passed, margin: Math.round(margin * 1000) / 1000, };
    });
    const passedCount = caseResults.filter(r => r.passed).length;
    const failedCount = caseResults.length - passedCount;
    const averageScore = caseResults.length > 0 ? caseResults.reduce((sum, r) => sum + r.judgment.score, 0) / caseResults.length : 0;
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
    return { judgment, suiteResult, durationMs: Date.now() - start, timestamp: new Date().toISOString(), };
  }
  async quickScore(code: string): Promise<number> {
    const result = await this.evaluate({ code });
    return result.judgment.score;
  }
  getConfig(): Required<EvaluationFabricConfig> { return { ...this.config }; }
  setConfig(update: Partial<EvaluationFabricConfig>): void {
    this.config = { ...this.config, ...update };
    if (update.qualityThreshold !== undefined) { this.judge.setThreshold(update.qualityThreshold); }
  }
}
