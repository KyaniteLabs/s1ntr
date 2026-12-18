import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterAll, expect, it } from 'vitest';
import { resolvePipelineRoster } from '../../../scripts/rotation/wave4-full-pipeline-dogfood.mjs';
import { checkSolAdversarialReceipt } from '../../../scripts/rotation/wave3-sol-adversarial-gate.mjs';
import { runComorbidityBattery } from '../../../scripts/rotation/wave3-comorbidity-battery.mjs';
import { assertRunMode, buildWave2Plan, loadWaveSeatMap } from '../../../scripts/rotation/wave2-run.mjs';

const root = mkdtempSync(path.join(tmpdir(), 'sinter-wave3-'));
const waves = path.join(root, 'docs', 'agents', 'waves');
mkdirSync(waves, { recursive: true });
afterAll(() => rmSync(root, { recursive: true, force: true }));

it('reports missing policy and reviewer receipt without borrowing project files', () => {
  expect(checkSolAdversarialReceipt(root).lawPresent).toBe(false);
  expect(checkSolAdversarialReceipt(root)).toMatchObject({ present: false, ok: false, verdict: null });
});

it('can dry-resolve a provisional plan without counting it as readiness', () => {
  const file = path.join(waves, 'tour-seat-live-freeze.json');
  writeFileSync(file, JSON.stringify({
    offlineOnly: true,
    wave3: { harness: 'K3', generator: 'Grok', evaluator: 'GeminiPro', chat: 'Sol' },
    brains: {
      K3: { model: 'kimi-k3' }, Grok: { model: 'grok-4.6' },
      GeminiPro: { model: 'gemini-3.1-pro-low' }, Sol: { model: 'gpt-5.6-sol' },
    },
  }));
  const { seats, freeze } = loadWaveSeatMap(file, 3);
  expect(runComorbidityBattery(root).hardFails).toContain('C8_wave3_evaluator_gemini_pro');
  const plan = buildWave2Plan({ seats, brains: freeze.brains, root, wave: '3' });
  expect(plan).toHaveLength(4);
  expect(plan.find(step => step.seat === 'evaluator')).toMatchObject({ brain: 'GeminiPro', model: 'gemini-3.1-pro-low' });
  expect(freeze.offlineOnly).toBe(true);
  expect(resolvePipelineRoster(freeze, 3, false).seats).toEqual(seats);
  expect(() => resolvePipelineRoster(freeze, 3, true)).toThrow(/offline-only/);
});

it('rejects execution of provisional plans before any provider access', () => {
  expect(() => assertRunMode({ offlineOnly: true }, false)).toThrow(/offline-only/);
  expect(() => assertRunMode({ offlineOnly: true }, true)).not.toThrow();
  expect(() => assertRunMode({}, false)).not.toThrow();
});

it('fails the evaluator probe on an incomplete map, an unknown seat or a different evaluator', () => {
  for (const wave3 of [
    { evaluator: 'GeminiPro' },
    { harness: 'K3', generator: 'Unknown', evaluator: 'GeminiPro', chat: 'Sol' },
    { harness: 'K3', generator: 'Grok', evaluator: 'GLM', chat: 'Sol' },
  ]) {
    writeFileSync(path.join(waves, 'tour-seat-live-freeze.json'), JSON.stringify({ wave3 }));
    const result = runComorbidityBattery(root);
    expect(result.hardFails).toContain('C8_wave3_evaluator_gemini_pro');
    expect(result.softFails).toContain('C5_sol_adversarial_surface');
  }
});
