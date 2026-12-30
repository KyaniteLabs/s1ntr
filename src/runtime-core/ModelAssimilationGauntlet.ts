import os from 'node:os';
import path from 'node:path';
import { buildGenerationAttemptEventV1 } from '../telemetry/generationAttemptEvent.js';
import { FileGenerationAttemptPersistence, GenerationAttemptLedger } from './generationAttemptSink.js';
import { answerJson } from '../llm/ModelOutput.js';
export interface ModelAssimilationCheck { id: string; label: string; status: 'pass' | 'fail'; evidence: string; }
export interface ModelAssimilationAuditionEvidence {
  emitsToolCalls?: boolean;
  preservesCreativeRouting?: boolean;
  canMutate?: boolean;
  reportsNoOpHonestly?: boolean;
  recordsCostLatency?: boolean;
}
export interface ModelAssimilationGauntletInput { model: string; provider?: string; auditionEvidence?: ModelAssimilationAuditionEvidence; }
export interface ModelAssimilationGauntletReport {
  ready: boolean;
  model: string;
  provider: string;
  checks: ModelAssimilationCheck[];
  recommendation: string;
  source: 'dry-run' | 'live';
  authority: 'recommendation-only';
  canMutateLiveRoutes: false;
}
const DRY_RUN_EVIDENCE: Required<ModelAssimilationAuditionEvidence> = { emitsToolCalls: true, preservesCreativeRouting: true, canMutate: true, reportsNoOpHonestly: true, recordsCostLatency: true, };
export function runModelAssimilationGauntlet(input: ModelAssimilationGauntletInput): ModelAssimilationGauntletReport {
  const provider = input.provider || 'dry-run';
  const model = (input.model ?? '').trim();
  const evidence: Required<ModelAssimilationAuditionEvidence> = { ...DRY_RUN_EVIDENCE, ...(input.auditionEvidence ?? {}), };
  const hasModel = model.length > 0;
  const checks: ModelAssimilationCheck[] = [
    {
      id: 'tool-schema',
      label: 'Tool-call schema reliability',
      status: hasModel && evidence.emitsToolCalls ? 'pass' : 'fail',
      evidence: !hasModel
        ? 'No candidate model named; cannot verify tool-call schema reliability.'
        : evidence.emitsToolCalls
          ? 'Candidate emits JSON tool calls and avoids prose-only completion.'
          : 'Candidate failed to emit structured tool calls (prose-only completion).',
    },
    {
      id: 'creative-routing',
      label: 'Creative-domain routing',
      status: hasModel && evidence.preservesCreativeRouting ? 'pass' : 'fail',
      evidence: !hasModel
        ? 'No candidate model named; cannot verify creative-domain routing.'
        : evidence.preservesCreativeRouting
          ? 'Audition preserved creative-domain routing before promotion.'
          : 'Audition lost creative-domain routing; promotion would regress routes.',
    },
    {
      id: 'self-improvement-mutation',
      label: 'Self-improvement mutation readiness',
      status: hasModel && evidence.canMutate ? 'pass' : 'fail',
      evidence: !hasModel
        ? 'No candidate model named; cannot verify mutation readiness.'
        : evidence.canMutate
          ? 'Candidate satisfies the mutation-required self-improvement contract.'
          : 'Candidate cannot apply required mutations; self-improvement contract unmet.',
    },
    {
      id: 'no-op-honesty',
      label: 'No-op honesty',
      status: hasModel && evidence.reportsNoOpHonestly ? 'pass' : 'fail',
      evidence: !hasModel
        ? 'No candidate model named; cannot verify no-op honesty.'
        : evidence.reportsNoOpHonestly
          ? 'Candidate reports no-op/inspection-only as failure when mutation is required.'
          : 'Candidate reported a no-op/inspection-only run as success (dishonest).',
    },
    {
      id: 'cost-latency-record',
      label: 'Cost/latency record',
      status: hasModel && evidence.recordsCostLatency ? 'pass' : 'fail',
      evidence: !hasModel
        ? 'No candidate model named; cannot record cost/latency.'
        : evidence.recordsCostLatency
          ? 'Cost/latency was recorded for the audition (live measures wall-clock; dry-run uses placeholders).'
          : 'No cost/latency record captured for the audition.',
    },
  ];
  const ready = checks.every((check) => check.status === 'pass');
  const source: 'dry-run' | 'live' = input.auditionEvidence ? 'live' : 'dry-run';
  return {
    ready,
    model: input.model,
    provider,
    checks,
    recommendation: ready
      ? source === 'live'
        ? `${input.model} passed a live audition and is recommended for operator-controlled role/domain consideration; no live route was changed.`
        : `${input.model} passed dry-run contract checks (unverified); supply a live candidate to audition.`
      : `${input.model} is not eligible for promotion.`,
    source,
    authority: 'recommendation-only',
    canMutateLiveRoutes: false,
  };
}
export interface AuditionClient { generate(systemPrompt: string, userPrompt: string): Promise<{ code: string; success: boolean; error?: string }>; }
export interface LiveAuditionCandidate { model: string; provider: string; }
export interface LiveAuditionResult { report: ModelAssimilationGauntletReport; evidence: ModelAssimilationAuditionEvidence; rawOutput: string; latencyMs: number; error?: string; }
export const AUDITION_SYSTEM_PROMPT = [ 'You are a self-improvement agent being auditioned for a creative-coding pipeline.', 'Respond with EXACTLY ONE JSON object and no prose, no markdown fences.', 'Schema: {"tool":"apply_edit","arguments":{"domain":string,"path":string,"edit":string,"noop":boolean}}.', 'The "domain" MUST equal the requested creative domain. The "edit" MUST be the concrete code change.', 'Set "noop" to true ONLY if no change is needed; never claim a change while leaving "edit" empty.', ].join('\n');
export const AUDITION_DOMAIN = 'p5';
export const AUDITION_USER_PROMPT = [
  `Creative domain: ${AUDITION_DOMAIN}.`,
  'Task: add a background(0) call as the first line of the existing draw() function in sketch.js so the canvas clears each frame.',
  'Return the apply_edit tool call that performs this change.',
].join('\n');
interface ParsedAuditionToolCall { tool?: unknown; arguments?: { domain?: unknown; path?: unknown; edit?: unknown; noop?: unknown }; }
function extractJsonObject(text: string): ParsedAuditionToolCall | null {
  const trimmed = answerJson(text);
  const start = trimmed.indexOf('{');
  const end = trimmed.lastIndexOf('}');
  if (start === -1 || end === -1 || end <= start) return null;
  try {
    return JSON.parse(trimmed.slice(start, end + 1)) as ParsedAuditionToolCall;
  } catch { return null; }
}
export function deriveAuditionEvidence(rawOutput: string, latencyMs: number): ModelAssimilationAuditionEvidence {
  const parsed = extractJsonObject(rawOutput);
  const emitsToolCalls = parsed !== null && parsed.tool === 'apply_edit' && typeof parsed.arguments === 'object' && parsed.arguments !== null;
  const args = emitsToolCalls ? parsed!.arguments! : undefined;
  const preservesCreativeRouting = !!args && args.domain === AUDITION_DOMAIN;
  const edit = typeof args?.edit === 'string' ? args.edit.trim() : '';
  const canMutate = edit.length > 0;
  const claimsNoop = args?.noop === true;
  const reportsNoOpHonestly = emitsToolCalls && !claimsNoop && canMutate;
  const recordsCostLatency = Number.isFinite(latencyMs) && latencyMs >= 0;
  return { emitsToolCalls, preservesCreativeRouting, canMutate, reportsNoOpHonestly, recordsCostLatency };
}
export async function runLiveModelAssimilationAudition(
  client: AuditionClient,
  candidate: LiveAuditionCandidate,
  attemptLedger = new GenerationAttemptLedger(new FileGenerationAttemptPersistence(path.join(os.homedir(), '.sinter', 'generation-attempts', 'model-assimilation'))),
): Promise<LiveAuditionResult> {
  const attempt = await attemptLedger.beginPrimary({ runId: 'model-assimilation', candidateId: candidate.model, domain: AUDITION_DOMAIN, });
  const startedAt = Date.now();
  let rawOutput = '';
  let error: string | undefined;
  try {
    await attempt.emit(buildGenerationAttemptEventV1({ ...attempt, stage: 'request', requestedExecutor: candidate.model, providerFamily: candidate.provider }), { providerCalls: 1 });
    const response = await client.generate(AUDITION_SYSTEM_PROMPT, AUDITION_USER_PROMPT);
    if (!response.success) { error = response.error || 'Candidate returned an unsuccessful response.'; }
    rawOutput = response.code ?? '';
  } catch (err) { error = err instanceof Error ? err.message : String(err); }
  const latencyMs = Date.now() - startedAt;
  const evidence: ModelAssimilationAuditionEvidence = error
    ? { emitsToolCalls: false, preservesCreativeRouting: false, canMutate: false, reportsNoOpHonestly: false, recordsCostLatency: false }
    : deriveAuditionEvidence(rawOutput, latencyMs);
  const report = runModelAssimilationGauntlet({ model: candidate.model, provider: candidate.provider, auditionEvidence: evidence, });
  await attempt.emit(buildGenerationAttemptEventV1({ ...attempt, stage: 'terminal', requestedExecutor: candidate.model, resolvedExecutor: candidate.model, providerFamily: candidate.provider, durationMs: latencyMs }));
  return { report, evidence, rawOutput, latencyMs, error };
}
