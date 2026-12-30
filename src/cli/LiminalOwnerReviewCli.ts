import { createHash } from 'node:crypto';
import { mkdir, readdir, readFile } from 'node:fs/promises';
import path from 'node:path';
import { writeFileAtomic } from '../utils/atomicWrite.js';
import { sha256Stable } from '../utils/canonicalJson.js';
import {
  createProductionLiminalRuntime,
  type ProductionLiminalRuntime,
} from '../runtime-core/ProductionLiminalRuntime.js';
import {
  FileLiminalProductCommandStore,
  type LiminalOwnerReviewCommand,
  type LiminalOwnerReviewReceipt,
  type LiminalProductProjection,
  type VerifiedLiminalOwnerEvidence,
} from '../runtime-core/LiminalProductCommandPort.js';

export type OwnerReviewDecision = 'accepted' | 'rejected';

export interface ParsedOwnerReviewCliArgs {
  readonly runDir?: string;
  readonly stateRoot: string;
  readonly artifactRoot: string;
  readonly createKey?: string;
  readonly decision: OwnerReviewDecision;
  readonly feedback: string;
  readonly criterionDigest?: string;
  readonly idempotencyKey?: string;
  readonly json: boolean;
}

export interface RunGovernedOwnerReviewCliOptions {
  readonly runDir?: string;
  readonly stateRoot?: string;
  readonly artifactRoot?: string;
  readonly createKey?: string;
  readonly decision: OwnerReviewDecision;
  readonly feedback: string;
  readonly criterionDigest?: string;
  readonly idempotencyKey?: string;
  readonly json?: boolean;
}

export interface GovernedOwnerReviewCliResult {
  readonly schema: 'sinter.owner-review-cli-result';
  readonly schemaVersion: 1;
  readonly stateRoot: string;
  readonly artifactRoot: string;
  readonly createIdempotencyKey: string;
  readonly ownerReviewIdempotencyKey: string;
  readonly operationId: string;
  readonly domain: string;
  readonly decision: OwnerReviewDecision;
  readonly feedback: string;
  readonly criterionDigest: string;
  readonly artifactRootDigest: string;
  readonly evidenceRootDigest: string;
  readonly commandDigest: string;
  readonly receipt: LiminalOwnerReviewReceipt;
  readonly verifiedOwnerEvidence?: VerifiedLiminalOwnerEvidence;
  readonly dreamReady: boolean;
}

export type OwnerReviewRuntimeFactory = (options: {
  readonly root: string;
  readonly artifactRoot: string;
}) => Promise<Pick<ProductionLiminalRuntime, 'port' | 'close'>>;

export interface OwnerReviewCliIO {
  readonly stdout?: (text: string) => void;
  readonly stderr?: (text: string) => void;
}

const SHA256_HEX = /^[a-f0-9]{64}$/;
const VALUE_FLAGS = new Set([
  '--run',
  '--state-root',
  '--create-key',
  '--decision',
  '--feedback',
  '--criterion-digest',
  '--idempotency-key',
]);

function isPlainRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function nonEmptyString(value: unknown): string | undefined {
  if (typeof value !== 'string') return undefined;
  const trimmed = value.trim();
  return trimmed.length > 0 ? trimmed : undefined;
}

function resolveEnvRuntimeRoot(env: NodeJS.ProcessEnv = process.env): string | undefined {
  const raw = nonEmptyString(env.SINTER_LIMINAL_RUNTIME_ROOT);
  return raw && path.isAbsolute(raw) ? path.resolve(raw) : undefined;
}

export function defaultOwnerReviewCriterionDigest(domain: string): string {
  const normalized = nonEmptyString(domain);
  if (!normalized) {
    throw new Error('OWNER_REVIEW_CREATE_DOMAIN_MISSING: target create projection is missing a valid domain');
  }
  return sha256Stable({
    domain: normalized,
    rule: 'governed-cli-owner-review',
    schema: 'sinter.owner-review-criterion',
    schemaVersion: 1,
  });
}

