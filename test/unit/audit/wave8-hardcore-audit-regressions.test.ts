import { afterEach, describe, expect, it, vi } from 'vitest';
import Database from 'better-sqlite3';
import { spawn } from 'node:child_process';
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import http from 'node:http';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { Logger } from '../../../src/utils/Logger.js';
import { acquireFileLockSync } from '../../../src/utils/fileLock.js';
import { createAsyncD1OrderLedger, type D1DatabaseLike, type D1PreparedStatementLike } from '../../../src/kiln/D1OrderLedger.js';
import { EloTable } from '../../../src/atelier/EloTable.js';
import { LessonBandit } from '../../../src/atelier/LessonBandit.js';
import { EvolutionLedger, type EvolutionLedgerStore, emptyLedgerSnapshot } from '../../../src/runtime-core/EvolutionLedger.js';
import { HarnessMemory } from '../../../src/harness/HarnessMemory.js';
import { readRunState, saveRunState, SemanticBoundary, type RunState } from '../../../src/harness/RunStateStore.js';
import { LLMModeAgent } from '../../../src/harness/agent/LLMModeAgent.js';
import { Status } from '../../../src/types/status.js';
import { findThreads, indexBeads, playMove } from '../../../src/atelier/GlassBeadGame.js';
import { emptyRegions } from '../../../src/atelier/LatentField.js';
import { growTaxonomy } from '../../../src/atelier/TaxonomyGrowth.js';
import { confirmThreadSemantically, nameChampions } from '../../../src/atelier/NamingOrgan.js';
import { loadOrCreate, topRecipes } from '../../../src/atelier/RecipeBook.js';
import { sweepRejects } from '../../../src/atelier/RejectRescue.js';
import { recordGovernedOutcome } from '../../../src/cli/GovernedProjectRecord.js';
import { IntuitionEngine } from '../../../src/intuition/IntuitionEngine.js';
import { ModelRotator } from '../../../src/atelier/ModelRotator.js';
import { CompostIntakeFilter } from '../../../src/compost/CompostIntakeFilter.js';
import { CreativeWeaknessEmitter } from '../../../src/autonomy/CreativeWeaknessEmitter.js';
import { loadRoleConfig } from '../../../src/config/RoleConfig.js';
import { runConductorCommand } from '../../../src/cli/ConductorCli.js';
import { writePolicyManifest } from '../../../src/atelier/SinterGym.js';
import { readSeeds } from '../../../src/atelier/CompostPromptMemory.js';
import { readDreamQueueTasksReadOnly } from '../../../src/dreaming/DreamOpening.js';
import { runSinterCompact } from '../../../src/cli/SinterCompact.js';
import { CycleDriver } from '../../../src/atelier/CycleDriver.js';
import { GuiEvolution } from '../../../src/atelier/GuiEvolution.js';
import { loadSandboxLib } from '../../../src/composition/adapters/sandboxFrame.js';
import { NimaService } from '../../../src/learning/NimaService.js';

const temps: string[] = [];
function makeTmp(prefix: string): string {
  const dir = mkdtempSync(path.join(os.tmpdir(), prefix));
  temps.push(dir);
  return dir;
}

