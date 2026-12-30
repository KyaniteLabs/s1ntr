import { afterEach, describe, expect, it } from 'vitest';
import {
  existsSync, lstatSync, mkdirSync, mkdtempSync, readFileSync,
  readdirSync, rmSync, symlinkSync, utimesSync, writeFileSync,
} from 'node:fs';
import { createServer } from 'node:http';
import net from 'node:net';
import { createHash, randomUUID } from 'node:crypto';
import os from 'node:os';
import path from 'node:path';
import { promises as fsp } from 'node:fs';

import { canonicalStorePath, withFileLock } from '../../../src/utils/fileLock.js';
import { writeFileAtomic } from '../../../src/utils/atomicWrite.js';
import { fetchValidated, pinnedFetch, SSRFError } from '../../../src/security/UrlValidator.js';
import {
  configurePreSpendInterlock,
  createPreSpendFeasibilityProof,
  authorizeProviderInvocation,
} from '../../../src/llm/PreSpendInterlock.js';
import {
  budgetRemainingUsd,
  ensureBudgetEntry,
} from '../../../src/llm/ProviderBudgetLedger.js';
import { HarnessMemory } from '../../../src/harness/HarnessMemory.js';
import { DreamQueue } from '../../../src/dreaming/DreamQueue.js';
import { LessonBandit } from '../../../src/atelier/LessonBandit.js';
import { SoupStateManager } from '../../../src/compost/SoupStateManager.js';
import { EloTable } from '../../../src/atelier/EloTable.js';
import { QualityArchive } from '../../../src/learning/QualityArchive.js';
import { DiskEvolutionLedgerAdapter } from '../../../src/runtime-core/EvolutionLedger.js';
import { markDreamSeen } from '../../../src/dreaming/DreamOpening.js';
import { checkAdherence } from '../../../src/atelier/ConductorCheck.js';
import { FileCortexCycleStore, LIVING_LOOP_STEPS } from '../../../src/cortex/CortexLivingLoop.js';
import { FileDreamResearchPolicyStore } from '../../../src/dreaming/research/DreamResearchController.js';
import {
  CanonicalStudioLivingLoopProviderBoundary,
  StudioLivingLoopExecutor,
} from '../../../src/cortex/StudioLivingLoopExecutor.js';
import { StudioLineageLedger } from '../../../src/tui-bridge/StudioLineage.js';
import { createBackup, restoreBackup } from '../../../src/harness/tools/backup.js';
import { LLMModeAgent } from '../../../src/harness/agent/LLMModeAgent.js';
import { readRunState, saveRunState, SemanticBoundary } from '../../../src/harness/RunStateStore.js';
import { eventBus, EventTypes } from '../../../src/core/EventBus.js';
import { runSinterCompact } from '../../../src/cli/SinterCompact.js';
import {
  createCreativeJudgmentProfile,
  scoreCreativeJudgment,
  validateCreativeJudgmentProfile,
} from '../../../src/learning/CreativeJudgmentCalibration.js';
import { FitnessCombiner } from '../../../src/evolution/FitnessCombiner.js';
import { ThompsonSampler } from '../../../src/intuition/ThompsonSampler.js';
import { DomainIncubatorStore, recommendDomainIncubation } from '../../../src/runtime-core/DomainIncubator.js';
import { ReasoningCapture } from '../../../src/llm/ReasoningCapture.js';
import { EpisodicMemory } from '../../../src/brain/archive/EpisodicMemory.js';
import { ToolTelemetry } from '../../../src/harness/tools/ToolTelemetry.js';
import { evaluateWaveGate, readEnvelope } from '../../../src/harness/CompoundRunEnvelope.js';
import { OwnerReactionCausality } from '../../../src/runtime-core/OwnerReactionCausality.js';
import { prepareEvaluatorDataset } from '../../../src/learning/SinterEvaluatorDatasetPreparer.js';
import { runEvaluatorBaseline } from '../../../src/learning/SinterEvaluatorBaseline.js';
import { exportSinterRoleDatasets } from '../../../src/learning/SinterRoleDatasetExporter.js';
import { Status } from '../../../src/types/status.js';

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

