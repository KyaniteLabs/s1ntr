import { createHash } from 'node:crypto';
import { mkdir, readFile } from 'node:fs/promises';
import { existsSync, readFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { pathToFileURL } from 'node:url';
import { CreativeKnowledgeConsolidator, FileActivatedKnowledgeStore, KnowledgeApplication, verifyActivatedKnowledgeSnapshot } from '../dreaming/research/DreamKnowledgeActivation.js';
import { createDreamDecisionAuthority, type DreamDecisionIssuer } from '../dreaming/research/DreamDecisionAuthority.js';
import type { DreamRenderedObserver } from '../dreaming/research/DreamRenderedExperimentExecutor.js';
import { DreamResearchController, FileDreamResearchPolicyStore, type DreamResearchPlan } from '../dreaming/research/DreamResearchController.js';
import { DreamResearchJournal } from '../dreaming/research/DreamResearchJournal.js';
import { DreamResearchService, type DreamLeaseAuthority } from '../dreaming/research/DreamResearchService.js';
import { DreamLeaseRegistry } from '../dreaming/research/DreamLeaseRegistry.js';
import { HeadlessDreamObserver } from '../dreaming/research/HeadlessDreamObserver.js';
import { createDreamRenderedEvidenceAuthority } from '../dreaming/research/DreamResearchEvidence.js';
import { DreamHoldoutVault, FileDreamHoldoutVault } from '../dreaming/research/DreamHoldoutVault.js';
import { DreamTransferRunner, type DreamTransferEvaluator, type DreamTransferProducer } from '../dreaming/research/DreamTransferRunner.js';
import type { DreamTransferCommitmentProtocol } from '../dreaming/research/DreamResearchEvidence.js';
import { DreamLearningGateway } from '../dreaming/research/DreamLearningGateway.js';
import { LLMClient } from '../llm/LLMClient.js';
import { defaultOutputCeiling } from '../llm/CapabilityRegistry.js';
import { TIMEOUT_EVALUATOR_MS } from '../constants/limits.js';
import { PROVIDER_DEFAULTS, resolveProviderAlias, sameProviderEndpoint, type RuntimeProviderKey } from '../config/ProviderRuntime.js';
import { HeadlessRenderer } from '../render/HeadlessRenderer.js';
import { AuthoredCreativeDoctrineStore } from './AuthoredCreativeDoctrine.js';
import { GovernedCreativeTeachingCompiler } from './GovernedCreativeTeachingCompiler.js';
import { FileLiminalArtifactStore, FileLiminalOperationJournal } from './LiminalCommandFilePersistence.js';
import { LiminalCommandService, bootstrapProductionReceiptAuthority, type LiminalCreativeCommand, type LiminalEvalMode, type LiminalReceiptAuthority } from './LiminalCommandService.js';
import { LiminalProductCommandPort, FileLiminalProductCommandStore, type LiminalOwnerReviewAuthority } from './LiminalProductCommandPort.js';
import { bootstrapProductionLiminalOwnerReviewAuthority } from './LiminalOwnerReviewAuthority.js';
import { FileGenerationCheckpointStore } from './GenerationCheckpoints.js';
import { JUDGE_REASONING_LEVELS, JUDGE_STRICTNESS_LEVELS, type JudgeReasoning, type JudgeStrictness, type TwoStageOptions } from '../core/TwoStageJudge.js';
import { createLiminalProductionEffects, isLiminalProductionDomain, type LiminalProductionDomain, type LiminalRendererPort } from './LiminalProductionEffects.js';
import { canonicalDomainId } from '../types/domains.js';
import { readCurrentGitCommit, readGitRef } from './ProofReceiptValidator.js';
import { readProductionAuthorityStamp } from './ProductionPackageStamp.js';
import { DreamProductCommandPort, FileDreamProductProjectionStore, type DreamExperimentTemplate } from './DreamProductCommandPort.js';
import { DreamActivationCommandPort, DreamTransferCommandPort, FileDreamProjectionStore, type DreamActivationPolicy } from './DreamTransferActivationPort.js';
import { CompoundCreateProofPort, type CompoundCreateJudge, type CompoundCreatePolicy, compoundCreateExecutionContextDigest, sealCompoundCreatePolicy } from './CompoundCreateProofPort.js';
import { sealDreamActivationPolicy } from './DreamTransferActivationPort.js';
import { sealCreativeKnowledgePolicy } from '../dreaming/research/DreamKnowledgeActivation.js';
import { sealDreamBlindComparisonPolicy, sealDreamOperatorDeclaration, DreamRenderedExperimentExecutor } from '../dreaming/research/DreamRenderedExperimentExecutor.js';
import { LLMDreamCompoundJudge, LLMDreamCreativeOperator, LLMDreamEvaluator, LLMDreamTransferProducer, assertProductionDreamAdapters, dreamClientIdentity } from './ProductionDreamHostAdapters.js';
import { buildRevisionPrompt } from '../generators/revision/RevisionBrief.js';
export interface ProductionDreamRuntimeOptions {
  readonly authorityPackageDigest?: string;
  readonly budget: DreamResearchPlan['budget'];
  readonly template: DreamExperimentTemplate;
  readonly leaseAuthority: DreamLeaseAuthority;
  readonly leaseAuthorityIdentityDigest: string;
  readonly executorIdentityDigest: string;
  executor(decisions: DreamDecisionIssuer, renderedEvidence: ReturnType<typeof createDreamRenderedEvidenceAuthority>): DreamRenderedExperimentExecutor;
  readonly transfer?: {
    readonly producerIdentityDigest: string;
    readonly observerIdentityDigest: string;
    readonly rendererIdentityDigest: string;
    readonly holdout: { readonly custodyId: string; readonly bytes: string; readonly selectorDigest: string; readonly custodianDigest: string; readonly protocol: DreamTransferCommitmentProtocol };
    readonly extraHoldouts?: readonly { readonly custodyId: string; readonly bytes: string; readonly selectorDigest: string; readonly custodianDigest: string; readonly protocol: DreamTransferCommitmentProtocol }[];
    readonly producer: DreamTransferProducer;
    readonly observer: DreamRenderedObserver;
    readonly evaluators: readonly [DreamTransferEvaluator, DreamTransferEvaluator];
    readonly activationPolicy: DreamActivationPolicy;
    readonly compound?: { readonly policy: CompoundCreatePolicy; readonly judges: readonly [CompoundCreateJudge, CompoundCreateJudge] };
    readonly hostKey?: string;
  };
}
function dreamAuthorityBody(options: ProductionDreamRuntimeOptions) {
  return { budget: options.budget, template: options.template,
    leaseAuthorityIdentityDigest: options.leaseAuthorityIdentityDigest,
    executorIdentityDigest: options.executorIdentityDigest,
    transfer: options.transfer ? { holdout: { ...options.transfer.holdout, bytesDigest: sha256(options.transfer.holdout.bytes), bytes: undefined },
    ...(options.transfer.extraHoldouts?.length ? { extraHoldouts: options.transfer.extraHoldouts.map(item => ({ ...item, bytesDigest: sha256(item.bytes), bytes: undefined })) } : {}),
    producerIdentityDigest: options.transfer.producerIdentityDigest,
    observerIdentityDigest: options.transfer.observerIdentityDigest,
    rendererIdentityDigest: options.transfer.rendererIdentityDigest,
    evaluatorIdentities: options.transfer.evaluators.map(item => item.identity),
    activationPolicy: options.transfer.activationPolicy,
    compoundPolicy: options.transfer.compound?.policy,
    compoundJudgeIdentities: options.transfer.compound?.judges.map(item => item.identityDigest) }
      : undefined };
}
export function sealProductionDreamRuntimeOptions(input: Omit<ProductionDreamRuntimeOptions, 'authorityPackageDigest'>): ProductionDreamRuntimeOptions {
  if (!input.transfer?.compound) throw new Error('DREAM_PRODUCTION_HOST_ADAPTERS_INCOMPLETE');
  return Object.freeze({ ...input, authorityPackageDigest: sha256(dreamAuthorityBody(input)) });
}
export function assertProductionDreamRuntimeOptions(options: ProductionDreamRuntimeOptions): void {
  if (!options.transfer?.compound) throw new Error('DREAM_PRODUCTION_HOST_ADAPTERS_INCOMPLETE');
  const identities = [options.leaseAuthorityIdentityDigest, options.executorIdentityDigest,
    options.transfer.producerIdentityDigest, options.transfer.observerIdentityDigest,
    options.transfer.rendererIdentityDigest];
  if (!identities.every(value => /^[a-f0-9]{64}$/.test(value))) { throw new Error('DREAM_PRODUCTION_IDENTITY_INVALID'); }
  if (options.authorityPackageDigest !== sha256(dreamAuthorityBody(options))) { throw new Error('DREAM_PRODUCTION_AUTHORITY_INVALID'); }
}
export function resolveProductionDreamKeys(knowledgeSigningKey: string, holdoutEncryptionKey?: string) {
  if (!knowledgeSigningKey.trim()) throw new Error('KNOWLEDGE_SIGNING_KEY_REQUIRED');
  return Object.freeze({ knowledgeSigningKey, holdoutEncryptionKey: holdoutEncryptionKey ?? knowledgeSigningKey });
}
export interface ProductionLiminalRuntimeOptions {
  readonly root?: string;
  readonly artifactRoot?: string;
  readonly generator?: LLMClient;
  readonly stableLibraryPrompt?: boolean;
  readonly disableGenerationCheckpoints?: boolean;
  readonly evaluator?: LLMClient;
  readonly renderer?: LiminalRendererPort;
  readonly rendererIdentity?: string;
  readonly harnessIdentity?: string;
  readonly studioIdentity?: string;
  readonly ownerReviewAuthority?: LiminalOwnerReviewAuthority;
  readonly doctrineStore?: AuthoredCreativeDoctrineStore;
  readonly receiptAuthority?: LiminalReceiptAuthority;
  readonly knowledgeSigningKey?: string;
  readonly sourceRefs?: { readonly sourceHeadSha: string; readonly canonicalMainSha: string };
  readonly repoRoot?: string;
  readonly knowledgeRoot?: string;
  readonly dream?: ProductionDreamRuntimeOptions;
}
export function resolveKnowledgeRoot(options: { readonly knowledgeRoot?: string }, env: Readonly<Record<string, string | undefined>>, root: string): string {
  const knowledgeRoot = options.knowledgeRoot ?? env.SINTER_LIMINAL_KNOWLEDGE_ROOT ?? root;
  if (!path.isAbsolute(knowledgeRoot)) throw new Error('LIMINAL_KNOWLEDGE_ROOT_NOT_ABSOLUTE');
  return knowledgeRoot;
}
export interface ProductionLiminalCreateInput {
  readonly prompt: string;
  readonly domain: string;
  readonly layers?: readonly string[];
  readonly maxTransportAttempts?: number;
  readonly evalMode?: Exclude<LiminalEvalMode, 'legacy'>;
  readonly renderAuthorization?: LiminalCreativeCommand['renderAuthorization'];
  readonly teaching?: LiminalCreativeCommand['teaching'];
  readonly retryUnknownOutcome?: string;
  readonly attemptId?: string;
}
export interface ProductionLiminalReviseInput extends Omit<ProductionLiminalCreateInput, 'prompt'> {
  readonly prompt: string;
  readonly priorSource: string;
  readonly priorScore: number | null;
  readonly reasoning?: string;
  readonly repairAdvice?: string;
  readonly weaknesses?: readonly string[];
  readonly rejectionReasons?: readonly string[];
  readonly frames?: readonly string[];
  readonly iteration: number;
  readonly maxIterations: number;
  readonly priorIteration?: number;
  readonly lowerAttempt?: { readonly iteration: number; readonly score: number | null; readonly critique: string; };
}
export interface ProductionLiminalRuntime {
  readonly root: string;
  readonly port: LiminalProductCommandPort;
  readonly createAuthority: LiminalCommandService;
  readonly activatedKnowledge: FileActivatedKnowledgeStore;
  readonly doctrine: AuthoredCreativeDoctrineStore;
  readonly identities: { readonly generator: string; readonly evaluator: string; readonly harness: string; readonly studio: string; readonly renderer: string };
  readonly sourceRefs: ProductionSourceRefs;
  readonly dream?: DreamProductCommandPort;
  readonly dreamTransfer?: DreamTransferCommandPort;
  readonly dreamActivation?: DreamActivationCommandPort;
  readonly compoundCreate?: CompoundCreateProofPort;
  createCommand(input: ProductionLiminalCreateInput): LiminalCreativeCommand;
  reviseCommand?(input: ProductionLiminalReviseInput): LiminalCreativeCommand;
  close(): Promise<void>;
}
export interface ProductionSourceRefs {
  readonly sourceHeadSha: string;
  readonly canonicalMainSha: string;
  readonly sourceKind: 'explicit' | 'git-origin-main' | 'forgejo-actions-pull-request' | 'forgejo-actions-main-push' | 'package-stamp';
  readonly sourceHeadSource: 'caller' | 'git-head' | 'forgejo-actions-github-sha' | 'package-stamp';
  readonly canonicalMainSource: 'caller' | 'git-origin-main' | 'forgejo-event-pull-request-base' | 'forgejo-event-main-push' | 'package-stamp';
  readonly eventHeadSha?: string;
}
function identity(client: LLMClient): string {
  const config = client.getConfig();
  return `${config.provider ?? 'configured'}/${config.model}`;
}
export function defaultSharedRuntimeRoot(): string { return path.join(os.homedir(), '.sinter', 'liminal-runtime'); }
function runtimeRoot(value?: string): string {
  const root = value ?? process.env.SINTER_LIMINAL_RUNTIME_ROOT ?? defaultSharedRuntimeRoot();
  if (!path.isAbsolute(root)) throw new Error('LIMINAL_RUNTIME_ROOT_NOT_ABSOLUTE');
  return root;
}
function sha256(value: unknown): string {
  const stable = (item: unknown): string => {
    if (item === null || typeof item !== 'object') return JSON.stringify(item);
    if (Array.isArray(item)) return `[${item.map(stable).join(',')}]`;
    const record = item as Record<string, unknown>;
    return `{${Object.keys(record).sort() .filter(key => record[key] !== undefined)
      .map(key => `${JSON.stringify(key)}:${stable(record[key])}`).join(',')}}`;
  };
  return createHash('sha256').update(stable(value)).digest('hex');
}
function forgejoActionsSourceRefs(sourceHeadSha: string | null):
ProductionSourceRefs | null {
  if (process.env.FORGEJO_ACTIONS !== 'true') return null;
  const eventPath = process.env.GITHUB_EVENT_PATH;
  const githubSha = process.env.GITHUB_SHA?.toLowerCase();
  if (!eventPath || !path.isAbsolute(eventPath) || !/^[a-f0-9]{40}$/.test(githubSha ?? '')
    || sourceHeadSha !== githubSha) return null;
  let event: Record<string, unknown>;
  try {
    const parsed = JSON.parse(readFileSync(eventPath, 'utf8')) as unknown;
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return null;
    event = parsed as Record<string, unknown>;
  } catch { return null; }
  if (process.env.GITHUB_EVENT_NAME === 'pull_request' && process.env.GITHUB_BASE_REF === 'main' && process.env.GITHUB_HEAD_REF?.trim()) {
    const pull = event.pull_request as Record<string, unknown> | undefined;
    const head = pull?.head as Record<string, unknown> | undefined;
    const base = pull?.base as Record<string, unknown> | undefined;
    const eventHeadSha = typeof head?.sha === 'string' ? head.sha.toLowerCase() : '';
    const eventHeadRef = typeof head?.ref === 'string' ? head.ref : '';
    const canonicalMainSha = typeof base?.sha === 'string' ? base.sha.toLowerCase() : '';
    const eventBaseRef = typeof base?.ref === 'string' ? base.ref : '';
    if (eventHeadSha !== githubSha || eventHeadRef !== process.env.GITHUB_HEAD_REF || eventBaseRef !== process.env.GITHUB_BASE_REF
      || !/^[a-f0-9]{40}$/.test(canonicalMainSha)) return null;
    return Object.freeze({ sourceHeadSha: githubSha!, canonicalMainSha,
      sourceKind: 'forgejo-actions-pull-request',
      sourceHeadSource: 'forgejo-actions-github-sha',
      canonicalMainSource: 'forgejo-event-pull-request-base', eventHeadSha });
  }
  const after = typeof event.after === 'string' ? event.after.toLowerCase() : '';
  if (process.env.GITHUB_EVENT_NAME === 'push' && process.env.GITHUB_REF === 'refs/heads/main' && after === githubSha) {
    return Object.freeze({ sourceHeadSha: githubSha!, canonicalMainSha: githubSha!,
      sourceKind: 'forgejo-actions-main-push',
      sourceHeadSource: 'forgejo-actions-github-sha',
      canonicalMainSource: 'forgejo-event-main-push', eventHeadSha: githubSha! });
  }
  return null;
}
export function resolveProductionSourceRefs(
  options: ProductionLiminalRuntimeOptions = {},
): ProductionSourceRefs {
  const refs = options.sourceRefs ? { ...options.sourceRefs, sourceKind: 'explicit' as const, sourceHeadSource: 'caller' as const, canonicalMainSource: 'caller' as const } : (() => {
    const repo = options.repoRoot ?? fileURLToPath(new URL('../..', import.meta.url));
    const sourceHeadSha = readCurrentGitCommit(repo)?.toLowerCase() ?? null;
    const canonicalMainSha = readGitRef(repo, 'refs/remotes/origin/main')?.toLowerCase() ?? null;
    if (sourceHeadSha && canonicalMainSha) return { sourceHeadSha, canonicalMainSha, sourceKind: 'git-origin-main' as const, sourceHeadSource: 'git-head' as const, canonicalMainSource: 'git-origin-main' as const };
    const event = forgejoActionsSourceRefs(sourceHeadSha);
    if (event) return event;
    if (sourceHeadSha || existsSync(path.join(repo, 'src'))) return null;
    const stamp = readProductionAuthorityStamp(repo);
    return stamp ? Object.freeze({ sourceHeadSha: stamp.sourceHeadSha,
      canonicalMainSha: stamp.canonicalMainSha, sourceKind: 'package-stamp' as const,
      sourceHeadSource: 'package-stamp' as const, canonicalMainSource: 'package-stamp' as const })
      : null;
  })();
  if (!refs || !/^[a-f0-9]{40}$/.test(refs.sourceHeadSha ?? '')
    || !/^[a-f0-9]{40}$/.test(refs.canonicalMainSha ?? '')) { throw new Error('LIMINAL_PRODUCTION_SOURCE_REFS_UNRESOLVED'); }
  return Object.freeze(refs as ProductionSourceRefs);
}
export const MIN_STAGED_CREATE_PROVIDER_CALLS = 4;
export function twoStageJudgeEnabled(env: NodeJS.ProcessEnv = process.env): boolean {
  return /^(1|true|on)$/i.test(env.SINTER_TWO_STAGE_JUDGE ?? '');
}
export function commandFactory(sourceRefs: ProductionLiminalRuntime['sourceRefs'],
  identities: ProductionLiminalRuntime['identities'],
  stagedJudge?: { readonly reasoning: JudgeReasoning; readonly strictness: JudgeStrictness }) {
  return (input: ProductionLiminalCreateInput): LiminalCreativeCommand => {
    if (!input.prompt.trim()) throw new Error('LIMINAL_PRODUCTION_PROMPT_REQUIRED');
    const normalizedDomain = canonicalDomainId(input.domain);
    if (!isLiminalProductionDomain(normalizedDomain)) {
      throw new Error(`LIMINAL_PRODUCTION_DOMAIN_UNSUPPORTED:${input.domain}`);
    }
    const domain: LiminalProductionDomain = normalizedDomain;
    const layers = Object.freeze([...(input.layers ?? [`${domain}-composition`])]);
    if (!layers.length || layers.some(layer => !layer.trim())) { throw new Error('LIMINAL_PRODUCTION_LAYERS_REQUIRED'); }
    const settings = Object.freeze({ prompt: input.prompt, domain, layers,
      maxTransportAttempts: input.maxTransportAttempts ?? (stagedJudge ? MIN_STAGED_CREATE_PROVIDER_CALLS : 2),
      evalMode: input.evalMode ?? 'strict-browser',
      renderAuthorization: input.renderAuthorization ?? 'isolated-playwright',
      safeMode: 'governed-production' as const, teaching: input.teaching });
    if (!Number.isSafeInteger(settings.maxTransportAttempts) || settings.maxTransportAttempts < 1) { throw new Error('LIMINAL_PRODUCTION_TRANSPORT_CAP_INVALID'); }
    if (stagedJudge && settings.maxTransportAttempts < MIN_STAGED_CREATE_PROVIDER_CALLS) {
      throw new Error(`LIMINAL_STAGED_TRANSPORT_CAP_TOO_LOW: staged Create requires at least ${MIN_STAGED_CREATE_PROVIDER_CALLS} provider calls`);
    }
    if (input.attemptId !== undefined && !input.attemptId.trim()) { throw new Error('LIMINAL_PRODUCTION_ATTEMPT_ID_INVALID'); }
    const authorityPackageDigest = sha256({ sourceRefs, identities, settings,
      ...(stagedJudge ? { stagedJudge } : {}),
      ...(input.retryUnknownOutcome ? { retryUnknownOutcome: input.retryUnknownOutcome } : {}),
      ...(input.attemptId ? { attemptId: input.attemptId } : {}) });
    return Object.freeze({ schema: 'sinter.liminal-command', schemaVersion: 1,
      kind: 'generate-candidate',
      idempotencyKey: `production-create:${sourceRefs.sourceHeadSha}:${authorityPackageDigest}`,
      sourceHeadSha: sourceRefs.sourceHeadSha,
      canonicalMainSha: sourceRefs.canonicalMainSha,
      sourceBinding: Object.freeze({ sourceKind: sourceRefs.sourceKind,
        sourceHeadSource: sourceRefs.sourceHeadSource,
        canonicalMainSource: sourceRefs.canonicalMainSource,
        ...(sourceRefs.eventHeadSha ? { eventHeadSha: sourceRefs.eventHeadSha } : {}) }),
      authorityPackageDigest, prompt: settings.prompt, domain, layers,
      maxTransportAttempts: settings.maxTransportAttempts,
      evalMode: settings.evalMode, safeMode: settings.safeMode,
      roles: Object.freeze({ generator: identities.generator, evaluator: identities.evaluator, harness: identities.harness, studio: identities.studio }),
      rendererIdentity: identities.renderer,
      renderAuthorization: settings.renderAuthorization,
      ...(settings.teaching ? { teaching: settings.teaching } : {}),
    });
  };
}
export function buildGovernedRevisionPrompt(input: ProductionLiminalReviseInput): string {
  const critiqueParts: string[] = [];
  const reasoning = input.reasoning?.trim();
  if (reasoning) critiqueParts.push(reasoning);
  const repairAdvice = input.repairAdvice?.trim();
  if (repairAdvice && (!reasoning || !reasoning.includes(repairAdvice))) {
    critiqueParts.push(`Repair advice: ${repairAdvice}`);
  }
  const weaknesses = (input.weaknesses ?? []).map(item => item.trim()).filter(Boolean);
  if (weaknesses.length > 0) {
    critiqueParts.push(`Concrete weaknesses: ${weaknesses.join('; ')}`);
  }
  return buildRevisionPrompt({
    request: input.prompt,
    loop: input.iteration,
    of: input.maxIterations,
    priorSource: input.priorSource,
    priorScore: input.priorScore,
    critique: critiqueParts.join('\n'),
    rejectionReasons: [...(input.rejectionReasons ?? [])],
    frames: [...(input.frames ?? [])],
    priorLoop: input.priorIteration ?? Math.max(1, input.iteration - 1),
    ...(input.lowerAttempt
      ? { lowerAttempt: { loop: input.lowerAttempt.iteration, score: input.lowerAttempt.score, critique: input.lowerAttempt.critique, }, }
      : {}),
  });
}
export function reviseCommandFactory(
  createCommand: ProductionLiminalRuntime['createCommand'],
) {
  return (input: ProductionLiminalReviseInput): LiminalCreativeCommand => {
    if (!Number.isSafeInteger(input.iteration) || input.iteration < 2 || !Number.isSafeInteger(input.maxIterations) || input.maxIterations < input.iteration) { throw new Error('LIMINAL_PRODUCTION_REVISION_ITERATION_INVALID'); }
    if (!input.priorSource.trim()) { throw new Error('LIMINAL_PRODUCTION_REVISION_PRIOR_SOURCE_REQUIRED'); }
    const revisionPrompt = buildGovernedRevisionPrompt(input);
    return createCommand({
      prompt: revisionPrompt,
      domain: input.domain,
      layers: input.layers,
      maxTransportAttempts: input.maxTransportAttempts,
      evalMode: input.evalMode,
      renderAuthorization: input.renderAuthorization,
      teaching: input.teaching,
      retryUnknownOutcome: input.retryUnknownOutcome,
      attemptId: input.attemptId,
    });
  };
}
export function spineExplicitClient(role: 'generator' | 'evaluator'): LLMClient {
  const resolved = LLMClient.getResolvedRoleConfig(role);
  if (!resolved) return new LLMClient({ role });
  const { provider, baseUrl, apiKey, model, timeout, maxTokens, temperature, thinking, glmCodingPlanSeat } = resolved;
  return new LLMClient({ role, provider, baseUrl, apiKey: apiKey ?? '', model, timeout, maxTokens, temperature, thinking, glmCodingPlanSeat });
}
function parseJudgeReasoning(raw: string | undefined, envName: string): JudgeReasoning {
  const level = (raw ?? 'high') as JudgeReasoning;
  if (!JUDGE_REASONING_LEVELS.includes(level)) throw new Error(`${envName} must be one of ${JUDGE_REASONING_LEVELS.join('|')}, got "${level}"`);
  return level;
}
function parseJudgeStrictness(raw: string | undefined, envName: string): JudgeStrictness {
  const level = (raw ?? 'standard') as JudgeStrictness;
  if (!JUDGE_STRICTNESS_LEVELS.includes(level)) throw new Error(`${envName} must be one of ${JUDGE_STRICTNESS_LEVELS.join('|')}, got "${level}"`);
  return level;
}
export function resolveAuditorClient(evaluator: LLMClient): LLMClient {
  const raw = LLMClient.getRawRoleConfig()?.roles?.auditor;
  if (!raw || (!raw.model && !raw.baseUrl && !raw.provider)) return evaluator;
  const evalCfg = evaluator.getConfig();
  const evalResolved = LLMClient.getResolvedRoleConfig('evaluator');
  const normProvider = (p?: string): string | undefined => {
    const trimmed = p?.trim().toLowerCase();
    if (!trimmed) return undefined;
    return resolveProviderAlias(trimmed) ?? trimmed;
  };
  const rawProvider = normProvider(raw.provider);
  const evalProvider = normProvider(evalCfg.provider ?? evalResolved?.provider);
  const rawBaseUrl = raw.baseUrl?.trim() || undefined;
  const evalBaseUrl = (evalCfg.baseUrl ?? evalResolved?.baseUrl)?.trim() || undefined;
  const providerDiverges = Boolean(rawProvider && evalProvider && rawProvider !== evalProvider);
  const baseUrlDiverges = Boolean(rawBaseUrl && evalBaseUrl && !sameProviderEndpoint(rawBaseUrl, evalBaseUrl));
  const routeDiverges = providerDiverges || baseUrlDiverges;
  if (routeDiverges) {
    const providerDefaultBaseUrl = rawProvider && Object.prototype.hasOwnProperty.call(PROVIDER_DEFAULTS, rawProvider)
      ? PROVIDER_DEFAULTS[rawProvider as RuntimeProviderKey].baseUrl
      : undefined;
    const baseUrl = rawBaseUrl ?? providerDefaultBaseUrl;
    if (!baseUrl) {
      throw new Error(`AUDITOR_ROUTE_INCOMPLETE: roles.auditor provider '${raw.provider}' requires an explicit baseUrl`);
    }
    const model = raw.model?.trim() || (rawProvider && Object.prototype.hasOwnProperty.call(PROVIDER_DEFAULTS, rawProvider)
      ? PROVIDER_DEFAULTS[rawProvider as RuntimeProviderKey].model
      : evalCfg.model);
    return new LLMClient({
      role: 'evaluator',
      ...(rawProvider !== undefined ? { provider: rawProvider } : {}),
      baseUrl,
      ...(raw.apiKey !== undefined ? { apiKey: raw.apiKey } : {}),
      model,
      timeout: raw.timeout ?? TIMEOUT_EVALUATOR_MS,
      maxTokens: raw.maxTokens ?? defaultOutputCeiling(model),
      temperature: raw.temperature ?? 0.2,
      thinking: raw.thinking ?? { enabled: false },
      glmCodingPlanSeat: raw.glmCodingPlanSeat === true,
      minimaxTokenPlanSeat: raw.minimaxTokenPlanSeat === true,
    });
  }
  const { apiKey, model, timeout, maxTokens, temperature, thinking, glmCodingPlanSeat, minimaxTokenPlanSeat } = raw;
  return new LLMClient({
    role: 'evaluator',
    ...(rawProvider !== undefined ? { provider: rawProvider } : evalCfg.provider ? { provider: evalCfg.provider } : {}),
    ...(rawBaseUrl ? { baseUrl: rawBaseUrl } : evalBaseUrl ? { baseUrl: evalBaseUrl } : {}),
    ...(apiKey !== undefined ? { apiKey } : {}),
    ...(model ? { model } : {}),
    ...(timeout !== undefined ? { timeout } : {}),
    ...(maxTokens !== undefined ? { maxTokens } : {}),
    ...(temperature !== undefined ? { temperature } : {}),
    ...(thinking !== undefined ? { thinking } : {}),
    glmCodingPlanSeat: glmCodingPlanSeat ?? evalCfg.glmCodingPlanSeat === true,
    minimaxTokenPlanSeat: minimaxTokenPlanSeat ?? evalCfg.minimaxTokenPlanSeat === true,
  });
}
export function twoStageJudgeFromEnv(
  evaluator: LLMClient,
  env: NodeJS.ProcessEnv = process.env,
  auditorClient?: LLMClient,
): TwoStageOptions | undefined {
  if (!twoStageJudgeEnabled(env)) return undefined;
  const auditorReasoning = parseJudgeReasoning(
    env.SINTER_AUDITOR_REASONING ?? env.SINTER_JUDGE_REASONING,
    env.SINTER_AUDITOR_REASONING !== undefined ? 'SINTER_AUDITOR_REASONING' : 'SINTER_JUDGE_REASONING',
  );
  const visionReasoning = parseJudgeReasoning(
    env.SINTER_VISION_REASONING ?? env.SINTER_JUDGE_REASONING,
    env.SINTER_VISION_REASONING !== undefined ? 'SINTER_VISION_REASONING' : 'SINTER_JUDGE_REASONING',
  );
  const auditorStrictness = parseJudgeStrictness(
    env.SINTER_AUDITOR_STRICTNESS ?? env.SINTER_JUDGE_STRICTNESS,
    env.SINTER_AUDITOR_STRICTNESS !== undefined ? 'SINTER_AUDITOR_STRICTNESS' : 'SINTER_JUDGE_STRICTNESS',
  );
  const visionStrictness = parseJudgeStrictness(
    env.SINTER_VISION_STRICTNESS ?? env.SINTER_JUDGE_STRICTNESS,
    env.SINTER_VISION_STRICTNESS !== undefined ? 'SINTER_VISION_STRICTNESS' : 'SINTER_JUDGE_STRICTNESS',
  );
  const auditor = auditorClient ?? resolveAuditorClient(evaluator);
  return {
    auditor: { client: auditor, reasoning: auditorReasoning, strictness: auditorStrictness },
    vision: { client: evaluator, reasoning: visionReasoning, strictness: visionStrictness },
  };
}
export async function createProductionLiminalRuntime(
  options: ProductionLiminalRuntimeOptions = {},
): Promise<ProductionLiminalRuntime> {
  const root = runtimeRoot(options.root);
  const artifactRoot = options.artifactRoot ?? root;
  if (!path.isAbsolute(artifactRoot)) throw new Error('LIMINAL_ARTIFACT_ROOT_NOT_ABSOLUTE');
  await mkdir(root, { recursive: true });
  if (!options.generator || !options.evaluator) await LLMClient.loadRoles();
const generator = options.generator ?? spineExplicitClient('generator');
  const evaluator = options.evaluator ?? spineExplicitClient('evaluator');
  const twoStageJudge = twoStageJudgeFromEnv(evaluator);
  const stagedJudgeProfile = twoStageJudge ? { reasoning: twoStageJudge.vision.reasoning, strictness: twoStageJudge.vision.strictness } : undefined;
  const renderer = options.renderer ?? HeadlessRenderer.getInstance();
  const identities = Object.freeze({ generator: identity(generator),
    evaluator: identity(evaluator),
    harness: options.harnessIdentity ?? identity(new LLMClient({ role: 'harness' })),
    studio: options.studioIdentity ?? identity(new LLMClient({ role: 'studio' })),
    renderer: options.rendererIdentity ?? 'headless-renderer/playwright' });
  const sourceRefs = resolveProductionSourceRefs(options);
  const knowledgeRoot = resolveKnowledgeRoot(options, process.env, root);
  const activatedKnowledge = new FileActivatedKnowledgeStore(path.join(knowledgeRoot, 'activated-knowledge.json'));
  const doctrine = options.doctrineStore ?? new AuthoredCreativeDoctrineStore();
  const authorityKey = path.join(os.homedir(), '.sinter', 'authority', 'liminal-command-receipt.key');
  const authority = options.receiptAuthority ?? await bootstrapProductionReceiptAuthority(authorityKey);
  if (options.receiptAuthority && !options.knowledgeSigningKey?.trim()) { throw new Error('KNOWLEDGE_SIGNING_KEY_REQUIRED_WITH_INJECTED_AUTHORITY'); }
  const knowledgeSigningKey = options.knowledgeSigningKey?.trim() ?? (await readFile(authorityKey, 'utf8')).trim();
  const ownerReviewAuthority = options.ownerReviewAuthority ?? await bootstrapProductionLiminalOwnerReviewAuthority(authorityKey);
  const artGenerationSeconds = Number(process.env.SINTER_ART_GENERATION_WALL_SECONDS);
  const createAuthority = new LiminalCommandService({
    effects: createLiminalProductionEffects({ generator, evaluator, renderer,
      stableLibraryPrompt: options.stableLibraryPrompt, twoStageJudge,
      generatorIdentity: identities.generator, evaluatorIdentity: identities.evaluator,
      rendererIdentity: identities.renderer,
      ...(options.disableGenerationCheckpoints ? {} : { checkpoints: new FileGenerationCheckpointStore(path.join(root, 'generation-checkpoints')) }),
      ...(Number.isSafeInteger(artGenerationSeconds) && artGenerationSeconds > 0 ? { generationWallMs: artGenerationSeconds * 1000 } : {}) }),
    artifacts: new FileLiminalArtifactStore(path.join(artifactRoot, 'artifacts')),
    journal: new FileLiminalOperationJournal(path.join(root, 'operation-journal.json')),
    authority,
  });
  const port = new LiminalProductCommandPort(createAuthority,
    ownerReviewAuthority,
    new FileLiminalProductCommandStore(path.join(root, 'product-projections.json')),
    new GovernedCreativeTeachingCompiler(new KnowledgeApplication(activatedKnowledge, snapshot => verifyActivatedKnowledgeSnapshot(snapshot, knowledgeSigningKey)), doctrine));
  let dreamJournal: DreamResearchJournal | undefined;
  let dream: DreamProductCommandPort | undefined;
  let dreamTransfer: DreamTransferCommandPort | undefined;
  let dreamActivation: DreamActivationCommandPort | undefined;
  let compoundCreate: CompoundCreateProofPort | undefined;
  if (options.dream) {
    if (process.env.NODE_ENV !== 'test') assertProductionDreamRuntimeOptions(options.dream);
    dreamJournal = new DreamResearchJournal(path.join(root, 'dream-research.sqlite'));
    const decisions = createDreamDecisionAuthority();
    const dreamRenderedEvidence = createDreamRenderedEvidenceAuthority(knowledgeSigningKey);
    const service = new DreamResearchService(dreamJournal, options.dream.leaseAuthority, decisions.resolver);
    const dreamStore = new FileDreamProductProjectionStore(path.join(root, 'dream-projections.json'));
    const transferKeys = options.dream.transfer ? resolveProductionDreamKeys(knowledgeSigningKey, options.dream.transfer.hostKey) : undefined;
    const holdoutVault = transferKeys ? new FileDreamHoldoutVault(path.join(root, 'dream-holdouts.json'), transferKeys.holdoutEncryptionKey) : undefined;
    const precommitted = holdoutVault && options.dream.transfer
      ? [options.dream.transfer.holdout, ...(options.dream.transfer.extraHoldouts ?? [])] .map(item => holdoutVault.precommit(item.custodyId, item.bytes, item))
      : [];
    const pooled = precommitted.length > 1;
    dream = new DreamProductCommandPort(port,
      new DreamResearchController(new FileDreamResearchPolicyStore(
        path.join(root, 'dream-policies', `${sha256(options.dream.template.campaignId)}.json`))),
      service, options.dream.executor(decisions.issuer, dreamRenderedEvidence), dreamStore,
      options.dream.budget, options.dream.template,
      pooled ? (aggregateId => holdoutVault!.assign(aggregateId).commitment.commitmentDigest) : undefined,
      async (createKey, artifactDigest) => {
        try { return (await port.verifiedArtifact(createKey, artifactDigest)).source; }
        catch { return null; }
      });
    if (options.dream.transfer) {
      const keys = transferKeys!;
      const vault = holdoutVault!;
      const holdout = precommitted[0]!;
      if (holdout.commitment.commitmentDigest !== options.dream.template.context.transferCommitmentDigest) { throw new Error('DREAM_RUNTIME_HOLDOUT_PRECOMMIT_MISMATCH'); }
      const runner = new DreamTransferRunner(service, vault, decisions.issuer,
        options.dream.transfer.observer, dreamRenderedEvidence.resolver,
        input => port.runResearchProviderEffect({
          idempotencyKey: `dream-transfer-provider:${input.aggregateId}:${input.purpose}`,
          binding: { aggregateId: input.aggregateId, purpose: input.purpose, identity: input.identity }, identity: input.identity, role: input.role,
          maxTransportAttempts: 1, effect: input.effect,
        }));
      dreamTransfer = new DreamTransferCommandPort(dreamStore, service, runner,
        { holdout: pooled ? (aggregateId: string) => vault.assign(aggregateId) : holdout,
          producer: options.dream.transfer.producer,
          producerIdentityDigest: options.dream.transfer.producerIdentityDigest,
          observer: options.dream.transfer.observer,
          evaluators: options.dream.transfer.evaluators },
        new FileDreamProjectionStore(path.join(root, 'dream-transfer-projections.json')));
      const consolidator = new CreativeKnowledgeConsolidator(activatedKnowledge, keys.knowledgeSigningKey, new DreamLearningGateway(service));
      dreamActivation = new DreamActivationCommandPort(dreamTransfer, dreamStore,
        service, consolidator, options.dream.transfer.activationPolicy,
        new FileDreamProjectionStore(path.join(root, 'dream-activation-projections.json')));
      if (options.dream.transfer.compound) {
        compoundCreate = new CompoundCreateProofPort({ product: port, activation: dreamActivation, createCommand: commandFactory(sourceRefs, identities), judges: options.dream.transfer.compound.judges },
        options.dream.transfer.compound.policy,
        new FileDreamProjectionStore(path.join(root, 'compound-create-projections.json')));
      }
    }
  }
  const createCommand = commandFactory(sourceRefs, identities, stagedJudgeProfile);
  return Object.freeze({ root, port, createAuthority, activatedKnowledge, doctrine, identities,
    sourceRefs, ...(dream ? { dream } : {}), ...(dreamTransfer ? { dreamTransfer } : {}),
    ...(dreamActivation ? { dreamActivation } : {}),
    ...(compoundCreate ? { compoundCreate } : {}),
    createCommand,
    reviseCommand: reviseCommandFactory(createCommand),
    close: async () => { dreamJournal?.close(); await renderer.close(); } });
}
async function builtInDreamOptions(input: { generator: LLMClient; evaluator: LLMClient;
  secondEvaluator: LLMClient; renderer: HeadlessRenderer;
  sourceRefs: ProductionLiminalRuntime['sourceRefs'];
  identities: ProductionLiminalRuntime['identities'] }): Promise<ProductionDreamRuntimeOptions> {
  const holdoutFile = process.env.SINTER_DREAM_HOLDOUT_FILE;
  const rendererEnvironmentDigest = process.env.SINTER_DREAM_RENDERER_ENVIRONMENT_DIGEST;
  if (!holdoutFile || !path.isAbsolute(holdoutFile)
    || !/^[a-f0-9]{64}$/.test(rendererEnvironmentDigest ?? '')) { throw new Error('DREAM_PRODUCTION_CONFIG_REQUIRED'); }
  const holdoutBytes = await readFile(holdoutFile, 'utf8');
  if (!holdoutBytes.trim()) throw new Error('DREAM_PRODUCTION_HOLDOUT_EMPTY');
  const extraFiles = (process.env.SINTER_DREAM_HOLDOUT_FILES ?? '').split(path.delimiter).filter(Boolean);
  const extraBytes: string[] = [];
  for (const file of extraFiles) {
    if (!path.isAbsolute(file)) throw new Error('DREAM_PRODUCTION_CONFIG_REQUIRED');
    const bytes = await readFile(file, 'utf8');
    if (!bytes.trim()) throw new Error('DREAM_PRODUCTION_HOLDOUT_EMPTY');
    extraBytes.push(bytes);
  }
  if (new Set([holdoutBytes, ...extraBytes]).size !== extraBytes.length + 1) { throw new Error('DREAM_PRODUCTION_HOLDOUT_DUPLICATE'); }
  const maxProviderAttempts = resolveProductionDreamProviderAttemptBudget(process.env.SINTER_DREAM_MAX_PROVIDER_ATTEMPTS);
  const campaignId = process.env.SINTER_DREAM_CAMPAIGN_ID ?? 'production-dream';
  const leaseAuthority = new DreamLeaseRegistry(path.join(runtimeRoot(), 'dream-leases.json'));
  const lease = leaseAuthority.resumeOrIssue(campaignId);
  const declaration = sealDreamOperatorDeclaration({ id: 'structural-depth-v1', factor: 'spatial-depth', compatibleDomains: ['html'], protectedInvariants: ['domain'], structuralDiffRules: ['composition.depth'] });
  const policy = sealDreamBlindComparisonPolicy({ criterionIds: ['visual-depth'],
    evaluatorOrderSeeds: [sha256('dream-order-a'), sha256('dream-order-b')],
    disagreementRule: 'inconclusive', uncertaintyThreshold: 0.35,
    criticalRegressionCriteria: ['visual-depth'] });
  const evaluators = [new LLMDreamEvaluator(input.evaluator), new LLMDreamEvaluator(input.secondEvaluator)] as const;
  const operator = new LLMDreamCreativeOperator(declaration, input.generator);
  const producer = new LLMDreamTransferProducer(input.generator);
  let observer: HeadlessDreamObserver | undefined;
  const observerProxy: DreamRenderedObserver = { observe: (candidate, plan) => { if (!observer) throw new Error('DREAM_RENDER_OBSERVER_NOT_INITIALIZED'); return observer.observe(candidate, plan); } };
  assertProductionDreamAdapters({ operator, producer, evaluators, observer: observerProxy, leaseAuthority });
  const findingDigest = sha256({ declaration: declaration.declarationDigest, policy: policy.policyDigest });
  const holdoutSpec = (bytes: string) => {
    const transferContext = sha256({ campaignId, holdout: sha256(bytes) });
    return { custodyId: `production:${sha256(bytes).slice(0, 24)}`,
      bytes, selectorDigest: sha256({ campaignId, selector: 'sealed-v1' }),
      custodianDigest: sha256({ host: input.identities.harness }),
      protocol: { originContextDigest: sha256({ campaignId, origin: true }),
        controlContextDigest: transferContext, treatmentContextDigest: transferContext,
        findingDigest, controlFindingDigest: null, treatmentFindingDigest: findingDigest } };
  };
  const holdout = holdoutSpec(holdoutBytes);
  const extraHoldouts = extraBytes.map(holdoutSpec);
  const transferCommitmentDigest = new DreamHoldoutVault().seal(holdoutBytes, holdout) .commitment.commitmentDigest;
  const activationPolicy = sealDreamActivationPolicy({
    knowledge: sealCreativeKnowledgePolicy({ minimumRepetitions: 2, minimumIndependentStudies: 2, allowedScopes: ['visual', 'motion'] }),
    compilerRuleVersion: 1, compilerRulePrefix: 'Validated transfer: ',
    contraindications: [] });
  const criterionDigest = sha256({ criterion: 'visual-depth' });
  const judges = [new LLMDreamCompoundJudge(input.evaluator, criterionDigest), new LLMDreamCompoundJudge(input.secondEvaluator, criterionDigest)] as const;
  const contextCommand = commandFactory(input.sourceRefs, input.identities)({ prompt: 'compound context', domain: 'html', layers: ['visual-depth'], maxTransportAttempts: 2 });
  const compoundPolicy = sealCompoundCreatePolicy({ tasks: [ { taskId: 'unseen-depth-a', prompt: 'Create an unseen spatial depth study', domain: 'html', layers: ['depth'], targetScope: 'visual', maxTransportAttempts: 2 }, { taskId: 'unseen-depth-b', prompt: 'Create an unseen motion depth study', domain: 'html', layers: ['motion'], targetScope: 'motion', maxTransportAttempts: 2 }, ], assignments: [ { taskId: 'unseen-depth-a', firstArmId: 'opaque-a1', secondArmId: 'opaque-a2', treatmentPosition: 0 }, { taskId: 'unseen-depth-b', firstArmId: 'opaque-b1', secondArmId: 'opaque-b2', treatmentPosition: 1 }, ], judgeIdentityDigests: judges.map(item => item.identityDigest) as [string, string],
  criterionDigest, executionContextDigest: compoundCreateExecutionContextDigest(contextCommand),
  minimumEffectSize: 0.05, maximumJudgeDisagreement: 0.15,
  regressionVetoThreshold: 0.05, aggregation: 'mean-delta', sampleCount: 2,
  minimumTaskWins: 2 });
  const template = { campaignId, requiredModalities: ['visual', 'motion'] as const, lease,
    context: { knowledgeProfileDigest: sha256({ activationPolicy }),
      operatorDigest: declaration.declarationDigest, policyDigest: policy.policyDigest,
      rendererEnvironmentDigest: rendererEnvironmentDigest!,
      evaluatorManifestDigests: evaluators.map(item => item.identity.identityDigest),
      transferCommitmentDigest } };
  return sealProductionDreamRuntimeOptions({ budget: { maxCandidates: 1, maxProviderAttempts },
  template, leaseAuthority,
  leaseAuthorityIdentityDigest: sha256({ adapter: leaseAuthority.constructor.name }),
  executorIdentityDigest: sha256({ operator: declaration.declarationDigest, generator: dreamClientIdentity(input.generator) }),
  executor: (decisions, renderedEvidence) => {
    observer = new HeadlessDreamObserver(input.renderer, { timeoutMs: 30_000, maximumOutputBytes: 1_000_000 }, renderedEvidence.issuer);
    return new DreamRenderedExperimentExecutor(operator, observer, evaluators, decisions, policy, renderedEvidence.resolver);
  },
  transfer: { producerIdentityDigest: sha256({ adapter: producer.constructor.name, generator: dreamClientIdentity(input.generator) }),
  observerIdentityDigest: sha256({ adapter: HeadlessDreamObserver.name, rendererEnvironmentDigest }), rendererIdentityDigest: rendererEnvironmentDigest!,
  holdout, ...(extraHoldouts.length ? { extraHoldouts } : {}), producer, observer: observerProxy, evaluators, activationPolicy,
  compound: { policy: compoundPolicy, judges } } });
}
export function resolveProductionDreamProviderAttemptBudget(value?: string): number {
  const maximum = Number(value ?? 7);
  if (!Number.isSafeInteger(maximum) || maximum !== 7) { throw new Error('DREAM_PRODUCTION_PROVIDER_CAP_INVALID'); }
  return maximum;
}
export async function bootstrapProductionLiminalRuntime(
  options: ProductionLiminalRuntimeOptions = {},
): Promise<ProductionLiminalRuntime> {
  if (options.dream) { assertProductionDreamRuntimeOptions(options.dream); }
  return createProductionLiminalRuntime(options);
}
export async function bootstrapProductionDreamRuntime(
  options: ProductionLiminalRuntimeOptions = {},
): Promise<ProductionLiminalRuntime> {
  if (options.dream) return bootstrapProductionLiminalRuntime(options);
  if (process.env.SINTER_DREAM_HOST_CONFIG_MODULE) { return bootstrapProductionLiminalRuntime({ ...options, dream: await loadProductionDreamRuntimeOptions() }); }
  await LLMClient.loadRoles();
  const generator = options.generator ?? spineExplicitClient('generator');
  const evaluator = options.evaluator ?? spineExplicitClient('evaluator');
  const studioRoute = new LLMClient({ role: 'studio' }).getConfig();
  const secondEvaluator = new LLMClient({ ...studioRoute, role: 'evaluator' });
  const harness = new LLMClient({ role: 'harness' });
  const renderer = options.renderer instanceof HeadlessRenderer ? options.renderer : HeadlessRenderer.getInstance();
  const identities = { generator: identity(generator), evaluator: identity(evaluator),
    harness: identity(harness), studio: identity(secondEvaluator),
    renderer: options.rendererIdentity ?? 'headless-renderer/playwright' };
  const sourceRefs = resolveProductionSourceRefs(options);
  const dream = await builtInDreamOptions({ generator, evaluator, secondEvaluator, renderer, identities, sourceRefs });
  return createProductionLiminalRuntime({ ...options, generator, evaluator, renderer, harnessIdentity: identities.harness, studioIdentity: identities.studio, sourceRefs, dream });
}
export async function loadProductionDreamRuntimeOptions(): Promise<ProductionDreamRuntimeOptions> {
  const modulePath = process.env.SINTER_DREAM_HOST_CONFIG_MODULE;
  if (!modulePath || !path.isAbsolute(modulePath)) { throw new Error('DREAM_PRODUCTION_HOST_CONFIG_REQUIRED'); }
  const host = await import(pathToFileURL(modulePath).href) as { dreamRuntimeOptions?: ProductionDreamRuntimeOptions };
  if (!host.dreamRuntimeOptions) throw new Error('DREAM_PRODUCTION_HOST_CONFIG_INVALID');
  assertProductionDreamRuntimeOptions(host.dreamRuntimeOptions);
  return host.dreamRuntimeOptions;
}
