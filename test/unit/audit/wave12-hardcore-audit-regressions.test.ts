import { describe, it, expect, afterEach } from 'vitest';
import { createHash } from 'node:crypto';
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, rmSync, existsSync, lstatSync, symlinkSync, utimesSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { runSinterCompact } from '../../../src/cli/SinterCompact.js';
import { createBackup, restoreBackup } from '../../../src/harness/tools/backup.js';
import { FileDreamResearchPolicyStore } from '../../../src/dreaming/research/DreamResearchController.js';
import { FileCampaignLedgerPersistence } from '../../../src/creative-run/CampaignPersistence.js';
import { FileCortexCycleStore, CortexLivingLoopConductor, LIVING_LOOP_STEPS } from '../../../src/cortex/CortexLivingLoop.js';
import { StudioLivingLoopExecutor, CanonicalStudioLivingLoopProviderBoundary } from '../../../src/cortex/StudioLivingLoopExecutor.js';
import { DreamQueue } from '../../../src/dreaming/DreamQueue.js';
import { StudioLineageLedger } from '../../../src/tui-bridge/StudioLineage.js';
import { validateUrlSync } from '../../../src/security/UrlValidator.js';
import { evaluateWaveGate } from '../../../src/harness/CompoundRunEnvelope.js';
import { validateLiveProtocol, type LiveProtocolReceipt } from '../../../src/runtime-core/LiveProtocol.js';
import { createArtistReviewSession } from '../../../src/creative-run/ArtistReviewExperience.js';
import { canonicalLockPath } from '../../../src/utils/fileLock.js';
import { withDirLease } from '../../../src/utils/dirLease.js';

const tmpDirs: string[] = [];
const tmpBackups: string[] = [];

function mkTmp(prefix: string): string {
  const dir = mkdtempSync(path.join(os.tmpdir(), prefix));
  tmpDirs.push(dir);
  return dir;
}

function sha(s: string): string {
  return createHash('sha256').update(s).digest('hex');
}

afterEach(() => {
  while (tmpBackups.length > 0) {
    const bp = tmpBackups.pop()!;
    rmSync(bp, { force: true });
    rmSync(`${bp}.meta.json`, { force: true });
  }
  while (tmpDirs.length > 0) {
    rmSync(tmpDirs.pop()!, { recursive: true, force: true });
  }
});

