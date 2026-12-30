import { describe, expect, it, vi, afterEach } from 'vitest';
import fs from 'node:fs/promises';
import { existsSync, mkdirSync, readFileSync, utimesSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import Database from 'better-sqlite3';

import { DreamResearchController, FileDreamResearchPolicyStore } from '../../../src/dreaming/research/DreamResearchController.js';
import { ensureBudgetEntry, reserveBudget, settleBudget, budgetRemainingUsd } from '../../../src/llm/ProviderBudgetLedger.js';
import { BaseProvider } from '../../../src/llm/providers/BaseProvider.js';
import { DreamQueue } from '../../../src/dreaming/DreamQueue.js';
import { DreamLeaseRegistry } from '../../../src/dreaming/research/DreamLeaseRegistry.js';
import { SeedBank } from '../../../src/compost/SeedBank.js';
import { AssetStore } from '../../../src/compost/AssetStore.js';
import { EventStore } from '../../../src/compost/EventStore.js';
import { EventLedger, readEventsFromBaseDir } from '../../../src/telemetry/EventLedger.js';
import { parseOpenAIStream, parseAnthropicStream, parseOllamaStream } from '../../../src/llm/StreamParser.js';
import { VideoExporter } from '../../../src/export/VideoExporter.js';
import { AnthropicBatchClient } from '../../../src/llm/AnthropicBatchClient.js';
import { CompostSoup } from '../../../src/compost/CompostSoup.js';
import { FragmentScorer } from '../../../src/compost/FragmentScorer.js';
import { SoupStateManager } from '../../../src/compost/SoupStateManager.js';
import { MetabolicEntropyEngine } from '../../../src/entropy/MetabolicEntropyEngine.js';
import { createSqliteOrderLedger, KILN_D1_SCHEMA_SQL } from '../../../src/kiln/D1OrderLedger.js';
import { handlePrintfulSandboxEventAsync, createMemoryOrderLedger, handlePrintifySandboxEvent } from '../../../src/kiln/PodSandbox.js';
import { runDigest } from '../../../src/learning/ExistingArtDigest.js';
import type { StreamEvent } from '../../../src/llm/ProviderTypes.js';
import type { Seed } from '../../../src/compost/types.js';
import type { CompostFragment } from '../../../src/compost/types.js';

const tempDirs: string[] = [];
async function makeTmp(prefix: string): Promise<string> {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), prefix));
  tempDirs.push(dir);
  return dir;
}

afterEach(async () => {
  vi.restoreAllMocks();
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop()!;
    await fs.rm(dir, { recursive: true, force: true }).catch(() => undefined);
  }
});

function makeStream(chunks: string[]): ReadableStream<Uint8Array> {
  const enc = new TextEncoder();
  return new ReadableStream({
    start(controller) {
      for (const chunk of chunks) controller.enqueue(enc.encode(chunk));
      controller.close();
    },
  });
}

async function collectEvents(gen: AsyncGenerator<StreamEvent>): Promise<StreamEvent[]> {
  const out: StreamEvent[] = [];
  for await (const ev of gen) out.push(ev);
  return out;
}

function makeSeed(id: string): Seed {
  return {
    id,
    content: `seed content ${id}`,
    score: 0.85,
    source: { fragments: ['f1'], collisionType: 'manual', domains: ['p5'] },
    promotedAt: new Date().toISOString(),
    usedBy: [],
    useCount: 0,
  };
}

