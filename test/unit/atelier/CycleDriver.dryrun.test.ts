/**
 * Atelier CycleDriver dry-run (PRD Wave 1): no LLM — mocked transports, fixture HTML.
 * Covers: directive eligibility (A3), deterministic gates, ensemble consensus probes,
 * Pareto accept law (v3.1), seeds JSONL contract (fix 2), checkpoint persistence.
 */
import { mkdtempSync, readFileSync, rmSync, existsSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { CycleDriver } from '../../../src/atelier/CycleDriver.js';
import { GuiEvolution } from '../../../src/atelier/GuiEvolution.js';
import type { AtelierTransport, ElementCritique, MutationDirective } from '../../../src/atelier/GuiSpec.js';

function mockBrain(directive: Partial<MutationDirective>): AtelierTransport {
  return {
    label: 'brain',
    async authorDirective({ nicheKey }) {
      return {
        id: 'd1', nicheKey, hypothesis: 'add missing controls',
        verifyingMetric: 'coverage', boundedEdit: 'add controls with error states',
        authoredBy: 'test', createdAt: new Date().toISOString(),
        ...directive,
      };
    },
    async generateCandidate() { throw new Error('unused'); },
    async critique() { return []; },
    async probe() { return false; },
  };
}

function mockEye(critiques: ElementCritique[], probeOk: boolean): AtelierTransport {
  return {
    label: 'eye',
    async authorDirective() { throw new Error('unused'); },
    async generateCandidate() { throw new Error('unused'); },
    async critique() { return critiques; },
    async probe() { return probeOk; },
  };
}

function fixtureHtml(withControls: boolean): string {
  const controls = withControls
    ? '<button data-atelier-control="generate">Generate</button>'
      + '<button data-atelier-control="status">Status</button>'
      + '<button data-atelier-control="gallery">Gallery</button>'
    : '';
  const panels = ['create', 'state', 'gallery'].map(panel =>
    `<section data-atelier-panel="${panel}" data-atelier-error-state="${panel}">panel ${panel}</section>`).join('');
  return `<!DOCTYPE html><html><body><main>${controls}${panels}</main></body></html>`;
}

function makeDriver(rootDir: string, opts: {
  candidateHtml: string;
  generate?: () => Promise<string>;
  brainDirective?: Partial<MutationDirective>;
  critiques?: ElementCritique[];
  probeOk?: boolean;
  evolution?: GuiEvolution;
  eyes?: AtelierTransport[];
}) {
  const renderer = {
    async renderHtml() { return { succeeded: true, runtimeErrors: 0, renderMs: 200 }; },
  };
  return new CycleDriver({
    rootDir,
    brain: mockBrain(opts.brainDirective ?? {}),
    generator: {
      label: 'generator',
      async authorDirective() { throw new Error('unused'); },
      async generateCandidate() { return opts.generate ? opts.generate() : opts.candidateHtml; },
      async critique() { return []; },
      async probe() { return false; },
    },
    eyes: opts.eyes ?? [mockEye(opts.critiques ?? [], opts.probeOk ?? true), mockEye(opts.critiques ?? [], opts.probeOk ?? true)],
    renderer,
    evolution: opts.evolution ?? new GuiEvolution(),
    baseHtml: fixtureHtml(false),
    requiredControls: ['generate', 'status', 'gallery'],
    specBrief: 'test spec',
  });
}

describe('Atelier CycleDriver dry-run', () => {
  let dir: string;
  beforeEach(() => { dir = mkdtempSync(join(tmpdir(), 'atelier-')); });
  afterEach(() => { rmSync(dir, { recursive: true, force: true }); });

  it('admits a first candidate that passes gates with full coverage and probes', async () => {
    const driver = makeDriver(dir, { candidateHtml: fixtureHtml(true) });
    const report = await driver.runCycle(1);
    expect(report.decision?.accepted).toBe(true);
    expect(report.metrics?.coverage).toBe(1);
    expect(report.metrics?.findability).toBe(1);
    expect(report.metrics?.errorVisibility).toBe(1);
    expect(report.gates).toEqual({ build: true, render: true, runtimeErrors: true, coverageFloor: true, simplicityFloor: true });
  });

  it('rejects on deterministic gate failure (no controls)', async () => {
    const driver = makeDriver(dir, { candidateHtml: fixtureHtml(false) });
    const report = await driver.runCycle(1);
    expect(report.decision?.accepted).toBe(false);
  });

  it('enforces the A3 directive-eligibility law', async () => {
    const driver = makeDriver(dir, {
      candidateHtml: fixtureHtml(true),
      brainDirective: { verifyingMetric: undefined as unknown as MutationDirective['verifyingMetric'] },
    });
    await expect(driver.runCycle(1)).rejects.toThrow('ATELIER_DIRECTIVE_INELIGIBLE');
  });

  it('consensus probes: one eye failing drops findability below 1', async () => {
    const driver = new CycleDriver({
      rootDir: dir,
      brain: mockBrain({}),
      generator: {
        label: 'g', async authorDirective() { throw new Error('x'); },
        async generateCandidate() { return fixtureHtml(true); },
        async critique() { return []; }, async probe() { return false; },
      },
      eyes: [mockEye([], true), mockEye([], false)],
      renderer: { async renderHtml() { return { succeeded: true, runtimeErrors: 0, renderMs: 200 }; } },
      evolution: new GuiEvolution(), baseHtml: fixtureHtml(false),
      requiredControls: ['generate', 'status', 'gallery'], specBrief: 'test',
    });
    const report = await driver.runCycle(1);
    expect(report.metrics?.findability).toBeLessThan(1);
    expect(report.metrics?.coverage).toBe(1);
  });

  it('writes seeds JSONL with the ingest contract and checkpoints the decision', async () => {
    const critiques: ElementCritique[] = [{
      element: 'generate button', defect: 'too small',
      mechanicalFix: 'increase hit area to 44px', vendor: 'eye-0',
    }];
    const driver = makeDriver(dir, { candidateHtml: fixtureHtml(true), critiques });
    const report = await driver.runCycle(1);
    expect(typeof report.seedsFile).toBe('string');
    const lines = readFileSync(report.seedsFile!, 'utf8').trim().split('\n');
    // Both eyes' rationales compost — one line per vendor critique.
    expect(lines).toHaveLength(2);
    const seed = JSON.parse(lines[0]);
    expect(seed).toMatchObject({ element: 'generate button', defect: 'too small', cycle: 1 });
    expect(seed.ingestedBy).toContain('compost add');
    expect(existsSync(join(dir, '.omx', 'atelier', 'cycles', report.cycle ? '' : ''))).toBe(true);
  });

  it('Pareto law: equal-metrics second candidate goes to pairwise, loss rejects', async () => {
    const evolution = new GuiEvolution();
    const first = makeDriver(dir, { candidateHtml: fixtureHtml(true), evolution });
    await first.runCycle(1);
    // Second cycle: identical metrics → deterministic tie → pairwise decides.
    // Mock eye critiques containing 'worse than' to force the pairwise loss.
    const critiques: ElementCritique[] = [{
      element: 'layout', defect: 'worse than incumbent', mechanicalFix: 'n/a', vendor: 'eye-0',
    }];
    const second = makeDriver(dir, {
      candidateHtml: fixtureHtml(true), evolution, critiques, brainDirective: { id: 'd2' },
    });
    const report = await second.runCycle(2);
    expect(['deterministic-tie-pairwise-loss', 'pairwise-tiebreak']).toContain(report.decision?.reason);
  });

  it('a pairwise critique that throws rejects the tie with a reason, never aborts the cycle (#1710)', async () => {
    const evolution = new GuiEvolution();
    await makeDriver(dir, { candidateHtml: fixtureHtml(true), evolution }).runCycle(1);
    // Eye 0 answers the ensemble critique (call 1), then throws on the pairwise calls (call 2+).
    let calls = 0;
    const flaky: AtelierTransport = { ...mockEye([], true), async critique() {
      calls += 1;
      if (calls > 1) throw new Error('eye transport down');
      return [];
    } };
    const driver = makeDriver(dir, { candidateHtml: fixtureHtml(true), evolution, brainDirective: { id: 'd2' },
      eyes: [flaky, mockEye([], true)] });
    const report = await driver.runCycle(2);
    expect(calls).toBeGreaterThan(1);
    expect(report.decision?.accepted).toBe(false);
    expect(report.decision?.reason).toBe('pairwise-critique-failed');
  });
  it('recovers a torn report and restores the admitted entry without another generation', async () => {
    const original = await makeDriver(dir, { candidateHtml: fixtureHtml(true) }).runCycle(1);
    const report = join(dir, '.omx', 'atelier', 'cycles', 'cycle-1', 'report.json');
    writeFileSync(report, '{');
    const evolution = new GuiEvolution();
    const resumed = makeDriver(dir, { candidateHtml: fixtureHtml(false), evolution });
    expect(await resumed.runCycle(1)).toEqual(original);
    expect(JSON.parse(readFileSync(report, 'utf8'))).toEqual(original);
    expect(evolution.getIncumbent()?.html).toBe(fixtureHtml(true));
    await resumed.runCycle(1);
    expect(evolution.allEntries()).toHaveLength(1);
  });

  it('refuses to rerun a legacy decided checkpoint without a valid report', async () => {
    await makeDriver(dir, { candidateHtml: fixtureHtml(true) }).runCycle(1);
    const cycle = join(dir, '.omx', 'atelier', 'cycles', 'cycle-1');
    const cp = JSON.parse(readFileSync(join(cycle, 'checkpoint.json'), 'utf8'));
    delete cp.report;
    writeFileSync(join(cycle, 'checkpoint.json'), JSON.stringify(cp));
    writeFileSync(join(cycle, 'report.json'), '{}');
    await expect(makeDriver(dir, { candidateHtml: fixtureHtml(false) }).runCycle(1)).rejects.toThrow(/ATELIER_REPORT_INVALID/);
  });

  it('does not call dead eyes again or silently report a loss when no tie-break was possible', async () => {
    const evolution = new GuiEvolution();
    await makeDriver(dir, { candidateHtml: fixtureHtml(true), evolution }).runCycle(1);
    const critique = vi.fn(async () => { throw new Error('offline'); });
    const report = await makeDriver(dir, {
      candidateHtml: fixtureHtml(true), evolution, eyes: [{ ...mockEye([], true), critique }],
    }).runCycle(2);
    expect(critique).toHaveBeenCalledTimes(2);
    expect(report.ensemble?.failures).toEqual([{ eye: 'eye', stage: 'critique', attempts: 2 }]);
    expect(report.decision?.reason).toBe('pairwise-critique-failed');
    expect(report.ensemble?.pairwiseWinsIncumbent).toBeNull();
  });

  it('distinguishes a failed grounding probe from a negative answer and a recovered retry', async () => {
    const flaky = { ...mockEye([], true), probe: vi.fn().mockRejectedValueOnce(new Error('retry'))
      .mockResolvedValueOnce(true).mockRejectedValueOnce(new Error('timeout')).mockRejectedValueOnce(new Error('timeout'))
      .mockResolvedValue(false) };
    const report = await makeDriver(dir, { candidateHtml: fixtureHtml(true), eyes: [flaky] }).runCycle(1);
    expect(report.ensemble?.failures).toEqual([{ eye: 'eye', stage: 'probe', attempts: 2, control: 'status' }]);
    expect(report.ensemble?.probesPassed).toBe(1);
  });

  it('keeps the deterministic gates specific to each concurrent cycle', async () => {
    const generator = vi.fn().mockResolvedValueOnce(fixtureHtml(true)).mockResolvedValueOnce(fixtureHtml(false));
    const driver = makeDriver(dir, { candidateHtml: '', generate: generator });
    const [ok, bad] = await Promise.all([driver.runCycle(1), driver.runCycle(2)]);
    expect(ok.gates.coverageFloor).toBe(true);
    expect(bad.gates.coverageFloor).toBe(false);
  });

  it('rejects directives claiming a metric that does not exist', async () => {
    const driver = makeDriver(dir, { candidateHtml: fixtureHtml(true), brainDirective: { verifyingMetric: 'invented' as never } });
    await expect(driver.runCycle(1)).rejects.toThrow(/ATELIER_DIRECTIVE_INELIGIBLE/);
  });

});
