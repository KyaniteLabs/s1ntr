import { spawnSync } from 'node:child_process';
import { mkdir, mkdtemp, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, describe, expect, it } from 'vitest';
import {
  defaultOwnerReviewCriterionDigest,
  defaultOwnerReviewIdempotencyKey,
  runGovernedOwnerReviewCli,
} from '../../src/cli/LiminalOwnerReviewCli.js';
import {
  FileLiminalArtifactStore,
  FileLiminalOperationJournal,
} from '../../src/runtime-core/LiminalCommandFilePersistence.js';
import {
  bootstrapProductionReceiptAuthority,
  LiminalCommandService,
} from '../../src/runtime-core/LiminalCommandService.js';
import { bootstrapProductionLiminalOwnerReviewAuthority } from '../../src/runtime-core/LiminalOwnerReviewAuthority.js';
import {
  FileLiminalProductCommandStore,
  LiminalProductCommandPort,
} from '../../src/runtime-core/LiminalProductCommandPort.js';

const REPO_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const BIN_SINTER = path.join(REPO_ROOT, 'bin', 'sinter');

const tempDirs: string[] = [];

async function makeTempDir(prefix: string): Promise<string> {
  const dir = await mkdtemp(path.join(os.tmpdir(), prefix));
  tempDirs.push(dir);
  return dir;
}

async function seedSignedCreateRun(input: {
  readonly homeDir: string;
  readonly runDir: string;
  readonly stateRoot?: string;
  readonly createKey: string;
  readonly domain?: string;
  readonly score?: number;
}) {
  const stateRoot = input.stateRoot ?? input.runDir;
  await mkdir(input.runDir, { recursive: true });
  await mkdir(stateRoot, { recursive: true });

  const previousHome = process.env.HOME;
  process.env.HOME = input.homeDir;
  try {
    const keyFile = path.join(input.homeDir, '.sinter', 'authority', 'liminal-command-receipt.key');
    const receiptAuthority = await bootstrapProductionReceiptAuthority(keyFile);
    const ownerReviewAuthority = await bootstrapProductionLiminalOwnerReviewAuthority(keyFile);
    const rendererIdentity = 'integration-test/renderer';
    const service = new LiminalCommandService({
      authority: receiptAuthority,
      artifacts: new FileLiminalArtifactStore(path.join(input.runDir, 'artifacts')),
      journal: new FileLiminalOperationJournal(path.join(stateRoot, 'operation-journal.json')),
      effects: {
        generate: async ({ startTransport }) => {
          await startTransport();
          return {
            source: 'function setup(){ createCanvas(400, 400); } function draw(){ background(18); }',
            playable: '<!doctype html><html><body><canvas></canvas></body></html>',
            provenance: 'integration-test-fixture',
          };
        },
        render: async () => ({
          status: 'rendered',
          rendererIdentity,
          earlyFrame: Buffer.from('early-frame-bytes'),
          lateFrame: Buffer.from('late-frame-bytes'),
          runtimeErrors: [],
          audio: { relevant: false, state: 'not-applicable' },
        }),
        evaluate: async ({ identity, evidenceDigest }) => ({
          score: input.score ?? 0.88,
          degraded: false,
          identityValid: true,
          evaluatorIdentity: identity,
          evidenceDigest,
        }),
      },
    });
    const store = new FileLiminalProductCommandStore(path.join(stateRoot, 'product-projections.json'));
    const port = new LiminalProductCommandPort(service, ownerReviewAuthority, store);
    const projection = await port.submitCreate('cli', {
      schema: 'sinter.liminal-command',
      schemaVersion: 1,
      kind: 'generate-candidate',
      idempotencyKey: input.createKey,
      prompt: 'Luminous orbital rings over slate indigo',
      domain: input.domain ?? 'p5',
      layers: ['visual'],
      canonicalMainSha: 'a'.repeat(40),
      authorityPackageDigest: 'b'.repeat(64),
      maxTransportAttempts: 2,
      evalMode: 'strict-browser',
      safeMode: 'c0-no-empirical-teaching',
      rendererIdentity,
      renderAuthorization: 'test-fake',
      roles: {
        generator: 'fake/gen',
        evaluator: 'fake/judge',
        harness: 'fake/harness',
        studio: 'fake/studio',
      },
    });
    if (projection.kind !== 'create' || !projection.result.evidence.evidenceDigest) {
      throw new Error('Expected signed create projection with rendered evidenceDigest');
    }
    return { port, projection };
  } finally {
    if (previousHome === undefined) delete process.env.HOME;
    else process.env.HOME = previousHome;
  }
}

