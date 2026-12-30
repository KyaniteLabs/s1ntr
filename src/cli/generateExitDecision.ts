import { isEvaluationDegraded } from '../core/fitnessHonesty.js';
export interface GenerateExitInput { code: string; completed: boolean; finalScore: number; evaluationConfidence?: number; evaluationFailureClass?: string; }
export function isDegradedResult(result: GenerateExitInput): boolean { return isEvaluationDegraded(result.evaluationConfidence, result.evaluationFailureClass); }
export function isEmptySkeleton(result: GenerateExitInput): boolean {
  const hasUsableCode = typeof result.code === 'string' && result.code.trim().length > 0;
  const degraded = isDegradedResult(result);
  return !hasUsableCode || (!result.completed && !degraded && result.finalScore <= 0);
}
export function formatScoreLine(result: GenerateExitInput): string {
  if (isDegradedResult(result)) {
    const failureClass = result.evaluationFailureClass ?? 'unknown';
    const confidence = (result.evaluationConfidence ?? 0).toFixed(2);
    return `⭐ Quality score: unscored (judge could not score) (failureClass=${failureClass}, confidence=${confidence})`;
  }
  return `⭐ Quality score: ${result.finalScore.toFixed(2)}`;
}
export interface DegradedWhyInput { readonly rejectionReasons?: readonly string[]; readonly runtimeErrors?: readonly string[]; readonly reasoning?: string; }
export function formatDegradedWhy(input: DegradedWhyInput, maxChars = 240): string | null {
  const clip = (text: string) => {
    const flat = text.replace(/\s+/g, ' ').trim();
    return flat.length > maxChars ? `${flat.slice(0, maxChars - 1)}…` : flat;
  };
  const parts: string[] = [];
  if (input.rejectionReasons?.length) parts.push(`reasons=${input.rejectionReasons.join(',')}`);
  const firstError = input.runtimeErrors?.find((error) => error.trim());
  if (firstError) parts.push(`render error: ${clip(firstError)}`);
  if (input.reasoning?.trim()) parts.push(`judge: ${clip(input.reasoning)}`);
  return parts.length > 0 ? `🔎 Why: ${parts.join(' | ')}` : null;
}
export interface GovernedHeadlineInput {
  readonly admissionEligible: boolean;
  readonly degraded?: boolean;
  readonly identityValid?: boolean;
  readonly rejectionReasons?: readonly string[];
}
export function formatGovernedHeadline(input: GovernedHeadlineInput): [string, string] {
  if (input.admissionEligible && !input.degraded && input.identityValid !== false) { return ['✅ Generation complete!', '🎯 Reason: governed production Create completed']; }
  const reasons = input.rejectionReasons?.length
    ? input.rejectionReasons.join(', ')
    : input.degraded ? 'the evaluator could not score it' : 'it did not pass the quality gate';
  return ['⚠️  Generated, but not accepted', `🎯 Reason: ${reasons}`];
}
export const NOT_ACCEPTED_EXIT_CODE = 3;
export function governedExitCode(input: GovernedHeadlineInput): number { return input.admissionEligible && !input.degraded && input.identityValid !== false ? 0 : NOT_ACCEPTED_EXIT_CODE; }