export function defaultOwnerReviewIdempotencyKey(
  createKey: string,
  decision: OwnerReviewDecision,
  feedback: string,
): string {
  const normalizedCreateKey = nonEmptyString(createKey);
  if (!normalizedCreateKey) {
    throw new Error('OWNER_REVIEW_CREATE_KEY_INVALID: create key must be non-empty');
  }
  if (decision !== 'accepted' && decision !== 'rejected') {
    throw new Error('OWNER_REVIEW_DECISION_INVALID: --decision must be "accepted" or "rejected"');
  }
  const normalizedFeedback = nonEmptyString(feedback);
  if (!normalizedFeedback) {
    throw new Error('OWNER_REVIEW_FEEDBACK_REQUIRED: --feedback requires non-empty text');
  }
  const feedbackHash = createHash('sha256').update(normalizedFeedback).digest('hex').slice(0, 16);
  return `owner-review:${normalizedCreateKey}:${decision}:${feedbackHash}`;
}

export function parseOwnerReviewCliArgs(
  argv: readonly string[],
  env: NodeJS.ProcessEnv = process.env,
): ParsedOwnerReviewCliArgs {
  let rawRun: string | undefined;
  let rawStateRoot: string | undefined;
  let rawCreateKey: string | undefined;
  let rawDecision: string | undefined;
  let rawFeedback: string | undefined;
  let rawCriterionDigest: string | undefined;
  let rawIdempotencyKey: string | undefined;
  let json = false;

  for (let i = 0; i < argv.length; i += 1) {
    const token = argv[i]!;
    if (token === '--json') {
      json = true;
      continue;
    }

    const eqIndex = token.indexOf('=');
    const flag = eqIndex >= 0 ? token.slice(0, eqIndex) : token;
    if (VALUE_FLAGS.has(flag)) {
      let value: string | undefined;
      if (eqIndex >= 0) {
        value = token.slice(eqIndex + 1);
      } else {
        const next = argv[i + 1];
        if (next === undefined || (flag !== '--feedback' && next.startsWith('--'))) {
          throw new Error(`OWNER_REVIEW_FLAG_VALUE_MISSING: ${flag} requires a value`);
        }
        value = next;
        i += 1;
      }

      if (flag === '--run') rawRun = value;
      else if (flag === '--state-root') rawStateRoot = value;
      else if (flag === '--create-key') rawCreateKey = value;
      else if (flag === '--decision') rawDecision = value;
      else if (flag === '--feedback') rawFeedback = value;
      else if (flag === '--criterion-digest') rawCriterionDigest = value;
      else if (flag === '--idempotency-key') rawIdempotencyKey = value;
      continue;
    }

    if (token.startsWith('-')) {
      throw new Error(`OWNER_REVIEW_UNKNOWN_FLAG: unknown option "${token}"`);
    }
    throw new Error(`OWNER_REVIEW_UNEXPECTED_ARG: unexpected positional argument "${token}"`);
  }

  const runTrimmed = rawRun !== undefined ? nonEmptyString(rawRun) : undefined;
  if (rawRun !== undefined && !runTrimmed) {
    throw new Error('OWNER_REVIEW_FLAG_VALUE_MISSING: --run requires a non-empty directory path');
  }
  const stateRootTrimmed = rawStateRoot !== undefined ? nonEmptyString(rawStateRoot) : undefined;
  if (rawStateRoot !== undefined && !stateRootTrimmed) {
    throw new Error('OWNER_REVIEW_FLAG_VALUE_MISSING: --state-root requires a non-empty directory path');
  }

  const runDir = runTrimmed ? path.resolve(runTrimmed) : undefined;
  if (!runDir && !stateRootTrimmed) {
    throw new Error('OWNER_REVIEW_RUN_OR_STATE_ROOT_REQUIRED: pass --run <run-dir> or --state-root <dir>');
  }
  const stateRoot = stateRootTrimmed
    ? path.resolve(stateRootTrimmed)
    : (resolveEnvRuntimeRoot(env) ?? runDir)!;
  const artifactRoot = runDir ?? stateRoot;

  if (rawDecision !== 'accepted' && rawDecision !== 'rejected') {
    throw new Error(
      `OWNER_REVIEW_DECISION_INVALID: --decision must be "accepted" or "rejected" (got ${rawDecision ? `"${rawDecision}"` : 'missing'})`,
    );
  }

  const feedback = nonEmptyString(rawFeedback);
  if (!feedback) {
    throw new Error('OWNER_REVIEW_FEEDBACK_REQUIRED: --feedback requires non-empty text');
  }

  let createKey: string | undefined;
  if (rawCreateKey !== undefined) {
    createKey = nonEmptyString(rawCreateKey);
    if (!createKey) {
      throw new Error('OWNER_REVIEW_CREATE_KEY_INVALID: --create-key must be non-empty');
    }
  }

  let criterionDigest: string | undefined;
  if (rawCriterionDigest !== undefined) {
    const trimmedDigest = rawCriterionDigest.trim();
    if (!SHA256_HEX.test(trimmedDigest)) {
      throw new Error(
        'OWNER_REVIEW_CRITERION_DIGEST_INVALID: --criterion-digest must be a 64-character lowercase hex SHA-256 digest',
      );
    }
    criterionDigest = trimmedDigest;
  }

  let idempotencyKey: string | undefined;
  if (rawIdempotencyKey !== undefined) {
    idempotencyKey = nonEmptyString(rawIdempotencyKey);
    if (!idempotencyKey) {
      throw new Error('OWNER_REVIEW_IDEMPOTENCY_KEY_INVALID: --idempotency-key must be non-empty');
    }
  }

  return Object.freeze({
    ...(runDir ? { runDir } : {}),
    stateRoot,
    artifactRoot,
    ...(createKey ? { createKey } : {}),
    decision: rawDecision,
    feedback,
    ...(criterionDigest ? { criterionDigest } : {}),
    ...(idempotencyKey ? { idempotencyKey } : {}),
    json,
  });
}

