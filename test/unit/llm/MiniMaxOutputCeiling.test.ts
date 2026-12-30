import { describe, expect, it, vi, afterEach } from 'vitest';
import { MiniMaxProvider } from '../../../src/llm/providers/MiniMaxProvider.js';
import { defaultOutputCeiling } from '../../../src/llm/CapabilityRegistry.js';
import { TOKEN_LIMIT_DEFAULT } from '../../../src/constants/limits.js';
import type { ProviderConfig } from '../../../src/llm/ProviderTypes.js';

/**
 * Regression tests for #2088: when neither the request nor the config sets
 * maxTokens, the provider used to hardcode 4096 regardless of the model's real
 * output ceiling, silently truncating long generations. The fix defers to
 * defaultOutputCeiling(model). These tests pin the whole precedence chain as a
 * property: for every model, an unset maxTokens must resolve to exactly the
 * model's ceiling — never a stale constant.
 */
describe('MiniMaxProvider output ceiling precedence (#2088)', () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  const MODELS = ['MiniMax-M3', 'minimax-m3-latest', 'glm-5.3', 'unknown-model-xyz'];

  for (const model of MODELS) {
    it(`falls back to the model ceiling when request and config omit maxTokens (${model})`, async () => {
      const config: ProviderConfig = { baseUrl: 'https://api.minimaxi.com/v1', model, apiKey: 'k' };
      const provider = new MiniMaxProvider(config);
      let capturedBody: Record<string, unknown> | null = null;
      global.fetch = vi.fn().mockImplementation(async (_url: string, init?: { body?: string }) => {
        capturedBody = JSON.parse(init?.body ?? '{}') as Record<string, unknown>;
        return {
          ok: true,
          json: () =>
            Promise.resolve({
              choices: [{ message: { content: 'ok' } }],
              model,
              usage: { prompt_tokens: 1, completion_tokens: 1 },
            }),
        };
      });

      const result = await provider.generate({ systemPrompt: 's', userPrompt: 'u' });
      expect(result.isOk()).toBe(true);
      const expected = defaultOutputCeiling(model);
      // The pre-#2088 code sent the constant 4096 here.
      expect(Number.isFinite(expected)).toBe(true);
      expect(capturedBody?.max_tokens).toBe(expected);
    });
  }

  it('a registry ceiling above 4096 is honored, not truncated to the old constant', () => {
    // glm-5.3 declares maxOutputTokens 131072; the old hardcode sent 4096.
    expect(defaultOutputCeiling('glm-5.3')).toBe(131072);
    expect(defaultOutputCeiling('glm-5.3')).not.toBe(4096);
  });

  it('an unknown model falls back to the shared default, not 4096', () => {
    expect(defaultOutputCeiling('unknown-model-xyz')).toBe(TOKEN_LIMIT_DEFAULT);
  });

  it('request maxTokens still wins over the model ceiling', async () => {
    const config: ProviderConfig = { baseUrl: 'https://api.minimaxi.com/v1', model: 'glm-5.3', apiKey: 'k' };
    const provider = new MiniMaxProvider(config);
    let capturedBody: Record<string, unknown> | null = null;
    global.fetch = vi.fn().mockImplementation(async (_url: string, init?: { body?: string }) => {
      capturedBody = JSON.parse(init?.body ?? '{}') as Record<string, unknown>;
      return {
        ok: true,
        json: () =>
          Promise.resolve({
            choices: [{ message: { content: 'ok' } }],
            model: 'glm-5.3',
            usage: { prompt_tokens: 1, completion_tokens: 1 },
          }),
      };
    });

    await provider.generate({ systemPrompt: 's', userPrompt: 'u', maxTokens: 512 });
    expect(capturedBody!.max_tokens).toBe(512);
  });
});
