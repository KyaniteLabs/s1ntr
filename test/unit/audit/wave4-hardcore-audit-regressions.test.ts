import { afterEach, describe, expect, it, vi } from 'vitest';
import Database from 'better-sqlite3';
import { execFileSync } from 'node:child_process';
import { getEventListeners } from 'node:events';
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync, utimesSync, writeFileSync } from 'node:fs';
import fsp from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { ok } from 'neverthrow';
import { DreamQueue } from '../../../src/dreaming/DreamQueue.js';
import { createAsyncD1OrderLedger, createSqliteOrderLedger, KILN_D1_SCHEMA_SQL, type D1DatabaseLike } from '../../../src/kiln/D1OrderLedger.js';
import { handleStripeSandboxEventAsync } from '../../../src/kiln/PodSandbox.js';
import { SoupStateManager } from '../../../src/compost/SoupStateManager.js';
import { HarnessMemory } from '../../../src/harness/HarnessMemory.js';
import { AestheticModel } from '../../../src/evolution/AestheticModel.js';
import { MapElites } from '../../../src/evolution/MapElites.js';
import { canonicalStorePath } from '../../../src/utils/fileLock.js';
import { FileActivatedKnowledgeStore } from '../../../src/dreaming/research/DreamKnowledgeActivation.js';
import { CreativeRunCoordinatorBase, FileCreativeRunPersistence } from '../../../src/creative-run/CreativeRunCoordinatorBase.js';
import { LineageTracker } from '../../../src/emergence/LineageTracker.js';
import { EventStore } from '../../../src/compost/EventStore.js';
import { AutonomousGardener } from '../../../src/autonomy/AutonomousGardener.js';
import { SinterCortex } from '../../../src/cortex/SinterCortex.js';
import { awaitDraftAttempt } from '../../../src/tui-bridge/service/DraftGeneration.js';
import { collectKiloStream } from '../../../src/llm/providers/KiloGatewayProvider.js';
import { acquireDirLease, releaseDirLease } from '../../../src/utils/dirLease.js';
import { FileLiminalProductCommandStore } from '../../../src/runtime-core/LiminalProductCommandPort.js';
import { DiskEvolutionLedgerAdapter } from '../../../src/runtime-core/EvolutionLedger.js';
import { BaseProvider } from '../../../src/llm/providers/BaseProvider.js';
import type { ProviderCapabilities, ProviderRequest, ProviderResponse, StreamEvent } from '../../../src/llm/ProviderTypes.js';

const tmpDirs: string[] = [];
function makeTmp(prefix: string): string {
  const dir = mkdtempSync(path.join(os.tmpdir(), prefix));
  tmpDirs.push(dir);
  return dir;
}

afterEach(() => {
  vi.restoreAllMocks();
  for (const dir of tmpDirs.splice(0)) {
    try {
      for (const entry of readdirSync(dir)) {
        try { chmodSync(path.join(dir, entry), 0o755); } catch { /* ignore */ }
      }
    } catch { /* ignore */ }
    rmSync(dir, { recursive: true, force: true });
  }
});

