import { describe, it, expect, afterEach, vi } from 'vitest';
import {
  chmodSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  rmSync,
  utimesSync,
  writeFileSync,
} from 'node:fs';
import { createHash } from 'node:crypto';
import fsPromises from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import Database from 'better-sqlite3';
import { acquireDirLease, LeaseTimeoutError } from '../../../src/utils/dirLease.js';
import { withFileLock, withFileLockSync } from '../../../src/utils/fileLock.js';
import {
  createAsyncD1OrderLedger,
  createSqliteOrderLedger,
  KILN_D1_SCHEMA_SQL,
  LEDGER_RESTORE_ORDER,
  ORDER_ROW_VERSION,
  type D1DatabaseLike,
  type D1PreparedStatementLike,
} from '../../../src/kiln/D1OrderLedger.js';
import { abortable } from '../../../src/utils/abort.js';
import { DreamQueue } from '../../../src/dreaming/DreamQueue.js';
import { SeedBank } from '../../../src/compost/SeedBank.js';
import { SoupStateManager } from '../../../src/compost/SoupStateManager.js';
import { PreferenceEventLogger } from '../../../src/learning/PreferenceEventLogger.js';
import { HarnessMemory } from '../../../src/harness/HarnessMemory.js';
import { appendFitnessObservation, readFitnessObservations } from '../../../src/quality/FitnessObservationStore.js';
import { DiskEvolutionLedgerAdapter, EvolutionLedger } from '../../../src/runtime-core/EvolutionLedger.js';
import { FileCampaignLedgerPersistence } from '../../../src/creative-run/CampaignPersistence.js';
import { FileCreativeRunPersistence } from '../../../src/creative-run/CreativeRunCoordinatorBase.js';
import { FileGenerationAttemptPersistence } from '../../../src/runtime-core/generationAttemptSink.js';
import { FileDreamAssimilationRunStore } from '../../../src/creative-run/DreamAssimilationRun.js';
import { EventStore } from '../../../src/compost/EventStore.js';
import { markDreamSeen } from '../../../src/dreaming/DreamOpening.js';
import { parseOpenAIStream, parseAnthropicStream, parseOllamaStream } from '../../../src/llm/StreamParser.js';
import { AnthropicBatchClient } from '../../../src/llm/AnthropicBatchClient.js';
import { runBatchLane, BatchLaneRefusal } from '../../../src/cli/LiminalBatchLane.js';
import { EventLedger, readEventsFromFile } from '../../../src/telemetry/EventLedger.js';
import { FileActivatedKnowledgeStore } from '../../../src/dreaming/research/DreamKnowledgeActivation.js';
import { SinterFS } from '../../../src/fs/SinterFS.js';
import { ArchiveEntriesFSAdapter } from '../../../src/fs/adapters/ArchiveEntries.js';
import { TasteLearningService } from '../../../src/learning/TasteLearningService.js';
import { createCreativeLabelAdmission } from '../../../src/learning/CreativeLabelAdmission.js';
import { EventEmitter } from 'node:events';

const mockSpawn = vi.hoisted(() => vi.fn());
vi.mock('child_process', async (importOriginal) => {
  const actual = await importOriginal<typeof import('child_process')>();
  return { ...actual, spawn: mockSpawn };
});

import { captureMicAudio } from '../../../packages/audio-core/src/MicCapture.js';

const tempDirs: string[] = [];
function makeTmp(prefix: string): string {
  const dir = mkdtempSync(path.join(os.tmpdir(), prefix));
  tempDirs.push(dir);
  return dir;
}

function makeStream(chunks: string[]): ReadableStream<Uint8Array> {
  return new ReadableStream<Uint8Array>({
    start(controller) {
      for (const c of chunks) controller.enqueue(Buffer.from(c));
      controller.close();
    },
  });
}

