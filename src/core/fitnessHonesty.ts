import type { GenerationEvaluation } from './types/GenerationEvaluation.js';
export const DEGRADED_EVAL_FAILURE_CLASSES = ['scorer', 'infra', 'parse'] as const;
export type DegradedEvalFailureClass = (typeof DEGRADED_EVAL_FAILURE_CLASSES)[number];
export function isEvaluationDegraded(
  confidence: number | undefined, failureClass: GenerationEvaluation['failureClass'] | string | undefined,
): boolean {
  const c = confidence ?? 1;
  if (c <= 0) return true;
  const fc = failureClass ?? 'none';
  return (DEGRADED_EVAL_FAILURE_CLASSES as readonly string[]).includes(fc);
}
export function isHonestFitnessScore(
  confidence: number | undefined, failureClass: GenerationEvaluation['failureClass'] | undefined,
): boolean {
  const c = confidence ?? 1;
  const fc = failureClass ?? 'none';
  return c > 0 && (fc === 'none' || fc === 'render');
}
