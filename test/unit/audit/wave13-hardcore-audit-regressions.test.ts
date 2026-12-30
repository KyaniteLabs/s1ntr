import { describe, it, expect, afterEach } from 'vitest';
import { createHash } from 'node:crypto';
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { FailureLogger, MAX_FAILURE_RECORDS } from '../../../src/harness/FailureLogger.js';
import { runSinterCompact } from '../../../src/cli/SinterCompact.js';
import { EventStore } from '../../../src/compost/EventStore.js';
import {
  CortexLivingLoopConductor,
  FileCortexCycleStore,
  type LivingLoopRequest,
} from '../../../src/cortex/CortexLivingLoop.js';
import {
  CanonicalStudioLivingLoopProviderBoundary,
  StudioLivingLoopExecutor,
} from '../../../src/cortex/StudioLivingLoopExecutor.js';
import { DreamQueue } from '../../../src/dreaming/DreamQueue.js';
import { StudioLineageLedger } from '../../../src/tui-bridge/StudioLineage.js';
import { LLMModeAgent } from '../../../src/harness/agent/LLMModeAgent.js';
import { Status } from '../../../src/types/status.js';
import {
  FileLiminalProductCommandStore,
  type LiminalProductProjection,
} from '../../../src/runtime-core/LiminalProductCommandPort.js';
import { canonicalLockPath } from '../../../src/utils/fileLock.js';

const tmpDirs: string[] = [];

function mkTmp(prefix: string): string {
  const dir = mkdtempSync(path.join(os.tmpdir(), prefix));
  tmpDirs.push(dir);
  return dir;
}

function sha(value: string): string {
  return createHash('sha256').update(value).digest('hex');
}

afterEach(() => {
  while (tmpDirs.length > 0) {
    rmSync(tmpDirs.pop()!, { recursive: true, force: true });
  }
});

