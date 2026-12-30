import { createHash } from 'node:crypto';
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import {
  defaultOwnerReviewCriterionDigest,
  defaultOwnerReviewIdempotencyKey,
  parseOwnerReviewCliArgs,
  runGovernedOwnerReviewCli,
  runOwnerReviewCliCommand,
  type OwnerReviewRuntimeFactory,
} from '../../../src/cli/LiminalOwnerReviewCli.js';
import type {
  LiminalOwnerReviewCommand,
  LiminalOwnerReviewReceipt,
  LiminalProductProjection,
  VerifiedLiminalOwnerEvidence,
} from '../../../src/runtime-core/LiminalProductCommandPort.js';
import { sha256Stable } from '../../../src/utils/canonicalJson.js';

const tempDirs: string[] = [];

async function makeTempDir(prefix: string): Promise<string> {
  const dir = await mkdtemp(path.join(os.tmpdir(), prefix));
  tempDirs.push(dir);
  return dir;
}

function digestOf(label: string): string {
  return createHash('sha256').update(label).digest('hex');
}

function makeCreateProjection(input: {
  operationId: string;
  domain?: string;
  artifactDigest?: string;
  evidenceDigest?: string | null;
}): Extract<LiminalProductProjection, { kind: 'create' }> {
  const artifactDigest = input.artifactDigest ?? digestOf(`artifact:${input.operationId}`);
  const evidenceDigest = input.evidenceDigest === undefined
    ? digestOf(`evidence:${input.operationId}`)
    : input.evidenceDigest;
  return {
    kind: 'create',
    status: 'completed',
    commandDigest: digestOf(`cmd:${input.operationId}`),
    result: {
      operationId: input.operationId,
      lineageId: `lineage-${input.operationId}`,
      domain: input.domain ?? 'p5',
      layers: ['visual'],
      roles: {
        generator: 'test/gen',
        evaluator: 'test/judge',
        harness: 'test/harness',
        studio: 'test/studio',
      },
      attempts: { consumed: 1, maximum: 2 },
      artifacts: {
        sourceDigest: digestOf(`src:${input.operationId}`),
        playableDigest: digestOf(`play:${input.operationId}`),
        provenanceDigest: digestOf(`prov:${input.operationId}`),
      },
      evidence: {
        status: 'rendered',
        rendererIdentity: 'test/renderer',
        earlyFrameDigest: digestOf(`early:${input.operationId}`),
        lateFrameDigest: digestOf(`late:${input.operationId}`),
        ...(evidenceDigest !== null ? { evidenceDigest } : {}),
        runtimeErrors: [],
        audio: { relevant: false, state: 'not-applicable' },
      },
      evaluation: {
        score: 0.84,
        degraded: false,
        identityValid: true,
        evaluatorIdentity: 'test/judge',
        evidenceDigest: evidenceDigest ?? undefined,
        admissionEligible: true,
        rejectionReasons: [],
      },
      receipt: {
        schema: 'sinter.liminal-receipt',
        schemaVersion: 1,
        operationId: input.operationId,
        lineageId: `lineage-${input.operationId}`,
        commandDigest: digestOf(`cmd:${input.operationId}`),
        providerInputDigest: digestOf(`input:${input.operationId}`),
        artifactDigest,
        ...(evidenceDigest !== null ? { evidenceDigest } : {}),
        operationTraceDigest: digestOf(`trace:${input.operationId}`),
        disabledTeachingReaders: [],
        empiricalContextDigests: [],
        learningEligible: true,
        authorityKeyDigest: digestOf('authority-key'),
        signature: digestOf(`sig:${input.operationId}`),
      },
    } as Extract<LiminalProductProjection, { kind: 'create' }>['result'],
  };
}

