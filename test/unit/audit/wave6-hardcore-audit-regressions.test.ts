import { describe, it, expect, vi, afterEach } from 'vitest';
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, readdirSync, rmSync, chmodSync, existsSync } from 'node:fs';
import fsp from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import Database from 'better-sqlite3';
import { createAsyncD1OrderLedger, type D1DatabaseLike } from '../../../src/kiln/D1OrderLedger.js';
import { DreamQueue } from '../../../src/dreaming/DreamQueue.js';
import { DiskEvolutionLedgerAdapter, EvolutionLedger } from '../../../src/runtime-core/EvolutionLedger.js';
import { EloTable } from '../../../src/atelier/EloTable.js';
import { LessonBandit } from '../../../src/atelier/LessonBandit.js';
import { MapElites } from '../../../src/evolution/MapElites.js';
import { AestheticModel } from '../../../src/evolution/AestheticModel.js';
import { HarnessMemory } from '../../../src/harness/HarnessMemory.js';
import { DecisionModelClient } from '../../../src/llm/DecisionModelClient.js';
import { PreferenceEventLogger } from '../../../src/learning/PreferenceEventLogger.js';
import { EventStore } from '../../../src/compost/EventStore.js';
import { AssetStore } from '../../../src/compost/AssetStore.js';
import { saveRunState, readRunState, clearRunState, formatResumeContext, SemanticBoundary, type RunState } from '../../../src/harness/RunStateStore.js';
import { Status } from '../../../src/types/status.js';
import { FileCampaignLedgerPersistence } from '../../../src/creative-run/CampaignPersistence.js';
import { indexBeads } from '../../../src/atelier/GlassBeadGame.js';
import { FailureLogger } from '../../../src/harness/FailureLogger.js';
import { OpenAIProvider } from '../../../src/llm/providers/OpenAIProvider.js';
import { OpenRouterProvider } from '../../../src/llm/providers/OpenRouterProvider.js';
import { AnthropicProvider } from '../../../src/llm/providers/AnthropicProvider.js';
import { recordRoutingOutcome, getRollingPerformance, resetRoutingHydration } from '../../../src/routing/RoutingData.js';
import { createRoutingOutcomeAdmission } from '../../../src/routing/RoutingOutcomeAdmission.js';
import { IntuitionEngine } from '../../../src/intuition/IntuitionEngine.js';
import { ModelRotator } from '../../../src/atelier/ModelRotator.js';
import { loadSwarmSession, writeSessionLabel, SWARM_SESSION_SCHEMA, type SwarmSessionRecord } from '../../../src/swarm/SwarmSession.js';
import { hostname } from 'node:os';
import { Logger } from '../../../src/utils/Logger.js';

const temps: string[] = [];
function makeTmp(prefix: string): string {
  const d = mkdtempSync(path.join(os.tmpdir(), prefix));
  temps.push(d);
  return d;
}

function makeRunState(overrides: Partial<RunState> = {}): RunState {
  return {
    runId: 'r1',
    taskId: 't1',
    taskTitle: 'Title',
    taskDescription: 'Desc',
    status: Status.SUSPENDED,
    phase: SemanticBoundary.INTERRUPTED,
    stepsCompleted: 1,
    maxSteps: 5,
    continueUntilDone: false,
    startedAt: '2026-01-01T00:00:00Z',
    suspendedAt: '2026-01-01T00:01:00Z',
    exploredPaths: [],
    progressSummary: 'prog',
    hadMutations: false,
    mutationApplied: false,
    mutatedFiles: [],
    ...overrides,
  };
}

afterEach(() => {
  vi.restoreAllMocks();
  for (const d of temps.splice(0)) {
    const restore = (dir: string): void => {
      try { chmodSync(dir, 0o755); } catch { /* ignore */ }
      let entries: string[] = [];
      try { entries = readdirSync(dir); } catch { return; }
      for (const e of entries) {
        const full = path.join(dir, e);
        try { chmodSync(full, 0o755); } catch { /* ignore */ }
        restore(full);
      }
    };
    restore(d);
    rmSync(d, { recursive: true, force: true });
  }
});

