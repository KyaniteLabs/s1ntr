import type { GoldenCase, HybridJudgment } from './types.js';

/** Both suite modes use inclusive bounds. Keep the lower-bound margin on a pass. */
export function goldenCaseRange(
  score: number,
  { minScore, maxScore = 1 }: Pick<GoldenCase, 'minScore' | 'maxScore'>,
): { passed: boolean; margin: number } {
  if (!Number.isFinite(minScore) || !Number.isFinite(maxScore)
    || minScore < 0 || maxScore > 1 || minScore > maxScore) {
    throw new RangeError('Golden case score bounds must satisfy 0 <= minScore <= maxScore <= 1');
  }
  if (!Number.isFinite(score)) throw new RangeError('Golden case score must be finite');
  const margin = score > maxScore ? maxScore - score : score - minScore;
  return { passed: margin >= 0, margin: Math.round(margin * 1000) / 1000 };
}

/** Case thresholds replace the global quality minimum, never the evidence requirements. */
export function hasTrustedJudgment(judgment: HybridJudgment, minConfidence = 0.3): boolean {
  const { confidence, agreement } = judgment.confidence;
  return Number.isFinite(confidence) && confidence >= minConfidence && confidence <= 1
    && agreement !== 'major-divergence' && !judgment.blockedByDisagreement;
}
