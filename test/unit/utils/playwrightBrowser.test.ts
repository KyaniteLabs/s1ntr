import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  acquirePlaywrightChromium,
  closeSharedPlaywrightBrowsers,
  shouldPoolPlaywrightBrowser,
} from '../../../src/utils/playwrightBrowser.js';

describe('playwrightBrowser shared pool', () => {
  const savedForce = process.env.LIMINAL_FORCE_BROWSER_POOL;
  const savedDisable = process.env.LIMINAL_DISABLE_BROWSER_POOL;

  beforeEach(async () => {
    await closeSharedPlaywrightBrowsers();
    delete process.env.LIMINAL_FORCE_BROWSER_POOL;
    delete process.env.LIMINAL_DISABLE_BROWSER_POOL;
  });

  afterEach(async () => {
    vi.useRealTimers();
    await closeSharedPlaywrightBrowsers();
    if (savedForce === undefined) delete process.env.LIMINAL_FORCE_BROWSER_POOL;
    else process.env.LIMINAL_FORCE_BROWSER_POOL = savedForce;
    if (savedDisable === undefined) delete process.env.LIMINAL_DISABLE_BROWSER_POOL;
    else process.env.LIMINAL_DISABLE_BROWSER_POOL = savedDisable;
  });

  it('bypasses pooling under Vitest by default and enables pooling in non-test environments', () => {
    expect(shouldPoolPlaywrightBrowser({ VITEST: 'true' })).toBe(false);
    expect(shouldPoolPlaywrightBrowser({ NODE_ENV: 'test' })).toBe(false);
    expect(shouldPoolPlaywrightBrowser({ NODE_ENV: 'production' })).toBe(true);
    expect(shouldPoolPlaywrightBrowser({ NODE_ENV: 'production', LIMINAL_DISABLE_BROWSER_POOL: '1' })).toBe(false);
    expect(shouldPoolPlaywrightBrowser({ VITEST: 'true', LIMINAL_FORCE_BROWSER_POOL: '1' })).toBe(true);
  });

  it('reuses a single Chromium launch across concurrent and back-to-back captures and expires on idle', async () => {
    vi.useFakeTimers();
    process.env.LIMINAL_FORCE_BROWSER_POOL = '1';
    let connected = true;
    const close = vi.fn().mockImplementation(async () => { connected = false; });
    const fakeBrowser = {
      newPage: vi.fn(),
      close,
      isConnected: () => connected,
    };
    const launch = vi.fn().mockResolvedValue(fakeBrowser);
    const chromium = { launch } as unknown as Parameters<typeof acquirePlaywrightChromium>[0];

    const [leaseA, leaseB] = await Promise.all([
      acquirePlaywrightChromium(chromium, { executablePath: '/bin/chromium', headless: true }, 5_000),
      acquirePlaywrightChromium(chromium, { executablePath: '/bin/chromium', headless: true }, 5_000),
    ]);

    expect(launch).toHaveBeenCalledOnce();
    expect(leaseA.pooled).toBe(true);
    expect(leaseB.browser).toBe(leaseA.browser);

    await leaseA.release();
    await vi.advanceTimersByTimeAsync(10_000);
    expect(close).not.toHaveBeenCalled();

    await leaseB.release();
    await vi.advanceTimersByTimeAsync(4_999);
    expect(close).not.toHaveBeenCalled();

    await vi.advanceTimersByTimeAsync(1);
    expect(close).toHaveBeenCalledOnce();
  });

  it('relaunches transparently if a pooled browser disconnects', async () => {
    process.env.LIMINAL_FORCE_BROWSER_POOL = '1';
    let firstAlive = true;
    const firstClose = vi.fn().mockResolvedValue(undefined);
    const secondClose = vi.fn().mockResolvedValue(undefined);
    const launch = vi.fn()
      .mockResolvedValueOnce({ newPage: vi.fn(), close: firstClose, isConnected: () => firstAlive })
      .mockResolvedValueOnce({ newPage: vi.fn(), close: secondClose, isConnected: () => true });
    const chromium = { launch } as unknown as Parameters<typeof acquirePlaywrightChromium>[0];

    const first = await acquirePlaywrightChromium(chromium, { executablePath: '/bin/chromium', headless: true }, 60_000);
    await first.release();
    firstAlive = false;

    const second = await acquirePlaywrightChromium(chromium, { executablePath: '/bin/chromium', headless: true }, 60_000);
    expect(launch).toHaveBeenCalledTimes(2);
    expect(firstClose).toHaveBeenCalledOnce();
    await second.release();
  });
});
