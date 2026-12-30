import { describe, expect, it, vi, afterEach } from 'vitest';
import {
  chmodSync, existsSync, lstatSync, mkdirSync, mkdtempSync,
  readdirSync, readFileSync, realpathSync, rmSync, symlinkSync, writeFileSync,
} from 'node:fs';
import { createServer } from 'node:http';
import { createServer as createTcpServer, type Socket } from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { spawn } from 'node:child_process';

import { PromptOrgan } from '../../../src/atelier/PromptOrgan.js';
import { EloTable } from '../../../src/atelier/EloTable.js';
import { growTaxonomy, writeTaxonomy } from '../../../src/atelier/TaxonomyGrowth.js';
import { HarnessMemory } from '../../../src/harness/HarnessMemory.js';
import { LLMModeAgent } from '../../../src/harness/agent/LLMModeAgent.js';
import { readRunState, saveRunState, SemanticBoundary } from '../../../src/harness/RunStateStore.js';
import { runSinterCompact } from '../../../src/cli/SinterCompact.js';
import { AestheticModel } from '../../../src/evolution/AestheticModel.js';
import { MapElites } from '../../../src/evolution/MapElites.js';
import { IntuitionEngine } from '../../../src/intuition/IntuitionEngine.js';
import { canonicalStorePath } from '../../../src/utils/fileLock.js';
import { writeValidatedJsonSync } from '../../../src/utils/safeJsonStore.js';
import { SlotManager } from '../../../src/site/SlotManager.js';
import { EpisodicMemory } from '../../../src/brain/archive/EpisodicMemory.js';
import { FileGenerationCheckpointStore } from '../../../src/runtime-core/GenerationCheckpoints.js';
import { OwnerReactionCausality, OwnerReactionError } from '../../../src/runtime-core/OwnerReactionCausality.js';
import { DomainIncubatorStore, recommendDomainIncubation } from '../../../src/runtime-core/DomainIncubator.js';
import { readEnvelope, writeEnvelope, createEnvelope } from '../../../src/harness/CompoundRunEnvelope.js';
import { SinterFS } from '../../../src/fs/SinterFS.js';
import { publishDiagnosePlan } from '../../../src/harness/PlanPublisher.js';
import { loadCreativeJudgmentProfile, persistCreativeJudgmentProfile, createCreativeJudgmentProfile } from '../../../src/learning/CreativeJudgmentCalibration.js';
import { SeedArchive } from '../../../src/gallery/SeedArchive.js';
import { ParsingCache } from '../../../src/core/parsing/ParsingCache.js';
import { NimaService } from '../../../src/learning/NimaService.js';
import { fetchPinnedRuntimeAsset } from '../../../src/utils/vendorAssets.js';
import { ProjectSerializer } from '../../../src/composition/ProjectSerializer.js';
import { PostHogClient } from '../../../src/analytics/PostHogClient.js';
import { runCampaignCliOwnerDecision, runCampaignCliOwnerDecisionStart, runCampaignCliContinuation } from '../../../src/cli/CampaignCli.js';
import { loadSandboxLib } from '../../../src/composition/adapters/sandboxFrame.js';
import { fetchValidated } from '../../../src/security/UrlValidator.js';
import { mutatePolicyManifest } from '../../../src/release/PolicyManifestStore.js';
import { FootageLibrary } from '../../../src/footage/FootageLibrary.js';
import { Status } from '../../../src/types/status.js';
import { Domain } from '../../../src/types/domains.js';

const tempDirs: string[] = [];
function makeTmp(prefix = 'w9-'): string {
  const dir = mkdtempSync(path.join(os.tmpdir(), prefix));
  tempDirs.push(dir);
  return dir;
}

afterEach(() => {
  vi.restoreAllMocks();
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop()!;
    try {
      const walk = (p: string) => {
        try { chmodSync(p, 0o755); } catch { /* ignore */ }
        try {
          const st = lstatSync(p);
          if (st.isDirectory()) {
            for (const f of readdirSync(p)) walk(path.join(p, f));
          }
        } catch { /* ignore */ }
      };
      walk(dir);
      rmSync(dir, { recursive: true, force: true });
    } catch { /* ignore */ }
  }
});