describe('Wave 1 hardcore audit regressions', () => {
  it('W1-01: FileDreamResearchPolicyStore refuses stale takeover of a live PID lock and fences lost locks', async () => {
    const dir = await makeTmp('w1-01-');
    const file = path.join(dir, 'policy.json');
    const lockPath = `${file}.lock`;
    writeFileSync(lockPath, `${process.pid}-other-worker\n`, 'utf8');
    const old = new Date(Date.now() - 60_000);
    utimesSync(lockPath, old, old);

    const store = new FileDreamResearchPolicyStore(file);
    await expect(store.exclusive(async () => 'should-not-run')).rejects.toThrow(/LOCK_TIMEOUT|EEXIST/);
    expect(readFileSync(lockPath, 'utf8').trim()).toBe(`${process.pid}-other-worker`);

    // Verify lock-loss fencing during write()
    const freshFile = path.join(dir, 'policy-fence.json');
    const fenceStore = new FileDreamResearchPolicyStore(freshFile);
    await expect(fenceStore.exclusive(async () => {
      writeFileSync(`${freshFile}.lock`, '999999-usurper\n', 'utf8');
      await fenceStore.write({
        schema: 'sinter.dream-research-policy',
        schemaVersion: 1,
        revision: 1,
        negativeNeighborhoods: {},
        outcomes: {},
        selectedPlan: null,
        budgetState: null,
        reservations: {},
      });
    })).rejects.toThrow('DREAM_RESEARCH_POLICY_LOCK_LOST');
    expect(DreamResearchController).toBeTypeOf('function');
  });

  it('W1-02: ProviderBudgetLedger charges late settlements after stale hold expiry and deduplicates replays', async () => {
    const dir = await makeTmp('w1-02-');
    const file = path.join(dir, 'budgets.json');
    const url = 'https://api.example.test';
    const startMs = Date.now();
    const nowSpy = vi.spyOn(Date, 'now').mockReturnValue(startMs);
    ensureBudgetEntry(url, 10, 'batch test', file);
    reserveBudget(url, 'hold-1', 8, file);

    nowSpy.mockReturnValue(startMs + 24 * 60 * 60 * 1000 + 1);
    reserveBudget(url, 'hold-2', 7, file);
    settleBudget(url, 'hold-1', 6, file);
    settleBudget(url, 'hold-1', 6, file); // replay must not double-charge
    settleBudget(url, 'hold-2', 7, file);

    expect(budgetRemainingUsd(url, file)).toBe(0);
    const saved = JSON.parse(readFileSync(file, 'utf8')) as Record<string, { spendUsd: number; settledIds: string[] }>;
    expect(saved['api.example.test']?.spendUsd).toBe(13);
    expect(saved['api.example.test']?.settledIds).toEqual(['hold-1', 'hold-2']);
  });

  it('W1-03: BaseProvider.stream closes inner generator in finally when caller stops after error event', async () => {
    let innerFinallyRan = false;
    class TestStreamProvider extends BaseProvider {
      readonly name = 'test-stream';
      readonly capabilities = { streaming: true, vision: false, jsonMode: false, thinking: false, maxContextTokens: 8192 };
      protected async generateImpl() { throw new Error('unused'); }
      protected async *streamImpl(): AsyncGenerator<StreamEvent> {
        try {
          yield { type: 'error', error: 'HTTP 503' };
          yield { type: 'content', content: 'unreachable' };
        } finally {
          innerFinallyRan = true;
        }
      }
    }
    const provider = new TestStreamProvider({ baseUrl: 'http://localhost:11434', model: 'm' });
    const gen = provider.stream({ prompt: 'hi', systemPrompt: '' });
    const first = await gen.next();
    expect(first.value).toEqual({ type: 'error', error: 'HTTP 503' });
    await gen.return(undefined);
    expect(innerFinallyRan).toBe(true);
  });

  it('W1-04: DreamQueue merges across concurrent instances and preserves live running claims', async () => {
    const dir = await makeTmp('w1-04-');
    const persistPath = path.join(dir, 'dream-queue.json');
    const qA = new DreamQueue({ persistPath, maxConcurrent: 2 });
    const qB = new DreamQueue({ persistPath, maxConcurrent: 2 });

    const idA = qA.enqueue('elite-x-elite', [], 5);
    const idB = qB.enqueue('elite-x-compost', [], 8);
    expect(idA).toMatch(/^dream-\d+-\d+$/);
    expect(idB).toMatch(/^dream-\d+-\d+$/);

    const fresh = new DreamQueue({ persistPath, maxConcurrent: 2 });
    const ids = fresh.getTasks().map(t => t.id).sort();
    expect(ids).toEqual([idA!, idB!].sort());

    const claimed = qB.dequeue();
    expect(claimed?.id).toBe(idB);

    const observer = new DreamQueue({ persistPath, maxConcurrent: 2 });
    const stillRunning = observer.getTasks('running').map(t => t.id);
    expect(stillRunning).toEqual([idB!]);
    const nextClaim = observer.dequeue();
    expect(nextClaim?.id).toBe(idA);

    qB.complete(idB!, { candidateDescriptor: [1], parentIds: [] });
    observer.complete(idA!, { candidateDescriptor: [2], parentIds: [] });
  });

  it('W1-05: DreamLeaseRegistry enforces cross-instance fencing via file lock and reload', async () => {
    const dir = await makeTmp('w1-05-');
    const storePath = path.join(dir, 'leases.json');
    const regA = new DreamLeaseRegistry(storePath);
    const regB = new DreamLeaseRegistry(storePath);

    const leaseA = regA.issue('campaign-1');
    expect(leaseA.fencingSequence).toBe(1);
    expect(() => regB.issue('campaign-1')).toThrow('DREAM_LEASE_ALREADY_ACTIVE');
    expect(() => regB.assertActive('campaign-1', leaseA)).not.toThrow();
    regB.cancel('campaign-1', leaseA);
    expect(() => regA.assertActive('campaign-1', leaseA)).toThrow('DREAM_LEASE_STALE_OR_INACTIVE');
    const lease2 = regA.issue('campaign-1');
    expect(lease2.fencingSequence).toBe(2);
  });

  it('W1-06: SeedBank preserves concurrent additions and refuses to wipe on corrupt/unreadable JSON', async () => {
    const dir = await makeTmp('w1-06-');
    const cfg = { seedDir: dir, nuggetRetentionDays: 30 } as ConstructorParameters<typeof SeedBank>[0];
    const bankA = new SeedBank(cfg);
    const bankB = new SeedBank(cfg);
    await bankA.add(makeSeed('seed-a'));
    await bankB.add(makeSeed('seed-b'));
    await bankA.recordReuse(['seed-a'], 'injected', 'attr-1');

    const fresh = new SeedBank(cfg);
    const savedIds = (await fresh.getAll()).map(s => s.id).sort();
    expect(savedIds).toEqual(['seed-a', 'seed-b']);

    // Corrupt seeds.json must throw instead of resetting to [] and wiping bank
    writeFileSync(path.join(dir, 'seeds.json'), '{broken', 'utf8');
    const corruptBank = new SeedBank(cfg);
    await expect(corruptBank.add(makeSeed('seed-c'))).rejects.toThrow(/corrupted|invalid/i);
    expect(readFileSync(path.join(dir, 'seeds.json'), 'utf8')).toBe('{broken');
  });

  it('W1-07: AssetStore repairs truncated/corrupt object files and refuses corrupt reads', async () => {
    const dir = await makeTmp('w1-07-');
    const es = new EventStore({ projectRoot: dir });
    es.init();
    const store = new AssetStore(es);
    const first = store.storeContent('hello', 'hello.txt', 'text/plain');
    expect(first.isNew).toBe(true);

    // Simulate torn object write
    writeFileSync(first.storedPath, 'h');
    expect(store.has(first.hash)).toBe(false);
    expect(store.getContent(first.hash)).toBeNull();

    const repaired = store.storeContent('hello', 'hello.txt', 'text/plain');
    expect(repaired.isNew).toBe(true);
    expect(store.getContentAsString(first.hash)).toBe('hello');
    es.close();
  });

  it('W1-08, W1-09, W1-16: EventStore keeps append/undo atomic, preserves active branch on reopen, and purges deleted branch history', async () => {
    const dir = await makeTmp('w1-08-');
    const es = new EventStore({ projectRoot: dir });
    es.init();
    es.createBranch('feature-b');
    es.switchBranch('feature-b');
    es.append('seed', { name: 'one' });
    es.saveSnapshot({ step: 1 });
    es.close();

    // W1-09: Reopen keeps feature-b active (not silently overwritten to main)
    const reopened = new EventStore({ projectRoot: dir });
    reopened.init();
    expect(reopened.getActiveBranch()).toBe('feature-b');
    const activeBranches = reopened.listBranches().filter(b => b.isActive).map(b => b.name);
    expect(activeBranches).toEqual(['feature-b']);

    // W1-16: Deleting and recreating branch starts clean with zero old events/snapshots
    reopened.switchBranch('main');
    reopened.deleteBranch('feature-b');
    reopened.createBranch('feature-b');
    expect(reopened.getEventCount('feature-b')).toBe(0);
    expect(reopened.getLatestSnapshot('feature-b')).toBeNull();

    // W1-08: Trigger failure during branch head update rolls back append event row
    reopened.switchBranch('feature-b');
    const beforeCount = reopened.getEventCount('feature-b');
    const db = (reopened as unknown as { db: Database.Database }).db;
    db.exec("CREATE TRIGGER fail_branch_head BEFORE UPDATE OF event_id ON branches BEGIN SELECT RAISE(ABORT, 'head_fail'); END;");
    expect(() => reopened.append('seed', { name: 'boom' })).toThrow(/head_fail/);
    expect(reopened.getEventCount('feature-b')).toBe(beforeCount);
    db.exec('DROP TRIGGER fail_branch_head;');
    reopened.close();
  });

  it('W1-10: ExistingArtDigest sanitizes torn JSONL tail before appending', async () => {
    const dir = await makeTmp('w1-10-');
    const learningDir = path.join(dir, 'learning');
    const digestDir = path.join(learningDir, 'digest');
    mkdirSync(digestDir, { recursive: true });
    writeFileSync(path.join(digestDir, 'inventory.jsonl'), '{"dig', 'utf8');
    writeFileSync(path.join(digestDir, 'receipts.jsonl'), '{"ke', 'utf8');

    const artRoot = path.join(dir, 'art');
    const runDir = path.join(artRoot, 'run-1');
    mkdirSync(runDir, { recursive: true });
    writeFileSync(path.join(runDir, 'source.txt'), 'function setup(){createCanvas(10,10)} function draw(){}', 'utf8');
    writeFileSync(path.join(runDir, 'manifest.json'), JSON.stringify({ prompt_id: 'p1', domain: 'p5', finished_utc: '2026-12-01T00:00:00Z' }), 'utf8');

    await runDigest({
      projectRoot: dir,
      home: path.join(dir, 'home'),
      learningDir,
      roots: [artRoot],
      dryRun: false,
      withModelCalls: false,
    });
    const lines = readFileSync(path.join(digestDir, 'inventory.jsonl'), 'utf8').trim().split('\n').filter(Boolean);
    expect(lines).toHaveLength(1);
    expect(JSON.parse(lines[0]!).prompt_id).toBe('p1');
    const receiptLines = readFileSync(path.join(digestDir, 'receipts.jsonl'), 'utf8').trim().split('\n').filter(Boolean);
    expect(receiptLines).toHaveLength(1);
    expect(JSON.parse(receiptLines[0]!).organ).toBe('corpus');
  });

  it('W1-14 & W1-15: StreamParser surfaces malformed streams, provider errors, and truncated Ollama EOF', async () => {
    const oaBadDone = await collectEvents(parseOpenAIStream(makeStream(['data: {bad\n\n', 'data: [DONE]\n\n'])));
    expect(oaBadDone.at(-1)?.type).toBe('error');

    const oaErrDone = await collectEvents(parseOpenAIStream(makeStream(['data: {"error":{"message":"rate limited"}}\n\n', 'data: [DONE]\n\n'])));
    expect(oaErrDone).toEqual([{ type: 'error', error: 'rate limited' }]);

    const anthBadDone = await collectEvents(parseAnthropicStream(makeStream(['data: {bad\n\n', 'data: [DONE]\n\n'])));
    expect(anthBadDone.at(-1)?.type).toBe('error');

    const olTrunc = await collectEvents(parseOllamaStream(makeStream(['{"response":"partial","done":false}\n'])));
    expect(olTrunc.at(-1)?.type).toBe('error');

    const olErr = await collectEvents(parseOllamaStream(makeStream(['{"error":"model crashed"}\n'])));
    expect(olErr).toEqual([{ type: 'error', error: 'model crashed' }]);

    const olOk = await collectEvents(parseOllamaStream(makeStream(['{"response":"ok","done":false}\n{"response":"!","done":true}'])));
    expect(olOk.at(-1)?.type).toBe('done');
  });

  it('W1-17 & W1-18: EventLedger respects lock timeout for live PID locks and discovers rotated-only archives', async () => {
    const dir = await makeTmp('w1-17-');
    const filePath = path.join(dir, 'events.jsonl');
    const lockPath = `${filePath}.lock`;
    writeFileSync(lockPath, `${process.pid}\n`, 'utf8');
    const old = new Date(Date.now() - 60_000);
    utimesSync(lockPath, old, old);

    const ledger = new EventLedger({ filePath, lockTimeoutMs: 40 });
    await expect(ledger.record({
      event: 'test.locked',
      role: 'generator',
      domain: 'p5',
      model: 'm',
      provider: 'p',
      runId: null,
      episodeId: null,
      costUsd: null,
      evidenceRefs: [],
      inputHash: `sha256:${'a'.repeat(64)}`,
      latencyMs: 1,
      verdict: 'success',
      payload: {},
    })).rejects.toThrow(/Timed out waiting for event ledger lock/);

    // W1-18: archive-only events.jsonl.1 must still be discovered
    const laneDir = path.join(dir, 'lane-a');
    mkdirSync(laneDir, { recursive: true });
    writeFileSync(path.join(laneDir, 'events.jsonl.1'), `${JSON.stringify({
      schemaVersion: 2,
      ts: '2026-12-01T00:00:00.000Z',
      event: 'generation.model-response',
      role: 'generator',
      domain: 'p5',
      model: 'm',
      provider: 'p',
      runId: null,
      episodeId: null,
      costUsd: null,
      evidenceRefs: [],
      inputHash: `sha256:${'b'.repeat(64)}`,
      latencyMs: 10,
      verdict: 'success',
      payload: {},
    })}\n`, 'utf8');
    const found = await readEventsFromBaseDir(dir);
    expect(found.events).toHaveLength(1);
    expect(found.events[0]?.inputHash).toBe(`sha256:${'b'.repeat(64)}`);
  });

  it('W1-19: PodSandbox rejects concurrent out-of-order status regression via expectedStatuses CAS', async () => {
    const db = new Database(':memory:');
    db.exec(KILN_D1_SCHEMA_SQL);
    const ledger = createSqliteOrderLedger(db, { sandbox: true });
    ledger.create({
      orderId: 'ord-1',
      rail: 'printful-v2',
      skus: ['sticker-1'],
      status: 'paid',
      totalCents: 1000,
      shippingCents: 300,
      marginApproved: true,
      sandbox: true,
      events: [],
    });

    const asyncLedger = {
      async create(o: Parameters<typeof ledger.create>[0]) { return ledger.create(o); },
      async get(id: string) { return ledger.get(id); },
      async update(id: string, patch: Parameters<typeof ledger.update>[1], ev?: Parameters<typeof ledger.update>[2], expected?: Parameters<typeof ledger.update>[3]) {
        await Promise.resolve();
        return ledger.update(id, patch, ev, expected);
      },
      async list() { return ledger.list(); },
      async hasSeenEvent(id: string) { return ledger.hasSeenEvent?.(id) ?? false; },
      async markEventSeen(id: string, orderId?: string) { ledger.markEventSeen?.(id, orderId); },
    };

    const [shipped, inProd] = await Promise.all([
      handlePrintfulSandboxEventAsync(asyncLedger, { id: 'ev-ship', type: 'order.shipped', data: { orderId: 'ord-1' } }),
      handlePrintfulSandboxEventAsync(asyncLedger, { id: 'ev-prod', type: 'order.in_production', data: { orderId: 'ord-1' } }),
    ]);
    expect(shipped.ok).toBe(true);
    expect(inProd.ok).toBe(false);
    expect(inProd.error).toContain('invalid_transition:shipped->in_production');
    expect(ledger.get('ord-1')?.status).toBe('shipped');

    // Sync Printify check too
    const mem = createMemoryOrderLedger();
    mem.create({
      orderId: 'ord-2', rail: 'printify', providerId: 'prov-1', skus: ['s'], status: 'shipped',
      totalCents: 100, shippingCents: 0, marginApproved: true, sandbox: true, events: [],
    });
    expect(handlePrintifySandboxEvent(mem, { id: 'p1', providerId: 'prov-1', type: 'order:shipment-created', data: { orderId: 'ord-2' } }, 'prov-1').ok).toBe(false);
    db.close();
  });

  it('W1-21: AnthropicBatchClient.waitForEnd aborts cleanly and stops after consecutive transient errors', async () => {
    let calls = 0;
    const client = new AnthropicBatchClient({
      apiKey: 'k',
      baseUrl: 'https://api.anthropic.com',
      sleep: async () => undefined,
      fetchImpl: async () => {
        calls++;
        return new Response('unavailable', { status: 503 });
      },
    });
    await expect(client.waitForEnd('batch-1', 0, undefined, { maxConsecutiveErrors: 3 })).rejects.toThrow('failed 3 consecutive polls');
    expect(calls).toBe(3);

    const ac = new AbortController();
    ac.abort(new Error('cancelled'));
    await expect(client.waitForEnd('batch-2', 0, undefined, { signal: ac.signal })).rejects.toThrow('cancelled');
    expect(calls).toBe(3);
  });

  it('W1-22: CompostSoup skips cycles on pre-aborted signal and clears isRunning() after consecutive failures', async () => {
    const dir = await makeTmp('w1-22-');
    let calls = 0;
    let saveAttempts = 0;
    vi.spyOn(SoupStateManager.prototype, 'save').mockImplementation(async () => {
      saveAttempts++;
      throw new Error('disk full');
    });
    vi.spyOn(FragmentScorer.prototype, 'score').mockResolvedValue({
      total: 5,
      novelty: 5,
      coherence: 5,
      surprise: 5,
      domainDistance: 5,
      judgment: 'ok',
    } as never);
    const soup = new CompostSoup(
      {
        heapDir: path.join(dir, 'heap'),
        maxHeapSizeBytes: 1_000_000,
        digestDir: path.join(dir, 'digest'),
        seedDir: path.join(dir, 'seeds'),
        digestSchedule: 'manual',
        digestDayOfWeek: 0,
        soupEnabled: true,
        soupPopulationSize: 10,
        soupMaxStepsPerCycle: 5,
        soupSeedPromotionThreshold: 0.99,
        soupCycleIntervalMs: 1,
        llm: {},
        seedPromotionThreshold: 0.99,
        maxSeedsPerDigest: 10,
        nuggetRetentionDays: 30,
        lirEnabled: false,
        lirSummaryBudget: 1000,
        lirBatchSize: 10,
        lirMaxSymbolsPerFile: 100,
      },
      { generate: async () => { calls++; return { success: true, code: 'merged' }; } } as never,
      new MetabolicEntropyEngine({ seed: 1 }),
    );
    const fragments: CompostFragment[] = [
      { id: 'a', source: 's', domain: 'p5', layer: 'semantic', content: 'x', metadata: { fileType: 'txt', timestamp: '', hash: '1', size: 1, extractedAt: '' }, tags: [] },
      { id: 'b', source: 's', domain: 'glsl', layer: 'semantic', content: 'y', metadata: { fileType: 'txt', timestamp: '', hash: '2', size: 1, extractedAt: '' }, tags: [] },
    ];
    const ac = new AbortController();
    ac.abort();
    await soup.run(fragments, ac.signal);
    expect(calls).toBe(0);
    expect(soup.isRunning()).toBe(false);

    await soup.run(fragments);
    expect(soup.isRunning()).toBe(false);
    expect(saveAttempts).toBe(5);
  });

  it('W1-25 & W1-30: VideoExporter uses libvpx-vp9 for .webm frame exports and accepts initial TMPDIR paths', async () => {
    const exporter = new VideoExporter();
    const webmArgs = exporter.buildFramesToVideoArgs('/tmp/frames', '/tmp/out.webm', 24);
    expect(webmArgs).toContain('libvpx-vp9');
    expect(webmArgs).not.toContain('libx264');

    const mp4Args = exporter.buildFramesToVideoArgs('/tmp/frames', '/tmp/out.mp4', 24);
    expect(mp4Args).toContain('libx264');

    const { prepareBrowserScratch } = await import('../../../src/utils/scratchSpace.js');
    const { realpathSync } = await import('node:fs');
    const longRoot = await makeTmp('w1-30-very-long-temporary-root-over-forty-bytes-');
    const outsideCwd = await makeTmp('w1-30-outside-');
    const preFile = path.join(longRoot, 'initial.mp4');
    writeFileSync(preFile, 'x', 'utf8');
    const prevTmp = process.env.TMPDIR;
    const prevOrigTmp = process.env.SINTER_ORIGINAL_TMPDIR;
    const prevCwd = process.cwd();
    try {
      process.env.TMPDIR = longRoot;
      delete process.env.SINTER_ORIGINAL_TMPDIR;
      prepareBrowserScratch();
      process.chdir(outsideCwd);
      const lateExporter = new VideoExporter();
      const validated = (lateExporter as unknown as { validateWorkspaceOrTmp(p: string): string }).validateWorkspaceOrTmp(preFile);
      expect(realpathSync(validated)).toBe(realpathSync(preFile));
    } finally {
      process.chdir(prevCwd);
      if (prevTmp === undefined) delete process.env.TMPDIR;
      else process.env.TMPDIR = prevTmp;
      if (prevOrigTmp === undefined) delete process.env.SINTER_ORIGINAL_TMPDIR;
      else process.env.SINTER_ORIGINAL_TMPDIR = prevOrigTmp;
    }
  });
});