async function readOptionalJsonRecord(filePath: string): Promise<Record<string, unknown> | null> {
  try {
    const parsed: unknown = JSON.parse(await readFile(filePath, 'utf8'));
    return isPlainRecord(parsed) ? parsed : null;
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return null;
    if (error instanceof SyntaxError) return null;
    throw error;
  }
}

interface RunMetadataHint {
  readonly operationId?: string;
  readonly createKey?: string;
  readonly operationDirHash?: string;
}

function extractOperationIdFromRevisionSummary(summary: Record<string, unknown>): string | undefined {
  const direct = nonEmptyString(summary.selectedOperationId) ?? nonEmptyString(summary.operationId);
  if (direct) return direct;
  if (!Array.isArray(summary.attempts)) return undefined;
  const attempts = summary.attempts.filter(isPlainRecord);
  const selected = attempts.filter(entry => entry.selected === true);
  if (selected.length === 1) {
    const id = nonEmptyString(selected[0]!.operationId);
    if (id) return id;
  }
  if (typeof summary.selectedIteration === 'number' && Number.isInteger(summary.selectedIteration)) {
    const byIteration = attempts.filter(entry => entry.iteration === summary.selectedIteration);
    if (byIteration.length === 1) {
      const id = nonEmptyString(byIteration[0]!.operationId);
      if (id) return id;
    }
  }
  return undefined;
}

function extractHintFromManifest(manifest: Record<string, unknown>): RunMetadataHint {
  const resultRecord = isPlainRecord(manifest.result) ? manifest.result : undefined;
  const selectedRecord = isPlainRecord(manifest.selected) ? manifest.selected : undefined;
  const operationId =
    nonEmptyString(manifest.selectedOperationId)
    ?? nonEmptyString(manifest.selected_operation_id)
    ?? nonEmptyString(manifest.operationId)
    ?? nonEmptyString(manifest.operation_id)
    ?? nonEmptyString(resultRecord?.operationId)
    ?? nonEmptyString(selectedRecord?.operationId);
  const createKey =
    nonEmptyString(manifest.createIdempotencyKey)
    ?? nonEmptyString(manifest.createKey)
    ?? nonEmptyString(manifest.create_key);
  return {
    ...(operationId ? { operationId } : {}),
    ...(createKey ? { createKey } : {}),
  };
}