function makeStubRuntimeFactory(
  projections: Record<string, LiminalProductProjection>,
  options: {
    readonly submitError?: Error;
    readonly onSubmit?: (surface: 'cli' | 'studio', command: LiminalOwnerReviewCommand) => void;
    readonly onClose?: () => void;
  } = {},
): OwnerReviewRuntimeFactory {
  return async () => {
    const store = new Map<string, LiminalProductProjection>(Object.entries(projections));
    return {
      port: {
        projection: async (key: string) => store.get(key) ?? null,
        submitOwnerReview: async (surface: 'cli' | 'studio', command: LiminalOwnerReviewCommand) => {
          options.onSubmit?.(surface, command);
          if (options.submitError) throw options.submitError;
          const receipt: LiminalOwnerReviewReceipt = Object.freeze({
            schema: 'sinter.liminal-owner-review-receipt',
            schemaVersion: 1,
            decisionDigest: digestOf(`decision:${command.idempotencyKey}`),
            authorityKeyDigest: digestOf('authority-key'),
            signature: digestOf(`review-sig:${command.idempotencyKey}`),
          });
          const reviewProjection = {
            kind: 'owner-review',
            status: 'reviewed',
            commandDigest: digestOf(`review-cmd:${command.idempotencyKey}`),
            command,
            receipt,
            admissions: {} as never,
          } satisfies LiminalProductProjection;
          store.set(command.idempotencyKey, reviewProjection);
          return reviewProjection;
        },
        verifiedOwnerEvidence: async (createKey: string, reviewKey: string): Promise<VerifiedLiminalOwnerEvidence> => {
          const create = store.get(createKey);
          const review = store.get(reviewKey);
          if (create?.kind !== 'create' || review?.kind !== 'owner-review' || review.command.decision !== 'accepted') {
            throw new Error('LIMINAL_VERIFIED_OWNER_EVIDENCE_INVALID');
          }
          return Object.freeze({
            createKey,
            ownerReviewKey: reviewKey,
            operationId: create.result.operationId,
            lineageId: create.result.lineageId,
            createCommandDigest: create.commandDigest,
            createReceiptDigest: digestOf(`create-receipt:${createKey}`),
            reviewCommandDigest: review.commandDigest,
            reviewDecisionDigest: review.receipt.decisionDigest,
            reviewReceiptDigest: digestOf(`review-receipt:${reviewKey}`),
            artifactDigest: create.result.receipt.artifactDigest,
            evidenceDigest: create.result.evidence.evidenceDigest!,
            criterionDigest: review.command.criterionDigest,
            domain: create.result.domain,
            quality: create.result.evaluation.score,
            decision: 'accepted',
          });
        },
      } as never,
      close: async () => {
        options.onClose?.();
      },
    };
  };
}

afterEach(async () => {
  await Promise.all(tempDirs.splice(0).map(dir => rm(dir, { recursive: true, force: true })));
});

