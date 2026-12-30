import { describe, expect, it, vi } from 'vitest';

import { getSinterFS } from '../../../src/tui-bridge/service/LazyServices.js';
import type { TuiBridgeService } from '../../../src/tui-bridge/TuiBridgeService.js';

const warn = vi.hoisted(() => vi.fn());
vi.mock('../../../src/utils/Logger.js', () => ({
  Logger: { debug: vi.fn(), info: vi.fn(), warn, error: vi.fn() },
}));
vi.mock('../../../src/fs/projectRoot.js', async (importOriginal) => ({
  ...await importOriginal<typeof import('../../../src/fs/projectRoot.js')>(),
  resolveSinterProjectRoot: () => { throw new Error('EACCES: /proj/.sinter'); },
}));

describe('getSinterFS', () => {
  it('warns once with the cause and records why sessions are memory-only', () => {
    const host = { sinterFs: null, memoryOnlyNotice: null } as unknown as TuiBridgeService;

    expect(getSinterFS(host)).toBeNull();
    expect(getSinterFS(host)).toBeNull();

    expect(warn).toHaveBeenCalledTimes(1);
    expect(warn.mock.calls.flat().join(' ')).toContain('memory-only and will not survive exit: EACCES: /proj/.sinter');
    expect(host.memoryOnlyNotice).toBe('EACCES: /proj/.sinter');
  });
});