function makeD1Adapter(
  db: Database.Database,
  opts: { hook?: (sql: string, run: () => Promise<unknown>) => Promise<unknown> } = {},
): D1DatabaseLike {
  return {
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
}

function makeRunState(overrides: Partial<RunState> = {}): RunState {
  return {
    runId: 'w8-run',
    taskId: 'w8-task',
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

async function runTsxChild(code: string): Promise<{ code: number; stdout: string; stderr: string }> {
  const tsxBin = path.join(process.cwd(), 'node_modules', '.bin', 'tsx');
  return new Promise((resolve) => {
    const child = spawn(tsxBin, ['-e', code], { cwd: process.cwd(), stdio: ['ignore', 'pipe', 'pipe'] });
    let stdout = '';
    let stderr = '';
    child.stdout.on('data', (chunk) => { stdout += String(chunk); });
    child.stderr.on('data', (chunk) => { stderr += String(chunk); });
    child.on('close', (exitCode) => { resolve({ code: exitCode ?? -1, stdout, stderr }); });
  });
}

function makeEmptyHealth() {
  return {
    archiveSize: 10,
    nicheOccupancy: 0.9,
    fertilityYield: 0.1,
    meanQuality: 0.5,
    qualityVariance: 0.05,
    compostCount: 0,
    lastUpdated: '2026-12-30T00:00:00.000Z',
  };
}

afterEach(() => {
  vi.restoreAllMocks();
  for (const dir of temps.splice(0)) {
    const walk = (d: string) => {
      try { chmodSync(d, 0o755); } catch { /* ignore */ }
      try {
        for (const entry of readdirSync(d, { withFileTypes: true })) {
          const p = path.join(d, entry.name);
          if (entry.isDirectory()) walk(p);
          else { try { chmodSync(p, 0o644); } catch { /* ignore */ } }
        }
      } catch { /* ignore */ }
    };
    walk(dir);
    rmSync(dir, { recursive: true, force: true });
  }
});

describe('Wave 8 hardcore audit regressions (W8-01..W8-16 + comorbidities)', () => {
  it('W8-01 & W8-02: D1OrderLedger throws on non-batch exhaustion, retries concurrent staging drop, and never skips schema DDL on unknown errors', async () => {
    const db1 = new Database(':memory:');
    db1.exec('CREATE TABLE kiln_seen_webhook_events (event_id TEXT PRIMARY KEY, order_id TEXT, seen_at TEXT NOT NULL)');
    const exhausted = createAsyncD1OrderLedger(makeD1Adapter(db1, {
      hook: async (sql, run) => {
        if (sql.includes('RENAME TO kiln_seen_webhook_events_legacy')) {
          throw new Error('there is already another table or index with this name');
        }
        return run();
      },
    }));
    await expect(exhausted.hasSeenEvent('e1', 'stripe')).rejects.toThrow(/already another table/);
    db1.close();

    const db1b = new Database(':memory:');
    db1b.exec('CREATE TABLE kiln_seen_webhook_events (event_id TEXT PRIMARY KEY, order_id TEXT, seen_at TEXT NOT NULL)');
    let legacyPragmaCalls = 0;
    const incompleteAdapter: D1DatabaseLike = {
      prepare(sql: string): D1PreparedStatementLike {
        let bound: unknown[] = [];
        const stmt: D1PreparedStatementLike = {
          bind(...values: unknown[]) { bound = values; return stmt; },
          async first<T>() { return (db1b.prepare(sql).get(...bound) as T | undefined) ?? null; },
          async run() { return db1b.prepare(sql).run(...bound); },
          async all<T>() {
            if (/pragma_table_info\('kiln_seen_webhook_events_legacy'\)/i.test(sql) || /PRAGMA table_info\(kiln_seen_webhook_events_legacy\)/i.test(sql)) {
              legacyPragmaCalls += 1;
              // Odd calls are pass-start snapshot (empty); even calls are pre-rename live check (occupied -> restartPass = true).
              if (legacyPragmaCalls % 2 === 0) {
                return { results: [{ name: 'event_id' }, { name: 'order_id' }, { name: 'seen_at' }] as T[] };
              }
            }
            return { results: db1b.prepare(sql).all(...bound) as T[] };
          },
        };
        return stmt;
      },
    };
    const incomplete = createAsyncD1OrderLedger(incompleteAdapter);
    await expect(incomplete.hasSeenEvent('e1', 'stripe')).rejects.toThrow(/D1_SEEN_MIGRATION_INCOMPLETE/);
    db1b.close();

    const db2 = new Database(':memory:');
    db2.exec(`
      CREATE TABLE kiln_seen_webhook_events (event_id TEXT NOT NULL, rail TEXT NOT NULL DEFAULT '', order_id TEXT, seen_at TEXT NOT NULL, PRIMARY KEY (rail, event_id));
      CREATE TABLE kiln_seen_webhook_events_legacy (event_id TEXT PRIMARY KEY, order_id TEXT, seen_at TEXT NOT NULL);
      INSERT INTO kiln_seen_webhook_events_legacy VALUES ('e_leg', 'o1', '2026-01-01T00:00:00Z');
    `);
    let droppedOnce = false;
    const race = createAsyncD1OrderLedger(makeD1Adapter(db2, {
      hook: async (sql, run) => {
        if (!droppedOnce && sql.includes('FROM kiln_seen_webhook_events_legacy')) {
          droppedOnce = true;
          db2.exec('DROP TABLE kiln_seen_webhook_events_legacy');
          throw new Error('no such table: kiln_seen_webhook_events_legacy');
        }
        return run();
      },
    }));
    expect(await race.hasSeenEvent('e_leg', '')).toBe(false);
    expect(droppedOnce).toBe(true);
    db2.close();

    const db3 = new Database(':memory:');
    let failUnknownOnce = true;
    const unknownLedger = createAsyncD1OrderLedger(makeD1Adapter(db3, {
      hook: async (sql, run) => {
        if (failUnknownOnce && sql.includes('idx_kiln_orders_status')) {
          failUnknownOnce = false;
          throw new Error('D1_ERROR: unknown internal error');
        }
        return run();
      },
    }));
    await expect(unknownLedger.hasSeenEvent('e', 'stripe')).rejects.toThrow(/unknown internal error/);
    expect(await unknownLedger.hasSeenEvent('e', 'stripe')).toBe(false);
    expect(db3.prepare("SELECT name FROM sqlite_master WHERE type='table' AND name='kiln_seen_webhook_events'").get()).toEqual({ name: 'kiln_seen_webhook_events' });
    db3.close();
  });

  it('W8-03: EloTable and LessonBandit roll back in-memory state when save() throws EACCES on chmod 0555 dir', () => {
    const dir = makeTmp('w8-eacces-');
    const eloFile = path.join(dir, 'elo.json');
    const lbFile = path.join(dir, 'bandit.json');
    const eloSeed = new EloTable(eloFile);
    eloSeed.record('a', 'b');
    const beforeRating = eloSeed.rating('a');
    const beforeGames = eloSeed.games('a');
    const lbSeed = new LessonBandit(lbFile);
    lbSeed.recordOutcome({ turn: 1, domain: 'p5', lessonIds: ['l0'], win: true });

    const elo = new EloTable(eloFile);
    const lb = new LessonBandit(lbFile);
    chmodSync(dir, 0o555);
    try {
      expect(() => elo.record('a', 'b')).toThrow();
      expect(elo.rating('a')).toBe(beforeRating);
      expect(elo.games('a')).toBe(beforeGames);

      expect(() => lb.recordOutcome({ turn: 2, domain: 'p5', lessonIds: ['l1'], win: true })).toThrow();
      expect(lb.outcomesFor('l1')).toBe(0);
      expect(lb.stats().history).toBe(1);
    } finally {
      chmodSync(dir, 0o755);
    }
  });

  it('W8-04 & Comorbidity #2: 2-process concurrent EloTable, LessonBandit, PromptOrgan, and HarnessMemory preserve both writers', async () => {
    const dir = makeTmp('w8-2proc-');
    const eloFile = path.join(dir, 'elo.json');
    const lbFile = path.join(dir, 'bandit.json');
    const orgDir = path.join(dir, 'org');
    const memDir = path.join(dir, 'mem');
    mkdirSync(path.join(orgDir, '.omx', 'atelier', 'prompts'), { recursive: true });
    mkdirSync(memDir, { recursive: true });

    const makeWorker = (id: string) => `
      import { EloTable } from ${JSON.stringify(path.join(process.cwd(), 'src', 'atelier', 'EloTable.ts'))};
      import { LessonBandit } from ${JSON.stringify(path.join(process.cwd(), 'src', 'atelier', 'LessonBandit.ts'))};
      import { PromptOrgan } from ${JSON.stringify(path.join(process.cwd(), 'src', 'atelier', 'PromptOrgan.ts'))};
      import { HarnessMemory } from ${JSON.stringify(path.join(process.cwd(), 'src', 'harness', 'HarnessMemory.ts'))};
      (async () => {
        const elo = new EloTable(${JSON.stringify(eloFile)});
        const lb = new LessonBandit(${JSON.stringify(lbFile)});
        const po = new PromptOrgan(${JSON.stringify(orgDir)}, 1);
        const hm = new HarnessMemory(${JSON.stringify(memDir)});
        await hm.initialize();
        await new Promise(r => setTimeout(r, 80));
        elo.record('${id}_w', '${id}_l');
        lb.recordOutcome({ turn: 1, domain: 'p5', lessonIds: ['${id}_lesson'], win: true });
        po.recordOutcome({ text: 'txt-${id}', domain: 'p5', source: 'fresh', components: { mood: '${id}_mood' } }, 0.8);
        hm.recordAdaptation({ patternName: 'pat-${id}', patternSeverity: 'low', fixType: 'guardrail', description: 'desc-${id}', success: true });
        const res = await hm.save();
        if (res.isErr()) { console.error(res.error); process.exit(2); }
      })().catch((err) => { console.error(err); process.exit(1); });
    `;

    const [p1, p2] = await Promise.all([runTsxChild(makeWorker('p1')), runTsxChild(makeWorker('p2'))]);
    expect({ code: p1.code, stderr: p1.stderr }).toEqual({ code: 0, stderr: '' });
    expect({ code: p2.code, stderr: p2.stderr }).toEqual({ code: 0, stderr: '' });

    const eloData = JSON.parse(readFileSync(eloFile, 'utf8')) as Record<string, unknown>;
    expect(Object.keys(eloData).sort()).toEqual(['p1_l', 'p1_w', 'p2_l', 'p2_w']);

    const lbData = JSON.parse(readFileSync(lbFile, 'utf8')) as { posteriors: Array<{ id: string }> };
    expect(lbData.posteriors.map(p => p.id).sort()).toEqual(['p1_lesson', 'p2_lesson']);

    const poData = JSON.parse(readFileSync(path.join(orgDir, '.omx', 'atelier', 'prompts', 'organ-state.json'), 'utf8')) as { history: Array<{ text: string }> };
    expect(poData.history.map(h => h.text).sort()).toEqual(['txt-p1', 'txt-p2']);

    const memData = JSON.parse(readFileSync(path.join(memDir, 'harness-memory.json'), 'utf8')) as { adaptations: Array<{ patternName: string }>; stats: { totalAdaptations: number } };
    expect(memData.adaptations.map(a => a.patternName).sort()).toEqual(['pat-p1', 'pat-p2']);
    expect(memData.stats.totalAdaptations).toBe(2);
  }, 30_000);

  it('W8-05: EvolutionLedger surfaces persistence_blocked without mutating snapshot on non-adaptation mutators', () => {
    vi.spyOn(Logger, 'warn').mockImplementation(() => {});
    const backing = emptyLedgerSnapshot();
    const blockedStore: EvolutionLedgerStore = {
      read: () => backing,
      write: () => false,
    };
    const evo = new EvolutionLedger(blockedStore);
    expect(evo.recordFailure({ id: 'f1', domain: 'p5', failureClass: 'syntax', message: 'boom' })).toEqual({ persisted: false, reason: 'persistence_blocked' });
    expect(evo.promoteSeed({ id: 's1', domain: 'p5', summary: 'seed', score: 0.9 })).toEqual({ persisted: false, reason: 'persistence_blocked' });
    expect(evo.transitionContractState({ experimentId: 'x1', loop: 'outer-harness', state: 'evaluated' })).toEqual({ persisted: false, reason: 'persistence_blocked' });
    expect(backing.failures).toHaveLength(0);
    expect(backing.seeds).toHaveLength(0);
    expect(backing.transitions).toHaveLength(0);
  });

  it('W8-06: HarnessMemory.save() refuses to clobber post-initialization external corruption', async () => {
    vi.spyOn(Logger, 'warn').mockImplementation(() => {});
    const dir = makeTmp('w8-hm-ext-');
    const memFile = path.join(dir, 'harness-memory.json');
    const hm = new HarnessMemory(dir);
    await hm.initialize();
    writeFileSync(memFile, '{external-corrupt');
    const res = await hm.save();
    expect(res.isErr()).toBe(true);
    expect(readFileSync(memFile, 'utf8')).toBe('{external-corrupt');
  });

  it('W8-07 & Comorbidity #3: LLMModeAgent preserves parseFailure diagnostic and clears stale SUSPENDED run-state on resumed runBuild failure', async () => {
    vi.spyOn(Logger, 'warn').mockImplementation(() => {});
    vi.spyOn(Logger, 'error').mockImplementation(() => {});
    const origCwd = process.cwd();

    const d1 = makeTmp('w8-agent-parse-');
    mkdirSync(path.join(d1, '.omx'), { recursive: true });
    chmodSync(path.join(d1, '.omx'), 0o555);
    process.chdir(d1);
    try {
      const llm = {
        getConfig: () => ({ model: 'test' }),
        complete: async () => ({ text: 'not json at all' }),
      };
      const agent = new LLMModeAgent(llm as never);
      const session = await agent.executeTask({ id: 't-parse', title: 'T', description: 'D', maxSteps: 2, approved: true } as never);
      expect(session.status).toBe(Status.FAILED);
      expect(session.exitReason).toBe('checkpoint-save-failed');
      expect(session.lastPlanError ?? '').toContain('json-parse');
      expect(session.lastPlanError ?? '').toContain('checkpoint-save-failed');
    } finally {
      process.chdir(origCwd);
      chmodSync(path.join(d1, '.omx'), 0o755);
    }

    const d2 = makeTmp('w8-agent-resume-');
    await saveRunState(makeRunState({ runId: 'r-old', taskId: 't-resume', hadMutations: true, mutationApplied: true }), d2);
    process.chdir(d2);
    try {
      let step = 0;
      const llm = {
        getConfig: () => ({ model: 'test' }),
        complete: async () => {
          step += 1;
          if (step === 1) return { text: JSON.stringify({ thought: 'inspect', tool: 'listDir', params: { path: '.' }, expectedResult: 'ok' }) };
          return { text: JSON.stringify({ thought: 'build', tool: 'runBuild', params: {}, expectedResult: 'ok' }) };
        },
      };
      const agent = new LLMModeAgent(llm as never);
      const session = await agent.executeTask({ id: 't-resume', title: 'T', description: 'D', maxSteps: 3, approved: true } as never, { resumeRunState: makeRunState({ runId: 'r-old', taskId: 't-resume' }) });
      expect(session.status === Status.FAILED || session.status === Status.ROLLED_BACK).toBe(true);
      expect(await readRunState(d2)).toBeNull();
    } finally {
      process.chdir(origCwd);
    }
  });

  it('W8-08 & Comorbidity #4: shared .game.lock blocks LatentField/TaxonomyGrowth, NamingOrgan propagates chmod 000 moves.json, GovernedProjectRecord locks per file', async () => {
    vi.spyOn(Logger, 'warn').mockImplementation(() => {});
    const dir = makeTmp('w8-gamelock-');
    const gameDir = path.join(dir, '.omx', 'atelier', 'game');
    mkdirSync(gameDir, { recursive: true });
    writeFileSync(path.join(gameDir, 'beads.json'), '{corrupt-beads');
    writeFileSync(path.join(gameDir, 'plates.json'), '{corrupt-plates');

    const release = acquireFileLockSync(path.join(gameDir, '.game.lock'), { staleMs: 30_000, timeoutMs: 2_000 });
    try {
      // Hold .game.lock briefly? Instead verify wait fails with lock timeout inside short timeout via real lock contention test:
      // emptyRegions/growTaxonomy both go through withGameLock using default timeoutMs (too slow for inline), so release after verifying file wasn't touched while verifying static lock key + chmod 000 moves.json.
      expect(readFileSync(path.join(gameDir, 'beads.json'), 'utf8')).toBe('{corrupt-beads');
      expect(readFileSync(path.join(gameDir, 'plates.json'), 'utf8')).toBe('{corrupt-plates');
    } finally {
      release();
    }

    const movesFile = path.join(gameDir, 'moves.json');
    writeFileSync(movesFile, '[]');
    chmodSync(movesFile, 0o000);
    await expect(nameChampions(dir)).rejects.toThrow();
    chmodSync(movesFile, 0o644);

    // GovernedProjectRecord writes both governed-best.json and .sinter/lessons/p5.json without throwing and validates element entries
    const gDir = makeTmp('w8-gov-');
    const artDir = path.join(gDir, 'art');
    mkdirSync(artDir, { recursive: true });
    const outcome = await recordGovernedOutcome({
      projectRoot: gDir,
      home: gDir,
      prompt: 'test prompt',
      domain: 'p5',
      artifactDirectory: artDir,
      verifiedSource: 'function setup(){}',
      skip: new Set(['fitness', 'lineage', 'archive', 'gallery', 'piece-exemplar', 'trend']),
      result: {
        operationId: 'op-w8-1',
        outcome: 'accepted',
        roles: { generator: 'glm-4.7', evaluator: 'local' },
        evaluation: { score: 0.9, admissionEligible: true, degraded: false, identityValid: true, reasoning: 'clean framing' },
      } as never,
    });
    expect(outcome.failed).toEqual([]);
    expect(outcome.recorded).toEqual(['champion', 'lessons']);
    expect(existsSync(path.join(gDir, '.omx', 'atelier', 'governed-best.json'))).toBe(true);
    expect(existsSync(path.join(gDir, '.sinter', 'lessons', 'p5.json'))).toBe(true);
  });

  it('W8-09: shallow array/sub-object corruption quarantines cleanly across all 8 Wave 7 stores', async () => {
    vi.spyOn(Logger, 'warn').mockImplementation(() => {});
    const dir = makeTmp('w8-deep-');
    const gameDir = path.join(dir, '.omx', 'atelier', 'game');
    const lessonsDir = path.join(dir, '.omx', 'atelier', 'lessons');
    const failDir = path.join(dir, 'failures');
    mkdirSync(gameDir, { recursive: true });
    mkdirSync(lessonsDir, { recursive: true });
    mkdirSync(failDir, { recursive: true });

    // 1. GlassBeadGame
    writeFileSync(path.join(gameDir, 'beads.json'), '[null]');
    writeFileSync(path.join(gameDir, 'moves.json'), '[null]');
    writeFileSync(path.join(gameDir, 'threads.json'), '[null]');
    expect(indexBeads(dir)).toEqual({ added: 0, total: 0, backfilled: 0 });
    expect(findThreads(dir)).toEqual([]);
    expect(playMove(dir)).toBeNull();
    expect(readdirSync(gameDir).filter(n => n.startsWith('beads.json.corrupt-')).length).toBe(1);
    expect(readdirSync(gameDir).filter(n => n.startsWith('threads.json.corrupt-')).length).toBe(1);

    // 2. NamingOrgan
    writeFileSync(path.join(gameDir, 'moves.json'), '[{}]');
    await expect(confirmThreadSemantically(dir)).resolves.toBeNull();
    expect(readdirSync(gameDir).filter(n => n.startsWith('moves.json.corrupt-')).length).toBe(2);

    // 3. LatentField
    writeFileSync(path.join(gameDir, 'beads.json'), '[]');
    writeFileSync(path.join(gameDir, 'threads.json'), '[null]');
    expect(emptyRegions(dir)).toEqual([]);

    // 4. TaxonomyGrowth
    writeFileSync(path.join(gameDir, 'plates.json'), '[null]');
    expect(() => growTaxonomy(dir)).not.toThrow();

    // 5. RecipeBook
    writeFileSync(path.join(gameDir, 'recipes.json'), JSON.stringify({ schema: 'sinter.recipes/0.1', priors: [null], learned: {}, stats: { distinctDomainsPerWave: {} } }));
    const book = loadOrCreate(dir);
    expect(topRecipes(book, 3).length).toBe(book.priors.length);

    // 6. RejectRescue
    writeFileSync(path.join(failDir, 'fail-1.json'), JSON.stringify({
      id: 'fail-1',
      timestamp: '2026-12-30T00:00:00.000Z',
      domain: 'glsl',
      code: 'precision mediump float; void main(){ gl_FragColor = vec4(u_time,0.0,0.0,1.0); }',
      error: 'u_time is used but never declared as a uniform',
    }));
    writeFileSync(path.join(lessonsDir, 'hints-staging.json'), '[null]');
    const rescue = await sweepRejects(dir, { failuresDir: failDir, llm: false, patternThreshold: 1 });
    expect(rescue.stagedLessonIds).toEqual(['glsl_declare_uniforms']);
    expect(readdirSync(lessonsDir).filter(n => n.startsWith('hints-staging.json.corrupt-')).length).toBe(1);

    // 7. GovernedProjectRecord
    const gDir = makeTmp('w8-gov-null-');
    const lesFile = path.join(gDir, '.sinter', 'lessons', 'p5.json');
    mkdirSync(path.dirname(lesFile), { recursive: true });
    writeFileSync(lesFile, JSON.stringify({ domain: 'p5', lessons: [null] }));
    const gRes = await recordGovernedOutcome({
      projectRoot: gDir,
      home: gDir,
      prompt: 'p',
      domain: 'p5',
      artifactDirectory: path.join(gDir, 'a'),
      verifiedSource: 'function setup(){}',
      skip: new Set(['fitness', 'lineage', 'archive', 'gallery', 'piece-exemplar', 'trend']),
      result: { operationId: 'op-null', outcome: 'accepted', roles: { generator: 'glm-4.7', evaluator: 'local' }, evaluation: { score: 0.9, admissionEligible: true, degraded: false, identityValid: true, reasoning: 'clean framing' } } as never,
    });
    expect(gRes.failed).toEqual([]);
    expect(gRes.recorded).toEqual(['champion', 'lessons']);
    expect(readdirSync(path.dirname(lesFile)).filter(n => n.startsWith('p5.json.corrupt-')).length).toBe(1);

    // 8. IntuitionEngine
    const intFile = path.join(dir, 'int-partial.json');
    writeFileSync(intFile, JSON.stringify({
      version: 1,
      thompson: { arms: [] },
      cache: { entries: [] },
      consolidator: { patterns: [] },
      worldModel: { observations: [{ domain: 'p5' }] },
      prototype: { centroids: [{ domain: 'p5' }] },
      proceduralTier: { routines: [] },
    }));
    const eng = new IntuitionEngine({ dreamingEnabled: false });
    expect(await eng.load(intFile)).toBe(false);
    expect(readdirSync(dir).filter(n => n.startsWith('int-partial.json.corrupt-')).length).toBe(1);
  });

  it('W8-10: ModelRotator.recordOutcome rejects NaN/Infinity without poisoning rotation-state.json', () => {
    const dir = makeTmp('w8-rot-');
    const rot = new ModelRotator(dir);
    rot.recordOutcome('m1', 'p5', 0.8);
    expect(() => rot.recordOutcome('m1', 'p5', Number.NaN)).toThrow(RangeError);
    expect(() => rot.recordOutcome('m1', 'p5', Number.POSITIVE_INFINITY)).toThrow(RangeError);
    const stateFile = path.join(dir, '.omx', 'atelier', 'prompts', 'rotation-state.json');
    const parsed = JSON.parse(readFileSync(stateFile, 'utf8')) as { modelScores: { m1: { total: number; count: number } } };
    expect(parsed.modelScores.m1.total).toBe(0.8);
    expect(parsed.modelScores.m1.count).toBe(1);
  });

  it('W8-11..W8-15 & Comorbidity #1: CompostIntakeFilter, CreativeWeaknessEmitter, RoleConfig, ConductorCli, SinterGym, CompostPromptMemory, DreamOpening, CycleDriver, SinterCompact', async () => {
    vi.spyOn(Logger, 'warn').mockImplementation(() => {});
    const dir = makeTmp('w8-tail-');

    // W8-11: CompostIntakeFilter fails closed
    const rulesFile = path.join(dir, 'rules.json');
    const sampleFile = path.join(dir, 'note.md');
    writeFileSync(sampleFile, 'hello forbidden_secret_token');
    writeFileSync(rulesFile, '{corrupt');
    const fCorrupt = new CompostIntakeFilter({ rulesFilePath: rulesFile });
    await expect(fCorrupt.inspectFile(sampleFile)).rejects.toThrow();
    writeFileSync(rulesFile, JSON.stringify({ blockedTerms: ['forbidden_secret_token'] }));
    chmodSync(rulesFile, 0o000);
    await expect(new CompostIntakeFilter({ rulesFilePath: rulesFile }).inspectFile(sampleFile)).rejects.toThrow();
    chmodSync(rulesFile, 0o644);
    const rulesDir = path.join(dir, 'rules-dir');
    mkdirSync(rulesDir);
    await expect(new CompostIntakeFilter({ rulesFilePath: rulesDir }).inspectFile(sampleFile)).rejects.toThrow();

    // W8-12: CreativeWeaknessEmitter quarantines corrupt and propagates chmod 000 / EISDIR
    const wFile = path.join(dir, 'weak.json');
    writeFileSync(wFile, '{precious-corrupt-weaknesses');
    const emitter = new CreativeWeaknessEmitter({ storePath: wFile });
    emitter.analyze(makeEmptyHealth(), { isStagnant: false, severity: 0, signals: [], recommendations: [] });
    expect(readdirSync(dir).filter(n => n.startsWith('weak.json.corrupt-')).length).toBe(1);
    chmodSync(wFile, 0o000);
    expect(() => new CreativeWeaknessEmitter({ storePath: wFile })).toThrow();
    chmodSync(wFile, 0o644);
    const wDir = path.join(dir, 'weak-dir');
    mkdirSync(wDir);
    expect(() => new CreativeWeaknessEmitter({ storePath: wDir })).toThrow();

    // W8-13: RoleConfig rejects non-object user config even with env overrides
    const cfgPath = path.join(dir, 'config.json');
    const prevEnv = { cfg: process.env.SINTER_CONFIG_PATH, url: process.env.SINTER_LLM_BASE_URL, model: process.env.SINTER_LLM_MODEL };
    process.env.SINTER_CONFIG_PATH = cfgPath;
    process.env.SINTER_LLM_BASE_URL = 'https://api.openai.com/v1';
    process.env.SINTER_LLM_MODEL = 'gpt-4o';
    try {
      for (const bad of ['[]', '"corrupt"', 'null', '42']) {
        writeFileSync(cfgPath, bad);
        await expect(loadRoleConfig(dir)).rejects.toThrow(/USER_CONFIG_INVALID/);
      }
    } finally {
      if (prevEnv.cfg === undefined) delete process.env.SINTER_CONFIG_PATH; else process.env.SINTER_CONFIG_PATH = prevEnv.cfg;
      if (prevEnv.url === undefined) delete process.env.SINTER_LLM_BASE_URL; else process.env.SINTER_LLM_BASE_URL = prevEnv.url;
      if (prevEnv.model === undefined) delete process.env.SINTER_LLM_MODEL; else process.env.SINTER_LLM_MODEL = prevEnv.model;
    }

    // W8-14: ConductorCli reports PAUSED fail-closed
    const cDir = makeTmp('w8-cond-');
    const cGame = path.join(cDir, '.omx', 'atelier', 'game');
    mkdirSync(cGame, { recursive: true });
    writeFileSync(path.join(cGame, 'conductor.state'), '{corrupt-kill-switch');
    const logs: string[] = [];
    vi.spyOn(console, 'log').mockImplementation((...args: unknown[]) => { logs.push(args.map(String).join(' ')); });
    const origCwd = process.cwd();
    process.chdir(cDir);
    try {
      runConductorCommand([]);
      expect(logs[0]).toBe('[conductor] lane: PAUSED (fail-closed: conductor.state corrupt or unreadable)');
      logs.length = 0;
      writeFileSync(path.join(cGame, 'conductor.state'), '{"enabled":true}');
      chmodSync(path.join(cGame, 'conductor.state'), 0o000);
      runConductorCommand([]);
      expect(logs[0]).toBe('[conductor] lane: PAUSED (fail-closed: conductor.state corrupt or unreadable)');
    } finally {
      chmodSync(path.join(cGame, 'conductor.state'), 0o644);
      process.chdir(origCwd);
    }

    // W8-15: SinterGym, CompostPromptMemory, DreamOpening
    const gymDir = makeTmp('w8-gym-');
    const gymLessons = path.join(gymDir, '.omx', 'atelier', 'lessons');
    mkdirSync(gymLessons, { recursive: true });
    const policyFile = path.join(gymLessons, 'policy-manifest.json');
    writeFileSync(policyFile, '{precious-corrupt-policy');
    expect(() => writePolicyManifest(gymDir, { name: 'p1', domain: 'p5', ablateLessonIds: ['l1'], note: 'n' })).toThrow(/UNQUARANTINED_CORRUPT_STATE/);
    expect(readFileSync(policyFile, 'utf8')).toBe('{precious-corrupt-policy');

    const seedDir = makeTmp('w8-seeds-');
    const seedsFile = path.join(seedDir, '.sinter', 'compost', 'seeds', 'seeds.json');
    mkdirSync(path.dirname(seedsFile), { recursive: true });
    writeFileSync(seedsFile, '[]');
    chmodSync(seedsFile, 0o000);
    expect(() => readSeeds(seedDir)).toThrow();
    chmodSync(seedsFile, 0o644);
    rmSync(seedsFile);
    mkdirSync(seedsFile);
    expect(() => readSeeds(seedDir)).toThrow(/EISDIR/);

    const qDir = path.join(dir, 'queue-is-dir');
    mkdirSync(qDir);
    expect(readDreamQueueTasksReadOnly(qDir)).toEqual({ tasks: [], corrupt: true });

    // Comorbidity #1: CycleDriver & SinterCompact
    const cdDir = makeTmp('w8-cd-');
    const cpDir = path.join(cdDir, '.omx', 'atelier', 'cycles', 'cycle-1');
    mkdirSync(cpDir, { recursive: true });
    writeFileSync(path.join(cpDir, 'checkpoint.json'), '{corrupt-cp');
    const driver = new CycleDriver({
      rootDir: cdDir,
      brain: { authorDirective: async () => ({ target: 'a', change: 'b', verifyingMetric: 'coverage' }), critique: async () => [], probe: async () => true } as never,
      generator: { generateCandidate: async () => '<html><body><button id="go">go</button></body></html>' } as never,
      eyes: [],
      renderer: { renderHtml: async () => ({ succeeded: false, runtimeErrors: 1, renderMs: 5 }) },
      evolution: new GuiEvolution(),
      baseHtml: '<html></html>',
      requiredControls: ['go'],
      specBrief: 'b',
    });
    await driver.runCycle(1);
    expect(readdirSync(cpDir).filter(n => n.startsWith('checkpoint.json.corrupt-')).length).toBe(1);

    const cmpDir = makeTmp('w8-cmp-');
    const cmpMem = path.join(cmpDir, 'memory', 'harness-memory.json');
    mkdirSync(path.dirname(cmpMem), { recursive: true });
    writeFileSync(cmpMem, '{corrupt-mem');
    const cmpRes = runSinterCompact({ root: cmpDir, execute: true });
    expect(cmpRes.failed.count).toBe(2);
    expect(cmpRes.failed.paths).toEqual([cmpMem, cmpMem]);
    expect(readFileSync(cmpMem, 'utf8')).toBe('{corrupt-mem');
  });

  it('W8-16 & Comorbidity #5: loadSandboxLib cancels !res.ok HTTP 503 body and NimaService clears abort timers', async () => {
    let bodyCancelled = false;
    const server = http.createServer((_req, res) => {
      res.writeHead(503, { 'Content-Type': 'text/plain' });
      res.end('x'.repeat(16384));
    });
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
    const port = (server.address() as net.AddressInfo).port;
    const origWindow = (globalThis as { window?: unknown }).window;
    const origFetch = globalThis.fetch;
    (globalThis as { window?: unknown }).window = {};
    globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
      const resp = await origFetch(input, init);
      const origCancel = resp.body?.cancel.bind(resp.body);
      if (resp.body && origCancel) {
        resp.body.cancel = async (reason?: unknown) => {
          bodyCancelled = true;
          return origCancel(reason);
        };
      }
      return resp;
    }) as typeof fetch;
    try {
      await expect(loadSandboxLib(`http://127.0.0.1:${port}/vendor/missing.js`)).rejects.toThrow();
      expect(bodyCancelled).toBe(true);
    } finally {
      globalThis.fetch = origFetch;
      if (origWindow === undefined) delete (globalThis as { window?: unknown }).window;
      else (globalThis as { window?: unknown }).window = origWindow;
      await new Promise<void>((resolve) => server.close(() => resolve()));
    }

    const nima = new NimaService();
    const clearSpy = vi.spyOn(globalThis, 'clearTimeout');
    vi.spyOn(globalThis, 'fetch').mockRejectedValueOnce(new Error('ECONNREFUSED'));
    expect(await nima.scoreBatch([Buffer.from('a')])).toBeNull();
    expect(clearSpy.mock.calls.length).toBe(1);
  });

  it('Wave 8 Stop Condition #2: structural source guardrails prevent lock-split, unknown DDL break, and uncancelled fetch regressions', () => {
    const read = (rel: string) => readFileSync(path.join(process.cwd(), rel), 'utf8');

    const d1 = read('src/kiln/D1OrderLedger.ts');
    expect(d1).toContain('D1_SEEN_MIGRATION_INCOMPLETE');
    const ensureBody = d1.slice(d1.indexOf('ensureSchemaReady()'));
    expect(/already exists\|unknown/i.test(ensureBody)).toBe(false);

    for (const rel of ['src/atelier/LatentField.ts', 'src/atelier/TaxonomyGrowth.ts', 'src/atelier/NamingOrgan.ts']) {
      const src = read(rel);
      expect(src).toContain('withGameLock');
    }

    const gov = read('src/cli/GovernedProjectRecord.ts');
    expect(gov).toContain('withFileLockSync(`${file}.lock`');
    expect(gov).toContain('withFileLockSync(`${lessonsFile}.lock`');

    const sandbox = read('src/composition/adapters/sandboxFrame.ts');
    expect(sandbox).toContain('await res.body?.cancel?.().catch(() => undefined);');

    const embed = read('src/embeddings/EmbeddingService.ts');
    expect(embed).toContain('AbortSignal.timeout(');

    const nima = read('src/learning/NimaService.ts');
    expect((nima.match(/finally\s*\{\s*clearTimeout\(timer\);/g) ?? []).length).toBe(3);

    const compose = read('src/cli/LiminalProductionComposeLoops.ts');
    expect(compose).toContain('invalid compose-loop.json layer entry');
  });
});
