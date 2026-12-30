import { stableStringify as canonical } from '../utils/canonicalJson.js';
import { JUDGE_SCORE_RULE_ID, JUDGE_POSITIVE_FLOOR, JUDGE_HARD_NEGATIVE_BELOW, classifyJudgeScore } from '../learning/JudgeFloor.js';
import { createHash, randomUUID } from 'node:crypto';
import { mkdir, readFile, stat, utimes } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { OperatorStateFileCorruptError, operatorStateFileStamp, parseOperatorStateFile, sameOperatorStateFileStamp, type OperatorStateFileStamp } from '../utils/operatorStateFile.js';
import { writeFileAtomic } from '../utils/atomicWrite.js';
import { canonicalLockPath } from '../utils/fileLock.js';
import { acquireDirLease, LeaseTimeoutError, releaseDirLease } from '../utils/dirLease.js';
import { buildLegacyBackfillRow, type LegacyBackfillRow } from '../learning/LegacyBackfill.js';
import { classifyEvaluationBinding, evaluationBindingDigest, type EvaluationBinding } from './LiminalCommandService.js';
import type { LiminalCommandResult, LiminalCommandService, LiminalCreativeCommand, RenderedObservation } from './LiminalCommandService.js';
import type { KnowledgeApplicationReceipt } from '../dreaming/research/DreamKnowledgeActivation.js';
import { createCreativeLabelAdmission, validateCreativeLabelAdmission, type CreativeLabelAdmission } from '../learning/CreativeLabelAdmission.js';
import { createRoutingOutcomeAdmission, validateRoutingOutcomeAdmission, type RoutingOutcomeAdmission } from '../routing/RoutingOutcomeAdmission.js';
import { createExplorationDecisionAdmission, validateExplorationDecisionAdmission, type ExplorationDecisionAdmission } from '../evolution/ExplorationDecisionAdmission.js';
import type { CreativeAdmissionSigner } from './CreativeAdmissionAuthority.js';
import { enforceProductionAuthorityEntrypoints } from './ProductionAuthorityRegistry.js';
import { scanProductionEntrypointAuthorityLocators } from './ProductionAuthorityScanner.js';
export type LiminalCreateSurface = 'cli' | 'studio' | 'chat' | 'campaign';
export type LiminalProposalSurface = 'cortex' | 'gardener' | 'daemon' | 'scheduler';
export interface VerifiedLiminalOwnerEvidence {
  readonly createKey: string;
  readonly ownerReviewKey: string;
  readonly operationId: string;
  readonly lineageId: string;
  readonly createCommandDigest: string;
  readonly createReceiptDigest: string;
  readonly reviewCommandDigest: string;
  readonly reviewDecisionDigest: string;
  readonly reviewReceiptDigest: string;
  readonly artifactDigest: string;
  readonly evidenceDigest: string;
  readonly criterionDigest: string;
  readonly domain: string;
  readonly quality: number;
  readonly decision: 'accepted';
  readonly provenance?: 'judge-scoring-evidence';
}
export const JUDGE_SCORING_RULE_ID = JUDGE_SCORE_RULE_ID;
export interface JudgeScoringEvidence extends Omit<VerifiedLiminalOwnerEvidence, 'decision'> {
  readonly provenance: 'judge-scoring-evidence';
  readonly decision: 'accepted' | 'rejected';
  readonly ruleId: string;
  readonly policyDigest: string;
  readonly judge: string;
  readonly score: number;
  readonly evaluationBinding: Exclude<EvaluationBinding, 'mismatch'>;
  readonly label: CreativeLabelAdmission;
}
export interface LiminalCommandProposal {
  readonly schema: 'sinter.liminal-proposal';
  readonly schemaVersion: 1;
  readonly idempotencyKey: string;
  readonly requestedKind: 'generate-candidate';
  readonly briefDigest: string;
  readonly authorityDigest: string;
}
export interface LiminalOwnerReviewCommand {
  readonly schema: 'sinter.liminal-owner-review-command';
  readonly schemaVersion: 1;
  readonly idempotencyKey: string;
  readonly createIdempotencyKey: string;
  readonly operationId: string;
  readonly artifactRootDigest: string;
  readonly evidenceRootDigest: string;
  readonly decision: 'accepted' | 'rejected';
  readonly feedback: string;
  readonly criterionDigest: string;
}
export interface LiminalReevaluationProjectionCommand {
  readonly idempotencyKey: string;
  readonly parentCreateIdempotencyKey: string;
  readonly reevaluationIdempotencyKey: string;
  readonly parentCommand: LiminalCreativeCommand;
  readonly renderedEvidence: RenderedObservation;
}
export interface LiminalOwnerReviewAdmissions {
  readonly creativeLabel: CreativeLabelAdmission;
  readonly routing: RoutingOutcomeAdmission;
  readonly exploration: ExplorationDecisionAdmission;
}
export interface LiminalTeachingReceipt {
  readonly doctrine?: { readonly doctrineDigest: string; readonly sourceReviewDigest: string; readonly inputDeltaDigest: string };
  readonly empirical?: KnowledgeApplicationReceipt;
  readonly preProviderInputDigest: string;
  readonly finalProviderInputDigest: string;
  readonly compilationDigest: string;
}
export type LiminalProductProjection =
  | { readonly kind: 'create'; readonly status: 'completed'; readonly commandDigest: string; readonly result: LiminalCommandResult; readonly teachingReceipt?: LiminalTeachingReceipt }
  | { readonly kind: 'proposal'; readonly status: 'proposed'; readonly commandDigest: string; readonly proposal: LiminalCommandProposal }
  | { readonly kind: 'owner-review'; readonly status: 'reviewed';
      readonly commandDigest: string; readonly command: LiminalOwnerReviewCommand;
      readonly receipt: LiminalOwnerReviewReceipt;
      readonly admissions: LiminalOwnerReviewAdmissions };