describe('parseOwnerReviewCliArgs', () => {
  it('parses all flags including --state-root override, explicit digest, idempotency key, and --json', () => {
    const criterionDigest = 'a'.repeat(64);
    const parsed = parseOwnerReviewCliArgs([
      '--run', 'tmp/run-1',
      '--state-root', 'tmp/shared-state',
      '--create-key', 'create-key-1',
      '--decision', 'accepted',
      '--feedback', '  Strong composition and clean lighting  ',
      '--criterion-digest', criterionDigest,
      '--idempotency-key', 'custom-review-key',
      '--json',
    ]);

    expect(parsed).toEqual({
      runDir: path.resolve('tmp/run-1'),
      stateRoot: path.resolve('tmp/shared-state'),
      artifactRoot: path.resolve('tmp/run-1'),
      createKey: 'create-key-1',
      decision: 'accepted',
      feedback: 'Strong composition and clean lighting',
      criterionDigest,
      idempotencyKey: 'custom-review-key',
      json: true,
    });
  });

  it('defaults stateRoot and artifactRoot to --run and supports --flag=value syntax', () => {
    const parsed = parseOwnerReviewCliArgs([
      '--run=runs/piece-42',
      '--decision=rejected',
      '--feedback=Muddy palette in final frame',
    ]);

    expect(parsed).toEqual({
      runDir: path.resolve('runs/piece-42'),
      stateRoot: path.resolve('runs/piece-42'),
      artifactRoot: path.resolve('runs/piece-42'),
      decision: 'rejected',
      feedback: 'Muddy palette in final frame',
      json: false,
    });
  });

  it('allows --state-root without --run and defaults artifactRoot to stateRoot', () => {
    const parsed = parseOwnerReviewCliArgs([
      '--state-root', 'shared/runtime',
      '--create-key', 'create-9',
      '--decision', 'accepted',
      '--feedback', 'Crisp form',
    ]);

    expect(parsed).toEqual({
      stateRoot: path.resolve('shared/runtime'),
      artifactRoot: path.resolve('shared/runtime'),
      createKey: 'create-9',
      decision: 'accepted',
      feedback: 'Crisp form',
      json: false,
    });
  });

  it('rejects missing --run/--state-root, invalid --decision, empty --feedback, bad --criterion-digest, and unknown flags', () => {
    expect(() => parseOwnerReviewCliArgs([
      '--decision', 'accepted',
      '--feedback', 'Good piece',
    ])).toThrow('OWNER_REVIEW_RUN_OR_STATE_ROOT_REQUIRED');

    expect(() => parseOwnerReviewCliArgs([
      '--run', 'runs/a',
      '--decision', 'maybe',
      '--feedback', 'Unsure',
    ])).toThrow('OWNER_REVIEW_DECISION_INVALID');

    expect(() => parseOwnerReviewCliArgs([
      '--run', 'runs/a',
      '--decision', 'accepted',
      '--feedback', '   ',
    ])).toThrow('OWNER_REVIEW_FEEDBACK_REQUIRED');

    expect(() => parseOwnerReviewCliArgs([
      '--run', 'runs/a',
      '--decision', 'accepted',
      '--feedback', 'Good',
      '--criterion-digest', 'ABCD'.repeat(16),
    ])).toThrow('OWNER_REVIEW_CRITERION_DIGEST_INVALID');

    expect(() => parseOwnerReviewCliArgs([
      '--run', 'runs/a',
      '--decision', 'accepted',
      '--feedback', 'Good',
      '--bogus',
    ])).toThrow('OWNER_REVIEW_UNKNOWN_FLAG');

    expect(() => parseOwnerReviewCliArgs([
      '--run', 'runs/a',
      '--decision', 'accepted',
      '--feedback', 'Good',
      'stray-positional',
    ])).toThrow('OWNER_REVIEW_UNEXPECTED_ARG');

    expect(() => parseOwnerReviewCliArgs([
      '--run',
      '--decision', 'accepted',
      '--feedback', 'Good',
    ])).toThrow('OWNER_REVIEW_FLAG_VALUE_MISSING');
  });

  it('defaults stateRoot to SINTER_LIMINAL_RUNTIME_ROOT when --run is passed without --state-root, and still fails closed without either flag', () => {
    const sharedRoot = path.resolve('/tmp/shared-liminal-runtime');
    const envWithRoot = { SINTER_LIMINAL_RUNTIME_ROOT: sharedRoot };

    expect(() => parseOwnerReviewCliArgs([
      '--decision', 'accepted',
      '--feedback', 'Missing dir',
    ], envWithRoot)).toThrow('OWNER_REVIEW_RUN_OR_STATE_ROOT_REQUIRED');

    expect(parseOwnerReviewCliArgs([
      '--run', 'runs/piece-7',
      '--decision', 'accepted',
      '--feedback', 'Uses shared root',
    ], envWithRoot)).toEqual({
      runDir: path.resolve('runs/piece-7'),
      stateRoot: sharedRoot,
      artifactRoot: path.resolve('runs/piece-7'),
      decision: 'accepted',
      feedback: 'Uses shared root',
      json: false,
    });

    expect(parseOwnerReviewCliArgs([
      '--run', 'runs/piece-7',
      '--state-root', 'runs/override-state',
      '--decision', 'accepted',
      '--feedback', 'Explicit override',
    ], envWithRoot)).toEqual({
      runDir: path.resolve('runs/piece-7'),
      stateRoot: path.resolve('runs/override-state'),
      artifactRoot: path.resolve('runs/piece-7'),
      decision: 'accepted',
      feedback: 'Explicit override',
      json: false,
    });
  });
});

