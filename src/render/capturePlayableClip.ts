import { execFile } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { promisify } from 'node:util';
import { resolveChromiumExecutablePath } from '../utils/browserAssetFallbacks.js';
import { sandboxOptOutArgs } from '../security/SandboxConfig.js';
import { acquirePlaywrightChromium, type PlaywrightBrowserLease } from '../utils/playwrightBrowser.js';
import { routeVendorAssets } from './capturePlayableScreenshot.js';
const execFileAsync = promisify(execFile);
export interface PlayableClipOptions { seconds?: number; width?: number; height?: number; warmupSeconds?: number; caption?: string; ffmpegPath?: string; }
export interface PlayableClipManifest { file: string; kind: 'video'; mime: 'video/mp4'; loop: true; seconds: number; width: number; height: number; caption: string; }
interface ScreencastFrame { file: string; t: number }
export function concatList(frames: ScreencastFrame[], warmupSeconds: number, seconds: number): string {
  if (frames.length === 0) throw new Error('no frames');
  const start = frames[0]!.t + warmupSeconds;
  const end = start + seconds;
  let first = 0;
  frames.forEach((f, i) => { if (f.t <= start) first = i; });
  const kept = frames.slice(first).filter(f => f.t < end);
  if (kept.length === 0) throw new Error('CLIP_CAPTURE_NO_FRAMES: no frames fell within recording window');
  const lines = ['ffconcat version 1.0'];
  kept.forEach((frame, i) => {
    const from = Math.max(frame.t, start);
    const to = Math.min(kept[i + 1]?.t ?? end, end);
    lines.push(`file '${frame.file.replace(/'/g, "'\\''")}'`, `duration ${Math.max(to - from, 0.001).toFixed(4)}`);
  });
  lines.push(`file '${kept.at(-1)!.file.replace(/'/g, "'\\''")}'`);
  return `${lines.join('\n')}\n`;
}
const TV_MAX = { width: 1920, height: 1080, seconds: 60 };
function bounded(value: number, min: number, max: number, name: string): number {
  if (!Number.isFinite(value) || value < min || value > max) {
    throw new Error(`CLIP_INVALID_OPTION: ${name} must be ${min}..${max}`);
  }
  return Math.round(value);
}
export async function capturePlayableClip(playable: string, outFile: string, options: PlayableClipOptions = {}): Promise<PlayableClipManifest> {
  const seconds = bounded(options.seconds ?? 8, 1, TV_MAX.seconds, 'seconds');
  const width = bounded(options.width ?? TV_MAX.width, 16, TV_MAX.width, 'width');
  const height = bounded(options.height ?? TV_MAX.height, 16, TV_MAX.height, 'height');
  const warmup = options.warmupSeconds ?? 2;
  if (!fs.existsSync(playable)) throw new Error('CLIP_CAPTURE_FAILED: playable not found');
  const { chromium } = await import('playwright');
  const executablePath = resolveChromiumExecutablePath();
  if (!executablePath) throw new Error('CLIP_CAPTURE_FAILED: browser unavailable');
  const frameDir = fs.mkdtempSync(path.join(os.tmpdir(), 'sinter-clip-'));
  let stage = 'launch';
  let lease: PlaywrightBrowserLease | undefined;
  let page: Awaited<ReturnType<PlaywrightBrowserLease['browser']['newPage']>> | undefined;
  let cdp: Awaited<ReturnType<import('playwright').BrowserContext['newCDPSession']>> | undefined;
  try {
    lease = await acquirePlaywrightChromium(chromium, { executablePath, headless: true, timeout: 20_000, args: [...sandboxOptOutArgs(), '--use-angle=swiftshader', '--enable-unsafe-swiftshader'], });
    stage = 'navigation';
    page = await lease.browser.newPage({ viewport: { width, height } });
    let pageErrors = 0;
    page.on('pageerror', () => { pageErrors++; });
    await page.route(/^https?:\/\//i, (route) => route.abort('blockedbyclient'));
    await routeVendorAssets(page);
    cdp = await page.context().newCDPSession(page);
    const frames: ScreencastFrame[] = [];
    cdp.on('Page.screencastFrame', ({ data, metadata, sessionId }) => {
      const file = path.join(frameDir, `f${String(frames.length).padStart(6, '0')}.jpg`);
      fs.writeFileSync(file, Buffer.from(data, 'base64'));
      frames.push({ file, t: metadata.timestamp ?? Date.now() / 1000 });
      void cdp?.send('Page.screencastFrameAck', { sessionId }).catch(() => undefined);
    });
    await page.goto(pathToFileURL(path.resolve(playable)).href, { waitUntil: 'load', timeout: 15_000 });
    stage = 'record';
    await cdp.send('Page.startScreencast', { format: 'jpeg', quality: 92, maxWidth: width, maxHeight: height });
    await page.waitForTimeout((warmup + seconds) * 1000);
    await cdp.send('Page.stopScreencast');
    if (pageErrors > 0) {
      throw new Error(`CLIP_CAPTURE_PAGE_ERRORS: ${pageErrors}`);
    }
    stage = 'encode';
    const list = path.join(frameDir, 'frames.txt');
    fs.writeFileSync(list, concatList(frames, warmup, seconds));
    fs.mkdirSync(path.dirname(path.resolve(outFile)), { recursive: true });
    await execFileAsync(options.ffmpegPath ?? 'ffmpeg', [
      '-y', '-loglevel', 'error', '-f', 'concat', '-safe', '0', '-i', list, '-t', String(seconds),
      '-an', '-c:v', 'libx264', '-preset', 'medium', '-crf', '20', '-pix_fmt', 'yuv420p',
      '-vf', `fps=30,scale=${width}:${height}:force_original_aspect_ratio=decrease,pad=${width}:${height}:(ow-iw)/2:(oh-ih)/2`,
      '-movflags', '+faststart', outFile,
    ], { timeout: 300_000, killSignal: 'SIGKILL' });
  } catch (err) {
    if (err instanceof Error && err.message.startsWith('CLIP_CAPTURE_NO_FRAMES:')) throw err;
    throw new Error(`CLIP_CAPTURE_FAILED: ${stage}`, { cause: err });
  } finally {
    await cdp?.detach().catch(() => undefined);
    await (page as { close?: () => Promise<void> } | undefined)?.close?.().catch(() => undefined);
    await lease?.release();
    fs.rmSync(frameDir, { recursive: true, force: true });
  }
  const manifest: PlayableClipManifest = {
    file: path.resolve(outFile), kind: 'video', mime: 'video/mp4', loop: true, seconds, width, height,
    caption: options.caption ?? `Sinter preview: ${path.basename(path.dirname(path.resolve(playable)))}`,
  };
  fs.writeFileSync(`${outFile}.json`, `${JSON.stringify(manifest, null, 2)}\n`);
  return manifest;
}
