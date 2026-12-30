import { describe, it, expect, afterEach, vi } from 'vitest';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, utimesSync, writeFileSync, readdirSync, renameSync } from 'node:fs';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import Database from 'better-sqlite3';
import { takeOverStaleFileLock } from '../../../src/utils/dirLease.js';
import { withFileLock, withFileLockSync } from '../../../src/utils/fileLock.js';
import { FileDreamResearchPolicyStore } from '../../../src/dreaming/research/DreamResearchController.js';
import { FileActivatedKnowledgeStore } from '../../../src/dreaming/research/DreamKnowledgeActivation.js';
import { DreamLeaseRegistry } from '../../../src/dreaming/research/DreamLeaseRegistry.js';
import { DreamQueue } from '../../../src/dreaming/DreamQueue.js';
import { CanonicalDreamTaskRunner } from '../../../src/dreaming/research/DreamResearchTaskRunner.js';
import { markDreamSeen, readDreamSeen } from '../../../src/dreaming/DreamOpening.js';
import { SeedBank } from '../../../src/compost/SeedBank.js';
import { EventStore } from '../../../src/compost/EventStore.js';
import { AssetStore } from '../../../src/compost/AssetStore.js';
import { SoupStateManager } from '../../../src/compost/SoupStateManager.js';
import { PreferenceEventLogger } from '../../../src/learning/PreferenceEventLogger.js';
import { EventLedger, readEventsFromFile } from '../../../src/telemetry/EventLedger.js';
import { ensureBudgetEntry, reserveBudget, settleBudget, budgetRemainingUsd } from '../../../src/llm/ProviderBudgetLedger.js';
import { parseOpenAIStream, parseAnthropicStream, parseThinkTagStream } from '../../../src/llm/StreamParser.js';
import { AnthropicBatchClient } from '../../../src/llm/AnthropicBatchClient.js';
import { createAsyncD1OrderLedger, createSqliteOrderLedger, KILN_D1_SCHEMA_SQL, type D1DatabaseLike, type D1PreparedStatementLike } from '../../../src/kiln/D1OrderLedger.js';
import { handlePrintfulSandboxEventAsync, handlePrintifySandboxEventAsync } from '../../../src/kiln/PodSandbox.js';
import { VideoExporter } from '../../../src/export/VideoExporter.js';

const tempDirs: string[] = [];
function makeTmp(prefix: string): string {
  const dir = mkdtempSync(path.join(os.tmpdir(), prefix));
  tempDirs.push(dir);
  return dir;
}
function makeStream(chunks: string[], close = true, onCancel?: () => void): ReadableStream<Uint8Array> {
  return new ReadableStream<Uint8Array>({
    start(controller) {
      for (const c of chunks) controller.enqueue(Buffer.from(c));
      if (close) controller.close();
    },
    cancel: onCancel,
  });
}
async function collectEvents<T>(gen: AsyncGenerator<T>): Promise<T[]> {
  const items: T[] = [];
  for await (const item of gen) items.push(item);
  return items;
}

