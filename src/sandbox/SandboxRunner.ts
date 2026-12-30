import { launchChromium, type ChromiumBrowser } from '../utils/playwrightBrowser.js';
import { generateHTML } from '../utils/generateHTML.js';
import { inlineVendorAssets } from '../utils/vendorAssets.js';
import { getChromeArgs } from '../security/SandboxConfig.js';
import { Logger } from '../utils/Logger.js';
import { getLocalP5ScriptForUrl, resolveChromiumExecutablePath } from '../utils/browserAssetFallbacks.js';
import { missingChromiumError } from '../utils/browserPreflight.js';
import { prepareBrowserScratch } from '../utils/scratchSpace.js';
export interface SandboxResult { stdout?: string; error?: string; completed: boolean; }
export interface SandboxOptions { timeoutMs?: number; disableSandbox?: boolean; }
const DEFAULT_TIMEOUT_MS = 30_000;
async function closeOrKillBrowser(browser: ChromiumBrowser, force: boolean): Promise<void> {
  const proc = browser.process?.();
  if (!force) {
    let graceTimer: NodeJS.Timeout | undefined;
    try {
      await Promise.race([browser.close(), new Promise<never>((_, reject) => { graceTimer = setTimeout(() => reject(new Error('graceful close timed out')), 3_000); graceTimer.unref?.(); }),]);
      return;
    } catch (err) { Logger.debug('SandboxRunner', 'Graceful browser close failed; escalating to kill:', err); } finally {
      if (graceTimer) clearTimeout(graceTimer);
    }
  }
  if (proc?.pid) {
    try {
      process.kill(-proc.pid, 'SIGKILL');
    } catch {
      try {
        process.kill(proc.pid, 'SIGKILL');
      } catch (err) { Logger.debug('SandboxRunner', 'Failed to kill browser process:', err); }
    }
    if (proc.exitCode === null && proc.signalCode === null) {
      await new Promise<void>((resolve) => { const t = setTimeout(resolve, 1_500); t.unref?.(); proc.once('exit', () => { clearTimeout(t); resolve(); }); });
    }
  } else { await browser.close().catch((err) => { Logger.debug('SandboxRunner', 'Failed to close browser:', err); }); }
}
export async function runInSandbox(
  code: string, options?: SandboxOptions
): Promise<SandboxResult> {
  const timeoutMs = options?.timeoutMs ?? DEFAULT_TIMEOUT_MS;
  const disableSandbox = options?.disableSandbox ?? (process.env.LIMINAL_DISABLE_SANDBOX === 'true');
  let browser: ChromiumBrowser | null = null;
  const startedAt = Date.now();
  let manualTimeoutFired = false;
  let manualTimeoutHandle: NodeJS.Timeout | undefined;
  try {
    const executablePath = resolveChromiumExecutablePath();
    if (!executablePath) throw missingChromiumError();
    prepareBrowserScratch();
    browser = await launchChromium({ headless: true, executablePath, args: getChromeArgs({ forceDisableSandbox: disableSandbox }), });
    const page = await browser.newPage();
    const thrown: string[] = [];
    page.on('pageerror', (error) => { thrown.push(error instanceof Error ? error.message : String(error)); });
    page.setDefaultTimeout(timeoutMs);
    page.setDefaultNavigationTimeout(timeoutMs);
    await page.route('**/*', (route) => {
      void (async () => {
        const localScript = await getLocalP5ScriptForUrl(route.request().url());
        if (localScript) {
          await route.fulfill({ status: 200, contentType: 'application/javascript; charset=utf-8', body: localScript, });
          return;
        }
        await route.abort();
      })().catch((err) => {
        Logger.debug('SandboxRunner', 'Request handling failed:', err);
        void route.abort().catch((abortErr) => { Logger.debug('SandboxRunner', 'Request abort failed:', abortErr); });
      });
    });
    const html = await inlineVendorAssets(generateHTML({ code, title: 'Sandbox', bodyStyle: 'margin: 0; padding: 0; overflow: hidden;', fullscreen: true, }));
    const loadPromise = page.setContent(html, { waitUntil: 'load', timeout: timeoutMs });
    loadPromise.catch((err) => { Logger.debug('SandboxRunner', 'Load promise rejected (browser may have been killed):', err); });
    const manualTimeout = new Promise<never>((_, reject) => {
      manualTimeoutHandle = setTimeout(() => {
        manualTimeoutFired = true;
        reject(new Error(`Sandbox timeout: execution exceeded ${timeoutMs}ms`));
      }, timeoutMs);
    });
    await Promise.race([loadPromise, manualTimeout]);
    try {
      await page.waitForSelector('canvas', { timeout: Math.min(10000, timeoutMs) });
    } catch (error) {
      if (thrown.length > 0) return { completed: false, error: `Sketch threw: ${thrown.join(' | ')}` };
      throw error;
    }
    await new Promise((r) => setTimeout(r, 300));
    if (thrown.length > 0) return { completed: false, error: `Sketch threw: ${thrown.join(' | ')}` };
    return { completed: true };
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    const elapsedMs = Date.now() - startedAt;
    if (
      manualTimeoutFired ||
      (/Navigating frame was detached/i.test(message) && elapsedMs >= timeoutMs - 250)
    ) {
      return { completed: false, error: `Sandbox timeout: execution exceeded ${timeoutMs}ms` };
    }
    return { completed: false, error: message };
  } finally {
    if (manualTimeoutHandle) clearTimeout(manualTimeoutHandle);
    if (browser) { await closeOrKillBrowser(browser, manualTimeoutFired); }
  }
}