function makeD1Adapter(
  db: Database.Database,
  hooks?: { onRun?: (sql: string) => void | Promise<void>; enableBatch?: boolean },
): D1DatabaseLike {
  const makeStmt = (sql: string): D1PreparedStatementLike => {
    let bound: unknown[] = [];
    const handle: D1PreparedStatementLike = {
      bind(...values: unknown[]) { bound = values; return handle; },
      first<T>() { return Promise.resolve((db.prepare(sql).get(...bound) as T | undefined) ?? null); },
      async run() {
        await hooks?.onRun?.(sql);
        const info = db.prepare(sql).run(...bound);
        return { meta: { changes: info.changes } };
      },
      all<T>() { return Promise.resolve({ results: db.prepare(sql).all(...bound) as T[] }); },
    };
    return handle;
  };
  const adapter: D1DatabaseLike = { prepare: makeStmt };
  if (hooks?.enableBatch) {
    adapter.batch = async (stmts) => {
      const results: unknown[] = [];
      const tx = db.transaction(() => {
        for (const _ of stmts) { /* executed below */ }
      });
      tx();
      for (const s of stmts) results.push(await s.run());
      return results;
    };
  }
  return adapter;
}

afterEach(() => {
  vi.restoreAllMocks();
  for (const dir of tempDirs.splice(0)) {
    try {
      for (const entry of readdirSync(dir)) {
        const p = path.join(dir, entry);
        try { chmodSync(p, 0o755); } catch { /* ignore */ }
      }
    } catch { /* ignore */ }
    rmSync(dir, { recursive: true, force: true });
  }
});

