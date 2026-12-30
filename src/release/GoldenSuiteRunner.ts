import { EvaluationFabric } from '../evaluation/EvaluationFabric.js';
import { Logger } from '../utils/Logger.js';
import type { EvaluationCandidate, GoldenSuite, GoldenSuiteResult, GoldenCaseResult, EvaluationFabricResult, } from '../evaluation/types.js';
export interface GoldenSuiteRunnerOptions { qualityThreshold?: number; timeoutMs?: number; onCaseComplete?: (caseId: string, passed: boolean, score: number) => void; }
export interface GoldenSuiteRunResult {
  suiteName: string;
  caseResults: GoldenCaseResult[];
  aggregate: GoldenSuiteResult;
  fabricResults: EvaluationFabricResult[];
  durationMs: number;
  timestamp: string;
}
export class GoldenSuiteRunner {
  private fabric: EvaluationFabric;
  private timeoutMs: number;
  private onCaseComplete?: (caseId: string, passed: boolean, score: number) => void;
  constructor(options?: GoldenSuiteRunnerOptions) {
    this.fabric = new EvaluationFabric({ qualityThreshold: options?.qualityThreshold, });
    this.timeoutMs = options?.timeoutMs ?? 30000;
    this.onCaseComplete = options?.onCaseComplete;
  }
  async run(
    suite: GoldenSuite, candidates?: Map<string, EvaluationCandidate>,
  ): Promise<GoldenSuiteRunResult> {
    const start = Date.now();
    const caseResults: GoldenCaseResult[] = [];
    const fabricResults: EvaluationFabricResult[] = [];
    for (const goldenCase of suite.cases) {
      const candidate = candidates?.get(goldenCase.id);
      if (!candidate) {
        throw new Error(`GOLDEN_SUITE_CANDIDATE_REQUIRED: no candidate supplied for case ${goldenCase.id}`);
      }
      const fabricResult = await this.evaluateWithTimeout(candidate);
      fabricResults.push(fabricResult);
      const judgment = fabricResult.judgment;
      const passed = judgment.score >= goldenCase.minScore;
      const margin = Math.round((judgment.score - goldenCase.minScore) * 1000) / 1000;
      const caseResult: GoldenCaseResult = { caseId: goldenCase.id, candidate, judgment, passed, margin, };
      caseResults.push(caseResult);
      this.onCaseComplete?.(goldenCase.id, passed, judgment.score);
    }
    const passedCount = caseResults.filter(r => r.passed).length;
    const failedCount = caseResults.length - passedCount;
    const averageScore = caseResults.length > 0 ? Math.round((caseResults.reduce((sum, r) => sum + r.judgment.score, 0) / caseResults.length) * 1000) / 1000 : 0;
    const aggregate: GoldenSuiteResult = {
      suiteName: suite.name,
      caseResults,
      passed: passedCount,
      failed: failedCount,
      total: caseResults.length,
      averageScore,
      suitePassed: caseResults.length > 0 && failedCount === 0,
      evaluationMode: 'per-case-execution',
    };
    return { suiteName: suite.name, caseResults, aggregate, fabricResults, durationMs: Date.now() - start, timestamp: new Date().toISOString(), };
  }
  private async evaluateWithTimeout(candidate: EvaluationCandidate): Promise<EvaluationFabricResult> {
    let timer: ReturnType<typeof setTimeout> | undefined;
    let timedOut = false;
    const timeout = new Promise<never>((_, reject) => {
      timer = setTimeout(() => {
        timedOut = true;
        reject(new Error(`Evaluation timed out after ${this.timeoutMs}ms`));
      }, this.timeoutMs);
    });
    try {
      return await Promise.race([this.fabric.evaluate(candidate), timeout]);
    } catch (error) {
      if (timedOut) {
        Logger.warn('GoldenSuiteRunner', `evaluation timed out after ${this.timeoutMs}ms and cannot be cancelled; it keeps running in the background`);
      }
      throw error;
    } finally {
      if (timer) clearTimeout(timer);
    }
  }
}