async function readRunMetadataHint(runDir: string, stateRoot?: string): Promise<RunMetadataHint> {
  const revisionSummary = await readOptionalJsonRecord(path.join(runDir, 'revision-summary.json'));
  if (revisionSummary) {
    const operationId = extractOperationIdFromRevisionSummary(revisionSummary);
    if (operationId) return { operationId };
  }
  const manifest = await readOptionalJsonRecord(path.join(runDir, 'manifest.json'));
  if (manifest) {
    const manifestHint = extractHintFromManifest(manifest);
    if (manifestHint.operationId || manifestHint.createKey) {
      return manifestHint;
    }
  }
  if (stateRoot && path.resolve(runDir) !== path.resolve(stateRoot)) {
    const runProjections = await readOptionalJsonRecord(path.join(runDir, 'product-projections.json'));
    if (runProjections) {
      const runCreates = Object.entries(runProjections).filter(
        (entry): entry is [string, Record<string, unknown>] => isPlainRecord(entry[1]) && entry[1].kind === 'create',
      );
      if (runCreates.length === 1) {
        const [createKey, projection] = runCreates[0]!;
        const result = isPlainRecord(projection.result) ? projection.result : undefined;
        const operationId = nonEmptyString(result?.operationId);
        return { createKey, ...(operationId ? { operationId } : {}) };
      }
    }
  }
  try {
    const entries = await readdir(path.join(runDir, 'artifacts'), { withFileTypes: true });
    const dirs = entries.filter(entry => entry.isDirectory() && SHA256_HEX.test(entry.name));
    if (dirs.length === 1) {
      return { operationDirHash: dirs[0]!.name };
    }
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error;
  }
  return {};
}

async function syncCreateProjectionsFromRunDir(runDir: string, stateRoot: string): Promise<void> {
  const runProjections = await readOptionalJsonRecord(path.join(runDir, 'product-projections.json'));
  if (!runProjections) return;
  const runCreates = Object.entries(runProjections).filter(
    (entry): entry is [string, Record<string, unknown>] => isPlainRecord(entry[1]) && entry[1].kind === 'create',
  );
  if (runCreates.length === 0) return;
  const sharedStore = new FileLiminalProductCommandStore(path.join(stateRoot, 'product-projections.json'));
  for (const [key, value] of runCreates) {
    if (!(await sharedStore.read(key))) {
      await sharedStore.write(key, value as unknown as LiminalProductProjection);
    }
    const result = isPlainRecord(value.result) ? value.result : undefined;
    const operationId = nonEmptyString(result?.operationId);
    if (!operationId) continue;
    const opHash = createHash('sha256').update(operationId).digest('hex');
    const artifactDir = path.join(runDir, 'artifacts', opHash);
    try {
      const entries = await readdir(artifactDir);
      if (entries.length > 0) {
        const locationDir = path.join(stateRoot, 'artifact-locations');
        await mkdir(locationDir, { recursive: true });
        await writeFileAtomic(path.join(locationDir, opHash), artifactDir);
      }
    } catch {
      /* best-effort artifact location pointer */
    }
  }
}

interface ScannedCreateEntry {
  readonly key: string;
  readonly operationId?: string;
}

