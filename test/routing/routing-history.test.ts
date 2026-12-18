import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { mkdtemp, readFile, writeFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { createRoutingOutcomeAdmission } from '../../src/routing/RoutingOutcomeAdmission.js';
import { generatorBanditRouter } from '../../src/routing/GeneratorBanditRouter.js';
import { getBanditStats, getRollingPerformance, hydrateRoutingBandit, recordRoutingOutcome,
  resetRoutingHydration, type RoutingRecord } from '../../src/routing/RoutingData.js';

const digest = 'a'.repeat(64);
function record(i: number, domain: 'music' | 'code' = 'music'): RoutingRecord {
  const criterionScore = i / 100;
  const admission = createRoutingOutcomeAdmission({ role: 'generator', domain, model: 'local', criterionScore,
    ownerDecision: 'accepted', artifactDigest: digest, evidenceDigest: digest, decisionDigest: digest,
    rendered: true, identityValid: true, digestMatched: true, degraded: false });
  return { domain, model: 'local', qualityScore: criterionScore, timestamp: String(i), admission };
}

describe('verified routing history', () => {
  let dir: string;
  let file: string;
  beforeEach(async () => {
    dir = await mkdtemp(path.join(tmpdir(), 'routing-history-'));
    file = path.join(dir, 'music.json');
    vi.stubEnv('SINTER_ROUTING_DIR', dir);
    generatorBanditRouter.reset();
    resetRoutingHydration();
  });
  afterEach(async () => {
    generatorBanditRouter.reset();
    resetRoutingHydration();
    vi.unstubAllEnvs();
    await rm(dir, { recursive: true, force: true });
  });

  it('keeps all concurrent submissions through a restart', async () => {
    const rows = Array.from({ length: 12 }, (_, i) => record(i));
    await Promise.all(rows.map(r => recordRoutingOutcome(r)));
    expect(JSON.parse(await readFile(file, 'utf8'))).toHaveLength(12);
    expect(getBanditStats('music').local.pulls).toBe(12);
    generatorBanditRouter.reset();
    resetRoutingHydration();
    expect(hydrateRoutingBandit('music')).toBe(12);
    expect(getBanditStats('music').local.meanReward).toBeCloseTo(0.055);
  });

  it('rejects an invalid admission before persisting it', async () => {
    await recordRoutingOutcome(record(1));
    const before = await readFile(file, 'utf8');
    const bad = record(2);
    bad.admission = { ...bad.admission, admissionDigest: 'b'.repeat(64) };
    await expect(recordRoutingOutcome(bad)).rejects.toThrow(/ADMISSION_INVALID/);
    expect(await readFile(file, 'utf8')).toBe(before);
    expect(getBanditStats('music').local.pulls).toBe(1);
  });

  it('does not overwrite unreadable history and retries hydration after repair', async () => {
    await writeFile(file, '[invalid');
    expect(hydrateRoutingBandit('music')).toBe(0);
    await expect(recordRoutingOutcome(record(1))).rejects.toThrow();
    expect(await readFile(file, 'utf8')).toBe('[invalid');
    await writeFile(file, JSON.stringify([record(5)]));
    expect(hydrateRoutingBandit('music')).toBe(1);
  });

  it('isolates mismatched or unsigned rows from both live selection and reporting', async () => {
    const rows = [record(20), record(40), record(60), record(80), record(100),
      record(90, 'code'), { ...record(0), qualityScore: 1 }, { ...record(10), admission: undefined }];
    await writeFile(file, JSON.stringify(rows));
    expect(hydrateRoutingBandit('music')).toBe(5);
    expect(getBanditStats('code').local.pulls).toBe(0);
    expect(await getRollingPerformance('music')).toMatchObject({ local: { count: 5, total: 3 } });
  });
});