describe('Wave 13 operational convergence regressions', () => {
  it('W13-01: SinterCompact matches and archives modern 10-hex-char FailureLogger records', () => {
    const root = mkTmp('w13-failures-');
    const failuresDir = path.join(root, 'failures');
    const fl = new FailureLogger(failuresDir);
    const logged = fl.log({
      model: 'local-model',
      domain: 'p5',
      prompt: 'test',
      error: 'err',
      errorType: 'runtime',
      duration: 10,
    });
    expect(logged.id.split('-')[1]).toHaveLength(10);

    for (let i = 0; i < MAX_FAILURE_RECORDS + 5; i++) {
      const hex = i.toString(16).padStart(10, '0');
      const id = `${1700000000000 + i}-${hex}`;
      writeFileSync(path.join(failuresDir, `${id}.json`), JSON.stringify({ id, error: 'e' }));
    }

    const beforeCount = readdirSync(failuresDir).filter((f) => f.endsWith('.json')).length;
    expect(beforeCount).toBe(MAX_FAILURE_RECORDS + 6);

    const res = runSinterCompact({ root, execute: true, now: new Date() });
    const afterCount = readdirSync(failuresDir).filter((f) => f.endsWith('.json')).length;
    const archivedCount = readdirSync(path.join(failuresDir, 'archive')).filter((f) => f.endsWith('.json')).length;

    expect(afterCount).toBe(MAX_FAILURE_RECORDS);
    expect(archivedCount).toBe(6);
    expect(res.stores.find((s) => s.store === 'failures')?.detail).toBe(
      `${MAX_FAILURE_RECORDS + 6} active records, archive 6; retained bytes included`,
    );
    expect(res.actions).toContain('failures: archived 6 record(s)');
  });

  it('W13-02: SinterCompact refuses symlinked project.sinter and symlinked failures/archive', () => {
    const base = mkTmp('w13-symlink-compact-');
    const outside = path.join(base, 'outside');
    const outsideArchive = path.join(base, 'outside-archive');
    const root = path.join(base, 'sinter');
    mkdirSync(outside, { recursive: true });
    mkdirSync(outsideArchive, { recursive: true });
    mkdirSync(path.join(root, 'failures'), { recursive: true });

    const ext = new EventStore({ projectRoot: outside, dataDir: '.', dbFilename: 'external.sinter' });
    ext.init();
    ext.append('config_change', { k: 'old' });
    const extDb = (ext as unknown as { db: { prepare: (sql: string) => { run: (...args: unknown[]) => unknown } } }).db;
    extDb.prepare('UPDATE events SET timestamp = ?').run('2020-01-01T00:00:00.000Z');
    ext.close();
    symlinkSync(path.join(outside, 'external.sinter'), path.join(root, 'project.sinter'));

    symlinkSync(outsideArchive, path.join(root, 'failures', 'archive'));
    for (let i = 0; i < MAX_FAILURE_RECORDS + 2; i++) {
      const hex = i.toString(16).padStart(10, '0');
      const id = `${1700000000000 + i}-${hex}`;
      writeFileSync(path.join(root, 'failures', `${id}.json`), JSON.stringify({ id, error: 'e' }));
    }

    const res = runSinterCompact({ root, execute: true, now: new Date() });

    const check = new EventStore({ projectRoot: outside, dataDir: '.', dbFilename: 'external.sinter', createDirs: false });
    check.init();
    const countAfter = check.getStats().totalEvents;
    check.close();

    expect(countAfter).toBe(1);
    expect(res.stores.find((s) => s.store === 'event-store')?.detail).toBe(
      'skipped: project.sinter must be a regular non-symlink file',
    );
    expect(res.actions.some((a) => a.startsWith('event-store:'))).toBe(false);
    expect(readdirSync(outsideArchive)).toEqual([]);
    expect(readdirSync(path.join(root, 'failures')).filter((f) => f.endsWith('.json')).length).toBe(
      MAX_FAILURE_RECORDS + 2,
    );
    expect(res.failed.count).toBe(1);
    expect(res.failed.paths).toEqual([path.join(root, 'failures', 'archive')]);
  });

  it('W13-03: StudioLivingLoopExecutor applies local effects before persisting receipt so resume never fakes completion', async () => {
    const dir = mkTmp('w13-living-loop-');
    const receiptRoot = path.join(dir, 'receipts');
    const cycleRoot = path.join(dir, 'cycles');
    const sourceFingerprint = sha('src-fp');
    const ledger = new StudioLineageLedger({ ledgerPath: path.join(dir, 'lineage.jsonl') });
    const { lineageId } = await ledger.start({
      lineageId: 'lin-w13-01',
      sessionId: 'sess-1',
      origin: 'test',
      prompt: 'test',
      domain: 'p5',
    });
    const codeDigest = sha('code');
    const reactionDigest = sha('react');
    await ledger.append(lineageId, {
      stage: 'artifact',
      status: 'observed',
      origin: 'test',
      trust: 'verified-system',
      corroboration: ['a'],
      payload: { codeDigest },
    });
    await ledger.append(lineageId, {
      stage: 'reaction',
      status: 'observed',
      origin: 'test',
      trust: 'verified-system',
      corroboration: ['a'],
      payload: { artifactDigest: codeDigest, lineageId, sourceFingerprint, reactionDigest },
    });
    await ledger.append(lineageId, {
      stage: 'hypothesis',
      status: 'observed',
      origin: 'test',
      trust: 'verified-system',
      corroboration: ['a'],
      payload: { reactionDigest },
    });

    const dq = new DreamQueue({ persistPath: path.join(dir, 'dq.json') });
    dq.enqueue('elite-x-elite', [], 5);

    const origAppend = ledger.append.bind(ledger);
    let failOnce = true;
    ledger.append = async (lid, entry) => {
      if (entry.stage === 'dream' && failOnce) {
        failOnce = false;
        throw new Error('LEDGER_DISK_FULL');
      }
      return origAppend(lid, entry);
    };

    const exec = new StudioLivingLoopExecutor({
      receiptRoot,
      cycleId: 'cycle-w13',
      lineageId,
      sourceFingerprint,
      evidenceClass: 'deterministic-proof',
      boundary: new CanonicalStudioLivingLoopProviderBoundary('deterministic-no-spend'),
      dreamQueue: dq,
      lineageLedger: ledger,
    });
    const conductor = new CortexLivingLoopConductor(new FileCortexCycleStore(cycleRoot));
    const req: LivingLoopRequest = {
      cycleId: 'cycle-w13',
      lineageId,
      sourceFingerprint,
      autonomyLevel: 'assist',
      concurrencyLimit: 1,
      leaseTtlMs: 30_000,
      budgets: { maxActions: 20, maxTokens: 10_000, maxCostUsd: 1, maxWallClockMs: 60_000 },
      prerequisites: {
        dreamReceiptDigest: sha('d1'),
        causalReceiptDigest: sha('c1'),
        domainReceiptDigest: sha('dm1'),
        assimilationReceiptDigest: sha('a1'),
      },
    };

    await expect(conductor.run(req, 'actor-1', exec)).rejects.toThrow('LEDGER_DISK_FULL');
    expect(existsSync(path.join(receiptRoot, 'dream.json'))).toBe(false);
    expect(dq.getTasks('queued')).toHaveLength(1);
    expect(dq.getTasks('completed')).toHaveLength(0);

    const resumed = await conductor.run(req, 'actor-1', exec);
    const dreamEntries = (await ledger.query(lineageId)).records.filter((r) => r.stage === 'dream');
    expect(resumed.state).toBe('stopped');
    expect(resumed.stopReason).toBe('recovery-required');
    expect(resumed.steps.find((s) => s.step === 'dream')?.status).toBe('running');
    expect(dreamEntries).toHaveLength(0);
    expect(dq.getTasks('queued')).toHaveLength(1);
    expect(dq.getTasks('completed')).toHaveLength(0);
  });

  it('W13-04: LLMModeAgent tracks writeFile backups and created files for rollback and maxSteps suspension', async () => {
    const tmp = mkTmp('w13-agent-wf-');
    const origCwd = process.cwd();
    const backupDir = path.join(os.tmpdir(), 'sinter-harness-backups');
    const before = new Set(existsSync(backupDir) ? readdirSync(backupDir) : []);
    const mockLlm = {
      getConfig: () => ({ model: 'm', provider: 't', baseUrl: 'http://localhost' }),
      getHarnessExecutorProjection: () => ({ provider: 't', model: 'm', resolvedModel: 'm' }),
      resolveModel: async () => 'm',
    };
    try {
      mkdirSync(path.join(tmp, 'src'), { recursive: true });
      const target = path.join(tmp, 'src', 'target.ts');
      const created = path.join(tmp, 'src', 'created.ts');
      writeFileSync(target, 'export const x = 1;\n');
      process.chdir(tmp);

      // 1. Overwrite + failed runBuild rolls back even if createBackup: false was passed.
      const a1 = new LLMModeAgent(mockLlm as never);
      let s1Step = 0;
      (a1 as unknown as { getLLMPlan: () => Promise<unknown> }).getLLMPlan = async () => {
        s1Step += 1;
        if (s1Step === 1) {
          return {
            thought: 'overwrite',
            tool: 'writeFile',
            params: { path: target, content: 'export const x = BROKEN;\n', createBackup: false },
            expectedResult: 'ok',
          };
        }
        return s1Step === 2 ? { thought: 'build', tool: 'runBuild', params: {}, expectedResult: 'ok' } : null;
      };
      (a1 as unknown as { attemptErrorRecovery: () => Promise<boolean> }).attemptErrorRecovery = async () => false;
      const origExec1 = (a1 as unknown as { executeTool: (tc: { tool: string }) => Promise<unknown> }).executeTool.bind(a1);
      (a1 as unknown as { executeTool: (tc: { tool: string }) => Promise<unknown> }).executeTool = async (tc) =>
        tc.tool === 'runBuild' ? { success: false, error: 'TS error' } : origExec1(tc);

      const s1 = await a1.executeTask({ id: 't-wf-build', title: 'T', description: 'Fix target.ts', approved: true, maxSteps: 5 });
      expect(s1.status).toBe(Status.ROLLED_BACK);
      expect(s1.backups).toHaveLength(1);
      expect(readFileSync(target, 'utf8')).toBe('export const x = 1;\n');

      // 2. Brand-new file + failed runBuild removes the newly created file.
      const a2 = new LLMModeAgent(mockLlm as never);
      let s2Step = 0;
      (a2 as unknown as { getLLMPlan: () => Promise<unknown> }).getLLMPlan = async () => {
        s2Step += 1;
        if (s2Step === 1) {
          return {
            thought: 'create',
            tool: 'writeFile',
            params: { path: created, content: 'export const y = 2;\n' },
            expectedResult: 'ok',
          };
        }
        return s2Step === 2 ? { thought: 'build', tool: 'runBuild', params: {}, expectedResult: 'ok' } : null;
      };
      (a2 as unknown as { attemptErrorRecovery: () => Promise<boolean> }).attemptErrorRecovery = async () => false;
      const origExec2 = (a2 as unknown as { executeTool: (tc: { tool: string }) => Promise<unknown> }).executeTool.bind(a2);
      (a2 as unknown as { executeTool: (tc: { tool: string }) => Promise<unknown> }).executeTool = async (tc) =>
        tc.tool === 'runBuild' ? { success: false, error: 'TS error' } : origExec2(tc);

      const s2 = await a2.executeTask({ id: 't-wf-new-build', title: 'T', description: 'Create created.ts', approved: true, maxSteps: 5 });
      expect(s2.status).toBe(Status.ROLLED_BACK);
      expect(s2.createdFiles?.size).toBe(1);
      expect(existsSync(created)).toBe(false);

      // 3. Overwrite hitting maxSteps suspends instead of returning bounded-no-change success.
      const a3 = new LLMModeAgent(mockLlm as never);
      (a3 as unknown as { getLLMPlan: () => Promise<unknown> }).getLLMPlan = async () => ({
        thought: 'overwrite',
        tool: 'writeFile',
        params: { path: target, content: 'export const x = MUTATED;\n' },
        expectedResult: 'ok',
      });
      const s3 = await a3.executeTask({ id: 't-wf-max', title: 'T', description: 'Fix target.ts', approved: true, maxSteps: 1 });
      expect(s3.status).toBe(Status.SUSPENDED);
      expect(s3.exitReason).toBeUndefined();
      expect(s3.backups).toHaveLength(1);

      // Clear s3's suspended run-state so s4 runs in a clean workspace rather than hitting foreign-run-state refusal.
      rmSync(path.join(tmp, '.omx'), { recursive: true, force: true });

      // 4. New file hitting maxSteps suspends instead of returning bounded-no-change success.
      const a4 = new LLMModeAgent(mockLlm as never);
      (a4 as unknown as { getLLMPlan: () => Promise<unknown> }).getLLMPlan = async () => ({
        thought: 'create',
        tool: 'writeFile',
        params: { path: created, content: 'export const y = 3;\n' },
        expectedResult: 'ok',
      });
      const s4 = await a4.executeTask({ id: 't-wf-new-max', title: 'T', description: 'Create created.ts', approved: true, maxSteps: 1 });
      expect(s4.status).toBe(Status.SUSPENDED);
      expect(s4.exitReason).toBeUndefined();
      expect(s4.createdFiles?.size).toBe(1);
    } finally {
      process.chdir(origCwd);
      if (existsSync(backupDir)) {
        for (const f of readdirSync(backupDir)) {
          if (!before.has(f)) rmSync(path.join(backupDir, f), { force: true });
        }
      }
    }
  });

  it('W13-05: canonicalLockPath and FileLiminalProductCommandStore serialize symlinked .lease and .leases paths', async () => {
    const tmp = mkTmp('w13-product-lease-');
    const realFile = path.join(tmp, 'projections-real.json');
    const aliasFile = path.join(tmp, 'projections-alias.json');
    writeFileSync(realFile, '{}\n');
    symlinkSync(realFile, aliasFile);

    expect(canonicalLockPath(`${aliasFile}.lease`)).toBe(canonicalLockPath(`${realFile}.lease`));
    expect(canonicalLockPath(path.join(`${aliasFile}.leases`, 'abc.lease'))).toBe(
      canonicalLockPath(path.join(`${realFile}.leases`, 'abc.lease')),
    );

    const sReal = new FileLiminalProductCommandStore(realFile);
    const sAlias = new FileLiminalProductCommandStore(aliasFile);

    let active = 0;
    let overlap = false;
    await Promise.all([
      sReal.withLease('same-key', async () => {
        active += 1;
        if (active > 1) overlap = true;
        await new Promise((r) => setTimeout(r, 80));
        active -= 1;
      }),
      sAlias.withLease('same-key', async () => {
        active += 1;
        if (active > 1) overlap = true;
        await new Promise((r) => setTimeout(r, 80));
        active -= 1;
      }),
    ]);
    expect(overlap).toBe(false);

    let roundsWithLostWrite = 0;
    for (let i = 0; i < 10; i++) {
      await Promise.all([
        sReal.write(`k-real-${i}`, { id: `r-${i}` } as unknown as LiminalProductProjection),
        sAlias.write(`k-alias-${i}`, { id: `a-${i}` } as unknown as LiminalProductProjection),
      ]);
      const parsed = JSON.parse(readFileSync(realFile, 'utf8')) as Record<string, unknown>;
      if (!parsed[`k-real-${i}`] || !parsed[`k-alias-${i}`]) roundsWithLostWrite += 1;
    }

    const finalKeys = Object.keys(JSON.parse(readFileSync(realFile, 'utf8')) as Record<string, unknown>).length;
    const aliasLeaseDirs = readdirSync(tmp).filter((f) => f.includes('projections-alias.json.lease'));

    expect(roundsWithLostWrite).toBe(0);
    expect(finalKeys).toBe(20);
    expect(aliasLeaseDirs).toEqual([]);
  });
});
