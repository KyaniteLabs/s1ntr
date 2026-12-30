import { describe, expect, it, afterEach } from 'vitest';
import {
  existsSync, lstatSync, mkdirSync, mkdtempSync, readFileSync,
  readdirSync, realpathSync, rmSync, symlinkSync, utimesSync, writeFileSync,
} from 'node:fs';
import { createServer } from 'node:http';
import { spawn } from 'node:child_process';
import { createHash, randomUUID } from 'node:crypto';
import os from 'node:os';
import path from 'node:path';

import { canonicalLockPath, canonicalStorePath, withFileLock, withFileLockSync } from '../../../src/utils/fileLock.js';
import { writeFileAtomic, writeFileAtomicSync } from '../../../src/utils/atomicWrite.js';
import { runCampaignCliOwnerDecision, runCampaignCliContinuation } from '../../../src/cli/CampaignCli.js';
import { fetchValidated } from '../../../src/security/UrlValidator.js';
import { fetchPinnedRuntimeAsset } from '../../../src/utils/vendorAssets.js';
import { OwnerReactionCausality } from '../../../src/runtime-core/OwnerReactionCausality.js';
import { HarnessMemory } from '../../../src/harness/HarnessMemory.js';
import { DreamQueue } from '../../../src/dreaming/DreamQueue.js';
import { PromptOrgan } from '../../../src/atelier/PromptOrgan.js';
import { EloTable } from '../../../src/atelier/EloTable.js';
import { mutatePolicyManifest } from '../../../src/release/PolicyManifestStore.js';
import { LLMModeAgent } from '../../../src/harness/agent/LLMModeAgent.js';
import { readRunState, saveRunState, SemanticBoundary } from '../../../src/harness/RunStateStore.js';
import { eventBus, EventTypes } from '../../../src/core/EventBus.js';
import { createBackup } from '../../../src/harness/tools/backup.js';
import { ThompsonSampler } from '../../../src/intuition/ThompsonSampler.js';
import { IntuitionEngine } from '../../../src/intuition/IntuitionEngine.js';
import { FitnessCombiner } from '../../../src/evolution/FitnessCombiner.js';
import { LessonBandit } from '../../../src/atelier/LessonBandit.js';
import { SoupStateManager } from '../../../src/compost/SoupStateManager.js';
import { createCreativeJudgmentProfile, scoreCreativeJudgment } from '../../../src/learning/CreativeJudgmentCalibration.js';
import { StudioLineageLedger } from '../../../src/tui-bridge/StudioLineage.js';
import { DomainIncubatorStore, recommendDomainIncubation } from '../../../src/runtime-core/DomainIncubator.js';
import { EpisodicMemory } from '../../../src/brain/archive/EpisodicMemory.js';
import { runSinterCompact } from '../../../src/cli/SinterCompact.js';
import { readEnvelope, appendProofStep } from '../../../src/harness/CompoundRunEnvelope.js';
import { ThinkingRepository } from '../../../src/harness/ThinkingSeparation.js';
import { ToolTelemetry } from '../../../src/harness/tools/ToolTelemetry.js';
import { CanonicalStudioLivingLoopProviderBoundary, StudioLivingLoopExecutor } from '../../../src/cortex/StudioLivingLoopExecutor.js';
import { exportSinterRoleDatasets } from '../../../src/learning/SinterRoleDatasetExporter.js';
import { prepareEvaluatorDataset } from '../../../src/learning/SinterEvaluatorDatasetPreparer.js';
import { runEvaluatorBaseline } from '../../../src/learning/SinterEvaluatorBaseline.js';
import { buildEvaluatorGrowthQueue } from '../../../src/learning/SinterEvaluatorGrowthQueue.js';
import { materializeEvaluatorGrowth } from '../../../src/learning/SinterEvaluatorGrowthMaterializer.js';
import { Status } from '../../../src/types/status.js';
import { Domain } from '../../../src/types/domains.js';

const tmpDirs: string[] = [];
function mkTmp(prefix: string): string {
  const d = mkdtempSync(path.join(os.tmpdir(), prefix));
  tmpDirs.push(d);
  return d;
}

const sha = (s: string) => createHash('sha256').update(s).digest('hex');

afterEach(() => {
  while (tmpDirs.length > 0) {
    const d = tmpDirs.pop()!;
    rmSync(d, { recursive: true, force: true });
  }
});

