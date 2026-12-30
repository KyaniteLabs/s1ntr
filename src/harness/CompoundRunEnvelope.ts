import { createHash, randomUUID } from 'node:crypto';
import { join } from 'node:path';
import { readValidatedJsonSync, writeValidatedJsonSync } from '../utils/safeJsonStore.js';
export type CompoundFailureClass = | 'json-parse' | 'provider-timeout' | 'harness-deadline' | 'missing-plan' | 'provenance' | 'harmful-pattern-rejected' | 'auth' | 'other';
export interface ResolvedSeat {
  requestedModel?: string;
  resolvedModel: string;
  provider?: string;
  endpointHost?: string;
  branch?: string;
  commitSha?: string;
  shaEqualsAuthorizedTip?: boolean;
}
export interface ProofChainStep {
  stage: 'prompt' | 'classify' | 'harvest' | 'memory-write' | 'guidance' | 'plan' | 'gate';
  at: string;
  ok: boolean;
  detail?: string;
  guidanceId?: string;
  patternId?: string;
}
export interface ProofChain {
  steps: ProofChainStep[];
  guidanceIds: string[];
  lessonIds: string[];
  continuity?: { producerAttemptId: string; consumerAttemptId: string; guidanceId: string; };
}
export interface CompoundRunEnvelope {
  version: 1;
  runId: string;
  attemptId: string;
  parentAttemptId?: string;
  taskId: string;
  createdAt: string;
  updatedAt: string;
  seat: ResolvedSeat;
  outcome: 'pending' | 'ok' | 'fail' | 'timeout' | 'abort';
  failureClass?: CompoundFailureClass;
  proofChain: ProofChain;
  planReceiptPath?: string;
  planContentDigest?: string;
  batteryResult?: string;
  waveGate?: 'pending' | 'green' | 'red';
  waveGateReason?: string;
  boundaryMs?: Partial<Record<ProofChainStep['stage'] | 'model-invoke', number>>;
  timeoutSource?: 'provider' | 'harness' | 'cancel' | 'queue' | 'unknown';
}
export function newRunIds(taskId: string): { runId: string; attemptId: string } {
  const runId = `run_${randomUUID().slice(0, 8)}`;
  return { runId, attemptId: `${runId}_a1_${taskId.slice(0, 24)}` };
}
export function createEnvelope(input: { taskId: string; seat: ResolvedSeat; runId?: string; attemptId?: string; parentAttemptId?: string; }): CompoundRunEnvelope {
  const ids = newRunIds(input.taskId);
  const now = new Date().toISOString();
  return {
    version: 1,
    runId: input.runId ?? ids.runId,
    attemptId: input.attemptId ?? ids.attemptId,
    parentAttemptId: input.parentAttemptId,
    taskId: input.taskId,
    createdAt: now,
    updatedAt: now,
    seat: input.seat,
    outcome: 'pending',
    proofChain: { steps: [], guidanceIds: [], lessonIds: [] },
    waveGate: 'pending',
  };
}
export function appendProofStep(
  env: CompoundRunEnvelope, step: Omit<ProofChainStep, 'at'> & { at?: string },
): CompoundRunEnvelope {
  const next: CompoundRunEnvelope = {
    ...env,
    updatedAt: new Date().toISOString(),
    proofChain: {
      ...env.proofChain,
      steps: [...env.proofChain.steps, { ...step, at: step.at ?? new Date().toISOString() },],
      guidanceIds: step.guidanceId ? [...new Set([...env.proofChain.guidanceIds, step.guidanceId])] : env.proofChain.guidanceIds,
      lessonIds: step.patternId ? [...new Set([...env.proofChain.lessonIds, step.patternId])] : env.proofChain.lessonIds,
    },
  };
  return next;
}
export function digestPlanContent(planText: string): string { return createHash('sha256').update(planText).digest('hex').slice(0, 16); }
export function lessonIdentity(parts: { failureClass?: string; errorSnippet: string; domain?: string; scope?: string; }): string {
  const raw = [
    parts.failureClass ?? 'other',
    parts.domain ?? '',
    parts.scope ?? '',
    parts.errorSnippet.trim().toLowerCase().replace(/\s+/g, ' ').slice(0, 160),
  ].join('|');
  return createHash('sha256').update(raw).digest('hex').slice(0, 24);
}
export interface EnvelopeValidation { ok: boolean; reasons: string[]; }
const VALID_PROOF_STAGES = new Set<ProofChainStep['stage']>(['prompt', 'classify', 'harvest', 'memory-write', 'guidance', 'plan', 'gate']);
function isValidProofStep(step: unknown): step is ProofChainStep {
  if (!step || typeof step !== 'object' || Array.isArray(step)) return false;
  const s = step as Partial<ProofChainStep>;
  return typeof s.stage === 'string' && VALID_PROOF_STAGES.has(s.stage as ProofChainStep['stage'])
    && typeof s.at === 'string'
    && typeof s.ok === 'boolean';
}
export function validateEnvelopeForGreen(env: CompoundRunEnvelope): EnvelopeValidation {
  const reasons: string[] = [];
  if (!env.runId) reasons.push('missing_runId');
  if (!env.attemptId) reasons.push('missing_attemptId');
  if (!env.seat?.resolvedModel) reasons.push('missing_resolvedModel');
  if (!env.proofChain || !Array.isArray(env.proofChain.steps)) {
    reasons.push('missing_proofChain');
  } else if (env.proofChain.steps.length === 0) {
    reasons.push('empty_proofChain');
  } else if (!env.proofChain.steps.every(isValidProofStep)) {
    reasons.push('invalid_proofChain_step');
  }
  if (env.outcome === 'timeout' || env.outcome === 'abort') {
    reasons.push(`terminal_non_green_outcome=${env.outcome}`);
  }
  if (env.outcome === 'fail') { reasons.push('outcome_fail'); }
  if (env.seat?.shaEqualsAuthorizedTip === false && env.seat.branch && env.seat.branch !== 'main') { reasons.push('worktree_sha_not_authorized'); }
  return { ok: reasons.length === 0, reasons };
}
export function linkGuidanceContinuity(
  env: CompoundRunEnvelope, link: { producerAttemptId: string; consumerAttemptId: string; guidanceId: string },
): CompoundRunEnvelope {
  return {
    ...env,
    updatedAt: new Date().toISOString(),
    proofChain: { ...env.proofChain, continuity: { ...link }, guidanceIds: [...new Set([...env.proofChain.guidanceIds, link.guidanceId])], },
  };
}
export function validateGuidanceContinuity(env: CompoundRunEnvelope): EnvelopeValidation {
  const c = env.proofChain?.continuity;
  const reasons: string[] = [];
  if (!c) {
    reasons.push('missing_guidance_continuity');
    return { ok: false, reasons };
  }
  if (!c.producerAttemptId || !c.consumerAttemptId || !c.guidanceId) { reasons.push('incomplete_guidance_continuity'); }
  if (c.producerAttemptId === c.consumerAttemptId) { reasons.push('continuity_same_attempt'); }
  if (!Array.isArray(env.proofChain?.guidanceIds) || !env.proofChain.guidanceIds.includes(c.guidanceId)) { reasons.push('continuity_guidance_not_in_chain'); }
  return { ok: reasons.length === 0, reasons };
}
export function attachRequeueContinuity(input: { prior: CompoundRunEnvelope | null | undefined; current: CompoundRunEnvelope; guidanceId?: string; }): { env: CompoundRunEnvelope; requireGuidanceContinuity: boolean; linked: boolean; guidanceId: string | null; } {
  const prior = input.prior;
  if (!prior || prior.outcome === 'ok' || prior.outcome === 'pending') { return { env: input.current, requireGuidanceContinuity: false, linked: false, guidanceId: null, }; }
  if (!isFailureRetryable(prior.failureClass)) { return { env: input.current, requireGuidanceContinuity: false, linked: false, guidanceId: null, }; }
  const guidanceId =
    input.guidanceId ||
    lessonIdentity({ failureClass: String(prior.failureClass || 'other'), errorSnippet: prior.waveGateReason || String(prior.failureClass || 'requeue'), domain: 'harness-requeue', });
  const env = linkGuidanceContinuity(input.current, { producerAttemptId: prior.attemptId, consumerAttemptId: input.current.attemptId, guidanceId, });
  return { env, requireGuidanceContinuity: true, linked: true, guidanceId, };
}
export function evaluateWaveGate(
  env: CompoundRunEnvelope, opts?: { requireGuidanceContinuity?: boolean },
): { decision: 'green' | 'red'; reason: string; } {
  if (env.outcome !== 'ok') {
    return { decision: 'red', reason: `outcome=${env.outcome}` };
  }
  const v = validateEnvelopeForGreen(env);
  if (!v.ok) { return { decision: 'red', reason: v.reasons.join(';') }; }
  if (opts?.requireGuidanceContinuity) {
    const c = validateGuidanceContinuity(env);
    if (!c.ok) { return { decision: 'red', reason: c.reasons.join(';') }; }
  }
  return { decision: 'green', reason: 'envelope_ok' };
}
function parseCompoundRunEnvelope(raw: unknown): CompoundRunEnvelope {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) throw new SyntaxError('envelope must be a JSON object');
  const env = raw as Partial<CompoundRunEnvelope>;
  if (typeof env.taskId !== 'string' || !env.taskId.trim() || typeof env.runId !== 'string' || typeof env.attemptId !== 'string'
    || typeof env.outcome !== 'string' || !env.seat || typeof env.seat !== 'object' || Array.isArray(env.seat)
    || !env.proofChain || typeof env.proofChain !== 'object' || Array.isArray(env.proofChain)
    || !Array.isArray(env.proofChain.steps) || !env.proofChain.steps.every(isValidProofStep)
    || !Array.isArray(env.proofChain.guidanceIds) || !env.proofChain.guidanceIds.every((x) => typeof x === 'string')
    || !Array.isArray(env.proofChain.lessonIds) || !env.proofChain.lessonIds.every((x) => typeof x === 'string')) {
    throw new SyntaxError('invalid compound run envelope fields');
  }
  return raw as CompoundRunEnvelope;
}
export function writeEnvelope(runDir: string, env: CompoundRunEnvelope): string {
  const dir = join(runDir, 'receipts');
  const path = join(dir, `${env.taskId}-envelope.json`);
  writeValidatedJsonSync(path, env, parseCompoundRunEnvelope, { indent: 2, trailingNewline: true });
  return path;
}
export function readEnvelope(path: string): CompoundRunEnvelope | null {
  return readValidatedJsonSync<CompoundRunEnvelope | null>(path, parseCompoundRunEnvelope, () => null, { tag: 'CompoundRunEnvelope' });
}
export function isFailureRetryable(failureClass: CompoundFailureClass | string | undefined): boolean {
  switch (failureClass) {
    case 'provider-timeout':
    case 'harness-deadline':
      return true;
    case 'json-parse':
    case 'missing-plan':
    case 'auth':
    case 'provenance':
    case 'harmful-pattern-rejected':
      return false;
    default:
      return false;
  }
}
export type TimeoutSource = NonNullable<CompoundRunEnvelope['timeoutSource']>;
export function classifyTimeoutError(
  messageOrOpts: string | { message?: string; timeoutSource?: TimeoutSource | null },
): CompoundFailureClass {
  if (typeof messageOrOpts === 'object' && messageOrOpts !== null) {
    const src = messageOrOpts.timeoutSource;
    if (src === 'provider' || src === 'queue') return 'provider-timeout';
    if (src === 'harness' || src === 'cancel') return 'harness-deadline';
    return classifyTimeoutError(String(messageOrOpts.message || ''));
  }
  const m = String(messageOrOpts || '').toLowerCase();
  if (!m) return 'other';
  if (m.includes('deadline') || m.includes('harness')) return 'harness-deadline';
  if (m.includes('timeout') || m.includes('aborted') || m.includes('abort')) return 'provider-timeout';
  return 'other';
}