async function readCreateProjectionEntries(stateRoot: string): Promise<readonly ScannedCreateEntry[]> {
  const projectionsPath = path.join(stateRoot, 'product-projections.json');
  let rawText: string;
  try {
    rawText = await readFile(projectionsPath, 'utf8');
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') {
      throw new Error(`OWNER_REVIEW_PROJECTIONS_MISSING: ${projectionsPath} does not exist`);
    }
    throw new Error(
      `OWNER_REVIEW_PROJECTIONS_UNREADABLE: failed to read ${projectionsPath}: ${error instanceof Error ? error.message : String(error)}`,
    );
  }

  let parsed: unknown;
  try {
    parsed = JSON.parse(rawText);
  } catch (error) {
    throw new Error(
      `OWNER_REVIEW_PROJECTIONS_INVALID: ${projectionsPath} is not valid JSON: ${error instanceof Error ? error.message : String(error)}`,
    );
  }
  if (!isPlainRecord(parsed)) {
    throw new Error(`OWNER_REVIEW_PROJECTIONS_INVALID: ${projectionsPath} must be a JSON object`);
  }

  const entries: ScannedCreateEntry[] = [];
  for (const [key, value] of Object.entries(parsed)) {
    if (!isPlainRecord(value) || value.kind !== 'create') continue;
    const result = isPlainRecord(value.result) ? value.result : undefined;
    const operationId = nonEmptyString(result?.operationId);
    entries.push({ key, ...(operationId ? { operationId } : {}) });
  }
  return entries;
}

async function resolveCreateKey(stateRoot: string, metadataDir: string | undefined): Promise<string> {
  const projectionsPath = path.join(stateRoot, 'product-projections.json');
  const creates = await readCreateProjectionEntries(stateRoot);
  if (creates.length === 0) {
    throw new Error(`OWNER_REVIEW_CREATE_PROJECTION_MISSING: no "create" projections found in ${projectionsPath}`);
  }
  if (creates.length === 1) {
    return creates[0]!.key;
  }

  if (metadataDir) {
    const hint = await readRunMetadataHint(metadataDir, stateRoot);
    if (hint.operationId) {
      const matched = creates.filter(entry => entry.operationId === hint.operationId);
      if (matched.length === 1) return matched[0]!.key;
      if (matched.length === 0) {
        throw new Error(
          `OWNER_REVIEW_CREATE_PROJECTION_MISSING: selected operationId "${hint.operationId}" was not found among create projections in ${projectionsPath}`,
        );
      }
      throw new Error(
        `OWNER_REVIEW_CREATE_PROJECTION_AMBIGUOUS: ${matched.length} create projections match operationId "${hint.operationId}" in ${projectionsPath}; pass --create-key <idempotencyKey>`,
      );
    }
    if (hint.createKey) {
      const matched = creates.filter(entry => entry.key === hint.createKey);
      if (matched.length === 1) return matched[0]!.key;
      throw new Error(
        `OWNER_REVIEW_CREATE_PROJECTION_MISSING: selected create key "${hint.createKey}" was not found in ${projectionsPath}`,
      );
    }
    if (hint.operationDirHash) {
      const matched = creates.filter(
        entry => entry.operationId !== undefined
          && createHash('sha256').update(entry.operationId).digest('hex') === hint.operationDirHash,
      );
      if (matched.length === 1) return matched[0]!.key;
      if (matched.length === 0) {
        throw new Error(
          `OWNER_REVIEW_CREATE_PROJECTION_MISSING: artifact directory "${hint.operationDirHash}" was not found among create projections in ${projectionsPath}`,
        );
      }
      throw new Error(
        `OWNER_REVIEW_CREATE_PROJECTION_AMBIGUOUS: ${matched.length} create projections match artifact directory "${hint.operationDirHash}" in ${projectionsPath}; pass --create-key <idempotencyKey>`,
      );
    }
  }

  throw new Error(
    `OWNER_REVIEW_CREATE_PROJECTION_AMBIGUOUS: found ${creates.length} "create" projections in ${projectionsPath}; pass --create-key <idempotencyKey>`,
  );
}

