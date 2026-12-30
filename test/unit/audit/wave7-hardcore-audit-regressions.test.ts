import { afterEach, describe, expect, it, vi } from 'vitest';
import Database from 'better-sqlite3';
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { Logger } from '../../../src/utils/Logger.js';
import { writeValidatedJsonSync } from '../../../src/utils/safeJsonStore.js';
import { nextQuarantinePath } from '../../../src/utils/fileLock.js';
import { FileCampaignLedgerPersistence } from '../../../src/creative-run/CampaignPersistence.js';
import { createAsyncD1OrderLedger, type D1DatabaseLike, type D1PreparedStatementLike } from '../../../src/kiln/D1OrderLedger.js';
import { EloTable } from '../../../src/atelier/EloTable.js';
import { LessonBandit } from '../../../src/atelier/LessonBandit.js';
import { DiskEvolutionLedgerAdapter, EvolutionLedger } from '../../../src/runtime-core/EvolutionLedger.js';
import { AestheticModel } from '../../../src/evolution/AestheticModel.js';
import { MapElites } from '../../../src/evolution/MapElites.js';
import { HarnessMemory } from '../../../src/harness/HarnessMemory.js';
import { clearRunState, readRunState, saveRunState, SemanticBoundary, type RunState } from '../../../src/harness/RunStateStore.js';
import { LLMModeAgent } from '../../../src/harness/agent/LLMModeAgent.js';
import { Status } from '../../../src/types/status.js';
import { findThreads } from '../../../src/atelier/GlassBeadGame.js';
import { getBanditStats, getRollingPerformance, recordRoutingOutcome, resetRoutingHydration } from '../../../src/routing/RoutingData.js';
import { createRoutingOutcomeAdmission } from '../../../src/routing/RoutingOutcomeAdmission.js';
import { IntuitionEngine } from '../../../src/intuition/IntuitionEngine.js';
import { ModelRotator } from '../../../src/atelier/ModelRotator.js';
import { PromptOrgan } from '../../../src/atelier/PromptOrgan.js';
import { checkAdherence } from '../../../src/atelier/ConductorCheck.js';
import { getMachinePersona, listPersonas } from '../../../src/atelier/PersonaFleet.js';
import { loadOrCreate } from '../../../src/atelier/RecipeBook.js';
import { confirmThreadSemantically, nameChampions } from '../../../src/atelier/NamingOrgan.js';
import { sweepRejects } from '../../../src/atelier/RejectRescue.js';
import { growTaxonomy } from '../../../src/atelier/TaxonomyGrowth.js';
import { emptyRegions } from '../../../src/atelier/LatentField.js';
import { PromptHistory } from '../../../src/config/PromptHistory.js';
import { FileOperationalMemoryBoundary } from '../../../src/runtime-core/OperationalMemoryBoundary.js';
import { FileDreamHoldoutVault } from '../../../src/dreaming/research/DreamHoldoutVault.js';
import { VotingEngine } from '../../../src/swarm/VotingEngine.js';
import { PreferenceEventLogger } from '../../../src/learning/PreferenceEventLogger.js';
import { NimaService } from '../../../src/learning/NimaService.js';
import { PostHogClient } from '../../../src/analytics/PostHogClient.js';
import { SecurityLogger } from '../../../src/security/SecurityLogger.js';
import { SwarmOrchestrator } from '../../../src/swarm/SwarmOrchestrator.js';
import { EventStore } from '../../../src/compost/EventStore.js';
import { AssetStore } from '../../../src/compost/AssetStore.js';

const temps: string[] = [];
function makeTmp(prefix: string): string {
  const dir = mkdtempSync(path.join(os.tmpdir(), prefix));
  temps.push(dir);
  return dir;
}

function makeTrackedErrorBody(): { stream: { cancel: () => Promise<void> }; cancelled: () => boolean } {
  let done = false;
  return {
    stream: { cancel: async () => { done = true; } },
    cancelled: () => done,
  };
}

function makeD1Adapter(db: Database.Database, opts: { withBatch?: boolean; hook?: (sql: string, run: () => Promise<unknown>) => Promise<unknown> } = {}): D1DatabaseLike {
  const adapter: D1DatabaseLike = {
    prepare(sql: string): D1PreparedStatementLike {
      let bound: unknown[] = [];
      const stmt: D1PreparedStatementLike = {
        bind(...values: unknown[]) { bound = values; return stmt; },
        async first<T>() { return (db.prepare(sql).get(...bound) as T | undefined) ?? null; },
        async run() {
          const exec = async () => db.prepare(sql).run(...bound);
          return opts.hook ? opts.hook(sql, exec) : exec();
        },
        async all<T>() { return { results: db.prepare(sql).all(...bound) as T[] }; },
      };
      return stmt;
    },
  };
  if (opts.withBatch) {
    adapter.batch = async (stmts: D1PreparedStatementLike[]) => {
      db.exec('BEGIN IMMEDIATE');
      try {
        const out: unknown[] = [];
        for (const s of stmts) out.push(await s.run());
        db.exec('COMMIT');
        return out;
      } catch (err) {
        db.exec('ROLLBACK');
        throw err;
      }
    };
  }
  return adapter;
}

