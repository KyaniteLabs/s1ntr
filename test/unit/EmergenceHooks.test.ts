import { describe, it, expect, vi } from 'vitest';
import { EmergenceHooks } from '../../src/emergence/EmergenceHooks.js';
import { SinterFS } from '../../src/fs/SinterFS.js';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'os';
import { join } from 'path';

const emergenceHooksTestTimeoutMs = 30000;

describe('EmergenceHooks', () => {
  let tmpDir: string;
  let liminalFs: SinterFS;

  beforeEach(() => {
    tmpDir = mkdtempSync(join(tmpdir(), 'sinter-hooks-test-'));
    liminalFs = SinterFS.open(tmpDir);
  });

  afterEach(() => {
    liminalFs.close?.();
    rmSync(tmpDir, { recursive: true, force: true });
  });

  it('processes a fresh-generation creative run', async () => {
    const hooks = new EmergenceHooks(liminalFs);
    const result = await hooks.onCreativeRun({
      output: 'function draw() { background(0); circle(100, 100, 50); }',
      qualityScore: 0.8,
      provenance: 'fresh-generation',
      seed: 'test-seed',
    });

    expect(result.descriptor.values).toHaveLength(6);
    expect(result.lineage.provenance).toBe('fresh-generation');
    expect(result.lineage.parentIds).toEqual([]);
    expect(result.signals.novelty).toBeGreaterThan(0);
    expect(result.signals.novelty).toBeLessThanOrEqual(1);
    expect(result.placement.accepted).toBe(true);
    expect(result.placement.outcome).toBe('new-cell');
  }, emergenceHooksTestTimeoutMs);

  it('getArchive() hydrates persisted cells for a fresh instance (was a cold empty archive)', async () => {
    // Persist a creative run via one instance.
    const writer = new EmergenceHooks(liminalFs);
    const run = await writer.onCreativeRun({
      output: 'function draw() { background(10); rect(20, 20, 60, 60); }',
      qualityScore: 0.85,
      provenance: 'fresh-generation',
      seed: 'persist-seed',
    });
    expect(run.placement.accepted).toBe(true);

    // A fresh instance on the same store (the `garden status` / gardener scenario) must see
    // the persisted cell through getArchive() — previously it read a cold, empty archive,
    // which floored garden health at the 10% "no data" default.
    const reader = new EmergenceHooks(SinterFS.open(tmpDir));
    expect(reader.getArchive().getAllCells().length).toBe(1);
  }, emergenceHooksTestTimeoutMs);

  it('reloads both the incumbent and accepted near-elite from the same bin', async () => {
    const config = { binsPerAxis: 1 };
    const writer = new EmergenceHooks(liminalFs, config);
    const circle = (radius: number, qualityScore: number) => writer.onCreativeRun({
      output: `<svg viewBox="0 0 100 100"><circle cx="50" cy="50" r="${radius}"/></svg>`,
      qualityScore,
      provenance: 'fresh-generation',
      seed: `circle-${radius}`,
    });
    const first = await circle(12, 0.9);
    const second = await circle(32, 0.7);
    expect(first.placement.outcome).toBe('new-cell');
    expect(second.placement.outcome).toBe('near-elite');
    expect(second.lineage.artifactId).not.toBe(first.lineage.artifactId);

    liminalFs.close();
    liminalFs = SinterFS.open(tmpDir);
    const reader = new EmergenceHooks(liminalFs, config);
    for (const cells of [reader.hydrateArchive(), reader.getArchive().getAllCells()]) {
      expect(cells).toHaveLength(1);
      expect(cells[0].elite?.lineage.artifactId).toBe(first.lineage.artifactId);
      expect(cells[0].nearElites.map(e => e.lineage.artifactId)).toEqual([second.lineage.artifactId]);
    }
  }, emergenceHooksTestTimeoutMs);

  it('replays tied entries in admission order even when ref names sort in reverse', async () => {
    const config = { binsPerAxis: 1, nearEliteCapacity: 1 };
    const writer = new EmergenceHooks(liminalFs, config);
    const input = { output: '<svg><circle r="10"/></svg>', qualityScore: 0.9, provenance: 'fresh-generation' as const };
    vi.useFakeTimers({ toFake: ['Date'] });
    try {
      vi.setSystemTime(new Date('2026-01-01T00:00:00Z'));
      await writer.onCreativeRun({ ...input, artifactId: 'z-first' });
      vi.setSystemTime(new Date('2026-01-01T00:00:01Z'));
      await writer.onCreativeRun({ ...input, artifactId: 'a-second' });
    } finally {
      vi.useRealTimers();
    }

    for (let i = 0; i < 2; i++) {
      liminalFs.close();
      liminalFs = SinterFS.open(tmpDir);
      const reader = new EmergenceHooks(liminalFs, config);
      for (const [cell] of [reader.hydrateArchive(), reader.getArchive().getAllCells()]) {
        expect(cell.elite?.lineage.artifactId).toBe('z-first');
        expect(cell.nearElites.map(e => e.lineage.artifactId)).toEqual(['a-second']);
      }
    }
  }, emergenceHooksTestTimeoutMs);

  it('rejects low-quality artifacts', async () => {
    const hooks = new EmergenceHooks(liminalFs, { minQuality: 0.5 });
    const result = await hooks.onCreativeRun({
      output: 'x',
      qualityScore: 0.1,
      provenance: 'fresh-generation',
    });

    expect(result.placement.accepted).toBe(false);
    expect(result.placement.outcome).toBe('rejected');
  }, emergenceHooksTestTimeoutMs);

  it('tracks lineage for remix runs', async () => {
    const hooks = new EmergenceHooks(liminalFs);
    const parent = await hooks.onCreativeRun({
      output: 'const parent = true;',
      qualityScore: 0.7,
      provenance: 'fresh-generation',
    });

    const child = await hooks.onCreativeRun({
      output: 'const child = true; const parent = true;',
      qualityScore: 0.8,
      provenance: 'remix',
      parentIds: [parent.lineage.artifactId],
    });

    expect(child.lineage.parentIds).toEqual([parent.lineage.artifactId]);
    expect(child.lineage.provenance).toBe('remix');
  }, emergenceHooksTestTimeoutMs);

  it('emergence signals are all in 0–1 range', async () => {
    const hooks = new EmergenceHooks(liminalFs);
    const result = await hooks.onCreativeRun({
      output: 'function draw() { let t = frameCount * 0.01; animate(t); }',
      qualityScore: 0.85,
      provenance: 'fresh-generation',
    });

    const { noveltyInsufficient, ...numericSignals } = result.signals;
    expect(noveltyInsufficient).toBe(true);
    for (const value of Object.values(numericSignals)) {
      expect(value).toBeGreaterThanOrEqual(0);
      expect(value).toBeLessThanOrEqual(1);
    }
  }, emergenceHooksTestTimeoutMs);

  it('exposes archive for querying', async () => {
    const hooks = new EmergenceHooks(liminalFs);
    await hooks.onCreativeRun({
      output: 'test output',
      qualityScore: 0.7,
      provenance: 'fresh-generation',
    });

    const stats = hooks.getArchive().getStats();
    expect(stats.totalCells).toBe(1);
    expect(stats.totalElites).toBe(1);
    expect(stats.totalNearElites).toBe(0);
  }, emergenceHooksTestTimeoutMs);

  it('exposes lineage tracker for querying', async () => {
    const hooks = new EmergenceHooks(liminalFs);
    await hooks.onCreativeRun({
      output: 'test output',
      qualityScore: 0.7,
      provenance: 'fresh-generation',
    });

    // The lineage tracker should have at least 1 record
    const tracker = hooks.getLineageTracker();
    const stats = await tracker.getStats();
    expect(stats.totalRecords).toBeGreaterThanOrEqual(1);
  }, emergenceHooksTestTimeoutMs);

  it('exposes extractor for querying', async () => {
    const hooks = new EmergenceHooks(liminalFs);
    expect(hooks.getExtractor().getAvailableAxes()).toHaveLength(6);
  }, emergenceHooksTestTimeoutMs);
});

import { beforeEach, afterEach } from 'vitest';
