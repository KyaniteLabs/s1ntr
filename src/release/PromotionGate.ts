import type { GoldenSuiteResult, GoldenCaseResult } from '../evaluation/types.js';
export interface PromotionGateConfig { maxRegressions?: number; minAverageScore?: number; regressionThreshold?: number; baselines?: Map<string, number>; }
export interface RegressionDetail { caseId: string; baselineScore: number; currentScore: number; drop: number; }
export interface PromotionGateResult {
  passed: boolean;
  regressions: RegressionDetail[];
  failures: GoldenCaseResult[];
  summary: string;
  metrics: { totalCases: number; passed: number; failed: number; regressed: number; averageScore: number; };
}
export class PromotionGate {
  private maxRegressions: number;
  private minAverageScore: number;
  private regressionThreshold: number;
  private baselines: Map<string, number>;
  constructor(config?: PromotionGateConfig) {
    this.maxRegressions = config?.maxRegressions ?? 0;
    this.minAverageScore = config?.minAverageScore ?? 0.6;
    this.regressionThreshold = config?.regressionThreshold ?? 0.1;
    this.baselines = config?.baselines ?? new Map();
  }
  check(suiteResult: GoldenSuiteResult): PromotionGateResult {
    const regressions = this.detectRegressions(suiteResult.caseResults);
    const failures = suiteResult.caseResults.filter(r => !r.passed);
    const metrics = { totalCases: suiteResult.total, passed: suiteResult.passed, failed: suiteResult.failed, regressed: regressions.length, averageScore: suiteResult.averageScore, };
    const sweep = suiteResult.evaluationMode === 'single-judgment-threshold-sweep';
    const blocked =
      sweep || suiteResult.total === 0 || !Number.isFinite(suiteResult.averageScore) || failures.length > 0 || regressions.length > this.maxRegressions ||
      suiteResult.averageScore < this.minAverageScore;
    const summary = this.buildSummary(blocked, failures, regressions, metrics, sweep);
    return { passed: !blocked, regressions, failures, summary, metrics, };
  }
  updateBaselines(suiteResult: GoldenSuiteResult): void {
    if (suiteResult.evaluationMode === 'single-judgment-threshold-sweep') return;
    for (const caseResult of suiteResult.caseResults) { this.baselines.set(caseResult.caseId, caseResult.judgment.score); }
  }
  getBaselines(): Map<string, number> { return new Map(this.baselines); }
  private detectRegressions(caseResults: GoldenCaseResult[]): RegressionDetail[] {
    const regressions: RegressionDetail[] = [];
    for (const result of caseResults) {
      const baseline = this.baselines.get(result.caseId);
      if (baseline === undefined) continue;
      const drop = baseline - result.judgment.score;
      if (drop >= this.regressionThreshold) {
        regressions.push({ caseId: result.caseId, baselineScore: baseline, currentScore: result.judgment.score, drop: Math.round(drop * 1000) / 1000, });
      }
    }
    return regressions;
  }
  private buildSummary(
    blocked: boolean, failures: GoldenCaseResult[], regressions: RegressionDetail[], metrics: PromotionGateResult['metrics'], sweep = false,
  ): string {
    const lines: string[] = [];
    if (!blocked) {
      lines.push(`PASSED: All ${metrics.totalCases} cases pass promotion gate.`);
      lines.push(`  Average score: ${metrics.averageScore.toFixed(3)}`);
      return lines.join('\n');
    }
    lines.push('BLOCKED: Promotion gate failed.');
    lines.push('');
    if (sweep) {
      lines.push('  Suite result is a single-judgment threshold sweep, not per-case execution; it is not regression evidence.');
    }
    if (failures.length > 0) {
      lines.push(`  ${failures.length} case(s) failed threshold:`);
      for (const f of failures) {
        lines.push(`    - ${f.caseId}: score ${f.judgment.score.toFixed(3)}, margin ${f.margin.toFixed(3)}`);
      }
    }
    if (regressions.length > 0) {
      lines.push(`  ${regressions.length} regression(s) detected:`);
      for (const r of regressions) {
        lines.push(`    - ${r.caseId}: ${r.baselineScore.toFixed(3)} → ${r.currentScore.toFixed(3)} (drop: ${r.drop.toFixed(3)})`);
      }
    }
    if (metrics.averageScore < this.minAverageScore) {
      lines.push(`  Average score ${metrics.averageScore.toFixed(3)} below minimum ${this.minAverageScore}`);
    }
    lines.push('');
    lines.push(`  Summary: ${metrics.passed}/${metrics.totalCases} passed, ${metrics.failed} failed, ${metrics.regressed} regressed`);
    return lines.join('\n');
  }
}