function assertValidCreateProjection(
  createKey: string,
  projection: LiminalProductProjection | null,
): Extract<LiminalProductProjection, { kind: 'create' }> {
  if (!projection) {
    throw new Error(`OWNER_REVIEW_CREATE_PROJECTION_MISSING: no projection found for create key "${createKey}"`);
  }
  if (projection.kind !== 'create') {
    throw new Error(
      `OWNER_REVIEW_CREATE_PROJECTION_WRONG_KIND: projection "${createKey}" has kind "${projection.kind}", expected "create"`,
    );
  }
  if (!nonEmptyString(projection.result?.operationId)) {
    throw new Error(`OWNER_REVIEW_CREATE_OPERATION_MISSING: create projection "${createKey}" is missing result.operationId`);
  }
  if (!nonEmptyString(projection.result?.domain)) {
    throw new Error(`OWNER_REVIEW_CREATE_DOMAIN_MISSING: create projection "${createKey}" is missing result.domain`);
  }
  const artifactDigest = projection.result?.receipt?.artifactDigest;
  if (typeof artifactDigest !== 'string' || !SHA256_HEX.test(artifactDigest)) {
    throw new Error(
      `OWNER_REVIEW_CREATE_ARTIFACT_DIGEST_MISSING: create projection "${createKey}" is missing a valid receipt.artifactDigest`,
    );
  }
  const evidenceDigest = projection.result?.evidence?.evidenceDigest;
  if (typeof evidenceDigest !== 'string' || !SHA256_HEX.test(evidenceDigest)) {
    throw new Error(
      `OWNER_REVIEW_CREATE_EVIDENCE_DIGEST_MISSING: create projection "${createKey}" is missing a valid evidence.evidenceDigest`,
    );
  }
  return projection;
}

export async function runGovernedOwnerReviewCli(
  options: RunGovernedOwnerReviewCliOptions,
  runtimeFactory: OwnerReviewRuntimeFactory = createProductionLiminalRuntime,
  env: NodeJS.ProcessEnv = process.env,
): Promise<GovernedOwnerReviewCliResult> {
  const runDir = options.runDir ? path.resolve(options.runDir) : undefined;
  if (!runDir && !options.stateRoot) {
    throw new Error('OWNER_REVIEW_RUN_OR_STATE_ROOT_REQUIRED: pass --run <run-dir> or --state-root <dir>');
  }
  const stateRoot = options.stateRoot
    ? path.resolve(options.stateRoot)
    : (resolveEnvRuntimeRoot(env) ?? runDir)!;
  const artifactRoot = options.artifactRoot ? path.resolve(options.artifactRoot) : (runDir ?? stateRoot);

  if (options.decision !== 'accepted' && options.decision !== 'rejected') {
    throw new Error('OWNER_REVIEW_DECISION_INVALID: --decision must be "accepted" or "rejected"');
  }
  const feedback = nonEmptyString(options.feedback);
  if (!feedback) {
    throw new Error('OWNER_REVIEW_FEEDBACK_REQUIRED: --feedback requires non-empty text');
  }
  let explicitCriterionDigest: string | undefined;
  if (options.criterionDigest !== undefined) {
    const trimmed = options.criterionDigest.trim();
    if (!SHA256_HEX.test(trimmed)) {
      throw new Error(
        'OWNER_REVIEW_CRITERION_DIGEST_INVALID: --criterion-digest must be a 64-character lowercase hex SHA-256 digest',
      );
    }
    explicitCriterionDigest = trimmed;
  }
  let explicitCreateKey: string | undefined;
  if (options.createKey !== undefined) {
    explicitCreateKey = nonEmptyString(options.createKey);
    if (!explicitCreateKey) {
      throw new Error('OWNER_REVIEW_CREATE_KEY_INVALID: --create-key must be non-empty');
    }
  }
  let explicitIdempotencyKey: string | undefined;
  if (options.idempotencyKey !== undefined) {
    explicitIdempotencyKey = nonEmptyString(options.idempotencyKey);
    if (!explicitIdempotencyKey) {
      throw new Error('OWNER_REVIEW_IDEMPOTENCY_KEY_INVALID: --idempotency-key must be non-empty');
    }
  }

  if (runDir && path.resolve(runDir) !== path.resolve(stateRoot)) {
    await syncCreateProjectionsFromRunDir(runDir, stateRoot);
  }
  const createKey = explicitCreateKey ?? await resolveCreateKey(stateRoot, runDir ?? artifactRoot);
  const runtime = await runtimeFactory({ root: stateRoot, artifactRoot });
  try {
    const createProjection = assertValidCreateProjection(createKey, await runtime.port.projection(createKey));
    const operationId = createProjection.result.operationId;
    const domain = createProjection.result.domain;
    const artifactRootDigest = createProjection.result.receipt.artifactDigest;
    const evidenceRootDigest = createProjection.result.evidence.evidenceDigest!;
    const criterionDigest = explicitCriterionDigest ?? defaultOwnerReviewCriterionDigest(domain);
    const idempotencyKey = explicitIdempotencyKey
      ?? defaultOwnerReviewIdempotencyKey(createKey, options.decision, feedback);
    if (idempotencyKey === createKey) {
      throw new Error('OWNER_REVIEW_IDEMPOTENCY_KEY_COLLISION: --idempotency-key must differ from --create-key');
    }

    const command: LiminalOwnerReviewCommand = Object.freeze({
      schema: 'sinter.liminal-owner-review-command',
      schemaVersion: 1,
      idempotencyKey,
      createIdempotencyKey: createKey,
      operationId,
      artifactRootDigest,
      evidenceRootDigest,
      decision: options.decision,
      feedback,
      criterionDigest,
    });

    const submitted = await runtime.port.submitOwnerReview('cli', command);
    if (submitted.kind !== 'owner-review') {
      throw new Error('OWNER_REVIEW_SUBMISSION_PROJECTION_INVALID: expected owner-review projection');
    }

    if (runDir && path.resolve(runDir) !== path.resolve(stateRoot)) {
      const runProjectionsPath = path.join(runDir, 'product-projections.json');
      if (await readOptionalJsonRecord(runProjectionsPath) !== null) {
        await new FileLiminalProductCommandStore(runProjectionsPath).write(command.idempotencyKey, submitted);
      }
    }

    const verifiedOwnerEvidence = options.decision === 'accepted'
      ? await runtime.port.verifiedOwnerEvidence(createKey, command.idempotencyKey)
      : undefined;

    return Object.freeze({
      schema: 'sinter.owner-review-cli-result',
      schemaVersion: 1,
      stateRoot,
      artifactRoot,
      createIdempotencyKey: createKey,
      ownerReviewIdempotencyKey: command.idempotencyKey,
      operationId,
      domain,
      decision: options.decision,
      feedback,
      criterionDigest,
      artifactRootDigest,
      evidenceRootDigest,
      commandDigest: submitted.commandDigest,
      receipt: submitted.receipt,
      ...(verifiedOwnerEvidence ? { verifiedOwnerEvidence } : {}),
      dreamReady: Boolean(verifiedOwnerEvidence),
    });
  } finally {
    await runtime.close();
  }
}

