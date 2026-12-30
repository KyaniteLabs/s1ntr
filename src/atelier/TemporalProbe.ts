import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { randomUUID } from 'node:crypto';
import { Logger } from '../utils/Logger.js';
export interface TemporalResult {
  readonly frames: number;
  readonly stability: number;
  readonly motionEnergy: number;
  readonly flicker: number;
  readonly jankPct: number;
  readonly fpsApprox: number;
  readonly montageBase64?: string;
  readonly error?: string;
}
const PROBE_SCRIPT = `
window.__raf = { times: [] };
(function () {
  const orig = window.requestAnimationFrame;
  window.requestAnimationFrame = function (cb) {
    return orig.call(window, function (t) {
      window.__raf.times.push(t);
      cb(t);
    });
  };
})();`;
function frameSignature(bytes: Buffer): { size: number; samples: number[] } {
  const sampleCount = 1024;
  const start = Math.min(16, Math.max(0, bytes.length - 1));
  const span = Math.max(1, bytes.length - start);
  const samples: number[] = new Array(sampleCount);
  for (let i = 0; i < sampleCount; i += 1) {
    const idx = start + Math.floor((i * span) / sampleCount);
    samples[i] = bytes[Math.min(idx, bytes.length - 1)] ?? 0;
  }
  return { size: bytes.length, samples };
}
function signatureDistance(a: { size: number; samples: number[] }, b: { size: number; samples: number[] }): number {
  if (a.samples.length !== b.samples.length) return 1;
  let diff = 0;
  for (let i = 0; i < a.samples.length; i += 1) diff += Math.abs(a.samples[i] - b.samples[i]);
  return diff / (a.samples.length * 255);
}
export async function probeTemporal(htmlPath: string, options?: { width?: number; height?: number; frameTimesMs?: number[]; outDir?: string; }): Promise<TemporalResult> {
  const width = options?.width ?? 800;
  const height = options?.height ?? 600;
  const frameTimes = options?.frameTimesMs ?? [400, 1000, 2000, 4000];
  let browser: import('playwright').Browser | null = null;
  try {
    const { chromium } = await import('playwright');
    const { resolveChromiumExecutablePath } = await import('../utils/browserAssetFallbacks.js');
    const { launchPlaywrightChromium, sandboxOptOutArgs } = await import('../security/SandboxConfig.js');
    browser = await launchPlaywrightChromium(chromium, { headless: true, executablePath: resolveChromiumExecutablePath(), args: [...sandboxOptOutArgs(), '--use-angle=swiftshader', '--enable-unsafe-swiftshader'] });
    const page = await browser.newPage({ viewport: { width, height } });
    const { readFileSync } = await import('node:fs');
    const { inlineVendorAssets } = await import('../utils/vendorAssets.js');
    const raw = readFileSync(htmlPath, 'utf8');
    const inlined = await inlineVendorAssets(raw);
    await page.setContent('<script>' + PROBE_SCRIPT + '</script>' + inlined, { waitUntil: 'load', timeout: 20000 });
    await page.waitForTimeout(300);
    const frameBuffers: Buffer[] = [];
    const shotWindows: Array<{ start: number; end: number }> = [];
    for (const t of frameTimes) {
      await page.waitForTimeout(t);
      const startPerf = await page.evaluate(() => performance.now());
      frameBuffers.push((await page.screenshot({ type: 'png' })) as Buffer);
      const endPerf = await page.evaluate(() => performance.now());
      shotWindows.push({ start: startPerf - 50, end: endPerf + 50 });
    }
    const rafTimes = await page.evaluate(() => (window as unknown as { __raf?: { times: number[] } }).__raf?.times ?? []);
    await browser.close(); browser = null;
    const sigs = frameBuffers.map(frameSignature);
    const dists: number[] = [];
    for (let i = 1; i < sigs.length; i += 1) dists.push(signatureDistance(sigs[i - 1], sigs[i]));
    const meanDist = dists.length ? dists.reduce((s, d) => s + d, 0) / dists.length : 0;
    const NOISE = 0.04;
    let reversals = 0;
    for (let i = 2; i < dists.length; i += 1) {
      const d1 = dists[i - 1] - dists[i - 2];
      const d2 = dists[i] - dists[i - 1];
      if (dists[i] > NOISE && dists[i - 1] > NOISE && d1 * d2 < 0) reversals += 1;
    }
    const flicker = Math.min(1, meanDist > NOISE ? reversals / Math.max(1, dists.length) : 0);
    const motionEnergy = Math.min(1, meanDist * 10);
    const stability = Math.max(0, 1 - Math.max(0, meanDist - 0.06) * 4);
    const deltas: number[] = [];
    for (let i = 1; i < rafTimes.length; i += 1) {
      const mid = rafTimes[i - 1];
      if (shotWindows.some(w => mid >= w.start && mid <= w.end)) continue;
      deltas.push(rafTimes[i] - rafTimes[i - 1]);
    }
    const budget = 16.7 * 1.5;
    const janky = deltas.filter(d => d > budget).length;
    const jankPct = deltas.length ? (janky / deltas.length) * 100 : 0;
    const fpsApprox = deltas.length ? 1000 / (deltas.reduce((s, d) => s + d, 0) / deltas.length) : 0;
    if (options?.outDir && frameBuffers.length === 4) {
      const id = randomUUID().slice(0, 8);
      frameBuffers.forEach((buf, i) => {
        writeFileSync(join(options.outDir!, `temporal-${id}-f${i}.png`), buf);
      });
    }
    return { frames: frameBuffers.length, stability, motionEnergy, flicker, jankPct, fpsApprox, error: undefined, };
  } catch (error) {
    return { frames: 0, stability: 0, motionEnergy: 0, flicker: 0, jankPct: 100, fpsApprox: 0, error: error instanceof Error ? error.message : String(error), };
  } finally {
    if (browser) {
      await browser.close().catch((closeErr) => {
        Logger.warn('TemporalProbe', `Browser close failed: ${closeErr instanceof Error ? closeErr.message : String(closeErr)}`);
      });
    }
  }
}
export function temporalVerdict(t: TemporalResult): { temporalScore: number; notes: string } {
  if (t.frames < 3) return { temporalScore: 0, notes: `insufficient frames (${t.frames})` };
  const staticPenalty = t.motionEnergy < 0.05 ? 0.4 : 0;
  const strobePenalty = t.flicker > 0.5 ? 0.3 : 0;
  const jankPenalty = t.jankPct > 10 ? 0.3 : t.jankPct > 5 ? 0.15 : 0;
  const score = Math.max(0, Math.min(1, t.stability * 0.6 + Math.min(1, t.motionEnergy * 2) * 0.4 - staticPenalty - strobePenalty - jankPenalty));
  const notes = [
    `stability ${t.stability.toFixed(2)}`, `motion ${t.motionEnergy.toFixed(2)}`,
    `flicker ${t.flicker.toFixed(2)}`, `jank ${t.jankPct.toFixed(1)}%`, `fps~${t.fpsApprox.toFixed(0)}`,
  ].join(' · ');
  return { temporalScore: score, notes };
}
