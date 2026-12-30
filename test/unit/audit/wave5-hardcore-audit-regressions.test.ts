import { describe, it, expect, vi, afterEach } from 'vitest';
import fs, { mkdtempSync, mkdirSync, writeFileSync, readFileSync, readdirSync, rmSync, chmodSync, existsSync, statSync, utimesSync, unlinkSync } from 'node:fs';
import fsp from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import Database from 'better-sqlite3';
import { spawn } from 'node:child_process';
import { DiskEvolutionLedgerAdapter, EvolutionLedger } from '../../../src/runtime-core/EvolutionLedger.js';
import { createAsyncD1OrderLedger, type D1DatabaseLike } from '../../../src/kiln/D1OrderLedger.js';
import { MapElites } from '../../../src/evolution/MapElites.js';
import { AestheticModel } from '../../../src/evolution/AestheticModel.js';
import { canonicalStorePath } from '../../../src/utils/fileLock.js';
import { SoupStateManager } from '../../../src/compost/SoupStateManager.js';
import { DreamQueue } from '../../../src/dreaming/DreamQueue.js';
import { FileActivatedKnowledgeStore } from '../../../src/dreaming/research/DreamKnowledgeActivation.js';
import { EventStore } from '../../../src/compost/EventStore.js';
import { EloTable } from '../../../src/atelier/EloTable.js';
import { LessonBandit } from '../../../src/atelier/LessonBandit.js';
import { FileCampaignLedgerPersistence } from '../../../src/creative-run/CampaignPersistence.js';
import { HarnessMemory } from '../../../src/harness/HarnessMemory.js';
import { LineageTracker } from '../../../src/emergence/LineageTracker.js';
import { FileLiminalOperationJournal } from '../../../src/runtime-core/LiminalCommandFilePersistence.js';
import { KiloGatewayProvider } from '../../../src/llm/providers/KiloGatewayProvider.js';
import { DecisionModelClient } from '../../../src/llm/DecisionModelClient.js';
import { withDirLease } from '../../../src/utils/dirLease.js';

const temps: string[] = [];
function makeTmp(prefix: string): string {
  const d = mkdtempSync(path.join(os.tmpdir(), prefix));
  temps.push(d);
  return d;
}

afterEach(() => {
  vi.restoreAllMocks();
  for (const d of temps.splice(0)) {
    try { chmodSync(d, 0o755); } catch { /* ignore */ }
    for (const entry of (() => { try { return readdirSync(d); } catch { return []; } })()) {
      try { chmodSync(path.join(d, entry), 0o755); } catch { /* ignore */ }
    }
    rmSync(d, { recursive: true, force: true });
  }
});