describe('Wave 6 hardcore audit regressions (W6-01..W6-10 + Predictions #1..#4)', () => {
  it('W6-01: D1OrderLedger Case D preserves e_cur, e_leg, and e_lm across every statement crash point', async () => {
    for (let failAt = 1; failAt <= 12; failAt += 1) {
      const db = new Database(':memory:');
      db.exec('CREATE TABLE kiln_seen_webhook_events (event_id TEXT PRIMARY KEY, order_id TEXT, seen_at TEXT NOT NULL)');
      db.exec("INSERT INTO kiln_seen_webhook_events VALUES ('e_cur','o1','2026-01-01T00:00:00Z')");
      db.exec('CREATE TABLE kiln_seen_webhook_events_legacy (event_id TEXT PRIMARY KEY, order_id TEXT, seen_at TEXT NOT NULL)');
      db.exec("INSERT INTO kiln_seen_webhook_events_legacy VALUES ('e_leg','o2','2026-01-01T00:00:00Z')");
      db.exec('CREATE TABLE kiln_seen_webhook_events_legacy_main (event_id TEXT PRIMARY KEY, order_id TEXT, seen_at TEXT NOT NULL)');
      db.exec("INSERT INTO kiln_seen_webhook_events_legacy_main VALUES ('e_lm','o3','2026-01-01T00:00:00Z')");

      let runCount = 0;
      let armed = true;
      const mk = (shouldCrash: boolean): D1DatabaseLike => ({
        prepare(sql: string) {
          let bound: unknown[] = [];
          const stmt = {
            bind(...v: unknown[]) { bound = v; return stmt; },
            async first() { return db.prepare(sql).get(...bound) as Record<string, unknown> | undefined ?? null; },
            async all() { return { results: db.prepare(sql).all(...bound) as Array<Record<string, unknown>> }; },
            async run() {
              if (shouldCrash && armed && !sql.startsWith('CREATE TABLE IF NOT EXISTS kiln_orders')) {
                const isMigStmt = sql.includes('kiln_seen_webhook_events');
                if (isMigStmt) {
                  runCount += 1;
                  if (runCount === failAt) {
                    armed = false;
                    throw new Error(`CRASH_${failAt}`);
                  }
                }
              }
              const r = db.prepare(sql).run(...bound);
              return { success: true, meta: { changes: r.changes } };
            },
          };
          return stmt;
        },
      });

      await createAsyncD1OrderLedger(mk(true)).hasSeenEvent('e_cur', 'stripe').catch(() => undefined);
      const retry = createAsyncD1OrderLedger(mk(false));
      expect(await retry.hasSeenEvent('e_cur', 'stripe')).toBe(true);
      expect(await retry.hasSeenEvent('e_leg', 'stripe')).toBe(true);
      expect(await retry.hasSeenEvent('e_lm', 'stripe')).toBe(true);
      const tables = (db.prepare("SELECT name FROM sqlite_master WHERE type='table'").all() as Array<{ name: string }>)
        .map(t => t.name)
        .filter(n => n.startsWith('kiln_seen_webhook_events'));
      expect(tables).toEqual(['kiln_seen_webhook_events']);
      db.close();
    }
  });

  it('W6-02: D1OrderLedger 2-worker stale-plan non-batch migration preserves live rails and cross-rail rows', async () => {
    const db = new Database(':memory:');
    db.exec('CREATE TABLE kiln_seen_webhook_events (event_id TEXT PRIMARY KEY, order_id TEXT, seen_at TEXT NOT NULL)');
    db.exec("INSERT INTO kiln_seen_webhook_events VALUES ('e_old','o1','2026-01-01T00:00:00Z')");
    let pause = true;
    let release!: () => void;
    let atRename!: () => void;
    const gate = new Promise<void>(r => { release = r; });
    const ready = new Promise<void>(r => { atRename = r; });
    const mk = (isW2: boolean): D1DatabaseLike => ({
      prepare(sql: string) {
        let bound: unknown[] = [];
        const stmt = {
          bind(...v: unknown[]) { bound = v; return stmt; },
          async first() { return db.prepare(sql).get(...bound) as Record<string, unknown> | undefined ?? null; },
          async all() { return { results: db.prepare(sql).all(...bound) as Array<Record<string, unknown>> }; },
          async run() {
            if (isW2 && pause && sql.startsWith('ALTER TABLE kiln_seen_webhook_events RENAME TO')) {
              pause = false;
              atRename();
              await gate;
            }
            const r = db.prepare(sql).run(...bound);
            return { success: true, meta: { changes: r.changes } };
          },
        };
        return stmt;
      },
    });
    const w1 = createAsyncD1OrderLedger(mk(false));
    const w2 = createAsyncD1OrderLedger(mk(true));
    const p2 = w2.hasSeenEvent('e_old', 'stripe');
    await ready;
    await w1.markEventSeen('evt_live', 'o_pf', 'printful-v2');
    await w1.markEventSeen('evt_shared', 'o_pf2', 'printful-v2');
    await w1.markEventSeen('evt_shared', 'o_py2', 'printify');
    expect(await w1.hasSeenEvent('evt_live', 'printify')).toBe(false);
    release();
    await p2;
    expect(await w1.hasSeenEvent('evt_live', 'printify')).toBe(false);
    expect(await w1.hasSeenEvent('evt_live', 'printful-v2')).toBe(true);
    const rows = db.prepare('SELECT event_id, rail, order_id FROM kiln_seen_webhook_events ORDER BY event_id, rail').all();
    expect(rows).toEqual([
      { event_id: 'e_old', rail: '', order_id: 'o1' },
      { event_id: 'evt_live', rail: 'printful-v2', order_id: 'o_pf' },
      { event_id: 'evt_shared', rail: 'printful-v2', order_id: 'o_pf2' },
      { event_id: 'evt_shared', rail: 'printify', order_id: 'o_py2' },
    ]);
    db.close();
  });

  it('W6-03 & Prediction #4: DreamQueue.prune() quarantines corrupt file without self-deadlock and lock errors fail closed', () => {
    const warn = vi.spyOn(Logger, 'warn').mockImplementation(() => {});
    const dir = makeTmp('w6-03-');
    const f = path.join(dir, 'q.json');
    const q = new DreamQueue({ persistPath: f });
    const id = q.enqueue('elite-x-elite', [{ id: 's1', descriptor: [0.1], quality: 0.9 }], 10)!;
    expect(q.dequeue()?.id).toBe(id);
    expect(q.complete(id, { candidateDescriptor: [0.1], parentIds: ['s1'] })).toBe(true);
    writeFileSync(f, '{corrupt');
    const t0 = Date.now();
    const removed = q.prune();
    expect(Date.now() - t0).toBeLessThan(500);
    expect(removed).toBe(0);
    expect(readdirSync(dir).filter(n => n.includes('.corrupt-'))).toHaveLength(1);

    const blocker = path.join(dir, 'not-a-dir');
    writeFileSync(blocker, 'x');
    const blockedQ = new DreamQueue({ persistPath: path.join(blocker, 'queue.json') });
    expect(blockedQ.dequeue()).toBeUndefined();
    expect(blockedQ.complete('x', { candidateDescriptor: [], parentIds: [] })).toBe(false);
    expect(blockedQ.fail('x')).toBe(false);
    expect(blockedQ.prune()).toBe(0);
    expect(warn.mock.calls.length).toBeGreaterThanOrEqual(4);
  });

  it('W6-04: sync stores refuse overwriting unquarantined corrupt files after EISDIR quarantine failure', () => {
    vi.spyOn(Logger, 'warn').mockImplementation(() => {});
    vi.spyOn(Date, 'now').mockReturnValue(1700000000111);
    const dir = makeTmp('w6-04-');
    const block = (f: string): void => {
      writeFileSync(f, '{precious');
      mkdirSync(`${f}.corrupt-1700000000111`);
      writeFileSync(path.join(`${f}.corrupt-1700000000111`, 'k'), 'x');
    };
    const f1 = path.join(dir, 'evo.json');
    block(f1);
    new EvolutionLedger(new DiskEvolutionLedgerAdapter(f1)).recordFailure({ id: 'f1', domain: 'p5', failureClass: 'x', message: 'm' });
    const f2 = path.join(dir, 'q.json');
    block(f2);
    expect(new DreamQueue({ persistPath: f2 }).enqueue('elite-x-elite', [{ id: 's1', descriptor: [0.1], quality: 0.9 }], 5)).toBeUndefined();
    const f3 = path.join(dir, 'elo.json');
    block(f3);
    new EloTable(f3).record('a', 'b');
    const f4 = path.join(dir, 'lb.json');
    block(f4);
    new LessonBandit(f4).recordOutcome({ turn: 1, domain: 'p5', lessonIds: ['l1'], win: true });

    expect(readFileSync(f1, 'utf8')).toBe('{precious');
    expect(readFileSync(f2, 'utf8')).toBe('{precious');
    expect(readFileSync(f3, 'utf8')).toBe('{precious');
    expect(readFileSync(f4, 'utf8')).toBe('{precious');
  });

  it('W6-05: fresh MapElites/AestheticModel save() refuses corrupt files and load() reports failed rename honestly', async () => {
    vi.spyOn(Logger, 'warn').mockImplementation(() => {});
    const dir = makeTmp('w6-05-');
    const mp = path.join(dir, 'm.json');
    const am = path.join(dir, 'a.json');
    const mp2 = path.join(dir, 'm2.json');
    const am2 = path.join(dir, 'a2.json');
    writeFileSync(mp, '{corrupt');
    writeFileSync(am, '{corrupt');
    writeFileSync(mp2, '{corrupt2');
    writeFileSync(am2, '{corrupt3');

    const me = new MapElites([4, 4]);
    me.insert('x', [0.1, 0.1], 0.5);
    await me.save(mp);
    const a = new AestheticModel();
    a.update([{ behavior: [0.1], rating: 4, domain: 'p5' }]);
    await a.save(am);
    expect(readFileSync(mp, 'utf8')).toBe('{corrupt');
    expect(readFileSync(am, 'utf8')).toBe('{corrupt');

    vi.spyOn(fsp, 'rename').mockRejectedValue(Object.assign(new Error('EPERM'), { code: 'EPERM' }));
    await expect(new MapElites([4, 4]).load(mp2)).rejects.toThrow(/quarantine failed: EPERM/);
    await expect(new AestheticModel().load(am2)).rejects.toThrow(/quarantine failed: EPERM/);
    expect(existsSync(mp2)).toBe(true);
    expect(existsSync(am2)).toBe(true);
  });

  it('W6-06: HarnessMemory sanitizes malformed legacy patterns and recovers on EACCES -> ENOENT re-init', async () => {
    vi.spyOn(Logger, 'warn').mockImplementation(() => {});
    const dir = makeTmp('w6-06-');
    const f = path.join(dir, 'harness-memory.json');
    writeFileSync(f, JSON.stringify({
      version: 2,
      lastUpdated: '2026-01-01T00:00:00Z',
      tasks: [null],
      adaptations: [],
      episodes: [],
      patterns: [
        { patternName: 'p1', firstSeen: '2026-01-01T00:00:00Z', lastSeen: '2026-01-01T00:00:00Z', occurrences: 2 },
        { patternName: 'p2', firstSeen: '2026-01-01T00:00:00Z', lastSeen: '2026-01-01T00:00:00Z', occurrences: -5, affectedDomains: ['p5'] },
        { patternName: 'p3', firstSeen: '2026-01-01T00:00:00Z', lastSeen: '2026-01-01T00:00:00Z', occurrences: 'bad', affectedDomains: ['glsl'] },
      ],
      stats: { totalGenerations: 0, totalConversations: 0, totalFailures: 0, totalAdaptations: 0 },
    }));
    const origRead = fsp.readFile.bind(fsp);
    let once = true;
    vi.spyOn(fsp, 'readFile').mockImplementation((async (p: unknown, ...rest: unknown[]) => {
      if (once && String(p) === f) {
        once = false;
        throw Object.assign(new Error('EACCES'), { code: 'EACCES' });
      }
      return (origRead as (...args: unknown[]) => Promise<unknown>)(p, ...rest);
    }) as typeof fsp.readFile);

    const m = new HarnessMemory(dir);
    await m.initialize();
    m.recordPatternOccurrence('p2', 'svg');
    m.recordPatternOccurrence('p3', 'three');
    const saved = await m.save();
    expect(saved.isOk()).toBe(true);
    const parsed = JSON.parse(readFileSync(f, 'utf8')) as { patterns: Array<{ patternName: string; occurrences: number; affectedDomains: string[] }> };
    expect(parsed.patterns.find(p => p.patternName === 'p1')).toMatchObject({ occurrences: 2, affectedDomains: [] });
    expect(parsed.patterns.find(p => p.patternName === 'p2')).toMatchObject({ occurrences: 1, affectedDomains: ['p5', 'svg'] });
    expect(parsed.patterns.find(p => p.patternName === 'p3')).toMatchObject({ occurrences: 1, affectedDomains: ['glsl', 'three'] });
    await m.shutdown();

    // EACCES -> ENOENT re-init creates initial file cleanly
    const dir2 = makeTmp('w6-06-reinit-');
    const f2 = path.join(dir2, 'harness-memory.json');
    vi.restoreAllMocks();
    vi.spyOn(Logger, 'warn').mockImplementation(() => {});
    vi.spyOn(fsp, 'readFile').mockRejectedValueOnce(Object.assign(new Error('EACCES'), { code: 'EACCES' }));
    const m2 = new HarnessMemory(dir2);
    await m2.initialize();
    expect(m2.hasSaveError).toBe(true);
    await m2.initialize();
    expect(existsSync(f2)).toBe(true);
    await m2.shutdown();
  });

  it('W6-07: DecisionModelClient cancels 503 body on retry and provider streams cancel !response.ok bodies', async () => {
    let cancelled503 = false;
    let n = 0;
    const dc = new DecisionModelClient({
      baseUrl: 'http://127.0.0.1:9999',
      model: 'LiquidAI/d1-2B',
      retries: 1,
      sleepImpl: async () => {},
      fetchImpl: (async () => (++n === 1
        ? { ok: false, status: 503, body: { cancel: async () => { cancelled503 = true; } } }
        : { ok: false, status: 500, body: null })) as unknown as typeof fetch,
    });
    await expect(dc.decide({ state: 's', questions: { q: { type: 'noul', instructions: 'ok?' } } })).rejects.toThrow(/HTTP 500/);
    expect(cancelled503).toBe(true);

    let cancelledOpenAI = false;
    let cancelledOpenRouter = false;
    let cancelledAnthropic = false;
    const fetchSpy = vi.spyOn(globalThis, 'fetch');
    fetchSpy.mockResolvedValueOnce({ ok: false, status: 500, body: { cancel: async () => { cancelledOpenAI = true; } } } as unknown as Response);
    const oa = new OpenAIProvider({ apiKey: 'k', baseUrl: 'http://127.0.0.1:9999/v1', model: 'gpt-4o-mini' });
    for await (const _ of oa.stream({ systemPrompt: 's', userPrompt: 'u' })) { /* drain */ }
    expect(cancelledOpenAI).toBe(true);

    fetchSpy.mockResolvedValueOnce({ ok: false, status: 500, body: { cancel: async () => { cancelledOpenRouter = true; } } } as unknown as Response);
    const orp = new OpenRouterProvider({ apiKey: 'k', baseUrl: 'http://127.0.0.1:9999/v1', model: 'openai/gpt-4o-mini' });
    for await (const _ of orp.stream({ systemPrompt: 's', userPrompt: 'u' })) { /* drain */ }
    expect(cancelledOpenRouter).toBe(true);

    fetchSpy.mockResolvedValueOnce({ ok: false, status: 500, body: { cancel: async () => { cancelledAnthropic = true; } } } as unknown as Response);
    const ap = new AnthropicProvider({ apiKey: 'k', baseUrl: 'http://127.0.0.1:9999', model: 'claude-3-5-sonnet-latest' });
    for await (const _ of ap.stream({ systemPrompt: 's', userPrompt: 'u' })) { /* drain */ }
    expect(cancelledAnthropic).toBe(true);
  });

  it('W6-08: PreferenceEventLogger trailing rescan catches mid-init peer writes and log() avoids double-counting', async () => {
    const dir = makeTmp('w6-08-');
    for (let i = 0; i < 120; i += 1) {
      writeFileSync(path.join(dir, `pin-2026-${i}.json`), JSON.stringify({ action: 'pin', artifactId: `init-${i}`, capturedAt: '2026-01-01T00:00:00.000Z' }));
    }
    const w = new PreferenceEventLogger({ prefDir: dir });
    await w.getEvents();
    const r = new PreferenceEventLogger({ prefDir: dir });
    const p1 = r.getEvents();
    await new Promise(resolve => setTimeout(resolve, 1));
    await w.log({ action: 'favorite', artifactId: 'arrived-mid-init' });
    const p2 = r.getEvents();
    const [, e2] = await Promise.all([p1, p2]);
    expect(e2.some(e => e.artifactId === 'arrived-mid-init')).toBe(true);

    // Concurrent sync ingesting the newly persisted file must not double-count in log()
    const dir2 = makeTmp('w6-08-dup-');
    const logger = new PreferenceEventLogger({ prefDir: dir2 });
    const origPersist = (logger as unknown as { persist: (r: unknown) => Promise<string> }).persist.bind(logger);
    vi.spyOn(logger as unknown as { persist: (r: unknown) => Promise<string> }, 'persist').mockImplementation(async (rec) => {
      const name = await origPersist(rec);
      await logger.getEvents();
      return name;
    });
    await logger.log({ action: 'pin', artifactId: 'once-only' });
    expect((await logger.getEvents()).filter(e => e.artifactId === 'once-only')).toHaveLength(1);
  });

  it('W6-09 & Prediction #1: AssetStore surfaces EACCES in has(), quarantines tampered blobs, and ignores .tmp-/.corrupt- files', () => {
    vi.spyOn(Logger, 'warn').mockImplementation(() => {});
    const dir = makeTmp('w6-09-');
    const es = new EventStore({ projectRoot: dir });
    es.init();
    const s = new AssetStore(es);
    const a = s.storeContent('hello-world', 'a.txt', 'text/plain');

    // Simulate EACCES using a directory replacement (root-proof)
    const savedBytes = readFileSync(a.storedPath);
    rmSync(a.storedPath);
    mkdirSync(a.storedPath);
    let hasCode = '';
    let getCode = '';
    try { s.has(a.hash); } catch (e) { hasCode = (e as NodeJS.ErrnoException).code ?? ''; }
    try { s.getContent(a.hash); } catch (e) { getCode = (e as NodeJS.ErrnoException).code ?? ''; }
    expect(hasCode).toBe('EISDIR');
    expect(getCode).toBe('EISDIR');

    rmSync(a.storedPath, { recursive: true });
    writeFileSync(a.storedPath, 'CORRUPTED');
    const re = s.storeContent(savedBytes, 'a.txt', 'text/plain');
    expect(re.isNew).toBe(true);
    expect(readdirSync(path.dirname(a.storedPath)).filter(n => n.includes('.corrupt-'))).toHaveLength(1);

    writeFileSync(`${a.storedPath}.tmp-999-deadbeef`, 'partial');
    expect(s.count()).toBe(1);
    expect(s.getTotalSize()).toBe(Buffer.byteLength('hello-world'));
    es.close();
  });

  it('W6-10: RunStateStore locks, preserves corrupt/unreadable checkpoints, refuses empty file creation, and validates schema', async () => {
    vi.spyOn(Logger, 'warn').mockImplementation(() => {});
    const dir = makeTmp('w6-10-');
    const omx = path.join(dir, '.omx');
    const f = path.join(omx, 'run-state.json');

    await clearRunState(dir);
    expect(existsSync(omx)).toBe(false);

    mkdirSync(omx, { recursive: true });
    await clearRunState(dir);
    expect(existsSync(f)).toBe(false);

    writeFileSync(f, '{corrupt');
    await expect(saveRunState(makeRunState(), dir)).rejects.toThrow(/Corrupt run-state file/);
    expect(readFileSync(f, 'utf8')).toBe('{corrupt');

    writeFileSync(f, '{corrupt2');
    await expect(clearRunState(dir)).rejects.toThrow(/Corrupt run-state file/);
    expect(readFileSync(f, 'utf8')).toBe('{corrupt2');

    rmSync(f);
    mkdirSync(f);
    await expect(clearRunState(dir)).rejects.toMatchObject({ code: 'EISDIR' });
    await expect(saveRunState(makeRunState({ runId: 'r2' }), dir)).rejects.toMatchObject({ code: 'EISDIR' });
    rmSync(f, { recursive: true });

    writeFileSync(f, JSON.stringify({ status: 'suspended' }));
    await expect(readRunState(dir)).rejects.toThrow(/Corrupt run-state file/);
    expect(formatResumeContext({ status: Status.SUSPENDED } as RunState)).toContain('Resume Context');
  });

  it('Predictions #2 & #3: CampaignPersistence uses atomic link+unlink quarantine, GlassBeadGame refuses unreadable/corrupt overwrite, FailureLogger writes atomically', async () => {
    const dir = makeTmp('w6-pred-');
    const campDir = path.join(dir, 'camp');
    const camp = new FileCampaignLedgerPersistence(campDir);
    vi.spyOn(Date, 'now').mockReturnValue(1700000000999);
    await camp.write('k', '{first');
    await camp.quarantine('k');
    await camp.write('k', '{second');
    await camp.quarantine('k');
    const qFiles = readdirSync(campDir).filter(n => n.includes('.corrupt-'));
    expect(qFiles).toHaveLength(2);
    expect(qFiles.map(n => readFileSync(path.join(campDir, n), 'utf8')).sort()).toEqual(['{first', '{second']);

    const gameDir = path.join(dir, 'game');
    const omxGame = path.join(gameDir, '.omx', 'atelier', 'game');
    mkdirSync(omxGame, { recursive: true });
    writeFileSync(path.join(omxGame, 'beads.json'), '{bad-beads');
    const indexed = indexBeads(gameDir);
    expect(indexed.total).toBe(0);
    expect(readdirSync(omxGame).filter(n => n.includes('beads.json.corrupt-'))).toHaveLength(1);

    rmSync(path.join(omxGame, 'beads.json'));
    mkdirSync(path.join(omxGame, 'beads.json'));
    expect(() => indexBeads(gameDir)).toThrow(/EISDIR/);

    const failDir = path.join(dir, 'failures');
    const fl = new FailureLogger(failDir);
    const written = fl.log({ model: 'm', domain: 'p5', prompt: 'p', error: 'e', errorType: 'validation', duration: 1 });
    expect(written.written).toBe(true);
    expect(fl.update(written.id, { count: 2 })).toBe(true);
    const rec = JSON.parse(readFileSync(path.join(failDir, `${written.id}.json`), 'utf8')) as { count: number };
    expect(rec.count).toBe(2);
  });

  it('D1OrderLedger d1.batch 2-worker stale-plan race rolls back via SQL schema CAS guard and preserves live rails', async () => {
    const db = new Database(':memory:');
    db.exec('CREATE TABLE kiln_seen_webhook_events (event_id TEXT PRIMARY KEY, order_id TEXT, seen_at TEXT NOT NULL)');
    db.exec("INSERT INTO kiln_seen_webhook_events VALUES ('e_old','o1','2026-01-01T00:00:00Z')");
    let pause = true;
    let release!: () => void;
    let atBatch!: () => void;
    const gate = new Promise<void>(r => { release = r; });
    const ready = new Promise<void>(r => { atBatch = r; });
    const mk = (isW2: boolean): D1DatabaseLike => {
      const prepare = (sql: string) => {
        let bound: unknown[] = [];
        const stmt = {
          sql,
          bind(...v: unknown[]) { bound = v; return stmt; },
          async first() { return db.prepare(sql).get(...bound) as Record<string, unknown> | undefined ?? null; },
          async all() { return { results: db.prepare(sql).all(...bound) as Array<Record<string, unknown>> }; },
          async run() {
            const r = db.prepare(sql).run(...bound);
            return { success: true, meta: { changes: r.changes } };
          },
        };
        return stmt;
      };
      return {
        prepare,
        async batch(stmts) {
          if (isW2 && pause && stmts.some((s) => String((s as { sql?: string }).sql ?? '').includes('RENAME TO'))) {
            pause = false;
            atBatch();
            await gate;
          }
          const execTx = db.transaction(() => {
            for (const s of stmts) {
              const sql = String((s as { sql: string }).sql);
              if (/^\s*SELECT\b/i.test(sql)) db.prepare(sql).get();
              else db.prepare(sql).run();
            }
          });
          execTx();
          return stmts.map(() => ({ success: true, meta: { changes: 0 } }));
        },
      };
    };
    const w1 = createAsyncD1OrderLedger(mk(false));
    const w2 = createAsyncD1OrderLedger(mk(true));
    const p2 = w2.hasSeenEvent('e_old', 'stripe');
    await ready;
    await w1.markEventSeen('evt_live', 'o_pf', 'printful-v2');
    await w1.markEventSeen('evt_shared', 'o_pf2', 'printful-v2');
    await w1.markEventSeen('evt_shared', 'o_py2', 'printify');
    release();
    await p2;
    expect(await w1.hasSeenEvent('evt_live', 'printify')).toBe(false);
    expect(await w1.hasSeenEvent('evt_live', 'printful-v2')).toBe(true);
    const rows = db.prepare('SELECT event_id, rail, order_id FROM kiln_seen_webhook_events ORDER BY event_id, rail').all();
    expect(rows).toEqual([
      { event_id: 'e_old', rail: '', order_id: 'o1' },
      { event_id: 'evt_live', rail: 'printful-v2', order_id: 'o_pf' },
      { event_id: 'evt_shared', rail: 'printful-v2', order_id: 'o_pf2' },
      { event_id: 'evt_shared', rail: 'printify', order_id: 'o_py2' },
    ]);
    db.close();
  });

  it('Consolidated safeJsonStore invariants protect RoutingData, IntuitionEngine, ModelRotator, and SwarmSession', async () => {
    vi.spyOn(Logger, 'warn').mockImplementation(() => {});
    const dir = makeTmp('w6-consolidated-');

    // 1. RoutingData: serializes concurrent recordRoutingOutcome, refuses EISDIR, quarantines corrupt JSON
    const origRouting = process.env.SINTER_ROUTING_DIR;
    const routingDir = path.join(dir, 'routing');
    mkdirSync(routingDir, { recursive: true });
    process.env.SINTER_ROUTING_DIR = routingDir;
    resetRoutingHydration();
    const sha = 'a'.repeat(64);
    const makeRec = (score: number) => ({
      domain: 'code' as const,
      model: 'local' as const,
      qualityScore: score,
      timestamp: '2026-01-01T00:00:00.000Z',
      admission: createRoutingOutcomeAdmission({
        role: 'generator', domain: 'code', model: 'local', criterionScore: score,
        ownerDecision: 'accepted', artifactDigest: sha, evidenceDigest: sha, decisionDigest: sha,
        rendered: true, identityValid: true, digestMatched: true, degraded: false,
      }),
    });
    try {
      await Promise.all([recordRoutingOutcome(makeRec(0.7)), recordRoutingOutcome(makeRec(0.8)), recordRoutingOutcome(makeRec(0.9))]);
      const stored = JSON.parse(readFileSync(path.join(routingDir, 'code.json'), 'utf8')) as Array<{ qualityScore: number }>;
      expect(stored.map(r => r.qualityScore).sort()).toEqual([0.7, 0.8, 0.9]);

      mkdirSync(path.join(routingDir, 'music.json'));
      await expect(getRollingPerformance('music')).rejects.toMatchObject({ code: 'EISDIR' });
      writeFileSync(path.join(routingDir, 'ascii.json'), '{corrupt-routing');
      expect(await getRollingPerformance('ascii')).toBeNull();
      expect(readdirSync(routingDir).filter(n => n.startsWith('ascii.json.corrupt-'))).toHaveLength(1);
    } finally {
      if (origRouting === undefined) delete process.env.SINTER_ROUTING_DIR;
      else process.env.SINTER_ROUTING_DIR = origRouting;
      resetRoutingHydration();
    }

    // 2. IntuitionEngine: fresh save() refuses unquarantined corrupt file; bad deserialize does not mutate; load() blocks after EISDIR
    const intPath = path.join(dir, 'intuition.json');
    writeFileSync(intPath, '{corrupt-intuition');
    await expect(new IntuitionEngine({ dreamingEnabled: false }).save(intPath)).rejects.toThrow(/UNQUARANTINED_CORRUPT_STATE/);
    expect(readFileSync(intPath, 'utf8')).toBe('{corrupt-intuition');
    const intDir = path.join(dir, 'int-dir.json');
    mkdirSync(intDir);
    const engine = new IntuitionEngine({ dreamingEnabled: false });
    expect(await engine.load(intDir)).toBe(false);
    await expect(engine.save(intDir)).rejects.toThrow(/INTUITION_STATE_BLOCKED/);
    expect(() => engine.deserialize({ version: 1 } as never)).toThrow(/Invalid IntuitionEngineState schema/);

    // 3. ModelRotator: refuses overwriting corrupt rotation-state.json on save(), quarantines corrupt on load(), preserves concurrent updates
    const rotRoot = path.join(dir, 'rot');
    const promptsDir = path.join(rotRoot, '.omx', 'atelier', 'prompts');
    mkdirSync(promptsDir, { recursive: true });
    writeFileSync(path.join(promptsDir, 'model-rotation.json'), JSON.stringify({
      local: { hostname: hostname(), models: [{ modelId: 'm1', provider: 'ollama', baseUrl: 'http://127.0.0.1:11434' }] },
    }));
    const rotStatePath = path.join(promptsDir, 'rotation-state.json');
    const rA = new ModelRotator(rotRoot);
    const rB = new ModelRotator(rotRoot);
    rA.recordOutcome('m1', 'p5', 0.8);
    rB.recordOutcome('m2', 'glsl', 0.9);
    const rotDisk = JSON.parse(readFileSync(rotStatePath, 'utf8')) as { modelScores: Record<string, { count: number }> };
    expect(Object.keys(rotDisk.modelScores).sort()).toEqual(['m1', 'm2']);
    writeFileSync(rotStatePath, '{corrupt-rot');
    expect(() => rA.save()).toThrow(/UNQUARANTINED_CORRUPT_STATE/);
    expect(readFileSync(rotStatePath, 'utf8')).toBe('{corrupt-rot');

    // 4. SwarmSession: loadSwarmSession surfaces EISDIR instead of masking as "not found"; writeSessionLabel rejects corrupt disk file
    const sessDir = path.join(dir, 'sessions');
    mkdirSync(sessDir, { recursive: true });
    mkdirSync(path.join(sessDir, 's-dir.json'));
    await expect(loadSwarmSession(sessDir, 's-dir')).rejects.toMatchObject({ code: 'EISDIR' });
    const badSessPath = path.join(sessDir, 's-bad.json');
    writeFileSync(badSessPath, '{corrupt-session');
    const fakeRec = { schema: SWARM_SESSION_SCHEMA, sessionId: 's-bad', candidates: [], rounds: [] } as unknown as SwarmSessionRecord;
    await expect(writeSessionLabel(sessDir, fakeRec, {
      source: 'human', goldWinner: 'a', outcomeId: 'o1', labelledAt: '2026-01-01T00:00:00Z', recordedVotes: 1, recordedVoters: ['a'],
    })).rejects.toThrow(/not valid JSON/);
    expect(readFileSync(badSessPath, 'utf8')).toBe('{corrupt-session');
  });
});
