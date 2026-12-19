/**
 * Hybrid dispatch — the LLMClient override mechanism. A role:'generator' client
 * built inside runWithGeneratorOverride is redirected to the local endpoint;
 * everything else is untouched. These pin the bounded, opt-in safety properties.
 */
import { describe, it, expect, vi } from 'vitest';
import { LLMClient } from '../../../src/llm/LLMClient.js';
import { runWithGeneratorOverride, getActiveGeneratorOverride } from '../../../src/llm/generatorOverrideContext.js';

const LOCAL = { baseUrl: 'http://localhost:11434/v1', model: 'gemma3:4b' };

describe('generator endpoint override (hybrid dispatch)', () => {
  it('redirects a role:generator client to the local override inside the context', () => {
    runWithGeneratorOverride(LOCAL, () => {
      const c = new LLMClient({ role: 'generator' });
      expect(c.getConfig().baseUrl).toBe(LOCAL.baseUrl);
      expect(c.getConfig().model).toBe(LOCAL.model);
    });
  });

  it('does NOT affect a role:generator client built outside the context', () => {
    const c = new LLMClient({ role: 'generator' });
    expect(c.getConfig().baseUrl).not.toBe(LOCAL.baseUrl);
  });

  it('does NOT redirect non-generator roles even inside the context', () => {
    runWithGeneratorOverride(LOCAL, () => {
      const c = new LLMClient({ role: 'evaluator' });
      expect(c.getConfig().baseUrl).not.toBe(LOCAL.baseUrl);
    });
  });

  it('overrides an explicit baseUrl too — real generators build with an explicit endpoint', () => {
    // TierBasedGenerator/P5GeneratorLLM construct `new LLMClient({ baseUrl, model,
    // role:'generator' })` from getEffectiveConfig. The override must still win, or
    // those generators bypass hybrid routing entirely (the real-execution bug).
    runWithGeneratorOverride(LOCAL, () => {
      const c = new LLMClient({ role: 'generator', baseUrl: 'https://api.z.ai/api/anthropic', model: 'glm-5v-turbo', apiKey: 'x' });
      expect(c.getConfig().baseUrl).toBe(LOCAL.baseUrl);
      expect(c.getConfig().model).toBe(LOCAL.model);
    });
  });

  it('still does not override a non-generator role with explicit config', () => {
    runWithGeneratorOverride(LOCAL, () => {
      const c = new LLMClient({ role: 'evaluator', baseUrl: 'https://api.z.ai/api/anthropic', model: 'glm-5v-turbo' });
      expect(c.getConfig().baseUrl).toBe('https://api.z.ai/api/anthropic');
    });
  });

  it.each(['generator', 'evaluator'] as const)('locks the %s endpoint and disables fallbacks for an exact-model run', role => {
    vi.stubEnv('SINTER_EXPLICIT_TRANSPORT_ONLY', 'true');
    try {
      runWithGeneratorOverride(LOCAL, () => {
        const model = 'deepseek/deepseek-v4.1-flash-1214';
        const baseUrl = 'https://api.kilo.ai/api/gateway';
        const client = new LLMClient({ role, baseUrl, model });
        expect(client.getConfig()).toMatchObject({ baseUrl, model });
        expect(client['getFallbackProviders']()).toEqual([]);
      });
    } finally {
      vi.unstubAllEnvs();
    }
  });

  it('treats a null override as a no-op', () => {
    runWithGeneratorOverride(null, () => {
      expect(getActiveGeneratorOverride()).toBeUndefined();
      const c = new LLMClient({ role: 'generator' });
      expect(c.getConfig().baseUrl).not.toBe(LOCAL.baseUrl);
    });
  });

  it('does not leak the override outside the scoped callback', () => {
    runWithGeneratorOverride(LOCAL, () => undefined);
    expect(getActiveGeneratorOverride()).toBeUndefined();
  });
});