describe('Wave 5 hardcore audit regressions (W5-01..W5-18 + Predictions #1, #3, #5)', () => {
  it('W5-01: EvolutionLedger.mutate() quarantines corrupt disk state without self-deadlocking', () => {
    const dir = makeTmp('w5-01-');
    const f = path.join(dir, 'evo.json');
    writeFileSync(f, '{corrupt');
    const started = Date.now();
    const ledger = new EvolutionLedger(new DiskEvolutionLedgerAdapter(f));
    ledger.recordFailure({ id: 'f1', domain: 'p5', failureClass: 'syntax', message: 'boom' });
    expect(Date.now() - started).toBeLessThan(2000);
    expect(ledger.snapshot().failures.map(x => x.id)).toEqual(['f1']);
    expect(readdirSync(dir).filter(n => n.startsWith('evo.json.corrupt-')).length).toBe(1);
  });

  it('W5-03: D1OrderLedger drains _legacy_main on mid-migration retry and concurrent non-batch workers', async () => {
    const db = new Database(':memory:');
    db.exec('CREATE TABLE kiln_seen_webhook_events (event_id TEXT PRIMARY KEY, order_id TEXT, seen_at TEXT NOT NULL)');
    db.exec("INSERT INTO kiln_seen_webhook_events VALUES ('e_main', 'o1', '2026-01-01T00:00:00Z')");
    db.exec('CREATE TABLE kiln_seen_webhook_events_legacy (event_id TEXT PRIMARY KEY, order_id TEXT, seen_at TEXT NOT NULL)');
    db.exec("INSERT INTO kiln_seen_webhook_events_legacy VALUES ('e_leg', 'o2', '2026-01-01T00:00:00Z')");
    let throwOnce = true;
    const d1: D1DatabaseLike = {
      prepare(sql: string) {
        let bound: unknown[] = [];
        const stmt = {
          bind(...v: unknown[]) { bound = v; return stmt; },
          async first() { return db.prepare(sql).get(...bound) as Record<string, unknown> | undefined ?? null; },
          async all() { return { results: db.prepare(sql).all(...bound) as Array<Record<string, unknown>> }; },
          async run() {
            if (throwOnce && sql.includes('FROM kiln_seen_webhook_events_legacy_main')) {
              throwOnce = false;
              throw new Error('TRANSIENT_D1_TIMEOUT');
            }
            const r = db.prepare(sql).run(...bound);
            return { success: true, meta: { changes: r.changes } };
          },
        };
        return stmt;
      },
    };
    const ledger = createAsyncD1OrderLedger(d1);
    await expect(ledger.hasSeenEvent('e_main', 'stripe')).rejects.toThrow('TRANSIENT_D1_TIMEOUT');
    expect(await ledger.hasSeenEvent('e_main', 'stripe')).toBe(true);
    expect(await ledger.hasSeenEvent('e_leg', 'stripe')).toBe(true);
    const tables = db.prepare("SELECT name FROM sqlite_master WHERE type='table'").all() as Array<{ name: string }>;
    expect(tables.map(t => t.name).includes('kiln_seen_webhook_events_legacy_main')).toBe(false);
    expect(tables.map(t => t.name).includes('kiln_seen_webhook_events_legacy')).toBe(false);
    db.close();

    // Concurrent non-batch worker arriving after Worker 1 renames main -> _legacy_main must drain, never drop _legacy_main
    const db2 = new Database(':memory:');
    db2.exec('CREATE TABLE kiln_seen_webhook_events (event_id TEXT PRIMARY KEY, order_id TEXT, seen_at TEXT NOT NULL)');
    db2.exec("INSERT INTO kiln_seen_webhook_events VALUES ('e_main2', 'o1', '2026-01-01T00:00:00Z')");
    db2.exec('CREATE TABLE kiln_seen_webhook_events_legacy (event_id TEXT PRIMARY KEY, order_id TEXT, seen_at TEXT NOT NULL)');
    db2.exec("INSERT INTO kiln_seen_webhook_events_legacy VALUES ('e_leg2', 'o2', '2026-01-01T00:00:00Z')");
    let paused = false;
    const mkWorker = (triggerW2: boolean): D1DatabaseLike => ({
      prepare(sql: string) {
        let bound: unknown[] = [];
        const stmt = {
          bind(...v: unknown[]) { bound = v; return stmt; },
          async first() { return db2.prepare(sql).get(...bound) as Record<string, unknown> | undefined ?? null; },
          async all() { return { results: db2.prepare(sql).all(...bound) as Array<Record<string, unknown>> }; },
          async run() {
            const r = db2.prepare(sql).run(...bound);
            if (triggerW2 && !paused && sql.includes('RENAME TO kiln_seen_webhook_events_legacy_main')) {
              paused = true;
              await w2.hasSeenEvent('e_main2', 'stripe');
            }
            return { success: true, meta: { changes: r.changes } };
          },
        };
        return stmt;
      },
    });
    const w1 = createAsyncD1OrderLedger(mkWorker(true));
    const w2 = createAsyncD1OrderLedger(mkWorker(false));
    await w1.hasSeenEvent('e_main2', 'stripe').catch(() => undefined);
    expect(await w2.hasSeenEvent('e_main2', 'stripe')).toBe(true);
    expect(await w2.hasSeenEvent('e_leg2', 'stripe')).toBe(true);
    db2.close();
  });

  it('W5-05 & W5-06: MapElites.save() locks against concurrent quarantine and refuses overwrite after EACCES', async () => {
    const dir = makeTmp('w5-05-');
    const f = path.join(dir, 'map.json');
    const seed = new MapElites([4, 4]);
    seed.insert('keep-1', [0.1, 0.1], 0.8);
    seed.insert('keep-2', [0.8, 0.8], 0.9);
    await seed.save(f);

    // W5-06: non-corrupt read error sets loadState='unreadable' and blocks save()
    const origRead = fsp.readFile.bind(fsp);
    vi.spyOn(fsp, 'readFile').mockImplementationOnce(async () => {
      throw Object.assign(new Error('permission denied'), { code: 'EACCES' });
    });
    const blocked = new MapElites([4, 4]);
    await expect(blocked.load(f)).rejects.toThrow('permission denied');
    blocked.insert('only-new', [0.5, 0.5], 1.0);
    await blocked.save(f);
    const reloaded = new MapElites([4, 4]);
    await reloaded.load(f);
    expect(reloaded.getElites(10).map(e => e.creationId).sort()).toEqual(['keep-1', 'keep-2']);

    // W5-05: save() waits for load()'s quarantine lock so valid save is never quarantined
    const f2 = path.join(dir, 'map2.json');
    writeFileSync(f2, '{bad');
    const reader = new MapElites([4, 4]);
    const writer = new MapElites([4, 4]);
    writer.insert('fresh', [0.2, 0.2], 0.95);
    let readCount = 0;
    let writerDone = false;
    let writerPromise: Promise<void> | undefined;
    vi.spyOn(fsp, 'readFile').mockImplementation(((file: unknown, ...rest: unknown[]) => {
      if (canonicalStorePath(String(file)) === canonicalStorePath(f2)) {
        readCount += 1;
        if (readCount === 2) {
          writerPromise = writer.save(f2).then(() => { writerDone = true; });
          return new Promise<string>((resolve) => {
            setTimeout(() => {
              expect(writerDone).toBe(false);
              resolve('{bad');
            }, 60);
          });
        }
      }
      return (origRead as (...a: unknown[]) => Promise<unknown>)(file, ...rest);
    }) as typeof fsp.readFile);
    await expect(reader.load(f2)).rejects.toThrow(/MAP_ELITES_CORRUPT/);
    await writerPromise;
    const after = new MapElites([4, 4]);
    await after.load(f2);
    expect(after.getElites(5).map(e => e.creationId)).toEqual(['fresh']);
  });

  it('W5-07 & W5-08: DreamQueue constructor honors foreign lock before quarantine and abandonClaim never overwrites on EACCES', () => {
    const dir = makeTmp('w5-07-');
    const f = path.join(dir, 'queue.json');
    writeFileSync(f, '{corrupt');
    const lockFile = `${f}.lock`;
    writeFileSync(lockFile, `${process.pid}-foreign\n`);
    new DreamQueue({ persistPath: f });
    expect(existsSync(f)).toBe(true);
    expect(readdirSync(dir).filter(n => n.startsWith('queue.json.corrupt-'))).toEqual([]);
    unlinkSync(lockFile);

    // W5-08: abandonClaim skips persist when loadFromDisk throws EACCES
    const qFile = path.join(dir, 'q2.json');
    const q1 = new DreamQueue({ persistPath: qFile, maxConcurrent: 2 });
    const id1 = q1.enqueue('elite-x-elite', [{ id: 's1', descriptor: [0.1], quality: 0.9 }], 10)!;
    expect(q1.dequeue()?.id).toBe(id1);
    const q2 = new DreamQueue({ persistPath: qFile, maxConcurrent: 2 });
    const id2 = q2.enqueue('elite-x-elite', [{ id: 's2', descriptor: [0.2], quality: 0.8 }], 5)!;
    const origReadSync = fs.readFileSync.bind(fs);
    vi.spyOn(fs, 'readFileSync').mockImplementation(((file: unknown, ...rest: unknown[]) => {
      if (String(file) === qFile) throw Object.assign(new Error('denied'), { code: 'EACCES' });
      return (origReadSync as (...a: unknown[]) => unknown)(file, ...rest);
    }) as typeof fs.readFileSync);
    q1.abandonClaim(id1);
    vi.restoreAllMocks();
    const persisted = JSON.parse(readFileSync(qFile, 'utf8')) as { tasks: Array<{ id: string }> };
    expect(persisted.tasks.map(t => t.id).sort()).toEqual([id1, id2].sort());
  });

  it('W5-09: FileActivatedKnowledgeStore.breakIfStale removes empty .lock.reclaim when publishOwner fails', () => {
    const dir = makeTmp('w5-09-');
    const file = path.join(dir, 'knowledge.json');
    const lock = `${file}.lock`;
    mkdirSync(lock);
    writeFileSync(path.join(lock, 'owner'), '999999:dead-token');
    const old = new Date(Date.now() - 180_000);
    utimesSync(lock, old, old);

    const s1 = new FileActivatedKnowledgeStore(file, 100);
    const s2 = new FileActivatedKnowledgeStore(file, 200);
    const origPublish = (s1 as unknown as { publishOwner: (d: string, i: number, t: string) => boolean }).publishOwner.bind(s1);
    vi.spyOn(s1 as unknown as { publishOwner: (d: string, i: number, t: string) => boolean }, 'publishOwner').mockImplementation((d, i, t) => {
      if (d.endsWith('.reclaim')) throw Object.assign(new Error('ENOSPC'), { code: 'ENOSPC' });
      return origPublish(d, i, t);
    });
    const snap = {
      schema: 'sinter.dream-activated-knowledge.v1',
      schemaVersion: 1,
      snapshotDigest: 'a'.repeat(64),
      activatedAt: '2026-12-29T00:00:00Z',
      sourceCampaignId: 'c1',
      entries: [],
    };
    expect(() => s1.save(snap as never)).toThrow(/ENOSPC/);
    expect(existsSync(`${lock}.reclaim`)).toBe(false);
    expect(() => s2.save(snap as never)).not.toThrow();
  });

  it('W5-10: EventStore.switchBranch uses BEGIN IMMEDIATE without SQLITE_BUSY across 2 processes', () => {
    const dir = makeTmp('w5-10-');
    const es = new EventStore({ projectRoot: dir });
    es.init();
    es.createBranch('b1');
    es.createBranch('b2');
    const script = `import { EventStore } from "./src/compost/EventStore.ts"; const es = new EventStore({ projectRoot: ${JSON.stringify(dir)} }); es.init(); let ok = 0, busy = 0; for (let i = 0; i < 30; i++) { try { es.switchBranch(i % 2 === 0 ? "b1" : "b2"); ok++; } catch (e) { if (String(e).includes("SQLITE_BUSY")) busy++; else throw e; } } console.log(JSON.stringify({ ok, busy }));`;
    const run = () => new Promise<{ ok: number; busy: number }>((resolve) => {
      const proc = spawn('npx', ['tsx', '-e', script], { encoding: 'utf8' });
      let out = '';
      proc.stdout.on('data', (c: Buffer) => { out += c.toString(); });
      proc.on('close', () => resolve(JSON.parse(out.trim()) as { ok: number; busy: number }));
    });
    return Promise.all([run(), run()]).then(([r1, r2]) => {
      expect(r1.busy).toBe(0);
      expect(r2.busy).toBe(0);
      expect(r1.ok + r2.ok).toBe(60);
    });
  });

  it('W5-11 & W5-12: AestheticModel inner read EACCES refuses overwrite; SoupStateManager refuses overwriting unquarantined corrupt file', async () => {
    const dir = makeTmp('w5-11-');
    const amFile = path.join(dir, 'aesthetic.json');
    writeFileSync(amFile, '{bad');
    const am = new AestheticModel();
    const origRead = fsp.readFile.bind(fsp);
    let count = 0;
    vi.spyOn(fsp, 'readFile').mockImplementation(((file: unknown, ...rest: unknown[]) => {
      if (canonicalStorePath(String(file)) === canonicalStorePath(amFile)) {
        count += 1;
        if (count === 2) {
          writeFileSync(amFile, JSON.stringify([{ behavior: [0.5], rating: 5, domain: 'p5' }]));
          return Promise.reject(Object.assign(new Error('EACCES'), { code: 'EACCES' }));
        }
      }
      return (origRead as (...a: unknown[]) => Promise<unknown>)(file, ...rest);
    }) as typeof fsp.readFile);
    await expect(am.load(amFile)).rejects.toThrow('EACCES');
    am.update([{ behavior: [0.1], rating: 1, domain: 'p5' }]);
    await am.save(amFile);
    expect(JSON.parse(readFileSync(amFile, 'utf8'))).toEqual([{ behavior: [0.5], rating: 5, domain: 'p5' }]);

    // W5-12
    const soupFile = path.join(dir, 'soup-state.json');
    writeFileSync(soupFile, '{precious-corrupt');
    const mgr = new SoupStateManager({} as never, soupFile);
    vi.spyOn(fsp, 'rename').mockRejectedValueOnce(Object.assign(new Error('EPERM'), { code: 'EPERM' }));
    const loaded = await mgr.load();
    await expect(mgr.save(loaded)).rejects.toThrow(/SOUP_STATE_UNQUARANTINED_CORRUPT/);
    expect(readFileSync(soupFile, 'utf8')).toBe('{precious-corrupt');
  });

  it('W5-13: same-ms quarantine collisions preserve both corrupt files across EloTable, LessonBandit, DreamQueue, and CampaignPersistence', async () => {
    const dir = makeTmp('w5-13-');
    vi.spyOn(Date, 'now').mockReturnValue(1700000000123);

    const eloFile = path.join(dir, 'elo.json');
    writeFileSync(eloFile, '{first-elo'); new EloTable(eloFile);
    writeFileSync(eloFile, '{second-elo'); new EloTable(eloFile);
    expect(readdirSync(dir).filter(n => n.startsWith('elo.json.corrupt-')).length).toBe(2);

    const banditFile = path.join(dir, 'bandit.json');
    writeFileSync(banditFile, '{first-b'); new LessonBandit(banditFile);
    writeFileSync(banditFile, '{second-b'); new LessonBandit(banditFile);
    expect(readdirSync(dir).filter(n => n.startsWith('bandit.json.corrupt-')).length).toBe(2);

    const qFile = path.join(dir, 'queue.json');
    writeFileSync(qFile, '{first-q'); new DreamQueue({ persistPath: qFile });
    writeFileSync(qFile, '{second-q'); new DreamQueue({ persistPath: qFile });
    expect(readdirSync(dir).filter(n => n.startsWith('queue.json.corrupt-')).length).toBe(2);

    const camp = new FileCampaignLedgerPersistence(path.join(dir, 'camp'));
    await camp.write('k', '{first-c'); await camp.quarantine('k');
    await camp.write('k', '{second-c'); await camp.quarantine('k');
    expect(readdirSync(path.join(dir, 'camp')).filter(n => n.includes('.corrupt-')).length).toBe(2);
  });

  it('W5-14 & Prediction #1: HarnessMemory sums PatternHistory on unreadableOnLoad recovery and preserves corrupt file on rename error', async () => {
    const dir = makeTmp('w5-14-');
    const m1 = new HarnessMemory(dir);
    await m1.initialize();
    m1.recordPatternOccurrence('syntax-err', 'p5');
    m1.recordPatternOccurrence('syntax-err', 'p5');
    await m1.save();
    await m1.shutdown();

    const m2 = new HarnessMemory(dir);
    const origRead = fsp.readFile.bind(fsp);
    vi.spyOn(fsp, 'readFile').mockImplementationOnce(async () => {
      throw Object.assign(new Error('EACCES'), { code: 'EACCES' });
    });
    await m2.initialize();
    m2.recordPatternOccurrence('syntax-err', 'glsl');
    const saved = await m2.save();
    expect(saved.isOk()).toBe(true);
    const disk = JSON.parse(readFileSync(path.join(dir, 'harness-memory.json'), 'utf8')) as { patterns: Array<{ patternName: string; occurrences: number; affectedDomains: string[] }> };
    const pat = disk.patterns.find(p => p.patternName === 'syntax-err');
    expect(pat?.occurrences).toBe(3);
    expect(pat?.affectedDomains.sort()).toEqual(['glsl', 'p5']);
    await m2.shutdown();

    // Failed quarantine rename refuses overwrite
    const dir2 = makeTmp('w5-p1-');
    const f2 = path.join(dir2, 'harness-memory.json');
    writeFileSync(f2, '{precious-mem');
    const m3 = new HarnessMemory(dir2);
    vi.spyOn(fsp, 'readFile').mockImplementation(((file: unknown, ...rest: unknown[]) => (origRead as (...a: unknown[]) => Promise<unknown>)(file, ...rest)) as typeof fsp.readFile);
    vi.spyOn(fsp, 'rename').mockRejectedValueOnce(Object.assign(new Error('EPERM'), { code: 'EPERM' }));
    await m3.initialize();
    expect(m3.hasSaveError).toBe(true);
    expect(readFileSync(f2, 'utf8')).toBe('{precious-mem');
    await m3.shutdown();
  });

  it('W5-15: LineageTracker.ensureLoaded runs a trailing rescan when a caller arrives mid-scan', async () => {
    const dir = makeTmp('w5-15-');
    const w = new LineageTracker({ lineageDir: dir });
    await w.record({ artifactId: 'a0', parentIds: [], provenance: 'fresh-generation', runId: 'r1' });
    const r = new LineageTracker({ lineageDir: dir });
    const origRead = fsp.readFile.bind(fsp);
    let releaseA0!: () => void;
    const gate = new Promise<void>((res) => { releaseA0 = res; });
    vi.spyOn(fsp, 'readFile').mockImplementation((async (file: unknown, ...rest: unknown[]) => {
      if (String(file).endsWith('a0.json')) await gate;
      return (origRead as (...a: unknown[]) => Promise<unknown>)(file, ...rest);
    }) as typeof fsp.readFile);
    const p0 = r.get('a0');
    await new Promise(res => setTimeout(res, 20));
    await w.record({ artifactId: 'a1', parentIds: ['a0'], provenance: 'mutation', runId: 'r1' });
    const p1 = r.get('a1');
    releaseA0();
    expect((await p0)?.artifactId).toBe('a0');
    expect((await p1)?.artifactId).toBe('a1');
  });

  it('W5-16: FileLiminalOperationJournal.assertLease throws JOURNAL_LEASE_LOST on missing or corrupt owner.json', async () => {
    const dir = makeTmp('w5-16-');
    const f = path.join(dir, 'journal.json');
    const j = new FileLiminalOperationJournal(f);
    const acquire = (j as unknown as { acquireLease: () => Promise<{ token: string; ownerFile: string; acquiredIno: number }> }).acquireLease.bind(j);
    const assertL = (j as unknown as { assertLease: (l: { token: string; ownerFile: string; acquiredIno: number }) => Promise<void> }).assertLease.bind(j);
    const release = (j as unknown as { releaseLease: (l: { token: string; ownerFile: string; acquiredIno: number }) => Promise<void> }).releaseLease.bind(j);
    const lease = await acquire();
    writeFileSync(lease.ownerFile, '{bad');
    await expect(assertL(lease)).rejects.toThrow('JOURNAL_LEASE_LOST');
    unlinkSync(lease.ownerFile);
    await expect(assertL(lease)).rejects.toThrow('JOURNAL_LEASE_LOST');
    await release(lease).catch(() => undefined);
    expect(statSync(dir).isDirectory()).toBe(true);
  });

  it('W5-18 & Prediction #3 & #5: KiloGatewayProvider clears listModels timers, DecisionModelClient cancels stream on error, withDirLease verifies token', async () => {
    const origFetch = globalThis.fetch;
    globalThis.fetch = vi.fn(async () => new Response(JSON.stringify({ data: [{ id: 'm1' }] }), { status: 200 })) as typeof fetch;
    const clearSpy = vi.spyOn(globalThis, 'clearTimeout');
    const setSpy = vi.spyOn(globalThis, 'setTimeout');
    const kilo = new KiloGatewayProvider({ baseUrl: 'http://127.0.0.1:9999', model: 'm1', timeout: 60_000 });
    const res1 = await kilo.listModels();
    const res2 = await kilo.listModels();
    globalThis.fetch = origFetch;
    expect(res1.isOk() && res2.isOk()).toBe(true);
    expect(clearSpy.mock.calls.length).toBe(setSpy.mock.calls.length);

    // Prediction #3: reader.cancel() called in finally when read() throws
    let cancelled = false;
    let reads = 0;
    const fakeResponse = {
      ok: false,
      status: 500,
      statusText: 'Internal Server Error',
      body: {
        getReader() {
          return {
            async read() {
              reads += 1;
              if (reads === 1) return { done: false, value: new TextEncoder().encode('partial') };
              throw new Error('STREAM_BOOM');
            },
            async cancel() { cancelled = true; },
            releaseLock() {},
          };
        },
      },
    } as unknown as Response;
    const dc = new DecisionModelClient({
      baseUrl: 'http://127.0.0.1:9999',
      model: 'LiquidAI/d1-2B',
      retries: 0,
      sleepImpl: async () => {},
      fetchImpl: (async () => fakeResponse) as typeof fetch,
    });
    await dc.decide({ state: 's', questions: { q: { type: 'noul', instructions: 'ok?' } } }).catch(() => undefined);
    expect(cancelled).toBe(true);

    // Prediction #5: withDirLease heartbeat ignores foreign owner.json token
    const dir = makeTmp('w5-p5-');
    const lease = path.join(dir, 'l.lock');
    await withDirLease(lease, async () => {
      writeFileSync(path.join(lease, 'owner.json'), JSON.stringify({ token: 'foreign', pid: process.pid }));
      const old = new Date(Date.now() - 10_000);
      utimesSync(lease, old, old);
      const before = statSync(lease).mtimeMs;
      await new Promise(r => setTimeout(r, 80));
      expect(statSync(lease).mtimeMs).toBe(before);
    }, { timeoutMs: 2000, heartbeatMs: 20, token: 'ours' });
  });
});
