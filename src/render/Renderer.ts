import type { Page } from 'playwright';
import { launchChromium, type ChromiumBrowser } from '../utils/playwrightBrowser.js';
import fs from 'fs/promises';
import path from 'path';
import { Logger } from '../utils/Logger.js';
import { HTMLWrapper } from '../utils/htmlWrapper.js';
import { validateString } from '../utils/validation.js';
import { getLocalP5ScriptForUrl, resolveChromiumExecutablePath } from '../utils/browserAssetFallbacks.js';
import { inlineVendorAssets } from '../utils/vendorAssets.js';
import { missingChromiumError } from '../utils/browserPreflight.js';
import { getChromeArgs } from '../security/SandboxConfig.js';
import { isAllowedRenderRequestUrl } from './HeadlessRenderer.js';
import { prepareBrowserScratch } from '../utils/scratchSpace.js';
export class Renderer {
  private readonly RENDER_TIMEOUT = 30000;
  private readonly DEFAULT_WIDTH = 800;
  private readonly DEFAULT_HEIGHT = 600;
  private static browser: ChromiumBrowser | null = null;
  private static browserLaunching: Promise<ChromiumBrowser> | null = null;
  private static async getBrowser(): Promise<ChromiumBrowser> {
    if (Renderer.browser && Renderer.browser.isConnected()) return Renderer.browser;
    Renderer.browser = null;
    if (Renderer.browserLaunching) return Renderer.browserLaunching;
    const disableSandbox = process.env.LIMINAL_DISABLE_SANDBOX === 'true';
    const executablePath = resolveChromiumExecutablePath();
    if (!executablePath) throw missingChromiumError();
    prepareBrowserScratch();
    const launching = launchChromium({ headless: true, executablePath, args: getChromeArgs({ forceDisableSandbox: disableSandbox }), });
    Renderer.browserLaunching = launching;
    let browser: ChromiumBrowser;
    try {
      browser = await launching;
    } catch (err) {
      if (Renderer.browserLaunching === launching) Renderer.browserLaunching = null;
      throw err;
    }
    if (Renderer.browserLaunching !== launching) { throw new Error('RENDERER_BROWSER_CLOSED_DURING_LAUNCH'); }
    browser.once?.('disconnected', () => { if (Renderer.browser === browser) Renderer.browser = null; });
    Renderer.browser = browser;
    Renderer.browserLaunching = null;
    return browser;
  }
  static async closeBrowser(): Promise<void> {
    const open = Renderer.browser;
    const launching = Renderer.browserLaunching;
    Renderer.browser = null;
    Renderer.browserLaunching = null;
    const target = open ?? (launching ? await launching.catch(() => null) : null);
    await target?.close().catch((err: unknown) => {
      Logger.warn('Renderer', `Failed to close browser: ${err instanceof Error ? err.message : String(err)}`);
    });
  }
  async render(code: string, outputPath: string): Promise<void> {
    validateString(code, 'Sketch code');
    validateString(outputPath, 'Output path');
    const outputDir = path.dirname(outputPath);
    try {
      await fs.access(outputDir);
    } catch {
      throw new Error(`Output directory does not exist: ${outputDir}`);
    }
    const ext = path.extname(outputPath).toLowerCase();
    if (ext !== '.png' && ext !== '.jpg' && ext !== '.jpeg') {
      throw new Error(`Unsupported file format: ${ext}. Only .png, .jpg, .jpeg are supported.`);
    }
    let page: Page | null = null;
    const pageErrors: string[] = [];
    const consoleErrors: string[] = [];
    try {
      const browser = await Renderer.getBrowser();
      page = await browser.newPage();
      await this.installLocalAssetFallbacks(page);
      page.on('pageerror', (error) => { pageErrors.push(error instanceof Error ? error.message : String(error)); });
      page.on('console', (message) => { if (message.type() === 'error') { consoleErrors.push(message.text()); } });
      await page.setViewportSize({ width: this.DEFAULT_WIDTH, height: this.DEFAULT_HEIGHT, });
      const html = await inlineVendorAssets(this.generateHTML(code));
      await page.setContent(html, { waitUntil: 'load', timeout: this.RENDER_TIMEOUT, });
      await this.waitForP5Initialization(page);
      await this.delay(1000);
      const canvas = await page.$('canvas');
      if (!canvas) {
        throw new Error(`No canvas element found. The sketch may have failed to initialize.${this.formatDiagnostics(pageErrors, consoleErrors)}`);
      }
      const image = await canvas.screenshot({ type: ext === '.png' ? 'png' : 'jpeg' });
      if (pageErrors.length > 0) {
        throw new Error(`The sketch threw while rendering.${this.formatDiagnostics(pageErrors, consoleErrors)}`);
      }
      await fs.mkdir(outputDir, { recursive: true });
      await fs.writeFile(outputPath, image);
    } catch (error) {
      if (error instanceof Error) {
        const message = error.message.includes('Diagnostics:')
          ? error.message
          : `${error.message}${this.formatDiagnostics(pageErrors, consoleErrors)}`;
        throw new Error(`Failed to render sketch: ${message}`, { cause: error });
      }
      throw new Error('Failed to render sketch: Unknown error');
    } finally {
      if (page) {
        await page.close().catch((err) => {
          Logger.warn('Renderer', `Failed to close page: ${err instanceof Error ? err.message : err}`);
        });
      }
    }
  }
  private generateHTML(code: string): string { return HTMLWrapper.wrap(code); }
  private async installLocalAssetFallbacks(page: Page): Promise<void> {
    if (typeof page.route !== 'function') return;
    await page.route('**/*', (route) => {
      void (async () => {
        const url = route.request().url();
        const localScript = await getLocalP5ScriptForUrl(url);
        if (localScript) {
          await route.fulfill({ status: 200, contentType: 'application/javascript; charset=utf-8', body: localScript, });
          return;
        }
        if (!isAllowedRenderRequestUrl(url)) {
          Logger.warn('Renderer', `Blocked off-allowlist request: ${url}`);
          await route.abort('blockedbyclient');
          return;
        }
        await route.continue();
      })().catch((err) => {
        Logger.debug('Renderer', 'Asset fallback request handling failed:', err);
        void route.abort('failed').catch((abortErr) => { Logger.debug('Renderer', 'Request abort failed:', abortErr); });
      });
    });
  }
  private async waitForP5Initialization(page: Page): Promise<void> {
    try {
      await page.waitForSelector('canvas', { timeout: 10000 });
    } catch { await this.delay(500); }
  }
  private delay(ms: number): Promise<void> { return new Promise(resolve => setTimeout(resolve, ms)); }
  private formatDiagnostics(pageErrors: string[], consoleErrors: string[]): string {
    const parts: string[] = [];
    if (pageErrors.length > 0) {
      parts.push(`page errors: ${pageErrors.join(' | ')}`);
    }
    if (consoleErrors.length > 0) {
      parts.push(`console errors: ${consoleErrors.join(' | ')}`);
    }
    return parts.length > 0 ? ` Diagnostics: ${parts.join(' ; ')}` : '';
  }
}
