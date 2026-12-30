/**
 * Shared Playwright Chromium launcher.
 *
 * Replaces the legacy Puppeteer launch surface across renderers, guardrails and
 * the sandbox. Playwright's public Browser API has no process() handle, so when
 * the runtime exposes launchServer() we launch through a server and connect;
 * the wrapper exposes process() from the server so hard-kill paths keep working.
 * Tests may stub either launchServer()+connect() or launch().
 */
import type { ChildProcess } from 'node:child_process';
import type { Browser } from 'playwright';
import { launchPlaywrightChromium } from '../security/SandboxConfig.js';

export type ChromiumBrowser = Browser & { process?: () => ChildProcess | null; isConnected(): boolean; };
export interface LaunchChromiumOptions { executablePath?: string; args?: string[]; headless?: boolean; timeout?: number; }
interface ChromiumLauncher { headless: boolean; executablePath?: string; args?: string[]; timeout?: number; }
function ensureIsConnected(browser: Browser): ChromiumBrowser {
  const target = browser as ChromiumBrowser;
  if (typeof target.isConnected !== 'function') { Object.defineProperty(target, 'isConnected', { value: () => true, configurable: true }); }
  return target;
}
export async function launchChromium(options: LaunchChromiumOptions = {}): Promise<ChromiumBrowser> {
  const { chromium } = await import('playwright');
  const launchOptions: ChromiumLauncher = {
    headless: options.headless ?? true,
    ...(options.executablePath !== undefined ? { executablePath: options.executablePath } : {}),
    ...(options.args !== undefined ? { args: options.args } : {}),
    ...(options.timeout !== undefined ? { timeout: options.timeout } : {}),
  };
  const launchServer = (chromium as unknown as { launchServer?: (opts: ChromiumLauncher) => Promise<{ wsEndpoint(): string; process(): ChildProcess | null; close(): Promise<void>; }>; }).launchServer;
  if (typeof launchServer === 'function') {
    const server = await launchServer.call(chromium, launchOptions);
    let browser: Browser;
    try {
      browser = await chromium.connect(server.wsEndpoint());
    } catch (error) {
      await server.close().catch(() => undefined);
      throw error;
    }
    const target = browser as ChromiumBrowser;
    const originalClose = browser.close.bind(browser);
    Object.defineProperty(target, 'process', { value: () => server.process(), configurable: true });
    Object.defineProperty(target, 'close', { value: async () => { try { await originalClose(); } finally { await server.close().catch(() => undefined); } }, configurable: true, });
    return ensureIsConnected(target);
  }
  return ensureIsConnected((await chromium.launch(launchOptions)) as ChromiumBrowser);
}
export async function closeOrKillBrowser(browser: ChromiumBrowser, graceMs = 3_000, force = false): Promise<void> {
  const proc = browser.process?.();
  if (!force) {
    let graceTimer: NodeJS.Timeout | undefined;
    try {
      await Promise.race([browser.close(), new Promise<never>((_, reject) => { graceTimer = setTimeout(() => reject(new Error('graceful close timed out')), graceMs); graceTimer.unref?.(); }),]);
      return;
    } catch {
      // Escalate to SIGKILL below when graceful close hangs or fails.
    } finally {
      if (graceTimer) clearTimeout(graceTimer);
    }
  }
  if (proc?.pid) {
    try {
      process.kill(-proc.pid, 'SIGKILL');
    } catch {
      try {
        process.kill(proc.pid, 'SIGKILL');
      } catch {
        // Process already exited.
      }
    }
    if (proc.exitCode === null && proc.signalCode === null) {
      await new Promise<void>((resolve) => { const t = setTimeout(resolve, 1_500); t.unref?.(); proc.once('exit', () => { clearTimeout(t); resolve(); }); });
    }
  } else { await browser.close().catch(() => undefined); }
}

export interface ClosableBrowser {
  close(): Promise<void>;
  isConnected?: () => boolean;
}

export interface PlaywrightBrowserLease<B extends ClosableBrowser = Browser> {
  browser: B;
  pooled: boolean;
  release: () => Promise<void>;
}

interface PoolEntry {
  key: string;
  browser?: ClosableBrowser;
  launching?: Promise<ClosableBrowser>;
  activeLeases: number;
  idleTimer?: ReturnType<typeof setTimeout>;
  invalidated: boolean;
}

