/**
 * #1652: the 4096 output-token default is one helper, defaultOutputCeiling,
 * which returns the model's documented ceiling when known. An explicit setting
 * always wins.
 */
import { describe, it, expect, afterEach, beforeEach, vi } from 'vitest';
import { tmpdir } from 'node:os';
import path from 'node:path';
import type { ProviderConfig, ProviderRequest } from '../../../src/llm/ProviderTypes.js';
import { AnthropicProvider, anthropicWireMaxTokens } from '../../../src/llm/providers/AnthropicProvider.js';
import { CapabilityRegistry, defaultOutputCeiling } from '../../../src/llm/CapabilityRegistry.js';
import { TOKEN_LIMIT_DEFAULT } from '../../../src/constants/limits.js';
import { _resetConfigCache, getHarnessProviderConfig } from '../../../src/harness/MultiProviderConfig.js';

const GLM_CEILING = 131_072;

describe('defaultOutputCeiling', () => {
  it('returns the documented ceiling for a known model', () => {
    expect(defaultOutputCeiling('glm-5.3')).toBe(GLM_CEILING);
    expect(defaultOutputCeiling('glm-5.3')).toBe(CapabilityRegistry.getCapabilities('glm-5.3').maxOutputTokens);
    expect(defaultOutputCeiling('inkling-2-mini')).toBe(CapabilityRegistry.getCapabilities('inkling-2-mini').maxOutputTokens);
  });

  it('returns 4096 for an unknown or empty model', () => {
    expect(TOKEN_LIMIT_DEFAULT).toBe(4096);
    expect(defaultOutputCeiling('mystery-model')).toBe(4096);
    expect(defaultOutputCeiling('')).toBe(4096);
    expect(defaultOutputCeiling(undefined)).toBe(4096);
  });
});

describe('defaultOutputCeiling at every call site', () => {
  const root = path.join(tmpdir(), `default-output-ceiling-${process.pid}`);
  beforeEach(() => {
    process.env.SINTER_LIMINAL_RUNTIME_ROOT = root;
  });
  afterEach(() => {
    vi.unstubAllGlobals();
    delete process.env.SINTER_LIMINAL_RUNTIME_ROOT;
  });

  const provider = (model: string, maxTokens?: number): ProviderConfig => ({
    baseUrl: 'https://zai.example.test/api/anthropic', model, apiKey: 'test-key',
    temperature: 0.5, timeout: 5000, ...(maxTokens === undefined ? {} : { maxTokens }),
  });
  const sentMaxTokens = async (cfg: ProviderConfig): Promise<number> => {
    const fetchSpy = vi.fn(async () => new Response('{}', { status: 500 }));
    vi.stubGlobal('fetch', fetchSpy);
    const req = { systemPrompt: '', userPrompt: 'draw', thinking: { enabled: false } } as ProviderRequest;
    await new AnthropicProvider(cfg).generate(req);
    const body = fetchSpy.mock.calls
      .map((call) => (call[1] as RequestInit | undefined)?.body)
      .find((value) => typeof value === 'string' && value.includes('max_tokens'));
    return (JSON.parse(String(body)) as { max_tokens: number }).max_tokens;
  };

  it('AnthropicProvider: a known model gets its ceiling when nothing is configured', async () => {
    expect(await sentMaxTokens(provider('glm-5.3'))).toBe(GLM_CEILING);
  });

  it('AnthropicProvider: an unknown model gets 4096', async () => {
    expect(await sentMaxTokens(provider('mystery-model'))).toBe(4096);
  });

  it('AnthropicProvider: an explicit maxTokens is never overridden', async () => {
    // GLM 5.3 thinks unasked, so its wire cap is always the ceiling; an unknown model shows the explicit budget survives.
    expect(await sentMaxTokens(provider('mystery-model', 777))).toBe(777);
  });

  it('anthropicWireMaxTokens: an invalid answer budget falls back to the model ceiling', () => {
    expect(anthropicWireMaxTokens(Number.NaN, 0, undefined, undefined, 'glm-5.3')).toBe(GLM_CEILING);
    expect(anthropicWireMaxTokens(Number.NaN, 0, undefined, undefined, 'mystery-model')).toBe(4096);
  });

  it('anthropicWireMaxTokens: an explicit answer budget is never overridden', () => {
    expect(anthropicWireMaxTokens(500, 8_000, undefined, undefined, 'glm-5.3')).toBe(8_500);
  });

  const harnessEnv = {
    LIMINAL_HARNESS_BASE_URL: 'http://harness.example.test/v1',
    LIMINAL_HARNESS_MODEL: 'glm-5.3',
    LIMINAL_HARNESS_API_KEY: 'harness-key',
  };
  const saved = Object.fromEntries(Object.keys(harnessEnv).map((k) => [k, process.env[k]]));

  afterEach(() => {
    for (const [key, value] of Object.entries(saved)) {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
    delete process.env.LIMINAL_HARNESS_MAX_TOKENS;
    _resetConfigCache();
  });

  it('getHarnessProviderConfig: a known model gets its ceiling when no override is set', () => {
    Object.assign(process.env, harnessEnv);
    delete process.env.LIMINAL_HARNESS_MAX_TOKENS;
    expect(getHarnessProviderConfig()?.maxTokens).toBe(GLM_CEILING);
  });

  it('getHarnessProviderConfig: LIMINAL_HARNESS_MAX_TOKENS still wins', () => {
    Object.assign(process.env, harnessEnv, { LIMINAL_HARNESS_MAX_TOKENS: '777' });
    expect(getHarnessProviderConfig()?.maxTokens).toBe(777);
  });
});
