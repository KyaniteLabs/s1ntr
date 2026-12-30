import { classifyRenderFailure } from './RenderFailureCause.js';
import { artOnlyClip } from './artOnlyClip.js';
import { createHash, randomBytes } from 'node:crypto';
import os from 'node:os';
import type { Browser, Page, BrowserContext, ConsoleMessage } from 'playwright';
import { HTMLWrapper } from '../utils/htmlWrapper.js';
import { isAlreadyWrapped, stripToMarkup } from '../core/validators/types.js';
import { hasVendorImportMap, inlineVendorAssets, isVendorAssetPath, readVendorAssetBytes, vendorAssetContentType } from '../utils/vendorAssets.js';
import { failureLogger } from '../harness/FailureLogger.js';
import { Logger } from '../utils/Logger.js';
import { RenderEvidence } from '../core/types/GenerationEvaluation.js';
import { getPinnedBrowserAssetForUrl, resolveChromiumExecutablePath } from '../utils/browserAssetFallbacks.js';
import { missingChromiumError } from '../utils/browserPreflight.js';
import { getChromeArgs, isNetworkIsolatedRenderEnabled, launchPlaywrightChromium } from '../security/SandboxConfig.js';
import { runInSandbox } from '../sandbox/index.js';
import type { EngineDomainString } from '../types/domains.js';
import { summarizeAudioCapture } from './AudioEvidence.js';
import { decodeImagePixels } from './DecodedImageVisibility.js';
import { musicRuntimeScript } from '../core/wrappers/musicRuntime.js';
import { BLENDER_DEFAULT_TIMEOUT_MS, renderBlender } from './BlenderRenderer.js';
import { renderNextDomain } from './NextDomainRenderer.js';
import { nextDomainActive } from '../config/nextDomains.js';
import { RevideoRenderer } from './RevideoRenderer.js';
import { isAllowedRenderRequestUrl, RENDER_ORIGIN, engineLoadTimeoutError } from './RenderUrlPolicy.js';
export { isAllowedRenderRequestUrl, RENDER_ORIGIN, engineLoadTimeoutError } from './RenderUrlPolicy.js';
import { audioCapturePageInit } from './AudioCapturePageInit.js';
import { probeInteraction, settleInteractionProbe } from './PageProbes.js';
export { probeFrameLit } from './PageProbes.js';
export { probeInteraction, settleInteractionProbe } from './PageProbes.js';
export type { InteractionTarget, InteractionObservation } from './PageProbes.js';
import { CSP_COSMETIC_BLOCK, PLAY_BUTTON, readPlaybackState, type PlaybackState } from './PlaybackState.js';
export type RenderDomain = Extract<EngineDomainString, 'p5' | 'three' | 'glsl' | 'hydra' | 'strudel' | 'tone' | 'svg' | 'html' | 'dataviz' | 'cinema' | 'freeform' | 'custom' | 'ascii' | 'kinetic' | 'textgen' | 'hyperframes' | 'revideo' | 'blender' | 'nbe' | 'datamosh' | 'unknown'>;
export interface RenderOptions {
  width?: number;
  height?: number;
  timeout?: number;
  hardDeadlineMs?: number;
  renderTimeoutMs?: number;
  waitForStabilization?: boolean;
  stabilizationTime?: number;
  lateCaptureDelay?: number;
  audioCaptureMs?: number;
  arcHorizonMs?: number;
  arcWallBudgetMs?: number;
  nbeConvergenceTimeoutMs?: number;
  domain?: RenderDomain;
  keepPageOpen?: boolean;
  omitBackground?: boolean;
  networkPolicy?: 'assets-only' | 'isolated';
  maximumOutputBytes?: number;
  maximumEventListeners?: number;
  maximumEvents?: number;
  maximumTimers?: number;
  maximumAudioContexts?: number;
  maximumHeapBytes?: number;
  maximumDurationMs?: number;
  observeInteraction?: boolean;
}
export interface RenderSandboxPreflight {
  readonly sourceDigest: string;
  readonly networkPolicy: 'isolated';
  readonly realtimeTransportsDenied: true;
  readonly outputLimitEnforced: true;
}
export interface ScreenshotResult { buffer: Buffer; width: number; height: number; success: boolean; error?: string; }
export interface AudioCaptureResult { samples: Float32Array; sampleRate: number; duration: number; success: boolean; error?: string; warnings?: string[]; }
export interface RenderResult {
  rendered?: boolean;
  setupDeadline?: boolean;
  arc?: { horizonMs: number; reachedMs: number; wallMs: number };
  page?: Page;
  screenshot?: ScreenshotResult;
  lateScreenshot?: ScreenshotResult;
  audio?: AudioCaptureResult;
  success: boolean;
  failureKind?: string;
  error?: string;
  logs: string[];
  errors: string[];
  pageErrors: string[];
  containment?: NonNullable<RenderEvidence['containment']>;
  rendererEnvironmentDigest?: string;
  playback?: NonNullable<RenderEvidence['playback']>;
  interaction?: NonNullable<RenderEvidence['interaction']>;
}
type RenderPostRunCensus = NonNullable< NonNullable<RenderEvidence['containment']>['postRunCensus']>;
const DEFAULT_OPTIONS: Required<RenderOptions> = {
  width: 800,
  height: 600,
  timeout: 30000,
  hardDeadlineMs: 0,
  renderTimeoutMs: 60_000,
  waitForStabilization: true,
  stabilizationTime: 500,
  lateCaptureDelay: 3000,
  audioCaptureMs: 0,
  arcHorizonMs: 0,
  arcWallBudgetMs: 12_000,
  nbeConvergenceTimeoutMs: 8_000,
  domain: 'unknown',
  keepPageOpen: false,
  omitBackground: false,
  networkPolicy: 'assets-only',
  maximumOutputBytes: 2 * 1024 * 1024,
  maximumEventListeners: 4096,
  maximumEvents: 100_000,
  maximumTimers: 2048,
  maximumAudioContexts: 8,
  maximumHeapBytes: 256 * 1024 * 1024,
  maximumDurationMs: 60_000,
  observeInteraction: false,
};
const HYDRA_OPTIONS = { width: 1280, height: 800 };
const CINEMA_OPTIONS = { width: 1280, height: 720 };
function domainRequiresCanvas(domain: RenderDomain): boolean { return domain === 'p5' || domain === 'three' || domain === 'glsl' || domain === 'hydra' || domain === 'cinema'; }
export function computeRendererEnvironmentDigest(executablePath: string, version: string): string { return createHash('sha256').update(JSON.stringify({ engine: 'playwright-chromium', executablePath, version })).digest('hex'); }
export class HeadlessRenderer {
  private browser: Browser | null = null;
  private initializing: Promise<void> | null = null;
  private context: BrowserContext | null = null;
  private permissionsCleared = false;
  private rendererEnvironmentDigest?: string;
  private static readonly BROWSER_CLOSE_GRACE_MS = 4_000;
  private static readonly realCloseTimeout = globalThis.setTimeout.bind(globalThis);
  private static async withCloseGrace(op: Promise<unknown> | undefined, label: string): Promise<void> {
    if (!op) return;
    let timer: ReturnType<typeof setTimeout> | undefined;
    try {
      await Promise.race([
        op.catch((err) => { Logger.debug('HeadlessRenderer', `${label} close error during shutdown:`, err); }),
        new Promise<void>((resolve) => {
          timer = HeadlessRenderer.realCloseTimeout(resolve, HeadlessRenderer.BROWSER_CLOSE_GRACE_MS);
          timer.unref?.();
        }),
      ]);
    } finally {
      if (timer !== undefined) clearTimeout(timer);
    }
  }
  private static instance: HeadlessRenderer | null = null;
  static getInstance(): HeadlessRenderer {
    if (!HeadlessRenderer.instance) { HeadlessRenderer.instance = new HeadlessRenderer(); }
    return HeadlessRenderer.instance;
  }
  preflightSandbox(code: string, options: RenderOptions): RenderSandboxPreflight {
    if (options.networkPolicy !== 'isolated') { throw new Error('RENDER_SANDBOX_NETWORK_ISOLATION_REQUIRED'); }
    const bytes = Buffer.byteLength(code, 'utf8');
    if (!options.maximumOutputBytes || bytes > options.maximumOutputBytes) { throw new Error('RENDER_OUTPUT_BYTES_EXCEEDED'); }
    return Object.freeze({ sourceDigest: createHash('sha256').update(code).digest('hex'), networkPolicy: 'isolated' as const, realtimeTransportsDenied: true as const, outputLimitEnforced: true as const, });
  }
  // eslint-disable-next-line @typescript-eslint/require-await
  static async probeRendererEnvironmentDigest(): Promise<string> {
    const executablePath = HeadlessRenderer.resolveChromiumExecutable();
    if (!executablePath) throw missingChromiumError();
    const { chromium } = await import('playwright');
    const browser = await launchPlaywrightChromium(chromium, { headless: true, executablePath, args: getChromeArgs({ forceDisableSandbox: process.env.LIMINAL_DISABLE_SANDBOX === 'true' }) });
    try {
      return computeRendererEnvironmentDigest(executablePath, typeof browser.version === 'function' ? browser.version() : 'unknown');
    } finally { await HeadlessRenderer.withCloseGrace(browser.close(), 'Probe browser'); }
  }
  private static resolveChromiumExecutable(): string | undefined { return resolveChromiumExecutablePath(); }
  async initialize(): Promise<void> {
    if (this.browser && this.context) return;
    this.initializing ??= this.launchBrowserAndContext().finally(() => { this.initializing = null; });
    return this.initializing;
  }
  private async launchBrowserAndContext(): Promise<void> {
    try {
      if (!this.browser) {
        const executablePath = HeadlessRenderer.resolveChromiumExecutable();
        if (!executablePath) { throw missingChromiumError(); }
        const disableSandbox = process.env.LIMINAL_DISABLE_SANDBOX === 'true';
        const { chromium } = await import('playwright');
        this.browser = await launchPlaywrightChromium(chromium, { headless: true, executablePath, args: getChromeArgs({ forceDisableSandbox: disableSandbox }), });
        const launched = this.browser;
        if (typeof launched.on === 'function') { launched.on('disconnected', () => { if (this.browser === launched) { this.browser = null; this.context = null; } }); }
        const browserVersion = typeof this.browser.version === 'function' ? this.browser.version() : 'unknown';
        this.rendererEnvironmentDigest = computeRendererEnvironmentDigest(executablePath, browserVersion);
      }
      this.context = await HeadlessRenderer.newRenderContext(this.browser);
      if (typeof this.context.clearPermissions === 'function') {
        await this.context.clearPermissions();
        this.permissionsCleared = true;
      }
      Logger.info('HeadlessRenderer', 'Browser initialized');
    } catch (error) {
      if (this.browser && !this.context) {
        const orphan = this.browser;
        this.browser = null;
        await orphan.close().catch(() => undefined);
      }
      Logger.error('HeadlessRenderer', 'Failed to initialize browser:', error);
      throw new Error(`Failed to initialize headless browser: ${error instanceof Error ? error.message : 'unknown error'}`,
        { cause: error instanceof Error ? error : undefined });
    }
  }
  private static newRenderContext(browser: Browser): Promise<BrowserContext> {
    return browser.newContext({ viewport: { width: 1280, height: 720 }, deviceScaleFactor: 1, serviceWorkers: 'block', acceptDownloads: false, });
  }
  static detectDomain(code: string): RenderDomain {
    const trimmed = code.trim();
    if (/data-revideo-timeline-preview|@revideo\/(?:core|2d)/.test(code)) return 'revideo';
    if (/^\s*(?:import\s+bpy\b|from\s+bpy\b)/m.test(code)) return 'blender';
    if (/\bSinterCinema\s*\.\s*create\s*\(/.test(code) || /\b__sinterStep\b/.test(code) || code.includes('data-sinter-cinema-stage')) return 'cinema';
    if (code.includes('function setup()') || code.includes('createCanvas') || code.includes('draw()')) { return 'p5'; }
    if (code.includes('THREE.') || code.includes('WebGLRenderer') || code.includes('Scene()')) { return 'three'; }
    if (code.includes('void main') && code.includes('gl_FragColor')) { return 'glsl'; }
    if (code.includes('.out(o0)') || code.includes('src(o0)') || code.includes('osc(')) { return 'hydra'; }
    if (code.includes('.s(') && (code.includes('stack') || code.includes('$:') || code.includes('note('))) { return 'strudel'; }
    if (code.includes('Tone.') || code.includes('Synth') || code.includes('synth')) { return 'tone'; }
    if (/^<svg\b/i.test(trimmed)) { return 'svg'; }
    const isHtmlDocument = isAlreadyWrapped(trimmed) || /<html\b/i.test(stripToMarkup(code));
    const isHtmlFragment = /^<[a-z][\w:-]*(?:\s|>|\/>)/i.test(trimmed) && /<\/[a-z][\w:-]*>/i.test(code);
    if (isHtmlDocument || isHtmlFragment) {
      return /@keyframes\b|\banimation\s*:/i.test(code) ? 'kinetic' : 'html';
    }
    if (/^[\s\S]*[/\\|_~^*#%+=.-][\s\S]*\n[\s\S]*[/\\|_~^*#%+=.-]/.test(code) && !/[{};=]/.test(code)) { return 'ascii'; }
    return 'unknown';
  }
  private static async renderRevideoScene(code: string, maximumOutputBytes: number, timeoutMs: number, signal: AbortSignal): Promise<RenderResult> {
    if (Buffer.byteLength(code) > maximumOutputBytes) {
      const error = 'RENDER_OUTPUT_BYTES_EXCEEDED';
      return { rendered: false, success: false, error, logs: [], errors: [error], pageErrors: [] };
    }
    try {
      const stills = await new RevideoRenderer().renderStills(code, { fps: 30, width: 960, height: 540, timeoutMs, signal });
      const shot = (buffer: Buffer): ScreenshotResult => ({ buffer, width: stills.width, height: stills.height, success: true });
      const c = stills.containment;
      const containment: NonNullable<RenderEvidence['containment']> = {
        networkIsolated: c.networkIsolated, permissionsDenied: c.permissionsDenied,
        cleanupSucceeded: c.cleanupSucceeded, blockedRequests: c.blockedRequests,
        routeInstalled: c.networkIsolated, timeoutEnforced: true,
        outputLimitEnforced: true, outputBytes: Buffer.byteLength(code), assetDigests: [],
      };
      return { rendered: true, success: true, screenshot: shot(stills.early), lateScreenshot: shot(stills.late),
        logs: [`revideo scene: ${stills.durationSeconds.toFixed(2)} s`], errors: [], pageErrors: [], containment };
    } catch (err) {
      const error = `Revideo render failed: ${err instanceof Error ? err.message : String(err)}`;
      return { success: false, error, logs: [], errors: [error], pageErrors: [] };
    }
  }
  private static readonly PRESERVE_DRAWING_BUFFER_SCRIPT =
    '<script>(function(){const o=HTMLCanvasElement.prototype.getContext;' + 'HTMLCanvasElement.prototype.getContext=function(t,a){'
    + 'if(t==="webgl"||t==="webgl2"||t==="experimental-webgl"){'
    + 'return o.call(this,t,Object.assign({},a||{},{preserveDrawingBuffer:true}));}'
    + 'return o.call(this,t,a);};})();</script>';
  private static injectPreserveDrawingBuffer(html: string): string {
    return HTMLWrapper.injectIntoHead(html, HeadlessRenderer.PRESERVE_DRAWING_BUFFER_SCRIPT, 'start');
  }
  private static async renderBlenderScript(code: string, timeoutMs: number, signal?: AbortSignal): Promise<RenderResult> {
    const result = await renderBlender(code, { timeoutMs, signal });
    if (!result.success || !result.png) {
      const error = result.error ?? 'Blender render failed';
      return { success: false, error, failureKind: result.failureKind, logs: result.logs, errors: [error], pageErrors: [] };
    }
    const shot: ScreenshotResult = { buffer: result.png, width: result.width ?? 0, height: result.height ?? 0, success: true, };
    const isolated = result.sandbox === 'bwrap';
    const containment: NonNullable<RenderEvidence['containment']> = {
      networkIsolated: isolated, permissionsDenied: isolated, cleanupSucceeded: true,
      blockedRequests: 0, routeInstalled: false, timeoutEnforced: true,
      outputLimitEnforced: true, outputBytes: Buffer.byteLength(code), assetDigests: [],
    };
    return { rendered: true, success: true, screenshot: shot, lateScreenshot: shot, logs: result.logs, errors: [], pageErrors: [], containment };
  }
  async render(code: string, options: RenderOptions = {}): Promise<RenderResult> {
    const nextDomain = options.domain === 'datamosh' || (typeof options.domain === 'string' && nextDomainActive(options.domain));
    const nativeBudget = options.domain === 'blender'
      ? options.renderTimeoutMs ?? BLENDER_DEFAULT_TIMEOUT_MS
      : options.domain === 'revideo' || nextDomain
        ? options.renderTimeoutMs ?? (nextDomain ? options.timeout : undefined) ?? DEFAULT_OPTIONS.renderTimeoutMs
        : undefined;
    const hardMs = options.hardDeadlineMs || nativeBudget || ((options.timeout ?? DEFAULT_OPTIONS.timeout) + (options.arcWallBudgetMs ?? 0) + (options.lateCaptureDelay ?? DEFAULT_OPTIONS.lateCaptureDelay ?? 0)
      + (options.audioCaptureMs ?? 0) + 30_000);
    const controller = new AbortController();
    const hold: { page?: Page; context?: BrowserContext; candidateStarted?: boolean } = {};
    let timer: NodeJS.Timeout | undefined;
    const expired = new Promise<'expired'>((resolve) => { timer = setTimeout(() => { controller.abort(); resolve('expired'); }, hardMs); });
    const work = this.renderGuarded(code, options, hold, controller.signal, Math.min(hardMs, nativeBudget ?? hardMs));
    try {
      const winner = await Promise.race([work, expired]);
      if (winner !== 'expired') return winner;
    } finally {
      clearTimeout(timer);
    }
    const codePrefix = nativeBudget === undefined ? 'RENDER_HARD_DEADLINE' : 'RENDER_TIMEOUT';
    const error = `${codePrefix}: render exceeded ${hardMs} ms`;
    void (hold.context ?? hold.page)?.close().catch(() => undefined);
    return { success: false, error, setupDeadline: nativeBudget === undefined && !hold.candidateStarted, logs: [], errors: [error], pageErrors: [] };
  }
  private async renderGuarded(code: string, options: RenderOptions, hold: { page?: Page; context?: BrowserContext; candidateStarted?: boolean }, signal: AbortSignal, nativeTimeoutMs: number): Promise<RenderResult> {
    if ((options.domain as string | undefined) === 'meta' || options.domain === 'custom') options = { ...options, domain: 'freeform' };
    if (options.domain === 'revideo' && !/data-revideo-timeline-preview/.test(code)) {
      return HeadlessRenderer.renderRevideoScene(code, options.maximumOutputBytes ?? DEFAULT_OPTIONS.maximumOutputBytes, nativeTimeoutMs, signal);
    }
    if (options.domain === 'revideo' || /data-revideo-timeline-preview/.test(code)
      || ((!options.domain || options.domain === 'unknown') && HeadlessRenderer.detectDomain(code) === 'revideo')) {
      const error = 'Revideo scene not rendered: wrapper is an approximation';
      return { rendered: false, success: false, error, logs: [], errors: [error], pageErrors: [] };
    }
    if (options.domain === 'datamosh' || (typeof options.domain === 'string' && nextDomainActive(options.domain))) {
      return renderNextDomain(options.domain, code, process.env, { timeoutMs: nativeTimeoutMs, maximumOutputBytes: options.maximumOutputBytes ?? DEFAULT_OPTIONS.maximumOutputBytes, signal, });
    }
    const detectedDomain = options.domain === 'unknown' || !options.domain ? HeadlessRenderer.detectDomain(code) : options.domain;
    if (detectedDomain === 'blender') {
      if (options.domain === 'blender') return HeadlessRenderer.renderBlenderScript(code, nativeTimeoutMs, signal);
      const error = 'bpy script detected; Blender renders only run for an explicit blender domain';
      return { rendered: false, success: false, error, logs: [], errors: [error], pageErrors: [] };
    }
    const isHydra = detectedDomain === 'hydra';
    const opts = { ...DEFAULT_OPTIONS, ...(isHydra ? HYDRA_OPTIONS : detectedDomain === 'cinema' ? CINEMA_OPTIONS : {}), ...options, domain: detectedDomain, };
    const logs: string[] = [];
    const errors: string[] = [];
    const pageErrors: string[] = [];
    const threw = () => (pageErrors.length > 0 ? `The page threw: ${pageErrors[0]}` : undefined);
    const naming = (message: string) => (pageErrors.length > 0 ? `${message}. ${threw()}` : message);
    const assetDigests = new Set<string>();
    let pagesBefore = 0;
    const containment: NonNullable<RenderEvidence['containment']> = {
      networkIsolated: false,
      permissionsDenied: this.permissionsCleared,
      cleanupSucceeded: false, blockedRequests: 0,
      routeInstalled: false, timeoutEnforced: false, outputLimitEnforced: false,
      outputBytes: Buffer.byteLength(code),
      assetDigests: [],
    };
    let page: Page | undefined;
    let ownedContext: BrowserContext | undefined;
    let busyMeter: { read: () => Promise<number | null>; detach: () => Promise<void> } | undefined;
    let keepPage = false;
    let playback: RenderResult['playback'];
    let interaction: RenderResult['interaction'];
    const startedAt = Date.now();
    let renderClockAt = startedAt;
    try {
      if (Buffer.byteLength(code) > opts.maximumOutputBytes) { throw new Error('RENDER_OUTPUT_BYTES_EXCEEDED'); }
      containment.outputLimitEnforced = true;
      await this.initialize();
      signal.throwIfAborted();
      renderClockAt = Date.now();
      containment.permissionsDenied = this.permissionsCleared;
      const sharedContext = this.context;
      if (!sharedContext) { throw new Error('Browser context not initialized'); }
      if (opts.networkPolicy === 'isolated') {
        if (!this.browser) throw new Error('Browser not initialized');
        ownedContext = await HeadlessRenderer.newRenderContext(this.browser);
        hold.context = ownedContext;
        signal.throwIfAborted();
        containment.permissionsDenied = false;
        await ownedContext.clearPermissions();
        containment.permissionsDenied = true;
      }
      signal.throwIfAborted();
      const renderContext = ownedContext ?? sharedContext;
      pagesBefore = typeof renderContext.pages === 'function' ? renderContext.pages().length : 0;
      page = await renderContext.newPage();
      hold.page = page;
      signal.throwIfAborted();
      busyMeter = await HeadlessRenderer.startBusyMeter(page);
      const readBusyMs = busyMeter.read;
      const arcClock = await this.installArcClock(page, opts);
      if (typeof page.addInitScript === 'function') {
        await page.addInitScript(() => {
          const orig = HTMLCanvasElement.prototype.getContext;
          HTMLCanvasElement.prototype.getContext = function(this: HTMLCanvasElement, type: string, attrs?: Record<string, unknown>) {
            if (type === 'webgl' || type === 'webgl2' || type === 'experimental-webgl') { return orig.call(this, type, { ...(attrs || {}), preserveDrawingBuffer: true }); }
            return orig.call(this, type, attrs);
          } as typeof orig;
        });
      }
      const timerLimit = arcClock
        ? opts.maximumTimers * Math.max(1, Math.ceil(opts.arcHorizonMs / Math.max(1, opts.stabilizationTime + opts.lateCaptureDelay)))
        : opts.maximumTimers;
      const probeToken = randomBytes(16).toString('hex');
      const guardsInstalled = await this.installContainmentGuards(page, { ...opts, maximumTimers: timerLimit }, ownedContext, probeToken);
      containment.routeInstalled = await this.installLocalAssetFallbacks(ownedContext ?? page, opts.networkPolicy,
        () => { containment.blockedRequests = (containment.blockedRequests ?? 0) + 1; }, digest => assetDigests.add(digest));
      containment.networkIsolated = opts.networkPolicy === 'isolated' && containment.routeInstalled && guardsInstalled;
      containment.timeoutEnforced = Number.isFinite(opts.timeout) && opts.timeout > 0;
      await page.setViewportSize({ width: opts.width, height: opts.height });
      page.on('console', (msg: ConsoleMessage) => {
        if (msg.type() === 'error' && CSP_COSMETIC_BLOCK.test(msg.text())) {
          logs.push(`[warn] blocked by sandbox CSP: ${msg.text()}`);
          return;
        }
        const log = `[${msg.type()}] ${msg.text()}`;
        logs.push(log);
        if (msg.type() === 'error') { errors.push(msg.text()); }
      });
      page.on('pageerror', (error: Error) => { errors.push(error.message); pageErrors.push(error.message); });
      const domain = opts.domain;
      const html = HTMLWrapper.wrap(code, {
        domain: domain === 'glsl'
          ? 'shader'
          : domain === 'textgen'
            ? 'ascii'
            : domain === 'kinetic' || domain === 'dataviz' || domain === 'freeform' || domain === 'custom' || domain === 'nbe'
              ? 'html'
              : domain === 'unknown' || domain === 'datamosh' ? undefined : domain
      });
      let renderSource = html;
      if (domainRequiresCanvas(domain)) { renderSource = HeadlessRenderer.injectPreserveDrawingBuffer(renderSource); }
      if (domain === 'tone' || domain === 'strudel') { renderSource = HTMLWrapper.injectIntoHead(renderSource, HeadlessRenderer.audioCaptureScript(HeadlessRenderer.audioWindowMs(opts)), 'start'); }
      if (domain === 'nbe') { renderSource = HTMLWrapper.injectIntoHead(renderSource, HeadlessRenderer.NBE_CONVERGENCE_HOOK, 'start'); }
      const mayHaveCinemaStep = domain === 'cinema' || /__sinterStep|SinterCinema/.test(code);
      if (mayHaveCinemaStep) {
        renderSource = HTMLWrapper.injectIntoHead(renderSource, '<script>window.__sinterStepMode=true;</script>', 'start');
      }
      const hasImportMap = hasVendorImportMap(renderSource);
      const servedOrigin = containment.routeInstalled && typeof page.goto === 'function'
        && (hasImportMap || /<iframe\b[^>]*\bsrcdoc=/i.test(renderSource));
      if (servedOrigin) {
        await page.goto(`${RENDER_ORIGIN}/`, { waitUntil: 'domcontentloaded', timeout: opts.timeout });
      }
      const renderHtml = await inlineVendorAssets(renderSource, (digest) => { assetDigests.add(digest); }, { keepImportMaps: servedOrigin && hasImportMap });
      signal.throwIfAborted();
      hold.candidateStarted = true;
      try {
        await page.setContent(renderHtml, { waitUntil: 'domcontentloaded', timeout: opts.timeout });
      } catch (err) { throw engineLoadTimeoutError(renderHtml, err, opts.timeout) ?? err; }
      if (domainRequiresCanvas(domain)) {
        const canvasReady = await this.waitForCanvas(page, opts.timeout);
        if (!canvasReady) {
          const error = `Canvas not found or timed out for ${domain} render`;
          logs.push(`[warn] ${error}`);
          errors.push(error);
          return { success: false, error: naming(error), logs, errors, pageErrors, containment, };
        }
      if (domain === 'hydra') {
          const frameReady = await this.waitForLitCanvasScreenshot(page, opts.timeout);
          if (!frameReady) {
            const error = `Hydra failed to render within timeout (blank output)`;
            logs.push(`[warn] ${error}`);
            errors.push(error);
            return { success: false, error: naming(error), logs, errors, pageErrors, containment, };
          }
        } else if (domain === 'three' || domain === 'glsl' || domain === 'p5') {
          const frameLit = await this.waitForLitCanvasScreenshot(page, Math.min(opts.timeout, HeadlessRenderer.SOFT_FIRST_FRAME_MS));
          if (!frameLit) logs.push(`[warn] no lit ${domain} frame within ${HeadlessRenderer.SOFT_FIRST_FRAME_MS} ms; capturing anyway`);
        }
      }
      if (domain === 'tone' || domain === 'strudel') {
        const playbackReceipt = await this.triggerAudioPlayback(page, domain);
        playback = { controlsAccessible: playbackReceipt.controlsAccessible, started: playbackReceipt.started };
        if (playbackReceipt.warning) {
          logs.push(`[warn] ${playbackReceipt.warning}`);
          errors.push(playbackReceipt.warning);
        }
      }
      const readNbeSignals = (page: Page) => page.evaluate(() => (window as unknown as { __nbeConverged?: number }).__nbeConverged ?? 0).catch(() => 0);
      if (domain === 'nbe') {
        const limit = Number.isFinite(opts.nbeConvergenceTimeoutMs) ? opts.nbeConvergenceTimeoutMs : DEFAULT_OPTIONS.nbeConvergenceTimeoutMs;
        const waitMs = Math.min(opts.timeout, limit);
        let message: string | undefined;
        const deadline = Date.now() + waitMs;
        for (;;) {
          const status = await page.evaluate(() => {
            const engine = (window as unknown as { sinterEngine?: { state: string; error?: string } }).sinterEngine;
            return {
              id: document.documentElement.getAttribute('data-sinter-engine'),
              state: engine?.state, error: engine?.error,
              signals: (window as unknown as { __nbeConverged?: number }).__nbeConverged ?? 0,
            };
          });
          if (status.id && status.state === 'failed') {
            message = `ENGINE_FAILED:${status.id}: ${status.error ?? 'unknown failure'}`;
            break;
          }
          if (status.signals > 0 && (!status.id || status.state === 'ready')) break;
          if (Date.now() >= deadline) {
            message = status.id && status.state !== 'ready'
              ? `ENGINE_NOT_READY:${status.id}: not ready within ${waitMs} ms`
              : `NBE_NOT_CONVERGED: no "nbe:converged" message within ${waitMs} ms`;
            break;
          }
          await page.waitForTimeout(250);
        }
        if (message) {
          errors.push(message); pageErrors.push(message);
        }
      }
      const activePage = page;
      const cinemaStepped = mayHaveCinemaStep && typeof activePage.evaluate === 'function' && (
        domain === 'cinema' || await Promise.resolve()
          .then(() => activePage.evaluate(() => typeof (window as unknown as { __sinterStep?: unknown }).__sinterStep === 'function'))
          .then(v => v === true)
          .catch(() => false)
      );
      if (cinemaStepped) {
        const earlyT = 0.85;
        await page.evaluate((tSec) => {
          const w = window as unknown as { __sinterStep?: (t: number, frame: number, fps: number) => unknown };
          if (typeof w.__sinterStep === 'function') w.__sinterStep(tSec, Math.round(tSec * 30), 30);
        }, earlyT).catch(() => undefined);
      } else if (opts.waitForStabilization) { await page.waitForTimeout(opts.stabilizationTime); }
      const screenshot = await this.captureScreenshot(page, opts);
      if (!screenshot.success && screenshot.error) {
        logs.push(`[warn] ${screenshot.error}`);
        errors.push(screenshot.error);
      }
      const stageTimeout = Math.min(opts.timeout, 2_000);
      let stagePaint = domain === 'hyperframes' && screenshot.success ? await this.hyperFramesStagePaints(page, stageTimeout) : undefined;
      let lateScreenshot: ScreenshotResult | undefined;
      let arc: RenderResult['arc'];
      if (screenshot.success && opts.waitForStabilization) {
        if (cinemaStepped) {
          await page.evaluate(() => {
            const w = window as unknown as {
              __sinterCinemaMeta?: () => { duration?: number };
              __sinterStep?: (t: number, frame: number, fps: number) => unknown;
            };
            const dur = w.__sinterCinemaMeta?.()?.duration ?? 10;
            const lateT = Math.max(1.2, Math.min(dur * 0.72, dur - 0.6));
            if (typeof w.__sinterStep === 'function') w.__sinterStep(lateT, Math.round(lateT * 30), 30);
          }).catch(() => undefined);
        } else if (arcClock) arc = await this.fastForwardArc(page, opts, renderClockAt);
        else await page.waitForTimeout(opts.lateCaptureDelay);
        lateScreenshot = await this.captureScreenshot(page, opts);
        if (!lateScreenshot.success) {
          logs.push(`[warn] late frame capture failed: ${lateScreenshot.error ?? 'unknown error'}`);
          lateScreenshot = undefined;
        }
      }
      if (domain === 'hyperframes' && stagePaint !== true && lateScreenshot?.success) {
        const latePaint = await this.hyperFramesStagePaints(page, stageTimeout);
        stagePaint = latePaint ?? stagePaint;
      }
      if (domain === 'nbe') {
        const signals = await readNbeSignals(page);
        logs.push(`[nbe] convergence signals observed: ${signals}`);
        if (signals > 1) logs.push(`[warn] nbe:converged posted ${signals} times; the contract says exactly once`);
      }
      if (domain === 'hyperframes') {
        logs.push(`[hyperframes] stage paint: ${stagePaint === true ? 'visible' : stagePaint === false ? 'empty' : 'unverified'}`);
        if (stagePaint !== true) {
          const message = stagePaint === false
            ? 'HYPERFRAMES_STAGE_EMPTY: the composition produced no visible pixels'
            : 'HYPERFRAMES_STAGE_UNVERIFIED: unable to inspect the composition pixels';
          errors.push(message); pageErrors.push(message);
        }
      }
      if (opts.observeInteraction) { interaction = await this.observeInteraction(page, HeadlessRenderer.PROBE_DEADLINE_MS, probeToken); }
      const audio = domain === 'tone' || domain === 'strudel' ? await this.captureAudio(page, opts, domain) : undefined;
      if (audio && !audio.success && audio.error === HeadlessRenderer.EMPTY_AUDIO_ERROR) {
        const runtimeError = errors.find(message => message.trim().length > 0);
        if (runtimeError) audio.error = `${runtimeError.trim()} (${HeadlessRenderer.EMPTY_AUDIO_ERROR})`;
      }
      if (audio && !audio.success && audio.error) {
        logs.push(`[warn] ${audio.error}`);
        errors.push(audio.error);
      }
      if (audio?.warnings?.length) {
        for (const warning of audio.warnings) {
          logs.push(`[warn] ${warning}`);
          errors.push(warning);
        }
      }
      const pinnedAssetRequired = ['p5', 'three', 'hydra', 'tone', 'strudel', 'cinema'].includes(domain);
      if (opts.networkPolicy === 'isolated' && pinnedAssetRequired && assetDigests.size === 0) { throw new Error('RENDER_PINNED_RUNTIME_ASSET_REQUIRED'); }
      const sortedAssetDigests = [...assetDigests].sort();
      // eslint-disable-next-line require-atomic-updates -- containment is a per-render local; no other task can observe or mutate it
      containment.assetDigests = sortedAssetDigests;
      // eslint-disable-next-line require-atomic-updates -- containment is a per-render local; no other task can observe or mutate it
      containment.runtimeDigest = createHash('sha256').update(JSON.stringify({
        rendererEnvironmentDigest: this.rendererEnvironmentDigest,
        assetDigests: sortedAssetDigests, domain, networkPolicy: opts.networkPolicy,
        limits: { maximumOutputBytes: opts.maximumOutputBytes,
          maximumEventListeners: opts.maximumEventListeners,
          maximumEvents: opts.maximumEvents, maximumTimers: opts.maximumTimers,
          maximumAudioContexts: opts.maximumAudioContexts,
          maximumHeapBytes: opts.maximumHeapBytes, maximumDurationMs: opts.maximumDurationMs },
      })).digest('hex');
      const postRunCensus = await this.collectPostRunCensus(page, renderClockAt, pagesBefore);
      // eslint-disable-next-line require-atomic-updates -- containment is a per-render local; no other task can observe or mutate it
      containment.postRunCensus = postRunCensus;
      if (postRunCensus.usedHeapBytes !== null && postRunCensus.usedHeapBytes > opts.maximumHeapBytes) { throw new Error('RENDER_HEAP_LIMIT_EXCEEDED'); }
      if (postRunCensus.durationMs > opts.maximumDurationMs) {
        const busyMs = await readBusyMs();
        const loadPerCore = this.hostLoadPerCore();
        if (loadPerCore > 1 || (busyMs !== null && busyMs < opts.maximumDurationMs / 2)) {
          throw new Error(`RENDER_HOST_CONTENTION: wall ${postRunCensus.durationMs} ms, page busy ${busyMs ?? 'unknown'} ms, load/core ${loadPerCore.toFixed(2)}`);
        }
        throw new Error('RENDER_DURATION_LIMIT_EXCEEDED');
      }
      if (postRunCensus.eventsDispatched > opts.maximumEvents) { throw new Error('RENDER_EVENT_RATE_EXCEEDED'); }
      if (postRunCensus.eventListeners > opts.maximumEventListeners) { throw new Error('RENDER_EVENT_LISTENER_LIMIT_EXCEEDED'); }
      if (postRunCensus.timers > timerLimit) { throw new Error('RENDER_TIMER_LIMIT_EXCEEDED'); }
      if (postRunCensus.audioContexts > opts.maximumAudioContexts) { throw new Error('RENDER_AUDIO_CONTEXT_LIMIT_EXCEEDED'); }
      keepPage = opts.keepPageOpen;
      if (keepPage && ownedContext) {
        const context = ownedContext;
        page.once('close', () => { void context.close().catch(() => undefined); });
      }
      return {
        page: opts.keepPageOpen ? page : undefined,
        screenshot,
        lateScreenshot,
        ...(arc ? { arc } : {}),
        audio,
        success: screenshot.success && pageErrors.length === 0 && ((domain !== 'tone' && domain !== 'strudel') || !audio || audio.success !== false),
        error: screenshot.success
          ? (threw() ?? (((domain === 'tone' || domain === 'strudel') && audio && audio.success === false) ? (audio.error || 'Audio render failed') : undefined))
          : naming(screenshot.error || 'Screenshot failed'),
        logs,
        errors,
        pageErrors,
        containment,
        rendererEnvironmentDigest: this.rendererEnvironmentDigest,
        playback,
        interaction,
      };
    } catch (error) {
      const message = error instanceof Error ? error.message : 'Render failed';
      Logger.error('HeadlessRenderer', 'Render failed:', error);
      const domain = opts.domain === 'unknown' ? HeadlessRenderer.detectDomain(code) : opts.domain;
      failureLogger.log({
        model: 'headless-renderer',
        provider: 'playwright',
        domain,
        prompt: 'Render generated artifact',
        code,
        error: `[render-degraded] ${message}`,
        errorType: 'degraded',
        duration: Date.now() - startedAt,
        codeLength: code.length,
      });
      return { success: false, error: naming(message), logs, errors, pageErrors, containment, rendererEnvironmentDigest: this.rendererEnvironmentDigest, };
    } finally {
      if (busyMeter) { await busyMeter.detach(); }
      if ((ownedContext || page) && (!keepPage || signal.aborted)) {
        try {
          if (ownedContext) await ownedContext.close();
          else await page?.close();
          const context = ownedContext ?? this.context;
          const open = typeof context?.pages === 'function' ? context.pages() : undefined;
          const pagesAfter = open?.length ?? pagesBefore;
          if (containment.postRunCensus) containment.postRunCensus.pagesAfter = pagesAfter;
          // eslint-disable-next-line require-atomic-updates -- containment is a per-render local; no other task can observe or mutate it
          containment.cleanupSucceeded = ownedContext ? open?.length === 0 : Boolean(page?.isClosed() && !open?.includes(page));
        } catch (closeError) { Logger.debug('HeadlessRenderer', 'Failed to close render page:', closeError); }
      } else if (!page) {
        // eslint-disable-next-line require-atomic-updates -- containment is a per-render local; no other task can observe or mutate it
        containment.cleanupSucceeded = true;
      }
    }
  }
  private async installLocalAssetFallbacks(target: Page | BrowserContext, policy: 'assets-only' | 'isolated' = 'assets-only', onBlocked: () => void = () => undefined, onAsset: (digest: string) => void = () => undefined): Promise<boolean> {
    if (typeof target.route !== 'function') return false;
    await target.route('**/*', async (route) => {
      const url = route.request().url();
      try {
        if (url.startsWith(`${RENDER_ORIGIN}/`)) {
          const pathname = new URL(url).pathname;
          if (pathname === '/') {
            await route.fulfill({ status: 200, contentType: 'text/html; charset=utf-8', body: '<!doctype html><html><head></head><body></body></html>' });
          } else if (isVendorAssetPath(pathname)) {
            const body = await readVendorAssetBytes(pathname);
            onAsset(createHash('sha256').update(body).digest('hex'));
            await route.fulfill({ status: 200, contentType: vendorAssetContentType(pathname), body });
          } else {
            onBlocked();
            await route.abort('blockedbyclient');
          }
          return;
        }
        const asset = await getPinnedBrowserAssetForUrl(url);
        if (asset) {
          onAsset(asset.digest);
          await route.fulfill({ status: 200, contentType: 'application/javascript; charset=utf-8', body: asset.body, });
          return;
        }
        if (!isAllowedRenderRequestUrl(url, policy)) {
          onBlocked();
          Logger.warn('HeadlessRenderer', `Blocked off-allowlist request: ${url}`);
          await route.abort('blockedbyclient').catch((abortErr) => { Logger.debug('HeadlessRenderer', 'Route abort failed:', abortErr); });
          return;
        }
        await route.continue();
      } catch (err) {
        Logger.debug('HeadlessRenderer', 'Asset fallback route handling failed:', err);
        await route.abort('failed').catch((abortErr) => { Logger.debug('HeadlessRenderer', 'Route abort failed:', abortErr); });
      }
    });
    return true;
  }
  static readonly SOFT_FIRST_FRAME_MS = 5_000;
  private static readonly ARC_DURATION_RESERVE_MS = 10_000;
  private static readonly PROBE_DEADLINE_MS = 10_000;
  private static readonly ARC_EXEMPT = new Set<string>(['tone', 'strudel', 'svg', 'ascii', 'textgen', 'blender', 'revideo', 'unknown']);
  private async installArcClock(page: Page, opts: Required<RenderOptions>): Promise<boolean> {
    if (!(opts.arcHorizonMs > 0) || HeadlessRenderer.ARC_EXEMPT.has(opts.domain)) return false;
    const clock = (page as Partial<Page>).clock;
    if (!clock || typeof clock.install !== 'function') return false;
    await clock.install();
    return true;
  }
  private async fastForwardArc(page: Page, opts: Required<RenderOptions>, renderStartedAt: number)
    : Promise<NonNullable<RenderResult['arc']>> {
    const started = Date.now();
    const budgetMs = Math.min(opts.arcWallBudgetMs, opts.maximumDurationMs - (started - renderStartedAt) - HeadlessRenderer.ARC_DURATION_RESERVE_MS);
    const elapsedBeforeArc = opts.stabilizationTime;
    let reachedMs = elapsedBeforeArc;
    let wallPerPieceMs = 0;
    let step = Math.min(250, opts.arcHorizonMs - reachedMs);
    while (reachedMs < opts.arcHorizonMs && step > 0) {
      let left = budgetMs - (Date.now() - started);
      if (wallPerPieceMs * (opts.arcHorizonMs - reachedMs) > 10 * left) { left = Math.min(left, budgetMs / 2 - (Date.now() - started)); }
      if (left <= 0) break;
      if (wallPerPieceMs > 0) {
        const fits = Math.floor(left / wallPerPieceMs);
        if (fits < 100) break;
        step = Math.min(1_000, opts.arcHorizonMs - reachedMs, fits);
      }
      const t = Date.now();
      await page.clock.runFor(step);
      reachedMs += step;
      wallPerPieceMs = Math.max(wallPerPieceMs, (Date.now() - t) / step);
      if (wallPerPieceMs === 0) step = Math.min(1_000, opts.arcHorizonMs - reachedMs);
    }
    return { horizonMs: opts.arcHorizonMs, reachedMs, wallMs: Date.now() - started };
  }
  private async installContainmentGuards(page: Page, limits: { maximumEventListeners: number; maximumEvents: number; maximumTimers: number; maximumAudioContexts: number; maximumHeapBytes: number; }, context?: BrowserContext, probeToken = ''): Promise<boolean> {
    const target = context ?? page;
    if (typeof target.addInitScript !== 'function') return false;
    const install = (policy: typeof limits & { probeToken: string }) => {
      const root = globalThis as unknown as Record<string, unknown>;
      if (root.__liminalContainmentInstalled) return;
      try {
        Object.defineProperty(globalThis, '__liminalContainmentInstalled', { value: true, writable: false, configurable: false, enumerable: false, });
      } catch { root.__liminalContainmentInstalled = true; }
      const census = { eventListeners: 0, eventsDispatched: 0, timers: 0, audioContexts: 0, maximumHeapBytes: policy.maximumHeapBytes };
      Object.defineProperty(globalThis, '__liminalContainmentCensus', {
        get() {
          return Object.freeze({
            eventListeners: census.eventListeners,
            eventsDispatched: census.eventsDispatched,
            timers: census.timers,
            audioContexts: census.audioContexts,
            maximumHeapBytes: census.maximumHeapBytes,
          });
        },
        configurable: false,
        enumerable: true,
      });
      if (policy.probeToken) {
        Object.defineProperty(globalThis, '__liminalReconcileProbeTimers', {
          value: (token: string, delta: number) => {
            if (token === policy.probeToken && typeof delta === 'number' && Number.isFinite(delta) && delta > 0) { census.timers = Math.max(0, census.timers - delta); }
          },
          writable: false,
          configurable: false,
          enumerable: false,
        });
      }
      const deny = () => Promise.reject(new Error('LIMINAL_PERMISSION_DENIED'));
      for (const name of ['localStorage', 'sessionStorage', 'indexedDB', 'caches']) {
        try { Object.defineProperty(globalThis, name, { get() { throw new Error('LIMINAL_STORAGE_DENIED'); }, configurable: false }); } catch { /* sealed */ }
      }
      const navigatorRecord = navigator as unknown as Record<string, unknown>;
      const denyBeacon = () => false;
      if (typeof navigator !== 'undefined' && navigator) {
        try {
          Object.defineProperty(navigator, 'sendBeacon', { value: denyBeacon, writable: false, configurable: false, });
        } catch { /* sealed */ }
      }
      if (typeof Navigator !== 'undefined' && Navigator.prototype) {
        try {
          Object.defineProperty(Navigator.prototype, 'sendBeacon', { value: denyBeacon, writable: false, configurable: false, });
        } catch { /* sealed */ }
      }
      if (navigator.mediaDevices) { Object.defineProperty(navigator.mediaDevices, 'getUserMedia', { value: deny }); }
      if (navigator.clipboard) Object.defineProperties(navigator.clipboard, { read: { value: deny }, readText: { value: deny }, write: { value: deny }, writeText: { value: deny } });
      if (navigator.credentials) Object.defineProperties(navigator.credentials, { get: { value: deny }, create: { value: deny }, store: { value: deny }, preventSilentAccess: { value: deny } });
      navigatorRecord.webdriver = true;
      const BlockedTransport = class { constructor() { throw new Error('LIMINAL_NETWORK_DENIED'); } };
      for (const name of ['RTCPeerConnection', 'webkitRTCPeerConnection', 'WebSocket', 'EventSource', 'WebTransport']) {
        try {
          Object.defineProperty(globalThis, name, { value: BlockedTransport, writable: false, configurable: false, });
        } catch { root[name] = BlockedTransport; }
      }
      const add = EventTarget.prototype.addEventListener;
      EventTarget.prototype.addEventListener = function (...args) {
        if (++census.eventListeners > policy.maximumEventListeners) { return; }
        return add.apply(this, args as Parameters<typeof add>);
      };
      const dispatch = EventTarget.prototype.dispatchEvent;
      EventTarget.prototype.dispatchEvent = function (...args) {
        if (++census.eventsDispatched > policy.maximumEvents) { return false; }
        return dispatch.apply(this, args as Parameters<typeof dispatch>);
      };
      for (const timerName of ['setTimeout', 'setInterval'] as const) {
        const original = globalThis[timerName];
        Object.defineProperty(globalThis, timerName, { value: (...args: unknown[]) => { if (++census.timers > policy.maximumTimers) { return 0; } return (original as (...values: unknown[]) => unknown)(...args); } });
      }
      for (const audioName of ['AudioContext', 'webkitAudioContext']) {
        const Original = root[audioName];
        if (typeof Original !== 'function') continue;
        root[audioName] = new Proxy(Original, { construct(target, args, newTarget) {
          if (++census.audioContexts > policy.maximumAudioContexts) { throw new Error('LIMINAL_AUDIO_CONTEXT_LIMIT_EXCEEDED'); }
          return Reflect.construct(target, args, newTarget);
        } });
      }
    };
    const content = `const __name=(value)=>value;(${install.toString()})(${JSON.stringify({ ...limits, probeToken })});`;
    await target.addInitScript({ content });
    if (typeof page.evaluate === 'function') await page.evaluate(content);
    return true;
  }
  private hostLoadPerCore(): number {
    const cores = os.cpus().length;
    return cores > 0 ? os.loadavg()[0] / cores : 0;
  }
  private static async startBusyMeter(
    page: Page,
  ): Promise<{ read: () => Promise<number | null>; detach: () => Promise<void> }> {
    try {
      const session = await page.context().newCDPSession(page);
      await session.send('Performance.enable');
      let detached = false;
      return {
        read: async () => {
          if (detached) return null;
          try {
            const { metrics } = await session.send('Performance.getMetrics');
            const task = metrics.find((metric) => metric.name === 'TaskDuration');
            return typeof task?.value === 'number' ? Math.round(task.value * 1000) : null;
          } catch { return null; }
        },
        detach: async () => {
          if (detached) return;
          detached = true;
          try {
            await session.detach();
          } catch {
            // Page/context may already be closed.
          }
        },
      };
    } catch { return { read: () => Promise.resolve(null), detach: () => Promise.resolve() }; }
  }
  private async collectPostRunCensus(page: Page, startedAt: number, pagesBefore: number): Promise<RenderPostRunCensus> {
    const observed = typeof page.evaluate === 'function' ? await page.evaluate(() => {
      const root = globalThis as unknown as { __liminalContainmentCensus?: { eventListeners?: number; eventsDispatched?: number; timers?: number; audioContexts?: number } };
      const memory = performance as Performance & { memory?: { usedJSHeapSize?: number } };
      return { eventListeners: root.__liminalContainmentCensus?.eventListeners ?? 0,
        eventsDispatched: root.__liminalContainmentCensus?.eventsDispatched ?? 0,
        timers: root.__liminalContainmentCensus?.timers ?? 0,
        audioContexts: root.__liminalContainmentCensus?.audioContexts ?? 0,
        usedHeapBytes: memory.memory?.usedJSHeapSize ?? null };
    }) : { eventListeners: 0, eventsDispatched: 0, timers: 0, audioContexts: 0, usedHeapBytes: null };
    return { durationMs: Date.now() - startedAt, usedHeapBytes: observed.usedHeapBytes,
      eventListeners: observed.eventListeners, timers: observed.timers,
      eventsDispatched: observed.eventsDispatched,
      audioContexts: observed.audioContexts, pagesBefore, pagesAfter: pagesBefore + 1 };
  }
  async renderWithEvidence(code: string, options: RenderOptions = {}): Promise<RenderEvidence> {
    const startTime = Date.now();
    const domainHint = options.domain ?? HeadlessRenderer.detectDomain(code);
    if (isNetworkIsolatedRenderEnabled() && domainHint === 'p5') {
      const sandboxResult = await runInSandbox(code, { timeoutMs: options.timeout });
      if (!sandboxResult.completed) {
        return { timingMs: Date.now() - startTime, infraUnavailable: false, candidateFailure: true, ...(sandboxResult.error ? { failure: sandboxResult.error } : {}), };
      }
    }
    const result = await this.render(code, options);
    const timingMs = Date.now() - startTime;
    const failureCause = classifyRenderFailure(result);
    const infraUnavailable = failureCause === 'host-contention' || failureCause === 'infra';
    const candidateFailure = !result.success && !infraUnavailable && result.rendered !== false;
    return {
      rendered: result.rendered,
      timingMs,
      infraUnavailable,
      candidateFailure,
      ...(candidateFailure && result.error ? { failure: result.error } : {}),
      screenshotRef: result.screenshot?.success ? 'screenshot' : undefined,
      screenshot: result.screenshot?.success
        ? { mimeType: 'image/png', dataBase64: result.screenshot.buffer.toString('base64'), width: result.screenshot.width, height: result.screenshot.height, }
        : undefined,
      lateScreenshot: result.lateScreenshot?.success
        ? { mimeType: 'image/png', dataBase64: result.lateScreenshot.buffer.toString('base64'), width: result.lateScreenshot.width, height: result.lateScreenshot.height, }
        : undefined,
      logRef: result.logs.length > 0 ? 'logs' : undefined,
      logs: result.logs,
      errors: result.errors,
      audio: summarizeAudioCapture(result.audio),
      containment: result.containment,
      rendererEnvironmentDigest: result.rendererEnvironmentDigest,
      playback: result.playback,
      interaction: result.interaction,
    };
  }
  private async observeInteraction(
    page: Pick<Page, 'evaluate'>, deadlineMs = HeadlessRenderer.PROBE_DEADLINE_MS, probeToken = '',
  ): Promise<NonNullable<RenderEvidence['interaction']>> {
    let timer: ReturnType<typeof setTimeout> | undefined;
    const expired = new Promise<void>(resolve => { timer = setTimeout(resolve, deadlineMs); });
    const serializedToken = JSON.stringify(probeToken);
    const probe = page.evaluate(
      `(() => { const __name = (value) => value; return (${probeInteraction.toString()})(${serializedToken}); })()`) as Promise<
        NonNullable<RenderEvidence['interaction']>>;
    try {
      const seen = await Promise.race([probe.then(value => ({ value })), expired.then(() => undefined)]);
      if (seen) return seen.value;
      const settled = page.evaluate(
        `(() => { const __name = (value) => value; (${settleInteractionProbe.toString()})(${serializedToken}); })()`)
        .catch(() => undefined);
      await Promise.race([settled, new Promise<void>(resolve => { timer = setTimeout(resolve, 1_000); })]);
      return { actions: 0, stateChanged: null, target: 'error' };
    } finally {
      clearTimeout(timer);
    }
  }
  private async waitForCanvas(page: Page, timeout: number): Promise<boolean> {
    try {
      await page.waitForFunction(() => { const canvas = document.querySelector('canvas'); return canvas && canvas.width > 0 && canvas.height > 0; }, { timeout: Math.min(timeout, 5000) });
      return true;
    } catch {
      Logger.debug('HeadlessRenderer', 'No canvas found or timeout waiting for canvas');
      return false;
    }
  }
  private async waitForLitCanvasScreenshot(page: Page, timeout: number): Promise<boolean> {
    const deadline = Date.now() + timeout;
    const MIN_LIT_LUMINANCE = 10; // > ~0.04 on 0..255 scale to reject single-pixel noise
    while (Date.now() < deadline) {
      try {
        const png = await page.locator('canvas').first().screenshot({ timeout: Math.max(1, deadline - Date.now()) });
        const { data, width, height } = await decodeImagePixels(png);
        const totalPixels = Math.max(1, width * height);
        const minLitPixels = totalPixels >= 4096 ? 16 : 1;
        let litPixels = 0;
        for (let i = 0; i < data.length; i += 4) {
          if ((data[i + 3] ?? 255) <= 8) continue;
          const lum = 0.299 * data[i] + 0.587 * data[i + 1] + 0.114 * data[i + 2];
          if (lum > MIN_LIT_LUMINANCE) {
            litPixels++;
            if (litPixels >= minLitPixels) return true;
          }
        }
      } catch { return false; }
      await new Promise(resolve => setTimeout(resolve, 100));
    }
    return false;
  }
  private async hyperFramesStagePaints(page: Page, timeout: number): Promise<boolean | undefined> {
    const frame = page.locator('iframe.hyperframes-stage');
    const root = frame.contentFrame().locator('[data-composition-id]').first();
    try {
      const box = await frame.boundingBox({ timeout });
      const viewport = page.viewportSize();
      if (!box || !viewport) return undefined;
      const x = Math.ceil(Math.max(0, box.x));
      const y = Math.ceil(Math.max(0, box.y));
      const width = Math.floor(Math.min(viewport.width, box.x + box.width)) - x;
      const height = Math.floor(Math.min(viewport.height, box.y + box.height)) - y;
      if (width < 1 || height < 1 || width * height > 4_194_304) return undefined;
      const capture = () => page.screenshot({ clip: { x, y, width, height }, scale: 'css', timeout });
      const painted = await capture();
      const opacity = await root.evaluate(element => {
        const { style } = element as HTMLElement;
        const prior = { value: style.getPropertyValue('opacity'), priority: style.getPropertyPriority('opacity') };
        style.setProperty('opacity', '0', 'important');
        return prior;
      }, undefined, { timeout });
      let blank: Buffer;
      try {
        blank = await capture();
      } finally {
        await root.evaluate((element, prior) => { (element as HTMLElement).style.setProperty('opacity', prior.value, prior.priority); }, opacity, { timeout });
      }
      const [paintedImage, blankImage] = await Promise.all([decodeImagePixels(painted), decodeImagePixels(blank)]);
      if (paintedImage.width !== blankImage.width || paintedImage.height !== blankImage.height) return undefined;
      const { data } = paintedImage;
      return !Buffer.from(data.buffer, data.byteOffset, data.byteLength).equals(blankImage.data);
    } catch { return undefined; }
  }
  private async captureScreenshot(page: Page, opts: Required<RenderOptions>): Promise<ScreenshotResult> {
    try {
      const clip = await artOnlyClip(page, { width: opts.width, height: opts.height });
      if (clip) {
        const buffer = await page.screenshot({ type: 'png', omitBackground: opts.omitBackground, clip, });
        return { buffer, width: Math.round(clip.width), height: Math.round(clip.height), success: true, };
      }
      const buffer = await page.screenshot({ type: 'png', fullPage: false, omitBackground: opts.omitBackground, });
      return { buffer, width: opts.width, height: opts.height, success: true, };
    } catch (error) {
      return { buffer: Buffer.alloc(0), width: 0, height: 0, success: false, error: error instanceof Error ? error.message : 'Screenshot failed', };
    }
  }
  private static readonly NBE_CONVERGENCE_HOOK =
    '<script>window.__nbeConverged=0;window.addEventListener("message",function(e){if(e.data==="nbe:converged")window.__nbeConverged++;});</script>';
  private static audioCaptureScript(windowMs: number): string {
    const maxSamples = Math.max(1, Math.floor(44_100 * windowMs / 1_000));
    return musicRuntimeScript() + '<script>(' + audioCapturePageInit.toString() + `)(${maxSamples});</script>`;
  }
  private async awaitPlayback(page: Page, domain: RenderDomain): Promise<PlaybackState> {
    let state: PlaybackState = 'waiting';
    for (let poll = 0; poll < 12; poll += 1) {
      state = await page.evaluate(readPlaybackState, domain).catch((): PlaybackState => 'waiting');
      if (state !== 'waiting' && state !== 'idle') return state;
      await page.waitForTimeout(250);
    }
    return state;
  }
  private static async pressControl(page: Page, selector: string): Promise<void> {
    try {
      await page.click(selector, { delay: 40, timeout: 2_000 });
    } catch {
      await page.focus(selector);
      await page.keyboard.press('Enter');
    }
  }
  private async triggerAudioPlayback(page: Page, domain: RenderDomain): Promise<{ controlsAccessible: boolean; started: boolean; warning?: string }> {
    try {
      await page.waitForTimeout(500);
      let controlsAccessible = false;
      let started = false;
      const selector = PLAY_BUTTON[domain];
      if (selector) {
        try {
          await page.waitForSelector(selector, { state: 'visible', timeout: 4000 });
          controlsAccessible = true;
          for (let press = 0; press < 4; press += 1) {
            if (press > 0) await page.waitForTimeout(1200);
            await HeadlessRenderer.pressControl(page, selector);
            const state = await this.awaitPlayback(page, domain);
            started = state === 'playing';
            if (state !== 'booting' && state !== 'idle') break;
          }
        } catch { started = false; }
      }
      if (!started) {
        started = await page.evaluate(async () => {
          const w = window as unknown as { play?: () => void | Promise<void>; controls?: { start: () => Promise<void> | void }; };
          try {
            if (typeof w.play === 'function') { await w.play(); return true; }
            if (typeof w.controls?.start === 'function') { await w.controls.start(); return true; }
          } catch { /* fall through */ }
          return false;
        }).catch(() => false);
        if (started) started = await this.awaitPlayback(page, domain) === 'playing';
      }
      await page.waitForTimeout(500);
      return { controlsAccessible, started };
    } catch (error) {
      Logger.debug('HeadlessRenderer', 'Failed to trigger audio playback:', error);
      return { controlsAccessible: false, started: false,
        warning: `Audio playback trigger failed for ${domain}: ${error instanceof Error ? error.message : 'unknown error'}` };
    }
  }
  private static audioWindowMs(opts: Pick<RenderOptions, 'audioCaptureMs' | 'stabilizationTime'>): number {
    const settle = opts.stabilizationTime ?? DEFAULT_OPTIONS.stabilizationTime;
    return opts.audioCaptureMs && opts.audioCaptureMs > 0 ? opts.audioCaptureMs : settle;
  }
  private async waitForAudioWindow(page: Page, windowMs: number): Promise<void> {
    const deadline = Date.now() + windowMs;
    for (;;) {
      const capturedMs = await page.evaluate(() => {
        const w = window as unknown as { __audioCaptureData?: number[]; __audioCaptureRate?: number };
        const rate = w.__audioCaptureRate && w.__audioCaptureRate > 0 ? w.__audioCaptureRate : 44100;
        return w.__audioCaptureData ? (w.__audioCaptureData.length / rate) * 1000 : 0;
      });
      const left = deadline - Date.now();
      if (capturedMs >= windowMs || left <= 0) return;
      await page.waitForTimeout(Math.min(250, left));
    }
  }
  private static readonly EMPTY_AUDIO_ERROR = 'No audio captured during render window';
  private async waitForFirstSound(page: Page, domain: RenderDomain): Promise<boolean> {
    const hasSound = () => page.evaluate(() => Boolean((window as unknown as { __audioCaptureData?: number[] }).__audioCaptureData?.length));
    if (await hasSound()) return false;
    const deadline = Date.now() + 6_000;
    while (Date.now() < deadline) {
      const starting = domain === 'strudel'
        ? ['waiting', 'booting', 'idle'].includes(await page.evaluate(readPlaybackState, domain))
        : await page.evaluate(() => {
          const pageState = window as unknown as { __audioCaptureDestinations?: Array<{ context: { state: string } }> };
          const contexts = pageState.__audioCaptureDestinations ?? [];
          return contexts.some(node => node.context.state === 'suspended') && !contexts.some(node => node.context.state === 'running');
        });
      if (!starting) return false;
      await page.waitForTimeout(Math.min(250, Math.max(0, deadline - Date.now())));
      if (await hasSound()) return true;
    }
    return false;
  }
  private async captureAudio(page: Page, opts: Required<RenderOptions>, domain: RenderDomain = 'tone'): Promise<AudioCaptureResult> {
    try {
      await page.waitForTimeout(opts.stabilizationTime);
      const windowMs = HeadlessRenderer.audioWindowMs(opts);
      const late = await this.waitForFirstSound(page, domain);
      if (late || windowMs > opts.stabilizationTime) await this.waitForAudioWindow(page, windowMs);
      const audioData = await page.evaluate((duration: number) => {
        const captureData = (window as unknown as { __audioCaptureData?: number[] }).__audioCaptureData;
        const captureWarnings = (window as unknown as { __audioCaptureWarnings?: string[] }).__audioCaptureWarnings || [];
        const incomplete = (window as unknown as { __audioCaptureIncomplete?: boolean }).__audioCaptureIncomplete === true;
        if (incomplete || !captureData || captureData.length === 0) {
          return { samples: [] as number[], sampleRate: 44100, duration: duration / 1000, hasAudio: false, incomplete, warnings: captureWarnings, };
        }
        const recordedRate = (window as unknown as { __audioCaptureRate?: number }).__audioCaptureRate;
        const sampleRate = recordedRate && recordedRate > 0 ? recordedRate : 44100;
        const durationSec = duration / 1000;
        const expectedSamples = Math.floor(sampleRate * durationSec);
        let samples: number[];
        if (captureData.length >= expectedSamples) { samples = captureData.slice(0, expectedSamples); } else { samples = [...captureData, ...new Array(expectedSamples - captureData.length).fill(0)]; }
        return { samples, sampleRate, duration: durationSec, hasAudio: true, warnings: captureWarnings, };
      }, windowMs);
      return {
        samples: new Float32Array(audioData.samples),
        sampleRate: audioData.sampleRate,
        duration: audioData.duration,
        success: audioData.hasAudio,
        error: audioData.incomplete ? 'AUDIO_CAPTURE_INCOMPLETE: multiple AudioContexts produced sound'
          : audioData.hasAudio ? undefined : HeadlessRenderer.EMPTY_AUDIO_ERROR,
        warnings: audioData.warnings,
      };
    } catch (error) {
      return { samples: new Float32Array(0), sampleRate: 44100, duration: 0, success: false, error: error instanceof Error ? error.message : 'Audio capture failed', warnings: [], };
    }
  }
  async close(): Promise<void> {
    await this.initializing?.catch(() => undefined);
    const { context, browser } = this;
    this.context = null;
    this.browser = null;
    try {
      await HeadlessRenderer.withCloseGrace(context?.close(), 'Context');
    } finally {
      await HeadlessRenderer.withCloseGrace(browser?.close(), 'Browser');
      if (HeadlessRenderer.instance === this) { HeadlessRenderer.instance = null; }
    }
    Logger.info('HeadlessRenderer', 'Browser closed');
  }
  isInitialized(): boolean { return this.browser !== null && this.context !== null; }
}
export { audioCapturePageInit };
export default HeadlessRenderer;
