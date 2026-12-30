import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { mkdtempSync, rmSync } from 'node:fs';
import { readFile, stat, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { FileLiminalOperationJournal } from '../../../src/runtime-core/LiminalCommandFilePersistence.js';
import { FileLiminalProductCommandStore,
  type LiminalProductProjection } from '../../../src/runtime-core/LiminalProductCommandPort.js';
import { encodeLiminalDurableValue, liminalDurablePayloadDigest } from '../../../src/runtime-core/LiminalPayloadDigest.js';

type StateFileModule = typeof import('../../../src/utils/operatorStateFile.js');
type AtomicWriteModule = typeof import('../../../src/utils/atomicWrite.js');

const mocks = vi.hoisted(() => ({
  parseOperatorStateFile: vi.fn(),
  writeFileAtomic: vi.fn(),
  actual: {} as { parseOperatorStateFile?: StateFileModule['parseOperatorStateFile'];
    writeFileAtomic?: AtomicWriteModule['writeFileAtomic'] },
}));

vi.mock('../../../src/utils/operatorStateFile.js', async (importOriginal) => {
  const actual = await importOriginal<StateFileModule>();
  mocks.actual.parseOperatorStateFile = actual.parseOperatorStateFile;
  return { ...actual, parseOperatorStateFile: mocks.parseOperatorStateFile };
});
vi.mock('../../../src/utils/atomicWrite.js', async (importOriginal) => {
  const actual = await importOriginal<AtomicWriteModule>();
  mocks.actual.writeFileAtomic = actual.writeFileAtomic;
  return { ...actual, writeFileAtomic: mocks.writeFileAtomic };
});

const roots: string[] = [];
const root = (name: string) => {
  const dir = mkdtempSync(path.join(os.tmpdir(), `liminal-state-cache-${name}-`));
  roots.push(dir);
  return dir;
};
const parsesOf = (file: string) => mocks.parseOperatorStateFile.mock.calls.filter(([target]) => target === file).length;
const writesOf = (file: string) => mocks.writeFileAtomic.mock.calls.filter(([target]) => target === file).length;

beforeEach(() => {
  mocks.parseOperatorStateFile.mockReset().mockImplementation(mocks.actual.parseOperatorStateFile!);
  mocks.writeFileAtomic.mockReset().mockImplementation(mocks.actual.writeFileAtomic!);
});
afterEach(() => { for (const dir of roots.splice(0)) rmSync(dir, { recursive: true, force: true }); });

const proposed = (id: string) => ({ operationId: `operation:${id}`, lineageId: `lineage:${id}`,
  commandDigest: 'c'.repeat(64), attemptsConsumed: 0 });
const projection = (score: number): LiminalProductProjection =>
  ({ kind: 'create', status: 'completed', commandDigest: 'd'.repeat(64), result: { evaluation: { score } } as never });

type AtomicWriteOptions = Parameters<AtomicWriteModule['writeFileAtomic']>[2];

/** The next writes of `file` fail the way a full disk does; every other atomic write (leases) still works. */
function failWritesOf(file: string, message: string) {
  mocks.writeFileAtomic.mockImplementation(async (target: string, data: string | Uint8Array, opts?: AtomicWriteOptions) => {
    if (target === file) throw new Error(message);
    return mocks.actual.writeFileAtomic!(target, data, opts);
  });
}

describe('file operation journal: parsed once per root (#A-02)', () => {
  it('parses once across a command\'s transitions and writes once per change, in the same file format', async () => {
    const file = path.join(root('journal'), 'operation-journal.json');
    await new FileLiminalOperationJournal(file).begin('seed', proposed('seed'));
    const journal = new FileLiminalOperationJournal(file);
    const admission = await journal.begin('create', proposed('cache'));
    for (let i = 0; i < 20; i += 1) await journal.append(admission.operationId, 'render-observed', { i });
    await journal.bindResult('create', { operationId: admission.operationId } as never);
    expect(await journal.eventsForOperation(admission.operationId)).toHaveLength(21);
    expect(await journal.findByIdempotencyKey('create')).toEqual({ operationId: admission.operationId });
    expect(parsesOf(file)).toBe(1);
    expect(writesOf(file)).toBe(23);
    const text = await readFile(file, 'utf8');
    const stored = JSON.parse(text);
    expect(stored.schemaVersion).toBe(4);
    expect(stored.events).toHaveLength(22);
    expect(stored.events[21]).toEqual({ operationId: admission.operationId, ordinal: 22,
      type: 'render-observed', payloadDigest: liminalDurablePayloadDigest({ i: 19 }) });
    // The section-by-section text is byte for byte what the whole-file serializer produced.
    expect(text).toBe(`${JSON.stringify(encodeLiminalDurableValue(stored))}\n`);
    expect(await new FileLiminalOperationJournal(file).events()).toHaveLength(22);
  });

  it('does not write when a transition changes nothing', async () => {
    const file = path.join(root('journal-unchanged'), 'operation-journal.json');
    const journal = new FileLiminalOperationJournal(file);
    await journal.begin('create', proposed('unchanged'));
    const inode = (await stat(file)).ino;
    await journal.begin('create', proposed('unchanged'));
    expect((await stat(file)).ino).toBe(inode);
    expect(writesOf(file)).toBe(1);
  });

  it('parses again when another writer or an operator replaced the journal', async () => {
    const file = path.join(root('journal-writers'), 'operation-journal.json');
    const first = new FileLiminalOperationJournal(file);
    const second = new FileLiminalOperationJournal(file);
    await first.begin('a', proposed('a'));
    await second.begin('b', proposed('b'));
    await first.append(proposed('a').operationId, 'domain-authorized', { domain: 'p5' });
    expect((await second.events()).map(event => event.type))
      .toEqual(['command-accepted', 'command-accepted', 'domain-authorized']);
    // second's begin, first's append and second's events() each found a file another writer had replaced.
    expect(parsesOf(file)).toBe(3);
    const stored = JSON.parse(await readFile(file, 'utf8'));
    stored.results = { 'hand-edit': { kind: 'create' } };
    await writeFile(file, JSON.stringify(stored));
    expect(await first.findByIdempotencyKey('hand-edit')).toEqual({ kind: 'create' });
  });

  it('keeps the previous complete journal current when a write fails', async () => {
    const file = path.join(root('journal-crash'), 'operation-journal.json');
    const journal = new FileLiminalOperationJournal(file);
    const admission = await journal.begin('crash', proposed('crash'));
    const before = await readFile(file, 'utf8');
    failWritesOf(file, 'ENOSPC: disk full');
    await expect(journal.append(admission.operationId, 'render-observed', {})).rejects.toThrow('disk full');
    expect(await readFile(file, 'utf8')).toBe(before);
    // The failed transition's state is neither on disk nor served from memory.
    expect(await journal.eventsForOperation(admission.operationId)).toHaveLength(1);
    expect(await new FileLiminalOperationJournal(file).eventsForOperation(admission.operationId)).toHaveLength(1);
    mocks.writeFileAtomic.mockImplementation(mocks.actual.writeFileAtomic!);
    await journal.append(admission.operationId, 'render-observed', {});
    expect(await journal.eventsForOperation(admission.operationId)).toHaveLength(2);
    expect(JSON.parse(await readFile(file, 'utf8')).events).toHaveLength(2);
  });

  it('serves a replay of a small-buffer result stored in this process exactly as a re-read would', async () => {
    const file = path.join(root('journal-replay'), 'operation-journal.json');
    const journal = new FileLiminalOperationJournal(file);
    const admission = await journal.begin('replay', proposed('replay'));
    const reservation = await journal.reserveEffect(admission.operationId, 'render', {});
    await journal.startEffect(reservation);
    const result = { status: 'rendered', earlyFrame: Buffer.from('tiny-frame'), lateFrame: Buffer.from('tiny-frame') };
    await journal.completeEffect(reservation, result);
    expect(await journal.completedEffect(admission.operationId, 'render')).toEqual(result);
    expect(await new FileLiminalOperationJournal(file).completedEffect(admission.operationId, 'render')).toEqual(result);
  });
});

describe('file product command store: parsed once per file (#A-02)', () => {
  it('parses once across reads and a write, and keeps the pretty-printed file format', async () => {
    const file = path.join(root('store'), 'product-projections.json');
    const seeded = { 'production-create:1': projection(0.5) };
    await writeFile(file, JSON.stringify(seeded));
    const store = new FileLiminalProductCommandStore(file);
    const first = await store.read('production-create:1');
    await store.read('production-create:1');
    const second = projection(0.9);
    await store.write('production-create:2', second);
    expect(await store.read('production-create:2')).toBe(second);
    expect(await store.read('production-create:1')).toBe(first);
    expect(await store.read('production-create:missing')).toBeNull();
    expect(parsesOf(file)).toBe(1);
    expect(writesOf(file)).toBe(1);
    expect(await readFile(file, 'utf8'))
      .toBe(`${JSON.stringify({ 'production-create:1': first, 'production-create:2': second }, null, 2)}\n`);
    expect(await new FileLiminalProductCommandStore(file).read('production-create:2')).toEqual(second);
  });

  it('merges against a store another process wrote since its own last write', async () => {
    const file = path.join(root('store-writers'), 'product-projections.json');
    const first = new FileLiminalProductCommandStore(file);
    const second = new FileLiminalProductCommandStore(file);
    await first.write('a', projection(0.1));
    await second.write('b', projection(0.2));
    await first.write('c', projection(0.3));
    const stored = JSON.parse(await readFile(file, 'utf8'));
    expect(Object.keys(stored)).toEqual(['a', 'b', 'c']);
    expect(stored.b.result.evaluation.score).toBe(0.2);
    expect(parsesOf(file)).toBe(2);
  });

  it('keeps the previous complete store current when a write fails', async () => {
    const file = path.join(root('store-crash'), 'product-projections.json');
    const store = new FileLiminalProductCommandStore(file);
    await store.write('a', projection(0.1));
    const before = await readFile(file, 'utf8');
    failWritesOf(file, 'ENOSPC: disk full');
    await expect(store.write('b', projection(0.2))).rejects.toThrow('disk full');
    expect(await readFile(file, 'utf8')).toBe(before);
    expect(await store.read('b')).toBeNull();
    expect(await store.read('a')).toEqual(projection(0.1));
    mocks.writeFileAtomic.mockImplementation(mocks.actual.writeFileAtomic!);
    await store.write('b', projection(0.2));
    expect(Object.keys(JSON.parse(await readFile(file, 'utf8')))).toEqual(['a', 'b']);
  });
});