describe('Wave 9 hardcore audit regressions (W9-01..W9-21 + comorbidities)', () => {
  it('W9-01 & Comorbidity #3: PromptOrgan cold-start creates dirs and rejects zero-count non-zero totals', () => {
    const fresh = makeTmp('w9-prompt-');
    const organ = new PromptOrgan(fresh, 7);
    const prompt = organ.next();
    expect(prompt.source).toBe('conductor');
    expect(existsSync(path.join(fresh, '.omx', 'atelier', 'game', 'conductor-count.json'))).toBe(true);
    organ.recordOutcome(prompt, 4.2);
    const statePath = path.join(fresh, '.omx', 'atelier', 'prompts', 'organ-state.json');
    expect(existsSync(statePath)).toBe(true);
    const saved = JSON.parse(readFileSync(statePath, 'utf8')) as { history: Array<{ scoreOutcome?: number }> };
    expect(saved.history).toHaveLength(1);
    expect(saved.history[0]?.scoreOutcome).toBe(4.2);

    // Zero-count non-zero total is quarantined on load instead of yielding Infinity.
    const badDir = makeTmp('w9-prompt-zero-');
    const badFile = path.join(badDir, '.omx', 'atelier', 'prompts', 'organ-state.json');
    mkdirSync(path.dirname(badFile), { recursive: true });
    writeFileSync(badFile, JSON.stringify({ history: [], turnCount: 0, featureScores: { 'intent:x': { total: 5, count: 0 } } }));
    const recovered = new PromptOrgan(badDir, 1);
    expect(recovered.combinatorial('p5').domain).toBe('p5');
    expect(readdirSync(path.dirname(badFile)).filter((f) => f.startsWith('organ-state.json.corrupt-'))).toHaveLength(1);
  });

  it('W9-02 & Comorbidity #3: EloTable.apply and AestheticModel.update reject non-finite or out-of-range inputs', () => {
    const dir = makeTmp('w9-elo-');
    const eloPath = path.join(dir, 'elo.json');
    const elo = new EloTable(eloPath);
    elo.apply('a', 'b', 1);
    const before = readFileSync(eloPath, 'utf8');
    for (const bad of [Number.NaN, Number.POSITIVE_INFINITY, Number.NEGATIVE_INFINITY, -0.01, 1.01]) {
      expect(() => elo.apply('a', 'b', bad)).toThrow(RangeError);
    }
    expect(readFileSync(eloPath, 'utf8')).toBe(before);

    const model = new AestheticModel();
    expect(() => model.update([{ behavior: [0.1, Number.NaN], rating: 4, domain: 'p5' }])).toThrow(RangeError);
    expect(() => model.update([{ behavior: [0.1, 0.2], rating: Number.NaN, domain: 'p5' }])).toThrow(RangeError);
    expect(() => model.update([{ behavior: [0.1, 0.2], rating: Number.POSITIVE_INFINITY, domain: 'p5' }])).toThrow(RangeError);
  });

  it('W9-03: HarnessMemory.clear rolls back in-memory state when save fails against corrupt disk state', async () => {
    const dir = makeTmp('w9-hm-');
    const memFile = path.join(dir, 'harness-memory.json');
    const hm = new HarnessMemory(dir);
    await hm.initialize();
    await hm.recordAdaptation({
      patternId: 'p1',
      action: 'test-action',
      target: 'prompt',
      description: 'keep me on clear failure',
      success: true,
    });
    expect(hm.getAdaptations()).toHaveLength(1);

    writeFileSync(memFile, '{external-corrupt');
    const cleared = await hm.clear();
    expect(cleared.isErr()).toBe(true);
    expect(hm.getAdaptations()).toHaveLength(1);
    expect(readFileSync(memFile, 'utf8')).toBe('{external-corrupt');
  });

  it('W9-04 & Comorbidity #5: LLMModeAgent clears resumed run-state on catch rollback and preflight authority deny', async () => {
    const dir = makeTmp('w9-agent-');
    const targetFile = path.join(dir, 'a.ts');
    writeFileSync(targetFile, 'export const x = 1;\n');
    const origCwd = process.cwd();
    process.chdir(dir);
    try {
      const agent = new LLMModeAgent({
        getConfig: () => ({ model: 'fake', provider: 'fake' }),
        complete: vi.fn(),
      } as never);
      const makeSuspended = (taskId: string, description: string, backups: Array<{ originalPath: string; backupPath: string }> = []) => ({
        runId: `run-${taskId}`,
        taskId,
        taskTitle: description,
        taskDescription: description,
        status: Status.SUSPENDED as const,
        phase: SemanticBoundary.INTERRUPTED,
        stepsCompleted: 1,
        maxSteps: 4,
        continueUntilDone: false,
        startedAt: new Date().toISOString(),
        suspendedAt: new Date().toISOString(),
        exploredPaths: [],
        progressSummary: 'suspended',
        hadMutations: backups.length > 0,
        mutationApplied: backups.length > 0,
        mutatedFiles: backups.map((b) => b.originalPath),
        conversationMessages: [],
        backups,
        failureCount: 0,
        toolsUsed: [],
      });

      // Comorbidity #5: preflight authority deny clears resumed run-state.
      await saveRunState(makeSuspended('t-deny', 'resume deny'), dir);
      vi.spyOn(agent as unknown as { authorizeToolCall: () => Promise<{ decision: 'deny'; reason: string }> }, 'authorizeToolCall')
        .mockResolvedValue({ decision: 'deny', reason: 'policy-blocked' });
      const denied = await agent.executeTask(
        { id: 't-deny', title: 'T', description: 'resume deny', maxSteps: 4, approved: true, workingSet: [targetFile], primaryFiles: [targetFile] } as never,
      );
      expect(denied.status).toBe(Status.FAILED);
      expect(denied.lastPlanError).toBe('experiment-authority:policy-blocked');
      expect(await readRunState(dir)).toBeNull();

      // W9-04: unexpected error inside loop after edit rolls back and clears resumed run-state.
      const backupFile = path.join(dir, 'a.ts.bak');
      writeFileSync(backupFile, 'export const x = 1;\n');
      writeFileSync(targetFile, 'export const x = 2;\n');
      await saveRunState(makeSuspended('t-catch', 'resume catch', [{ originalPath: targetFile, backupPath: backupFile }]), dir);
      vi.spyOn(agent as unknown as { authorizeToolCall: () => Promise<{ decision: 'allow' }> }, 'authorizeToolCall')
        .mockResolvedValue({ decision: 'allow' });
      vi.spyOn(agent as unknown as { getLLMPlan: (s: { backups: Array<{ originalPath: string; backupPath: string }> }) => Promise<never> }, 'getLLMPlan')
        .mockImplementation(async (s) => {
          s.backups.push({ originalPath: targetFile, backupPath: backupFile });
          throw new Error('boom');
        });
      const rollbackSpy = vi.spyOn(agent as unknown as { rollback: () => Promise<{ ok: boolean; failedCount: number }> }, 'rollback')
        .mockImplementation(async () => { writeFileSync(targetFile, readFileSync(backupFile, 'utf8')); return { ok: true, failedCount: 0 }; });
      const failed = await agent.executeTask(
        { id: 't-catch', title: 'T', description: 'resume catch', maxSteps: 4, approved: true } as never,
      );
      expect(rollbackSpy).toHaveBeenCalledTimes(1);
      expect(failed.status).toBe(Status.ROLLED_BACK);
      expect(readFileSync(targetFile, 'utf8')).toBe('export const x = 1;\n');
      expect(await readRunState(dir)).toBeNull();
    } finally {
      process.chdir(origCwd);
    }
  });

  it('W9-05: TaxonomyGrowth uses parseGameBeads and rejects array domains/totals', () => {
    const dir = makeTmp('w9-tax-');
    const gameDir = path.join(dir, '.omx', 'atelier', 'game');
    mkdirSync(gameDir, { recursive: true });
    writeFileSync(path.join(gameDir, 'beads.json'), '[{}]');
    const tax = growTaxonomy(dir);
    expect(tax.totals.beads).toBe(0);
    expect(readdirSync(gameDir).filter((f) => f.startsWith('beads.json.corrupt-'))).toHaveLength(1);

    writeFileSync(path.join(gameDir, 'taxonomy.json'), JSON.stringify({ domains: [], totals: [] }));
    expect(() => writeTaxonomy(dir, tax)).toThrow(/UNQUARANTINED_CORRUPT_STATE/);
  });

  it('W9-06: SinterCompact rejects [] in dry-run and refuses schema-corrupt object in execute mode', () => {
    const dir = makeTmp('w9-compact-');
    const memFile = path.join(dir, 'memory', 'harness-memory.json');
    mkdirSync(path.dirname(memFile), { recursive: true });
    writeFileSync(memFile, '[]');
    const dry = runSinterCompact({ root: dir, execute: false });
    expect(dry.failed.count).toBe(1);
    expect(dry.failed.paths).toEqual([memFile]);

    const badObj = '{"episodes":"corrupt","tasks":"corrupt"}';
    writeFileSync(memFile, badObj);
    const exec = runSinterCompact({ root: dir, execute: true });
    expect(exec.failed.count).toBe(2);
    expect(readFileSync(memFile, 'utf8')).toBe(badObj);
  });

  it('W9-07 & Comorbidity #2: canonicalStorePath closes symlink & macOS /var vs /private/var bypasses and shares locks', async () => {
    const realBase = realpathSync(makeTmp('w9-canon-'));
    const aliasDir = path.join(makeTmp('w9-alias-parent-'), 'alias');
    symlinkSync(realBase, aliasDir);
    const realFile = path.join(realBase, 'store.json');
    const aliasFile = path.join(aliasDir, 'store.json');
    expect(canonicalStorePath(aliasFile)).toBe(canonicalStorePath(realFile));

    // AestheticModel alias bypass
    const aes = new AestheticModel();
    aes.update([{ behavior: [0.5, 0.5], rating: 4, domain: 'p5' }]);
    await aes.save(realFile);
    chmodSync(realFile, 0o000);
    await expect(aes.load(realFile)).rejects.toThrow(/EACCES|permission/i);
    chmodSync(realFile, 0o644);
    const emptyAes = new AestheticModel();
    // Load through realPath fails, then save through aliasDir must still be blocked.
    chmodSync(realFile, 0o000);
    await expect(emptyAes.load(realFile)).rejects.toThrow(/EACCES|permission/i);
    chmodSync(realFile, 0o644);
    await emptyAes.save(aliasFile);
    expect(JSON.parse(readFileSync(realFile, 'utf8'))).toHaveLength(1);

    // MapElites alias bypass
    const meFile = path.join(realBase, 'me.json');
    const meAlias = path.join(aliasDir, 'me.json');
    const me = new MapElites([4, 4]);
    me.insert('c1', [0.2, 0.2], 0.9);
    await me.save(meFile);
    const emptyMe = new MapElites([4, 4]);
    chmodSync(meFile, 0o000);
    await expect(emptyMe.load(meFile)).rejects.toThrow(/EACCES|permission/i);
    chmodSync(meFile, 0o644);
    await emptyMe.save(meAlias);
    expect((JSON.parse(readFileSync(meFile, 'utf8')) as { cells: unknown[] }).cells).toHaveLength(1);

    // IntuitionEngine alias bypass
    const ieFile = path.join(realBase, 'ie.json');
    const ieAlias = path.join(aliasDir, 'ie.json');
    const ie = new IntuitionEngine();
    await ie.save(ieFile);
    const ie2 = new IntuitionEngine();
    chmodSync(ieFile, 0o000);
    expect(await ie2.load(ieFile)).toBe(false);
    chmodSync(ieFile, 0o644);
    await expect(ie2.save(ieAlias)).rejects.toThrow(/INTUITION_STATE_BLOCKED/);

    // File-symlink target preservation & shared lock via writeValidatedJsonSync
    const symTarget = path.join(realBase, 'sym-target.json');
    const symLink = path.join(aliasDir, 'sym-link.json');
    writeFileSync(symTarget, JSON.stringify({ v: 1 }));
    symlinkSync(symTarget, symLink);
    writeValidatedJsonSync(symLink, { v: 2 }, (raw) => {
      if (!raw || typeof raw !== 'object' || Array.isArray(raw)) throw new SyntaxError('obj');
      return raw;
    });
    expect(lstatSync(symLink).isSymbolicLink()).toBe(true);
    expect(JSON.parse(readFileSync(symTarget, 'utf8'))).toEqual({ v: 2 });
  });

  it('W9-08..W9-18: migrated persistent JSON stores enforce schema validation, quarantine, and fail-closed saves', async () => {
    const dir = makeTmp('w9-stores-');

    // W9-08 SlotManager
    const slotFile = path.join(dir, 'slots.json');
    writeFileSync(slotFile, '[{}]');
    const sm = new SlotManager(slotFile);
    await sm.load();
    expect(sm.getAllSlots()).toEqual([]);
    expect(readdirSync(dir).filter((f) => f.startsWith('slots.json.corrupt-'))).toHaveLength(1);
    writeFileSync(slotFile, '{corrupt');
    sm.setSlot({
      id: 's1', page: '/', domains: [Domain.P5], challenger: null,
      active: { htmlPath: 'a.html', experimentId: 'e1', fitness: 0.5, deployedAt: 'now', model: 'm', domain: Domain.P5 },
    });
    await expect(sm.save()).rejects.toThrow(/UNQUARANTINED_CORRUPT_STATE/);

    // W9-09 EpisodicMemory partial-load isolation
    const emFile = path.join(dir, 'episodic.json');
    const em = new EpisodicMemory();
    em.recordGeneration({ id: 'keep', prompt: 'p', code: 'c', domain: 'p5', timestamp: new Date('2026-01-01T00:00:00Z') });
    writeFileSync(emFile, JSON.stringify({
      episodes: [{ id: 'ep1', type: 'generation', timestamp: '2026-01-02T00:00:00Z', content: {} }],
      conversations: 'not-array',
      generations: [],
    }));
    await expect(em.load(emFile)).rejects.toThrow(SyntaxError);
    expect(em.recallRecent(10).map((e) => e.id)).toEqual(['episode-gen-keep']);

    // W9-10 FileGenerationCheckpointStore same-PID concurrent save + corrupt quarantine
    const cpDir = path.join(dir, 'cp');
    const cp = new FileGenerationCheckpointStore(cpDir);
    await Promise.all([
      cp.save('k1', { kind: 'primary', identity: 'i', code: 'const a = 1;', savedAt: 't1' }),
      cp.save('k1', { kind: 'primary', identity: 'i', code: 'const b = 2;', savedAt: 't2' }),
    ]);
    expect((await cp.load('k1'))?.identity).toBe('i');
    writeFileSync(path.join(cpDir, 'k1.json'), '[null]');
    expect(await cp.load('k1')).toBeNull();
    expect(readdirSync(cpDir).filter((f) => f.startsWith('k1.json.corrupt-'))).toHaveLength(1);

    // W9-11 OwnerReactionCausality rejects [null] and survives 2-process openSession race
    const orcPath = path.join(dir, 'orc.json');
    writeFileSync(orcPath, '[null]');
    expect(() => new OwnerReactionCausality({ persistPath: orcPath })).toThrow(OwnerReactionError);
    const racePath = path.join(dir, 'orc-race.json');
    const workerCode = `
      import { OwnerReactionCausality } from ${JSON.stringify(path.resolve('src/runtime-core/OwnerReactionCausality.ts'))};
      const c = new OwnerReactionCausality({ persistPath: process.argv[1] });
      c.openSession(process.argv[2]);
    `;
    const runWorker = (id: string) => new Promise<number>((res) => {
      const p = spawn(process.execPath, ['--import', 'tsx', '-e', workerCode, racePath, id], { stdio: 'ignore' });
      p.on('exit', (code) => res(code ?? 1));
    });
    const codes = await Promise.all([runWorker('s1'), runWorker('s2')]);
    expect(codes).toEqual([0, 0]);
    const raced = JSON.parse(readFileSync(racePath, 'utf8')) as { sessions: Array<{ ownerSessionId: string }> };
    expect(raced.sessions.map((s) => s.ownerSessionId).sort()).toEqual(['s1', 's2']);

    // W9-12 DomainIncubatorStore does not wedge on EISDIR rename failure
    const incDir = path.join(dir, 'inc');
    const inc = new DomainIncubatorStore(incDir);
    const rec = recommendDomainIncubation({
      slug: 'test-w9',
      displayName: 'Test Domain',
      kind: 'domain',
      rationale: 'testing atomic save cleanup',
      ownerConfirmed: true,
      signals: [
        { id: 'sig1', kind: 'creative', capabilityKey: 'test-w9', claim: 'c1', evidenceRef: 'e1', lineageId: 'l1' },
        { id: 'sig2', kind: 'evaluation', capabilityKey: 'test-w9', claim: 'c2', evidenceRef: 'e2', lineageId: 'l2' },
        { id: 'sig3', kind: 'consolidation', capabilityKey: 'test-w9', claim: 'c3', evidenceRef: 'e3', lineageId: 'l3' },
        { id: 'sig4', kind: 'causal', capabilityKey: 'test-w9', claim: 'c4', evidenceRef: 'e4', lineageId: 'l4' },
      ],
      specification: {
        routing: ['r'], generation: ['g'], evaluation: ['e'], persistence: ['p'], documentation: ['d'], rejectionTests: ['t1', 't2'],
      },
    });
    const targetDir = path.join(incDir, rec.candidateId.replaceAll(':', '--'), 'recommended.json');
    mkdirSync(targetDir, { recursive: true });
    await expect(inc.save(rec)).rejects.toThrow();
    rmSync(targetDir, { recursive: true, force: true });
    const savedInc = await inc.save(rec);
    expect(existsSync(savedInc)).toBe(true);

    // W9-13 CompoundRunEnvelope
    const envPath = path.join(dir, 'env.json');
    writeFileSync(envPath, '[null]');
    expect(readEnvelope(envPath)).toBeNull();
    expect(readdirSync(dir).filter((f) => f.startsWith('env.json.corrupt-'))).toHaveLength(1);
    const env = createEnvelope({ taskId: 't1', seat: { resolvedModel: 'm1' } });
    const writtenEnv = writeEnvelope(dir, env);
    expect(readEnvelope(writtenEnv)?.taskId).toBe('t1');

    // W9-14 SinterFS
    const fsRoot = makeTmp('w9-sfs-');
    const sfs = SinterFS.open(fsRoot);
    try {
      const refDir = path.join(fsRoot, '.sinter', 'refs');
      mkdirSync(refDir, { recursive: true });
      writeFileSync(path.join(refDir, 'bad.json'), '[null]');
      expect(sfs.readRef('bad')).toBeNull();
      expect(readdirSync(refDir).filter((f) => f.startsWith('bad.json.corrupt-'))).toHaveLength(1);
    } finally {
      sfs.close();
    }

    // W9-15 PlanPublisher quarantines corrupt meta
    const planDir = makeTmp('w9-plan-');
    const planText = 'Plan body text for W9 verification. '.repeat(12);
    publishDiagnosePlan({ runDir: planDir, taskId: 'p1', planText });
    const metaPath = path.join(planDir, 'receipts', 'p1-plan.meta.json');
    writeFileSync(metaPath, '{corrupt');
    const repub = publishDiagnosePlan({ runDir: planDir, taskId: 'p1', planText });
    expect(repub.reused).toBe(false);
    expect(readdirSync(path.dirname(metaPath)).filter((f) => f.startsWith('p1-plan.meta.json.corrupt-'))).toHaveLength(1);

    // W9-16 CreativeJudgmentCalibration
    const cjPath = path.join(dir, 'cj.json');
    writeFileSync(cjPath, 'null');
    expect(() => loadCreativeJudgmentProfile(cjPath)).toThrow(/CREATIVE_JUDGMENT_PROFILE_SCHEMA_INVALID/);
    const profile = createCreativeJudgmentProfile();
    expect(() => persistCreativeJudgmentProfile(profile, cjPath)).toThrow(/UNQUARANTINED_CORRUPT_STATE/);

    // W9-17 SeedArchive
    const seedDir = path.join(dir, 'seeds');
    const sa = new SeedArchive(seedDir);
    await sa.saveSeed('ok', { prompt: 'hi' });
    writeFileSync(path.join(seedDir, 'ok.json'), '{corrupt');
    await expect(sa.saveSeed('ok', { prompt: 'overwrite' })).rejects.toThrow(/UNQUARANTINED_CORRUPT_STATE/);
    expect(await sa.listSeeds()).toEqual([]);

    // W9-18 ParsingCache
    const pcDir = path.join(dir, 'pc');
    mkdirSync(pcDir, { recursive: true });
    writeFileSync(path.join(pcDir, 'bad.json'), '[null]');
    const srcFile = path.join(dir, 'sample.ts');
    writeFileSync(srcFile, 'export const a = 1;');
    const pc = new ParsingCache(pcDir);
    expect(await pc.get(srcFile)).toBeNull();
    expect(readdirSync(pcDir).filter((f) => f.startsWith('bad.json.corrupt-'))).toHaveLength(1);

    // Tail: PolicyManifestStore atomic write leaves no PID-only .tmp
    const pmPath = path.join(dir, 'pm.json');
    await mutatePolicyManifest(() => undefined, pmPath);
    expect(readdirSync(dir).filter((f) => f.includes('.tmp'))).toEqual([]);

    // Tail: FootageLibrary refuses clobbering corrupt manifest
    const ftDir = path.join(dir, 'ft');
    mkdirSync(ftDir, { recursive: true });
    const ft = new FootageLibrary(ftDir);
    writeFileSync(path.join(ftDir, 'broken.json'), '{broken');
    expect(ft.problems()).toHaveLength(1);
  });

  it('W9-19..W9-21 & Comorbidity #4: fetch timeout covers body reads, cancels error/oversize bodies, and sets signals', async () => {
    // W9-19: NimaService timeout covers stalled post-header JSON body.
    const stallServer = createServer((req, res) => {
      if (req.url === '/health') {
        res.writeHead(200, { 'content-type': 'text/plain' });
        res.end('ok');
        return;
      }
      res.writeHead(200, { 'content-type': 'application/json' });
      res.write('{"score":');
    });
    await new Promise<void>((resolve) => stallServer.listen(0, '127.0.0.1', () => resolve()));
    const origFetch = globalThis.fetch;
    try {
      const nima = new NimaService();
      let sawAbort = false;
      vi.stubGlobal('fetch', async (url: string | URL, init?: RequestInit) => {
        if (String(url).endsWith('/health')) return new Response('ok', { status: 200 });
        return new Response(new ReadableStream({
          start(controller) {
            controller.enqueue(new TextEncoder().encode('{"score":'));
            init?.signal?.addEventListener('abort', () => {
              sawAbort = true;
              controller.error(new DOMException('aborted', 'AbortError'));
            });
            setTimeout(() => {
              const fake = new AbortController();
              fake.abort();
            }, 1);
          },
        }), { status: 200, headers: { 'content-type': 'application/json' } });
      });
      const origSetTimeout = globalThis.setTimeout;
      vi.spyOn(globalThis, 'setTimeout').mockImplementation(((fn: (...args: unknown[]) => void, ms?: number, ...rest: unknown[]) => {
        return origSetTimeout(fn, ms && ms >= 2000 ? 40 : ms, ...rest);
      }) as typeof setTimeout);
      const scoreResult = await nima.score(Buffer.from('img'));
      expect(scoreResult).toBeNull();
      expect(sawAbort).toBe(true);
    } finally {
      vi.stubGlobal('fetch', origFetch);
      stallServer.close();
    }

    // W9-20: vendorAssets cancels 503 and oversized Content-Length bodies
    let canceled503 = false;
    let canceledHuge = false;
    await expect(fetchPinnedRuntimeAsset('/vendor/gsap/3.15.0/gsap.min.js', async () => ({
      ok: false, status: 503, headers: new Headers(),
      body: { cancel: async () => { canceled503 = true; } },
    }) as unknown as Response)).rejects.toThrow(/HTTP 503/);
    expect(canceled503).toBe(true);
    await expect(fetchPinnedRuntimeAsset('/vendor/gsap/3.15.0/gsap.min.js', async () => ({
      ok: true, status: 200, headers: new Headers({ 'content-length': String(20 * 1024 * 1024) }),
      body: { cancel: async () => { canceledHuge = true; } },
    }) as unknown as Response)).rejects.toThrow(/content-length/);
    expect(canceledHuge).toBe(true);

    // W9-20: ProjectSerializer cancels 503 body
    let psCanceled = false;
    const ps = new ProjectSerializer();
    await expect(ps.importFromURL('https://example.com/p.json', async () => ({
      ok: false, status: 503, statusText: 'Unavailable', headers: new Headers(),
      body: { cancel: async () => { psCanceled = true; } },
    }) as unknown as Response)).rejects.toThrow(/503/);
    expect(psCanceled).toBe(true);

    // W9-21 & Comorbidity #4: PostHogClient, CampaignCli, sandboxFrame, UrlValidator pass AbortSignal
    const seenSignals: Array<AbortSignal | undefined> = [];
    const savedEnv = { ...process.env };
    try {
      process.env.SINTER_TELEMETRY_OPT_IN = '1';
      process.env.LIMINAL_POSTHOG_KEY = 'phc_x';
      process.env.LIMINAL_POSTHOG_HOST = 'https://ph.example.test';
      process.env.LIMINAL_POSTHOG_PERSONAL_API_KEY = 'phx_x';
      process.env.LIMINAL_POSTHOG_PROJECT_ID = '1';
      process.env.LIMINAL_POSTHOG_API_HOST = 'https://ph.example.test';
      vi.stubGlobal('fetch', async (_u: string | URL, init?: RequestInit) => {
        seenSignals.push(init?.signal ?? undefined);
        return new Response(JSON.stringify({ results: [] }), { status: 200, headers: { 'content-type': 'application/json' } });
      });
      await new PostHogClient().getVariantEngagementMetrics('v1');
      await runCampaignCliOwnerDecisionStart(
        { bridgeUrl: 'http://127.0.0.1:3000', ownerCredential: 'c', sessionId: 's', campaignRunId: 'r', briefId: 'b', revisionEvidenceId: 'e' },
        async (_u, init) => { seenSignals.push(init?.signal ?? undefined); return new Response('{}', { status: 200 }); },
      );
      await runCampaignCliOwnerDecision(
        { bridgeUrl: 'http://127.0.0.1:3000', ownerCredential: 'c', sessionId: 's', campaignRunId: 'r', briefId: 'b' },
        async (_u, init) => { seenSignals.push(init?.signal ?? undefined); return new Response('{}', { status: 200 }); },
      );
      await runCampaignCliContinuation(
        { bridgeUrl: 'http://127.0.0.1:3000', ownerCredential: 'c', sessionId: 's', campaignRunId: 'r' },
        async (_u, init) => { seenSignals.push(init?.signal ?? undefined); return new Response('{}', { status: 200 }); },
      );
      await fetchValidated('https://example.com/a', { allowedHosts: ['example.com'] }, async () => ({ address: '93.184.216.34', family: 4 }), async (_u, init) => {
        seenSignals.push(init?.signal ?? undefined);
        return new Response('ok', { status: 200 });
      });
      (globalThis as Record<string, unknown>).window = {};
      await loadSandboxLib('/vendor/culori/4.0.2/culori.min.js');
      expect(seenSignals).toHaveLength(6);
      expect(seenSignals.every((s) => s instanceof AbortSignal)).toBe(true);
    } finally {
      vi.stubGlobal('fetch', origFetch);
      delete (globalThis as Record<string, unknown>).window;
      for (const key of Object.keys(process.env)) {
        if (!(key in savedEnv)) delete process.env[key];
      }
      Object.assign(process.env, savedEnv);
    }

    // Silent TCP server closes cleanly on aborted AbortSignal check (verifies live socket abort path).
    const sockets: Socket[] = [];
    const silent = createTcpServer((sock) => { sockets.push(sock); });
    await new Promise<void>((resolve) => silent.listen(0, '127.0.0.1', () => resolve()));
    try {
      const addr = silent.address() as { port: number };
      await expect(fetch(`http://127.0.0.1:${addr.port}/`, { signal: AbortSignal.timeout(40) })).rejects.toThrow();
    } finally {
      for (const s of sockets) s.destroy();
      silent.close();
    }
  });

  it('Structural CI guardrail: no PID-only/fixed .tmp writers and no header-only clearTimeout before res.json()', () => {
    const srcRoot = path.resolve('src');
    const tmpOffenders: string[] = [];
    const clearTimeoutOffenders: string[] = [];
    const walk = (dir: string) => {
      for (const entry of readdirSync(dir, { withFileTypes: true })) {
        const full = path.join(dir, entry.name);
        if (entry.isDirectory()) { walk(full); continue; }
        if (!entry.name.endsWith('.ts')) continue;
        const rel = path.relative(srcRoot, full);
        const text = readFileSync(full, 'utf8');
        const lines = text.split('\n');
        lines.forEach((line, idx) => {
          if (/\.tmp['"`]|\.tmp-\$\{process\.pid\}['"`]/.test(line)
            && !/randomUUID|randomBytes|mintNonce|Date\.now|policy:|endsWith\('\.tmp'\)|\.tmp-/.test(line)) {
            tmpOffenders.push(`${rel}:${idx + 1}: ${line.trim()}`);
          }
          if (/const\s+temporary\s*=\s*`\$\{[^}]+\}\.(?:\$\{process\.pid\}\.)?tmp`/.test(line)
            && !/randomUUID|randomBytes|mintNonce/.test(line)) {
            tmpOffenders.push(`${rel}:${idx + 1}: ${line.trim()}`);
          }
        });
        if (/clearTimeout\s*\(/.test(text) && /\.json\s*\(/.test(text)) {
          if (/finally\s*\{\s*clearTimeout\([^)]+\);\s*\}\s*if\s*\(!\w+\.ok\)/.test(text)) {
            clearTimeoutOffenders.push(rel);
          }
        }
      }
    };
    walk(srcRoot);
    expect(tmpOffenders).toEqual([]);
    expect(clearTimeoutOffenders).toEqual([]);
  });
});