const DEFAULT_IDLE_TTL_MS = 15_000;
const pool = new Map<string, PoolEntry>();

export function shouldPoolPlaywrightBrowser(env: NodeJS.ProcessEnv = process.env): boolean {
  if (env.LIMINAL_FORCE_BROWSER_POOL === '1') return true;
  if (env.LIMINAL_DISABLE_BROWSER_POOL === '1' || env.LIMINAL_BROWSER_POOL === '0') return false;
  if (env.VITEST || env.NODE_ENV === 'test') return false;
  return true;
}

function poolKey(options: LaunchChromiumOptions): string {
  return JSON.stringify({
    executablePath: options.executablePath ?? '',
    headless: options.headless ?? true,
    timeout: options.timeout ?? 20_000,
    args: options.args ?? [],
  });
}

function isBrowserConnected(browser: ClosableBrowser | undefined): browser is ClosableBrowser {
  if (!browser) return false;
  return typeof browser.isConnected === 'function' ? browser.isConnected() : true;
}

async function closeEntry(entry: PoolEntry): Promise<void> {
  if (entry.idleTimer) {
    clearTimeout(entry.idleTimer);
    entry.idleTimer = undefined;
  }
  if (pool.get(entry.key) === entry) {
    pool.delete(entry.key);
  }
  const browser = entry.browser;
  entry.browser = undefined;
  if (browser) {
    await browser.close().catch(() => undefined);
  }
}

export async function acquirePlaywrightChromium<
  O extends LaunchChromiumOptions,
  B extends ClosableBrowser,
>(
  chromium: { launch(options: O & { chromiumSandbox?: boolean }): Promise<B> },
  options: O,
  idleTtlMs: number = DEFAULT_IDLE_TTL_MS,
): Promise<PlaywrightBrowserLease<B>> {
  if (!shouldPoolPlaywrightBrowser()) {
    const browser = await launchPlaywrightChromium(chromium, options);
    let released = false;
    return {
      browser,
      pooled: false,
      release: async () => {
        if (released) return;
        released = true;
        await browser.close();
      },
    };
  }

  const key = poolKey(options);
  let entry = pool.get(key);
  if (entry && entry.browser && !isBrowserConnected(entry.browser)) {
    await closeEntry(entry);
    entry = undefined;
  }
  if (!entry) {
    entry = { key, activeLeases: 0, invalidated: false };
    pool.set(key, entry);
  }
  if (entry.idleTimer) {
    clearTimeout(entry.idleTimer);
    entry.idleTimer = undefined;
  }

  entry.activeLeases += 1;
  try {
    if (!isBrowserConnected(entry.browser)) {
      if (!entry.launching) {
        const current = entry;
        current.launching = launchPlaywrightChromium(chromium, options)
          .then((launched) => {
            current.browser = launched;
            current.launching = undefined;
            return launched;
          })
          .catch((err) => {
            current.launching = undefined;
            if (current.activeLeases <= 1 && pool.get(key) === current) {
              pool.delete(key);
            }
            throw err;
          });
      }
      await entry.launching;
    }
  } catch (err) {
    entry.activeLeases = Math.max(0, entry.activeLeases - 1);
    throw err;
  }

  const activeEntry = entry;
  const browser = activeEntry.browser as B;
  let released = false;
  return {
    browser,
    pooled: true,
    release: async () => {
      if (released) return;
      released = true;
      activeEntry.activeLeases = Math.max(0, activeEntry.activeLeases - 1);
      if (!isBrowserConnected(activeEntry.browser) || activeEntry.invalidated) {
        if (activeEntry.activeLeases === 0) {
          await closeEntry(activeEntry);
        }
        return;
      }
      if (activeEntry.activeLeases === 0) {
        if (idleTtlMs <= 0) {
          await closeEntry(activeEntry);
          return;
        }
        activeEntry.idleTimer = setTimeout(() => {
          void closeEntry(activeEntry);
        }, idleTtlMs);
        activeEntry.idleTimer.unref?.();
      }
    },
  };
}

export async function closeSharedPlaywrightBrowsers(): Promise<void> {
  const entries = [...pool.values()];
  pool.clear();
  await Promise.all(entries.map(async (entry) => {
    entry.invalidated = true;
    await closeEntry(entry);
  }));
}
