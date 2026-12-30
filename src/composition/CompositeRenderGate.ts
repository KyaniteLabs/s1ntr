import type { Browser } from 'playwright';
import { DARK_LUMINANCE_THRESHOLD, BRIGHT_LUMINANCE_THRESHOLD, CLIPPED_HIGHLIGHT_LUMINANCE_THRESHOLD, verdictFromMeasure as sharedVerdictFromMeasure, type LuminanceMeasure, } from '../render/LuminanceVerdict.js';
import { killProcessGroup } from '../render/RenderBudget.js';
import { launchPlaywrightChromium, SOFTWARE_WEBGL_ARGS, sandboxOptOutArgs } from '../security/SandboxConfig.js';
import { getPinnedBrowserAssetForUrl, resolveChromiumExecutablePath } from '../utils/browserAssetFallbacks.js';
import { missingChromiumError } from '../utils/browserPreflight.js';
export async function createCompositionJudgePage(browser: Browser, width: number, height: number) {
  const context = await browser.newContext({ viewport: { width, height }, offline: true, serviceWorkers: 'block', permissions: [], });
  await context.route('**/*', async (route) => {
    const asset = await getPinnedBrowserAssetForUrl(route.request().url()).catch(() => null);
    if (asset) await route.fulfill({ status: 200, contentType: 'application/javascript', body: asset.body });
    else await route.abort('blockedbyclient');
  });
  await context.routeWebSocket('**/*', (socket) => socket.close());
  await context.addInitScript(() => {
    for (const name of ['RTCPeerConnection', 'webkitRTCPeerConnection']) { Object.defineProperty(globalThis, name, { configurable: false, value: undefined }); }
  });
  return context.newPage();
}
export type CompositeMeasure = LuminanceMeasure;
export type CompositeVerdict = 'ok' | 'washout' | 'too-dark' | 'muddy' | 'unavailable';
export interface CompositeGateReport {
  verdict: CompositeVerdict;
  measure?: CompositeMeasure;
  remediation?: { demotedLayers: number[]; verdictAfter: CompositeVerdict; measureAfter: CompositeMeasure; applied: boolean; };
  skipped?: string;
}
const LIGHTENING_BLENDS = new Set(['screen', 'lighten']);
const DARKENING_BLENDS = new Set(['multiply', 'darken']);
const WASHOUT_ALSO = new Set(['overlay']);
export function layersToDemote(
  verdict: CompositeVerdict, blendModes: ReadonlyArray<string>,
): number[] {
  if (verdict === 'ok') return [];
  const offending = verdict === 'muddy'
    ? () => true
    : verdict === 'washout' ? (mode: string) => LIGHTENING_BLENDS.has(mode) || WASHOUT_ALSO.has(mode) : (mode: string) => DARKENING_BLENDS.has(mode);
  const picks: number[] = [];
  for (let i = 1; i < blendModes.length; i++) {
    if (offending(blendModes[i])) picks.push(i);
  }
  return picks;
}
export const DEMOTED_OPACITY_FACTOR = 0.75;
export function verdictFromMeasure(measure: CompositeMeasure): CompositeVerdict {
  const verdict = sharedVerdictFromMeasure(measure, { lowContrast: true });
  if (verdict === 'low-contrast') return 'muddy';
  return verdict === 'highlight-clipped' ? 'washout' : verdict;
}
export class CompositeRenderTimeoutError extends Error {
  readonly code = 'COMPOSITE_RENDER_TIMEOUT';
  constructor(readonly timeoutMs: number, readonly frame: string) {
    super(`COMPOSITE_RENDER_TIMEOUT: the composition render did not finish within ${timeoutMs} ms while rendering ${frame}; `
      + 'the renderer is hung, or SINTER_COMPOSITE_GATE_TIMEOUT_MS is too low');
    this.name = 'CompositeRenderTimeoutError';
  }
}
async function withinRenderDeadline<T>(work: Promise<T>, timeoutMs: number): Promise<T> {
  let timer: NodeJS.Timeout | undefined;
  const expired = new Promise<never>((_, reject) => { timer = setTimeout(() => reject(new CompositeRenderTimeoutError(timeoutMs, 'the composition')), timeoutMs); });
  try {
    return await Promise.race([work, expired]);
  } finally {
    clearTimeout(timer);
  }
}
export async function measureCompositeHtml(
  html: string, options: { width?: number; height?: number; settleMs?: number; navTimeoutMs?: number } = {},
): Promise<CompositeMeasure> {
  const { width = 900, height = 600, settleMs = 2500 } = options;
  const envTimeout = Number(process.env.SINTER_COMPOSITE_GATE_TIMEOUT_MS);
  const navTimeoutMs = options.navTimeoutMs ?? (Number.isFinite(envTimeout) && envTimeout > 0 ? envTimeout : 30_000);
  const { chromium } = await import('playwright');
  const executablePath = resolveChromiumExecutablePath();
  if (!executablePath) throw missingChromiumError();
  let browser: Browser | undefined;
  let launching: Promise<Browser> | undefined;
  try {
    return await withinRenderDeadline((async () => {
      launching = launchPlaywrightChromium(chromium, { headless: true, executablePath, timeout: navTimeoutMs, args: [...sandboxOptOutArgs(), ...SOFTWARE_WEBGL_ARGS], });
      const launched = await launching;
      browser = launched;
      const page = await createCompositionJudgePage(browser, width, height);
      await page.setContent(html, { waitUntil: 'networkidle', timeout: navTimeoutMs });
      await new Promise((resolve) => setTimeout(resolve, settleMs));
      const shot = (await page.screenshot()).toString('base64');
      if (BRIGHT_LUMINANCE_THRESHOLD !== 0.5 || DARK_LUMINANCE_THRESHOLD !== 0.12 || CLIPPED_HIGHLIGHT_LUMINANCE_THRESHOLD !== 0.95) {
        throw new Error('CompositeRenderGate: inlined luminance thresholds diverged from LuminanceVerdict constants — update the page.evaluate copies');
      }
      return await page.evaluate(async (b64: string) => {
        const img = new Image();
        img.src = `data:image/png;base64,${b64}`;
        await new Promise<void>((resolve, reject) => { img.onload = () => resolve(); img.onerror = () => reject(new Error('screenshot decode failed')); });
        const canvas = document.createElement('canvas');
        canvas.width = img.width;
        canvas.height = img.height;
        const ctx = canvas.getContext('2d');
        if (!ctx) throw new Error('2d context unavailable');
        ctx.drawImage(img, 0, 0);
        const data = ctx.getImageData(0, 0, canvas.width, canvas.height).data;
        let sum = 0;
        let bright = 0;
        let dark = 0;
        let clippedHighlights = 0;
        let luma255Sum = 0;
        let luma255SumSq = 0;
        let pixels = 0;
        for (let i = 0; i < data.length; i += 4) {
          if (data[i + 3] <= 8) continue;
          const luma255 = 0.299 * data[i] + 0.587 * data[i + 1] + 0.114 * data[i + 2];
          const lum = luma255 / 255;
          sum += lum;
          luma255Sum += luma255;
          luma255SumSq += luma255 * luma255;
          if (lum > 0.5) bright++;
          if (lum < 0.12) dark++;
          if (lum >= 0.95) clippedHighlights++;
          pixels++;
        }
        if (pixels === 0) return { meanLuminance: 0, brightFraction: 0, darkFraction: 0, clippedHighlightFraction: 0, brightnessStd: 0 };
        const luma255Mean = luma255Sum / pixels;
        const brightnessStd = Math.sqrt(Math.max(0, luma255SumSq / pixels - luma255Mean * luma255Mean));
        return { meanLuminance: sum / pixels, brightFraction: bright / pixels, darkFraction: dark / pixels, clippedHighlightFraction: clippedHighlights / pixels, brightnessStd };
      }, shot);
    })(), navTimeoutMs);
  } finally {
    const opened = launching ? await launching.catch(() => undefined) : browser;
    if (opened) {
      const pid = (opened as Browser & { process?: () => { pid?: number } | null }).process?.()?.pid;
      const closed = await Promise.race([
        opened.close().then(() => true, () => false),
        new Promise<boolean>((resolve) => setTimeout(() => resolve(false), 5_000).unref()),
      ]);
      if (!closed) killProcessGroup(pid);
    }
  }
}
export function gateEnabled(): boolean { return process.env.SINTER_COMPOSITE_GATE !== '0'; }
