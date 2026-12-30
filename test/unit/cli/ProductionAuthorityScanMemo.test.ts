import { describe, expect, it, vi } from 'vitest';

// A-07: the reachable-graph authority scan (~0.1-0.2 s) runs once per process, not once per Create.

const scan = vi.hoisted(() => ({ count: 0, failNext: false }));

vi.mock('../../../src/runtime-core/ProductionAuthorityScanner.js', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../../src/runtime-core/ProductionAuthorityScanner.js')>();
  return {
    ...actual,
    scanProductionEntrypointAuthorityLocators: vi.fn(async (root: string, entries: readonly string[]) => {
      scan.count += 1;
      if (scan.failNext) {
        scan.failNext = false;
        throw new Error('transient read failure');
      }
      return actual.scanProductionEntrypointAuthorityLocators(root, entries);
    }),
  };
});

import { assertProductionEntrypointAuthority } from '../../../src/cli/LiminalProductionGenerate.js';

describe('production entrypoint authority scan', () => {
  it('scans the package root once per process', async () => {
    const before = scan.count;

    await assertProductionEntrypointAuthority();
    await assertProductionEntrypointAuthority();
    await assertProductionEntrypointAuthority();

    expect(scan.count).toBe(before + 1);
  });

  it('scans again after a failed scan instead of replaying the failure', async () => {
    // A fresh module instance: the first test already filled the per-process cache.
    vi.resetModules();
    const { assertProductionEntrypointAuthority } = await import('../../../src/cli/LiminalProductionGenerate.js');
    const before = scan.count;
    scan.failNext = true;

    await expect(assertProductionEntrypointAuthority()).rejects.toThrow('transient read failure');
    await expect(assertProductionEntrypointAuthority()).resolves.toBeUndefined();

    expect(scan.count).toBe(before + 2);
  });
});
