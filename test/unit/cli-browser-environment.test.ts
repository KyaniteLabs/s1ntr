import { rmSync } from 'node:fs';
import { afterEach, expect, it, vi } from 'vitest';
import { fakeProviderEnv } from '../helpers/fakeProviderServer.js';
import { isolatedCliEnv } from '../helpers/isolatedCli.js';

afterEach(() => vi.unstubAllEnvs());

it.each([
  ['true', 'true', 'true'],
  ['true', undefined, undefined],
  ['true', '1', undefined],
  [undefined, 'true', undefined],
])('forwards only explicit container CI browser configuration (%s, %s)', (ci, optOut, expected) => {
  vi.stubEnv('CI', ci);
  vi.stubEnv('LIMINAL_DISABLE_SANDBOX', optOut);
  vi.stubEnv('LIMINAL_UNRELATED_SETTING', 'owner');
  const { home, env } = isolatedCliEnv();
  try {
    const fake = fakeProviderEnv({ baseUrl: 'http://127.0.0.1:1234/v1' }, { home, stateRoot: home });
    for (const child of [fake, env]) {
      expect(child.LIMINAL_DISABLE_SANDBOX).toBe(expected);
      expect(child.LIMINAL_UNRELATED_SETTING).toBeUndefined();
    }
  } finally {
    rmSync(home, { recursive: true, force: true });
  }
});
