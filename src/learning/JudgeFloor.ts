export const JUDGE_SCORE_RULE_ID = 'judge-score-floor-v2-simon40';
export const JUDGE_POSITIVE_FLOOR = 0.3;
export const JUDGE_HARD_NEGATIVE_BELOW = 0.2;
export type JudgeScoreClass = 'accepted' | 'rejected' | 'gray';
export function classifyJudgeScore(score: number): JudgeScoreClass {
  if (!Number.isFinite(score)) throw new Error('JUDGE_SCORE_INVALID');
  if (score >= JUDGE_POSITIVE_FLOOR) return 'accepted';
  return score < JUDGE_HARD_NEGATIVE_BELOW ? 'rejected' : 'gray';
}