describe('Wave 12 hardcore audit regressions', () => {
  it('W12-04: SinterCompact refuses symlinked top-level subdirectories and memory file', () => {
    const dir = mkTmp('w12-compact-');
    const root = path.join(dir, 'sinter');
    const outside = path.join(dir, 'outside');
    mkdirSync(root, { recursive: true });
    mkdirSync(outside, { recursive: true });
    const oldFile = path.join(outside, 'precious-old.json');
    const outsideTmp = path.join(outside, 'outside-dead.tmp-999999-abc');
    writeFileSync(oldFile, '{"keep":true}');
    writeFileSync(outsideTmp, 'keep-tmp');
    const oldDate = new Date(Date.now() - 200 * 86_400_000);
    utimesSync(oldFile, oldDate, oldDate);
    utimesSync(outsideTmp, oldDate, oldDate);
    symlinkSync(outside, path.join(root, 'lineage'));
    symlinkSync(outside, path.join(root, 'memory'));

    runSinterCompact({ root, execute: true });
    expect(existsSync(oldFile)).toBe(true);
    expect(existsSync(outsideTmp)).toBe(true);
  });

  it('W12-08: restoreBackup recreates deleted parent directories and preserves symlinks atomically', async () => {
    const dir = mkTmp('w12-bk-');
    const sub = path.join(dir, 'nested');
    mkdirSync(sub, { recursive: true });
    const target = path.join(sub, 'file.txt');
    writeFileSync(target, 'original-v1');
    const bk = await createBackup(target);
    expect(bk.success).toBe(true);
    tmpBackups.push(bk.backupPath!);

    rmSync(sub, { recursive: true, force: true });
    const restored = await restoreBackup(bk.backupPath!, target);
    expect(restored.success).toBe(true);
    expect(readFileSync(target, 'utf8')).toBe('original-v1');

    const real = path.join(dir, 'real.txt');
    const alias = path.join(dir, 'alias.txt');
    writeFileSync(real, 'mutated');
    symlinkSync(real, alias);
    await restoreBackup(bk.backupPath!, alias);
    expect(lstatSync(alias).isSymbolicLink()).toBe(true);
    expect(readFileSync(real, 'utf8')).toBe('original-v1');
  });

  it('W12-05 & W12-14: StudioLivingLoopExecutor rejects empty usage and appends lineage before completing dream task', async () => {
    const dir = mkTmp('w12-loop-');
    const receiptRoot = path.join(dir, 'receipts');
    mkdirSync(receiptRoot, { recursive: true });
    const dq = new DreamQueue({ persistPath: path.join(dir, 'dq.json') });
    dq.enqueue('elite-x-elite', [], 5);
    const failingLedger = new StudioLineageLedger({ ledgerPath: path.join(dir, 'lin.jsonl') });
    failingLedger.append = async () => { throw new Error('LEDGER_DISK_FULL'); };
    const boundary = new CanonicalStudioLivingLoopProviderBoundary('deterministic-no-spend');
    boundary.invoke = async () => ({
      content: 'ok',
      provider: 'mock',
      model: 'local',
      artifactRefs: ['art:1'],
      usage: { tokens: 10, costUsd: 0, wallClockMs: 5 },
    });
    const exec = new StudioLivingLoopExecutor({
      receiptRoot,
      cycleId: 'cycle-1',
      lineageId: 'lin-123',
      sourceFingerprint: sha('fp'),
      evidenceClass: 'deterministic-proof',
      boundary,
      dreamQueue: dq,
      lineageLedger: failingLedger,
    });
    await expect(exec.execute({ step: 'dream', idempotencyKey: sha('k-dream') }))
      .rejects.toThrow('LEDGER_DISK_FULL');
    expect(dq.getTasks('queued').length).toBe(1);

    writeFileSync(path.join(receiptRoot, 'create-evidence.json'), JSON.stringify({
      schemaVersion: 1,
      cycleId: 'cycle-1',
      lineageId: 'lin-123',
      sourceFingerprint: sha('fp'),
      evidenceClass: 'deterministic-proof',
      result: { idempotencyKey: 'k-empty', effects: [], receiptRefs: [], usage: {} },
    }));
    await expect(exec.recover({ step: 'create-evidence', idempotencyKey: 'k-empty' }))
      .rejects.toThrow(/STUDIO_LIVING_LOOP_RECOVERY_MISMATCH/);

    const store = new FileCortexCycleStore(path.join(dir, 'cycles'));
    await expect(store.read('missing')).resolves.toBeNull();
    const badDir = path.join(dir, 'cycles', 'cycle-bad');
    mkdirSync(badDir, { recursive: true });
    writeFileSync(path.join(badDir, 'checkpoint.json'), JSON.stringify({
      schemaVersion: 1,
      version: 1,
      cycleId: 'cycle-bad',
      lineageId: 'lin-123',
      sourceFingerprint: sha('fp'),
      requestDigest: sha('req'),
      state: 'running',
      authority: { independentReviewRequired: true, sealedControlsRequired: true, stageOneNoMerge: true },
      budgets: { maxActions: 10, maxTokens: 1000, maxCostUsd: 1, maxWallClockMs: 10000 },
      concurrencyLimit: 1,
      maxObservedConcurrency: 0,
      leaseTtlMs: 5000,
      lease: null,
      fenced: false,
      startedAtMs: Date.now(),
      updatedAtMs: Date.now(),
      usage: {},
      steps: LIVING_LOOP_STEPS.map((step) => ({
        step, idempotencyKey: sha(step), status: 'pending', effects: [], receiptRefs: [], usage: { actions: 0, tokens: 0, costUsd: 0, wallClockMs: 0 },
      })),
    }));
    await expect(store.read('cycle-bad')).rejects.toThrow('INVALID_CORTEX_CHECKPOINT');
    expect(typeof CortexLivingLoopConductor).toBe('function');
  });

  it('W12-06, W12-07 & P12-1: canonical locks serialize symlinked stores and quarantine preserves symlinks', async () => {
    const dir = mkTmp('w12-locks-');
    const realPolicy = path.join(dir, 'policy-real.json');
    const aliasPolicy = path.join(dir, 'policy-alias.json');
    writeFileSync(realPolicy, '{}');
    symlinkSync(realPolicy, aliasPolicy);
    let drActive = 0;
    let drOverlap = false;
    const drA = new FileDreamResearchPolicyStore(realPolicy);
    const drB = new FileDreamResearchPolicyStore(aliasPolicy);
    await Promise.all([
      drA.exclusive(async () => {
        drActive += 1;
        if (drActive > 1) drOverlap = true;
        await new Promise((r) => setTimeout(r, 40));
        drActive -= 1;
      }),
      drB.exclusive(async () => {
        drActive += 1;
        if (drActive > 1) drOverlap = true;
        await new Promise((r) => setTimeout(r, 40));
        drActive -= 1;
      }),
    ]);
    expect(drOverlap).toBe(false);

    const realDir = path.join(dir, 'ledgers-real');
    const aliasDir = path.join(dir, 'ledgers-alias');
    mkdirSync(realDir, { recursive: true });
    symlinkSync(realDir, aliasDir);
    const key = 'camp-1';
    const digest = sha(key);
    const backing = path.join(dir, 'backing.json');
    writeFileSync(backing, '{corrupt');
    symlinkSync(backing, path.join(realDir, `${digest}.json`));
    const cp = new FileCampaignLedgerPersistence(realDir);
    await cp.quarantine(key);
    expect(lstatSync(path.join(realDir, `${digest}.json`)).isSymbolicLink()).toBe(true);
    expect(existsSync(backing)).toBe(false);

    let leaseActive = 0;
    let leaseOverlap = false;
    const lockA = path.join(realDir, `${digest}.json.lock`);
    const lockB = path.join(aliasDir, `${digest}.json.lock`);
    expect(canonicalLockPath(lockA)).toBe(canonicalLockPath(lockB));
    await Promise.all([
      withDirLease(lockA, async () => {
        leaseActive += 1;
        if (leaseActive > 1) leaseOverlap = true;
        await new Promise((r) => setTimeout(r, 40));
        leaseActive -= 1;
      }, { timeoutMs: 2000 }),
      withDirLease(lockB, async () => {
        leaseActive += 1;
        if (leaseActive > 1) leaseOverlap = true;
        await new Promise((r) => setTimeout(r, 40));
        leaseActive -= 1;
      }, { timeoutMs: 2000 }),
    ]);
    expect(leaseOverlap).toBe(false);
  });

  it('W12-10: UrlValidator blocks CGNAT, multicast, broadcast, and IPv4-compatible/translated IPv6', () => {
    const blocked = [
      `http://${['100', '64', '0', '1'].join('.')}:81/`,
      'http://224.0.0.1:81/',
      'http://255.255.255.255:81/',
      'http://[::127.0.0.1]:81/',
      'http://[::ffff:0:127.0.0.1]:81/',
    ];
    for (const url of blocked) {
      expect(() => validateUrlSync(url, { allowLocalhost: false, allowPrivateIPs: false }), url)
        .toThrow(/private|loopback|blocked|SSRF/i);
    }
    expect(() => validateUrlSync('https://93.184.216.34/', { allowLocalhost: false, allowPrivateIPs: false })).not.toThrow();
  });

  it('W12-11, W12-12, W12-13 & P12-5: NaN clock guards and malformed CompoundRunEnvelope fail closed', () => {
    const gate = evaluateWaveGate({
      version: 1,
      taskId: 't1',
      runId: 'r1',
      attemptId: 'a1',
      outcome: 'ok',
      seat: undefined,
      proofChain: {
        steps: [{ stage: 'prompt', at: '2026-01-01T00:00:00Z', ok: true }],
        continuity: { producerAttemptId: 'a', consumerAttemptId: 'b', guidanceId: 'g' },
      },
    } as never, { requireGuidanceContinuity: true });
    expect(gate.decision).toBe('red');

    const receipt = {
      schema: 'sinter.live-protocol',
      schemaVersion: 1,
      freeze: {
        schema: 'sinter.live-protocol',
        schemaVersion: 1,
        exactHead: 'a'.repeat(40),
        planDigest: sha('p'),
        schemaDigest: sha('s'),
        implementationDigest: sha('i'),
        sourceDigest: sha('src'),
        frozenAt: '2026-01-01T00:00:00.000Z',
        roles: [],
        briefs: [],
        budgets: {
          fundingMode: 'subscription-seat',
          approvedSeatIds: [],
          maxActiveMinutes: 10,
          maxTotalCalls: 1,
          maxTotalInputTokens: 100,
          maxTotalOutputTokens: 100,
          maxRetriesPerStage: 0,
          rows: [],
        },
        artifacts: { mode: 'planned', evidenceScheduleDigest: sha('es'), expectedPlayableArtifactCount: 1 },
        evidenceRequirements: { noSpendClass: 'deterministic-proof', liveClass: 'live-provider', criticalSolApproval: true, productReviewBeforeMergeOrRelease: true },
      },
      ownerApproval: { ownerId: 'owner-1', approvedAt: '2099-01-01T00:00:00.000Z' },
      ownerCheckpoints: [],
    } as unknown as LiveProtocolReceipt;
    const proto = validateLiveProtocol(receipt, { now: 'NOT-A-DATE', allowProvisionalReceipt: true });
    expect(proto.blockers.some((b) => b.includes('approval is from the future'))).toBe(true);

    expect(typeof createArtistReviewSession).toBe('function');
  });
});