describe('Wave 3 hardcore audit regressions', () => {
  it('W3-01: acquireDirLease times out promptly on aged missing-owner lock with held .reclaim mutex', async () => {
    const dir = makeTmp('w3-01-');
    const lease = path.join(dir, 'test.lease');
    mkdirSync(lease);
    const old = new Date(Date.now() - 180_000);
    utimesSync(lease, old, old);
    mkdirSync(`${lease}.reclaim`);
    writeFileSync(path.join(`${lease}.reclaim`, 'owner.json'), JSON.stringify({ pid: process.pid, token: 'reclaim-live' }));

    const started = Date.now();
    await expect(acquireDirLease({ lease, token: 'waiter', timeoutMs: 100, staleMs: 60_000 }))
      .rejects.toBeInstanceOf(LeaseTimeoutError);
    expect(Date.now() - started).toBeLessThan(800);
  });

  it('W3-02 & W3-03 & W3-04: fileLock restores via link without overwriting C; EventLedger preserves successor lock; KnowledgeStore protects live owner', async () => {
    const dir = makeTmp('w3-02-04-');
    const lockPath = path.join(dir, 'sync.lock');
    const realRenameSync = (await import('node:fs')).renameSync;
    const lockCalls: string[] = [];

    // W3-03: verify withFileLockSync never replaces a 3rd holder written right after retired rename
    const origSync = withFileLockSync(lockPath, () => {
      const moved = `${lockPath}.manual-b`;
      realRenameSync(lockPath, moved);
      writeFileSync(lockPath, `${process.pid}-C-LIVE\n`);
      lockCalls.push('swapped');
      return 'ok';
    });
    expect(origSync).toBe('ok');
    expect(lockCalls).toEqual(['swapped']);
    expect(readFileSync(lockPath, 'utf8')).toBe(`${process.pid}-C-LIVE\n`);

    // W3-03 async counterpart
    const asyncLock = path.join(dir, 'async.lock');
    await withFileLock(asyncLock, async () => {
      realRenameSync(asyncLock, `${asyncLock}.manual-b`);
      writeFileSync(asyncLock, `${process.pid}-C-ASYNC\n`);
    });
    expect(readFileSync(asyncLock, 'utf8')).toBe(`${process.pid}-C-ASYNC\n`);

    // W3-04: EventLedger delegates to fileLock and completes cleanly
    const evFile = path.join(dir, 'events.jsonl');
    const ledger = new EventLedger({ filePath: evFile, forceInTest: true });
    await ledger.record({
      event: 'w3.test', role: 'generator', domain: 'p5', model: 'm', provider: 'p',
      runId: null, episodeId: null, costUsd: null, evidenceRefs: [],
      inputHash: `sha256:${'a'.repeat(64)}`, latencyMs: 1, verdict: 'success', payload: { ok: true },
    });
    const { events } = await readEventsFromFile(evFile);
    expect(events.length).toBe(1);
    expect(events[0]?.event).toBe('w3.test');
    expect(existsSync(`${evFile}.lock`)).toBe(false);

    // W3-02: FileActivatedKnowledgeStore protects existing owner file
    const kFile = path.join(dir, 'knowledge.json');
    const kLock = `${kFile}.lock`;
    mkdirSync(kLock);
    writeFileSync(path.join(kLock, 'owner'), `${process.pid}:B-OWNER`);
    const store = new FileActivatedKnowledgeStore(kFile, { lockTimeoutMs: 50 });
    expect(() => store.save({
      schema: 'sinter.activated-creative-knowledge', schemaVersion: 1, status: 'active',
      admissionDigest: '1'.repeat(64), admissionDigests: [], repetitions: 1,
      independentStudyDigests: [], transferEvidenceDigests: [], contraindications: [],
      compilerRuleVersion: 1, principleIds: ['p'], compilerRules: ['r'], scope: ['visual'],
      policyDigest: '2'.repeat(64), snapshotDigest: '3'.repeat(64), signature: 'sig',
    } as never)).toThrow('KNOWLEDGE_STORE_LOCKED');
    expect(readFileSync(path.join(kLock, 'owner'), 'utf8')).toBe(`${process.pid}:B-OWNER`);
  });

  it('W3-05 & W3-06 & W3-07: Kiln legacy Stripe wildcard migration, resumable D1 migration, and CAS rollback guard', async () => {
    const legacySql = `
      CREATE TABLE kiln_orders (
        order_id TEXT PRIMARY KEY, rail TEXT NOT NULL, provider_id TEXT, skus_json TEXT NOT NULL,
        status TEXT NOT NULL, total_cents INTEGER NOT NULL, shipping_cents INTEGER NOT NULL,
        margin_approved INTEGER NOT NULL, sandbox INTEGER NOT NULL DEFAULT 0,
        lookup_token TEXT, tracking_code TEXT, carrier TEXT, events_json TEXT NOT NULL,
        created_at TEXT NOT NULL, updated_at TEXT NOT NULL
      );
      CREATE TABLE kiln_seen_webhook_events (event_id TEXT PRIMARY KEY, order_id TEXT, seen_at TEXT NOT NULL);
      INSERT INTO kiln_orders VALUES ('ord-1', 'printful-v2', NULL, '["s1"]', 'paid', 100, 0, 1, 1, NULL, NULL, NULL, '[]', '2026-01-01T00:00:00Z', '2026-01-01T00:00:00Z');
      INSERT INTO kiln_seen_webhook_events VALUES ('evt_stripe_1', 'ord-1', '2026-01-01T00:01:00Z');
    `;

    // W3-05: SQLite legacy migration tags old rows with wildcard rail=''
    const sqlDb = new Database(':memory:');
    sqlDb.exec(legacySql);
    const sqlLedger = createSqliteOrderLedger(sqlDb, { sandbox: true });
    expect(sqlLedger.hasSeenEvent('evt_stripe_1', 'stripe')).toBe(true);
    expect(sqlLedger.hasSeenEvent('evt_stripe_1', 'printful-v2')).toBe(true);
    sqlDb.close();

    // W3-06: interrupted async D1 migration recovers stranded _legacy rows on retry
    const migDb = new Database(':memory:');
    migDb.exec(legacySql);
    let failOnce = true;
    const d1 = createAsyncD1OrderLedger(makeD1Adapter(migDb, {
      onRun: (sql) => {
        if (failOnce && sql.includes('INSERT OR IGNORE INTO kiln_seen_webhook_events')) {
          failOnce = false;
          throw new Error('D1_TRANSIENT_IO');
        }
      },
    }), { sandbox: true });
    await expect(d1.hasSeenEvent('evt_stripe_1', 'stripe')).rejects.toThrow('D1_TRANSIENT_IO');
    expect(await d1.hasSeenEvent('evt_stripe_1', 'stripe')).toBe(true);
    const legacyLeft = (migDb.prepare("SELECT COUNT(*) AS c FROM sqlite_master WHERE name='kiln_seen_webhook_events_legacy'").get() as { c: number }).c;
    expect(legacyLeft).toBe(0);
    migDb.close();

    // W3-07: LEDGER_RESTORE_ORDER with expectedUpdatedAt refuses to clobber concurrent delivered update
    const casDb = new Database(':memory:');
    casDb.exec(KILN_D1_SCHEMA_SQL);
    const casLedger = createAsyncD1OrderLedger(makeD1Adapter(casDb), { sandbox: true });
    const paid = await casLedger.create({
      orderId: 'ord-cas', rail: 'printify', providerId: 'p1', skus: ['s'], status: 'paid',
      totalCents: 100, shippingCents: 0, marginApproved: true, sandbox: true, events: [],
    });
    const shipped = await casLedger.update('ord-cas', { status: 'shipped' }, { at: '2026-01-01T00:02:00Z', status: 'shipped', note: 'ship' }, ['paid']);
    const shippedVer = (shipped as unknown as Record<symbol, string>)[ORDER_ROW_VERSION];
    expect(typeof shippedVer).toBe('string');
    const delivered = await casLedger.update('ord-cas', { status: 'delivered' }, { at: '2026-01-01T00:03:00Z', status: 'delivered', note: 'deliv' }, ['shipped']);
    expect(delivered?.status).toBe('delivered');
    const restoreFn = (casLedger as unknown as Record<symbol, (o: typeof paid, v?: string) => Promise<void | boolean>>)[LEDGER_RESTORE_ORDER];
    expect(typeof restoreFn).toBe('function');
    await restoreFn(paid, shippedVer);
    const afterRestore = await casLedger.get('ord-cas');
    expect(afterRestore?.status).toBe('delivered');
    expect(afterRestore?.events.length).toBe(2);
    casDb.close();
  });

  it('W3-08: abortable attaches rejection handler before throwing on pre-aborted signal', async () => {
    const unhandled: unknown[] = [];
    const onUnhandled = (err: unknown) => { unhandled.push(err); };
    process.on('unhandledRejection', onUnhandled);
    try {
      const ac = new AbortController();
      ac.abort(new Error('ALREADY_ABORTED'));
      const failing = Promise.reject(new Error('LATE_OP_ERROR'));
      await expect(abortable(failing, ac.signal)).rejects.toThrow('ALREADY_ABORTED');
      await new Promise(resolve => setImmediate(resolve));
      expect(unhandled.length).toBe(0);
    } finally {
      process.off('unhandledRejection', onUnhandled);
    }
  });

  it('W3-09..W3-12: DreamQueue abandonClaim persists requeue; SeedBank rolls back pruneOld & refreshes; SoupStateManager safe on EACCES; PreferenceEventLogger deduplicates', async () => {
    const dir = makeTmp('w3-09-12-');

    // W3-09: DreamQueue.abandonClaim persists queued status so peer can dequeue
    const qFile = path.join(dir, 'queue.json');
    const q1 = new DreamQueue({ persistPath: qFile, maxQueueSize: 10 });
    const q2 = new DreamQueue({ persistPath: qFile, maxQueueSize: 10 });
    const taskId = q1.enqueue('elite-x-elite', [{ id: 'a', descriptor: [0], quality: 0.5 }], 1);
    const claimed = q1.dequeue();
    expect(claimed?.id).toBe(taskId);
    q1.abandonClaim(taskId!);
    expect(q1.getStatus().queued).toBe(1);
    expect(q1.getStatus().running).toBe(0);
    const qDisk = JSON.parse(readFileSync(qFile, 'utf8')) as { tasks: Array<{ status: string; ownerPid?: number; ownerId?: string; startedAt?: string }> };
    expect(qDisk.tasks[0]?.status).toBe('queued');
    expect(qDisk.tasks[0]?.ownerPid).toBeUndefined();
    expect(qDisk.tasks[0]?.ownerId).toBeUndefined();
    expect(qDisk.tasks[0]?.startedAt).toBeUndefined();
    expect(q2.dequeue()?.id).toBe(taskId);

    // W3-10: SeedBank.pruneOld rolls back and keeps .md when save() fails; warm readers see peer adds
    const sbDir = path.join(dir, 'seeds');
    const sbConfig = { seedDir: sbDir, nuggetRetentionDays: 30 } as never;
    const bankA = new SeedBank(sbConfig);
    const bankB = new SeedBank(sbConfig);
    await bankA.add({
      id: 'old-seed',
      content: 'sketch',
      score: 0.1,
      source: { domains: ['p5', 'glsl'], collisionType: 'cross-domain', fragments: ['a', 'b'] },
      promotedAt: new Date(Date.now() - 86_400_000 * 60).toISOString(),
      usedBy: [],
      useCount: 0,
    } as never);
    const oldMd = path.join(sbDir, 'latest', 'old-seed.md');
    expect(existsSync(oldMd)).toBe(true);
    expect((await bankB.reuseMetrics()).available).toBe(1);
    vi.spyOn(bankA as unknown as { save: () => Promise<void> }, 'save').mockRejectedValueOnce(new Error('ENOSPC'));
    await expect(bankA.pruneOld(30)).rejects.toThrow('ENOSPC');
    expect(existsSync(oldMd)).toBe(true);
    expect((await bankA.reuseMetrics()).available).toBe(1);

    // W3-11: SoupStateManager clones default state, skips EACCES quarantine, keeps sequential generation increments
    const soupDir = path.join(dir, 'soup');
    mkdirSync(soupDir, { recursive: true });
    const soupFile = path.join(soupDir, 'soup2.json');
    const mgr = new SoupStateManager({} as never, soupFile);
    const sA = await mgr.load();
    const sB = await mgr.load();
    sA.population.push({ id: 'only-a' } as never);
    expect(sB.population.length).toBe(0);
    const s1 = await mgr.load();
    s1.generation = 1;
    await mgr.save(s1);
    const s2 = await mgr.load();
    s2.generation = 2;
    await mgr.save(s2);
    const s3 = mgr.updateGeneration(s2);
    await mgr.save(s3);
    expect((await mgr.load()).generation).toBe(3);

    chmodSync(soupFile, 0o000);
    try {
      await mgr.load();
      expect(mgr.getLastLoadIssue()?.kind).toBe('unreadable');
      expect(readdirSync(soupDir).filter(f => f.includes('.corrupt-')).length).toBe(0);
    } finally {
      chmodSync(soupFile, 0o644);
    }

    // W3-12: PreferenceEventLogger serializes concurrent syncNewFiles and retries transient read errors
    const prefDir = path.join(dir, 'prefs');
    const prefWriter = new PreferenceEventLogger({ prefDir });
    const prefReader = new PreferenceEventLogger({ prefDir });
    await prefWriter.log({ action: 'pin', sessionId: 'sess-1', artifactId: 'c1' });
    const [exported, stats] = await Promise.all([prefReader.exportSession('sess-1'), prefReader.getStats()]);
    expect(exported.length).toBe(1);
    expect(stats.totalEvents).toBe(1);

    const prefDir2 = path.join(dir, 'prefs2');
    const pw2 = new PreferenceEventLogger({ prefDir: prefDir2 });
    await pw2.log({ action: 'pin', sessionId: 'sess-2', artifactId: 'c2' });
    const f2 = readdirSync(prefDir2).find(f => f.endsWith('.json'))!;
    const p2 = path.join(prefDir2, f2);
    const realReadFile = fsPromises.readFile;
    let injected = false;
    vi.spyOn(fsPromises, 'readFile').mockImplementation(((file: unknown, ...rest: unknown[]) => {
      if (!injected && String(file) === p2) {
        injected = true;
        const err = Object.assign(new Error('EACCES'), { code: 'EACCES' });
        return Promise.reject(err);
      }
      return (realReadFile as (...a: unknown[]) => Promise<unknown>)(file, ...rest);
    }) as typeof fsPromises.readFile);
    const pr2 = new PreferenceEventLogger({ prefDir: prefDir2 });
    expect((await pr2.getEvents()).length).toBe(0);
    expect((await pr2.getEvents()).length).toBe(1);
  });

  it('W3-13..W3-18: hardened lock siblings refuse live aged locks, append newline to torn JSONL, avoid EACCES quarantine, and preserve foreign batch lease', async () => {
    const dir = makeTmp('w3-13-18-');

    // W3-13: HarnessMemory fails closed under live lock aged 15s
    const hmDir = path.join(dir, 'hm');
    mkdirSync(hmDir);
    const hmLock = path.join(hmDir, 'harness-memory.json.lock');
    writeFileSync(hmLock, `${process.pid}-LIVE\n`);
    const old15 = new Date(Date.now() - 15_000);
    utimesSync(hmLock, old15, old15);
    const hm = new HarnessMemory(hmDir);
    hm.recordEpisode({ type: 'generation', prompt: 'p', code: 'c' });
    const hmSave = await hm.save();
    expect(hmSave.isErr()).toBe(true);
    expect(existsSync(hmLock)).toBe(true);

    // W3-14: FitnessObservationStore prepends newline on torn JSONL tail
    const fitFile = path.join(dir, 'fitness.jsonl');
    writeFileSync(fitFile, '{"torn');
    await appendFitnessObservation({
      runId: 'run-w3-14',
      domain: 'p5',
      sourceCode: 'function setup(){}',
      score: 0.7,
      confidence: 0.9,
      failureClass: 'none',
    }, { filePath: fitFile });
    const readFit = await readFitnessObservations({ filePath: fitFile });
    expect(readFit.observations.length).toBe(1);
    expect(readFit.observations[0]?.score).toBe(0.7);
    expect(readFit.malformedCount).toBe(1);

    // W3-15: EvolutionLedger refuses to quarantine healthy file on EACCES
    const evoFile = path.join(dir, 'evo.json');
    const evoAdapter = new DiskEvolutionLedgerAdapter(evoFile);
    const evo = new EvolutionLedger(evoAdapter);
    evo.recordFailure({ id: 'keep-me', domain: 'p5', failureClass: 'render', message: 'm' });
    chmodSync(evoFile, 0o000);
    try {
      expect(() => evoAdapter.read()).toThrow();
      expect(readdirSync(dir).filter(f => f.startsWith('evo.json.corrupt-')).length).toBe(0);
    } finally {
      chmodSync(evoFile, 0o644);
    }

    // W3-17: CampaignPersistence, CreativeRunCoordinatorBase, generationAttemptSink, DreamAssimilationRun preserve successor lock dirs
    const cDir = path.join(dir, 'camp');
    const rDir = path.join(dir, 'coord');
    const gDir = path.join(dir, 'gen');
    const dDir = path.join(dir, 'dreamrun');
    for (const p of [cDir, rDir, gDir, dDir]) mkdirSync(p);
    const kHash = createHash('sha256').update('k1').digest('hex');

    const camp = new FileCampaignLedgerPersistence(cDir);
    const campLock = path.join(cDir, `${kHash}.json.lock`);
    await camp.claim('k1', async () => {
      rmSync(campLock, { recursive: true, force: true });
      mkdirSync(campLock);
      writeFileSync(path.join(campLock, 'owner.json'), JSON.stringify({ pid: process.pid, token: 'B' }));
    });
    expect(existsSync(campLock)).toBe(true);

    const coord = new FileCreativeRunPersistence(rDir);
    const coordLock = path.join(rDir, `${kHash}.json.lock`);
    coord.claimSync('k1', () => {
      rmSync(coordLock, { recursive: true, force: true });
      mkdirSync(coordLock);
      writeFileSync(path.join(coordLock, 'owner.json'), JSON.stringify({ pid: process.pid, token: 'B' }));
    });
    expect(existsSync(coordLock)).toBe(true);

    const gen = new FileGenerationAttemptPersistence(gDir);
    const genHash = createHash('sha256').update('run1\0cand1').digest('hex');
    const genLock = path.join(gDir, `${genHash}.json.lock`);
    await gen.claim('run1', 'cand1', async () => {
      expect(existsSync(genLock)).toBe(true);
      rmSync(genLock, { recursive: true, force: true });
      mkdirSync(genLock);
      writeFileSync(path.join(genLock, 'owner.json'), JSON.stringify({ pid: process.pid, token: 'B' }));
    });
    expect(existsSync(genLock)).toBe(true);
    expect(JSON.parse(readFileSync(path.join(genLock, 'owner.json'), 'utf8')).token).toBe('B');

    const dreamStore = new FileDreamAssimilationRunStore(dDir);
    const dHash = createHash('sha256').update(JSON.stringify('req-1')).digest('hex');
    const dLock = path.join(dDir, `${dHash}.lock`);
    await dreamStore.claim('req-1', async () => {
      expect(existsSync(dLock)).toBe(true);
      rmSync(dLock, { recursive: true, force: true });
      mkdirSync(dLock);
      writeFileSync(path.join(dLock, 'owner.json'), JSON.stringify({ pid: process.pid, token: 'B' }));
    });
    expect(existsSync(dLock)).toBe(true);
    expect(JSON.parse(readFileSync(path.join(dLock, 'owner.json'), 'utf8')).token).toBe('B');

    // W3-18: LiminalBatchLane refuses corrupt lock with BatchLaneRefusal('BATCH_RUN_LOCKED') and preserves foreign lease
    const batchDir = path.join(dir, 'batch');
    mkdirSync(batchDir);
    const batchLease = path.join(batchDir, '.batch-lane.lock');
    writeFileSync(batchLease, '{corrupt');
    const baseInput = {
      outputRoot: batchDir,
      pieces: [{ id: 'p1', domain: 'p5', prompt: 'stars' }],
      model: 'claude-sonnet-5-5',
      budgetUsd: 5,
      marginPct: 0,
      providerCallsPerLoop: 4,
      maxTokens: 100,
      concurrency: 1,
      retryRounds: 0,
      dryRun: false,
      log: () => undefined,
    };
    await expect(runBatchLane(baseInput)).rejects.toMatchObject({ code: 'BATCH_RUN_LOCKED' });
    expect(BatchLaneRefusal.name).toBe('BatchLaneRefusal');
    expect(existsSync(batchLease)).toBe(true);

    writeFileSync(batchLease, JSON.stringify({ host: os.hostname(), pid: process.pid, token: 'foreign' }));
    await expect(runBatchLane(baseInput)).rejects.toMatchObject({ code: 'BATCH_RUN_LOCKED' });
    expect(readFileSync(batchLease, 'utf8')).toContain('foreign');
  });

  it('W3-19..W3-23: EventStore syncs branch & snapshot; DreamOpening quarantines corrupt JSON; StreamParser rejects null SSE; BatchClient cancels sleep; MicCapture clears timeout on ENTER', async () => {
    const dir = makeTmp('w3-19-23-');

    // W3-19: EventStore stale handle sees peer switchBranch and scopes snapshots per branch
    const esA = new EventStore({ projectRoot: dir });
    esA.init();
    const esB = new EventStore({ projectRoot: dir });
    esB.init();
    esA.append('seed_use', { step: 1 }, 'main');
    esA.createBranch('feat');
    esA.switchBranch('feat');
    const mainLatest = esA.queryEvents({ branch: 'main', limit: 1 })[0]!.id;
    const featEv = esA.append('seed_use', { step: 2 }, 'feat');
    expect(featEv.id).toBeGreaterThan(mainLatest);
    expect(esB.getActiveBranch()).toBe('feat');
    esA.saveSnapshot({ ok: true }, 'main');
    expect(esA.getLatestSnapshot('main')?.afterEventId).toBe(mainLatest);
    esA.close();
    esB.close();

    // W3-20: DreamOpening.markDreamSeen quarantines corrupt seen.json and throws DREAM_SEEN_CORRUPT
    const seenFile = path.join(dir, 'seen.json');
    writeFileSync(seenFile, '{broken-json', 'utf8');
    expect(() => markDreamSeen(seenFile, 'b'.repeat(64))).toThrow('DREAM_SEEN_CORRUPT');
    expect(readdirSync(dir).some(f => f.startsWith('seen.json.corrupt-'))).toBe(true);

    // W3-21: StreamParser reports stream-unreadable on all-null SSE payloads across OpenAI, Anthropic, Ollama
    const collect = async <T>(gen: AsyncGenerator<T>): Promise<T[]> => {
      const out: T[] = [];
      for await (const item of gen) out.push(item);
      return out;
    };
    const oaEvents = await collect(parseOpenAIStream(makeStream(['data: null\n\ndata: [DONE]\n\n'])));
    expect(oaEvents[0]?.type).toBe('error');
    expect(oaEvents[0]?.error).toContain('stream-unreadable');
    const anEvents = await collect(parseAnthropicStream(makeStream(['data: null\n\n'])));
    expect(anEvents[0]?.type).toBe('error');
    expect(anEvents[0]?.error).toContain('stream-unreadable');
    const olEvents = await collect(parseOllamaStream(makeStream(['null\n'])));
    expect(olEvents[0]?.type).toBe('error');
    expect(olEvents[0]?.error).toContain('stream-unreadable');

    // W3-22: AnthropicBatchClient.waitForEnd clears default sleep timer on abort promptly
    const client = new AnthropicBatchClient({
      baseUrl: 'https://api.anthropic.com',
      apiKey: 'test-key',
      fetchImpl: (async () => new Response(JSON.stringify({
        id: 'batch_1', processing_status: 'in_progress', request_counts: { processing: 1, succeeded: 0, errored: 0, canceled: 0, expired: 0 },
      }), { status: 200, headers: { 'content-type': 'application/json' } })) as typeof fetch,
    });
    const ac = new AbortController();
    setTimeout(() => ac.abort(new Error('CANCEL')), 30);
    const t0 = Date.now();
    await expect(client.waitForEnd('batch_1', 3000, undefined, { signal: ac.signal })).rejects.toThrow('CANCEL');
    expect(Date.now() - t0).toBeLessThan(500);

    // W3-23: MicCapture clears 60s timeout when user presses ENTER
    const fakeChild = Object.assign(new EventEmitter(), {
      stdout: new EventEmitter(),
      stderr: new EventEmitter(),
      kill: vi.fn(() => true),
    });
    mockSpawn.mockReturnValueOnce(fakeChild);
    const prevIsTTY = process.stdin.isTTY;
    const clearSpy = vi.spyOn(globalThis, 'clearTimeout');
    Object.defineProperty(process.stdin, 'isTTY', { value: true, configurable: true });
    try {
      const micPromise = captureMicAudio();
      const before = clearSpy.mock.calls.length;
      process.stdin.emit('data', Buffer.from('\n'));
      expect(clearSpy.mock.calls.length).toBeGreaterThan(before);
      fakeChild.emit('close', null, 'SIGTERM');
      const audio = await micPromise;
      expect(audio.length).toBe(0);
    } finally {
      Object.defineProperty(process.stdin, 'isTTY', { value: prevIsTTY, configurable: true });
    }
  });

  it('W1-07 x TasteLearningService: rejects tampered SinterFS blobs even with owner-preference runId match', async () => {
    const projectRoot = makeTmp('w3-taste-tamper-');
    const sinterFs = SinterFS.open(projectRoot);
    try {
      const archive = new ArchiveEntriesFSAdapter(sinterFs);
      const makeEntry = (id: string, orderChaos: number, qualityScore: number) => {
        const ref = sinterFs.writeArtifact({ kind: 'generated-code', content: id, filename: `${id}.js` });
        const digest = ref.hash!;
        const blob = path.join(projectRoot, '.sinter', 'objects', digest.slice(0, 2), digest.slice(2));
        writeFileSync(blob, `tampered-${id}`);
        return {
          id,
          artifactRef: ref,
          creativeLabel: createCreativeLabelAdmission({
            trustKind: 'owner-preference', allowedUses: ['evaluator-training'], artifactDigest: digest,
            evidenceDigest: 'b'.repeat(64), decisionDigest: 'c'.repeat(64), rendered: true,
            identityValid: true, digestMatched: true, degraded: false,
          }),
          descriptor: { values: [{ axis: 'order-chaos', value: orderChaos }], source: 'test', extractedAt: '2026-01-01T00:00:00.000Z' },
          lineage: { artifactId: id, runId: digest, parentIds: [], provenance: 'fresh-generation' as const, createdAt: '2026-01-01T00:00:00.000Z' },
          qualityScore,
          signals: { novelty: 0.5, structure: 0.5, temporalRichness: 0.5, perturbationResilience: 0.5, fertility: 0.5, aesthetic: 0.5 },
          archivedAt: '2026-01-01T00:00:00.000Z',
        };
      };
      archive.writeArchiveEntry(makeEntry('tampered-a', 0.9, 0.8));
      archive.writeArchiveEntry(makeEntry('tampered-b', 0.1, 0.4));
      const service = new TasteLearningService(sinterFs);
      await service.recordPreference({ action: 'pin', artifactId: 'tampered-a', sessionId: 's' });
      await service.recordPreference({ action: 'reject', artifactId: 'tampered-b', sessionId: 's' });
      const summary = await service.trainFromProject();
      expect(summary.persisted).toBe(false);
      expect(summary.reason).toBe('no rendered admitted labels');
    } finally {
      sinterFs.close();
    }
  });
});