function makeRunState(overrides: Partial<RunState> = {}): RunState {
  return {
    runId: 'w7-run',
    taskId: 'w7-task',
    taskTitle: 'T',
    taskDescription: 'D',
    status: Status.SUSPENDED,
    phase: SemanticBoundary.INTERRUPTED,
    stepsCompleted: 1,
    maxSteps: 4,
    continueUntilDone: false,
    startedAt: '2026-12-30T00:00:00.000Z',
    suspendedAt: '2026-12-30T00:01:00.000Z',
    exploredPaths: [],
    progressSummary: 'p',
    hadMutations: false,
    mutationApplied: false,
    mutatedFiles: [],
    ...overrides,
  };
}

afterEach(() => {
  vi.restoreAllMocks();
  for (const dir of temps.splice(0)) {
    try {
      const walk = (d: string) => {
        try { chmodSync(d, 0o755); } catch { /* ignore */ }
        for (const entry of readdirSync(d, { withFileTypes: true })) {
          const p = path.join(d, entry.name);
          if (entry.isDirectory()) walk(p);
          else { try { chmodSync(p, 0o644); } catch { /* ignore */ } }
        }
      };
      walk(dir);
    } catch { /* ignore */ }
    rmSync(dir, { recursive: true, force: true });
  }
});

