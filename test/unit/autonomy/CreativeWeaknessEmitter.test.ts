/**
 * Regression for #1720: a weakness recorded in one run must reach the
 * provenance and readiness reports, which run in a later process.
 */

import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { afterEach, describe, expect, it } from 'vitest';
import {
  CreativeWeaknessEmitter,
  creativeWeaknessesPath,
} from '../../../src/autonomy/CreativeWeaknessEmitter.js';
import type { GardenHealthMetrics } from '../../../src/autonomy/GardenHealthMonitor.js';
import type { StagnationResult } from '../../../src/autonomy/StagnationDetector.js';
import { LaunchSummaryBuilder } from '../../../src/reporting/LaunchSummaryBuilder.js';
import { ProvenanceNarrativeBuilder } from '../../../src/reporting/ProvenanceNarrativeBuilder.js';

const FULL_BUT_INFERTILE: GardenHealthMetrics = {
  archiveSize: 20, nicheOccupancy: 0.9, avgLineageDepth: 2, fertilityYield: 0.2,
  tasteAlignment: 0.5, healthScore: 0.4, healthLevel: 'stagnant', measuredAt: '',
};
const NO_STAGNATION: StagnationResult = { isStagnant: false, severity: 0, signals: [], recommendations: [] };

const tmpDirs: string[] = [];
afterEach(() => {
  for (const dir of tmpDirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});

function storeFor(): string {
  const dir = mkdtempSync(join(tmpdir(), 'weakness-store-'));
  tmpDirs.push(dir);
  return creativeWeaknessesPath(dir);
}

describe('CreativeWeaknessEmitter store (#1720)', () => {
  it('hands a weakness recorded in one run to the report builders in a fresh instance', () => {
    const storePath = storeFor();
    // The run: analyze() records novelty collapse and persists it.
    const recorded = new CreativeWeaknessEmitter({ storePath }).analyze(FULL_BUT_INFERTILE, NO_STAGNATION);
    expect(recorded.map(w => w.category)).toEqual(['novelty-collapse']);
    expect(JSON.parse(readFileSync(storePath, 'utf8'))).toHaveLength(1);

    // A new process: the reports read the store, not an empty in-memory emitter.
    const weaknesses = new CreativeWeaknessEmitter({ storePath }).getEmitted();
    expect(weaknesses).toEqual([expect.objectContaining({ category: 'novelty-collapse', severity: 0.7 })]);

    const readiness = new LaunchSummaryBuilder().assess(FULL_BUT_INFERTILE, [], weaknesses);
    expect(readiness.checks.find(c => c.name === 'Weakness resolution'))
      .toMatchObject({ passed: false, detail: '1 high-severity weaknesses (max 0)' });
    expect(readiness.blockers).toContain('1 unresolved high-severity weaknesses');

    const narrative = new ProvenanceNarrativeBuilder().build([], weaknesses);
    expect(narrative.sections[0]?.heading).toBe('Detected Weaknesses');
    expect(narrative.summary).toBe('1 weaknesses detected, no policy changes yet');
  });

  it('keeps a category recorded across runs until it is resolved', () => {
    const storePath = storeFor();
    new CreativeWeaknessEmitter({ storePath }).analyze(FULL_BUT_INFERTILE, NO_STAGNATION);
    // The same weakness in the next run is not re-recorded...
    expect(new CreativeWeaknessEmitter({ storePath }).analyze(FULL_BUT_INFERTILE, NO_STAGNATION)).toEqual([]);
    // ...until a fix resolves it, which the store remembers too.
    expect(new CreativeWeaknessEmitter({ storePath }).resolve('novelty-collapse')).toBe(true);
    expect(new CreativeWeaknessEmitter({ storePath }).getEmitted()).toEqual([]);
    expect(JSON.parse(readFileSync(storePath, 'utf8'))).toEqual([]);
  });

  it('starts from nothing with no store yet, or a truncated one', () => {
    const storePath = storeFor();
    expect(new CreativeWeaknessEmitter({ storePath }).getEmitted()).toEqual([]);
    mkdirSync(join(storePath, '..'), { recursive: true });
    writeFileSync(storePath, '{"not": json');
    expect(new CreativeWeaknessEmitter({ storePath }).getEmitted()).toEqual([]);
  });

  it('reads the store in the provenance and readiness reports', () => {
    const cli = readFileSync(new URL('../../../bin/sinter', import.meta.url), 'utf8');
    const provenanceAt = cli.indexOf("cmdArgs[0] === 'provenance'");
    const readinessAt = cli.indexOf("cmdArgs[0] === 'readiness'");
    const reports = cli.slice(provenanceAt, cli.indexOf("cmdArgs[0] === 'archive'", provenanceAt))
      + cli.slice(readinessAt, cli.indexOf("cmdArgs[0] === 'start'", readinessAt));
    expect(reports.match(/new CreativeWeaknessEmitter\(\{ storePath: creativeWeaknessesPath\(\) \}\)/g)).toHaveLength(2);
    expect(reports).toContain('none recorded');
  });
});