export interface LiminalProductCommandStore {
  read(key: string): Promise<LiminalProductProjection | null>;
  write(key: string, projection: LiminalProductProjection): Promise<void>;
  withLease?<T>(key: string, operation: () => Promise<T>): Promise<T>;
}
export class MemoryLiminalProductCommandStore implements LiminalProductCommandStore {
  private readonly values = new Map<string, LiminalProductProjection>();
  read(key: string): Promise<LiminalProductProjection | null> { return Promise.resolve(this.values.get(key) ?? null); }
  write(key: string, projection: LiminalProductProjection): Promise<void> {
    this.values.set(key, projection);
    return Promise.resolve();
  }
}
const DEFAULT_LEASE_TIMEOUT_MS = 90_000;
const DEFAULT_LEASE_MAX_WAIT_MS = 30 * 60_000;
export interface FileLiminalProductCommandStoreOptions { readonly leaseTimeoutMs?: number; readonly leaseMaxWaitMs?: number; readonly onLeaseWait?: (holder: string) => void; }
export class LiminalProductStoreReadError extends Error {
  readonly code: string;
  constructor(cause: unknown) {
    super(cause instanceof OperatorStateFileCorruptError ? cause.message : 'LIMINAL_PRODUCT_STORE_INVALID', { cause });
    this.code = cause instanceof OperatorStateFileCorruptError ? cause.code : 'LIMINAL_PRODUCT_STORE_INVALID';
  }
}
export class FileLiminalProductCommandStore implements LiminalProductCommandStore {
  private queue = Promise.resolve();
  private readonly leaseTimeoutMs: number;
  private readonly leaseMaxWaitMs: number;
  private readonly onLeaseWait: (holder: string) => void;
  constructor(private readonly file: string, options: FileLiminalProductCommandStoreOptions = {}) {
    const envTimeout = Number(process.env.LIMINAL_PRODUCT_STORE_LEASE_TIMEOUT_MS);
    this.leaseTimeoutMs = options.leaseTimeoutMs ?? (Number.isFinite(envTimeout) && envTimeout > 0 ? envTimeout : DEFAULT_LEASE_TIMEOUT_MS);
    const envMax = Number(process.env.LIMINAL_PRODUCT_STORE_LEASE_MAX_WAIT_MS);
    this.leaseMaxWaitMs = options.leaseMaxWaitMs ?? (Number.isFinite(envMax) && envMax > 0 ? envMax : DEFAULT_LEASE_MAX_WAIT_MS);
    this.onLeaseWait = options.onLeaseWait ?? (holder => {
      process.stderr.write(`Waiting for the product store lease held by ${holder} `
        + `(healthy holder: up to ${Math.round(this.leaseMaxWaitMs / 1000)}s, else ${Math.round(this.leaseTimeoutMs / 1000)}s; set LIMINAL_PRODUCT_STORE_LEASE_MAX_WAIT_MS / LIMINAL_PRODUCT_STORE_LEASE_TIMEOUT_MS to change)\n`);
    });
    if (!path.isAbsolute(file)) throw new Error('LIMINAL_PRODUCT_STORE_PATH_NOT_ABSOLUTE');
  }
  private cache: { stamp: OperatorStateFileStamp | null; values: Record<string, LiminalProductProjection> } | undefined;
  private readonly entryJsonCache = new WeakMap<object, string>();
  async read(key: string): Promise<LiminalProductProjection | null> {
    await this.queue;
    const values = await this.readAll();
    if (!Object.hasOwn(values, key)) return null;
    const value = values[key];
    if (!value || typeof value !== 'object' || Array.isArray(value)) { throw new LiminalProductStoreReadError(new Error('Invalid stored projection')); }
    return value;
  }
  write(key: string, projection: LiminalProductProjection): Promise<void> {
    const operation = this.queue.then(async () => {
      await mkdir(path.dirname(this.file), { recursive: true });
      await this.holdLease(`${this.file}.lease`, async () => {
        const values = { ...await this.readAll(), [key]: projection };
        if (projection && typeof projection === 'object') this.entryJsonCache.delete(projection);
        await writeFileAtomic(this.file, stringifyPrettyProjections(values, this.entryJsonCache));
        this.cache = { stamp: await operatorStateFileStamp(this.file), values };
      });
    });
    this.queue = operation.then(() => undefined, () => undefined);
    return operation;
  }
  withLease<T>(key: string, operation: () => Promise<T>): Promise<T> {
    const name = createHash('sha256').update(key).digest('hex').slice(0, 16);
    return this.holdLease(path.join(`${this.file}.leases`, `${name}.lease`), operation);
  }
  private async holdLease<T>(rawLease: string, operation: () => Promise<T>): Promise<T> {
    const lease = canonicalLockPath(rawLease);
    await mkdir(path.dirname(lease), { recursive: true });
    const token = randomUUID();
    let acquiredIno: number;
    try {
      acquiredIno = await acquireDirLease({ lease, token, timeoutMs: this.leaseTimeoutMs, maxWaitMs: this.leaseMaxWaitMs, onWait: this.onLeaseWait });
    } catch (error) {
      if (error instanceof LeaseTimeoutError) {
        throw new Error(`LIMINAL_PRODUCT_STORE_LEASE_TIMEOUT: lease ${lease} held by ${error.holder} after ${error.waitedMs}ms`);
      }
      throw error;
    }
    const heartbeat = setInterval(() => {
      void (async () => {
        const currentStat = await stat(lease);
        if (currentStat.ino !== acquiredIno) return;
        const owner = JSON.parse(await readFile(path.join(lease, 'owner.json'), 'utf8')) as { token?: string };
        if (owner.token !== token) return;
        const now = new Date();
        await utimes(lease, now, now);
      })().catch(() => undefined);
    }, 10_000);
    heartbeat.unref();
    let result: T | undefined;
    let operationError: unknown;
    try {
      result = await operation();
    } catch (error) { operationError = error; }
    clearInterval(heartbeat);
    let releaseError: unknown;
    try {
      await releaseDirLease(lease, token, undefined, acquiredIno);
    } catch (error) { releaseError = error; }
    if (operationError) throw operationError;
    if (releaseError) throw releaseError;
    return result as T;
  }
  private async readAll(): Promise<Record<string, LiminalProductProjection>> {
    const stamp = await operatorStateFileStamp(this.file);
    const cached = this.cache;
    if (cached && sameOperatorStateFileStamp(cached.stamp, stamp)) return cached.values;
    const values = await this.load();
    this.cache = { stamp, values };
    return values;
  }
  private async load(): Promise<Record<string, LiminalProductProjection>> {
    try {
      const value = parseOperatorStateFile(this.file, await readFile(this.file, 'utf8'));
      if (!value || typeof value !== 'object' || Array.isArray(value)) { throw new Error('Invalid product store envelope'); }
      return value as Record<string, LiminalProductProjection>;
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === 'ENOENT') return {};
      throw new LiminalProductStoreReadError(error);
    }
  }
}
function stringifyPrettyProjections(
  values: Record<string, LiminalProductProjection>,
  cache: WeakMap<object, string>,
): string {
  const entries = Object.entries(values);
  if (entries.length === 0) return '{}\n';
  const lines = new Array<string>(entries.length);
  for (let i = 0; i < entries.length; i += 1) {
    const [key, value] = entries[i]!;
    let rendered = value && typeof value === 'object' ? cache.get(value) : undefined;
    if (rendered === undefined) {
      const raw = JSON.stringify(value, null, 2);
      if (raw === undefined) return `${JSON.stringify(values, null, 2)}\n`;
      rendered = raw.replace(/\n/g, '\n  ');
      if (value && typeof value === 'object') cache.set(value, rendered);
    }
    lines[i] = `  ${JSON.stringify(key)}: ${rendered}`;
  }
  return `{\n${lines.join(',\n')}\n}\n`;
}
function commandDigest(value: unknown): string { return createHash('sha256').update(canonical(value)).digest('hex'); }
const LIVE_PORT_AUTHORITY_TTL_MS = 30_000;
const livePortAuthorityVerified = new Map<string, { promise: Promise<void>; verifiedAt: number }>();
export function resetLiminalProductPortAuthorityMemoForTests(): void { livePortAuthorityVerified.clear(); }
async function assertLiveProductionAuthorityCensus(): Promise<void> {
  if (process.env.NODE_ENV === 'test') return;
  const packageRoot = fileURLToPath(new URL('../..', import.meta.url));
  const now = Date.now();
  let entry = livePortAuthorityVerified.get(packageRoot);
  if (!entry || now - entry.verifiedAt >= LIVE_PORT_AUTHORITY_TTL_MS) {
    const promise = scanProductionEntrypointAuthorityLocators(packageRoot, ['src/runtime-core/LiminalProductCommandPort.ts'])
      .then(enforceProductionAuthorityEntrypoints);
    entry = { promise, verifiedAt: now };
    livePortAuthorityVerified.set(packageRoot, entry);
    const created = entry;
    promise.catch(() => {
      if (livePortAuthorityVerified.get(packageRoot) === created) livePortAuthorityVerified.delete(packageRoot);
    });
  }
  return entry.promise;
}
export interface LiminalOwnerReviewReceipt {
  readonly schema: 'sinter.liminal-owner-review-receipt';
  readonly schemaVersion: 1;
  readonly decisionDigest: string;
  readonly authorityKeyDigest: string;
  readonly signature: string;
}
export interface LiminalOwnerReviewAuthority {
  submit(command: LiminalOwnerReviewCommand): Promise<LiminalOwnerReviewReceipt>;
  verify(command: LiminalOwnerReviewCommand, receipt: LiminalOwnerReviewReceipt): boolean;
}
export interface LiminalTeachingCompiler { compile(command: LiminalCreativeCommand): Promise<Readonly<{ command: LiminalCreativeCommand; receipt: LiminalTeachingReceipt; }>>; }
export class LiminalProductCommandPort {
  private readonly inFlight = new Map<string, Promise<LiminalProductProjection>>();
  constructor(private readonly createAuthority: Pick<LiminalCommandService,
    'execute' | 'verifyReceipt' | 'sealOwnerReviewAdmission' | 'readVerifiedArtifact'
    | 'restoreVerifiedArtifact' | 'readVerifiedRenderedEvidence'
    | 'restoreVerifiedRenderedEvidence'
    | 'readVerifiedResult' | 'linkDreamProjection' | 'runJudgmentEffect'>,
    private readonly reviewAuthority?: LiminalOwnerReviewAuthority,
    private readonly store: LiminalProductCommandStore = new MemoryLiminalProductCommandStore(),
    private readonly teachingCompiler?: LiminalTeachingCompiler) {}
  async submitCreate(surface: LiminalCreateSurface, command: LiminalCreativeCommand): Promise<LiminalProductProjection> {
    if (!['cli', 'studio', 'chat', 'campaign'].includes(surface)) { throw new Error('LIMINAL_SURFACE_CREATE_FORBIDDEN'); }
    await assertLiveProductionAuthorityCensus();
    return this.settle(command.idempotencyKey, command, async digest => {
      if (command.teaching && !this.teachingCompiler) { throw new Error('LIMINAL_TEACHING_COMPILER_REQUIRED'); }
      const compiled = command.teaching ? await this.teachingCompiler!.compile(command) : undefined;
      return { kind: 'create', status: 'completed', commandDigest: digest,
        result: await this.createAuthority.execute(compiled?.command ?? command),
        ...(compiled ? { teachingReceipt: compiled.receipt } : {}) };
    });
  }
  async replayCreate(command: LiminalCreativeCommand): Promise<LiminalProductProjection> {
    const projection = await this.store.read(command.idempotencyKey);
    if (projection === null) throw new Error('LOOP_REPLAY_PROJECTION_MISSING');
    if (projection.kind !== 'create' || projection.commandDigest !== commandDigest(command)) { throw new Error('LOOP_REPLAY_PROJECTION_MISSING_OR_WRONG_COMMAND'); }
    return projection;
  }
  async readVerifiedCreateResult(command: LiminalCreativeCommand, projection: Extract<LiminalProductProjection, { kind: 'create' }>): Promise<LiminalCommandResult> {
    if (projection.commandDigest !== commandDigest(command)) { throw new Error('LIMINAL_CREATE_PROJECTION_COMMAND_MISMATCH'); }
    if (command.teaching && !this.teachingCompiler) { throw new Error('LIMINAL_TEACHING_COMPILER_REQUIRED'); }
    const compiled = command.teaching ? await this.teachingCompiler!.compile(command) : undefined;
    const result = await this.createAuthority.readVerifiedResult(command.idempotencyKey, compiled?.command ?? command);
    if (projection.result?.operationId !== result.operationId || projection.result.receipt?.signature !== result.receipt.signature) { throw new Error('LIMINAL_CREATE_PROJECTION_RESULT_MISMATCH'); }
    return result;
  }
  async submitReevaluation(surface: 'cli' | 'studio', command: LiminalReevaluationProjectionCommand): Promise<LiminalProductProjection> {
    if (!['cli', 'studio'].includes(surface)) { throw new Error('LIMINAL_SURFACE_REEVALUATION_FORBIDDEN'); }
    return this.settle(command.idempotencyKey, command, async digest => {
      const parent = await this.store.read(command.parentCreateIdempotencyKey);
      const result = await this.createAuthority.readVerifiedResult(command.reevaluationIdempotencyKey, command.parentCommand);
      const valid = parent?.kind === 'create' && this.createAuthority.verifyReceipt(parent.result.receipt)
        && parent.result.receipt.commandDigest === result.receipt.commandDigest
        && this.createAuthority.verifyReceipt(result.receipt)
        && result.operationId !== parent.result.operationId
        && result.receipt.operationId === result.operationId
        && result.lineageId === parent.result.lineageId
        && result.receipt.lineageId === result.lineageId
        && result.domain === command.parentCommand.domain
        && canonical(result.artifacts) === canonical(parent.result.artifacts)
        && result.receipt.artifactDigest === parent.result.receipt.artifactDigest
        && SHA256.test(result.receipt.actionAuthorityDigest ?? '')
        && result.receipt.learningEligible === false
        && result.attempts.maximum === 1 && result.attempts.consumed <= 1
        && result.evidence.status === 'rendered'
        && SHA256.test(result.evidence.earlyFrameDigest ?? '')
        && SHA256.test(result.evidence.lateFrameDigest ?? '')
        && result.evidence.rendererIdentity === parent.result.evidence.rendererIdentity
        && result.evidence.runtimeErrors.length === 0
        && result.evidence.evidenceDigest === result.receipt.evidenceDigest
        && result.evaluation.evidenceDigest === result.receipt.evidenceDigest
        && result.evaluation.admissionEligible && !result.evaluation.degraded
        && result.evaluation.identityValid
        && result.evaluation.evaluatorIdentity === result.roles.evaluator;
      if (!valid) throw new Error('LIMINAL_REEVALUATION_PROJECTION_INVALID');
      await this.createAuthority.restoreVerifiedArtifact(parent.result, result);
      await this.createAuthority.restoreVerifiedRenderedEvidence(result, command.renderedEvidence);
      await this.createAuthority.readVerifiedRenderedEvidence(result);
      return { kind: 'create', status: 'completed', commandDigest: digest, result };
    });
  }
  async propose(surface: LiminalProposalSurface, proposal: LiminalCommandProposal): Promise<LiminalProductProjection> {
    if (!['cortex', 'gardener', 'daemon', 'scheduler'].includes(surface)) { throw new Error('LIMINAL_SURFACE_PROPOSAL_FORBIDDEN'); }
    validateProposal(proposal);
    return this.settle(proposal.idempotencyKey, proposal, digest => Promise.resolve({ kind: 'proposal', status: 'proposed', commandDigest: digest, proposal, }));
  }
  projection(idempotencyKey: string): Promise<LiminalProductProjection | null> { return this.store.read(idempotencyKey); }
  async verifiedCreate(idempotencyKey: string): Promise<Extract<LiminalProductProjection,
    { kind: 'create' }>> {
    const projection = await this.store.read(idempotencyKey);
    if (projection?.kind !== 'create' || !this.createAuthority.verifyReceipt(projection.result.receipt)
      || projection.result.evidence.status !== 'rendered'
      || !projection.result.evidence.evidenceDigest
      || projection.result.receipt.evidenceDigest !== projection.result.evidence.evidenceDigest
      || projection.result.evaluation.evidenceDigest !== projection.result.evidence.evidenceDigest
      || !projection.result.evaluation.admissionEligible
      || projection.result.evaluation.degraded
      || !projection.result.evaluation.identityValid) { throw new Error('LIMINAL_VERIFIED_CREATE_INVALID'); }
    await this.createAuthority.readVerifiedRenderedEvidence(projection.result);
    return projection;
  }
  async verifiedArtifact(idempotencyKey: string, expectedArtifactDigest?: string) {
    const projection = await this.verifiedCreate(idempotencyKey);
    if (expectedArtifactDigest && projection.result.receipt.artifactDigest !== expectedArtifactDigest) { throw new Error('LIMINAL_ARTIFACT_RECEIPT_INVALID'); }
    return this.createAuthority.readVerifiedArtifact(projection.result);
  }
  async verifiedOwnerEvidence(createKey: string, reviewKey: string): Promise<VerifiedLiminalOwnerEvidence> {
    const [create, review] = await Promise.all([this.store.read(createKey), this.store.read(reviewKey)]);
    if (create?.kind !== 'create' || review?.kind !== 'owner-review' || review.command.decision !== 'accepted'
      || review.command.createIdempotencyKey !== createKey
      || !this.reviewAuthority?.verify(review.command, review.receipt)
      || !this.createAuthority.verifyReceipt(create.result.receipt)
      || review.command.operationId !== create.result.operationId
      || review.command.artifactRootDigest !== create.result.receipt.artifactDigest
      || review.command.evidenceRootDigest !== create.result.evidence.evidenceDigest) { throw new Error('LIMINAL_VERIFIED_OWNER_EVIDENCE_INVALID'); }
    validateCreativeLabelAdmission(review.admissions.creativeLabel, 'few-shot');
    validateRoutingOutcomeAdmission(review.admissions.routing, { role: 'generator', domain: create.result.domain, model: create.result.roles.generator });
    validateExplorationDecisionAdmission(review.admissions.exploration, { purpose: 'evolution-reward', artifactId: create.result.operationId, role: 'generator', domain: create.result.domain });
    if (review.admissions.exploration.criterionDigest !== review.command.criterionDigest
      || review.admissions.routing.artifactDigest !== create.result.receipt.artifactDigest
      || review.admissions.routing.evidenceDigest !== create.result.evidence.evidenceDigest
      || review.admissions.routing.criterionScore !== create.result.evaluation.score) { throw new Error('LIMINAL_VERIFIED_OWNER_EVIDENCE_INVALID'); }
    return Object.freeze({ createKey, ownerReviewKey: reviewKey,
      operationId: create.result.operationId, lineageId: create.result.lineageId,
      createCommandDigest: create.commandDigest,
      createReceiptDigest: commandDigest(create.result.receipt),
      reviewCommandDigest: review.commandDigest,
      reviewDecisionDigest: review.receipt.decisionDigest,
      reviewReceiptDigest: commandDigest(review.receipt),
      artifactDigest: create.result.receipt.artifactDigest,
      evidenceDigest: create.result.evidence.evidenceDigest!,
      criterionDigest: review.command.criterionDigest, domain: create.result.domain,
      quality: review.admissions.routing.criterionScore, decision: review.command.decision });
  }
  async readBoundJudgeSource(createKey: string): Promise<{ evidence: JudgeScoringEvidence; source: string; rendererEnvironmentDigest?: string; }> {
    const evidence = await this.judgeScoringEvidence(createKey);
    const result = await this.readBoundJudgeResult(evidence);
    const artifact = await this.createAuthority.readVerifiedArtifact(result);
    return { evidence, source: artifact.source, rendererEnvironmentDigest: result.evidence.rendererEnvironmentDigest };
  }
  async readBoundTasteAdmission(createKey: string): Promise<CreativeLabelAdmission> {
    const { evidence, source } = await this.readBoundJudgeSource(createKey);
    if (evidence.decision !== 'accepted') throw new Error('LIMINAL_JUDGE_EVIDENCE_REJECTED');
    const artifactDigest = createHash('sha256').update(source).digest('hex');
    return createCreativeLabelAdmission({
      artifactDigest, evidenceDigest: evidence.evidenceDigest,
      decisionDigest: commandDigest({ use: 'evaluator-training', artifactDigest, createReceiptDigest: evidence.createReceiptDigest, reviewDecisionDigest: evidence.reviewDecisionDigest }),
      trainingEvidence: { operationDigest: createHash('sha256').update(evidence.operationId).digest('hex'), quality: evidence.quality },
      rendered: true, identityValid: true, digestMatched: true, degraded: false,
      trustKind: 'judge-scoring', allowedUses: ['evaluator-training'],
    }, { sealAdmission: value => this.createAuthority.sealOwnerReviewAdmission(value) });
  }
  private async readBoundJudgeResult(evidence: JudgeScoringEvidence): Promise<LiminalCommandResult> {
    const result = await this.createAuthority.readVerifiedResult(evidence.createKey);
    if (evidence.evaluationBinding !== 'bound' || result.operationId !== evidence.operationId || result.lineageId !== evidence.lineageId || result.domain !== evidence.domain
      || result.receipt.commandDigest !== evidence.createCommandDigest
      || commandDigest(result.receipt) !== evidence.createReceiptDigest) { throw new Error('LIMINAL_JUDGE_SOURCE_BINDING_INVALID'); }
    return result;
  }
  async judgeScoringEvidence(createKey: string): Promise<JudgeScoringEvidence> {
    const create = await this.store.read(createKey);
    const result = create?.kind === 'create' ? create.result : undefined;
    if (!create || !result || !this.createAuthority.verifyReceipt(result.receipt) || result.evidence.status !== 'rendered' || !result.evidence.evidenceDigest
      || result.receipt.evidenceDigest !== result.evidence.evidenceDigest
      || result.evaluation.evidenceDigest !== result.evidence.evidenceDigest
      || result.evaluation.degraded
      || !result.evaluation.identityValid
      || result.evaluation.evaluatorIdentity !== result.roles.evaluator
      || !Number.isFinite(result.evaluation.score)
      || classifyEvaluationBinding(result.receipt, result.evaluation) === 'mismatch') { throw new Error('LIMINAL_JUDGE_EVIDENCE_CREATE_INVALID'); }
    if (result.evaluation.failureClass && result.evaluation.failureClass !== 'aesthetic' && result.evaluation.failureClass !== 'none') { throw new Error('LIMINAL_JUDGE_EVIDENCE_INFRA_FAILURE'); }
    const policyDigest = commandDigest({ ruleId: JUDGE_SCORING_RULE_ID, positiveFloor: JUDGE_POSITIVE_FLOOR, hardNegativeBelow: JUDGE_HARD_NEGATIVE_BELOW });
    if (result.evaluation.scoreState === 'unscored') throw new Error('LIMINAL_JUDGE_EVIDENCE_INFRA_FAILURE');
    const decision = classifyJudgeScore(result.evaluation.score);
    if (decision === 'accepted' && !result.evaluation.admissionEligible) { throw new Error('LIMINAL_JUDGE_EVIDENCE_CREATE_INVALID'); }
    if (decision !== 'accepted' && (result.receipt.evaluationDigest === undefined
      || (!result.evaluation.admissionEligible && (
        result.receipt.evaluationDigest !== evaluationBindingDigest(result.evaluation) || result.evaluation.rejectionReasons.length !== 1
        || result.evaluation.rejectionReasons[0] !== 'below-quality-floor'
      )))) { throw new Error('LIMINAL_JUDGE_EVIDENCE_CREATE_INVALID'); }
    if (decision === 'gray') throw new Error('LIMINAL_JUDGE_EVIDENCE_GRAY_ZONE');
    const judge = result.evaluation.evaluatorIdentity;
    const evaluationBinding = classifyEvaluationBinding(result.receipt, result.evaluation) as Exclude<EvaluationBinding, 'mismatch'>;
    const decisionDigest = commandDigest({ ruleId: JUDGE_SCORING_RULE_ID, policyDigest, judge,
      score: result.evaluation.score, decision, createKey,
      createReceiptDigest: commandDigest(result.receipt),
      ...(evaluationBinding === 'legacy-unbound' ? { evaluationBinding } : {}) });
    const evidenceDigest = result.evidence.evidenceDigest;
    const label = createCreativeLabelAdmission({
      artifactDigest: result.receipt.artifactDigest, evidenceDigest, decisionDigest,
      rendered: true, identityValid: true, digestMatched: true, degraded: false,
      trustKind: 'judge-scoring',
      allowedUses: decision === 'accepted' ? ['few-shot', 'evaluator-training'] : ['hard-negative'] }, { sealAdmission: value => this.createAuthority.sealOwnerReviewAdmission(value) });
    return Object.freeze({ createKey, ownerReviewKey: `judge-scoring:${policyDigest}`,
      provenance: 'judge-scoring-evidence' as const, operationId: result.operationId,
      lineageId: result.lineageId,
      createCommandDigest: evaluationBinding === 'bound' ? result.receipt.commandDigest : create.commandDigest,
      createReceiptDigest: commandDigest(result.receipt), reviewCommandDigest: policyDigest,
      reviewDecisionDigest: decisionDigest, reviewReceiptDigest: decisionDigest,
      artifactDigest: result.receipt.artifactDigest, evidenceDigest,
      criterionDigest: commandDigest({ ruleId: JUDGE_SCORING_RULE_ID, judge }),
      domain: result.domain, quality: result.evaluation.score, decision, ruleId: JUDGE_SCORING_RULE_ID,
      policyDigest, judge, score: result.evaluation.score, evaluationBinding, label });
  }
  legacyBackfillRow(input: Parameters<typeof buildLegacyBackfillRow>[0]): LegacyBackfillRow { return buildLegacyBackfillRow(input, { sealAdmission: value => this.createAuthority.sealOwnerReviewAdmission(value) }); }
  async verifiedJudgeEvidence(createKey: string, requireBoundJournal = false):
    Promise<JudgeScoringEvidence & VerifiedLiminalOwnerEvidence> {
    const evidence = await this.judgeScoringEvidence(createKey);
    if (evidence.decision !== 'accepted') throw new Error('LIMINAL_JUDGE_EVIDENCE_REJECTED');
    if (requireBoundJournal) await this.readBoundJudgeResult(evidence);
    return evidence as JudgeScoringEvidence & VerifiedLiminalOwnerEvidence;
  }
  linkDreamProjection(operationIds: readonly string[], projectionDigest: string): Promise<void[]> { return Promise.all(operationIds.map(operationId => this.createAuthority.linkDreamProjection(operationId, projectionDigest))); }
  runCompoundJudgment<T>(input: { idempotencyKey: string; binding: unknown; identity: string; maxTransportAttempts: 1; effect: () => Promise<T> }): Promise<T> { return this.createAuthority.runJudgmentEffect({ ...input, role: 'evaluator' }); }
  runResearchProviderEffect<T>(input: { idempotencyKey: string; binding: unknown;
    identity: string; role: 'generator' | 'evaluator' | 'harness' | 'studio';
    maxTransportAttempts: number;
    countActualAttempts?: boolean;
    replayOnly?: boolean;
    effect: () => Promise<T> }): Promise<T> { return this.createAuthority.runJudgmentEffect(input); }
  async submitOwnerReview(surface: 'cli' | 'studio', command: LiminalOwnerReviewCommand): Promise<LiminalProductProjection> {
    if (!['cli', 'studio'].includes(surface)) { throw new Error('LIMINAL_SURFACE_OWNER_REVIEW_FORBIDDEN'); }
    validateOwnerReview(command);
    if (!this.reviewAuthority) throw new Error('LIMINAL_OWNER_REVIEW_AUTHORITY_MISSING');
    return this.settle(command.idempotencyKey, command, async digest => {
      const create = await this.store.read(command.createIdempotencyKey);
      if (create?.kind !== 'create' || !this.createAuthority.verifyReceipt(create.result.receipt) || create.result.operationId !== command.operationId
        || create.result.receipt.artifactDigest !== command.artifactRootDigest
        || create.result.receipt.evidenceDigest !== command.evidenceRootDigest
        || create.result.evidence.evidenceDigest !== command.evidenceRootDigest
        || create.result.evidence.status !== 'rendered'
        || !create.result.evaluation.admissionEligible
        || create.result.evaluation.degraded || !create.result.evaluation.identityValid
        || create.result.evaluation.evidenceDigest !== command.evidenceRootDigest) { throw new Error('LIMINAL_OWNER_REVIEW_CREATE_EVIDENCE_INVALID'); }
      const receipt = await this.reviewAuthority!.submit(command);
      if (!SHA256.test(receipt.decisionDigest) || !SHA256.test(receipt.authorityKeyDigest) || !SHA256.test(receipt.signature)
        || !this.reviewAuthority!.verify(command, receipt)) { throw new Error('LIMINAL_OWNER_REVIEW_RECEIPT_INVALID'); }
      const authority = { sealAdmission: (value: unknown) => this.createAuthority.sealOwnerReviewAdmission(value) };
      const admissions = mintOwnerReviewAdmissions(command, receipt, create.result, authority);
      await recordOwnerRoutingOutcome(command, receipt, create.result, authority);
      return { kind: 'owner-review', status: 'reviewed', commandDigest: digest, command, receipt, admissions };
    });
  }
  private async settle(key: string, command: unknown, operation: (digest: string) => Promise<LiminalProductProjection>):
    Promise<LiminalProductProjection> {
    if (!key.trim()) throw new Error('LIMINAL_PRODUCT_IDEMPOTENCY_KEY_REQUIRED');
    const digest = commandDigest(command);
    const existing = await this.store.read(key);
    if (existing) {
      if (existing.commandDigest !== digest) throw new Error('IDEMPOTENCY_KEY_REBOUND');
      return existing;
    }
    const running = this.inFlight.get(key);
    if (running) return running;
    const settleOnce = async (): Promise<LiminalProductProjection> => {
      const persisted = await this.store.read(key);
      if (persisted) {
        if (persisted.commandDigest !== digest) throw new Error('IDEMPOTENCY_KEY_REBOUND');
        return persisted;
      }
      const projection = await operation(digest);
      await this.store.write(key, projection);
      return projection;
    };
    const pending = (this.store.withLease ? this.store.withLease(key, settleOnce) : settleOnce()).finally(() => this.inFlight.delete(key));
    this.inFlight.set(key, pending);
    return pending;
  }
}
const SHA256 = /^[a-f0-9]{64}$/;
async function recordOwnerRoutingOutcome(command: LiminalOwnerReviewCommand, receipt: LiminalOwnerReviewReceipt, create: LiminalCommandResult, authority: CreativeAdmissionSigner): Promise<void> {
  if (command.decision !== 'accepted') return;
  const { recordOwnerAcceptedRouting } = await import('../routing/OwnerRoutingOutcome.js');
  await recordOwnerAcceptedRouting({ create, decisionDigest: receipt.decisionDigest }, authority);
}
function mintOwnerReviewAdmissions(command: LiminalOwnerReviewCommand, receipt: LiminalOwnerReviewReceipt, create: LiminalCommandResult, authority: CreativeAdmissionSigner): LiminalOwnerReviewAdmissions {
  const evidence = {
    artifactDigest: create.receipt.artifactDigest,
    evidenceDigest: create.evidence.evidenceDigest!,
    decisionDigest: receipt.decisionDigest,
    rendered: (create.evidence.status === 'rendered') as true,
    identityValid: create.evaluation.identityValid as true,
    digestMatched: (create.evaluation.evidenceDigest === create.evidence.evidenceDigest) as true,
    degraded: create.evaluation.degraded as false,
  };
  return Object.freeze({
    creativeLabel: createCreativeLabelAdmission({ ...evidence, trustKind: 'owner-preference', allowedUses: command.decision === 'accepted' ? ['few-shot', 'evaluator-training'] : ['hard-negative'] }, authority),
    routing: createRoutingOutcomeAdmission({ ...evidence, role: 'generator', domain: create.domain, model: create.roles.generator, ownerDecision: command.decision, criterionScore: create.evaluation.score }, authority),
    exploration: createExplorationDecisionAdmission({ ...evidence,
      purpose: 'evolution-reward', artifactId: command.operationId,
      role: 'generator', domain: create.domain,
      ownerDecision: command.decision,
      criterionScore: create.evaluation.score,
      criterionDigest: command.criterionDigest }, authority),
  });
}
function validateProposal(value: LiminalCommandProposal): void {
  if (value.schema !== 'sinter.liminal-proposal' || value.schemaVersion !== 1 || value.requestedKind !== 'generate-candidate' || !value.idempotencyKey.trim()
    || !SHA256.test(value.briefDigest) || !SHA256.test(value.authorityDigest)) { throw new Error('LIMINAL_COMMAND_PROPOSAL_INVALID'); }
}
function validateOwnerReview(value: LiminalOwnerReviewCommand): void {
  if (value.schema !== 'sinter.liminal-owner-review-command' || value.schemaVersion !== 1 || !value.idempotencyKey.trim() || !value.createIdempotencyKey.trim()
    || value.createIdempotencyKey === value.idempotencyKey || !value.operationId.trim()
    || !SHA256.test(value.artifactRootDigest) || !SHA256.test(value.evidenceRootDigest)
    || !value.feedback.trim() || !['accepted', 'rejected'].includes(value.decision)
    || !SHA256.test(value.criterionDigest)) { throw new Error('LIMINAL_OWNER_REVIEW_COMMAND_INVALID'); }
}