afterEach(async () => {
  await Promise.all(tempDirs.splice(0).map(dir => rm(dir, { recursive: true, force: true })));
});

describe('governed CLI owner-review -> Dream verifiedOwnerEvidence feedback loop', () => {
  it('submits an accepted owner review yielding Dream-ready verifiedOwnerEvidence and replays idempotently', async () => {
    const homeDir = await makeTempDir('sinter-owner-review-home-');
    const runDir = await makeTempDir('sinter-owner-review-run-');
    const createKey = 'create-accepted-1';
    const { port, projection } = await seedSignedCreateRun({
      homeDir,
      runDir,
      createKey,
      domain: 'p5',
      score: 0.91,
    });

    const previousHome = process.env.HOME;
    process.env.HOME = homeDir;
    try {
      const feedback = 'Crisp orbital contrast and clean motion rhythm';
      const first = await runGovernedOwnerReviewCli({
        runDir,
        decision: 'accepted',
        feedback,
      });

      const expectedReviewKey = defaultOwnerReviewIdempotencyKey(createKey, 'accepted', feedback);
      const expectedCriterionDigest = defaultOwnerReviewCriterionDigest('p5');

      expect(first.decision).toBe('accepted');
      expect(first.dreamReady).toBe(true);
      expect(first.createIdempotencyKey).toBe(createKey);
      expect(first.ownerReviewIdempotencyKey).toBe(expectedReviewKey);
      expect(first.operationId).toBe(projection.result.operationId);
      expect(first.criterionDigest).toBe(expectedCriterionDigest);
      expect(first.receipt.signature).toMatch(/^[a-f0-9]{64}$/);
      expect(first.verifiedOwnerEvidence).toMatchObject({
        createKey,
        ownerReviewKey: expectedReviewKey,
        operationId: projection.result.operationId,
        lineageId: projection.result.lineageId,
        artifactDigest: projection.result.receipt.artifactDigest,
        evidenceDigest: projection.result.evidence.evidenceDigest,
        criterionDigest: expectedCriterionDigest,
        domain: 'p5',
        quality: 0.91,
        decision: 'accepted',
      });

      const verifiedFromPort = await port.verifiedOwnerEvidence(createKey, expectedReviewKey);
      expect(verifiedFromPort).toEqual(first.verifiedOwnerEvidence);

      const replay = await runGovernedOwnerReviewCli({
        runDir,
        decision: 'accepted',
        feedback,
      });
      expect(replay.ownerReviewIdempotencyKey).toBe(first.ownerReviewIdempotencyKey);
      expect(replay.receipt).toEqual(first.receipt);
      expect(replay.verifiedOwnerEvidence).toEqual(first.verifiedOwnerEvidence);
    } finally {
      if (previousHome === undefined) delete process.env.HOME;
      else process.env.HOME = previousHome;
    }
  });

  it('persists rejected owner review with decision "rejected" and fails verifiedOwnerEvidence', async () => {
    const homeDir = await makeTempDir('sinter-owner-review-rej-home-');
    const runDir = await makeTempDir('sinter-owner-review-rej-run-');
    const createKey = 'create-rejected-1';
    const { port } = await seedSignedCreateRun({
      homeDir,
      runDir,
      createKey,
      domain: 'glsl',
      score: 0.78,
    });

    const previousHome = process.env.HOME;
    process.env.HOME = homeDir;
    try {
      const feedback = 'Foreground contrast collapses in late frame';
      const result = await runGovernedOwnerReviewCli({
        runDir,
        decision: 'rejected',
        feedback,
      });

      expect(result.decision).toBe('rejected');
      expect(result.dreamReady).toBe(false);
      expect(result.verifiedOwnerEvidence).toBeUndefined();
      expect(result.receipt.signature).toMatch(/^[a-f0-9]{64}$/);

      const persisted = await port.projection(result.ownerReviewIdempotencyKey);
      expect(persisted?.kind).toBe('owner-review');
      if (persisted?.kind !== 'owner-review') {
        throw new Error('Expected persisted owner-review projection');
      }
      expect(persisted.command.decision).toBe('rejected');
      expect(persisted.command.feedback).toBe(feedback);
      expect(persisted.admissions.creativeLabel.allowedUses).toEqual(['hard-negative']);

      await expect(port.verifiedOwnerEvidence(createKey, result.ownerReviewIdempotencyKey))
        .rejects.toThrow('LIMINAL_VERIFIED_OWNER_EVIDENCE_INVALID');
    } finally {
      if (previousHome === undefined) delete process.env.HOME;
      else process.env.HOME = previousHome;
    }
  });

  it('serves bin/sinter owner-review --help, rejects invalid flags non-zero, and executes dream review --json', async () => {
    const homeDir = await makeTempDir('sinter-owner-review-bin-home-');
    const runDir = await makeTempDir('sinter-owner-review-bin-run-');
    const createKey = 'create-bin-1';
    await seedSignedCreateRun({
      homeDir,
      runDir,
      createKey,
      domain: 'p5',
      score: 0.85,
    });

    const cliEnv: NodeJS.ProcessEnv = {
      ...process.env,
      HOME: homeDir,
      NO_COLOR: '1',
      FORCE_COLOR: '0',
    };

    const helpRun = spawnSync(process.execPath, [BIN_SINTER, 'owner-review', '--help'], {
      cwd: REPO_ROOT,
      env: cliEnv,
      encoding: 'utf8',
    });
    expect(helpRun.status).toBe(0);
    expect(helpRun.stdout).toContain('sinter owner-review:');
    expect(helpRun.stdout).toContain('--decision <accepted|rejected>');

    const badRun = spawnSync(
      process.execPath,
      [BIN_SINTER, 'owner-review', '--run', runDir, '--decision', 'invalid', '--feedback', 'bad decision'],
      { cwd: REPO_ROOT, env: cliEnv, encoding: 'utf8' },
    );
    expect(badRun.status).toBe(1);
    expect(badRun.stderr).toContain('OWNER_REVIEW_DECISION_INVALID');

    const dreamReviewRun = spawnSync(
      process.execPath,
      [
        BIN_SINTER,
        'dream',
        'review',
        '--run',
        runDir,
        '--decision',
        'accepted',
        '--feedback',
        'Verified via sinter dream review',
        '--json',
      ],
      { cwd: REPO_ROOT, env: cliEnv, encoding: 'utf8' },
    );
    expect(dreamReviewRun.status).toBe(0);
    const parsed = JSON.parse(dreamReviewRun.stdout) as {
      readonly schema: string;
      readonly decision: string;
      readonly dreamReady: boolean;
      readonly createIdempotencyKey: string;
      readonly verifiedOwnerEvidence: { readonly decision: string };
    };
    expect(parsed.schema).toBe('sinter.owner-review-cli-result');
    expect(parsed.decision).toBe('accepted');
    expect(parsed.dreamReady).toBe(true);
    expect(parsed.createIdempotencyKey).toBe(createKey);
    expect(parsed.verifiedOwnerEvidence.decision).toBe('accepted');
  });
});