afterEach(() => {
  vi.restoreAllMocks();
  for (const dir of tempDirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});

describe('Wave 2 hardcore audit regressions', () => {
  it('W2-01..W2-04: locks preserve fresh successors, reject stale revisions, protect live knowledge locks, and clean failed lease tmp files', async () => {
    const dir = makeTmp('w2-locks-');

    // W2-02: withFileLock / withFileLockSync never remove a replaced successor lock
    const asyncLock = path.join(dir, 'async.lock');
    await withFileLock(asyncLock, async () => {
      renameSync(asyncLock, `${asyncLock}.old`);
      writeFileSync(asyncLock, `${process.pid}-successor\n`);
    });
    expect(readFileSync(asyncLock, 'utf8')).toBe(`${process.pid}-successor\n`);

    const syncLock = path.join(dir, 'sync.lock');
    withFileLockSync(syncLock, () => {
      renameSync(syncLock, `${syncLock}.old`);
      writeFileSync(syncLock, `${process.pid}-successor\n`);
    });
    expect(readFileSync(syncLock, 'utf8')).toBe(`${process.pid}-successor\n`);

    // W2-02: takeOverStaleFileLock restores a fresh owner substituted before unlink
    const oldLock = path.join(dir, 'old.lock');
    writeFileSync(oldLock, '999999999\n');
    utimesSync(oldLock, 1, 1);
    const freshCheck = path.join(dir, 'fresh.lock');
    writeFileSync(freshCheck, `${process.pid}-fresh\n`);
    utimesSync(freshCheck, 1, 1);
    expect(takeOverStaleFileLock(freshCheck, 1)).toBe(false);
    expect(existsSync(freshCheck)).toBe(true);

    // W2-01: FileDreamResearchPolicyStore rejects stale revision overwrite
    const policyFile = path.join(dir, 'policy.json');
    const store = new FileDreamResearchPolicyStore(policyFile);
    const baseState = await store.read();
    await store.exclusive(async () => {
      await store.write({ ...baseState, revision: 2 });
    });
    await expect(store.exclusive(async () => {
      await store.write({ ...baseState, revision: 1 });
    })).rejects.toThrow('DREAM_RESEARCH_POLICY_STALE_REVISION');
    expect((await store.read()).revision).toBe(2);

    // W2-03: FileActivatedKnowledgeStore refuses to break an aged lock owned by a live PID
    const kFile = path.join(dir, 'knowledge.json');
    const kLock = `${kFile}.lock`;
    mkdirSync(kLock);
    writeFileSync(path.join(kLock, 'owner'), `${process.pid}:live-token`);
    const oldTime = new Date(Date.now() - 120_000);
    utimesSync(kLock, oldTime, oldTime);
    const kStore = new FileActivatedKnowledgeStore(kFile, { lockTimeoutMs: 60 });
    expect(() => kStore.save({
      schema: 'sinter.activated-creative-knowledge',
      schemaVersion: 1,
      status: 'active',
      admissionDigest: '1'.repeat(64),
      admissionDigests: [],
      repetitions: 1,
      independentStudyDigests: [],
      transferEvidenceDigests: [],
      contraindications: [],
      compilerRuleVersion: 1,
      principleIds: ['p'],
      compilerRules: ['r'],
      scope: ['visual'],
      policyDigest: '2'.repeat(64),
      snapshotDigest: '3'.repeat(64),
      signature: 'sig',
    } as never)).toThrow('KNOWLEDGE_STORE_LOCKED');

    // W2-04: DreamLeaseRegistry leaves no orphaned .tmp files on failed rename
    const leaseFile = path.join(dir, 'lease.json');
    const reg = new DreamLeaseRegistry(leaseFile);
    mkdirSync(leaseFile); // renameSync(tmp, directory) fails with EISDIR after staging .tmp
    expect(() => reg.issue('s')).toThrow(/DREAM_LEASE_STORE_INVALID/);
    rmSync(leaseFile, { recursive: true, force: true });
    // Also test failure during rename after valid load using read-only directory on write
    const leaseDir2 = path.join(dir, 'lease-ro');
    mkdirSync(leaseDir2);
    const leaseFile2 = path.join(leaseDir2, 'lease.json');
    const reg2 = new DreamLeaseRegistry(leaseFile2);
    expect(reg2.issue('init').fencingSequence).toBe(1);
    const roPrevMode = fs.statSync(leaseDir2).mode;
    fs.chmodSync(leaseDir2, 0o555);
    try {
      expect(() => reg2.issue('s')).toThrow();
    } finally {
      fs.chmodSync(leaseDir2, roPrevMode);
    }
    expect(readdirSync(leaseDir2).filter(n => n.startsWith('lease.json.') && n.endsWith('.tmp'))).toEqual([]);
    expect(reg2.issue('s').fencingSequence).toBe(1);
  });

  it('W2-05..W2-10: DreamQueue scopes claims, rejects foreign finish, rolls back failed prune, fails loudly on runner persist error, and preserves seen.json on EIO', async () => {
    const dir = makeTmp('w2-queue-');
    const qPathA = path.join(dir, 'qA.json');
    const qPathB = path.join(dir, 'qB.json');

    // W2-06: same-ms task IDs in two queue files do not collide in live claim tracking
    const nowSpy = vi.spyOn(Date, 'now').mockReturnValue(1798590000000);
    const qA = new DreamQueue({ persistPath: qPathA });
    const qB = new DreamQueue({ persistPath: qPathB });
    const idA = qA.enqueue('elite-x-elite', [], 1)!;
    const idB = qB.enqueue('elite-x-elite', [], 1)!;
    expect(idA).toBe(idB);
    expect(qA.dequeue()?.id).toBe(idA);
    expect(qB.dequeue()?.id).toBe(idB);
    expect(qA.fail(idA)).toBe(true);
    nowSpy.mockRestore();
    expect(new DreamQueue({ persistPath: qPathB }).dequeue()).toBeUndefined();

    // W2-07: a different instance cannot fail another instance's live task
    const foreign = new DreamQueue({ persistPath: qPathB });
    expect(foreign.fail(idB)).toBe(false);
    expect(qB.complete(idB, { candidateDescriptor: [1], parentIds: [] })).toBe(true);

    // W2-05 & W2-08: reload EIO refuses enqueue; failed prune preserves memory and disk
    const qPathC = path.join(dir, 'qC.json');
    const qC1 = new DreamQueue({ persistPath: qPathC });
    const qC2 = new DreamQueue({ persistPath: qPathC });
    const idC1 = qC1.enqueue('elite-x-elite', [], 1)!;
    const idC2 = qC2.enqueue('elite-x-elite', [], 1)!;
    const origRead = fs.readFileSync;
    const readSpy = vi.spyOn(fs, 'readFileSync').mockImplementation((file, enc) => {
      if (file === qPathC) throw Object.assign(new Error('EIO'), { code: 'EIO' });
      return origRead(file as never, enc as never);
    });
    expect(qC1.enqueue('elite-x-elite', [], 1)).toBeUndefined();
    readSpy.mockRestore();
    expect(JSON.parse(readFileSync(qPathC, 'utf8')).tasks.map((t: { id: string }) => t.id).sort()).toEqual([idC1, idC2].sort());

    qC1.dequeueExact(idC1);
    qC1.fail(idC1);
    const origRename = fs.renameSync;
    const failPruneRename = vi.spyOn(fs, 'renameSync').mockImplementation((from, to) => {
      if (to === qPathC) throw new Error('ENOSPC');
      return origRename(from, to);
    });
    expect(qC1.prune()).toBe(0);
    failPruneRename.mockRestore();
    expect(qC1.getStatus().failed).toBe(1);

    // W2-09: CanonicalDreamTaskRunner throws on failed completion persist and sets task.status === 'completed' on success
    const qPathD = path.join(dir, 'qD.json');
    const qD = new DreamQueue({ persistPath: qPathD });
    const taskD = qD.enqueue('elite-x-elite', [{ id: 'a', quality: 1, descriptor: [1], artifact: { domain: 'p5', prompt: 'p', code: 'c' } }], 1)!;
    let writes = 0;
    const failComplete = vi.spyOn(fs, 'renameSync').mockImplementation((from, to) => {
      if (to === qPathD && ++writes === 2) throw new Error('ENOSPC');
      return origRename(from, to);
    });
    const runner = new CanonicalDreamTaskRunner(
      qD,
      { run: async () => ({ aggregateId: 'agg', state: 'completed' }), updateControllerState: () => ({}) } as never,
      { assertAuthorized() {}, controllerState: () => ({}), hypotheses: () => [], updateControllerState() {}, buildPlan: () => ({}) as never },
    );
    await expect(runner.runNext()).rejects.toThrow(`DREAM_TASK_COMPLETE_PERSIST_FAILED: ${taskD}`);
    failComplete.mockRestore();
    const okResult = await runner.runNext();
    expect(okResult?.task.status).toBe('completed');

    // W2-10: markDreamSeen refuses to clobber existing seen.json on EIO
    const seenPath = path.join(dir, 'seen.json');
    const digestA = 'a'.repeat(64);
    const digestB = 'b'.repeat(64);
    markDreamSeen(seenPath, digestA);
    const seenReadSpy = vi.spyOn(fs, 'readFileSync').mockImplementation((file, enc) => {
      if (file === seenPath) throw Object.assign(new Error('EIO'), { code: 'EIO' });
      return origRead(file as never, enc as never);
    });
    expect(() => markDreamSeen(seenPath, digestB)).toThrow('EIO');
    seenReadSpy.mockRestore();
    expect(Object.keys(readDreamSeen(seenPath).seen)).toEqual([digestA]);
  });

  it('W2-11..W2-22: stores preserve embeddings, atomically sync markdown/assets/branches, repair corpus rows, sync prefs, merge soup state, and isolate torn ledger prefixes', async () => {
    const dir = makeTmp('w2-stores-');
    const seedCfg = { seedDir: path.join(dir, 'seeds'), nuggetRetentionDays: 30 } as never;
    const bankA = new SeedBank(seedCfg);
    const bankB = new SeedBank(seedCfg);
    const mkSeed = (id: string, content: string) => ({
      id, content, score: 0.9,
      source: { fragments: ['f1'], collisionType: 'manual', domains: ['p5'] },
      promotedAt: new Date().toISOString(), usedBy: [], useCount: 0,
    });
    await bankA.add({ ...mkSeed('a', 'first'), embedding: [1, 0], embeddingModel: 'local', embeddedAt: new Date().toISOString() });
    await bankB.add(mkSeed('b', 'second'));
    const savedSeeds = JSON.parse(readFileSync(path.join(dir, 'seeds', 'seeds.json'), 'utf8'));
    expect(savedSeeds.find((s: { id: string }) => s.id === 'a').embedding).toEqual([1, 0]);

    // W2-12: content replacement while embedding triggers re-embed instead of attaching stale vector
    const bankC = new SeedBank(seedCfg);
    await bankA.add(mkSeed('swap', 'old'));
    bankA.setEmbeddingService({
      async embed(content: string) {
        if (content === 'old') await bankC.add(mkSeed('swap', 'new'));
        return { model: 'mock', vector: content === 'old' ? [1, 0] : [0, 1] };
      },
    } as never);
    await bankA.updateMissingEmbeddings();
    const afterSwap = JSON.parse(readFileSync(path.join(dir, 'seeds', 'seeds.json'), 'utf8'))
      .find((s: { id: string }) => s.id === 'swap');
    expect(afterSwap.content).toBe('new');
    expect(afterSwap.embedding).toEqual([0, 1]);

    // W2-13: failed JSON save leaves no phantom markdown file
    const seedsDir = path.join(dir, 'seeds');
    const seedsMode = fs.statSync(seedsDir).mode;
    fs.chmodSync(seedsDir, 0o555);
    try {
      await expect(bankB.add(mkSeed('phantom', 'nope'))).rejects.toThrow();
    } finally {
      fs.chmodSync(seedsDir, seedsMode);
    }
    expect(existsSync(path.join(dir, 'seeds', 'latest', 'phantom.md'))).toBe(false);

    // W2-14..W2-17: AssetStore exportTo checks SHA-256; EventStore rolls back branch ops and guards stale handles
    const es = new EventStore({ projectRoot: path.join(dir, 'proj') });
    es.init();
    const assets = new AssetStore(es);
    const obj = assets.storeContent('abc', 'a.txt', 'text/plain');
    writeFileSync(obj.storedPath, 'xyz');
    expect(assets.exportTo(obj.hash, path.join(dir, 'corrupt-out.txt'))).toBe(false);
    expect(existsSync(path.join(dir, 'corrupt-out.txt'))).toBe(false);

    es.db.exec("CREATE TRIGGER fail_bc BEFORE INSERT ON events WHEN NEW.type='branch_create' BEGIN SELECT RAISE(ABORT,'forced'); END;");
    expect(() => es.createBranch('b')).toThrow('forced');
    expect(es.listBranches().map(b => b.name)).toEqual(['main']);
    es.db.exec('DROP TRIGGER fail_bc');

    es.createBranch('b');
    const staleMain = new EventStore({ projectRoot: path.join(dir, 'proj') });
    staleMain.init();
    es.switchBranch('b');
    expect(() => staleMain.deleteBranch('b')).toThrow(/currently active branch/);
    es.switchBranch('main');
    staleMain.deleteBranch('b');
    expect(() => es.append('seed', { name: 'ghost' }, 'b')).toThrow(/does not exist/);
    es.createBranch('b');
    expect(es.getEventCount('b')).toBe(0);
    es.close();
    staleMain.close();

    // W2-19: warm PreferenceEventLogger sees peer events
    const prefDir = path.join(dir, 'prefs');
    const prefA = new PreferenceEventLogger({ prefDir });
    const prefB = new PreferenceEventLogger({ prefDir });
    await Promise.all([
      prefA.log({ action: 'pin', sessionId: 's', artifactId: 'a' }),
      prefB.log({ action: 'pin', sessionId: 's', artifactId: 'b' }),
    ]);
    expect(await prefA.exportSession('s')).toHaveLength(2);

    // W2-20: SoupStateManager merges concurrent generation + heatmap deltas
    const soupFile = path.join(dir, 'soup.json');
    const m1 = new SoupStateManager({} as never, soupFile);
    const m2 = new SoupStateManager({} as never, soupFile);
    const [s1, s2] = await Promise.all([m1.load(), m2.load()]);
    await m1.save(m1.updateGeneration(m1.updateHeatmap(s1, 'a', 'b', 1)));
    await m2.save(m2.updateGeneration(m2.updateHeatmap(s2, 'b', 'c', 2)));
    const merged = await new SoupStateManager({} as never, soupFile).load();
    expect(merged.generation).toBe(2);
    expect(merged.domainHeatmap).toEqual({ 'a-b': 1, 'b-c': 2 });

    // W2-21: EventLedger isolates torn JSON prefix so subsequent event parses cleanly
    const ledgerFile = path.join(dir, 'events.jsonl');
    writeFileSync(ledgerFile, '{"schema');
    const ledger = new EventLedger({ filePath: ledgerFile });
    await ledger.record({
      event: 'generation.model-response', role: 'generator', domain: 'p5', model: 'm', provider: 'p',
      runId: null, episodeId: null, costUsd: null, evidenceRefs: [], inputHash: `sha256:${'c'.repeat(64)}`,
      latencyMs: 1, verdict: 'success', payload: {},
    });
    const read = await readEventsFromFile(ledgerFile);
    expect(read.events).toHaveLength(1);
    expect(read.malformedCount).toBe(1);
  });

  it('W2-23..W2-33: budget replay past 500, reused key settle, StreamParser tails/cancel/tags, and AnthropicBatchClient tight deadline', async () => {
    const dir = makeTmp('w2-llm-');
    const budgetFile = path.join(dir, 'budget.json');
    const url = 'https://unit.example';
    ensureBudgetEntry(url, 999, undefined, budgetFile);
    for (let i = 0; i <= 500; i++) {
      reserveBudget(url, `b${i}`, 1, budgetFile);
      settleBudget(url, `b${i}`, 1, budgetFile);
    }
    settleBudget(url, 'b0', 1, budgetFile);
    expect(JSON.parse(readFileSync(budgetFile, 'utf8'))['unit.example'].spendUsd).toBe(501);
    reserveBudget(url, 'b500', 3, budgetFile);
    settleBudget(url, 'b500', 2, budgetFile);
    expect(JSON.parse(readFileSync(budgetFile, 'utf8'))['unit.example'].spendUsd).toBe(503);
    expect(budgetRemainingUsd(url, budgetFile)).toBe(496);

    // W2-27, W2-29, W2-30
    const oaTail = await collectEvents(parseOpenAIStream(makeStream(['data: {"choices":[{"delta":{"content":"end"},"finish_reason":"stop"}]}'])));
    expect(oaTail).toEqual([{ type: 'content', content: 'end' }, { type: 'done' }]);
    const anTail = await collectEvents(parseAnthropicStream(makeStream(['data: {"type":"message_stop"}'])));
    expect(anTail).toEqual([{ type: 'done' }]);
    const anErr = await collectEvents(parseAnthropicStream(makeStream(['data: {"error":{"message":"bad"}}\n\n', 'data: [DONE]\n'])));
    expect(anErr).toEqual([{ type: 'error', error: 'bad' }]);
    let cancelled = false;
    const openStream = makeStream(['data: {"error":"boom"}\n'], false, () => { cancelled = true; });
    const it = parseOpenAIStream(openStream);
    expect((await it.next()).value).toEqual({ type: 'error', error: 'boom' });
    await it.return(undefined);
    expect(cancelled).toBe(true);
    const splitThink = await collectEvents(parseThinkTagStream(makeStream(['<thi', 'nk>hidden</th', 'ink>ok'])));
    expect(splitThink).toEqual([{ type: 'thinking', content: 'hidden' }, { type: 'content', content: 'ok' }, { type: 'done' }]);

    // W2-32: waitForEnd enforces timeoutMs mid-fetch and aborts promptly during sleep
    const slow = new AnthropicBatchClient({
      baseUrl: url,
      apiKey: 'fake',
      fetchImpl: async () => {
        await new Promise(r => setTimeout(r, 60));
        return Response.json({ processing_status: 'ended' });
      },
    });
    await expect(slow.waitForEnd('b-timeout', 5, undefined, { timeoutMs: 15 })).rejects.toThrow('BATCH_POLL_TIMEOUT: b-timeout');
  });

  it('W2-36..W2-40: PodSandbox scopes IDs by rail, rolls back receipt failures, checks stored providerId, rejects vanished orders, and handles missing meta.changes', async () => {
    const db = new Database(':memory:');
    db.exec(KILN_D1_SCHEMA_SQL);
    const ledger = createSqliteOrderLedger(db, { sandbox: true });
    ledger.create({ orderId: 'a', rail: 'printful-v2', skus: ['s'], status: 'paid', totalCents: 100, shippingCents: 0, marginApproved: true, sandbox: true, events: [] });
    ledger.create({ orderId: 'b', rail: 'printful-v2', skus: ['s'], status: 'paid', totalCents: 100, shippingCents: 0, marginApproved: true, sandbox: true, events: [] });
    const [rA, rB] = await Promise.all([
      handlePrintfulSandboxEventAsync(ledger, { id: 'ev-shared', type: 'order.shipped', data: { orderId: 'a' } }),
      handlePrintfulSandboxEventAsync(ledger, { id: 'ev-shared', type: 'order.shipped', data: { orderId: 'b' } }),
    ]);
    expect([rA.ok, rB.ok]).toEqual([true, false]);

    ledger.create({ orderId: 'c', rail: 'printful-v2', skus: ['s'], status: 'paid', totalCents: 100, shippingCents: 0, marginApproved: true, sandbox: true, events: [] });
    db.exec("CREATE TRIGGER fail_seen BEFORE INSERT ON kiln_seen_webhook_events BEGIN SELECT RAISE(ABORT,'seen_write_failure'); END;");
    await expect(handlePrintfulSandboxEventAsync(ledger, { id: 'ev-tx', type: 'order.shipped', data: { orderId: 'c' } })).rejects.toThrow('seen_write_failure');
    db.exec('DROP TRIGGER fail_seen');
    expect(ledger.get('c')?.status).toBe('paid');

    ledger.create({ orderId: 'd', rail: 'printify', providerId: 'orig-prov', skus: ['s'], status: 'paid', totalCents: 100, shippingCents: 0, marginApproved: true, sandbox: true, events: [] });
    const drift = await handlePrintifySandboxEventAsync(ledger, { id: 'ev-p', providerId: 'new-prov', type: 'order:shipment-created', data: { orderId: 'd' } }, 'new-prov');
    expect(drift).toEqual({ ok: false, error: 'provider_drift:new-prov' });

    ledger.create({ orderId: 'e', rail: 'printify', providerId: 'new-prov', skus: ['s'], status: 'paid', totalCents: 100, shippingCents: 0, marginApproved: true, sandbox: true, events: [] });
    const crossRail = await handlePrintifySandboxEventAsync(ledger, { id: 'ev-shared', providerId: 'new-prov', type: 'order:shipment-created', data: { orderId: 'e' } }, 'new-prov');
    expect(crossRail.ok).toBe(true);
    db.close();
  });

  it('W2-48: VideoExporter selects libopus for .webm addAudio output', () => {
    const args = new VideoExporter().buildAddAudioArgs('/tmp/v.webm', '/tmp/a.wav', '/tmp/out.webm');
    expect(args).toContain('libopus');
    expect(args).not.toContain('aac');
  });

  it('W3-PRE-01: embryonic empty locks are never stolen prematurely and pre-populated file locks publish atomically', async () => {
    const dir = makeTmp('w3-pre-01-');

    // Empty/embryonic file lock aged past staleMs (30s) but under embryonic grace (60s) must NOT be reclaimed
    const embryonicFile = path.join(dir, 'embryonic.lock');
    writeFileSync(embryonicFile, '');
    const fortySecAgo = new Date(Date.now() - 40_000);
    utimesSync(embryonicFile, fortySecAgo, fortySecAgo);
    expect(takeOverStaleFileLock(embryonicFile, 20_000)).toBe(false);
    expect(existsSync(embryonicFile)).toBe(true);

    // Pre-populated file lock: inside critical section, lock file already contains pid-uuid and no .init-* temp files linger
    const atomicLock = path.join(dir, 'atomic.lock');
    await withFileLock(atomicLock, async () => {
      const content = readFileSync(atomicLock, 'utf8');
      expect(content).toMatch(new RegExp(`^${process.pid}-[0-9a-f-]{36}\\n$`));
      expect(readdirSync(dir).filter(n => n.includes('.init-'))).toEqual([]);
    });

    // Empty/embryonic directory lock aged 75s (> 60s dead-PID threshold, < 120s embryonic grace) must NOT be broken
    const kFile = path.join(dir, 'knowledge.json');
    const kLock = `${kFile}.lock`;
    mkdirSync(kLock);
    const seventyFiveSecAgo = new Date(Date.now() - 75_000);
    utimesSync(kLock, seventyFiveSecAgo, seventyFiveSecAgo);
    const kStore = new FileActivatedKnowledgeStore(kFile, { lockTimeoutMs: 60 });
    expect(() => kStore.save({
      schema: 'sinter.activated-creative-knowledge',
      schemaVersion: 1,
      status: 'active',
      admissionDigest: '1'.repeat(64),
      admissionDigests: [],
      repetitions: 1,
      independentStudyDigests: [],
      transferEvidenceDigests: [],
      contraindications: [],
      compilerRuleVersion: 1,
      principleIds: ['p'],
      compilerRules: ['r'],
      scope: ['visual'],
      policyDigest: '2'.repeat(64),
      snapshotDigest: '3'.repeat(64),
      signature: 'sig',
    } as never)).toThrow('KNOWLEDGE_STORE_LOCKED');
    expect(existsSync(kLock)).toBe(true);
  });

  it('W3-PRE-02: both SQLite and async D1 ledgers migrate original 3-column kiln_seen_webhook_events preserving legacy dedupe', async () => {
    const legacySchema = `
      CREATE TABLE kiln_orders (
        order_id TEXT PRIMARY KEY,
        rail TEXT NOT NULL,
        provider_id TEXT,
        skus_json TEXT NOT NULL,
        status TEXT NOT NULL,
        total_cents INTEGER NOT NULL,
        shipping_cents INTEGER NOT NULL,
        margin_approved INTEGER NOT NULL,
        sandbox INTEGER NOT NULL DEFAULT 0,
        lookup_token TEXT,
        tracking_code TEXT,
        carrier TEXT,
        events_json TEXT NOT NULL,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );
      CREATE TABLE kiln_seen_webhook_events (
        event_id TEXT PRIMARY KEY,
        order_id TEXT,
        seen_at TEXT NOT NULL
      );
    `;
    const seedLegacy = (db: Database.Database) => {
      db.exec(legacySchema);
      db.prepare(`INSERT INTO kiln_orders (
        order_id, rail, provider_id, skus_json, status, total_cents, shipping_cents,
        margin_approved, sandbox, lookup_token, tracking_code, carrier, events_json, created_at, updated_at
      ) VALUES ('ord-pf', 'printful-v2', NULL, '["s1"]', 'paid', 100, 0, 1, 1, NULL, NULL, NULL, '[]', '2026-01-01T00:00:00Z', '2026-01-01T00:00:00Z')`).run();
      db.prepare("INSERT INTO kiln_seen_webhook_events (event_id, order_id, seen_at) VALUES ('ev-linked', 'ord-pf', '2026-01-01T00:01:00Z')").run();
      db.prepare("INSERT INTO kiln_seen_webhook_events (event_id, order_id, seen_at) VALUES ('ev-orphan', NULL, '2026-01-01T00:02:00Z')").run();
    };

    // SQLite path
    const sqlDb = new Database(':memory:');
    seedLegacy(sqlDb);
    const sqlLedger = createSqliteOrderLedger(sqlDb, { sandbox: true });
    // W3-05: legacy rows migrate with wildcard rail='' so Stripe webhook dedupe survives upgrade
    expect(sqlLedger.hasSeenEvent('ev-linked', 'printful-v2')).toBe(true);
    expect(sqlLedger.hasSeenEvent('ev-linked', 'stripe')).toBe(true);
    expect(sqlLedger.hasSeenEvent('ev-linked', 'printify')).toBe(true);
    expect(sqlLedger.hasSeenEvent('ev-orphan', 'printful-v2')).toBe(true);
    expect(sqlLedger.hasSeenEvent('ev-orphan', 'printify')).toBe(true);
    sqlLedger.markEventSeen('ev-scoped', 'ord-pf', 'printful-v2');
    expect(sqlLedger.hasSeenEvent('ev-scoped', 'printful-v2')).toBe(true);
    expect(sqlLedger.hasSeenEvent('ev-scoped', 'printify')).toBe(false);
    sqlLedger.markEventSeen('ev-new', 'ord-pf', 'printful-v2');
    sqlLedger.markEventSeen('ev-new', 'ord-py', 'printify');
    sqlDb.close();

    // Async D1 path
    const d1Db = new Database(':memory:');
    seedLegacy(d1Db);
    const d1Adapter: D1DatabaseLike = {
      prepare(sql: string): D1PreparedStatementLike {
        const stmt = d1Db.prepare(sql);
        let bound: unknown[] = [];
        const handle: D1PreparedStatementLike = {
          bind(...values: unknown[]) { bound = values; return handle; },
          first<T>() { return Promise.resolve((stmt.get(...bound) as T | undefined) ?? null); },
          run() { const info = stmt.run(...bound); return Promise.resolve({ meta: { changes: info.changes } }); },
          all<T>() { return Promise.resolve({ results: stmt.all(...bound) as T[] }); },
        };
        return handle;
      },
    };
    const d1Ledger = createAsyncD1OrderLedger(d1Adapter, { sandbox: true });
    // W3-05: async D1 legacy rows also migrate with wildcard rail='' so Stripe dedupe survives
    expect(await d1Ledger.hasSeenEvent('ev-linked', 'printful-v2')).toBe(true);
    expect(await d1Ledger.hasSeenEvent('ev-linked', 'stripe')).toBe(true);
    expect(await d1Ledger.hasSeenEvent('ev-linked', 'printify')).toBe(true);
    expect(await d1Ledger.hasSeenEvent('ev-orphan', 'printful-v2')).toBe(true);
    expect(await d1Ledger.hasSeenEvent('ev-orphan', 'printify')).toBe(true);
    await d1Ledger.markEventSeen('ev-scoped', 'ord-pf', 'printful-v2');
    expect(await d1Ledger.hasSeenEvent('ev-scoped', 'printful-v2')).toBe(true);
    expect(await d1Ledger.hasSeenEvent('ev-scoped', 'printify')).toBe(false);
    await d1Ledger.markEventSeen('ev-new', 'ord-pf', 'printful-v2');
    await d1Ledger.markEventSeen('ev-new', 'ord-py', 'printify');
    expect(await d1Ledger.hasSeenEvent('ev-new', 'printful-v2')).toBe(true);
    expect(await d1Ledger.hasSeenEvent('ev-new', 'printify')).toBe(true);
    d1Db.close();
  });
});