describe('Wave 4 hardcore audit regressions (W4-01..W4-14, W4-PRE-01, W4-PRE-02)', () => {
  it('W4-01: DreamQueue.abandonClaim persists queued status across OS processes and never writes unlocked', () => {
    const dir = makeTmp('w4-01-');
    const qFile = path.join(dir, 'queue.json');
    const q1 = new DreamQueue({ persistPath: qFile, maxQueueSize: 10, maxConcurrent: 1 });
    const id = q1.enqueue('elite-x-elite', [{ id: 's1', descriptor: [0.5], quality: 0.9 }], 10)!;
    expect(q1.dequeue()?.id).toBe(id);

    q1.abandonClaim(id);
    const disk = JSON.parse(readFileSync(qFile, 'utf8')) as { tasks: Array<{ status: string; ownerPid?: number; ownerId?: string; startedAt?: string }> };
    expect(disk.tasks[0]?.status).toBe('queued');
    expect(disk.tasks[0]?.ownerPid).toBeUndefined();
    expect(disk.tasks[0]?.ownerId).toBeUndefined();
    expect(disk.tasks[0]?.startedAt).toBeUndefined();

    const peerOut = execFileSync(
      'npx',
      ['tsx', '-e', `import { DreamQueue } from "./src/dreaming/DreamQueue.ts"; const q2 = new DreamQueue({ persistPath: ${JSON.stringify(qFile)}, maxConcurrent: 1 }); console.log(JSON.stringify({ running: q2.getStatus().running, got: q2.dequeue()?.id ?? null }));`],
      { encoding: 'utf8' },
    ).trim();
    expect(JSON.parse(peerOut)).toEqual({ running: 0, got: id });
  });

  it('W4-02: D1OrderLedger.update stamps ORDER_ROW_VERSION with targetUpdatedAt so rollback refuses concurrent T2', async () => {
    const db = new Database(':memory:');
    db.exec(KILN_D1_SCHEMA_SQL);
    let inject = false;
    let failSeen = false;
    let updateCallsA = 0;
    let seenCallsA = 0;
    let restoreCallsA = 0;
    const mk = (hook: boolean): D1DatabaseLike => ({
      prepare(sql: string) {
        let b: unknown[] = [];
        const stmt = {
          bind(...v: unknown[]) { b = v; return stmt; },
          async first() {
            return db.prepare(sql).get(...b) as Record<string, unknown> | undefined ?? null;
          },
          async all() { return { results: db.prepare(sql).all(...b) as Array<Record<string, unknown>> }; },
          async run() {
            if (hook && sql.includes('UPDATE kiln_orders')) {
              if (updateCallsA === 0) {
                updateCallsA += 1;
                const r = db.prepare(sql).run(...b);
                if (inject) {
                  inject = false;
                  await lB.update('o1', { status: 'in_production' }, { at: '2026-12-29T00:00:02Z', type: 'prod' });
                }
                return { success: true, meta: { changes: r.changes } };
              }
              restoreCallsA += 1;
            }
            if (hook && failSeen && sql.includes('INSERT OR IGNORE INTO kiln_seen_webhook_events')) {
              seenCallsA += 1;
              failSeen = false;
              throw new Error('SEEN_WRITE_FAIL');
            }
            const r = db.prepare(sql).run(...b);
            return { success: true, meta: { changes: r.changes } };
          },
        };
        return stmt;
      },
    });
    const lA = createAsyncD1OrderLedger(mk(true));
    const lB = createAsyncD1OrderLedger(mk(false));
    await lA.create({ orderId: 'o1', rail: 'printful-v2', skus: ['s'], status: 'pending_payment', totalCents: 1000, shippingCents: 200, marginApproved: true, sandbox: true, events: [] });
    inject = true;
    failSeen = true;
    await expect(handleStripeSandboxEventAsync(lA, { id: 'evt_1', type: 'checkout.session.completed', data: { object: { metadata: { orderId: 'o1' } } } })).rejects.toThrow('SEEN_WRITE_FAIL');
    expect(updateCallsA).toBe(1);
    expect(seenCallsA).toBe(1);
    expect(restoreCallsA).toBe(1);
    const finalOrder = await lB.get('o1');
    expect(finalOrder?.status).toBe('in_production');
    db.close();
  });

  it('W4-03: D1OrderLedger migrates dual-table crash residue and preserves rail on 4-column single-PK upgrade', async () => {
    // Dual-table crash residue (SQLite)
    const sqDual = new Database(':memory:');
    sqDual.exec('CREATE TABLE kiln_seen_webhook_events (event_id TEXT PRIMARY KEY, order_id TEXT, seen_at TEXT NOT NULL)');
    sqDual.exec("INSERT INTO kiln_seen_webhook_events VALUES ('e_main', 'o1', '2026-01-01T00:00:00Z')");
    sqDual.exec('CREATE TABLE kiln_seen_webhook_events_legacy (event_id TEXT PRIMARY KEY, order_id TEXT, seen_at TEXT NOT NULL)');
    sqDual.exec("INSERT INTO kiln_seen_webhook_events_legacy VALUES ('e_leg', 'o2', '2026-01-01T00:00:00Z')");
    const dualLedger = createSqliteOrderLedger(sqDual);
    expect(dualLedger.hasSeenEvent('e_main', 'stripe')).toBe(true);
    expect(dualLedger.hasSeenEvent('e_leg', 'printful-v2')).toBe(true);
    sqDual.close();

    // 4-column single-PK upgrade preserves rail (SQLite + D1)
    const db4 = new Database(':memory:');
    db4.exec("CREATE TABLE kiln_seen_webhook_events (event_id TEXT PRIMARY KEY, rail TEXT NOT NULL DEFAULT '', order_id TEXT, seen_at TEXT NOT NULL)");
    db4.exec("INSERT INTO kiln_seen_webhook_events VALUES ('evt_shared', 'printful-v2', 'o9', '2026-01-01T00:00:00Z')");
    const l4 = createSqliteOrderLedger(db4);
    expect(l4.hasSeenEvent('evt_shared', 'printful-v2')).toBe(true);
    expect(l4.hasSeenEvent('evt_shared', 'printify')).toBe(false);
    db4.close();

    const d1Db = new Database(':memory:');
    d1Db.exec("CREATE TABLE kiln_seen_webhook_events (event_id TEXT PRIMARY KEY, rail TEXT NOT NULL DEFAULT '', order_id TEXT, seen_at TEXT NOT NULL)");
    d1Db.exec("INSERT INTO kiln_seen_webhook_events VALUES ('evt_d1', 'printful-v2', 'o9', '2026-01-01T00:00:00Z')");
    const d1Like: D1DatabaseLike = {
      prepare(sql: string) {
        let b: unknown[] = [];
        const stmt = {
          bind(...v: unknown[]) { b = v; return stmt; },
          async first() { return d1Db.prepare(sql).get(...b) as Record<string, unknown> | undefined ?? null; },
          async all() { return { results: d1Db.prepare(sql).all(...b) as Array<Record<string, unknown>> }; },
          async run() { const r = d1Db.prepare(sql).run(...b); return { success: true, meta: { changes: r.changes } }; },
        };
        return stmt;
      },
    };
    const d1Ledger = createAsyncD1OrderLedger(d1Like);
    expect(await d1Ledger.hasSeenEvent('evt_d1', 'printful-v2')).toBe(true);
    expect(await d1Ledger.hasSeenEvent('evt_d1', 'printify')).toBe(false);
    d1Db.close();
  });

  it('W4-04 & W4-PRE-01: SoupStateManager, AestheticModel, MapElites, and EvolutionLedger re-validate under lock before quarantining', async () => {
    const dir = makeTmp('w4-04-');
    const p = path.join(dir, 'soup-state.json');
    writeFileSync(p, '{corrupt');
    const mA = new SoupStateManager({} as never, p);
    const origRead = fsp.readFile.bind(fsp);
    let injected = false;
    vi.spyOn(fsp, 'readFile').mockImplementation(((file: unknown, ...rest: unknown[]) => {
      return (origRead as (...a: unknown[]) => Promise<unknown>)(file, ...rest).then(async (val) => {
        if (!injected && String(file) === p) {
          injected = true;
          writeFileSync(p, JSON.stringify({ population: [], generation: 42, bestSeed: null, totalSeedsPromoted: 7, domainHeatmap: {}, lastCycleAt: '2026-12-29T00:00:00Z' }));
        }
        return val;
      });
    }) as typeof fsp.readFile);
    const loaded = await mA.load();
    vi.restoreAllMocks();
    expect(loaded.generation).toBe(42);
    expect(existsSync(p)).toBe(true);
    expect(readdirSync(dir).filter(f => f.includes('.corrupt-')).length).toBe(0);

    // W4-PRE-01: same-millisecond quarantine suffix uniqueness in EvolutionLedger
    const evoFile = path.join(dir, 'evo.json');
    const evo = new DiskEvolutionLedgerAdapter(evoFile);
    vi.spyOn(Date, 'now').mockReturnValue(1700000000000);
    writeFileSync(evoFile, '{bad1');
    evo.read();
    writeFileSync(evoFile, '{bad2');
    evo.read();
    vi.restoreAllMocks();
    expect(readdirSync(dir).filter(f => f.startsWith('evo.json.corrupt-')).length).toBe(2);

    // MapElites recovers valid concurrent write instead of quarantining
    const mpFile = path.join(dir, 'map.json');
    writeFileSync(mpFile, '{bad');
    const me = new MapElites([4, 4]);
    let mpInjected = false;
    const origMpRead = fsp.readFile.bind(fsp);
    vi.spyOn(fsp, 'readFile').mockImplementation(((file: unknown, ...rest: unknown[]) => {
      return (origMpRead as (...a: unknown[]) => Promise<unknown>)(file, ...rest).then((val) => {
        if (!mpInjected && canonicalStorePath(String(file)) === canonicalStorePath(mpFile)) {
          mpInjected = true;
          writeFileSync(mpFile, JSON.stringify({ dims: [4, 4], cells: [['0,0', { creationId: 'c1', fitness: 0.9, behavior: [0.1, 0.1] }]] }));
        }
        return val;
      });
    }) as typeof fsp.readFile);
    await me.load(mpFile);
    vi.restoreAllMocks();
    expect(me.size()).toBe(1);
    expect(readdirSync(dir).filter(f => f.includes('map.json.corrupt.')).length).toBe(0);
  });

  it('W4-05: HarnessMemory refuses to wipe prior episodes after transient EACCES on initialize and merges on recovery', async () => {
    const dir = makeTmp('w4-05-');
    const m1 = new HarnessMemory(dir);
    await m1.initialize();
    for (let i = 0; i < 5; i++) m1.recordEpisode({ type: 'generation', prompt: `p${i}`, code: `c${i}` });
    await m1.save();
    await m1.shutdown();

    const f = path.join(dir, 'harness-memory.json');
    chmodSync(f, 0o000);
    const m2 = new HarnessMemory(dir);
    await m2.initialize();
    // While still unreadable, save() must fail closed
    m2.recordEpisode({ type: 'generation', prompt: 'new-only', code: 'n' });
    const blocked = await m2.save();
    expect(blocked.isErr()).toBe(true);
    chmodSync(f, 0o644);

    // Once readable again, save() reconciles and keeps all 5 prior + 1 new episode
    const recovered = await m2.save();
    await m2.shutdown();
    expect(recovered.isOk()).toBe(true);
    const disk = JSON.parse(readFileSync(f, 'utf8')) as { episodes: Array<{ prompt: string }> };
    expect(disk.episodes.length).toBe(6);
    expect(disk.episodes.some(e => e.prompt === 'p0')).toBe(true);
    expect(disk.episodes.some(e => e.prompt === 'new-only')).toBe(true);
  });

  it('W4-06: AestheticModel.load rethrows EACCES without quarantining and save refuses overwrite while unreadable', async () => {
    const dir = makeTmp('w4-06-');
    const f = path.join(dir, 'aesthetic.json');
    const am1 = new AestheticModel();
    am1.update([{ behavior: [0.1, 0.2], rating: 4, domain: 'p5' }]);
    await am1.save(f);

    chmodSync(f, 0o000);
    const am2 = new AestheticModel();
    try {
      await expect(am2.load(f)).rejects.toThrow();
      expect(existsSync(f)).toBe(true);
      expect(readdirSync(dir).filter(x => x.includes('.corrupt.')).length).toBe(0);
    } finally {
      chmodSync(f, 0o644);
    }
    am2.update([{ behavior: [0.9, 0.9], rating: 1, domain: 'p5' }]);
    await am2.save(f);
    expect(JSON.parse(readFileSync(f, 'utf8')).length).toBe(1);
  });

  it('W4-07: FileActivatedKnowledgeStore cleans empty .lock dir if publishOwner fails', () => {
    const dir = makeTmp('w4-07-');
    const f = path.join(dir, 'knowledge.json');
    const s1 = new FileActivatedKnowledgeStore(f, { lockTimeoutMs: 50 });
    (s1 as unknown as { publishOwner: () => boolean }).publishOwner = () => {
      throw Object.assign(new Error('ENOSPC'), { code: 'ENOSPC' });
    };
    const snap = {
      schema: 'sinter.activated-creative-knowledge' as const,
      schemaVersion: 1 as const,
      status: 'active' as const,
      admissionDigest: '1'.repeat(64),
      admissionDigests: [] as string[],
      repetitions: 1,
      independentStudyDigests: [] as string[],
      transferEvidenceDigests: [] as string[],
      contraindications: [] as string[],
      compilerRuleVersion: 1,
      principleIds: ['p'],
      compilerRules: ['r'],
      scope: ['visual'],
      policyDigest: '2'.repeat(64),
      snapshotDigest: '3'.repeat(64),
      signature: 'sig',
    };
    expect(() => s1.save(snap as never)).toThrow('ENOSPC');
    expect(existsSync(`${f}.lock`)).toBe(false);

    const s2 = new FileActivatedKnowledgeStore(f, { lockTimeoutMs: 50 });
    s2.save(snap as never);
    expect(existsSync(f)).toBe(true);
  });

  it('W4-08: CreativeRunCoordinatorBase.finish serializes through persistence.claim so terminal status is not overwritten', async () => {
    const dir = makeTmp('w4-08-');
    const base = new FileCreativeRunPersistence(dir);
    let claims = 0;
    const persistence = {
      claim: async <T>(k: string, op: () => Promise<T>) => { claims += 1; return base.claim(k, op); },
      read: base.read.bind(base),
      write: async (r: Parameters<typeof base.write>[0]) => {
        if (r.status === 'completed') await new Promise(x => setTimeout(x, 25));
        return base.write(r);
      },
    };
    const coord = new CreativeRunCoordinatorBase({ releaseRoot: dir, persistence });
    const h = await coord.start({ entryPoint: 'studio-session', requestKey: 'rk-w4-08', prompt: 'A serene geometric wave field' });
    claims = 0;
    const [r1, r2] = await Promise.all([coord.finish(h, 'completed'), coord.finish(h, 'failed')]);
    expect(claims).toBe(2);
    expect(r1.record.status).toBe('completed');
    expect(r2.record.status).toBe('completed');
    expect((await coord.read('rk-w4-08'))?.record.status).toBe('completed');
  });

  it('W4-09: LineageTracker serializes concurrent ensureLoaded, rejects traversal IDs, does not cache failed persist, and retries transient reads', async () => {
    const dir = makeTmp('w4-09-');
    const ldir = path.join(dir, 'lineage');
    const w = new LineageTracker({ lineageDir: ldir });
    await w.record({ artifactId: 'art-1', provenance: 'fresh-generation' });

    const r = new LineageTracker({ lineageDir: ldir });
    const [g1, g2] = await Promise.all([r.get('art-1'), r.get('art-1')]);
    expect(g1?.artifactId).toBe('art-1');
    expect(g2?.artifactId).toBe('art-1');

    await expect(w.record({ artifactId: '../escaped', provenance: 'fresh-generation' })).rejects.toThrow(/Invalid lineage artifactId/);
    expect(existsSync(path.join(dir, 'escaped.json'))).toBe(false);

    const ro = path.join(dir, 'ro');
    mkdirSync(ro);
    const t2 = new LineageTracker({ lineageDir: ro });
    chmodSync(ro, 0o555);
    await expect(t2.record({ artifactId: 'ghost', provenance: 'fresh-generation' })).rejects.toThrow();
    chmodSync(ro, 0o755);
    expect(await t2.get('ghost')).toBeUndefined();

    const artPath = path.join(ldir, 'art-1.json');
    chmodSync(artPath, 0o000);
    const retryReader = new LineageTracker({ lineageDir: ldir });
    try {
      expect(await retryReader.get('art-1')).toBeUndefined();
      expect((await retryReader.getIntegrityFaults()).corruptFiles.length).toBe(0);
    } finally {
      chmodSync(artPath, 0o644);
    }
    expect((await retryReader.get('art-1'))?.artifactId).toBe('art-1');
  });

  it('W4-10: EventStore.init does not revert concurrent branch switch and undo rejects double-undo atomically', () => {
    const dir = makeTmp('w4-10-');
    const a = new EventStore({ projectRoot: dir });
    a.init();
    a.createBranch('feat');
    a.switchBranch('feat');
    const b = new EventStore({ projectRoot: dir });
    b.init();
    expect(a.getActiveBranch()).toBe('feat');
    a.switchBranch('main');
    expect(b.getActiveBranch()).toBe('main');

    a.append('seed_use', { step: 1 });
    a.undo();
    expect(() => b.undo()).toThrow(/Cannot undo 'undo'/);
    expect(a.queryEvents({ type: 'undo' }).length).toBe(1);
    a.close();
    b.close();
  });

  it('W4-11: AutonomousGardener stops cleanly from Cycle 1 callback and neither gardener nor SinterCortex leaks abort listeners', async () => {
    const cell = {
      cellId: 'a:5|b:5',
      coordinates: [5, 5],
      nearElites: [],
      elite: {
        id: 'e1',
        artifactRef: { uri: 'u', hash: 'a'.repeat(64), kind: 'generated-code' },
        descriptor: { values: [{ axis: 'a', value: 0.5 }, { axis: 'b', value: 0.5 }], source: 't', extractedAt: '2026-01-01T00:00:00Z' },
        lineage: { artifactId: 'e1', parentIds: [], provenance: 'fresh-generation', createdAt: '2026-01-01T00:00:00Z' },
        qualityScore: 0.7,
        signals: { novelty: 0.5, structure: 0.5, temporalRichness: 0.5, perturbationResilience: 0.5, fertility: 0.5, aesthetic: 0.5 },
        archivedAt: '2026-01-01T00:00:00Z',
      },
    };
    const g = new AutonomousGardener({ mode: 'co-create', totalBudget: 100 });
    (g.getScheduler() as unknown as { getCycleInterval: () => number }).getCycleInterval = () => 400;
    let cycles = 0;
    const t0 = Date.now();
    await g.start(() => [cell as never], () => ['a', 'b'] as never, () => { cycles += 1; g.stop(); });
    expect(cycles).toBe(1);
    expect(Date.now() - t0).toBeLessThan(200);

    const snap = () => ({
      timestamp: new Date().toISOString(),
      taskPipeline: { pending: 0, inProgress: 0, completed: 5, failed: 0, skipped: 0, acceptanceRate: 1, failureBreakdown: {} },
      llmHealth: { avgLatencyMs: 100, successRate: 1, recentErrorCount: 0, lastError: null, activeProvider: 'p', activeModel: 'm' },
      scoreTrend: { scores: [0.8], average: 0.8, count: 1 },
      activeProcesses: [],
      eventsProcessed: 1,
    });
    const c = new SinterCortex({
      perceptionBus: { getSnapshot: snap },
      goalStore: { getActiveGoals: () => [] },
      config: { autonomyLevel: 'assist', loopIntervalMs: 5, budgetActionsLimit: 10, budgetTokenLimit: 1000, maxConsecutiveFailures: 3 },
      onEvent: () => {},
    });
    c.start();
    const sig = (c as unknown as { abortController: AbortController }).abortController.signal;
    await new Promise(r => setTimeout(r, 80));
    expect(getEventListeners(sig, 'abort').length).toBeLessThanOrEqual(1);
    c.stop();
  });

  it('W4-12: awaitDraftAttempt absorbs rejection when runSignal is pre-aborted', async () => {
    const unhandled: unknown[] = [];
    const onUnhandled = (e: unknown) => unhandled.push(e);
    process.on('unhandledRejection', onUnhandled);
    try {
      const run = new AbortController();
      const att = new AbortController();
      run.abort(new Error('USER_STOP'));
      const res = await awaitDraftAttempt({} as never, Promise.reject(new Error('LATE_GEN_FAIL')), run, att, 1);
      await new Promise(r => setImmediate(r));
      expect(res).toBeUndefined();
      expect(unhandled.length).toBe(0);
    } finally {
      process.off('unhandledRejection', onUnhandled);
    }
  });

  it('W4-13: collectKiloStream ignores null/primitive SSE JSON chunks and releases body lock', async () => {
    const res = new Response(
      new ReadableStream({ start(c) { c.enqueue(Buffer.from('data: null\n\ndata: 42\n\ndata: [DONE]\n\n')); c.close(); } }),
      { headers: { 'content-type': 'text/event-stream' } },
    );
    const data = await collectKiloStream(res);
    expect((data.choices as Array<{ message: { content: string } }>)[0]?.message.content).toBe('');
    expect(res.body?.locked).toBe(false);
  });

  it('W4-14: releaseDirLease invokes onMismatch on missing owner.json and FileLiminalProductCommandStore heartbeat ignores foreign lease', async () => {
    const dir = makeTmp('w4-14-');
    const lease = path.join(dir, 'j.lock');
    await acquireDirLease({ lease, token: 'A', timeoutMs: 1000 });
    rmSync(lease, { recursive: true, force: true });
    mkdirSync(lease);
    await expect(releaseDirLease(lease, 'A', () => new Error('JOURNAL_LEASE_LOST'))).rejects.toThrow('JOURNAL_LEASE_LOST');

    const origSI = globalThis.setInterval;
    (globalThis as unknown as { setInterval: typeof setInterval }).setInterval = (fn: (...args: unknown[]) => void, ms?: number, ...rest: unknown[]) =>
      origSI(fn, ms === 10_000 ? 25 : ms, ...rest);
    const storeFile = path.join(dir, 'store.json');
    const store = new FileLiminalProductCommandStore(storeFile, { leaseTimeoutMs: 500, leaseMaxWaitMs: 500 });
    let deltaMs = -1;
    try {
      await store.withLease('k1', async () => {
        const ldir = path.join(`${storeFile}.leases`, readdirSync(`${storeFile}.leases`)[0]!);
        rmSync(ldir, { recursive: true, force: true });
        mkdirSync(ldir);
        writeFileSync(path.join(ldir, 'owner.json'), JSON.stringify({ pid: 999999, token: 'dead' }));
        const old = new Date(Date.now() - 100_000);
        utimesSync(ldir, old, old);
        const before = statSync(ldir).mtimeMs;
        await new Promise(r => setTimeout(r, 80));
        deltaMs = Math.round(statSync(ldir).mtimeMs - before);
      });
    } finally {
      globalThis.setInterval = origSI;
    }
    expect(deltaMs).toBe(0);
  });

  it('W4-PRE-02: BaseProvider.withTimeout cleans parent abort listeners after generate() completes', async () => {
    class TestProvider extends BaseProvider {
      readonly name = 'test-timeout';
      get capabilities(): ProviderCapabilities {
        return { thinking: false, streaming: true, jsonMode: false, toolUse: false, vision: false, maxContextTokens: 4096, maxOutputTokens: 1024 };
      }
      protected async generateImpl(req: ProviderRequest) {
        this.withTimeout(req.signal, 60_000);
        return ok<ProviderResponse>({ success: true, content: 'ok', model: 'm', provider: 'test-timeout', finishReason: 'stop' });
      }
      protected async *streamImpl(): AsyncGenerator<StreamEvent> {
        yield { type: 'done' };
      }
    }
    const p = new TestProvider({ provider: 'test-timeout', model: 'm', baseUrl: 'http://127.0.0.1:1' } as never);
    const parent = new AbortController();
    for (let i = 0; i < 20; i++) {
      const res = await p.generate({ prompt: 'hi', systemPrompt: 's', signal: parent.signal });
      expect(res.isOk()).toBe(true);
    }
    expect(getEventListeners(parent.signal, 'abort').length).toBe(0);
  });
});
