import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { resolveChromiumExecutablePath } from '../utils/browserAssetFallbacks.js';
import { sandboxOptOutArgs } from '../security/SandboxConfig.js';
import { acquirePlaywrightChromium, type PlaywrightBrowserLease } from '../utils/playwrightBrowser.js';
import { isVendorAssetPath, readVendorAsset } from '../utils/vendorAssets.js';
import { artOnlyClip } from './artOnlyClip.js';
type RoutablePage = { route: import('playwright').Page['route'] };
export async function routeVendorAssets(page: RoutablePage): Promise<void> {
  await page.route('file:///vendor/**', async route => {
    const pathname = new URL(route.request().url()).pathname;
    if (!isVendorAssetPath(pathname)) {
      await route.abort('blockedbyclient');
      return;
    }
    await route.fulfill({ status: 200, contentType: 'application/javascript; charset=utf-8', body: await readVendorAsset(pathname) });
  });
}
export async function capturePlayableScreenshot(playable: string, screenshot: string): Promise<void> {
  const { chromium } = await import('playwright');
  const executablePath = resolveChromiumExecutablePath();
  if (!executablePath) throw new Error('SCORE_CAPTURE_FAILED: browser unavailable');
  let stage = 'launch';
  let lease: PlaywrightBrowserLease | undefined;
  let page: Awaited<ReturnType<PlaywrightBrowserLease['browser']['newPage']>> | undefined;
  try {
    lease = await acquirePlaywrightChromium(chromium, { executablePath, headless: true, timeout: 20_000, args: [...sandboxOptOutArgs(), '--use-angle=swiftshader', '--enable-unsafe-swiftshader'], });
    stage = 'navigation';
    page = await lease.browser.newPage({ viewport: { width: 800, height: 600 } });
    let pageErrors = 0;
    page.on('pageerror', () => { pageErrors++; });
    await page.route(/^https?:\/\//i, (route) => route.abort('blockedbyclient'));
    await routeVendorAssets(page);
    await page.goto(pathToFileURL(path.resolve(playable)).href, { waitUntil: 'load', timeout: 15_000 });
    await page.waitForTimeout(3_000);
    stage = 'screenshot';
    const clip = await artOnlyClip(page, { width: 800, height: 600 });
    await page.screenshot({ path: screenshot, ...(clip ? { clip } : {}), timeout: 60_000 });
    if (pageErrors > 0) {
      throw new Error(`SCORE_CAPTURE_PAGE_ERRORS: ${pageErrors}`);
    }
  } catch (error) {
    const timedOut = (error as { name?: string } | null)?.name === 'TimeoutError';
    throw Object.assign(new Error(`SCORE_CAPTURE_FAILED: ${stage}${timedOut ? ' (timeout)' : ''}`), { stage, timedOut });
  } finally {
    await (page as { close?: () => Promise<void> } | undefined)?.close?.().catch(() => undefined);
    await lease?.release();
  }
}
