/**
 * M17: Explainability Guardrail
 *
 * Traces decisions and attributes outputs.
 */
import { GuardrailRule, GuardrailResult, ExecutionContext, GuardrailTier, } from '../core/types.js';
interface DecisionTrace { timestamp: number; decision: string; reason: string; inputs: string[]; output: string; }
const decisionTraces: Map<string, DecisionTrace[]> = new Map();
function recordDecision(
  taskId: string, decision: string, reason: string, inputs: string[], output: string
): void {
  const traces = decisionTraces.get(taskId) || [];
  traces.push({ timestamp: Date.now(), decision, reason, inputs, output, });
  decisionTraces.set(taskId, traces);
}
function getDecisionTrace(taskId: string): DecisionTrace[] { return decisionTraces.get(taskId) || []; }
function generateAttribution(taskId: string): Record<string, unknown> {
  const traces = decisionTraces.get(taskId) || [];
  return {
    taskId,
    totalDecisions: traces.length,
    decisionChain: traces.map(t => ({ decision: t.decision, reason: t.reason, timestamp: t.timestamp, })),
    inputs: [...new Set(traces.flatMap(t => t.inputs))],
  };
}
/**
 * M17 Explainability Guardrail
 */
export const ExplainabilityGuardrail: GuardrailRule = {
  id: 'guardrail-m17-explainability',
  description: 'Traces decisions and attributes outputs',
  tier: GuardrailTier.SHADOW,
  category: 'compliance',
  // eslint-disable-next-line @typescript-eslint/require-await
  async evaluate(context: ExecutionContext): Promise<GuardrailResult> {
    recordDecision(
      context.taskId,
      'guardrail-evaluation',
      `Evaluated at step ${context.step}`,
      [context.prompt || '', ...(context.changedFiles || []),],
      typeof context.output === 'string' ? context.output : 'non-string output'
    );
    const attribution = generateAttribution(context.taskId);
    return {
      passed: true, // This guardrail always passes (shadow mode)
      guardrailId: this.id,
      message: 'Decision traced',
      details: { attribution, traceCount: attribution.totalDecisions, },
    };
  },
};
export { recordDecision, getDecisionTrace, generateAttribution };
export type { DecisionTrace };