describe('Wave 11 hardcore audit regressions', () => {
  it('W11-01 & W11-02: pinnedFetch blocks private/unspecified IP literals, handles status 600, clamps timeoutMs, and forwards custom dnsLookup', async () => {
    let hits = 0;
    const server = createServer((_req, res) => {
      hits += 1;
      res.writeHead(200, { 'Content-Type': 'text/plain' });
      res.end('SECRET');
    });
    await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
    const port = (server.address() as { port: number }).port;

    const weirdServer = net.createServer((sock) => {
      sock.once('data', () => {
        sock.end('HTTP/1.1 600 Weird\r\nContent-Length: 2\r\n\r\nok');
      });
    });
    await new Promise<void>((r) => weirdServer.listen(0, '127.0.0.1', r));
    const weirdPort = (weirdServer.address() as { port: number }).port;

    const uncaught: unknown[] = [];
    const onUncaught = (err: unknown) => { uncaught.push(err); };
    process.on('uncaughtException', onUncaught);

    try {
      await expect(pinnedFetch(`http://0.0.0.0:${port}/`, { allowLocalhost: false, allowPrivateIPs: false }))
        .rejects.toBeInstanceOf(SSRFError);
      await expect(pinnedFetch(`http://[::]:${port}/`, { allowLocalhost: false, allowPrivateIPs: false }))
        .rejects.toBeInstanceOf(SSRFError);
      await expect(pinnedFetch(`http://127.0.0.2:${port}/`, { allowLocalhost: false, allowPrivateIPs: false }))
        .rejects.toBeInstanceOf(SSRFError);
      await expect(pinnedFetch('http://10.255.255.1:81/', { allowLocalhost: false, allowPrivateIPs: false }))
        .rejects.toBeInstanceOf(SSRFError);
      expect(hits).toBe(0);

      await expect(pinnedFetch(`http://127.0.0.1:${weirdPort}/`, { allowLocalhost: true, timeoutMs: 300 }))
        .rejects.toThrow(/Invalid HTTP status 600/);
      expect(uncaught).toEqual([]);

      await expect(pinnedFetch(`http://127.0.0.1:${port}/`, { allowLocalhost: true, timeoutMs: Number.NaN }))
        .rejects.toThrow(/timed out/i);
      await expect(pinnedFetch(`http://127.0.0.1:${port}/`, { allowLocalhost: true, timeoutMs: -5 }))
        .rejects.toThrow(/timed out/i);

      const okLarge = await pinnedFetch(`http://127.0.0.1:${port}/`, { allowLocalhost: true, timeoutMs: 2_200_000_000 });
      expect(okLarge.status).toBe(200);
      expect(await okLarge.text()).toBe('SECRET');

      let dnsCalls = 0;
      const customDns = async () => {
        dnsCalls += 1;
        return [{ address: '127.0.0.1', family: 4 }];
      };
      const routed = await fetchValidated(
        `http://custom-host.invalid:${port}/`,
        { allowPrivateIPs: true, timeoutMs: 1000 },
        customDns as never,
      );
      expect(routed.status).toBe(200);
      expect(await routed.text()).toBe('SECRET');
      expect(dnsCalls).toBe(2);
    } finally {
      process.off('uncaughtException', onUncaught);
      await new Promise<void>((r) => server.close(() => r()));
      await new Promise<void>((r) => weirdServer.close(() => r()));
    }
  });

  it('W11-03: PreSpendInterlock rejects negative and NaN prices/bounds', () => {
    const slots = ['s1', 's2'].map((id, i) => ({
      id,
      purpose: 'product' as const,
      provider: 'openai',
      model: 'gpt-4o',
      role: i ? 'evaluator' as const : 'generator' as const,
      minCalls: 1,
      maxCalls: 10,
      maxInputTokens: 100_000,
      maxOutputTokens: 100_000,
      minActiveMinutes: 1,
    }));
    const negProof = createPreSpendFeasibilityProof({
      planHash: sha('p'),
      sourceFingerprint: sha('f'),
      declaredSlots: slots,
      budgetRows: [
        { slotId: 's1', maxCalls: 10, maxInputTokens: 100_000, maxOutputTokens: 100_000, minActiveMinutes: 1, inputUsdPerMillion: 500, outputUsdPerMillion: 500 },
        { slotId: 's2', maxCalls: 10, maxInputTokens: 100_000, maxOutputTokens: 100_000, minActiveMinutes: 1, inputUsdPerMillion: -500, outputUsdPerMillion: -500 },
      ],
      priceReceiptDigest: sha('r'),
      approvedUsdCeiling: 0.01,
    });
    expect(negProof.passed).toBe(false);
    expect(negProof.failures).toContain('invalid price for s2');

    const nanProof = createPreSpendFeasibilityProof({
      planHash: sha('p'),
      sourceFingerprint: sha('f'),
      declaredSlots: slots.slice(0, 1),
      budgetRows: [
        { slotId: 's1', maxCalls: 10, maxInputTokens: 100_000, maxOutputTokens: 100_000, minActiveMinutes: 1, inputUsdPerMillion: Number.NaN, outputUsdPerMillion: 1 },
      ],
      priceReceiptDigest: sha('r'),
      approvedUsdCeiling: 10,
    });
    expect(nanProof.passed).toBe(false);
    expect(nanProof.failures).toContain('invalid price for s1');

    const negCallsProof = createPreSpendFeasibilityProof({
      planHash: sha('p'),
      sourceFingerprint: sha('f'),
      declaredSlots: [{ ...slots[0], maxCalls: -1, minCalls: 0 }],
      budgetRows: [{ slotId: 's1', maxCalls: -1, maxInputTokens: 100, maxOutputTokens: 100, minActiveMinutes: 1, inputUsdPerMillion: 1, outputUsdPerMillion: 1 }],
      priceReceiptDigest: sha('r'),
      approvedUsdCeiling: 10,
    });
    expect(negCallsProof.passed).toBe(false);

    const dispose = configurePreSpendInterlock({
      expectedPlanHash: sha('p'),
      expectedSourceFingerprint: sha('f'),
      declaredSlots: slots,
      noSpendProof: { gate: 'noSpendCirculationProof', passed: true, planHash: sha('p'), sourceFingerprint: sha('f'), artifactDigest: sha('n'), evidenceClass: 'deterministic-proof' },
      solApproval: { gate: 'solHighPreSpendApproval', passed: true, planHash: sha('p'), sourceFingerprint: sha('f'), artifactDigest: sha('s'), evidenceClass: 'live-provider', executor: { model: 'kimi-k3', effort: 'high', identityVerified: true } },
      feasibilityProof: negProof,
    });
    try {
      expect(() => authorizeProviderInvocation({
        provider: 'openai',
        model: 'gpt-4o',
        request: { systemPrompt: 's', userPrompt: 'u', maxTokens: 100, preSpend: { slotId: 's1', purpose: 'product', callerClass: 'studio' } },
      })).toThrow(/Pre-spend blocked/);
    } finally {
      dispose();
    }
  });

  it('W11-04 & W11-05: HarnessMemory persists task completion and keeps mutations recorded during in-flight saves', async () => {
    const dir = mkTmp('w11-hm-');
    const hm = new HarnessMemory(dir);
    await hm.initialize();
    const id = hm.startTask({ type: 'M1', description: 'audit' });
    expect((await hm.save()).isOk()).toBe(true);
    hm.completeTask(id, { status: Status.COMPLETED, outcome: 'fixed!' });
    expect((await hm.save()).isOk()).toBe(true);
    const taskAfter = hm.getTasks().find((t) => t.id === id);
    expect(taskAfter?.status).toBe(Status.COMPLETED);
    expect(taskAfter?.outcome).toBe('fixed!');

    const origWriteFile = fsp.writeFile;
    let injected = false;
    (fsp as { writeFile: typeof fsp.writeFile }).writeFile = (async (p: Parameters<typeof fsp.writeFile>[0], data: Parameters<typeof fsp.writeFile>[1], opts?: Parameters<typeof fsp.writeFile>[2]) => {
      if (!injected && String(p).includes('harness-memory.json.tmp-')) {
        injected = true;
        hm.recordPatternOccurrence('late-pattern', 'p5');
        hm.recordEpisode({ type: 'generation', domain: 'p5', prompt: 'late-ep' });
      }
      return origWriteFile(p, data, opts);
    }) as typeof fsp.writeFile;

    try {
      hm.recordPatternOccurrence('first-pattern', 'p5');
      expect((await hm.save()).isOk()).toBe(true);
    } finally {
      (fsp as { writeFile: typeof fsp.writeFile }).writeFile = origWriteFile;
    }
    await hm.shutdown();
    const onDisk = JSON.parse(readFileSync(path.join(dir, 'harness-memory.json'), 'utf8')) as {
      patterns: Array<{ patternName: string }>;
      episodes: Array<{ prompt?: string }>;
      stats: { totalGenerations: number };
    };
    expect(onDisk.patterns.map((p) => p.patternName)).toEqual(['first-pattern', 'late-pattern']);
    expect(onDisk.episodes.map((e) => e.prompt)).toEqual(['late-ep']);
    expect(onDisk.stats.totalGenerations).toBe(1);
  });

  it('W11-06, W11-07, P1 & Blind Spot #4: canonical relative symlinks, loop ELOOP, 9 symlink-safe quarantines, bespoke writers, and atomic backup restore', async () => {
    const r = mkTmp('w11-sym-');
    const rs = path.join(r, 'nested/deep/sub');
    mkdirSync(rs, { recursive: true });
    symlinkSync(rs, path.join(r, 'sub'));
    symlinkSync('../missing/target.json', path.join(rs, 'link.json'));
    expect(canonicalStorePath(path.join(r, 'sub/link.json'))).toBe(canonicalStorePath(path.join(rs, 'link.json')));
    await writeFileAtomic(path.join(r, 'sub/link.json'), '{"ok":true}');
    expect(readFileSync(path.join(r, 'sub/link.json'), 'utf8')).toBe('{"ok":true}');

    const loopA = path.join(r, 'loopA');
    const loopB = path.join(r, 'loopB');
    symlinkSync(loopB, loopA);
    symlinkSync(loopA, loopB);
    await expect(writeFileAtomic(loopA, '{}')).rejects.toMatchObject({ code: 'ELOOP' });
    expect(lstatSync(loopA).isSymbolicLink()).toBe(true);

    // 9 stores quarantine real backing file while preserving symlink
    const mkBadAlias = (name: string): { real: string; alias: string; parent: string } => {
      const parent = path.join(r, `q-${name}`);
      mkdirSync(parent, { recursive: true });
      const real = path.join(parent, 'real.json');
      const alias = path.join(parent, name === 'hm' ? 'harness-memory.json' : 'alias.json');
      writeFileSync(real, '{bad');
      symlinkSync(real, alias);
      return { real, alias, parent };
    };

    const sHm = mkBadAlias('hm');
    const hm = new HarnessMemory(sHm.parent);
    await hm.initialize();
    await hm.shutdown();
    expect(lstatSync(sHm.alias).isSymbolicLink()).toBe(true);
    expect(readdirSync(sHm.parent).filter((f) => f.startsWith('real.json.corrupt-')).length).toBe(1);

    const sDq = mkBadAlias('dq');
    new DreamQueue({ persistPath: sDq.alias });
    expect(lstatSync(sDq.alias).isSymbolicLink()).toBe(true);
    expect(readdirSync(sDq.parent).filter((f) => f.startsWith('real.json.corrupt-')).length).toBe(1);

    const sLb = mkBadAlias('lb');
    new LessonBandit(sLb.alias);
    expect(lstatSync(sLb.alias).isSymbolicLink()).toBe(true);
    expect(readdirSync(sLb.parent).filter((f) => f.startsWith('real.json.corrupt-')).length).toBe(1);

    const sSoup = mkBadAlias('soup');
    await new SoupStateManager({} as never, sSoup.alias).load();
    expect(lstatSync(sSoup.alias).isSymbolicLink()).toBe(true);
    expect(readdirSync(sSoup.parent).filter((f) => f.startsWith('real.json.corrupt-')).length).toBe(1);

    const sElo = mkBadAlias('elo');
    new EloTable(sElo.alias);
    expect(lstatSync(sElo.alias).isSymbolicLink()).toBe(true);
    expect(readdirSync(sElo.parent).filter((f) => f.startsWith('real.json.corrupt-')).length).toBe(1);

    const sQa = mkBadAlias('qa');
    await new QualityArchive({ path: sQa.alias }).load();
    expect(lstatSync(sQa.alias).isSymbolicLink()).toBe(true);
    expect(readdirSync(sQa.parent).filter((f) => f.startsWith('real.json.corrupt-')).length).toBe(1);

    const sEl = mkBadAlias('el');
    new DiskEvolutionLedgerAdapter(sEl.alias).read();
    expect(lstatSync(sEl.alias).isSymbolicLink()).toBe(true);
    expect(readdirSync(sEl.parent).filter((f) => f.startsWith('real.json.corrupt-')).length).toBe(1);

    const sDo = mkBadAlias('do');
    expect(() => markDreamSeen(sDo.alias, sha('x'))).toThrow(/DREAM_SEEN_CORRUPT/);
    expect(lstatSync(sDo.alias).isSymbolicLink()).toBe(true);
    expect(readdirSync(sDo.parent).filter((f) => f.startsWith('real.json.corrupt-')).length).toBe(1);

    const sCcDir = path.join(r, 'cc');
    mkdirSync(path.join(sCcDir, '.omx', 'atelier', 'game'), { recursive: true });
    mkdirSync(path.join(sCcDir, '.omx', 'atelier', 'lessons'), { recursive: true });
    const sCcReal = path.join(sCcDir, 'conductor-real.state');
    const sCcAlias = path.join(sCcDir, '.omx', 'atelier', 'game', 'conductor.state');
    writeFileSync(sCcReal, '{bad');
    symlinkSync(sCcReal, sCcAlias);
    const nowIso = new Date().toISOString();
    writeFileSync(path.join(sCcDir, '.omx', 'atelier', 'lessons', 'trend.jsonl'), `${JSON.stringify({ ts: '2026-01-01T00:00:00.000Z', artifact: 'prior', domains: ['p5'], axes: 'D=5 A=5 R=5 N=5' })}\n`);
    expect(checkAdherence(sCcDir, { primary: 'p5', secondary: 'svg', ts: nowIso }, { ts: nowIso, artifact: 'cur', domains: ['p5', 'svg'], axes: 'D=1 A=1 R=1 N=1' }).adhered).toBe(true);
    expect(lstatSync(sCcAlias).isSymbolicLink()).toBe(true);
    expect(readdirSync(sCcDir).filter((f) => f.startsWith('conductor-real.state.corrupt-')).length).toBe(1);

    // P1: CortexLivingLoop & DreamResearchController preserve symlinks
    const cllRoot = path.join(r, 'cll');
    const cycleDir = path.join(cllRoot, 'cycle-1');
    mkdirSync(cycleDir, { recursive: true });
    const ckReal = path.join(cllRoot, 'ck-real.json');
    const ckAlias = path.join(cycleDir, 'checkpoint.json');
    symlinkSync(ckReal, ckAlias);
    const cllStore = new FileCortexCycleStore(cllRoot);
    await (cllStore as unknown as { write: (c: unknown) => Promise<void> }).write({
      schemaVersion: 1,
      cycleId: 'cycle-1',
      lineageId: 'lin-1',
      sourceFingerprint: sha('sf'),
      requestDigest: sha('rd'),
      state: 'running',
      authority: { independentReviewRequired: true, sealedControlsRequired: true, stageOneNoMerge: true },
      updatedAtMs: Date.now(),
      usage: { actions: 0, tokens: 0, costUsd: 0, wallClockMs: 0 },
      steps: LIVING_LOOP_STEPS.map((step) => ({
        step, idempotencyKey: sha(step), status: 'pending', effects: [], receiptRefs: [], usage: { actions: 0, tokens: 0, costUsd: 0, wallClockMs: 0 },
      })),
    });
    expect(lstatSync(ckAlias).isSymbolicLink()).toBe(true);
    expect(existsSync(ckReal)).toBe(true);

    const drReal = path.join(r, 'dr-real.json');
    const drAlias = path.join(r, 'dr-alias.json');
    symlinkSync(drReal, drAlias);
    const drStore = new FileDreamResearchPolicyStore(drAlias);
    await drStore.write({ schema: 'sinter.dream-research-policy', schemaVersion: 1, revision: 1, negativeNeighborhoods: {}, outcomes: {}, updatedAt: new Date().toISOString() } as never);
    expect(lstatSync(drAlias).isSymbolicLink()).toBe(true);
    expect(existsSync(drReal)).toBe(true);

    // Blind Spot #4: backup restore uses atomic write
    const bkTarget = path.join(r, 'restore.txt');
    writeFileSync(bkTarget, 'v1');
    const bk = await createBackup(bkTarget);
    expect(bk.success).toBe(true);
    writeFileSync(bkTarget, 'v2');
    const res = await restoreBackup(bk.backupPath!, bkTarget);
    expect(res.success).toBe(true);
    expect(readFileSync(bkTarget, 'utf8')).toBe('v1');
    rmSync(bk.backupPath!, { force: true });
    rmSync(`${bk.backupPath!}.meta.json`, { force: true });
  });

  it('W11-08 & P5: LLMModeAgent preserves foreign run-state on suspend and clears resumed run-state + stamps endTime on rollback', async () => {
    const dir = mkTmp('w11-agent-');
    const origCwd = process.cwd();
    mkdirSync(path.join(dir, 'src'), { recursive: true });
    const targetFile = path.join(dir, 'src', 'a.ts');
    writeFileSync(targetFile, 'export const v = 1;\n');
    const mockLlm = {
      getConfig: () => ({ model: 'test-model', provider: 'test', baseUrl: 'http://localhost' }),
      getHarnessExecutorProjection: () => ({ provider: 'test', model: 'test-model', resolvedModel: 'test-model' }),
      resolveModel: async () => 'test-model',
    } as never;
    process.chdir(dir);
    try {
      await saveRunState({
        runId: 'run-a', taskId: 'task-A-suspended', taskTitle: 'A', taskDescription: 'A',
        status: Status.SUSPENDED, phase: SemanticBoundary.INTERRUPTED, stepsCompleted: 1, maxSteps: 5,
        continueUntilDone: false, startedAt: new Date().toISOString(), suspendedAt: new Date().toISOString(),
        exploredPaths: [], progressSummary: 'p', hadMutations: false, mutationApplied: false, mutatedFiles: [],
      }, dir);
      const a1 = new LLMModeAgent(mockLlm);
      (a1 as unknown as { getLLMPlan: () => Promise<null> }).getLLMPlan = async () => null;
      await a1.executeTask({ id: 'task-B-unrelated', title: 'B', description: 'B', approved: true, maxSteps: 1 });
      expect((await readRunState(dir))?.taskId).toBe('task-A-suspended');

      const bk = await createBackup(targetFile);
      writeFileSync(targetFile, 'export const v = 2;\n');
      await saveRunState({
        runId: 'run-r', taskId: 't-res', taskTitle: 'R', taskDescription: 'R',
        status: Status.SUSPENDED, phase: SemanticBoundary.MUTATION_APPLIED, stepsCompleted: 1, maxSteps: 2,
        continueUntilDone: false, startedAt: new Date().toISOString(), suspendedAt: new Date().toISOString(),
        exploredPaths: [], progressSummary: 'p', hadMutations: true, mutationApplied: true, mutatedFiles: [targetFile],
      }, dir);
      const a2 = new LLMModeAgent(mockLlm);
      let calls = 0;
      (a2 as unknown as { getLLMPlan: (s: { backups: string[]; backupOriginals?: Record<string, string> }) => Promise<{ thought: string; tool: string; params: Record<string, unknown>; expectedResult: string }> }).getLLMPlan = async (s) => {
        if (calls === 0) {
          s.backups.push(bk.backupPath!);
          s.backupOriginals = { [bk.backupPath!]: targetFile };
        }
        calls += 1;
        return { thought: 't', tool: 'listDir', params: { path: '.' }, expectedResult: 'ok' };
      };
      (a2 as unknown as { persistSuspendedRunState: () => Promise<boolean> }).persistSuspendedRunState = async () => false;
      const s2 = await a2.executeTask({ id: 't-res', title: 'R', description: 'R', approved: true, maxSteps: 2 });
      expect(s2.status).toBe(Status.ROLLED_BACK);
      expect(await readRunState(dir)).toBeNull();

      // P5: runBuild failure clears resumed run-state and stamps endTime before PROCESS_END
      await saveRunState({
        runId: 'run-b', taskId: 't-build', taskTitle: 'B', taskDescription: 'B',
        status: Status.SUSPENDED, phase: SemanticBoundary.MUTATION_APPLIED, stepsCompleted: 1, maxSteps: 3,
        continueUntilDone: false, startedAt: new Date().toISOString(), suspendedAt: new Date().toISOString(),
        exploredPaths: [], progressSummary: 'p', hadMutations: true, mutationApplied: true, mutatedFiles: [targetFile],
      }, dir);
      let endTimeAtEvent: string | undefined;
      const a3 = new LLMModeAgent(mockLlm);
      const onEv = (ev: { type: string }) => {
        if (ev.type === EventTypes.PROCESS_END) {
          endTimeAtEvent = (a3 as unknown as { currentSession?: { endTime?: string } }).currentSession?.endTime;
        }
      };
      eventBus.onEvent(onEv);
      try {
        (a3 as unknown as { getLLMPlan: () => Promise<{ thought: string; tool: string; params: Record<string, unknown>; expectedResult: string }> }).getLLMPlan = async () => ({
          thought: 'build', tool: 'runBuild', params: {}, expectedResult: 'ok',
        });
        (a3 as unknown as { executeTool: () => Promise<{ success: boolean; error: string }> }).executeTool = async () => ({
          success: false, error: 'compile failed',
        });
        (a3 as unknown as { attemptErrorRecovery: () => Promise<boolean> }).attemptErrorRecovery = async () => false;
        const s3 = await a3.executeTask({ id: 't-build', title: 'B', description: 'B', approved: true, maxSteps: 2 });
        expect(s3.status).toBe(Status.FAILED);
        expect(typeof endTimeAtEvent).toBe('string');
        expect(Number.isFinite(Date.parse(endTimeAtEvent!))).toBe(true);
        expect(await readRunState(dir)).toBeNull();
      } finally {
        eventBus.offEvent(onEv);
        rmSync(bk.backupPath!, { force: true });
        rmSync(`${bk.backupPath!}.meta.json`, { force: true });
      }
    } finally {
      process.chdir(origCwd);
    }
  });

  it('W11-09 & Blind Spot #3: SinterCompact preserves live non-UUID temps and fresh UUID .tmp while skipping symlinked dirs', () => {
    const root = mkTmp('w11-sc-');
    const outside = mkTmp('w11-out-');
    mkdirSync(path.join(root, 'dreams'), { recursive: true });
    mkdirSync(path.join(root, 'loop'), { recursive: true });
    const dqLive = path.join(root, 'dreams', `queue.json.tmp-${process.pid}-${Date.now()}-abc123`);
    const assetLive = path.join(root, `blob.tmp-${process.pid}-deadbeef`);
    const uuidFresh = path.join(root, 'loop', `create-evidence.json.${randomUUID()}.tmp`);
    const uuidStale = path.join(root, 'loop', `old.json.${randomUUID()}.tmp`);
    writeFileSync(dqLive, 'live');
    writeFileSync(assetLive, 'live');
    writeFileSync(uuidFresh, 'fresh');
    writeFileSync(uuidStale, 'stale');
    const twoMinAgo = new Date(Date.now() - 2 * 60 * 1000);
    utimesSync(uuidStale, twoMinAgo, twoMinAgo);

    const outTmp = path.join(outside, `escape.tmp-999999-${randomUUID()}`);
    writeFileSync(outTmp, 'keep');
    symlinkSync(outside, path.join(root, 'linked-outside'));

    runSinterCompact({ root, execute: true });
    expect(existsSync(dqLive)).toBe(true);
    expect(existsSync(assetLive)).toBe(true);
    expect(existsSync(uuidFresh)).toBe(true);
    expect(existsSync(uuidStale)).toBe(false);
    expect(existsSync(outTmp)).toBe(true);
  });

  it('W11-10, W11-11, W11-12, W11-13: calibration bounds, settled budget/prototype key, atomic setters, and canonical incubator', async () => {
    const base = createCreativeJudgmentProfile();
    expect(() => scoreCreativeJudgment(null as never, base)).toThrow(RangeError);
    const badProf = {
      ...base,
      weights: { ...base.weights, cohesion: -10, structuralDepth: 11 },
      guidance: [123 as unknown as string],
      comparisonCount: -5.5,
    };
    expect(() => validateCreativeJudgmentProfile(badProf)).toThrow(/CREATIVE_JUDGMENT_PROFILE_SCHEMA_INVALID/);

    const dir = mkTmp('w11-misc-');
    const ledger = path.join(dir, 'budgets.json');
    writeFileSync(ledger, JSON.stringify({
      'api.example.com': {
        capUsd: 10,
        spendUsd: 0,
        reservations: { r1: { state: 'settled', usd: 10, heldAtMs: 0 } },
      },
    }));
    expect(budgetRemainingUsd('https://api.example.com', ledger)).toBe(10);
    ensureBudgetEntry('http://constructor/', 5, 'proto-safe', ledger);
    expect(budgetRemainingUsd('http://constructor/', ledger)).toBe(5);

    const fc = new FitnessCombiner();
    expect(() => fc.setWeights({ novelty: Number.NaN })).toThrow(RangeError);
    expect(fc.calculate({ novelty: 1, quality: 1, technical: 1, diversity: 1, engagement: 1 })).toBeCloseTo(1, 5);
    expect(() => new FitnessCombiner({ novelty: 2, quality: -1, technical: 0, diversity: 0, engagement: 0 })).toThrow(RangeError);

    const ts = new ThompsonSampler();
    ts.update('p5::m1', 0.9);
    expect(() => ts.deserialize({
      version: 1,
      updatedAt: '',
      arms: [
        { key: 'p5::good', alpha: 2, beta: 1, pulls: 1, totalReward: 0.9 },
        { key: 'p5::bad', alpha: 0, beta: 1, pulls: 1, totalReward: 0 },
      ],
    })).toThrow(RangeError);
    expect(ts.serialize().arms.map((a) => a.key)).toEqual(['p5::m1']);

    const incRoot = path.join(dir, 'inc');
    const rec = recommendDomainIncubation({
      slug: 'cloth-sim',
      displayName: 'Cloth Sim',
      kind: 'domain',
      rationale: 'R'.repeat(64 * 1024),
      ownerConfirmed: true,
      signals: (['creative', 'evaluation', 'consolidation', 'causal'] as const).map((kind, i) => ({
        id: `s${i + 1}`, kind, capabilityKey: 'cloth-sim', claim: `c-${kind}`, evidenceRef: `ref-${i + 1}`, lineageId: 'lin-1',
      })),
      specification: { routing: ['r'], generation: ['g'], evaluation: ['e'], persistence: ['p'], documentation: ['d'], rejectionTests: ['t1', 't2'] },
    });
    const store = new DomainIncubatorStore(incRoot);
    expect((await store.getOrCreate(rec)).created).toBe(true);
    const reordered = {
      ...rec,
      specification: {
        rejectionTests: ['t1', 't2'], documentation: ['d'], persistence: ['p'], evaluation: ['e'], generation: ['g'], routing: ['r'],
      },
    };
    expect((await store.getOrCreate(reordered)).created).toBe(false);

    const inc2Root = path.join(dir, 'inc2');
    const candDir = path.join(inc2Root, rec.candidateId.replaceAll(':', '--'));
    mkdirSync(candDir, { recursive: true });
    const missingTarget = path.join(dir, 'inc2-missing', 'recommended.json');
    symlinkSync(missingTarget, path.join(candDir, 'recommended.json'));
    const store2 = new DomainIncubatorStore(inc2Root);
    expect((await store2.getOrCreate(rec)).created).toBe(true);
    expect(existsSync(missingTarget)).toBe(true);
  });

  it('W11-14, W11-15, P2, W11-16, W11-17, W11-18: schema strictness, invalid timestamps, dream release, reclaim timeout, and dataset pipeline', async () => {
    const dir = mkTmp('w11-tail-');
    // W11-14a: ReasoningCapture
    const rcDir = path.join(dir, 'rc');
    mkdirSync(rcDir, { recursive: true });
    const rc = new ReasoningCapture(rcDir);
    const sid = rc.getSessionId();
    writeFileSync(path.join(rcDir, 'bad1.json'), JSON.stringify({ sessionId: sid }));
    writeFileSync(path.join(rcDir, 'bad2.json'), JSON.stringify({ sessionId: sid, duration: 10, patterns: 123 }));
    expect(rc.getSessionStats().totalTraces).toBe(0);
    expect(rc.getSessionStats().avgDuration).toBe(0);

    // W11-14b: EpisodicMemory
    const epFile = path.join(dir, 'ep.json');
    writeFileSync(epFile, JSON.stringify({
      episodes: [{ id: 'e1', type: 'feedback', timestamp: new Date().toISOString(), content: null }],
      conversations: [],
      generations: [],
    }));
    await expect(new EpisodicMemory().load(epFile)).rejects.toThrow(/invalid feedback episode content/);

    // W11-14c: ToolTelemetry
    const ttDir = path.join(dir, 'tt');
    mkdirSync(ttDir, { recursive: true });
    const tt = new ToolTelemetry('s-tt', ttDir);
    writeFileSync(path.join(ttDir, 'bad.json'), JSON.stringify({
      sessionId: 's-tt', tool: 'readFile', success: true, duration: 5, retryCount: 0, callOrder: 1, reasoning: 42,
    }));
    expect(tt.correlateWithReasoning(['test'])).toEqual([]);

    // W11-14d: CompoundRunEnvelope
    const envFile = path.join(dir, 'env.json');
    const badEnv = {
      version: 1,
      taskId: 't1',
      runId: 'r1',
      attemptId: 'a1',
      outcome: 'ok' as const,
      seat: { resolvedModel: 'm' },
      proofChain: { steps: [null], guidanceIds: [], lessonIds: [] },
    };
    writeFileSync(envFile, JSON.stringify(badEnv));
    expect(readEnvelope(envFile)).toBeNull();
    expect(evaluateWaveGate(badEnv as never).decision).toBe('red');

    // W11-15: OwnerReactionCausality invalid expiresAt
    const ocFile = path.join(dir, 'oc.json');
    writeFileSync(ocFile, JSON.stringify({
      schemaVersion: 1,
      sessions: [{ ownerSessionId: 's1', nonce: 'n1', issuedAt: '2020-01-01T00:00:00.000Z', expiresAt: 'NOT-A-DATE' }],
      artifacts: [],
      reactions: [],
      events: [],
    }));
    expect(() => new OwnerReactionCausality({ persistPath: ocFile })).toThrow(/PERSISTENCE_CORRUPT/);

    // P2: DreamQueue evicts corrupt enqueuedAt
    const dqFile = path.join(dir, 'dq-p2.json');
    writeFileSync(dqFile, JSON.stringify({
      version: 1,
      tasks: [{ id: 'old-bad', kind: 'artifact', strategy: 'elite-x-elite', sources: [], priority: 1, status: 'queued', enqueuedAt: 'invalid' }],
    }));
    const dq = new DreamQueue({ persistPath: dqFile, maxQueueSize: 1 });
    const newId = dq.enqueue('elite-x-elite', [], 2);
    expect(typeof newId).toBe('string');
    expect(dq.getTasks().map((t) => t.id)).toEqual([newId]);

    // W11-16: StudioLivingLoopExecutor releases dream claim on failure and validates recover()
    const loopDir = path.join(dir, 'loop');
    mkdirSync(loopDir, { recursive: true });
    const dqExec = new DreamQueue({ persistPath: path.join(dir, 'exec-dq.json') });
    dqExec.enqueue('elite-x-elite', [], 5);
    const throwingBoundary = new CanonicalStudioLivingLoopProviderBoundary('deterministic-no-spend');
    throwingBoundary.invoke = async () => { throw new Error('boom'); };
    const exec = new StudioLivingLoopExecutor({
      receiptRoot: loopDir,
      cycleId: 'c1',
      lineageId: 'l1',
      sourceFingerprint: sha('fp'),
      evidenceClass: 'deterministic-proof',
      boundary: throwingBoundary,
      dreamQueue: dqExec,
      lineageLedger: new StudioLineageLedger({ ledgerPath: path.join(dir, 'unused-lin.jsonl') }),
    });
    await expect(exec.execute({ step: 'dream', idempotencyKey: 'k-dream' })).rejects.toThrow('boom');
    expect(dqExec.getTasks('queued').length).toBe(1);

    writeFileSync(path.join(loopDir, 'create-evidence.json'), JSON.stringify({
      schemaVersion: 1,
      cycleId: 'WRONG',
      lineageId: 'l1',
      sourceFingerprint: sha('fp'),
      evidenceClass: 'deterministic-proof',
      result: { idempotencyKey: 'k1', effects: [], receiptRefs: [], usage: { actions: 1, tokens: 0, costUsd: 0, wallClockMs: 0 } },
    }));
    await expect(exec.recover({ step: 'create-evidence', idempotencyKey: 'k1' }))
      .rejects.toThrow(/STUDIO_LIVING_LOOP_RECOVERY_MISMATCH/);

    writeFileSync(path.join(loopDir, 'create-evidence.json'), JSON.stringify({
      schemaVersion: 1,
      cycleId: 'c1',
      lineageId: 'l1',
      sourceFingerprint: sha('fp'),
      evidenceClass: 'deterministic-proof',
      result: { idempotencyKey: 'k1', effects: [], receiptRefs: [], usage: { actions: -5, tokens: 0, costUsd: 0, wallClockMs: 0 } },
    }));
    await expect(exec.recover({ step: 'create-evidence', idempotencyKey: 'k1' }))
      .rejects.toThrow(/STUDIO_LIVING_LOOP_RECOVERY_MISMATCH/);

    // W11-17: dead .reclaim sidecar younger than 10s reclaimed when staleMs < 10s
    const lockPath = path.join(dir, 'stale.lock');
    writeFileSync(lockPath, '999999-dead\n');
    writeFileSync(`${lockPath}.reclaim`, '999999-dead\n');
    const twoSecAgo = new Date(Date.now() - 2000);
    utimesSync(lockPath, twoSecAgo, twoSecAgo);
    utimesSync(`${lockPath}.reclaim`, twoSecAgo, twoSecAgo);
    expect(await withFileLock(lockPath, async () => 'acquired', { staleMs: 50, timeoutMs: 250 })).toBe('acquired');

    // W11-18a: includeQuarantinedInSplits keeps rows in train/val/test
    const inJsonl = path.join(dir, 'q-in.jsonl');
    writeFileSync(inJsonl, [
      JSON.stringify({ artifact_id: 'a1', source: 'routing', input: { domain: 'p5' }, label: { score: Number.NaN, bucket: 'unscored', kind: 'routing_quality_score' } }),
      JSON.stringify({ artifact_id: 'a2', source: 'routing', input: { domain: 'svg' }, label: { bucket: 'unscored', kind: 'routing_quality_score' } }),
    ].join('\n'));
    const qOut = path.join(dir, 'q-out');
    const qSum = await prepareEvaluatorDataset({ inputJsonl: inJsonl, outputDir: qOut, includeQuarantinedInSplits: true, now: '2026-12-30T00:00:00.000Z' });
    expect(qSum.counts.train + qSum.counts.val + qSum.counts.test).toBe(2);

    // W11-18b: baseline does not train on val when test is empty
    const dsDir = path.join(dir, 'ds-leak');
    mkdirSync(dsDir, { recursive: true });
    writeFileSync(path.join(dsDir, 'primary-train.jsonl'), `${JSON.stringify({ id: 't1', source: 'rescore', input: { domain: 'p5' }, target: { scoreBucket: 'poor', passFail: 'fail', numericScore: 0.2 }, metadata: { labelWeight: 1 } })}\n`);
    writeFileSync(path.join(dsDir, 'primary-val.jsonl'), `${JSON.stringify({ id: 'v1', source: 'rescore', input: { domain: 'svg' }, target: { scoreBucket: 'excellent', passFail: 'pass', numericScore: 0.95 }, metadata: { labelWeight: 1 } })}\n`);
    writeFileSync(path.join(dsDir, 'primary-test.jsonl'), '');
    const baseOut = path.join(dir, 'ds-leak-out');
    const baseRep = await runEvaluatorBaseline({ datasetDir: dsDir, outputDir: baseOut, mode: 'primary', now: '2026-12-30T00:00:00.000Z' });
    const lookup = baseRep.metrics.find((m) => m.model === 'domainSourceLookup');
    expect(lookup?.accuracy).toBe(0);

    // W11-18c: summarizeJsonDir counts 2-line .jsonl as records: 2
    const fakeHome = path.join(dir, 'fake-home');
    mkdirSync(path.join(fakeHome, 'thinking-traces', 'harness'), { recursive: true });
    writeFileSync(path.join(fakeHome, 'thinking-traces', 'harness', 't.jsonl'), '{"domain":"p5"}\n{"domain":"svg"}\n');
    const expOut = path.join(dir, 'exp-out');
    const manifest = await exportSinterRoleDatasets({ repoRoot: dir, sinterHome: fakeHome, outputDir: expOut, now: '2026-12-30T00:00:00.000Z' });
    const hSum = manifest.sourceSummaries['thinking_traces'];
    expect(hSum?.files).toBe(1);
    expect(hSum?.records).toBe(2);
    expect(hSum?.parsedRecords).toBe(2);
  });
});
