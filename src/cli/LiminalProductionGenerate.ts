import { classifyJudgeScore } from '../learning/JudgeFloor.js';
import { createHash, randomUUID } from 'node:crypto';
import { constants, existsSync, readFileSync } from 'node:fs';
import { readFile, mkdir, mkdtemp, open, rename, rm } from 'node:fs/promises';
import { resolveSinterProjectRoot } from '../fs/projectRoot.js';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  buildGovernedRevisionPrompt,
  createProductionLiminalRuntime,
  defaultSharedRuntimeRoot,
  MIN_STAGED_CREATE_PROVIDER_CALLS,
  twoStageJudgeEnabled,
  type ProductionLiminalReviseInput,
  type ProductionLiminalRuntime,
} from '../runtime-core/ProductionLiminalRuntime.js';
import type { LiminalCommandResult, LiminalCommandService, LiminalCreativeCommand, } from '../runtime-core/LiminalCommandService.js';
import { AuthoredCreativeDoctrineStore } from '../runtime-core/AuthoredCreativeDoctrine.js';
import { GovernedCreativeTeachingCompiler } from '../runtime-core/GovernedCreativeTeachingCompiler.js';
import { enforceProductionAuthorityEntrypoints } from '../runtime-core/ProductionAuthorityRegistry.js';
import { scanProductionEntrypointAuthorityLocators } from '../runtime-core/ProductionAuthorityScanner.js';
import { REVISION_FRAME_NAMES, type PriorRun } from '../generators/revision/RevisionBrief.js';
import { buildHostProofPage, validateSVGFragment, type SVGFragmentSpec } from '../generators/svg/SVGFragment.js';
import { assertBlenderReady } from '../render/BlenderReadiness.js';
import { FileLiminalProductCommandStore, LiminalProductStoreReadError, type LiminalTeachingReceipt, } from '../runtime-core/LiminalProductCommandPort.js';
import { writeFileAtomic } from '../utils/atomicWrite.js';
import { describeMedium, MEDIUM_FILENAME, type MediumDecision } from '../core/MediumLine.js';
import { assertNextDomainEnabled, isNextDomainId } from '../config/nextDomains.js';
import { buildHauteAtelierWrapperStyleBlock, resolveActiveHauteAtelierTheme, } from '../config/HauteAtelierThemes.js';
import { renderDatamosh } from '../render/DatamoshRenderer.js';
import { setSinterMemoryStage } from '../telemetry/SinterMemoryProfile.js';
import { withBoundLoopJournal, LoopOutcomeUnknown, LoopReplayIntegrityError, type LoopReplayOptions } from './LiminalProductionLoops.js';
export const MAX_GOVERNED_ITERATIONS = 5;
export const DEFAULT_REVISION_TARGET_SCORE = 0.72;
export interface GovernedCliCompatibility {
  readonly explicitMaxIterations?: number;
  readonly stages?: string;
  readonly useSwarm?: boolean;
  readonly learn?: boolean;
  readonly intuition?: boolean;
  readonly aesthetic?: boolean;
  readonly voice?: boolean;
  readonly providerOverride?: boolean;
}
export function assertGovernedCliCompatibility(input: GovernedCliCompatibility): void {
  const incompatible = [
    input.explicitMaxIterations !== undefined
      && (!Number.isInteger(input.explicitMaxIterations) || input.explicitMaxIterations < 1 || input.explicitMaxIterations > MAX_GOVERNED_ITERATIONS)
      ? `--max-iterations must be an integer between 1 and ${MAX_GOVERNED_ITERATIONS}` : undefined,
    input.stages ? '--stages' : undefined,
    input.useSwarm ? '--use-swarm' : undefined,
    input.intuition ? '--intuition' : undefined,
    input.aesthetic ? '--aesthetic/--aesthetic-config' : undefined,
    input.voice ? '--voice' : undefined,
    input.providerOverride ? '--provider/--model/--base-url/--api-key' : undefined,
  ].filter(Boolean);
  if (incompatible.length) {
    throw new Error(`GOVERNED_GENERATE_FLAGS_UNSUPPORTED:${incompatible.join(',')}`);
  }
}
export interface ProductionCliGenerateInput extends LoopReplayOptions {
  readonly prompt: string;
  readonly domain: string;
  readonly outputRoot: string;
  readonly stateRoot?: string;
  readonly maxTransportAttempts?: number;
  readonly maxIterations?: number;
  readonly targetScore?: number;
  readonly learn?: boolean;
  readonly retryUnknownOutcome?: boolean;
  readonly attemptId?: string;
  readonly teachScope?: string;
  readonly fragmentSpec?: SVGFragmentSpec | null;
  readonly blenderReadiness?: () => void;
  readonly adoptReplayedArtifacts?: boolean;
  readonly mediumDecision?: MediumDecision;
}
export const TEACH_SCOPES = ['visual', 'motion'] as const;
export function parseTeachScope(value: string | undefined): string {
  if (!value || !(TEACH_SCOPES as readonly string[]).includes(value)) {
    throw new Error(`--teach requires one of: ${TEACH_SCOPES.join(', ')} (got ${value ? `"${value}"` : 'nothing'})`);
  }
  return value;
}
export interface DomainTeachingLessonSet {
  readonly domain: string;
  readonly principles: readonly string[];
  readonly promptContracts: readonly string[];
  readonly vocabulary: readonly string[];
  readonly sourceDigest: string;
  readonly sources: readonly string[];
}
export interface ExtractedJudgeFeedback {
  readonly score: number | null;
  readonly admissionEligible: boolean;
  readonly renderStatus: string;
  readonly renderVerdict: string | undefined;
  readonly reasoning: string;
  readonly repairAdvice: string | undefined;
  readonly weaknesses: readonly string[];
  readonly rejectionReasons: readonly string[];
}
export interface GovernedRevisionAttemptRecord {
  readonly iteration: number;
  readonly operationId: string;
  readonly score: number | null;
  readonly admissionEligible: boolean;
  readonly renderStatus: string;
  readonly attemptsConsumed: number;
  readonly selected: boolean;
  readonly revisedFromIteration?: number;
}
export interface GovernedRevisionSummary {
  readonly maxIterations: number;
  readonly iterationsRun: number;
  readonly targetScore: number;
  readonly selectedIteration: number;
  readonly stoppedReason: 'target-met' | 'max-iterations' | 'budget-exhausted' | 'replayed' | 'missing-source';
  readonly totalAttemptsConsumed: number;
  readonly attempts: readonly GovernedRevisionAttemptRecord[];
}
export interface ProductionCliGenerateResult {
  readonly result: LiminalCommandResult;
  readonly sourcePath: string;
  readonly playablePath: string;
  readonly fragmentPath?: string;
  readonly hostProofPath?: string;
  readonly previewPath?: string;
  readonly mediumLine?: string;
  readonly mediumPath?: string;
  readonly artifactsPresent: boolean;
  readonly prior?: PriorRun;
  readonly originalArtifactDirectory?: string;
  readonly teachingReceipt?: LiminalTeachingReceipt;
  readonly revisionSummary?: GovernedRevisionSummary;
}
export const NO_ARTIFACT_EXIT_CODE = 4;
export function replayNoticeLines(governed: Pick<ProductionCliGenerateResult, 'artifactsPresent' | 'originalArtifactDirectory'>, outputRoot: string): string[] | null {
  if (governed.artifactsPresent) return null;
  return [
    `REPLAYED: this Create was already accepted earlier; no new generation ran and nothing was saved to ${outputRoot}.`,
    `   The scores above describe that earlier run. ${governed.originalArtifactDirectory
      ? `Its files: ${governed.originalArtifactDirectory}`
      : 'Its files are in the run that produced them (location not recorded).'}`,
    '   For a fresh take, change the prompt or the shared runtime root.',
  ];
}
const locationFile = (stateRoot: string, operationDirectory: string): string =>
  path.join(stateRoot, 'artifact-locations', `${operationDirectory}.txt`);
