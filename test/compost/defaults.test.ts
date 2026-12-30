import { describe, it, expect } from 'vitest';
/**
 * Tests for Compost Mill default configuration.
 */

import { DEFAULT_CONFIG, mergeConfig } from '../../src/compost/defaults.js';

describe('DEFAULT_CONFIG', () => {
  it('has exactly the documented fields', () => {
    expect(Object.keys(DEFAULT_CONFIG).sort()).toEqual([
      'digestDayOfWeek', 'digestDir', 'digestSchedule', 'heapDir', 'intakeFilter', 'lirBatchSize', 'lirEnabled',
      'lirMaxSymbolsPerFile', 'lirSummaryBudget', 'llm', 'maxHeapSizeBytes', 'maxSeedsPerDigest',
      'nuggetRetentionDays', 'seedDir', 'seedPromotionThreshold', 'soupCycleIntervalMs', 'soupEnabled',
      'soupMaxStepsPerCycle', 'soupPopulationSize', 'soupSeedPromotionThreshold',
    ]);
    expect(DEFAULT_CONFIG.digestDir).toBe('compost/digest/');
    expect(DEFAULT_CONFIG.seedDir).toBe('compost/seeds/');
    expect(DEFAULT_CONFIG.soupMaxStepsPerCycle).toBe(50);
  });

  it('has correct default values', () => {
    expect(DEFAULT_CONFIG.heapDir).toBe('compost/heap/');
    expect(DEFAULT_CONFIG.maxHeapSizeBytes).toBe(50 * 1024 * 1024);
    expect(DEFAULT_CONFIG.digestSchedule).toBe('weekly');
    expect(DEFAULT_CONFIG.digestDayOfWeek).toBe(0);
    expect(DEFAULT_CONFIG.soupEnabled).toBe(true);
    expect(DEFAULT_CONFIG.soupPopulationSize).toBe(20);
    expect(DEFAULT_CONFIG.soupSeedPromotionThreshold).toBe(0.7);
    expect(DEFAULT_CONFIG.soupCycleIntervalMs).toBe(60000);
    expect(DEFAULT_CONFIG.seedPromotionThreshold).toBe(0.4);
    expect(DEFAULT_CONFIG.maxSeedsPerDigest).toBe(20);
    expect(DEFAULT_CONFIG.nuggetRetentionDays).toBe(90);
  });

  it('has correct LLM defaults', () => {
    expect(DEFAULT_CONFIG.llm.baseUrl).toBe('http://localhost:1234/v1');
    expect(DEFAULT_CONFIG.llm.model).toBe('auto');
    expect(DEFAULT_CONFIG.llm.timeoutMs).toBe(30000);
  });
});

describe('mergeConfig()', () => {
  it('returns defaults when no user config provided', () => {
    const config = mergeConfig();
    expect(config.heapDir).toBe(DEFAULT_CONFIG.heapDir);
  });

  it('deep-merges user config over defaults', () => {
    const config = mergeConfig({
      heapDir: 'custom/heap/',
      maxHeapSizeBytes: 100,
    });
    expect(config.heapDir).toBe('custom/heap/');
    expect(config.maxHeapSizeBytes).toBe(100);
    expect(config.digestDir).toBe(DEFAULT_CONFIG.digestDir); // untouched
  });

  it('deep-merges LLM config', () => {
    const config = mergeConfig({
      llm: {
        model: 'gpt-4o',
      },
    });
    expect(config.llm.model).toBe('gpt-4o');
    expect(config.llm.baseUrl).toBe(DEFAULT_CONFIG.llm.baseUrl); // untouched
  });

  it('does not mutate defaults', () => {
    const originalHeapDir = DEFAULT_CONFIG.heapDir;
    const originalModel = DEFAULT_CONFIG.llm.model;
    mergeConfig({ heapDir: 'mutated/', llm: { model: 'gpt-4o' } });
    expect(DEFAULT_CONFIG.heapDir).toBe(originalHeapDir);
    expect(DEFAULT_CONFIG.llm.model).toBe(originalModel);
  });

  it('handles undefined gracefully', () => {
    const config = mergeConfig(undefined);
    expect(config).toEqual(DEFAULT_CONFIG);
  });
});