describe('Wave 10 hardcore audit regressions', () => {
  it('W10-01 & Prediction #4: fileLock stays fail-closed on missing parent while canonicalizing symlink loops and allowing cross-symlink dirs', async () => {
    const dir = mkTmp('w10-lock-');
    await expect(withFileLock(path.join(dir, 'absent', 'a.lock'), async () => 1))
      .rejects.toThrow(/ENOENT/);
    expect(() => withFileLockSync(path.join(dir, 'absent', 'b.lock'), () => 1))
      .toThrow(/ENOENT/);
    expect(existsSync(path.join(dir, 'absent'))).toBe(false);

    const realDir = realpathSync(dir);
    const loopA = path.join(realDir, 'loopA');
    const loopB = path.join(realDir, 'loopB');
    symlinkSync(loopB, loopA);
    symlinkSync(loopA, loopB);
    const viaRaw = path.join('/var', path.relative('/private/var', loopA));
    if (existsSync('/private/var') && realDir.startsWith('/private/var/')) {
      expect(canonicalStorePath(viaRaw)).toBe(canonicalStorePath(loopA));
    } else {
      expect(canonicalStorePath(loopA)).toBe(path.join(realDir, 'loopA'));
    }
    await expect(writeFileAtomic(loopA, '{}')).rejects.toMatchObject({ code: 'ELOOP' });
    expect(lstatSync(loopA).isSymbolicLink()).toBe(true);

    const danglingDir = path.join(dir, 'newsub', 'target.json');
    const alias = path.join(dir, 'alias.json');
    symlinkSync(danglingDir, alias);
    expect(await withFileLock(`${alias}.lock`, async () => 'ok')).toBe('ok');
    expect(existsSync(path.join(dir, 'newsub'))).toBe(true);
    await writeFileAtomic(alias, '{"ok":true}');
    expect(lstatSync(alias).isSymbolicLink()).toBe(true);
    expect(readFileSync(danglingDir, 'utf8')).toBe('{"ok":true}');
  });

  it('W10-02: CampaignCli rejects HTTP 200 stalled/malformed JSON bodies instead of returning undefined', async () => {
    const server = createServer((req, res) => {
      res.writeHead(200, { 'Content-Type': 'application/json' });
      if (req.url?.includes('/continuation')) {
        res.end('{"incomplete":');
      } else {
        res.end('{"bad": [1,2');
      }
    });
    await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
    try {
      const port = (server.address() as { port: number }).port;
      const base = `http://127.0.0.1:${port}`;
      await expect(runCampaignCliOwnerDecision({
        bridgeUrl: base, ownerCredential: 'tok', sessionId: 's1', campaignRunId: 'c1', briefId: 'b1',
      })).rejects.toThrow();
      await expect(runCampaignCliContinuation({
        bridgeUrl: base, ownerCredential: 'tok', sessionId: 's1', campaignRunId: 'c1',
      })).rejects.toThrow();
    } finally {
      await new Promise<void>((r) => server.close(() => r()));
    }
  });

  it('W10-03: UrlValidator pinnedFetch enforces total wall-clock timeout on stalls/tricklers and skips stalled 302 bodies', async () => {
    const trickleTimers = new Set<NodeJS.Timeout>();
    const openResponses = new Set<import('node:http').ServerResponse>();
    const server = createServer((req, res) => {
      openResponses.add(res);
      res.on('close', () => openResponses.delete(res));
      if (req.url === '/stall') {
        res.writeHead(200, { 'Content-Type': 'text/plain' });
        res.flushHeaders();
      } else if (req.url === '/trickle') {
        res.writeHead(200, { 'Content-Type': 'text/plain' });
        res.write('x');
        const t = setInterval(() => {
          if (res.writableEnded || res.destroyed) { clearInterval(t); trickleTimers.delete(t); return; }
          res.write('x');
        }, 40);
        trickleTimers.add(t);
      } else if (req.url === '/redir') {
        res.writeHead(302, { Location: '/ok' });
        res.flushHeaders();
      } else {
        res.writeHead(200, { 'Content-Type': 'text/plain' });
        res.end('ok');
      }
    });
    await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
    try {
      const port = (server.address() as { port: number }).port;
      const base = `http://127.0.0.1:${port}`;
      const t0 = Date.now();
      await expect(fetchValidated(`${base}/stall`, { allowLocalhost: true, timeoutMs: 120 }))
        .rejects.toThrow(/timed out/i);
      expect(Date.now() - t0).toBeLessThan(1500);

      const t1 = Date.now();
      await expect(fetchValidated(`${base}/trickle`, { allowLocalhost: true, timeoutMs: 150 }))
        .rejects.toThrow(/timed out/i);
      expect(Date.now() - t1).toBeLessThan(1500);

      const t2 = Date.now();
      const res = await fetchValidated(`${base}/redir`, { allowLocalhost: true, timeoutMs: 500 });
      expect(res.status).toBe(200);
      expect(await res.text()).toBe('ok');
      expect(Date.now() - t2).toBeLessThan(1000);
    } finally {
      for (const t of trickleTimers) clearInterval(t);
      for (const r of openResponses) r.destroy();
      await new Promise<void>((r) => server.close(() => r()));
    }
  });

  it('W10-19: vendorAssets.fetchPinnedRuntimeAsset cancels chunked response streams over 10 MB', async () => {
    let bytesSent = 0;
    const chunk = Buffer.alloc(512 * 1024, 65);
    const body = new ReadableStream<Uint8Array>({
      pull(controller) {
        if (bytesSent >= 20 * 1024 * 1024) {
          controller.close();
          return;
        }
        bytesSent += chunk.byteLength;
        controller.enqueue(chunk);
      },
    });
    const fakeFetch = (async () => new Response(body, { status: 200 })) as unknown as typeof fetch;
    await expect(fetchPinnedRuntimeAsset('/vendor/gsap/3.15.0/gsap.min.js', fakeFetch))
      .rejects.toThrow(/exceeds/);
    expect(bytesSent).toBeLessThan(12 * 1024 * 1024);
  });

  it('W10-04: OwnerReactionCausality prevents 2-process eventId replay bypass under lock', async () => {
    const dir = mkTmp('w10-owner-');
    const file = path.join(dir, 'owner.json');
    const c = new OwnerReactionCausality({ persistPath: file });
    const session = c.openSession('sess-1');
    const art = c.bindArtifact({
      ownerSessionId: 'sess-1',
      nonce: session.nonce,
      artifactId: 'art-1',
      lineageId: 'lin-1',
      artifactDigest: sha('a'),
      sourceFingerprint: sha('s'),
      revision: 1,
    });
    const moduleUrl = new URL('../../../src/runtime-core/OwnerReactionCausality.ts', import.meta.url).href;
    const nowIso = new Date().toISOString();
    const runWorker = () => new Promise<{ code: number; out: string }>((resolve) => {
      const child = spawn(process.execPath, [
        '--import', 'tsx', '-e',
        `import { OwnerReactionCausality } from ${JSON.stringify(moduleUrl)};
         const x = new OwnerReactionCausality({ persistPath: ${JSON.stringify(file)} });
         try {
           const r = x.record({ ownerSessionId: 'sess-1', nonce: ${JSON.stringify(session.nonce)}, artifactId: ${JSON.stringify(art.artifactId)}, action: 'pin', source: 'cli', eventId: 'evt-dup', occurredAt: ${JSON.stringify(nowIso)} });
           console.log('OK:' + r.reactionDigest);
         } catch (e) { console.log('ERR:' + e.message); process.exitCode = 2; }`,
      ]);
      let out = '';
      child.stdout.on('data', (d) => { out += String(d); });
      child.stderr.on('data', (d) => { out += String(d); });
      child.on('close', (code) => resolve({ code: code ?? 1, out }));
    });
    const [r1, r2] = await Promise.all([runWorker(), runWorker()]);
    const okCount = [r1, r2].filter((r) => r.code === 0 && r.out.includes('OK:')).length;
    const errCount = [r1, r2].filter((r) => r.code === 2 && r.out.includes('REPLAYED_EVENT')).length;
    expect(okCount).toBe(1);
    expect(errCount).toBe(1);
  });

  it('W10-05: HarnessMemory repeated saves do not double pattern occurrences', async () => {
    const dir = mkTmp('w10-hm-');
    const hm = new HarnessMemory(dir);
    await hm.initialize();
    hm.recordPatternOccurrence('syntax-err', 'p5');
    for (let i = 0; i < 4; i++) {
      const res = await hm.save();
      expect(res.isOk()).toBe(true);
    }
    const pattern = hm.getPatternHistory().find((p) => p.patternName === 'syntax-err');
    expect(pattern?.occurrences).toBe(1);
    hm.recordPatternOccurrence('syntax-err', 'p5');
    expect((await hm.save()).isOk()).toBe(true);
    expect((await hm.save()).isOk()).toBe(true);
    expect(hm.getPatternHistory().find((p) => p.patternName === 'syntax-err')?.occurrences).toBe(2);
    await hm.shutdown();
  });

  it('W10-06 & Prediction #5: canonicalLockPath + symlink-preserving atomicWrite unify aliased stores', async () => {
    const dir = mkTmp('w10-sym-');
    const real = path.join(dir, 'real.json');
    const alias = path.join(dir, 'alias.json');
    writeFileSync(real, '{}');
    symlinkSync(real, alias);
    expect(canonicalLockPath(`${alias}.lock`)).toBe(`${canonicalStorePath(real)}.lock`);

    const release = await (await import('../../../src/utils/fileLock.js')).acquireFileLock(`${canonicalStorePath(real)}.lock`);
    try {
      await expect(withFileLock(`${alias}.lock`, async () => 'bypass', { timeoutMs: 80 }))
        .rejects.toThrow(/FILE_LOCK_TIMEOUT/);
    } finally {
      await release();
    }

    const organCwd = path.join(dir, 'organ-cwd');
    const organStateReal = path.join(dir, 'organ-real.json');
    const organStateDir = path.join(organCwd, '.sinter');
    mkdirSync(organStateDir, { recursive: true });
    const organAlias = path.join(organStateDir, 'prompt-organ.json');
    symlinkSync(organStateReal, organAlias);
    const organ = new PromptOrgan(organCwd);
    organ.recordOutcome({ text: 'test', domain: Domain.P5, source: 'combinatorial', components: {}, createdAt: new Date().toISOString() }, 0.8);
    expect(lstatSync(organAlias).isSymbolicLink()).toBe(true);

    const eloReal = path.join(dir, 'elo.json');
    const eloAlias = path.join(dir, 'elo-alias.json');
    symlinkSync(eloReal, eloAlias);
    const elo = new EloTable(eloAlias);
    elo.record('a', 'b', 1);
    expect(lstatSync(eloAlias).isSymbolicLink()).toBe(true);

    const polReal = path.join(dir, 'policy.json');
    const polAlias = path.join(dir, 'policy-alias.json');
    symlinkSync(polReal, polAlias);
    await mutatePolicyManifest((m) => ({ ...m }), polAlias);
    expect(lstatSync(polAlias).isSymbolicLink()).toBe(true);

    const dqReal = path.join(dir, 'dq-real.json');
    const dqAlias = path.join(dir, 'dq-alias.json');
    symlinkSync(dqReal, dqAlias);
    new DreamQueue({ persistPath: dqAlias }).enqueue('elite-x-elite', [], 1);
    expect(lstatSync(dqAlias).isSymbolicLink()).toBe(true);
    expect(existsSync(dqReal)).toBe(true);

    const syncReal = path.join(dir, 'sync.json');
    const syncAlias = path.join(dir, 'sync-alias.json');
    writeFileSync(syncReal, 'v1');
    symlinkSync(syncReal, syncAlias);
    writeFileAtomicSync(syncAlias, 'v2');
    expect(lstatSync(syncAlias).isSymbolicLink()).toBe(true);
    expect(readFileSync(syncReal, 'utf8')).toBe('v2');
  });

  it('W10-07: DreamQueue canonicalizes queueScope across /var and /private/var aliases', () => {
    const dir = mkTmp('w10-dq-');
    const realFile = path.join(realpathSync(dir), 'queue.json');
    const varAlias = realFile.startsWith('/private/var/') ? realFile.replace(/^\/private/, '') : realFile;
    const q1 = new DreamQueue({ persistPath: varAlias });
    q1.enqueue('elite-x-elite', [], 10);
    const first = q1.dequeue('artifact');
    expect(first?.status).toBe('running');
    const q2 = new DreamQueue({ persistPath: realFile });
    const second = q2.dequeue('artifact');
    expect(second).toBeUndefined();
  });

  it('W10-08, W10-09, W10-10: LLMModeAgent fails closed on authority throw, preserves foreign run-state, and rolls back before PROCESS_END', async () => {
    const dir = mkTmp('w10-agent-');
    const origCwd = process.cwd();
    mkdirSync(path.join(dir, 'src'), { recursive: true });
    const relTarget = path.join('src', 'sample.ts');
    const targetFile = path.join(dir, relTarget);
    writeFileSync(targetFile, 'export const v = 1;\n');
    const mockLlm = {
      getConfig: () => ({ model: 'test-model', provider: 'test', baseUrl: 'http://localhost' }),
      getHarnessExecutorProjection: () => ({ provider: 'test', model: 'test-model', resolvedModel: 'test-model' }),
      resolveModel: async () => 'test-model',
    } as never;
    process.chdir(dir);
    try {
      const a1 = new LLMModeAgent(mockLlm);
      (a1 as unknown as { authorizeToolCall: () => Promise<never> }).authorizeToolCall = async () => {
        throw new Error('AUTHORITY_DOWN');
      };
      const s1 = await a1.executeTask({
        id: 't-auth-throw', title: 'Auth throw', description: 'desc', approved: true, maxSteps: 2,
        workingSet: [targetFile], primaryFiles: [targetFile],
      });
      expect(s1.status).toBe(Status.FAILED);
      expect(s1.lastPlanError).toContain('AUTHORITY_DOWN');

      await saveRunState({
        runId: 'run-a', taskId: 'task-A-suspended', taskTitle: 'A', taskDescription: 'A',
        status: Status.SUSPENDED, phase: SemanticBoundary.INTERRUPTED, stepsCompleted: 1, maxSteps: 5,
        continueUntilDone: false, startedAt: new Date().toISOString(), suspendedAt: new Date().toISOString(),
        exploredPaths: [], progressSummary: 'p', hadMutations: false, mutationApplied: false, mutatedFiles: [],
      }, dir);
      const a2 = new LLMModeAgent(mockLlm);
      (a2 as unknown as { getLLMPlan: () => Promise<{ thought: string; tool: string; params: Record<string, unknown>; expectedResult: string }> }).getLLMPlan = async () => ({
        thought: 'done', tool: 'complete', params: {}, expectedResult: 'ok',
      });
      const s2 = await a2.executeTask({
        id: 'task-B-unrelated', title: 'B', description: 'B', approved: true, maxSteps: 2,
      });
      expect(s2.status).toBe(Status.SUCCESS);
      expect((await readRunState(dir))?.taskId).toBe('task-A-suspended');

      const bk = await createBackup(relTarget);
      expect(bk.success).toBe(true);
      const backupFile = bk.backupPath!;
      writeFileSync(targetFile, 'export const v = 2;\n');
      await saveRunState({
        runId: 'run-c', taskId: 'task-C-resume', taskTitle: 'C', taskDescription: 'C',
        status: Status.SUSPENDED, phase: SemanticBoundary.MUTATION_APPLIED, stepsCompleted: 1, maxSteps: 5,
        continueUntilDone: false, startedAt: new Date().toISOString(), suspendedAt: new Date().toISOString(),
        exploredPaths: [], progressSummary: 'p', hadMutations: true, mutationApplied: true, mutatedFiles: [targetFile],
      }, dir);
      let seenContentOnEnd = '';
      let seenRunStateOnEnd: unknown = 'unset';
      const onBusEvent = (ev: { type: string }) => {
        if (ev.type !== EventTypes.PROCESS_END) return;
        seenContentOnEnd = readFileSync(targetFile, 'utf8');
        seenRunStateOnEnd = existsSync(path.join(dir, '.omx', 'run-state.json'))
          ? readFileSync(path.join(dir, '.omx', 'run-state.json'), 'utf8')
          : '';
      };
      eventBus.onEvent(onBusEvent);
      try {
        const a3 = new LLMModeAgent(mockLlm);
        (a3 as unknown as { getLLMPlan: (s: { backups: string[]; backupOriginals?: Record<string, string> }) => Promise<never> }).getLLMPlan = async (s) => {
          s.backups.push(backupFile);
          s.backupOriginals = { [backupFile]: targetFile };
          throw new Error('boom');
        };
        const s3 = await a3.executeTask({
          id: 'task-C-resume', title: 'C', description: 'C', approved: true, maxSteps: 5,
        });
        expect(s3.status).toBe(Status.ROLLED_BACK);
        expect(seenContentOnEnd).toBe('export const v = 1;\n');
        expect(seenRunStateOnEnd).toBe('');
      } finally {
        eventBus.offEvent(onBusEvent);
        rmSync(backupFile, { force: true });
      }
    } finally {
      process.chdir(origCwd);
    }
  });

  it('W10-11 & blind spot: rejects NaN scores/weights and non-positive Beta priors across updaters', async () => {
    const ts = new ThompsonSampler();
    expect(() => ts.update('p5::m', Number.NaN)).toThrow(RangeError);
    expect(() => ts.deserialize({ version: 1, updatedAt: '', arms: [{ key: 'k', alpha: 0, beta: 1, pulls: 1, totalReward: 0 }] }))
      .toThrow(RangeError);

    const dir = mkTmp('w10-math-');
    const iePath = path.join(dir, 'ie.json');
    const ie = new IntuitionEngine();
    expect(() => ie.recordOutcome('x', 'p5', Number.NaN, 'm1', 's1')).toThrow(RangeError);
    const validIePath = path.join(dir, 'ie-valid.json');
    writeFileSync(validIePath, JSON.stringify({
      version: 1,
      thompson: { version: 1, updatedAt: '', arms: [{ key: 'p5::m1', alpha: 1, beta: 1, pulls: 5, totalReward: 2 }] },
      cache: { entries: [] },
      consolidator: { patterns: [] },
      worldModel: { observations: [] },
      proceduralTier: { routines: [] },
      updatedAt: '2026-12-30T00:00:00.000Z',
    }));
    expect(await ie.load(validIePath)).toBe(true);
    expect(readdirSync(dir).filter((f) => f.startsWith('ie-valid.json.corrupt-'))).toEqual([]);

    writeFileSync(iePath, JSON.stringify({
      version: 1,
      thompson: { version: 1, updatedAt: '', arms: [{ key: 'p5::m1', alpha: 0, beta: 0, pulls: 5, totalReward: 2 }] },
      cache: { entries: [] },
      consolidator: { patterns: [] },
      worldModel: { observations: [] },
      proceduralTier: { routines: [] },
      updatedAt: '2026-12-30T00:00:00.000Z',
    }));
    expect(await ie.load(iePath)).toBe(false);
    expect(readdirSync(dir).filter((f) => f.startsWith('ie.json.corrupt-')).length).toBe(1);

    expect(() => new FitnessCombiner({ novelty: Number.NaN })).toThrow(RangeError);
    const fc = new FitnessCombiner();
    expect(() => fc.calculate({ novelty: Number.NaN, quality: 0.5, technical: 0.5, diversity: 0.5, engagement: 0 }))
      .toThrow(RangeError);

    const lbPath = path.join(dir, 'lb.json');
    writeFileSync(lbPath, JSON.stringify({
      posteriors: [{ id: 'l1', a: 0, b: 0, outcomes: 2, recent: [true, false], updatedAt: '' }],
      history: [],
    }));
    const lb = new LessonBandit(lbPath);
    expect(lb.credibility('l1')).toBeGreaterThan(-1);
    expect(readdirSync(dir).some((f) => f.startsWith('lb.json.corrupt-'))).toBe(true);

    const sm = new SoupStateManager(path.join(dir, 'soup.json'));
    expect(() => sm.updateHeatmap({ generation: 0, totalSeedsPromoted: 0, population: [], domainHeatmap: {} }, 'p5', 'svg', Number.NaN))
      .toThrow(RangeError);

    const prof = createCreativeJudgmentProfile();
    expect(() => scoreCreativeJudgment({
      cohesion: Number.NaN, structuralDepth: 0.5, spatialEmbodiment: 0.5, materiality: 0.5,
      motionPurpose: 0.5, composition: 0.5, palette: 0.5, finish: 0.5,
    }, prof)).toThrow(RangeError);
  });

  it('W10-12 & Prediction #2: StudioLineageLedger and DomainIncubatorStore serialize 2-process concurrency', async () => {
    const dir = mkTmp('w10-race-');
    const ledgerFile = path.join(dir, 'studio-lineage.jsonl');
    const ledger = new StudioLineageLedger({ ledgerPath: ledgerFile });
    await ledger.start({ lineageId: 'lin-1', sessionId: 'sess-1', origin: 'test', payload: {} });
    const linMod = new URL('../../../src/tui-bridge/StudioLineage.ts', import.meta.url).href;
    const spawnAppend = (idx: number) => new Promise<number>((resolve) => {
      const ch = spawn(process.execPath, [
        '--import', 'tsx', '-e',
        `import { StudioLineageLedger } from ${JSON.stringify(linMod)};
         const l = new StudioLineageLedger({ ledgerPath: ${JSON.stringify(ledgerFile)} });
         await l.append('lin-1', { stage: 'artifact', status: 'observed', origin: 'w${idx}', trust: 'verified-system', payload: { idx: ${idx} } });`,
      ]);
      ch.on('close', (c) => resolve(c ?? 1));
    });
    expect(await Promise.all([spawnAppend(1), spawnAppend(2)])).toEqual([0, 0]);
    const trace = await ledger.query('lin-1');
    expect(trace.records.map((r) => r.sequence)).toEqual([1, 2, 3]);

    const incRoot = path.join(dir, 'inc');
    const rec = recommendDomainIncubation({
      slug: 'kinetic-cloth',
      displayName: 'Kinetic Cloth',
      kind: 'domain',
      rationale: 'R'.repeat(64 * 1024),
      ownerConfirmed: true,
      signals: (['creative', 'evaluation', 'consolidation', 'causal'] as const).map((kind, i) => ({
        id: `s${i + 1}`, kind, capabilityKey: 'kinetic-cloth', claim: `needed-${kind}`, evidenceRef: `ref-${i + 1}`, lineageId: 'lin-1',
      })),
      specification: { routing: ['r'], generation: ['g'], evaluation: ['e'], persistence: ['p'], documentation: ['d'], rejectionTests: ['t1', 't2'] },
    });
    const store = new DomainIncubatorStore(incRoot);
    const [g1, g2] = await Promise.all([store.getOrCreate(rec), store.getOrCreate(rec)]);
    expect([g1.created, g2.created].filter(Boolean).length).toBe(1);
  });

  it('W10-13..W10-18, Prediction #3 & W10-20: strict schemas, live-PID tmp safety, and atomic dataset exports', async () => {
    const dir = mkTmp('w10-schemas-');
    // W10-13
    const epFile = path.join(dir, 'episodic.json');
    writeFileSync(epFile, '{"episodes":[null],"conversations":[],"generations":[]}');
    const em = new EpisodicMemory();
    await expect(em.save(epFile)).rejects.toThrow(/UNQUARANTINED_CORRUPT_STATE/);

    // W10-14 & Prediction #3
    const compactRoot = path.join(dir, 'sinter');
    mkdirSync(path.join(compactRoot, 'memory'), { recursive: true });
    const hmFile = path.join(compactRoot, 'memory', 'harness-memory.json');
    writeFileSync(hmFile, '{"version":2,"episodes":[42,"str"],"tasks":[],"adaptations":[],"patterns":[],"stats":{}}');
    const liveTmp = path.join(compactRoot, `state.json.tmp-${process.pid}-${randomUUID()}`);
    writeFileSync(liveTmp, 'in-flight');
    const staleTmp = path.join(compactRoot, `stale.json.tmp-999999-${randomUUID()}`);
    writeFileSync(staleTmp, 'old');
    const old = new Date(Date.now() - 10 * 60 * 1000);
    utimesSync(staleTmp, old, old);
    const cr = runSinterCompact({ root: compactRoot, execute: true });
    expect(cr.failed.count).toBe(2);
    expect(JSON.parse(readFileSync(hmFile, 'utf8')).episodes).toEqual([42, 'str']);
    expect(existsSync(liveTmp)).toBe(true);
    expect(existsSync(staleTmp)).toBe(false);

    // W10-15
    const envFile = path.join(dir, 'env.json');
    writeFileSync(envFile, '{"taskId":"t1","runId":"r1","attemptId":"a1","outcome":"ok","seat":{"resolvedModel":"m"},"proofChain":{"steps":[]}}');
    expect(readEnvelope(envFile)).toBeNull();
    expect(readdirSync(dir).some((f) => f.startsWith('env.json.corrupt-'))).toBe(true);
    expect(typeof appendProofStep).toBe('function');

    // W10-16
    const thinkDir = path.join(dir, 'think', 'harness');
    mkdirSync(thinkDir, { recursive: true });
    writeFileSync(path.join(thinkDir, 'bad.json'), '{"insights":["no-ts"]}');
    writeFileSync(path.join(thinkDir, 'good.json'), '{"timestamp":"2026-12-30T00:00:00.000Z","insights":["ok"],"actionItems":["act"]}');
    const tr = new ThinkingRepository(path.join(dir, 'think'));
    expect(tr.getRecentInsights('harness', 10)).toEqual([{ insight: 'ok', actionItem: 'act', timestamp: '2026-12-30T00:00:00.000Z' }]);

    // W10-17
    const tt = new ToolTelemetry('sess-1', path.join(dir, 'tt'));
    mkdirSync(path.join(dir, 'tt'), { recursive: true });
    writeFileSync(path.join(dir, 'tt', 'bad.json'), '{"sessionId":"sess-1"}');
    writeFileSync(path.join(dir, 'tt', 'good.json'), JSON.stringify({
      sessionId: 'sess-1', tool: 'readFile', success: true, duration: 10, retryCount: 0, callOrder: 1,
    }));
    const analysis = tt.analyze();
    expect(analysis.totalCalls).toBe(1);
    expect(analysis.avgDuration).toBe(10);
    expect(analysis.toolStats[0]?.retryRate).toBe(0);

    // W10-18
    const recDir = path.join(dir, 'loop');
    mkdirSync(recDir, { recursive: true });
    writeFileSync(path.join(recDir, 'create-evidence.json'), '{"result":{"idempotencyKey":"k1"}}');
    const exec = new StudioLivingLoopExecutor({
      receiptRoot: recDir,
      cycleId: 'c1',
      lineageId: 'l1',
      sourceFingerprint: sha('fp'),
      evidenceClass: 'deterministic-proof',
      boundary: new CanonicalStudioLivingLoopProviderBoundary('deterministic-no-spend'),
      dreamQueue: new DreamQueue(),
      lineageLedger: new StudioLineageLedger({ ledgerPath: path.join(dir, 'unused.jsonl') }),
    });
    await expect(exec.recover({ step: 'create-evidence', idempotencyKey: 'k1' }))
      .rejects.toThrow(/STUDIO_LIVING_LOOP_RECOVERY_MISMATCH/);

    // W10-20: verify symlink preservation across all 5 dataset exporters
    const outDir = path.join(dir, 'export');
    mkdirSync(path.join(outDir, 'bundles'), { recursive: true });
    const manifestBacking = path.join(dir, 'manifest-real.json');
    const manifestAlias = path.join(outDir, 'manifest.json');
    writeFileSync(manifestBacking, '{}');
    symlinkSync(manifestBacking, manifestAlias);
    const manifest = await exportSinterRoleDatasets({ repoRoot: dir, sinterHome: path.join(dir, 'empty-home'), outputDir: outDir });
    expect(manifest.schemaVersion).toBe(1);
    expect(lstatSync(manifestAlias).isSymbolicLink()).toBe(true);
    expect(JSON.parse(readFileSync(manifestBacking, 'utf8')).schemaVersion).toBe(1);
    expect(existsSync(path.join(outDir, 'bundles', 'evaluator_system_quality_v0.jsonl'))).toBe(true);

    const prepDir = path.join(dir, 'prep');
    mkdirSync(prepDir, { recursive: true });
    const summaryBacking = path.join(dir, 'summary-real.json');
    const summaryAlias = path.join(prepDir, 'summary.json');
    writeFileSync(summaryBacking, '{}');
    symlinkSync(summaryBacking, summaryAlias);
    const inputJsonl = path.join(dir, 'input.jsonl');
    writeFileSync(inputJsonl, `${JSON.stringify({ artifact_id: 'r1', source: 'routing', input: { domain: 'p5' }, label: { score: 0.8, bucket: 'good', kind: 'routing_quality_score' } })}\n`);
    const prepSummary = await prepareEvaluatorDataset({ inputJsonl, outputDir: prepDir, now: '2026-12-30T00:00:00.000Z' });
    expect(prepSummary.schemaVersion).toBe(1);
    expect(lstatSync(summaryAlias).isSymbolicLink()).toBe(true);
    expect(JSON.parse(readFileSync(summaryBacking, 'utf8')).schemaVersion).toBe(1);

    const baseDir = path.join(dir, 'base');
    mkdirSync(baseDir, { recursive: true });
    const metricsBacking = path.join(dir, 'metrics-real.json');
    const metricsAlias = path.join(baseDir, 'metrics.json');
    writeFileSync(metricsBacking, '{}');
    symlinkSync(metricsBacking, metricsAlias);
    const baseReport = await runEvaluatorBaseline({ datasetDir: prepDir, outputDir: baseDir, mode: 'full', now: '2026-12-30T00:00:00.000Z' });
    expect(baseReport.schemaVersion).toBe(1);
    expect(lstatSync(metricsAlias).isSymbolicLink()).toBe(true);
    expect(JSON.parse(readFileSync(metricsBacking, 'utf8')).schemaVersion).toBe(1);

    const gqDir = path.join(dir, 'gq');
    mkdirSync(gqDir, { recursive: true });
    const gqBacking = path.join(dir, 'gq-real.jsonl');
    const gqAlias = path.join(gqDir, 'growth-queue.jsonl');
    writeFileSync(gqBacking, '');
    symlinkSync(gqBacking, gqAlias);
    const gqReport = await buildEvaluatorGrowthQueue({ cleanedDatasetDir: prepDir, baselineDir: baseDir, outputDir: gqDir, now: '2026-12-30T00:00:00.000Z' });
    expect(gqReport.schemaVersion).toBe(1);
    expect(lstatSync(gqAlias).isSymbolicLink()).toBe(true);

    const matDir = path.join(dir, 'mat');
    mkdirSync(matDir, { recursive: true });
    const matBacking = path.join(dir, 'mat-real.json');
    const matAlias = path.join(matDir, 'materialize-report.json');
    writeFileSync(matBacking, '{}');
    symlinkSync(matBacking, matAlias);
    const matReport = await materializeEvaluatorGrowth({
      growthQueueJsonl: gqAlias,
      outputDir: matDir,
      rescoreOutput: path.join(matDir, 'rescore.jsonl'),
      reviewOutput: path.join(matDir, 'review.jsonl'),
      now: '2026-12-30T00:00:00.000Z',
    });
    expect(matReport.schemaVersion).toBe(1);
    expect(lstatSync(matAlias).isSymbolicLink()).toBe(true);
    expect(JSON.parse(readFileSync(matBacking, 'utf8')).schemaVersion).toBe(1);
  });
});