type RuntimeFactory = (options: { root: string; artifactRoot: string; knowledgeRoot?: string }) => Promise<ProductionLiminalRuntime>;
const authorityByPackageRoot = new Map<string, Promise<void>>();
export async function assertProductionEntrypointAuthority(): Promise<void> {
  const packageRoot = fileURLToPath(new URL('../..', import.meta.url));
  let enforced = authorityByPackageRoot.get(packageRoot);
  if (!enforced) {
    enforced = scanProductionEntrypointAuthorityLocators(packageRoot, ['src/cli/LiminalProductionGenerate.ts']) .then((locators) => enforceProductionAuthorityEntrypoints(locators));
    authorityByPackageRoot.set(packageRoot, enforced);
    enforced.catch(() => { authorityByPackageRoot.delete(packageRoot); });
  }
  return enforced;
}
function stableDigest(value: unknown): string {
  const serialize = (item: unknown): string => {
    if (item === null || typeof item !== 'object') return JSON.stringify(item);
    if (Array.isArray(item)) return `[${item.map(serialize).join(',')}]`;
    const record = item as Record<string, unknown>;
    return `{${Object.keys(record).sort().map(key => `${JSON.stringify(key)}:${serialize(record[key])}`).join(',')}}`;
  };
  return createHash('sha256').update(serialize(value)).digest('hex');
}
function nonEmptyStrings(values: unknown): string[] {
  if (!Array.isArray(values)) return [];
  return values .filter((item): item is string => typeof item === 'string') .map(item => item.trim()) .filter(Boolean);
}
function collectLessonsFromEntries(
  raw: unknown, normalizedDomain: string, principles: string[], promptContracts: string[], vocabulary: string[],
): void {
  if (!raw) return;
  if (Array.isArray(raw)) {
    for (const item of raw) {
      if (typeof item === 'string') {
        const text = item.trim();
        if (text) principles.push(text);
        continue;
      }
      if (!item || typeof item !== 'object') continue;
      const obj = item as Record<string, unknown>;
      if (obj.active === false || obj.status === 'retired' || obj.disabled === true) continue;
      const itemDomain = typeof obj.domain === 'string' ? obj.domain.trim().toLowerCase() : undefined;
      const itemDomains = nonEmptyStrings(obj.domains).map(d => d.toLowerCase());
      const matchesDomain =
        (itemDomain !== undefined && (itemDomain === normalizedDomain || itemDomain === 'all' || itemDomain === '*'))
        || (itemDomains.length > 0 && (itemDomains.includes(normalizedDomain) || itemDomains.includes('all') || itemDomains.includes('*')))
        || (itemDomain === undefined && itemDomains.length === 0);
      if (!matchesDomain) continue;
      const text = [obj.text, obj.hint, obj.rule, obj.lesson, obj.principle] .find((candidate): candidate is string => typeof candidate === 'string' && candidate.trim().length > 0);
      if (text) principles.push(text.trim());
      if (typeof obj.promptContract === 'string' && obj.promptContract.trim()) { promptContracts.push(obj.promptContract.trim()); }
    }
    return;
  }
  if (typeof raw !== 'object') return;
  const record = raw as Record<string, unknown>;
  const domainsMap = record.domains && typeof record.domains === 'object' && !Array.isArray(record.domains) ? (record.domains as Record<string, unknown>) : undefined;
  if (domainsMap && Object.prototype.hasOwnProperty.call(domainsMap, normalizedDomain)) { collectLessonsFromEntries(domainsMap[normalizedDomain], normalizedDomain, principles, promptContracts, vocabulary); }
  if (Object.prototype.hasOwnProperty.call(record, normalizedDomain)) { collectLessonsFromEntries(record[normalizedDomain], normalizedDomain, principles, promptContracts, vocabulary); }
  const hasExplicitStructure =
    Array.isArray(record.principles) || Array.isArray(record.promptContracts) || Array.isArray(record.vocabulary) || Array.isArray(record.lessons)
    || Array.isArray(record.hints);
  if (hasExplicitStructure) {
    const fileDomain = typeof record.domain === 'string' ? record.domain.trim().toLowerCase() : undefined;
    if (!fileDomain || fileDomain === normalizedDomain || fileDomain === 'all' || fileDomain === '*') {
      principles.push(...nonEmptyStrings(record.principles));
      promptContracts.push(...nonEmptyStrings(record.promptContracts));
      vocabulary.push(...nonEmptyStrings(record.vocabulary));
      collectLessonsFromEntries(record.lessons, normalizedDomain, principles, promptContracts, vocabulary);
      collectLessonsFromEntries(record.hints, normalizedDomain, principles, promptContracts, vocabulary);
    }
  }
}
export function loadDomainTeachingLessons(stateRoot: string, domain: string): DomainTeachingLessonSet | null {
  const normalizedDomain = domain.trim().toLowerCase();
  if (!normalizedDomain || !stateRoot) return null;
  const candidates: readonly string[] = [
    path.join(stateRoot, 'teaching-lessons.json'),
    path.join(stateRoot, 'lessons', `${normalizedDomain}.json`),
    path.join(stateRoot, 'lessons', 'hints.json'),
    path.join(stateRoot, 'learning', `${normalizedDomain}-lessons.json`),
  ];
  const principles: string[] = [];
  const promptContracts: string[] = [];
  const vocabulary: string[] = [];
  const sources: string[] = [];
  for (const file of candidates) {
    if (!existsSync(file)) continue;
    try {
      const parsed = JSON.parse(readFileSync(file, 'utf8')) as unknown;
      const before = principles.length + promptContracts.length;
      collectLessonsFromEntries(parsed, normalizedDomain, principles, promptContracts, vocabulary);
      if (principles.length + promptContracts.length > before) { sources.push(file); }
    } catch (error) {
      console.warn(`Domain teaching file skipped (${file}): ${error instanceof Error ? error.message : String(error)}`);
    }
  }
  const uniquePrinciples = Array.from(new Set(principles));
  const uniqueContracts = Array.from(new Set(promptContracts));
  const uniqueVocabulary = Array.from(new Set(vocabulary));
  if (uniquePrinciples.length === 0 && uniqueContracts.length === 0) return null;
  const finalPrinciples = uniquePrinciples.length > 0
    ? uniquePrinciples
    : [`Apply verified ${normalizedDomain} lessons to preserve exposure, contrast, and complete framing.`];
  const finalContracts = uniqueContracts.length > 0
    ? uniqueContracts
    : [`Follow every learned ${normalizedDomain} lesson while keeping the primary subject cleanly framed and well exposed.`];
  const finalVocabulary = uniqueVocabulary.length > 0 ? uniqueVocabulary : [normalizedDomain, 'exposure', 'figure-ground', 'framing'];
  return Object.freeze({
    domain: normalizedDomain,
    principles: Object.freeze(finalPrinciples),
    promptContracts: Object.freeze(finalContracts),
    vocabulary: Object.freeze(finalVocabulary),
    sourceDigest: stableDigest({ domain: normalizedDomain, principles: finalPrinciples, promptContracts: finalContracts, vocabulary: finalVocabulary, }),
    sources: Object.freeze(sources),
  });
}
function defaultDomainLearningLessons(domain: string): DomainTeachingLessonSet {
  const normalizedDomain = domain.trim().toLowerCase();
  const domainSpecific: Record<string, { principles: string[]; promptContracts: string[]; vocabulary: string[] }> = {
    hydra: {
      principles: [ 'Separate clean, saturated color zones with .mask(), .layer(), or .thresh() instead of averaging layers into olive or grey-brown mud.', 'Maintain crisp exposure with deep anchors, saturated midtones, and bright highlights via distinct .color(r,g,b) channels and .contrast(1.3-1.7).', ],
      promptContracts: ['Avoid stacked sub-1.0 .mult()/.color() multipliers or muddy complementary .blend(..., 0.5) passes that flatten Hydra output into camo mud.',],
      vocabulary: ['hydra', 'color-separation', 'anti-mud', 'exposure', 'framing'],
    },
    shader: { principles: [ 'Deliver crisp exposure with explicit tonemapping and gamma correction (pow(col, vec3(1.0/2.2))) rather than dark underexposed murk.', 'Keep primary geometry cleanly inside normalized UV framing with clear figure-ground value separation.', ], promptContracts: ['Ensure readable midtones, clean highlights, and full in-frame subject composition across the viewport.',], vocabulary: ['glsl', 'exposure', 'gamma', 'figure-ground', 'in-frame'], },
    glsl: { principles: [ 'Deliver crisp exposure with explicit tonemapping and gamma correction (pow(col, vec3(1.0/2.2))) rather than dark underexposed murk.', 'Keep primary geometry cleanly inside normalized UV framing with clear figure-ground value separation.', ], promptContracts: ['Ensure readable midtones, clean highlights, and full in-frame subject composition across the viewport.',], vocabulary: ['glsl', 'exposure', 'gamma', 'figure-ground', 'in-frame'], },
    three: { principles: [ 'Use ACESFilmicToneMapping with balanced exposure (1.0-1.25) and key+rim lighting so the hero separates crisply from the backdrop.', 'Frame the complete subject inside the camera frustum with level horizon and balanced margins.', ], promptContracts: ['Avoid both underexposed dark scenes and clipped white blowout; keep materials distinct in value.',], vocabulary: ['three', 'tone-mapping', 'rim-light', 'exposure', 'framing'], },
    p5: { principles: [ 'Use crisp exposure and strong bidirectional figure-ground contrast across the full canvas rather than dim low-alpha marks on near-black.', 'Keep the focal structure completely in frame with intentional negative space and finished detail.', ], promptContracts: ['Fill the composition intentionally without corner letterboxing or muddy low-contrast fills.',], vocabulary: ['p5', 'luminosity', 'figure-ground', 'composition', 'in-frame'], },
    nbe: { principles: [ 'Select a high-contrast luminous palette ramp with clean midtones and bright top highlights instead of muddy dark hues.', 'Keep emitter layout and glow balanced so fluid currents read crisply across the full frame.', ], promptContracts: ['Ensure strong value separation between background stop and luminous fluid highlights.',], vocabulary: ['nbe', 'palette-ramp', 'exposure', 'luminance', 'currents'], },
  };
  const chosen = domainSpecific[normalizedDomain] ?? {
    principles: [ 'Maintain crisp, balanced exposure with clear figure-ground value separation and clean color contrast (never muddy grey/olive or underexposed murk).', 'Keep the primary subject completely in frame with level, intentional framing and finished detail.', ],
    promptContracts: [
      `Deliver complete, exhibition-grade ${normalizedDomain} output with legible midtones, clean highlights, and zero accidental cropping.`,
    ],
    vocabulary: [normalizedDomain, 'exposure', 'figure-ground', 'color-contrast', 'completeness'],
  };
  return Object.freeze({
    domain: normalizedDomain,
    principles: Object.freeze(chosen.principles),
    promptContracts: Object.freeze(chosen.promptContracts),
    vocabulary: Object.freeze(chosen.vocabulary),
    sourceDigest: stableDigest({ domain: normalizedDomain, ...chosen }),
    sources: Object.freeze(['builtin:domain-learning-baseline']),
  });
}
async function resolveGovernedDomainTeaching(input: {
  readonly stateRoot: string;
  readonly domain: string;
  readonly prompt: string;
  readonly targetScope: string;
  readonly learn: boolean;
  readonly doctrineStore?: AuthoredCreativeDoctrineStore;
}): Promise<{ readonly doctrineDigest: string; readonly receipt: LiminalTeachingReceipt } | undefined> {
  const normalizedDomain = input.domain.trim().toLowerCase();
  const fileLessons = loadDomainTeachingLessons(input.stateRoot, normalizedDomain);
  const store = input.doctrineStore ?? new AuthoredCreativeDoctrineStore();
  const existingList = store.list();
  const existingScoped = existingList.find(record => record.scope.includes(input.targetScope) && record.scope.includes(normalizedDomain),) ?? existingList.find(record => record.scope.includes(input.targetScope));
  if (!input.learn && !fileLessons && !existingScoped) return undefined;
  const lessons = fileLessons ?? (existingScoped ? undefined : defaultDomainLearningLessons(normalizedDomain));
  let doctrineDigest: string;
  if (lessons) {
    const existingByDigest = existingList.find(record => record.sourceReviewDigest === lessons.sourceDigest && record.scope.includes(input.targetScope),);
    if (existingByDigest) { doctrineDigest = existingByDigest.doctrineDigest; } else {
      const nextVersion = existingList.reduce((max, item) => Math.max(max, item.version), 0) + 1;
      const registered = store.register({
        version: nextVersion,
        sourceReviewDigest: lessons.sourceDigest,
        scope: Array.from(new Set([input.targetScope, normalizedDomain])),
        principles: lessons.principles,
        promptContracts: lessons.promptContracts,
        vocabulary: lessons.vocabulary,
      });
      doctrineDigest = registered.record.doctrineDigest;
    }
  } else { doctrineDigest = existingScoped!.doctrineDigest; }
  const compiler = new GovernedCreativeTeachingCompiler(undefined, store);
  const syntheticCommand: LiminalCreativeCommand = Object.freeze({
    schema: 'sinter.liminal-command',
    schemaVersion: 1,
    kind: 'generate-candidate',
    idempotencyKey: `teaching-compile:${normalizedDomain}:${doctrineDigest.slice(0, 16)}`,
    prompt: input.prompt,
    domain: normalizedDomain,
    layers: Object.freeze([`${normalizedDomain}-composition`]),
    canonicalMainSha: '0'.repeat(40),
    authorityPackageDigest: '0'.repeat(64),
    maxTransportAttempts: 2,
    evalMode: 'strict-browser',
    safeMode: 'governed-production',
    roles: Object.freeze({ generator: 'teaching', evaluator: 'teaching', harness: 'teaching', studio: 'teaching' }),
    rendererIdentity: 'teaching-compile',
    renderAuthorization: 'isolated-playwright',
    teaching: Object.freeze({ targetScope: input.targetScope, doctrineDigest }),
  });
  const compiled = await compiler.compile(syntheticCommand);
  return Object.freeze({ doctrineDigest, receipt: compiled.receipt });
}
export function extractJudgeFeedback(result: LiminalCommandResult): ExtractedJudgeFeedback {
  const evaluation = result.evaluation as (LiminalCommandResult['evaluation'] & { readonly repairAdvice?: unknown; readonly weaknesses?: unknown; readonly renderVerdict?: unknown; }) | undefined;
  const evidence = result.evidence as (LiminalCommandResult['evidence'] & { readonly renderVerdict?: unknown; }) | undefined;
  const receipt = (evaluation?.judgeReceipt && typeof evaluation.judgeReceipt === 'object') ? (evaluation.judgeReceipt as Record<string, unknown>) : undefined;
  const validScore = evaluation !== undefined && evaluation.scoreState !== 'unscored' && evaluation.degraded !== true && evaluation.identityValid !== false
    && typeof evaluation.score === 'number'
    && Number.isFinite(evaluation.score);
  const score = validScore ? evaluation.score : null;
  const admissionEligible = evaluation?.admissionEligible === true;
  const renderStatus = evidence?.status ?? (admissionEligible ? 'rendered' : 'unknown');
  const rawVerdict = [evidence?.renderVerdict, evaluation?.renderVerdict, receipt?.renderVerdict,].find((item): item is string => typeof item === 'string' && item.trim().length > 0);
  const renderVerdict = rawVerdict?.trim();
  const nestedVisualBugs = receipt?.visualBugs && typeof receipt.visualBugs === 'object' ? (receipt.visualBugs as Record<string, unknown>) : undefined;
  const nestedAudit = receipt?.audit && typeof receipt.audit === 'object' ? (receipt.audit as Record<string, unknown>) : undefined;
  const rawRepairAdvice = [evaluation?.repairAdvice, receipt?.repairAdvice, nestedVisualBugs?.repairAdvice, nestedAudit?.repairAdvice,].find((item): item is string => typeof item === 'string' && item.trim().length > 0);
  const repairAdvice = rawRepairAdvice?.trim();
  const rejectionReasons = Array.isArray(evaluation?.rejectionReasons) ? evaluation.rejectionReasons.map(String).map(s => s.trim()).filter(Boolean) : [];
  const runtimeErrors = Array.isArray(evidence?.runtimeErrors) ? evidence.runtimeErrors.map(String).map(s => s.trim()).filter(Boolean) : [];
  const weaknesses = Array.from(new Set([
    ...nonEmptyStrings(evaluation?.weaknesses),
    ...nonEmptyStrings(receipt?.weaknesses),
    ...nonEmptyStrings(nestedVisualBugs?.issues),
    ...nonEmptyStrings(nestedAudit?.issues),
    ...rejectionReasons,
    ...runtimeErrors.map(err => `Runtime error: ${err}`),
  ]));
  return Object.freeze({
    score,
    admissionEligible,
    renderStatus,
    renderVerdict,
    reasoning: typeof evaluation?.reasoning === 'string' ? evaluation.reasoning.trim() : '',
    repairAdvice,
    weaknesses: Object.freeze(weaknesses),
    rejectionReasons: Object.freeze(rejectionReasons),
  });
}
export function evaluateRevisionNeed(
  result: LiminalCommandResult, targetScore: number = DEFAULT_REVISION_TARGET_SCORE,
): { readonly needsRevision: boolean; readonly reasons: readonly string[]; readonly feedback: ExtractedJudgeFeedback } {
  const feedback = extractJudgeFeedback(result);
  const reasons: string[] = [];
  const evidence = result.evidence;
  const evaluation = result.evaluation;
  if (evidence && evidence.status !== 'rendered') {
    reasons.push(`render-status:${evidence.status}`);
  }
  if (evidence && Array.isArray(evidence.runtimeErrors) && evidence.runtimeErrors.length > 0) {
    reasons.push(`runtime-errors:${evidence.runtimeErrors.length}`);
  }
  if (feedback.renderVerdict && feedback.renderVerdict.toLowerCase() !== 'ok') {
    reasons.push(`render-verdict:${feedback.renderVerdict}`);
  }
  if (evaluation) {
    if (evaluation.admissionEligible === false) reasons.push('admission-ineligible');
    if (evaluation.degraded === true) reasons.push('evaluation-degraded');
    if (evaluation.identityValid === false) reasons.push('identity-invalid');
    if (evaluation.scoreState === 'unscored') reasons.push('score-unscored');
  }
  if (feedback.rejectionReasons.length > 0) {
    reasons.push(`rejection-reasons:${feedback.rejectionReasons.length}`);
  }
  if (feedback.score === null) { reasons.push('score-missing'); } else if (feedback.score < targetScore) {
    reasons.push(`score-below-target:${feedback.score.toFixed(2)}<${targetScore.toFixed(2)}`);
  }
  if (feedback.repairAdvice && feedback.repairAdvice.toLowerCase() !== 'none') { reasons.push('repair-advice-present'); }
  return Object.freeze({ needsRevision: reasons.length > 0, reasons: Object.freeze(reasons), feedback, });
}
export interface RevisionCandidateChoice { readonly result: LiminalCommandResult; readonly iteration: number; readonly artifactsPresent: boolean; }
export function selectBetterCandidate<T extends RevisionCandidateChoice>(current: T, challenger: T): T {
  if (challenger.artifactsPresent && !current.artifactsPresent) return challenger;
  if (current.artifactsPresent && !challenger.artifactsPresent) return current;
  const cur = extractJudgeFeedback(current.result);
  const next = extractJudgeFeedback(challenger.result);
  const curValid = cur.admissionEligible && cur.renderStatus === 'rendered' && cur.score !== null;
  const nextValid = next.admissionEligible && next.renderStatus === 'rendered' && next.score !== null;
  if (nextValid && !curValid) return challenger;
  if (curValid && !nextValid) return current;
  if (curValid && nextValid) { return (next.score as number) > (cur.score as number) ? challenger : current; }
  const curRendered = cur.renderStatus === 'rendered';
  const nextRendered = next.renderStatus === 'rendered';
  if (nextRendered && !curRendered) return challenger;
  if (curRendered && !nextRendered) return current;
  if (next.score !== null && cur.score === null) return challenger;
  if (next.score !== null && cur.score !== null && next.score > cur.score) return challenger;
  return current;
}
async function readCandidateSource(
  candidate: { readonly artifactsPresent: boolean; readonly sourcePath: string; readonly result: LiminalCommandResult }, authority?: LiminalCommandService,
): Promise<string> {
  if (candidate.artifactsPresent) {
    try {
      const diskSource = await readFile(candidate.sourcePath, 'utf8');
      if (diskSource.trim()) return diskSource;
    } catch { /* fall through to authority reader */ }
  }
  if (authority?.readVerifiedArtifact) {
    try {
      const verified = await authority.readVerifiedArtifact(candidate.result);
      if (verified.source.trim()) return verified.source;
    } catch { /* no verified source available */ }
  }
  return '';
}
export async function runProductionCliGenerate(input: ProductionCliGenerateInput, runtimeFactory: RuntimeFactory = createProductionLiminalRuntime):
  Promise<ProductionCliGenerateResult> {
  if (!path.isAbsolute(input.outputRoot)) { throw new Error('GOVERNED_GENERATE_OUTPUT_ROOT_NOT_ABSOLUTE'); }
  const maxIterations = input.maxIterations ?? 1;
  if (!Number.isInteger(maxIterations) || maxIterations < 1 || maxIterations > MAX_GOVERNED_ITERATIONS) {
    throw new Error(`GOVERNED_GENERATE_FLAGS_UNSUPPORTED:--max-iterations must be an integer between 1 and ${MAX_GOVERNED_ITERATIONS}`);
  }
  const targetScore = input.targetScore ?? DEFAULT_REVISION_TARGET_SCORE;
  if (input.domain === 'blender') (input.blenderReadiness ?? (() => assertBlenderReady()))();
  if (isNextDomainId(input.domain)) assertNextDomainEnabled(input.domain);
  setSinterMemoryStage('cli:authority-scan');
  await assertProductionEntrypointAuthority();
  setSinterMemoryStage('cli:runtime-bootstrap');
  const envRuntimeRoot = process.env.SINTER_LIMINAL_RUNTIME_ROOT;
  const stateRoot = input.stateRoot ?? (envRuntimeRoot && envRuntimeRoot.length > 0 && path.isAbsolute(envRuntimeRoot) ? envRuntimeRoot : input.outputRoot);
  const envKnowledgeRoot = process.env.SINTER_LIMINAL_KNOWLEDGE_ROOT;
  const knowledgeRoot = (input.teachScope || input.learn === true) && !envKnowledgeRoot
    ? (stateRoot === input.outputRoot ? defaultSharedRuntimeRoot() : stateRoot)
    : undefined;
  const runtime = await runtimeFactory({ root: stateRoot, artifactRoot: input.outputRoot, ...(knowledgeRoot ? { knowledgeRoot } : {}), });
  try {
    setSinterMemoryStage('cli:create-command');
    const teachingScope = input.teachScope ?? (['tone', 'strudel'].includes(input.domain) ? 'motion' : 'visual');
    const snapshot = (input.teachScope || input.learn === true)
      ? runtime.activatedKnowledge?.latestActive(teachingScope)
      : undefined;
    if (input.teachScope) {
      if (!snapshot && process.env.SINTER_TEACH_STRICT === '1') {
        throw new Error(`TEACHING_SNAPSHOT_MISSING:${input.teachScope}`);
      }
      console.log(snapshot
        ? `Teaching: activated knowledge ${snapshot.snapshotDigest.slice(0, 12)} (${input.teachScope})`
        : `UNTAUGHT: no active knowledge for scope "${input.teachScope}" in ${runtime.activatedKnowledge.path ?? 'the knowledge root'}; run \`sinter dream activate\`; generating without it`);
    }
    const compiledDoctrine = await resolveGovernedDomainTeaching({ stateRoot, domain: input.domain, prompt: input.prompt, targetScope: teachingScope, learn: input.learn === true, doctrineStore: runtime.doctrine, });
    if (compiledDoctrine) {
      console.log(`Learning: compiled domain teaching ${compiledDoctrine.doctrineDigest.slice(0, 12)} (${input.domain}/${teachingScope})`);
    }
    const teachingRequest: LiminalCreativeCommand['teaching'] | undefined =
      snapshot || compiledDoctrine
        ? { targetScope: teachingScope, ...(snapshot ? { snapshotDigest: snapshot.snapshotDigest } : {}), ...(compiledDoctrine ? { doctrineDigest: compiledDoctrine.doctrineDigest } : {}), }
        : undefined;
    const minPassAttempts = twoStageJudgeEnabled() ? MIN_STAGED_CREATE_PROVIDER_CALLS : 2;
    const totalRevisionBudget = maxIterations > 1 ? (input.maxTransportAttempts ?? (minPassAttempts * maxIterations)) : input.maxTransportAttempts;
    const initialTransportAttempts = maxIterations > 1 && totalRevisionBudget !== undefined
      ? Math.min(totalRevisionBudget, Math.max(minPassAttempts, Math.floor(totalRevisionBudget / maxIterations)))
      : input.maxTransportAttempts;
    const commandFor = (ownerRetry?: string) => runtime.createCommand({ prompt: input.prompt, domain: input.domain,
      maxTransportAttempts: initialTransportAttempts,
      ...(teachingRequest ? { teaching: teachingRequest } : {}),
      ...(ownerRetry ? { retryUnknownOutcome: ownerRetry } : input.retryUnknownOutcome ? { retryUnknownOutcome: randomUUID() } : {}),
      ...(input.attemptId ? { attemptId: input.attemptId } : {}) });
    const original = commandFor();
    const submit = async (ownerRetry: string | undefined, replayOnly: boolean) => {
      const command = ownerRetry ? commandFor(ownerRetry) : original;
      setSinterMemoryStage('cli:submit-create');
      try {
        const projection = replayOnly ? await runtime.port.replayCreate(command) : await runtime.port.submitCreate('cli', command);
        if (projection.kind !== 'create' || typeof projection.result?.operationId !== 'string' || !projection.result.operationId.trim()) throw new Error('LIMINAL_CREATE_PROJECTION_INVALID');
        return { command, projection };
      } catch (error) {
        const reason = error instanceof Error ? error.message : '';
        if (replayOnly && reason === 'LOOP_REPLAY_PROJECTION_MISSING') throw new LoopOutcomeUnknown(error);
        if (input.adoptReplayedArtifacts && (replayOnly || error instanceof LiminalProductStoreReadError || ['IDEMPOTENCY_KEY_REBOUND', 'LIMINAL_CREATE_PROJECTION_INVALID'].includes(reason))) { throw new LoopReplayIntegrityError(error); }
        throw error;
      }
    };
    const submitted = input.adoptReplayedArtifacts && input.attemptId
      ? await withBoundLoopJournal(input.outputRoot, input.attemptId, original.idempotencyKey, stateRoot, input, submit)
      : await submit(undefined, input.replayOnly === true);
    const resolvePaths = (opId: string) => {
      const opDir = createHash('sha256').update(opId).digest('hex');
      const artDir = path.join(input.outputRoot, 'artifacts', opDir);
      return { operationDirectory: opDir, artifactDirectory: artDir, sourcePath: path.join(artDir, 'source.txt') };
    };
    const initialPaths = resolvePaths(submitted.projection.result.operationId);
    let command = submitted.command;
    let projection = submitted.projection;
    let operationDirectory = initialPaths.operationDirectory;
    let artifactDirectory = initialPaths.artifactDirectory;
    let sourcePath = initialPaths.sourcePath;
    let artifactsPresent = existsSync(sourcePath);
    let revisionSummary: GovernedRevisionSummary | undefined;
    const sharedState = stateRoot !== input.outputRoot;
    if (maxIterations > 1) {
      const initialFeedback = extractJudgeFeedback(projection.result);
      const initialConsumed = typeof projection.result.attempts?.consumed === 'number' ? projection.result.attempts.consumed : minPassAttempts;
      let totalConsumed = initialConsumed;
      let remainingBudget = Math.max(0, (totalRevisionBudget ?? (minPassAttempts * maxIterations)) - initialConsumed);
      const attemptRecords: Array<Omit<GovernedRevisionAttemptRecord, 'selected'>> = [{
        iteration: 1,
        operationId: projection.result.operationId,
        score: initialFeedback.score,
        admissionEligible: initialFeedback.admissionEligible,
        renderStatus: initialFeedback.renderStatus,
        attemptsConsumed: initialConsumed,
      }];
      let best = { iteration: 1, command, projection, result: projection.result, operationDirectory, artifactDirectory, sourcePath, artifactsPresent, };
      let bestFeedback = initialFeedback;
      let lowerAttempt: ProductionLiminalReviseInput['lowerAttempt'] | undefined;
      let stoppedReason: GovernedRevisionSummary['stoppedReason'] = 'max-iterations';
      const initialEvaluation = evaluateRevisionNeed(best.result, targetScore);
      if (!initialEvaluation.needsRevision) { stoppedReason = 'target-met'; } else if (!best.artifactsPresent && sharedState) { stoppedReason = 'replayed'; } else {
        for (let iteration = 2; iteration <= maxIterations; iteration++) {
          if (remainingBudget < minPassAttempts) {
            stoppedReason = 'budget-exhausted';
            break;
          }
          const priorSource = await readCandidateSource(best, runtime.createAuthority);
          if (!priorSource.trim()) {
            stoppedReason = 'missing-source';
            break;
          }
          const remainingPasses = maxIterations - iteration + 1;
          const nextPassCap = Math.min(remainingBudget, Math.max(minPassAttempts, Math.floor(remainingBudget / remainingPasses)),);
          const priorFrames = REVISION_FRAME_NAMES .map(name => path.join(best.artifactDirectory, name)) .filter(framePath => existsSync(framePath));
          const revisionAttemptId = input.attemptId ? `${input.attemptId}:iter-${iteration}` : undefined;
          const reviseInput: ProductionLiminalReviseInput = {
            prompt: input.prompt,
            domain: input.domain,
            priorSource,
            priorScore: bestFeedback.score,
            reasoning: bestFeedback.reasoning || undefined,
            repairAdvice: bestFeedback.repairAdvice,
            weaknesses: bestFeedback.weaknesses,
            rejectionReasons: bestFeedback.rejectionReasons,
            frames: priorFrames,
            iteration,
            maxIterations,
            priorIteration: best.iteration,
            ...(lowerAttempt ? { lowerAttempt } : {}),
            maxTransportAttempts: nextPassCap,
            ...(teachingRequest ? { teaching: teachingRequest } : {}),
            ...(input.retryUnknownOutcome ? { retryUnknownOutcome: randomUUID() } : {}),
            ...(revisionAttemptId ? { attemptId: revisionAttemptId } : {}),
          };
          const revCommand = runtime.reviseCommand
            ? runtime.reviseCommand(reviseInput)
            : runtime.createCommand({
                prompt: buildGovernedRevisionPrompt(reviseInput),
                domain: input.domain,
                maxTransportAttempts: nextPassCap,
                ...(teachingRequest ? { teaching: teachingRequest } : {}),
                ...(input.retryUnknownOutcome ? { retryUnknownOutcome: randomUUID() } : {}),
                ...(revisionAttemptId ? { attemptId: revisionAttemptId } : {}),
              });
          setSinterMemoryStage('cli:submit-revision');
          const revProjection = await runtime.port.submitCreate('cli', revCommand);
          if (revProjection.kind !== 'create' || typeof revProjection.result?.operationId !== 'string' || !revProjection.result.operationId.trim()) { throw new Error('LIMINAL_CREATE_PROJECTION_INVALID'); }
          const revConsumed = typeof revProjection.result.attempts?.consumed === 'number' ? revProjection.result.attempts.consumed : minPassAttempts;
          totalConsumed = totalConsumed + revConsumed;
          remainingBudget = Math.max(0, remainingBudget - revConsumed);
          const revPaths = resolvePaths(revProjection.result.operationId);
          const revArtifactsPresent = existsSync(revPaths.sourcePath);
          const revFeedback = extractJudgeFeedback(revProjection.result);
          attemptRecords.push({
            iteration,
            operationId: revProjection.result.operationId,
            score: revFeedback.score,
            admissionEligible: revFeedback.admissionEligible,
            renderStatus: revFeedback.renderStatus,
            attemptsConsumed: revConsumed,
            revisedFromIteration: best.iteration,
          });
          const challenger = {
            iteration,
            command: revCommand,
            projection: revProjection,
            result: revProjection.result,
            operationDirectory: revPaths.operationDirectory,
            artifactDirectory: revPaths.artifactDirectory,
            sourcePath: revPaths.sourcePath,
            artifactsPresent: revArtifactsPresent,
          };
          const winner = selectBetterCandidate(best, challenger);
          if (winner === challenger) {
            best = challenger;
            bestFeedback = revFeedback;
            lowerAttempt = undefined;
          } else {
            lowerAttempt = {
              iteration,
              score: revFeedback.score,
              critique: revFeedback.reasoning || revFeedback.repairAdvice || revFeedback.rejectionReasons.join('; ') || 'scored lower than prior best candidate',
            };
          }
          const postCheck = evaluateRevisionNeed(best.result, targetScore);
          if (!postCheck.needsRevision) {
            stoppedReason = 'target-met';
            break;
          }
        }
      }
      command = best.command;
      projection = best.projection;
      operationDirectory = best.operationDirectory;
      artifactDirectory = best.artifactDirectory;
      sourcePath = best.sourcePath;
      artifactsPresent = best.artifactsPresent;
      revisionSummary = Object.freeze({
        maxIterations,
        iterationsRun: attemptRecords.length,
        targetScore,
        selectedIteration: best.iteration,
        stoppedReason,
        totalAttemptsConsumed: totalConsumed,
        attempts: Object.freeze(attemptRecords.map(record => Object.freeze({ ...record, selected: record.iteration === best.iteration, }))),
      });
    }
    let originalArtifactDirectory: string | undefined;
    let prior: PriorRun | undefined;
    if (!artifactsPresent && sharedState) {
      try {
        const recorded = (await readFile(locationFile(stateRoot, operationDirectory), 'utf8')).trim();
        if (recorded && existsSync(path.join(recorded, 'source.txt'))) originalArtifactDirectory = recorded;
      } catch { /* no pointer: first run predates it or lives elsewhere */ }
    }
    if (input.adoptReplayedArtifacts) {
      try {
        const sourceDirectory = artifactsPresent ? artifactDirectory : originalArtifactDirectory;
        if (!sourceDirectory) throw new Error('LOOP_REPLAY_NO_ARTIFACT');
        const verified = await runtime.port.readVerifiedCreateResult(command, projection);
        prior = await verifyLoopArtifacts(runtime.createAuthority, verified, sourceDirectory, artifactsPresent ? undefined : artifactDirectory);
        projection = { ...projection, result: verified };
        artifactsPresent = true;
        originalArtifactDirectory = undefined;
      } catch (error) { throw new LoopReplayIntegrityError(error); }
    }
    if (artifactsPresent && sharedState) {
      try {
        await mkdir(path.join(stateRoot, 'artifact-locations'), { recursive: true });
        await writeFileAtomic(locationFile(stateRoot, operationDirectory), artifactDirectory);
      } catch { /* the pointer is a convenience; the artifact itself is already durable */ }
    }
    if (stateRoot !== input.outputRoot) {
      if (artifactsPresent) {
        await new FileLiminalProductCommandStore(path.join(input.outputRoot, 'product-projections.json')) .write(command.idempotencyKey, projection);
      } else {
        console.warn(`REPLAYED Create ${command.idempotencyKey}: artifacts are not in ${input.outputRoot}; `
          + 'the shared runtime root already holds this key (same prompt and source head)');
      }
    }
    let fragmentPath: string | undefined;
    let hostProofPath: string | undefined;
    if (input.fragmentSpec && artifactsPresent) {
      const accepted = await readFile(sourcePath, 'utf8');
      const check = validateSVGFragment(accepted, input.fragmentSpec);
      if (!check.valid) throw new Error(`SVG_FRAGMENT_INVALID:${check.error}`);
      fragmentPath = path.join(artifactDirectory, 'fragment.svg');
      await writeFileAtomic(fragmentPath, accepted);
      hostProofPath = path.join(artifactDirectory, 'fragment.host.html');
      await writeFileAtomic(hostProofPath, buildHostProofPage(accepted, input.fragmentSpec));
    }
    let previewPath: string | undefined;
    if (input.domain === 'blender' && artifactsPresent) { previewPath = await writeBlenderPreview(artifactDirectory, sourcePath); }
    if (input.domain === 'datamosh' && artifactsPresent && projection.result.evidence.status === 'rendered') {
      const outputDir = await mkdtemp(path.join(path.dirname(artifactDirectory), '.datamosh-card-'));
      try {
        const rendered = await renderDatamosh(await readFile(sourcePath, 'utf8'), { outputDir, isolated: true });
        if (!rendered.success || !rendered.evidence) {
          throw new Error(`DATAMOSH_CARD_RENDER_FAILED:${rendered.failureKind}:${rendered.error}`);
        }
        const judgedDigests = projection.result.evidence.containment?.assetDigests;
        if (!judgedDigests?.includes(rendered.evidence.videoSha256)) { throw new Error('DATAMOSH_CARD_JUDGED_VIDEO_MISMATCH'); }
        for (const file of ['mosh.mp4', 'contact.png', 'card.json', 'preview.html']) { await writeFileAtomic(path.join(artifactDirectory, file), await readFile(path.join(outputDir, file))); }
        previewPath = path.join(artifactDirectory, 'preview.html');
      } finally {
        await rm(outputDir, { recursive: true, force: true });
      }
    }
    if (artifactsPresent) {
      try {
        const result = await runtime.port.readVerifiedCreateResult(command, projection);
        const artifact = await runtime.createAuthority.readVerifiedArtifact(result);
        const { isGovernedAccepted, recordGovernedOutcome } = await import('./GovernedProjectRecord.js');
        const tasteAdmission = isGovernedAccepted(result.evaluation) && classifyJudgeScore(result.evaluation.score) === 'accepted'
          ? await runtime.port.readBoundTasteAdmission(command.idempotencyKey).catch(error => {
            console.warn(`Taste admission unavailable: ${error instanceof Error ? error.message : String(error)}`);
            return undefined;
          }) : undefined;
        const recorded = await recordGovernedOutcome({ projectRoot: resolveSinterProjectRoot(), prompt: input.prompt,
          promptId: process.env.SINTER_PROMPT_ID, domain: input.domain, artifactDirectory, result,
          verifiedSource: artifact.source, tasteAdmission });
        for (const failure of recorded.failed) console.warn(`Project record skipped: ${failure}`);
      } catch (error) {
        console.warn(`Project record skipped: ${error instanceof Error ? error.message : String(error)}`);
      }
    }
    let mediumLine: string | undefined;
    let mediumPath: string | undefined;
    try {
      const record = describeMedium({
        domain: input.domain,
        source: await readFile(sourcePath, 'utf8'),
        decision: input.mediumDecision ?? { source: 'forced',
          reason: `the caller requested ${input.domain}` },
      });
      mediumPath = path.join(artifactDirectory, MEDIUM_FILENAME);
      await writeFileAtomic(mediumPath, `${JSON.stringify(record, null, 2)}\n`);
      mediumLine = record.made_with ?? record.medium_line;
    } catch (error) {
      console.warn(`MEDIUM_LINE_UNAVAILABLE: ${error instanceof Error ? error.message : String(error)}`);
    }
    const teachingReceipt = projection.teachingReceipt ?? compiledDoctrine?.receipt;
    return Object.freeze({ result: projection.result, sourcePath,
      playablePath: path.join(artifactDirectory, 'playable.html'),
      ...(mediumLine ? { mediumLine, mediumPath } : {}),
      artifactsPresent,
      ...(prior ? { prior } : {}),
      ...(originalArtifactDirectory ? { originalArtifactDirectory } : {}),
      ...(fragmentPath ? { fragmentPath } : {}),
      ...(hostProofPath ? { hostProofPath } : {}),
      ...(previewPath ? { previewPath } : {}),
      ...(teachingReceipt ? { teachingReceipt } : {}),
      ...(revisionSummary ? { revisionSummary } : {}) });
  } finally {
    setSinterMemoryStage('cli:close');
    await runtime.close();
  }
}
async function readLoopFile(directory: string, name: string): Promise<Buffer> {
  const file = await open(path.join(directory, name), constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
  try {
    if (!(await file.stat()).isFile()) throw new Error(`LOOP_RECOVERY_NOT_A_FILE:${name}`);
    return await file.readFile();
  } finally {
    await file.close();
  }
}
async function verifyLoopArtifacts(authority: LiminalCommandService, result: LiminalCommandResult, directory: string, destination?: string): Promise<PriorRun> {
  const artifact = await authority.readVerifiedArtifact(result, { read: async () => ({
    source: (await readLoopFile(directory, 'source.txt')).toString('utf8'),
    playable: (await readLoopFile(directory, 'playable.html')).toString('utf8'),
    provenance: (await readLoopFile(directory, 'provenance.txt')).toString('utf8'),
  }) });
  const { earlyFrameDigest, lateFrameDigest } = result.evidence;
  const frameDigests = { 'early-frame.png': earlyFrameDigest, 'late-frame.png': lateFrameDigest };
  const frames = await Promise.all(Object.entries(frameDigests).flatMap(([file, digest]) =>
    digest ? [(async () => {
      const bytes = await readLoopFile(directory, file);
      if (createHash('sha256').update(bytes).digest('hex') !== digest) {
        throw new Error(`LOOP_RECOVERY_FRAME_DIGEST_MISMATCH:${file}`);
      }
      return { file, bytes };
    })()] : []));
  if (destination) {
    const parent = path.dirname(destination);
    await mkdir(parent, { recursive: true });
    const staged = await mkdtemp(path.join(parent, '.loop-recovery-'));
    try {
      await writeFileAtomic(path.join(staged, 'source.txt'), artifact.source);
      await writeFileAtomic(path.join(staged, 'playable.html'), artifact.playable);
      await writeFileAtomic(path.join(staged, 'provenance.txt'), artifact.provenance);
      await writeFileAtomic(path.join(staged, 'artifact-manifest.json'), JSON.stringify(result.artifacts) + '\n');
      for (const frame of frames) await writeFileAtomic(path.join(staged, frame.file), frame.bytes);
      await writeFileAtomic(path.join(staged, 'rendered-evidence-manifest.json'), JSON.stringify({ earlyFrameDigest, lateFrameDigest }) + '\n');
      await rename(staged, destination);
    } finally {
      await rm(staged, { recursive: true, force: true });
    }
  }
  const evaluation = result.evaluation;
  return { source: artifact.source, score: evaluation.admissionEligible ? evaluation.score : null,
    critique: evaluation.reasoning ?? '', rejectionReasons: [...evaluation.rejectionReasons],
    frames: frames.map(frame => path.join(destination ?? directory, frame.file)),
    artifactDirectory: destination ?? directory, artifactDigest: result.receipt.artifactDigest };
}
function escapeHtml(value: string): string { return value.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;'); }
export function buildBlenderPreviewHtml(frame: Buffer, script: string): string {
  const active = resolveActiveHauteAtelierTheme();
  return `<!doctype html><html lang="en" data-sinter-theme="${active.system}" data-sinter-mode="${active.polarity}"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>S1NTR</title>
${buildHauteAtelierWrapperStyleBlock(active.system, active.polarity)}
<style>*{box-sizing:border-box}html,body{margin:0;min-height:100vh;background:var(--ha-bg);color:var(--ha-text);font:13px/1.5 var(--ha-font-mono)}main{max-width:1120px;margin:0 auto;padding:20px;display:grid;gap:16px}img{display:block;max-width:100%;max-height:85vh;margin:0 auto;border-radius:var(--ha-radius);border:1px solid var(--ha-line-strong);box-shadow:var(--ha-rabbet);background:var(--ha-deep)}details{padding:12px 16px}summary{cursor:pointer;font-weight:600;color:var(--ha-accent)}pre{white-space:pre-wrap;overflow-wrap:anywhere;margin:10px 0 0;padding:12px;border-radius:var(--ha-radius-sm);background:var(--ha-slab-2);border:1px solid var(--ha-line);color:var(--ha-text)}</style></head>
<body><main><img alt="Blender render" src="data:image/png;base64,${frame.toString('base64')}">
<details class="ha-collar"><summary>bpy script</summary><pre>${escapeHtml(script)}</pre></details></main></body></html>`;
}
async function writeBlenderPreview(artifactDirectory: string, sourcePath: string): Promise<string | undefined> {
  let frame: Buffer;
  try {
    frame = await readFile(path.join(artifactDirectory, 'early-frame.png'));
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return undefined;
    throw error;
  }
  const previewPath = path.join(artifactDirectory, 'preview.html');
  await writeFileAtomic(previewPath, buildBlenderPreviewHtml(frame, await readFile(sourcePath, 'utf8')));
  return previewPath;
}