export function formatOwnerReviewCliResult(result: GovernedOwnerReviewCliResult, asJson: boolean): string {
  if (asJson) {
    return `${JSON.stringify(result, null, 2)}\n`;
  }
  return [
    `Owner review recorded (${result.decision})`,
    `  Create key:  ${result.createIdempotencyKey}`,
    `  Review key:  ${result.ownerReviewIdempotencyKey}`,
    `  Operation:   ${result.operationId}`,
    `  Domain:      ${result.domain}`,
    `  Dream ready: ${result.dreamReady ? 'yes' : 'no'}`,
    `  Signature:   ${result.receipt.signature}`,
    '',
  ].join('\n');
}

export async function runOwnerReviewCliCommand(
  argv: readonly string[],
  io: OwnerReviewCliIO = {},
  runtimeFactory: OwnerReviewRuntimeFactory = createProductionLiminalRuntime,
): Promise<number> {
  const stdout = io.stdout ?? ((text: string) => { process.stdout.write(text); });
  const stderr = io.stderr ?? ((text: string) => { process.stderr.write(text); });
  try {
    const parsed = parseOwnerReviewCliArgs(argv);
    const result = await runGovernedOwnerReviewCli(parsed, runtimeFactory);
    stdout(formatOwnerReviewCliResult(result, parsed.json));
    return 0;
  } catch (error) {
    stderr(`Owner review failed: ${error instanceof Error ? error.message : String(error)}\n`);
    return 1;
  }
}
