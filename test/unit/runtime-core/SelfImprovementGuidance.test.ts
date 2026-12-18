import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, it, vi } from 'vitest';
import type { LLMClient } from '../../../src/llm/LLMClient.js';
import { Status } from '../../../src/types/status.js';

it('carries an SVG lesson across runtimes without changing a garden budget task', async () => {
  const home = await mkdtemp(join(tmpdir(), 'sinter-guidance-'));
  vi.stubEnv('HOME', home);
  vi.stubEnv('LIMINAL_HARNESS_MEMORY_DISK', '1');
  try {
    const llm = { getConfig: () => ({ model: 'test' }) } as LLMClient;
    const garden = { llm, description: 'Fix the garden budget regression in src/autonomy/AutonomousGardener.ts' };
    const { LLMModeSelfImprovementRuntime } = await import('../../../src/runtime-core/SelfImprovementRuntime.js');
    const baseline = new LLMModeSelfImprovementRuntime().prepare(garden);
    const { recordSelfImproveOutcome } = await import('../../../src/harness/SelfImproveCompoundLoop.js');
    const { harnessMemory } = await import('../../../src/harness/HarnessMemory.js');

    const error = 'Whitespace changes descriptor values';
    const outcome = await recordSelfImproveOutcome(
      { status: Status.FAILED, stepCount: 1, lastPlanError: error, toolsUsed: [] },
      { taskId: 'attempt-1', model: 'test', description: 'Fix the SVG descriptor regression' },
    );
    await harnessMemory.shutdown();
    expect(outcome.adaptationIds).toHaveLength(1);

    const carried = '- [adaptation:prior] Review SVG output before release';
    const second = await recordSelfImproveOutcome(
      { status: Status.FAILED, stepCount: 1, lastPlanError: 'Missing closing element', toolsUsed: [] },
      { taskId: 'attempt-2', model: 'test', description: carried + '\nFix HTML formatting' },
    );
    await harnessMemory.shutdown();
    expect(second.adaptationIds).toHaveLength(1);

    // Drop the writer's singleton so the new runtime must load the persisted lesson.
    vi.resetModules();
    const { LLMModeSelfImprovementRuntime: FreshRuntime } = await import('../../../src/runtime-core/SelfImprovementRuntime.js');
    const runtime = new FreshRuntime();
    const related = runtime.prepare({ llm, description: 'Normalize whitespace in svg paths' });
    expect(related.injectedAdaptationIds).toEqual(outcome.adaptationIds);
    expect(related.task.description).toContain(error);

    const otherMedium = runtime.prepare({ llm, description: 'Normalize whitespace in HTML' });
    expect(otherMedium.injectedAdaptationIds).toEqual(second.adaptationIds);

    const replayed = runtime.prepare({ llm, description: carried + '\n' + garden.description });
    expect(replayed.injectedAdaptationIds).toEqual(['prior']);
    expect(replayed.task.expansionBudget).toBe(baseline.task.expansionBudget);

    const unrelated = runtime.prepare(garden);
    expect(unrelated.injectedAdaptationIds).toEqual([]);
    expect(unrelated.composedDescription).toBe(garden.description);
    expect(unrelated.task.description).toBe(baseline.task.description);
    expect(unrelated.task.expansionBudget).toBe(baseline.task.expansionBudget);
    expect(unrelated.maxSteps).toBe(baseline.maxSteps);
    expect(unrelated.recursiveContract.budgets).toEqual(baseline.recursiveContract.budgets);
  } finally {
    vi.unstubAllEnvs();
    await rm(home, { recursive: true, force: true });
  }
});
