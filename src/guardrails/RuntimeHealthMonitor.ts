import type { Page } from 'playwright';
import { getChromeArgs } from '../security/SandboxConfig.js';
import { closeOrKillBrowser, launchChromium } from '../utils/playwrightBrowser.js';
import { resolveChromiumExecutablePath } from '../utils/browserAssetFallbacks.js';
import { missingChromiumError } from '../utils/browserPreflight.js';
import { generateHTML } from '../utils/generateHTML.js';
import { formatError } from '../utils/errors.js';
import { pageScript } from '../utils/pageScript.js';
import { inlineVendorAssets } from '../utils/vendorAssets.js';
import { prepareBrowserScratch } from '../utils/scratchSpace.js';
export interface RuntimeHealthResult {
  healthy: boolean;
  duration: number;
  checks: { memoryLeak: boolean; frameRateStable: boolean; noPageErrors: boolean; };
  metrics: { initialMemoryMB: number; finalMemoryMB: number; memoryGrowthMB: number; avgFPS: number; minFPS: number; pageErrorCount: number; consoleErrorCount: number; };
  issues: string[];
}
export interface RuntimeHealthOptions { durationMs?: number; sampleIntervalMs?: number; memoryLeakThresholdMB?: number; minAcceptableFPS?: number; disableSandbox?: boolean; }
const DEFAULT_OPTIONS: Required<RuntimeHealthOptions> = { durationMs: 5000, sampleIntervalMs: 500, memoryLeakThresholdMB: 50, minAcceptableFPS: 10, disableSandbox: false, };
function installHealthTracker(): void {
  if (window.__liminalMetrics) return;
  const metrics = { frameCount: 0, lastFrameTime: performance.now(), fpsSamples: [] as number[], };
  window.__liminalMetrics = metrics;
  const trackFrame = () => {
    const now = performance.now();
    metrics.fpsSamples.push(1000 / (now - metrics.lastFrameTime));
    metrics.lastFrameTime = now;
    metrics.frameCount++;
    requestAnimationFrame(trackFrame);
  };
  requestAnimationFrame(trackFrame);
}
async function readJsHeapUsedBytes(page: Page): Promise<number> {
  const session = await page.context().newCDPSession(page);
  try {
    await session.send('Performance.enable');
    const { metrics } = await session.send('Performance.getMetrics');
    const heap = metrics.find((metric) => metric.name === 'JSHeapUsedSize');
    return heap?.value ?? 0;
  } finally {
    await session.detach().catch(() => undefined);
  }
}
export class RuntimeHealthMonitor {
  private options: Required<RuntimeHealthOptions>;
  constructor(options?: RuntimeHealthOptions) { this.options = { ...DEFAULT_OPTIONS, ...options }; }
  async monitor(code: string, domain: string): Promise<RuntimeHealthResult> {
    if (domain !== 'p5') {
      throw new Error(`RuntimeHealthMonitor runs p5 sketches only, not ${domain}`);
    }
    const executablePath = resolveChromiumExecutablePath();
    if (!executablePath) throw missingChromiumError();
    prepareBrowserScratch();
    const browser = await launchChromium({ headless: true, executablePath, args: getChromeArgs({ forceDisableSandbox: this.options.disableSandbox }), });
    const issues: string[] = [];
    const memorySamples: number[] = [];
    const fpsSamples: number[] = [];
    let pageErrorCount = 0;
    let consoleErrorCount = 0;
    try {
      const page = await browser.newPage();
      page.on('console', (msg) => { if (msg.type() === 'error') { consoleErrorCount++; } });
      page.on('pageerror', () => { pageErrorCount++; });
      const html = await inlineVendorAssets(generateHTML({ code, title: 'Runtime Health Check', bodyStyle: 'margin: 0; padding: 0; overflow: hidden;', fullscreen: true, }));
      await page.setContent(html, { waitUntil: 'load' });
      await page.evaluate(pageScript(installHealthTracker, null));
      const initialMetrics = await readJsHeapUsedBytes(page);
      memorySamples.push(initialMetrics / 1024 / 1024);
      const startTime = Date.now();
      const sampleCount = Math.floor(this.options.durationMs / this.options.sampleIntervalMs);
      for (let i = 0; i < sampleCount; i++) {
        await new Promise(r => setTimeout(r, this.options.sampleIntervalMs));
        const heapBytes = await readJsHeapUsedBytes(page);
        memorySamples.push(heapBytes / 1024 / 1024);
        const pageFps = await page.evaluate(() => { const metrics = window.__liminalMetrics; if (!metrics) return []; const samples = metrics.fpsSamples; metrics.fpsSamples = []; return samples; });
        fpsSamples.push(...pageFps);
      }
      const initialMemory = memorySamples[0];
      const finalMemory = memorySamples[memorySamples.length - 1];
      const memoryGrowth = finalMemory - initialMemory;
      const avgFPS = fpsSamples.length > 0 ? fpsSamples.reduce((a, b) => a + b, 0) / fpsSamples.length : 0;
      const minFPS = fpsSamples.length > 0 ? Math.min(...fpsSamples) : 0;
      const memoryLeak = memoryGrowth > this.options.memoryLeakThresholdMB;
      const frameRateStable = minFPS >= this.options.minAcceptableFPS;
      const noPageErrors = pageErrorCount === 0;
      if (memoryLeak) {
        issues.push(`Memory leak detected: ${memoryGrowth.toFixed(1)}MB growth over ${this.options.durationMs}ms`);
      }
      if (!frameRateStable) {
        issues.push(`Frame rate unstable: min FPS was ${minFPS.toFixed(1)}`);
      }
      if (!noPageErrors) {
        issues.push(`The page threw ${pageErrorCount} uncaught error(s)`);
      }
      return {
        healthy: !memoryLeak && frameRateStable && noPageErrors,
        duration: Date.now() - startTime,
        checks: { memoryLeak: !memoryLeak, frameRateStable, noPageErrors, },
        metrics: { initialMemoryMB: initialMemory, finalMemoryMB: finalMemory, memoryGrowthMB: memoryGrowth, avgFPS, minFPS, pageErrorCount, consoleErrorCount, },
        issues,
      };
    } catch (error) {
      issues.push(formatError('Runtime monitoring', error));
      return {
        healthy: false,
        duration: 0,
        checks: { memoryLeak: false, frameRateStable: false, noPageErrors: false, },
        metrics: { initialMemoryMB: 0, finalMemoryMB: 0, memoryGrowthMB: 0, avgFPS: 0, minFPS: 0, pageErrorCount, consoleErrorCount, },
        issues,
      };
    } finally {
      await closeOrKillBrowser(browser, 3_000);
    }
  }
  async quickCheck(code: string, domain: string): Promise<RuntimeHealthResult> {
    const originalDuration = this.options.durationMs;
    this.options.durationMs = 2000;
    try {
      return await this.monitor(code, domain);
    } finally {
      this.options.durationMs = originalDuration;
    }
  }
}
