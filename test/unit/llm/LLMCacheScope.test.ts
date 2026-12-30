import { afterEach, describe, expect, it, vi } from 'vitest';

import { LLMClient } from '../../../src/llm/LLMClient.js';

// A-18: the in-memory LLM cache key must cover every request setting that
// changes the response, not only provider/model/jsonMode/maxTokens.

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllEnvs();
});

function stubClient(temperature: number) {
  const client = new LLMClient({ provider: 'lmstudio', model: 'primary-model', temperature } as never);
  const internal = client as unknown as Record<string, unknown>;
  const provider = {
    name: 'lmstudio',
    getModel: () => 'primary-model',
    getConfig: () => ({ baseUrl: 'http://localhost:1234/v1', model: 'primary-model' }),
    generate: vi.fn(async () => ({ isErr: () => false, value: { success: true, content: 'ok' } })),
  };
  internal.resolveModel = vi.fn(async () => 'primary-model');
  internal.syncResolvedModel = vi.fn();
  internal.detectProvider = vi.fn(() => 'lmstudio');
  internal.getProvider = vi.fn(async () => provider);
  internal.getFallbackProviders = vi.fn(() => []);
  return { client, provider };
}

function setTemperature(client: LLMClient, temperature: number) {
  (client as unknown as { config: { temperature?: number } }).config.temperature = temperature;
}

describe('llm cache key covers temperature and thinking', () => {
  it('serves a repeated call at the same settings from cache', async () => {
    const { client, provider } = stubClient(0.2);

    const first = await client.generate('sys', 'user', undefined, false);
    const second = await client.generate('sys', 'user', undefined, false);

    expect(first.fromCache).not.toBe(true);
    expect(second.fromCache).toBe(true);
    expect(provider.generate).toHaveBeenCalledTimes(1);
  });

  it('does not serve a cached answer across a different temperature', async () => {
    const { client, provider } = stubClient(0.2);

    await client.generate('sys', 'user', undefined, false);
    setTemperature(client, 0.9);
    const other = await client.generate('sys', 'user', undefined, false);

    expect(other.fromCache).not.toBe(true);
    expect(provider.generate).toHaveBeenCalledTimes(2);
  });

  it('does not serve a cached answer across a different thinking effort', async () => {
    const { client, provider } = stubClient(0.2);

    await client.generate('sys', 'user', undefined, false, undefined, { thinking: { effort: 'low' } as never });
    const other = await client.generate('sys', 'user', undefined, false, undefined, { thinking: { effort: 'high' } as never });

    expect(other.fromCache).not.toBe(true);
    expect(provider.generate).toHaveBeenCalledTimes(2);
  });
});
