import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { getEffectiveConfig } from '../../../src/config/ConfigLoader.js';
import { readRuntimeEnv } from '../../../src/config/ProviderRuntime.js';
import { resolveThinkingConfig } from '../../../src/config/RoleConfig.js';

describe('config reliability', () => {
  afterEach(() => vi.unstubAllEnvs());

  it('rejects an unknown LLM_THINKING_EFFORT instead of silently switching thinking off', () => {
    vi.stubEnv('SINTER_LLM_THINKING_EFFORT', 'hgh');

    expect(() => resolveThinkingConfig({ enabled: true, effort: 'high' }))
      .toThrow(/THINKING_EFFORT_INVALID: SINTER_LLM_THINKING_EFFORT='hgh'.*low\|medium\|high\|xhigh\|max/);
  });

  it('treats a blank SINTER_* value as absent so it cannot mask the LIMINAL_ key', () => {
    expect(readRuntimeEnv({ SINTER_LLM_API_KEY: '   ', LIMINAL_LLM_API_KEY: 'liminal-key' }, 'LLM_API_KEY'))
      .toBe('liminal-key');
    expect(readRuntimeEnv({ SINTER_LLM_API_KEY: '', LLM_API_KEY: 'plain-key' }, 'LLM_API_KEY'))
      .toBe('plain-key');
    expect(readRuntimeEnv({ SINTER_LLM_API_KEY: 'scoped-key', LIMINAL_LLM_API_KEY: 'liminal-key' }, 'LLM_API_KEY'))
      .toBe('scoped-key');
  });

  describe('a corrupt user config', () => {
    let dir: string;
    let configPath: string;

    const corruptConfig = () => {
      dir = mkdtempSync(path.join(tmpdir(), 'sinter-config-'));
      configPath = path.join(dir, 'config.json');
      writeFileSync(configPath, '{"defaultProvider": "openai"');
    };

    afterEach(() => {
      if (dir) rmSync(dir, { recursive: true, force: true });
    });

    it('stops the run with USER_CONFIG_INVALID naming the path', async () => {
      corruptConfig();

      await expect(getEffectiveConfig(configPath)).rejects.toThrow(`USER_CONFIG_INVALID: ${configPath}: `);
    });

    it('is skipped when LLM_PROVIDER overrides the provider', async () => {
      corruptConfig();
      vi.stubEnv('SINTER_LLM_PROVIDER', 'anthropic');

      const config = await getEffectiveConfig(configPath);

      expect(config.provider).toBe('anthropic');
    });

    it('is not confused with a missing config, which still falls back to defaults', async () => {
      corruptConfig();

      await expect(getEffectiveConfig(path.join(dir, 'missing.json'))).resolves.toMatchObject({ provider: expect.any(String) });
    });
  });
});
