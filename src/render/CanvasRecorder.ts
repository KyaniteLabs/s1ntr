import fs from 'fs/promises';
import path from 'path';
import os from 'os';
import { formatError } from '../utils/errors.js';
import { VideoExporter } from '../export/VideoExporter.js';
import { HTMLWrapper } from '../utils/htmlWrapper.js';
import { Domain } from '../types/domains.js';
import { Logger } from '../utils/Logger.js';
import { ExportError } from '../errors/ExportError.js';
import { ValidationError } from '../errors/ValidationError.js';
import { getChromeArgs } from '../security/SandboxConfig.js';
import { resolveChromiumExecutablePath } from '../utils/browserAssetFallbacks.js';
import { missingChromiumError } from '../utils/browserPreflight.js';
import { isAllowedRenderRequestUrl, RENDER_ORIGIN } from './HeadlessRenderer.js';
import { hasVendorImportMap, inlineVendorAssets, isVendorAssetPath, readVendorAssetBytes, vendorAssetContentType } from '../utils/vendorAssets.js';
import { prepareBrowserScratch } from '../utils/scratchSpace.js';
import { launchChromium } from '../utils/playwrightBrowser.js';
import type { Route } from 'playwright';
export interface RecordingOptions { fps: number; duration: number; width: number; height: number; timeoutMs?: number; }
export interface RecordingConfig extends RecordingOptions { totalFrames: number; }
export function isValidWavBuffer(buf: Buffer, maxBytes: number): boolean {
  if (
    buf.length < 45
    || buf.length > maxBytes
    || buf.subarray(0, 4).toString('ascii') !== 'RIFF'
    || buf.subarray(8, 12).toString('ascii') !== 'WAVE'
  ) {
    return false;
  }
  const riffSize = buf.readUInt32LE(4);
  if (riffSize < 37 || 8 + riffSize !== buf.length) return false;
  let offset = 12;
  let foundFmt = false;
  let foundData = false;
  let blockAlign = 0;
  let dataBytes = 0;
  while (offset < buf.length) {
    if (offset + 8 > buf.length) return false;
    for (let k = 0; k < 4; k++) {
      const ch = buf[offset + k]!;
      if (ch < 0x20 || ch > 0x7e) return false;
    }
    const id = buf.subarray(offset, offset + 4).toString('ascii');
    const size = buf.readUInt32LE(offset + 4);
    const payloadStart = offset + 8;
    const payloadEnd = payloadStart + size;
    if (payloadEnd > buf.length) return false;
    if (id === 'fmt ') {
      if (foundFmt || size < 16) return false;
      const audioFormat = buf.readUInt16LE(payloadStart);
      const channels = buf.readUInt16LE(payloadStart + 2);
      const sampleRate = buf.readUInt32LE(payloadStart + 4);
      const byteRate = buf.readUInt32LE(payloadStart + 8);
      const fmtBlockAlign = buf.readUInt16LE(payloadStart + 12);
      const bitsPerSample = buf.readUInt16LE(payloadStart + 14);
      if (
        (audioFormat !== 1 && audioFormat !== 3)
        || channels < 1 || channels > 8
        || sampleRate < 8000 || sampleRate > 96000
        || ![8, 16, 24, 32].includes(bitsPerSample)
        || (audioFormat === 3 && bitsPerSample !== 32)
        || fmtBlockAlign !== channels * (bitsPerSample / 8)
        || byteRate !== sampleRate * fmtBlockAlign
      ) {
        return false;
      }
      blockAlign = fmtBlockAlign;
      foundFmt = true;
    } else if (id === 'data') {
      if (foundData || size === 0) return false;
      dataBytes = size;
      foundData = true;
    }
    const pad = size % 2;
    offset = payloadEnd === buf.length ? payloadEnd : payloadEnd + pad;
    if (offset > buf.length) return false;
  }
  return offset === buf.length && foundFmt && foundData && blockAlign > 0 && dataBytes >= blockAlign && dataBytes % blockAlign === 0;
}
export class CanvasRecorder {
  private readonly config: RecordingConfig;
  private readonly exporter: VideoExporter;
  constructor(options: RecordingOptions) {
    if (options.fps <= 0) throw new ValidationError('fps must be a positive number');
    if (options.duration <= 0) throw new ValidationError('duration must be a positive number');
    if (options.width <= 0) throw new ValidationError('width must be a positive number');
    if (options.height <= 0) throw new ValidationError('height must be a positive number');
    if (options.timeoutMs !== undefined && (!Number.isSafeInteger(options.timeoutMs) || options.timeoutMs <= 0 || options.timeoutMs > 2_147_483_647)) { throw new ValidationError('timeoutMs must be a positive timer duration in milliseconds'); }
    this.config = {
      fps: options.fps,
      duration: options.duration,
      width: options.width,
      height: options.height,
      ...(options.timeoutMs === undefined ? {} : { timeoutMs: options.timeoutMs }),
      totalFrames: Math.floor(options.fps * options.duration),
    };
    this.exporter = new VideoExporter();
  }
  getConfig(): RecordingConfig { return { ...this.config }; }
  async record(code: string, domain: Domain, outputPath: string): Promise<string> {
    const deadlineAt = this.config.timeoutMs ? Date.now() + this.config.timeoutMs : undefined;
    const expired = () => new ExportError('Canvas recording exceeded the export deadline', { format: 'video' });
    const remaining = (): number => {
      if (deadlineAt === undefined) return Infinity;
      const left = deadlineAt - Date.now();
      if (left <= 0) throw expired();
      return left;
    };
    const framesDir = await fs.mkdtemp(path.join(os.tmpdir(), 'sinter-frames-'));
    let stagingDir: string | undefined;
    try {
      const disableSandbox = process.env.LIMINAL_DISABLE_SANDBOX === 'true';
      const executablePath = resolveChromiumExecutablePath();
      if (!executablePath) throw missingChromiumError();
      const hadTmpDir = Object.prototype.hasOwnProperty.call(process.env, 'TMPDIR');
      const prevTmpDir = process.env.TMPDIR;
      const restoreTmpDir = () => {
        if (hadTmpDir) process.env.TMPDIR = prevTmpDir;
        else delete process.env.TMPDIR;
      };
      let browser: Awaited<ReturnType<typeof launchChromium>>;
      try {
        prepareBrowserScratch();
        browser = await launchChromium({ headless: true, executablePath, args: getChromeArgs({ forceDisableSandbox: disableSandbox }), ...(deadlineAt === undefined ? {} : { timeout: remaining() }), });
      } finally {
        restoreTmpDir();
      }
      let deadlineTimer: ReturnType<typeof setTimeout> | undefined;
      let wavBase64: string | null = null;
      const drive = async (): Promise<void> => {
        const page = await browser.newPage();
        await page.setViewportSize({ width: this.config.width, height: this.config.height });
        const mayUseStepper = domain === Domain.CINEMA || /__sinterStep|SinterCinema/.test(code);
        if (mayUseStepper) {
          await page.addInitScript(() => {
            (window as unknown as { __sinterStepMode?: boolean }).__sinterStepMode = true;
            let nowMs = 0;
            let nextId = 1_000_000;
            const queue = new Map<number, (ts: number) => void>();
            const realRafIds = new Set<number>();
            const origDateNow = Date.now.bind(Date);
            const origPerfNow = performance.now.bind(performance);
            const origRaf = window.requestAnimationFrame.bind(window);
            const origCaf = window.cancelAnimationFrame.bind(window);
            let active = false;
            Object.defineProperty(window, '__sinterVirtualClock', {
              configurable: true,
              value: {
                seek(ms: number) {
                  active = true;
                  nowMs = Math.max(0, Number(ms) || 0);
                  const pending = [...queue.values()];
                  queue.clear();
                  for (const fn of pending) {
                    try { fn(nowMs); } catch { /* pageerror handler records sketch errors */ }
                  }
                },
                now: () => (active ? nowMs : origPerfNow()),
              },
            });
            Date.now = () => (active ? Math.floor(nowMs) : origDateNow());
            performance.now = () => (active ? nowMs : origPerfNow());
            window.requestAnimationFrame = (cb: FrameRequestCallback) => {
              if (!active) {
                const id = origRaf((ts) => {
                  realRafIds.delete(id);
                  cb(ts);
                });
                realRafIds.add(id);
                return id;
              }
              const id = nextId++;
              queue.set(id, cb);
              return id;
            };
            window.cancelAnimationFrame = (id: number) => {
              queue.delete(id);
              if (!active || realRafIds.delete(id)) origCaf(id);
            };
          });
        }
        await page.route('**/*', (route) => {
          const url = route.request().url();
          if (url.startsWith(`${RENDER_ORIGIN}/`)) {
            void CanvasRecorder.servePrivateOrigin(route).catch((err) => {
              Logger.warn('CanvasRecorder', `Private origin request failed: ${url}`, err);
              void route.abort('failed').catch(() => undefined);
            });
            return;
          }
          if (isAllowedRenderRequestUrl(url)) {
            void route.continue().catch((err) => { Logger.debug('CanvasRecorder', 'Request continue failed:', err); });
            return;
          }
          Logger.warn('CanvasRecorder', `Blocked off-allowlist request: ${url}`);
          void route.abort('blockedbyclient').catch((err) => { Logger.debug('CanvasRecorder', 'Request abort failed:', err); });
        });
        const thrown: string[] = [];
        page.on('pageerror', (error) => { thrown.push(error instanceof Error ? error.message : String(error)); });
        const crashed = () => (thrown.length > 0
          ? new Error(`The sketch threw while recording: ${thrown[0]}`)
          : null);
        const wrapped = this.wrapForDomain(code, domain);
        const servedOrigin = hasVendorImportMap(wrapped) || wrapped.includes('/vendor/sinter-kits/') || mayUseStepper;
        if (servedOrigin) {
          await page.goto(`${RENDER_ORIGIN}/`, { waitUntil: 'domcontentloaded' });
        }
        const html = await inlineVendorAssets(wrapped, undefined, { keepImportMaps: servedOrigin });
        await page.setContent(html, { waitUntil: 'networkidle' });
        const mountSelector = (
          domain === Domain.CINEMA
          || domain === Domain.KINETIC
          || domain === Domain.SVG
          || domain === Domain.HTML
          || domain === Domain.FREEFORM
        )
          ? 'canvas, svg, [data-sinter-cinema-stage], [data-sinter-render-root]'
          : 'canvas';
        try {
          await page.waitForSelector(mountSelector, { timeout: 10000 });
        } catch (error) { throw crashed() ?? error; }
        const hasStepper = await page.evaluate(() => typeof (window as unknown as { __sinterStep?: unknown }).__sinterStep === 'function');
        const usePageComposite = domain === Domain.CINEMA || await page.evaluate(() => (
          document.querySelectorAll('canvas').length > 1
          || Boolean(document.querySelector('svg, [data-sinter-look], [data-sinter-cinema-stage]'))
        ));
        const frameIntervalMs = 1000 / this.config.fps;
        const startMs = performance.now();
        for (let frame = 0; frame < this.config.totalFrames; frame++) {
          const failure = crashed();
          if (failure) throw failure;
          if (hasStepper) {
            const t = frame / this.config.fps;
            await page.evaluate(({ tSec, fIdx, fpsVal }) => {
              const w = window as unknown as {
                __sinterVirtualClock?: { seek: (ms: number) => void };
                __sinterStep: (t: number, frame: number, fps: number) => unknown;
              };
              w.__sinterVirtualClock?.seek(tSec * 1000);
              return w.__sinterStep(tSec, fIdx, fpsVal);
            }, { tSec: t, fIdx: frame, fpsVal: this.config.fps });
          } else {
            const nextFrameTargetMs = startMs + (frame + 1) * frameIntervalMs;
            const frameDelay = Math.max(0, nextFrameTargetMs - performance.now());
            if (frameDelay > 0) {
              await page.evaluate((delay) => new Promise(resolve => setTimeout(resolve, delay)), frameDelay);
            }
          }
          const framePath = path.join(framesDir, `frame_${String(frame).padStart(5, '0')}.png`);
          if (usePageComposite) {
            await page.screenshot({ path: framePath, type: 'png' });
          } else {
            const canvas = await page.$('canvas');
            if (!canvas) {
              throw new Error(`Canvas disappeared during capture at frame ${frame} of ${this.config.totalFrames}`);
            }
            await canvas.screenshot({ path: framePath, type: 'png' });
          }
        }
        const maxWavBytes = 32 * 1024 * 1024;
        const maxWavBase64Chars = Math.ceil((maxWavBytes * 4) / 3) + 16;
        const wavCandidate = await page.evaluate((maxChars) => {
          const w = window as unknown as { __sinterRenderWav?: (sr: number) => string | null };
          const res = typeof w.__sinterRenderWav === 'function' ? w.__sinterRenderWav(44100) : null;
          if (typeof res === 'string' && res.length > maxChars) return '__SINTER_WAV_OVERSIZE__';
          return res;
        }, maxWavBase64Chars);
        if (wavCandidate === '__SINTER_WAV_OVERSIZE__') {
          Logger.warn('CanvasRecorder', 'Ignoring oversized procedural WAV payload; exporting silent video');
        } else if (typeof wavCandidate === 'string' && wavCandidate.length >= 60) {
          wavBase64 = wavCandidate;
        }
        const failure = crashed();
        if (failure) throw failure;
      };
      const captureAndClose = async (): Promise<void> => { try { await drive(); } finally { await browser.close(); } };
      if (deadlineAt === undefined) await captureAndClose();
      else {
        const killBrowserTree = () => {
          const pid = browser.process?.()?.pid;
          if (typeof pid === 'number' && pid > 0 && process.platform !== 'win32') {
            try { process.kill(-pid, 'SIGKILL'); return; } catch { /* fall back to direct kill */ }
          }
          browser.process?.()?.kill('SIGKILL');
        };
        try {
          const pending = new Promise<never>((_, reject) => { deadlineTimer = setTimeout(() => { killBrowserTree(); reject(expired()); }, remaining()); });
          await Promise.race([captureAndClose(), pending]);
          remaining();
        } finally {
          clearTimeout(deadlineTimer);
          if (deadlineTimer === undefined) killBrowserTree();
        }
      }
      const exporter = deadlineAt === undefined ? this.exporter : new VideoExporter({ deadlineAt });
      const outputDir = path.dirname(outputPath);
      await fs.mkdir(outputDir, { recursive: true });
      stagingDir = await fs.mkdtemp(path.join(outputDir, '.sinter-video-'));
      const stagedPath = path.join(stagingDir, path.basename(outputPath));
      const maxWavBytes = 32 * 1024 * 1024;
      let audioPath: string | null = null;
      if (wavBase64) {
        const decoded = Buffer.from(wavBase64, 'base64');
        if (isValidWavBuffer(decoded, maxWavBytes)) {
          audioPath = path.join(framesDir, 'procedural_audio.wav');
          await fs.writeFile(audioPath, decoded);
        } else {
          Logger.warn('CanvasRecorder', 'Ignoring invalid procedural WAV payload; exporting silent video');
        }
      }
      if (audioPath) {
        const silentVideoPath = path.join(stagingDir, 'video_silent.mp4');
        await exporter.framesToVideo(framesDir, silentVideoPath, this.config.fps);
        const silentProbe = await exporter.probe(silentVideoPath);
        try {
          await exporter.addAudio(silentVideoPath, audioPath, stagedPath);
          const muxProbe = await exporter.probe(stagedPath);
          const minAllowedDur = Math.max(0, silentProbe.durationSec - (1 / this.config.fps) - 0.1);
          if (muxProbe.durationSec < minAllowedDur) {
            throw new ExportError(
              `Muxed audio truncated video from ${silentProbe.durationSec.toFixed(3)}s to ${muxProbe.durationSec.toFixed(3)}s`,
              { format: 'video' },
            );
          }
          await fs.rm(silentVideoPath, { force: true });
        } catch (audioErr) {
          if (
            (deadlineAt !== undefined && Date.now() >= deadlineAt)
            || (audioErr instanceof ExportError && /deadline|SIGKILL|exceeding its/i.test(audioErr.message))
          ) {
            throw audioErr;
          }
          Logger.warn('CanvasRecorder', 'Audio mux failed; exporting silent video instead:', this.formatErrorMessage(audioErr));
          await fs.rm(stagedPath, { force: true }).catch(() => undefined);
          await fs.rename(silentVideoPath, stagedPath);
        }
      } else {
        await exporter.framesToVideo(framesDir, stagedPath, this.config.fps);
      }
      const probed = await exporter.probe(stagedPath);
      const expectedSec = this.config.totalFrames / this.config.fps;
      if (probed && Number.isFinite(probed.durationSec) && probed.durationSec + (0.75 / this.config.fps) < expectedSec) {
        throw new Error(`Recorded video truncated: expected ${expectedSec.toFixed(3)}s, got ${probed.durationSec.toFixed(3)}s`);
      }
      remaining();
      await fs.rename(stagedPath, outputPath);
      return outputPath;
    } finally {
      for (const directory of [framesDir, stagingDir]) {
        if (!directory) continue;
        try {
          await fs.rm(directory, { recursive: true, force: true });
        } catch (error) { Logger.error('CanvasRecorder', 'Cleanup failed:', this.formatErrorMessage(error)); }
      }
    }
  }
  private static async servePrivateOrigin(route: Route): Promise<void> {
    const url = route.request().url();
    const pathname = new URL(url).pathname;
    if (pathname === '/') {
      await route.fulfill({ status: 200, contentType: 'text/html; charset=utf-8', body: '<!doctype html><html><head></head><body></body></html>' });
    } else if (isVendorAssetPath(pathname)) {
      await route.fulfill({ status: 200, contentType: vendorAssetContentType(pathname), body: await readVendorAssetBytes(pathname) });
    } else {
      Logger.warn('CanvasRecorder', `Blocked private-origin request: ${url}`);
      await route.abort('blockedbyclient');
    }
  }
  buildFrameCaptureScript(_domain: string): string {
    return `
      const canvas = document.querySelector('canvas');
      if (!canvas) return null;
      return canvas.toDataURL('image/png');
    `;
  }
  private formatErrorMessage(error: unknown): string { return formatError('CanvasRecorder', error); }
  private wrapForDomain(code: string, domain: Domain): string {
    if (domain === Domain.THREE && HTMLWrapper.isAlreadyWrapped(code)) {
      return /__sinterStep|SinterCinema/.test(code)
        ? HTMLWrapper.injectIntoHead(code, '<script>window.__sinterStepMode=true;</script>', 'start')
        : code;
    }
    const wrapDomain = domain === Domain.GLSL ? 'shader' : domain;
    const wrapped = HTMLWrapper.wrap(code, { domain: wrapDomain as import('../utils/htmlWrapper.js').Domain });
    if (domain === Domain.CINEMA || /__sinterStep|SinterCinema/.test(code)) {
      return HTMLWrapper.injectIntoHead(wrapped, '<script>window.__sinterStepMode=true;</script>', 'start');
    }
    return wrapped;
  }
}