describe('Wave 7 hardcore audit regressions (W7-01..W7-18 + comorbidities)', () => {
  it('W7-01, W7-02 & Comorbidity #5: D1OrderLedger guards stale non-batch renames, batch drain/_legacy_main races, and transient DDL failures', async () => {
    // W7-01: non-batch stale W2 never renames already-migrated 4-col main
    const db1 = new Database(':memory:');
    db1.exec('CREATE TABLE kiln_seen_webhook_events (event_id TEXT PRIMARY KEY, order_id TEXT, seen_at TEXT NOT NULL)');
    db1.prepare('INSERT INTO kiln_seen_webhook_events VALUES (?, ?, ?)').run('e_old', 'o1', '2026-01-01T00:00:00Z');
    let releaseW2!: () => void;
    let w2Ready!: () => void;
    const ready = new Promise<void>(r => { w2Ready = r; });
    const gate = new Promise<void>(r => { releaseW2 = r; });
    const w1 = createAsyncD1OrderLedger(makeD1Adapter(db1));
    const w2 = createAsyncD1OrderLedger(makeD1Adapter(db1, {
      hook: async (sql, run) => {
        if (sql.includes('RENAME TO kiln_seen_webhook_events_legacy')) {
          w2Ready();
          await gate;
        }
        return run();
      },
    }));
    const p2 = w2.hasSeenEvent('e_old', 'stripe');
    await ready;
    await w1.markEventSeen('evt_live', 'o_pf', 'printful-v2');
    releaseW2();
    await p2;
    expect(await w1.hasSeenEvent('evt_live', 'printful-v2')).toBe(true);
    expect(db1.prepare('SELECT COUNT(*) AS c FROM kiln_seen_webhook_events').get()).toEqual({ c: 2 });
    db1.close();

    // W7-02: d1.batch drain race + Case B _legacy_main collision retry cleanly
    const db2 = new Database(':memory:');
    db2.exec(`
      CREATE TABLE kiln_seen_webhook_events (event_id TEXT NOT NULL, rail TEXT NOT NULL DEFAULT '', order_id TEXT, seen_at TEXT NOT NULL, PRIMARY KEY (rail, event_id));
      CREATE TABLE kiln_seen_webhook_events_legacy (event_id TEXT PRIMARY KEY, order_id TEXT, seen_at TEXT NOT NULL);
      INSERT INTO kiln_seen_webhook_events_legacy VALUES ('e_leg', 'o1', '2026-01-01T00:00:00Z');
    `);
    const b1 = createAsyncD1OrderLedger(makeD1Adapter(db2, { withBatch: true }));
    let b2Paused = false;
    let b2Release!: () => void;
    const b2Gate = new Promise<void>(r => { b2Release = r; });
    let pb2!: Promise<boolean>;
    const b2Ready = new Promise<void>((r) => {
      const adapter = makeD1Adapter(db2, { withBatch: true });
      const origBatch = adapter.batch!.bind(adapter);
      adapter.batch = async (stmts) => {
        if (!b2Paused) { b2Paused = true; r(); await b2Gate; }
        return origBatch(stmts);
      };
      const ledger2 = createAsyncD1OrderLedger(adapter);
      pb2 = ledger2.hasSeenEvent('e_leg', '');
    });
    await b2Ready;
    expect(await b1.hasSeenEvent('e_leg', '')).toBe(true);
    b2Release();
    expect(await pb2).toBe(true);
    db2.close();

    const db3 = new Database(':memory:');
    db3.exec(`
      CREATE TABLE kiln_seen_webhook_events (event_id TEXT PRIMARY KEY, order_id TEXT, seen_at TEXT NOT NULL);
      CREATE TABLE kiln_seen_webhook_events_legacy (event_id TEXT PRIMARY KEY, order_id TEXT, seen_at TEXT NOT NULL);
      INSERT INTO kiln_seen_webhook_events VALUES ('e_m', 'o1', '2026-01-01T00:00:00Z');
      INSERT INTO kiln_seen_webhook_events_legacy VALUES ('e_l', 'o2', '2026-01-01T00:00:00Z');
    `);
    let injected = false;
    const cAdapter = makeD1Adapter(db3, { withBatch: true });
    const origCBatch = cAdapter.batch!.bind(cAdapter);
    cAdapter.batch = async (stmts) => {
      if (!injected) {
        injected = true;
        db3.exec('CREATE TABLE kiln_seen_webhook_events_legacy_main (event_id TEXT PRIMARY KEY, order_id TEXT, seen_at TEXT NOT NULL)');
      }
      return origCBatch(stmts);
    };
    const lc = createAsyncD1OrderLedger(cAdapter);
    expect(await lc.hasSeenEvent('e_m', '')).toBe(true);
    expect(await lc.hasSeenEvent('e_l', '')).toBe(true);
    db3.close();

    // Comorbidity #5: transient non-already-exists DDL error throws and resets schemaPromise
    const db4 = new Database(':memory:');
    let failOnce = true;
    const ddlLedger = createAsyncD1OrderLedger(makeD1Adapter(db4, {
      hook: async (sql, run) => {
        if (failOnce && sql.includes('idx_kiln_orders_status')) {
          failOnce = false;
          throw new Error('D1_TRANSIENT_IO_ERROR');
        }
        return run();
      },
    }));
    await expect(ddlLedger.hasSeenEvent('x', 'stripe')).rejects.toThrow(/D1_TRANSIENT_IO_ERROR/);
    expect(await ddlLedger.hasSeenEvent('x', 'stripe')).toBe(false);
    expect(db4.prepare("SELECT name FROM sqlite_master WHERE type='table' AND name='kiln_seen_webhook_events'").get()).toEqual({ name: 'kiln_seen_webhook_events' });
    db4.close();
  });

  it('W7-03, W7-04 & W7-05: EloTable, LessonBandit, EvolutionLedger, AestheticModel, and MapElites keep schema symmetry and rollback', async () => {
    vi.spyOn(Logger, 'warn').mockImplementation(() => {});
    const dir = makeTmp('w7-sync-');

    const eloArr = path.join(dir, 'elo-arr.json');
    writeFileSync(eloArr, '[]');
    const eArr = new EloTable(eloArr);
    eArr.record('winner', 'loser');
    expect(readdirSync(dir).filter(n => n.startsWith('elo-arr.json.corrupt-'))).toHaveLength(1);
    expect(new EloTable(eloArr).rating('winner')).toBe(1012);

    vi.spyOn(Date, 'now').mockReturnValue(1700000000222);
    const eloBlock = path.join(dir, 'elo-blk.json');
    writeFileSync(eloBlock, '{corrupt');
    mkdirSync(`${eloBlock}.corrupt-1700000000222`);
    writeFileSync(path.join(`${eloBlock}.corrupt-1700000000222`, 'k'), 'x');
    const eBlk = new EloTable(eloBlock);
    eBlk.record('w', 'l');
    expect(eBlk.rating('w')).toBe(1000);
    expect(readFileSync(eloBlock, 'utf8')).toBe('{corrupt');

    const lbBad = path.join(dir, 'lb-bad.json');
    writeFileSync(lbBad, '{"posteriors":"abc","history":"xyz"}');
    const lb = new LessonBandit(lbBad);
    lb.recordOutcome({ turn: 1, domain: 'p5', lessonIds: ['l1'], win: true });
    expect(lb.stats().lessons).toBe(1);
    expect(readdirSync(dir).filter(n => n.startsWith('lb-bad.json.corrupt-'))).toHaveLength(1);

    const lbBlock = path.join(dir, 'lb-blk.json');
    writeFileSync(lbBlock, '{corrupt');
    mkdirSync(`${lbBlock}.corrupt-1700000000222`);
    writeFileSync(path.join(`${lbBlock}.corrupt-1700000000222`, 'k'), 'x');
    const lbB = new LessonBandit(lbBlock);
    lbB.recordOutcome({ turn: 1, domain: 'p5', lessonIds: ['l1'], win: true });
    expect(lbB.outcomesFor('l1')).toBe(0);

    const evoBlock = path.join(dir, 'evo-blk.json');
    writeFileSync(evoBlock, '{corrupt');
    mkdirSync(`${evoBlock}.corrupt-1700000000222`);
    writeFileSync(path.join(`${evoBlock}.corrupt-1700000000222`, 'k'), 'x');
    const evo = new EvolutionLedger(new DiskEvolutionLedgerAdapter(evoBlock));
    expect(evo.recordAdaptation({ id: 'a1', patternName: 'good-pattern', description: 'safe desc', success: true })).toEqual({ accepted: false, reason: 'persistence_blocked' });

    const badBeh = path.join(dir, 'am-bad.json');
    writeFileSync(badBeh, JSON.stringify([{ behavior: ['not-a-num'], rating: 4, domain: 'p5' }]));
    const am = new AestheticModel();
    await expect(am.load(badBeh)).rejects.toThrow(/AESTHETIC_MODEL_CORRUPT/);
    expect(am.predict([0.5], { domain: 'p5' })).toBe(0.5);

    const corruptB = path.join(dir, 'me-bad.json');
    const freshC = path.join(dir, 'me-good.json');
    writeFileSync(corruptB, '{bad');
    const me = new MapElites([4, 4]);
    await expect(me.load(corruptB)).rejects.toThrow(/MAP_ELITES_CORRUPT/);
    me.insert('x', [0.1, 0.1], 0.5);
    await me.save(freshC);
    expect(existsSync(freshC)).toBe(true);
  });

  it('W7-06 & W7-07: HarnessMemory sanitizes non-string episode.code, protects uninitialized saves, and clears hasSaveError on recovery', async () => {
    const dir = makeTmp('w7-hm-');
    const memFile = path.join(dir, 'harness-memory.json');
    writeFileSync(memFile, JSON.stringify({
      version: 2,
      tasks: [],
      adaptations: [],
      patterns: [],
      episodes: [{ id: 'e1', type: 'generation', timestamp: '2026-01-01T00:00:00Z', code: null }],
      stats: { totalGenerations: 0, totalConversations: 0, totalFailures: 0, totalAdaptations: 0 },
    }));
    const hm1 = new HarnessMemory(dir);
    await hm1.initialize();
    const res1 = await hm1.save();
    expect(res1.isOk()).toBe(true);

    const uninitDir = makeTmp('w7-hm-uninit-');
    const uninitFile = path.join(uninitDir, 'harness-memory.json');
    writeFileSync(uninitFile, '{precious-corrupt');
    const hm2 = new HarnessMemory(uninitDir);
    expect((await hm2.save()).isErr()).toBe(true);
    expect(readFileSync(uninitFile, 'utf8')).toBe('{precious-corrupt');

    const recDir = makeTmp('w7-hm-rec-');
    const recFile = path.join(recDir, 'harness-memory.json');
    writeFileSync(recFile, JSON.stringify({ version: 2, tasks: [], adaptations: [], patterns: [], episodes: [], stats: { totalGenerations: 7, totalConversations: 0, totalFailures: 0, totalAdaptations: 0 } }));
    chmodSync(recFile, 0o000);
    const hm3 = new HarnessMemory(recDir);
    await hm3.initialize();
    expect(hm3.hasSaveError).toBe(true);
    chmodSync(recFile, 0o644);
    await hm3.initialize();
    expect(hm3.hasSaveError).toBe(false);
  });

  it('W7-08 & W7-09: RunStateStore validates status/fingerprint and LLMModeAgent fails when checkpoint clear fails', async () => {
    vi.spyOn(Logger, 'warn').mockImplementation(() => {});
    vi.spyOn(Logger, 'error').mockImplementation(() => {});
    const dir = makeTmp('w7-rs-');
    const omx = path.join(dir, '.omx');
    mkdirSync(omx, { recursive: true });
    const f = path.join(omx, 'run-state.json');

    writeFileSync(f, JSON.stringify(makeRunState({ workspaceFingerprint: {} as never })));
    await expect(readRunState(dir)).rejects.toThrow(/Corrupt run-state file/);

    writeFileSync(f, JSON.stringify({ status: 'totally_bogus_status', payload: 'precious' }));
    await expect(clearRunState(dir)).rejects.toThrow(/Corrupt run-state file/);
    expect(readFileSync(f, 'utf8')).toContain('precious');

    const origCwd = process.cwd();
    const agentDir = makeTmp('w7-agent-');
    await saveRunState(makeRunState({ runId: 'r-stale', taskId: 't-stale' }), agentDir);
    chmodSync(path.join(agentDir, '.omx'), 0o555);
    process.chdir(agentDir);
    try {
      const llm = {
        getConfig: () => ({ model: 'test' }),
        complete: async () => ({ text: JSON.stringify({ thought: 'done', tool: 'complete', params: {}, expectedResult: 'ok' }) }),
      };
      const agent = new LLMModeAgent(llm as never);
      const session = await agent.executeTask({ id: 't-stale', title: 'T', description: 'D', maxSteps: 2, approved: true } as never);
      expect(session.status).toBe(Status.FAILED);
      expect(session.exitReason).toBe('checkpoint-clear-failed');
      expect((await readRunState(agentDir))?.runId).toBe('r-stale');
    } finally {
      process.chdir(origCwd);
      chmodSync(path.join(agentDir, '.omx'), 0o755);
    }
  });

  it('W7-10..W7-15: safeJsonStore mode, GlassBeadGame threads, RoutingData dedup, IntuitionEngine normalization, ModelRotator schema, CampaignPersistence quarantine race', async () => {
    vi.spyOn(Logger, 'warn').mockImplementation(() => {});
    const dir = makeTmp('w7-cons-');

    // W7-10
    const modeFile = path.join(dir, 'secret.json');
    writeValidatedJsonSync(modeFile, { ok: true }, x => x, { mode: 0o600 });
    expect(statSync(modeFile).mode & 0o777).toBe(0o600);

    // W7-11
    const gDir = path.join(dir, 'game');
    const gState = path.join(gDir, '.omx', 'atelier', 'game');
    mkdirSync(gState, { recursive: true });
    writeFileSync(path.join(gState, 'beads.json'), '[]');
    writeFileSync(path.join(gState, 'threads.json'), '{precious-corrupt-threads');
    expect(findThreads(gDir)).toEqual([]);
    expect(readdirSync(gState).filter(n => n.startsWith('threads.json.corrupt-'))).toHaveLength(1);

    // W7-12
    const origRouting = process.env.SINTER_ROUTING_DIR;
    const rDir = path.join(dir, 'routing');
    mkdirSync(rDir, { recursive: true });
    process.env.SINTER_ROUTING_DIR = rDir;
    try {
      writeFileSync(path.join(rDir, 'revideo.json'), '{corrupt-revideo');
      resetRoutingHydration();
      const beforePulls = getBanditStats('revideo').local.pulls;
      const sha = 'a'.repeat(64);
      const mkRec = (score: number, dHex: string) => ({
        domain: 'revideo' as const, model: 'local' as const, qualityScore: score, timestamp: '2026-12-30T00:00:00.000Z',
        admission: createRoutingOutcomeAdmission({
          role: 'generator', domain: 'revideo', model: 'local', criterionScore: score,
          ownerDecision: 'accepted', artifactDigest: dHex.repeat(64), evidenceDigest: sha, decisionDigest: sha,
          rendered: true, identityValid: true, digestMatched: true, degraded: false,
        }),
      });
      await recordRoutingOutcome(mkRec(0.8, '1'));
      await recordRoutingOutcome(mkRec(0.82, '2'));
      expect(getBanditStats('revideo').local.pulls - beforePulls).toBe(2);
      writeFileSync(path.join(rDir, 'html.json'), '[null,null,null,null,null]');
      expect(await getRollingPerformance('html')).toBeNull();
    } finally {
      if (origRouting === undefined) delete process.env.SINTER_ROUTING_DIR;
      else process.env.SINTER_ROUTING_DIR = origRouting;
      resetRoutingHydration();
    }

    // W7-13
    const intFile = path.join(dir, 'norm.json');
    const eng = new IntuitionEngine({ dreamingEnabled: false });
    await eng.save(intFile);
    chmodSync(intFile, 0o000);
    await eng.load(`${dir}/./norm.json`);
    chmodSync(intFile, 0o644);
    await expect(eng.save(intFile)).rejects.toThrow(/INTUITION_STATE_BLOCKED/);

    const badSub = path.join(dir, 'bad-sub.json');
    writeFileSync(badSub, JSON.stringify({ version: 1, thompson: { arms: [null] }, cache: { entries: [] }, consolidator: { patterns: [] }, worldModel: { observations: [] }, proceduralTier: { routines: [] } }));
    const seeded = new IntuitionEngine({ dreamingEnabled: false });
    seeded.getModelSampler().update('m1', 0.9);
    expect(await seeded.load(badSub)).toBe(false);
    expect(seeded.getModelSampler().totalPulls).toBe(1);
    expect(readdirSync(dir).filter(n => n.startsWith('bad-sub.json.corrupt-'))).toHaveLength(1);

    // W7-14
    const rotDir = path.join(dir, 'rot');
    const rotStateDir = path.join(rotDir, '.omx', 'atelier', 'prompts');
    mkdirSync(rotStateDir, { recursive: true });
    writeFileSync(path.join(rotStateDir, 'rotation-state.json'), JSON.stringify({ currentIndex: -100, waveCount: 0, modelScores: { m1: { total: 1, count: 1 } } }));
    const rot = new ModelRotator(rotDir);
    expect(() => rot.recordOutcome('m1', 'p5', 0.8)).not.toThrow();
    expect(readdirSync(rotStateDir).filter(n => n.startsWith('rotation-state.json.corrupt-'))).toHaveLength(1);

    // W7-15
    const campDir = path.join(dir, 'camp');
    const camp = new FileCampaignLedgerPersistence(campDir);
    for (let i = 0; i < 40; i++) {
      await camp.write('race-k', '{corrupt');
      await Promise.all([camp.quarantine('race-k'), camp.write('race-k', '{"valid":true}')]);
      expect(await camp.read('race-k')).toBe('{"valid":true}');
    }
    vi.spyOn(Date, 'now').mockReturnValue(1700000000777);
    const srcHashPath = path.join(campDir, readdirSync(campDir).find(n => n.endsWith('.json'))!);
    mkdirSync(`${srcHashPath}.corrupt-1700000000777`);
    expect(nextQuarantinePath(srcHashPath, '-', { skipDirectories: true })).not.toBe(`${srcHashPath}.corrupt-1700000000777`);
  });

  it('W7-16, W7-17 & W7-18: atelier stores quarantine corrupt files, kill switch fails closed, NamingOrgan cancels bodies & locks moves', async () => {
    vi.spyOn(Logger, 'warn').mockImplementation(() => {});
    const dir = makeTmp('w7-atelier-');
    const gameDir = path.join(dir, '.omx', 'atelier', 'game');
    const promptDir = path.join(dir, '.omx', 'atelier', 'prompts');
    const lessonsDir = path.join(dir, '.omx', 'atelier', 'lessons');
    const personaDir = path.join(dir, '.omx', 'atelier', 'personas');
    mkdirSync(gameDir, { recursive: true });
    mkdirSync(promptDir, { recursive: true });
    mkdirSync(lessonsDir, { recursive: true });
    mkdirSync(personaDir, { recursive: true });

    // W7-16
    writeFileSync(path.join(promptDir, 'organ-state.json'), '{corrupt');
    const po = new PromptOrgan(dir, 1);
    po.save();
    expect(readdirSync(promptDir).filter(n => n.startsWith('organ-state.json.corrupt-'))).toHaveLength(1);

    writeFileSync(path.join(personaDir, 'active-persona.json'), '{corrupt');
    writeFileSync(path.join(personaDir, 'registry.json'), '{corrupt');
    getMachinePersona(dir);
    listPersonas(dir);
    expect(readdirSync(personaDir).filter(n => n.includes('.corrupt-'))).toHaveLength(2);

    writeFileSync(path.join(gameDir, 'recipes.json'), '{corrupt');
    loadOrCreate(dir);
    expect(readdirSync(gameDir).filter(n => n.startsWith('recipes.json.corrupt-'))).toHaveLength(1);

    writeFileSync(path.join(gameDir, 'plates.json'), '{corrupt');
    await nameChampions(dir);
    expect(readdirSync(gameDir).filter(n => n.startsWith('plates.json.corrupt-'))).toHaveLength(1);

    const failDir = path.join(dir, 'failures');
    mkdirSync(failDir, { recursive: true });
    writeFileSync(path.join(lessonsDir, 'rescue-patterns.json'), '{corrupt');
    await sweepRejects(dir, { failuresDir: failDir, llm: false });
    expect(readdirSync(lessonsDir).filter(n => n.startsWith('rescue-patterns.json.corrupt-'))).toHaveLength(1);

    rmSync(path.join(gameDir, 'plates.json'), { force: true });
    mkdirSync(path.join(gameDir, 'plates.json'));
    expect(() => growTaxonomy(dir)).toThrow(/EISDIR/);
    rmSync(path.join(gameDir, 'plates.json'), { recursive: true });

    // W7-17
    const cs = path.join(gameDir, 'conductor.state');
    writeFileSync(cs, JSON.stringify({ enabled: false }));
    chmodSync(cs, 0o000);
    expect((po as unknown as { conductorLaneOpen: () => boolean }).conductorLaneOpen()).toBe(false);
    chmodSync(cs, 0o644);
    writeFileSync(cs, '{corrupt-disabled-state');
    writeFileSync(path.join(lessonsDir, 'trend.jsonl'), `${JSON.stringify({ ts: '2026-12-30T00:00:00Z', axes: 'D=4 A=4 R=4 N=4', artifact: 'a1' })}\n`);
    checkAdherence(dir, { primary: 'p5', secondary: 'glsl', ts: '2026-12-30T00:00:00Z' }, { ts: '2026-12-30T00:01:00Z', domains: ['p5', 'glsl'], axes: 'D=5 A=5 R=5 N=5', artifact: 'a2' });
    expect(JSON.parse(readFileSync(cs, 'utf8')).enabled).toBe(false);
    expect(readdirSync(gameDir).filter(n => n.startsWith('conductor.state.corrupt-'))).toHaveLength(1);

    // W7-18: NamingOrgan cancels non-ok body
    const tracked = makeTrackedErrorBody();
    writeFileSync(path.join(gameDir, 'moves.json'), JSON.stringify([{ at: 't1', kind: 'pairing', thread: { a: 'b1', b: 'b2', domainA: 'p5', domainB: 'glsl', similarity: 0.99 }, output: 'x' }]));
    const artA = path.join(dir, 'artA');
    const artB = path.join(dir, 'artB');
    mkdirSync(artA, { recursive: true });
    mkdirSync(artB, { recursive: true });
    writeFileSync(path.join(artA, 'source.txt'), 'a');
    writeFileSync(path.join(artB, 'source.txt'), 'b');
    writeFileSync(path.join(gameDir, 'beads.json'), JSON.stringify([{ id: 'b1', dir: artA, domain: 'p5' }, { id: 'b2', dir: artB, domain: 'glsl' }]));
    await confirmThreadSemantically(dir, { fetchImpl: async () => ({ ok: false, json: async () => ({}), body: tracked.stream }) });
    expect(tracked.cancelled()).toBe(true);

    // LatentField quarantines corrupt beads.json
    writeFileSync(path.join(gameDir, 'beads.json'), '{corrupt-beads');
    expect(emptyRegions(dir)).toEqual([]);
    expect(readdirSync(gameDir).filter(n => n.startsWith('beads.json.corrupt-'))).toHaveLength(1);
  });

  it('Stop Condition #2 & Blind Spots: non-LLM fetch body drains, non-atelier stores, VotingEngine atomic load, PreferenceEventLogger clone, and AssetStore locking', async () => {
    vi.spyOn(Logger, 'warn').mockImplementation(() => {});
    const dir = makeTmp('w7-repo-');

    // Non-LLM fetch body cancellation
    const b1 = makeTrackedErrorBody();
    const b2 = makeTrackedErrorBody();
    const b3 = makeTrackedErrorBody();
    const b4 = makeTrackedErrorBody();
    const fetchSpy = vi.spyOn(globalThis, 'fetch');

    fetchSpy.mockResolvedValueOnce({ ok: false, status: 503, body: b1.stream } as never);
    const nima = new NimaService();
    expect(await nima.isAvailable()).toBe(false);
    expect(b1.cancelled()).toBe(true);

    const origPh = {
      opt: process.env.SINTER_TELEMETRY_OPT_IN,
      key: process.env.LIMINAL_POSTHOG_PERSONAL_API_KEY,
      proj: process.env.LIMINAL_POSTHOG_PROJECT_ID,
      api: process.env.LIMINAL_POSTHOG_API_HOST,
    };
    process.env.SINTER_TELEMETRY_OPT_IN = '1';
    process.env.LIMINAL_POSTHOG_PERSONAL_API_KEY = 'k';
    process.env.LIMINAL_POSTHOG_PROJECT_ID = 'p';
    process.env.LIMINAL_POSTHOG_API_HOST = 'http://127.0.0.1:1';
    try {
      fetchSpy.mockResolvedValueOnce({ ok: false, status: 503, body: b2.stream } as never);
      const ph = new PostHogClient();
      expect(await ph.getVariantEngagementMetrics('v1')).toBeNull();
      expect(b2.cancelled()).toBe(true);
    } finally {
      if (origPh.opt === undefined) delete process.env.SINTER_TELEMETRY_OPT_IN; else process.env.SINTER_TELEMETRY_OPT_IN = origPh.opt;
      if (origPh.key === undefined) delete process.env.LIMINAL_POSTHOG_PERSONAL_API_KEY; else process.env.LIMINAL_POSTHOG_PERSONAL_API_KEY = origPh.key;
      if (origPh.proj === undefined) delete process.env.LIMINAL_POSTHOG_PROJECT_ID; else process.env.LIMINAL_POSTHOG_PROJECT_ID = origPh.proj;
      if (origPh.api === undefined) delete process.env.LIMINAL_POSTHOG_API_HOST; else process.env.LIMINAL_POSTHOG_API_HOST = origPh.api;
    }

    fetchSpy.mockResolvedValueOnce({ ok: false, status: 500, body: b3.stream } as never);
    const sl = new SecurityLogger({ siemEndpoint: 'http://127.0.0.1:1' });
    await expect((sl as unknown as { sendToSIEM: (e: unknown) => Promise<void> }).sendToSIEM({ type: 'test' })).rejects.toThrow(/SIEM returned 500/);
    expect(b3.cancelled()).toBe(true);

    fetchSpy.mockResolvedValueOnce({ ok: false, status: 500, statusText: 'Err', body: b4.stream } as never);
    const sw = new SwarmOrchestrator({ ollamaHost: 'http://127.0.0.1:1' } as never);
    await expect((sw as unknown as { defaultOllamaCaller: (m: string, s: string, u: string) => Promise<string> }).defaultOllamaCaller('m', 's', 'u')).rejects.toThrow(/Ollama API error/);
    expect(b4.cancelled()).toBe(true);
    fetchSpy.mockRestore();

    // PromptHistory quarantines corrupt history.json
    const hFile = path.join(dir, 'history.json');
    writeFileSync(hFile, '{corrupt-history');
    const hist = new PromptHistory(hFile);
    await hist.add('new prompt');
    expect(await hist.getRecent()).toEqual(['new prompt']);
    expect(readdirSync(dir).filter(n => n.startsWith('history.json.corrupt-'))).toHaveLength(1);

    // OperationalMemoryBoundary + DreamHoldoutVault fail closed on corrupt
    const ombFile = path.join(dir, 'omb.json');
    writeFileSync(ombFile, '{corrupt-omb');
    await expect(new FileOperationalMemoryBoundary(ombFile).preserve(Buffer.from('x'), 'harness-memory-v2')).rejects.toThrow();
    const hvFile = path.join(dir, 'hv.json');
    writeFileSync(hvFile, '{corrupt-hv');
    expect(() => new FileDreamHoldoutVault(hvFile, 'secret').assign('agg-1')).toThrow();

    // VotingEngine preserves prior in-memory history on corrupt attachLedger
    const goodLedger = path.join(dir, 'vote-good.json');
    const badLedger = path.join(dir, 'vote-bad.json');
    writeFileSync(goodLedger, JSON.stringify({ schema: 'liminal.voting-calibration.v1', records: [{ expertId: 'e1', domain: 'p5', correctVotes: 2, totalVotes: 3, lastUpdated: '2026-12-30T00:00:00Z' }], outcomes: ['o1'] }));
    writeFileSync(badLedger, '{corrupt-vote');
    VotingEngine.attachLedger(goodLedger);
    expect(VotingEngine.hasOutcome('o1')).toBe(true);
    expect(() => VotingEngine.attachLedger(badLedger)).toThrow(/not valid JSON/);
    expect(VotingEngine.hasOutcome('o1')).toBe(true);
    VotingEngine.detachLedger();

    // PreferenceEventLogger returns defensive clone
    const prefDir = path.join(dir, 'prefs');
    const pel = new PreferenceEventLogger({ prefDir });
    await pel.log({ action: 'favorite', artifactId: 'a1' });
    const evs = await pel.getEvents();
    evs.pop();
    expect(await pel.getEvents()).toHaveLength(1);

    // AssetStore repairs tampered blob cleanly under lock without false quarantine
    const compostDir = path.join(dir, 'compost');
    const es = new EventStore({ projectRoot: compostDir });
    es.init();
    const as = new AssetStore(es);
    const saved = as.storeContent(Buffer.from('asset-payload-w7'), 'a.txt', 'text/plain');
    writeFileSync(saved.storedPath, 'TAMPERED');
    const repaired = as.storeContent(Buffer.from('asset-payload-w7'), 'a.txt', 'text/plain');
    expect(repaired.isNew).toBe(true);
    expect(as.getContentAsString(saved.hash)).toBe('asset-payload-w7');
    es.close();
  });
});