describe('deterministic keys and criterion digests', () => {
  it('computes deterministic idempotency keys from createKey, decision, and feedback SHA-256 prefix', () => {
    const feedback = 'Clean figure-ground separation';
    const expectedHash = createHash('sha256').update(feedback).digest('hex').slice(0, 16);
    const key1 = defaultOwnerReviewIdempotencyKey('create-123', 'accepted', `  ${feedback}  `);
    const key2 = defaultOwnerReviewIdempotencyKey('create-123', 'accepted', feedback);
    const rejectedKey = defaultOwnerReviewIdempotencyKey('create-123', 'rejected', feedback);

    expect(key1).toBe(`owner-review:create-123:accepted:${expectedHash}`);
    expect(key2).toBe(key1);
    expect(rejectedKey).toBe(`owner-review:create-123:rejected:${expectedHash}`);
  });

  it('computes default criterion digest as canonical SHA-256 of domain criterion envelope', () => {
    const expected = sha256Stable({
      domain: 'glsl',
      rule: 'governed-cli-owner-review',
      schema: 'sinter.owner-review-criterion',
      schemaVersion: 1,
    });
    expect(defaultOwnerReviewCriterionDigest('glsl')).toBe(expected);
    expect(defaultOwnerReviewCriterionDigest('glsl')).toMatch(/^[a-f0-9]{64}$/);
  });
});

describe('runGovernedOwnerReviewCli projection resolution and fail-closed guards', () => {
  it('auto-resolves a unique create projection and uses default criterion digest and idempotency key', async () => {
    const runDir = await makeTempDir('owner-review-single-');
    const create = makeCreateProjection({ operationId: 'op-single', domain: 'three' });
    await writeFile(
      path.join(runDir, 'product-projections.json'),
      JSON.stringify({ 'create-only': create }, null, 2),
      'utf8',
    );

    const submittedCalls: Array<{ surface: string; command: LiminalOwnerReviewCommand }> = [];
    let closedCount = 0;
    const factory = makeStubRuntimeFactory(
      { 'create-only': create },
      {
        onSubmit: (surface, command) => { submittedCalls.push({ surface, command }); },
        onClose: () => { closedCount += 1; },
      },
    );

    const result = await runGovernedOwnerReviewCli(
      { runDir, decision: 'accepted', feedback: 'Great depth and framing' },
      factory,
    );

    const expectedCriterion = defaultOwnerReviewCriterionDigest('three');
    const expectedIdempotencyKey = defaultOwnerReviewIdempotencyKey(
      'create-only',
      'accepted',
      'Great depth and framing',
    );

    expect(closedCount).toBe(1);
    expect(submittedCalls.length).toBe(1);
    expect(submittedCalls[0]!.surface).toBe('cli');
    expect(submittedCalls[0]!.command).toEqual({
      schema: 'sinter.liminal-owner-review-command',
      schemaVersion: 1,
      idempotencyKey: expectedIdempotencyKey,
      createIdempotencyKey: 'create-only',
      operationId: 'op-single',
      artifactRootDigest: create.result.receipt.artifactDigest,
      evidenceRootDigest: create.result.evidence.evidenceDigest,
      decision: 'accepted',
      feedback: 'Great depth and framing',
      criterionDigest: expectedCriterion,
    });
    expect(result.dreamReady).toBe(true);
    expect(result.criterionDigest).toBe(expectedCriterion);
    expect(result.ownerReviewIdempotencyKey).toBe(expectedIdempotencyKey);
    expect(result.verifiedOwnerEvidence?.operationId).toBe('op-single');
  });

  it('preserves an explicit 64-hex criterion digest instead of computing the default', async () => {
    const runDir = await makeTempDir('owner-review-explicit-criterion-');
    const create = makeCreateProjection({ operationId: 'op-explicit', domain: 'p5' });
    await writeFile(
      path.join(runDir, 'product-projections.json'),
      JSON.stringify({ 'create-exp': create }, null, 2),
      'utf8',
    );
    const explicitDigest = 'e'.repeat(64);
    const result = await runGovernedOwnerReviewCli(
      {
        runDir,
        decision: 'accepted',
        feedback: 'Matches custom rubric',
        criterionDigest: explicitDigest,
      },
      makeStubRuntimeFactory({ 'create-exp': create }),
    );

    expect(result.criterionDigest).toBe(explicitDigest);
    expect(result.verifiedOwnerEvidence?.criterionDigest).toBe(explicitDigest);
  });

  it('disambiguates multiple create projections using revision-summary.json selected operationId', async () => {
    const runDir = await makeTempDir('owner-review-rev-summary-');
    const first = makeCreateProjection({ operationId: 'op-iter-1', domain: 'p5' });
    const second = makeCreateProjection({ operationId: 'op-iter-2', domain: 'p5' });
    await writeFile(
      path.join(runDir, 'product-projections.json'),
      JSON.stringify({ 'create-iter-1': first, 'create-iter-2': second }, null, 2),
      'utf8',
    );
    await writeFile(
      path.join(runDir, 'revision-summary.json'),
      JSON.stringify({
        maxIterations: 2,
        iterationsRun: 2,
        targetScore: 0.72,
        selectedIteration: 2,
        stoppedReason: 'target-met',
        totalAttemptsConsumed: 4,
        attempts: [
          { iteration: 1, operationId: 'op-iter-1', score: 0.55, admissionEligible: true, renderStatus: 'rendered', attemptsConsumed: 2, selected: false },
          { iteration: 2, operationId: 'op-iter-2', score: 0.86, admissionEligible: true, renderStatus: 'rendered', attemptsConsumed: 2, selected: true },
        ],
      }, null, 2),
      'utf8',
    );

    const result = await runGovernedOwnerReviewCli(
      { runDir, decision: 'accepted', feedback: 'Iteration 2 fixed balance' },
      makeStubRuntimeFactory({ 'create-iter-1': first, 'create-iter-2': second }),
    );

    expect(result.createIdempotencyKey).toBe('create-iter-2');
    expect(result.operationId).toBe('op-iter-2');
  });

  it('disambiguates multiple create projections using manifest.json operationId', async () => {
    const runDir = await makeTempDir('owner-review-manifest-');
    const first = makeCreateProjection({ operationId: 'op-m-1', domain: 'html' });
    const second = makeCreateProjection({ operationId: 'op-m-2', domain: 'html' });
    await writeFile(
      path.join(runDir, 'product-projections.json'),
      JSON.stringify({ 'create-m-1': first, 'create-m-2': second }, null, 2),
      'utf8',
    );
    await writeFile(
      path.join(runDir, 'manifest.json'),
      JSON.stringify({ operationId: 'op-m-1', domain: 'html' }, null, 2),
      'utf8',
    );

    const result = await runGovernedOwnerReviewCli(
      { runDir, decision: 'rejected', feedback: 'Layout clips on narrow viewport' },
      makeStubRuntimeFactory({ 'create-m-1': first, 'create-m-2': second }),
    );

    expect(result.createIdempotencyKey).toBe('create-m-1');
    expect(result.operationId).toBe('op-m-1');
    expect(result.decision).toBe('rejected');
    expect(result.dreamReady).toBe(false);
    expect(result.verifiedOwnerEvidence).toBeUndefined();
  });

  it('fails closed on missing, empty, ambiguous, wrong-kind, or missing-evidenceDigest create projections', async () => {
    const missingDir = await makeTempDir('owner-review-missing-');
    await expect(runGovernedOwnerReviewCli(
      { runDir: missingDir, decision: 'accepted', feedback: 'No projections file' },
      makeStubRuntimeFactory({}),
    )).rejects.toThrow('OWNER_REVIEW_PROJECTIONS_MISSING');

    const emptyDir = await makeTempDir('owner-review-empty-');
    await writeFile(path.join(emptyDir, 'product-projections.json'), '{}', 'utf8');
    await expect(runGovernedOwnerReviewCli(
      { runDir: emptyDir, decision: 'accepted', feedback: 'Zero creates' },
      makeStubRuntimeFactory({}),
    )).rejects.toThrow('OWNER_REVIEW_CREATE_PROJECTION_MISSING');

    const ambiguousDir = await makeTempDir('owner-review-ambiguous-');
    const c1 = makeCreateProjection({ operationId: 'op-a1' });
    const c2 = makeCreateProjection({ operationId: 'op-a2' });
    await writeFile(
      path.join(ambiguousDir, 'product-projections.json'),
      JSON.stringify({ 'create-a1': c1, 'create-a2': c2 }, null, 2),
      'utf8',
    );
    await expect(runGovernedOwnerReviewCli(
      { runDir: ambiguousDir, decision: 'accepted', feedback: 'Which create?' },
      makeStubRuntimeFactory({ 'create-a1': c1, 'create-a2': c2 }),
    )).rejects.toThrow('OWNER_REVIEW_CREATE_PROJECTION_AMBIGUOUS');

    const wrongKindProjection: LiminalProductProjection = {
      kind: 'proposal',
      status: 'proposed',
      commandDigest: digestOf('prop'),
      proposal: {
        schema: 'sinter.liminal-proposal',
        schemaVersion: 1,
        idempotencyKey: 'prop-1',
        requestedKind: 'generate-candidate',
        briefDigest: digestOf('brief'),
        authorityDigest: digestOf('auth'),
      },
    };
    await expect(runGovernedOwnerReviewCli(
      { runDir: ambiguousDir, createKey: 'prop-1', decision: 'accepted', feedback: 'Wrong kind' },
      makeStubRuntimeFactory({ 'prop-1': wrongKindProjection }),
    )).rejects.toThrow('OWNER_REVIEW_CREATE_PROJECTION_WRONG_KIND');

    const noEvidenceCreate = makeCreateProjection({ operationId: 'op-no-ev', evidenceDigest: null });
    await expect(runGovernedOwnerReviewCli(
      { runDir: ambiguousDir, createKey: 'create-no-ev', decision: 'accepted', feedback: 'Missing evidence' },
      makeStubRuntimeFactory({ 'create-no-ev': noEvidenceCreate }),
    )).rejects.toThrow('OWNER_REVIEW_CREATE_EVIDENCE_DIGEST_MISSING');
  });

  it('closes runtime even when submitOwnerReview fails and returns exit code 1 from runOwnerReviewCliCommand', async () => {
    const runDir = await makeTempDir('owner-review-close-on-error-');
    const create = makeCreateProjection({ operationId: 'op-fail' });
    await writeFile(
      path.join(runDir, 'product-projections.json'),
      JSON.stringify({ 'create-fail': create }, null, 2),
      'utf8',
    );

    let closed = 0;
    const errors: string[] = [];
    const exitCode = await runOwnerReviewCliCommand(
      ['--run', runDir, '--decision', 'accepted', '--feedback', 'Should close runtime'],
      { stderr: text => errors.push(text) },
      makeStubRuntimeFactory(
        { 'create-fail': create },
        {
          submitError: new Error('LIMINAL_OWNER_REVIEW_CREATE_EVIDENCE_INVALID'),
          onClose: () => { closed += 1; },
        },
      ),
    );

    expect(closed).toBe(1);
    expect(exitCode).toBe(1);
    expect(errors.join('')).toContain('LIMINAL_OWNER_REVIEW_CREATE_EVIDENCE_INVALID');
  });

  it('auto-imports and mirrors create/review projections for a wall run using SINTER_LIMINAL_RUNTIME_ROOT when manifest lacks operationId', async () => {
    const sharedRoot = await makeTempDir('owner-review-shared-root-');
    const runDir = await makeTempDir('owner-review-wall-run-');
    const otherCreate = makeCreateProjection({ operationId: 'op-other', domain: 'p5' });
    const wallCreate = makeCreateProjection({ operationId: 'op-wall-1', domain: 'hydra' });
    await writeFile(
      path.join(sharedRoot, 'product-projections.json'),
      JSON.stringify({ 'create-other': otherCreate }, null, 2),
      'utf8',
    );
    await writeFile(
      path.join(runDir, 'product-projections.json'),
      JSON.stringify({ 'create-wall-1': wallCreate }, null, 2),
      'utf8',
    );
    await writeFile(
      path.join(runDir, 'manifest.json'),
      JSON.stringify({ model_key: 'hy4f', domain: 'hydra', prompt_id: 'p1', rc: 0 }, null, 2),
      'utf8',
    );
    const opHash = digestOf('op-wall-1');
    const artDir = path.join(runDir, 'artifacts', opHash);
    await mkdir(artDir, { recursive: true });
    await writeFile(path.join(artDir, 'source.txt'), 'osc(10).out()', 'utf8');

    let observedRoot: string | undefined;
    let observedArtifactRoot: string | undefined;
    const runtimeFactory: OwnerReviewRuntimeFactory = async ({ root, artifactRoot }) => {
      observedRoot = root;
      observedArtifactRoot = artifactRoot;
      const doc = JSON.parse(await readFile(path.join(root, 'product-projections.json'), 'utf8')) as Record<string, LiminalProductProjection>;
      return makeStubRuntimeFactory(doc)({ root, artifactRoot });
    };

    const result = await runGovernedOwnerReviewCli(
      { runDir, decision: 'accepted', feedback: 'Strong Hydra motion' },
      runtimeFactory,
      { SINTER_LIMINAL_RUNTIME_ROOT: sharedRoot },
    );

    expect(observedRoot).toBe(sharedRoot);
    expect(observedArtifactRoot).toBe(runDir);
    expect(result.stateRoot).toBe(sharedRoot);
    expect(result.createIdempotencyKey).toBe('create-wall-1');
    expect(result.operationId).toBe('op-wall-1');
    expect(result.dreamReady).toBe(true);

    const sharedDoc = JSON.parse(await readFile(path.join(sharedRoot, 'product-projections.json'), 'utf8')) as Record<string, LiminalProductProjection>;
    expect(sharedDoc['create-wall-1']?.kind).toBe('create');
    expect((await readFile(path.join(sharedRoot, 'artifact-locations', opHash), 'utf8'))).toBe(artDir);

    const runDoc = JSON.parse(await readFile(path.join(runDir, 'product-projections.json'), 'utf8')) as Record<string, LiminalProductProjection>;
    expect(runDoc[result.ownerReviewIdempotencyKey]?.kind).toBe('owner-review');
  });

  it('disambiguates a multi-create shared stateRoot via artifacts/<sha256(operationId)> when run product-projections.json is absent', async () => {
    const sharedRoot = await makeTempDir('owner-review-shared-hash-');
    const runDir = await makeTempDir('owner-review-wall-hash-');
    const c1 = makeCreateProjection({ operationId: 'op-hash-1', domain: 'hydra' });
    const c2 = makeCreateProjection({ operationId: 'op-hash-2', domain: 'hydra' });
    await writeFile(
      path.join(sharedRoot, 'product-projections.json'),
      JSON.stringify({ 'create-h1': c1, 'create-h2': c2 }, null, 2),
      'utf8',
    );
    await writeFile(
      path.join(runDir, 'manifest.json'),
      JSON.stringify({ model_key: 'hy4f', domain: 'hydra', prompt_id: 'p2', rc: 0 }, null, 2),
      'utf8',
    );
    const opHash = digestOf('op-hash-2');
    await mkdir(path.join(runDir, 'artifacts', opHash), { recursive: true });

    const result = await runGovernedOwnerReviewCli(
      { runDir, stateRoot: sharedRoot, decision: 'accepted', feedback: 'Matched by artifact dir hash' },
      makeStubRuntimeFactory({ 'create-h1': c1, 'create-h2': c2 }),
    );

    expect(result.createIdempotencyKey).toBe('create-h2');
    expect(result.operationId).toBe('op-hash-2');
  });
});
