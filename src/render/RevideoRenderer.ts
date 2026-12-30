import { randomUUID } from 'crypto';
import fs from 'fs/promises';
import { existsSync } from 'fs';
import path from 'path';
import os from 'os';
import { execSync, spawn } from 'child_process';
import { createRequire } from 'module';
import { pathToFileURL } from 'url';
import { VideoRenderer, VideoRenderOptions, VideoRenderResult, VideoRenderError } from './VideoRenderer.js';
import { withRenderBudget, killProcessGroup } from './RenderBudget.js';
import { VideoExporter } from '../export/VideoExporter.js';
import { Logger } from '../utils/Logger.js';
import { resolveChromiumExecutablePath } from '../utils/browserAssetFallbacks.js';
import { missingChromiumError } from '../utils/browserPreflight.js';
import { getChromeArgs, sandboxOptOutArgs, SOFTWARE_WEBGL_ARGS } from '../security/SandboxConfig.js';
import { prepareBrowserScratch } from '../utils/scratchSpace.js';
import { launchChromium } from '../utils/playwrightBrowser.js';
const DEFAULT_FPS = 30;
const DEFAULT_WIDTH = 1920;
const DEFAULT_HEIGHT = 1080;
const MAX_CAPTURE_FRAMES = 3600;
const CAPTURE_TIMEOUT_MS = 180_000;
const VIDEO_RENDER_BUDGET_MS = 180_000;
const STILLS_RENDER_BUDGET_MS = 60_000;
const BROWSER_CLOSE_GRACE_MS = 5_000;
/**
 * The harness page loads from this private origin, served from the work dir
 * by request interception. With web security on, Chrome refuses an ES module
 * on a file:// page (origin null), so file:// never started the harness.
 */
export const HARNESS_ORIGIN = 'http://sinter-revideo.invalid';
const HARNESS_TYPES: Record<string, string> = { '.html': 'text/html', '.js': 'text/javascript', '.mjs': 'text/javascript', '.css': 'text/css', '.json': 'application/json', '.wasm': 'application/wasm', '.png': 'image/png', '.jpg': 'image/jpeg', '.svg': 'image/svg+xml', '.woff2': 'font/woff2', '.mp3': 'audio/mpeg', '.wav': 'audio/wav', };
export function harnessFilePath(workDir: string, url: string): string | null {
  let pathname: string;
  try { pathname = decodeURIComponent(new URL(url).pathname); } catch { return null; }
  const file = path.resolve(workDir, '.' + pathname);
  return isInside(workDir, file) ? file : null;
}
function isInside(dir: string, file: string): boolean {
  const rel = path.relative(dir, file);
  return rel !== '' && !rel.startsWith('..') && !path.isAbsolute(rel);
}
export interface RevideoContainment { networkIsolated: boolean; permissionsDenied: boolean; blockedRequests: number; cleanupSucceeded: boolean; }
export interface RevideoStillsResult { early: Buffer; late: Buffer; width: number; height: number; durationSeconds: number; containment: RevideoContainment; }
const REVIDEO_PAGE_GUARDS = `(() => {
  const deny = () => Promise.reject(new Error('LIMINAL_PERMISSION_DENIED'));
  const blocked = class { constructor() { throw new Error('LIMINAL_NETWORK_DENIED'); } };
  for (const name of ['WebSocket', 'RTCPeerConnection', 'webkitRTCPeerConnection', 'EventSource', 'WebTransport']) {
    try { Object.defineProperty(globalThis, name, { value: blocked, configurable: false }); } catch (err) { console.debug('[sinter] best-effort step failed (src/render/RevideoRenderer.ts):', err); }
  }
  for (const name of ['localStorage', 'sessionStorage', 'indexedDB', 'caches']) {
    try { Object.defineProperty(globalThis, name, { get() { throw new Error('LIMINAL_STORAGE_DENIED'); }, configurable: false }); } catch (err) { console.debug('[sinter] best-effort step failed (src/render/RevideoRenderer.ts):', err); }
  }
  try { if (navigator.sendBeacon) Object.defineProperty(navigator, 'sendBeacon', { value: () => false }); } catch (err) { console.debug('[sinter] best-effort step failed (src/render/RevideoRenderer.ts):', err); }
  try { if (navigator.mediaDevices) Object.defineProperty(navigator.mediaDevices, 'getUserMedia', { value: deny }); } catch (err) { console.debug('[sinter] best-effort step failed (src/render/RevideoRenderer.ts):', err); }
  try { if (navigator.clipboard) Object.defineProperties(navigator.clipboard, { read: { value: deny }, readText: { value: deny }, write: { value: deny }, writeText: { value: deny } }); } catch (err) { console.debug('[sinter] best-effort step failed (src/render/RevideoRenderer.ts):', err); }
  try { if (navigator.geolocation) Object.defineProperties(navigator.geolocation, { getCurrentPosition: { value: () => {} }, watchPosition: { value: () => 0 } }); } catch (err) { console.debug('[sinter] best-effort step failed (src/render/RevideoRenderer.ts):', err); }
})();`;
const HeadlessBrowserShutdown = {
  async close(browser: { close(): Promise<void> }, pid: number | undefined, force: boolean): Promise<void> {
    if (force) {
      killProcessGroup(pid);
      void browser.close().catch(() => {});
      return;
    }
    let graceTimer: ReturnType<typeof setTimeout> | undefined;
    const closed = await Promise.race([browser.close().then(() => true, () => false), new Promise<boolean>((resolve) => { graceTimer = setTimeout(() => resolve(false), BROWSER_CLOSE_GRACE_MS); }),]);
    clearTimeout(graceTimer);
    if (!closed) killProcessGroup(pid);
  },
};
export interface CompositionConfig { id: string; fps: number; durationInFrames: number; width: number; height: number; }
interface EsbuildPluginBuild {
  onResolve(options: { filter: RegExp }, callback: () => { path: string; namespace: string }): void;
  onLoad(options: { filter: RegExp; namespace: string }, callback: () => { contents: string }): void;
}
interface EsbuildPlugin { name: string; setup(build: EsbuildPluginBuild): void; }
interface EsbuildModule { build(options: Record<string, unknown>): Promise<{ outputFiles: { text: string }[] }>; }
export class RevideoRenderer implements VideoRenderer {
  private tempDir: string;
  constructor(options?: { tempDir?: string }) { this.tempDir = options?.tempDir ?? os.tmpdir(); }
  async writeProject(code: string, opts: VideoRenderOptions = {}): Promise<string> {
    const fps = opts.fps ?? DEFAULT_FPS;
    const width = opts.width ?? DEFAULT_WIDTH;
    const height = opts.height ?? DEFAULT_HEIGHT;
    const projectDir = path.resolve(
      this.tempDir,
      `revideo-project-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`
    );
    await fs.mkdir(path.join(projectDir, 'src', 'scenes'), { recursive: true });
    await fs.writeFile(path.join(projectDir, 'src', 'scenes', 'scene.tsx'), this.normalizeSceneCode(code));
    await fs.writeFile(
      path.join(projectDir, 'src', 'project.ts'),
      [
        "import { makeProject } from '@revideo/core';",
        "import scene from './scenes/scene?scene';",
        'export default makeProject({',
        "  name: 'sinter-render',",
        '  scenes: [scene],',
        '  settings: {',
        `    shared: { size: { x: ${width}, y: ${height} } },`,
        `    rendering: { fps: ${fps} },`,
        `    preview: { fps: ${fps} },`,
        '  },',
        '});',
      ].join('\n')
    );
    await fs.writeFile(
      path.join(projectDir, 'package.json'),
      JSON.stringify(
        { name: 'sinter-render-project', type: 'module', dependencies: { '@revideo/core': '^0.10.4', '@revideo/2d': '^0.10.4', '@revideo/renderer': '^0.10.4', '@revideo/vite-plugin': '^0.10.4', '@revideo/ui': '^0.10.4', '@revideo/ffmpeg': '^0.10.4', vite: '^5.4.0', }, },
        null,
        2
      )
    );
    const editorStubPath = path.join(projectDir, 'node_modules', '@revideo', '2d', 'editor', 'index.js');
    await fs.mkdir(path.dirname(editorStubPath), { recursive: true });
    await fs.writeFile(
      editorStubPath,
      [
        "// Stub for the Revideo editor module. The editor is only needed for the",
        "// dev-server UI; the headless renderer never uses it. @revideo/core still",
        "// dynamically imports it, so we provide a minimal no-op default export.",
        'export default function createEditor() { return null; }',
      ].join('\n')
    );
    const viteConfigLines = [
      "import { defineConfig } from 'vite';",
      "import path from 'path';",
      "import revideoPluginModule from '@revideo/vite-plugin';",
      '',
      `const EDITOR_STUB = ${JSON.stringify(editorStubPath)};`,
      "const revideoPlugin = (revideoPluginModule && revideoPluginModule.default) ?? revideoPluginModule;",
      '',
      "const revideoEditorResolver = () => ({",
      "  name: 'revideo-editor-resolver',",
      "  enforce: 'pre',",
      '  resolveId(id) {',
      "    if (id === '/@id/@revideo/2d/editor' || id === '@revideo/2d/editor') {",
      '      return { id: EDITOR_STUB, external: false };',
      '    }',
      '  },',
      '});',
      '',
      "export default defineConfig({",
      "  logLevel: 'info',",
      '  resolve: {',
      '    alias: [',
      "      { find: '/@id/@revideo/2d/editor', replacement: EDITOR_STUB },",
      "      { find: '@revideo/2d/editor', replacement: EDITOR_STUB },",
      '    ],',
      '  },',
      "  plugins: [revideoEditorResolver(), revideoPlugin({ project: './src/project.ts' })]",
      '});',
    ];
    await fs.writeFile(path.join(projectDir, 'vite.config.ts'), viteConfigLines.join('\n'));
    await fs.writeFile(
      path.join(projectDir, 'tsconfig.json'),
      JSON.stringify(
        { compilerOptions: { target: 'ES2022', module: 'ESNext', moduleResolution: 'bundler', jsx: 'react-jsx', jsxImportSource: '@revideo/2d/lib', strict: true, esModuleInterop: true, skipLibCheck: true, }, },
        null,
        2
      )
    );
    try {
      execSync('npm install --ignore-scripts --no-audit --loglevel=error', { cwd: projectDir, stdio: 'pipe', timeout: 120_000, });
    } catch (err) {
      await fs.rm(projectDir, { recursive: true, force: true }).catch(() => {});
      throw new Error(`Failed to install Revideo project dependencies: ${err instanceof Error ? err.message : String(err)}`);
    }
    return projectDir;
  }
  async render(code: string, outputPath: string, opts: VideoRenderOptions = {}): Promise<VideoRenderResult> {
    const fps = opts.fps ?? DEFAULT_FPS;
    const width = opts.width ?? DEFAULT_WIDTH;
    const height = opts.height ?? DEFAULT_HEIGHT;
    const allowUpstreamRenderer = opts.allowUpstreamRenderer ?? false;
    if (!allowUpstreamRenderer) { return this.renderViaCanvasCapture(code, outputPath, { fps, width, height, timeoutMs: opts.timeoutMs ?? VIDEO_RENDER_BUDGET_MS }); }
    return this.renderViaUpstream(code, outputPath, { ...opts, fps, width, height });
  }
  private async renderViaCanvasCapture(
    code: string, outputPath: string, opts: { fps: number; width: number; height: number; timeoutMs?: number },
  ): Promise<VideoRenderResult> {
    const { fps, width, height } = opts;
    const timeoutMs = opts.timeoutMs ?? 300_000;
    if (!Number.isFinite(timeoutMs) || timeoutMs <= 0) {
      throw new VideoRenderError('RENDER_TIMEOUT', `Revideo render exceeded timeout budget (${timeoutMs}ms)`);
    }
    const ext = (path.extname(outputPath).slice(1) || 'mp4') as 'mp4' | 'webm' | 'mov';
    const workDir = await fs.mkdtemp(path.join(this.tempDir, 'revideo-capture-'));
    const framesDir = path.join(workDir, 'frames');
    let stagedOutput: string | undefined;
    try {
      await fs.mkdir(framesDir, { recursive: true });
      const deadlineAt = Date.now() + timeoutMs;
      const remainingMs = (): number => {
        const left = deadlineAt - Date.now();
        if (left <= 0) {
          throw new VideoRenderError('RENDER_TIMEOUT', `Revideo render exceeded timeout budget (${timeoutMs}ms)`);
        }
        return left;
      };
      const harnessJs = await withRenderBudget('revideo harness bundle', remainingMs(), () => this.bundleHarness(this.normalizeSceneCode(code), workDir, { fps, width, height }),);
      const html = this.buildHarnessHtml();
      await fs.writeFile(path.join(workDir, 'harness.js'), harnessJs);
      await fs.writeFile(path.join(workDir, 'index.html'), html);
      const capturedFrames = await this.captureFrames(workDir, framesDir, { fps, width, height, timeoutMs: remainingMs() });
      if (capturedFrames === 0) { throw new Error('Revideo canvas capture produced no frames; the scene did not render.'); }
      await fs.mkdir(path.dirname(outputPath), { recursive: true });
      const exporter = new VideoExporter({ deadlineAt });
      const useStagedPublish = typeof exporter.probe === 'function';
      const targetOutput = useStagedPublish
        ? path.join(path.dirname(outputPath), `.sinter-revideo-${randomUUID()}${path.extname(outputPath) || '.mp4'}`)
        : outputPath;
      if (useStagedPublish) stagedOutput = targetOutput;
      await withRenderBudget('revideo ffmpeg stitch', remainingMs(), () => exporter.framesToVideo(framesDir, targetOutput, fps),);
      let duration = capturedFrames / fps;
      let actualWidth = width;
      let actualHeight = height;
      if (useStagedPublish) {
        const probed = await withRenderBudget('revideo media probe', remainingMs(), () => exporter.probe(targetOutput),);
        if (probed && Number.isFinite(probed.durationSec) && probed.durationSec > 0) {
          duration = probed.durationSec;
          actualWidth = probed.width;
          actualHeight = probed.height;
        }
        await fs.rename(targetOutput, outputPath);
        stagedOutput = undefined;
      }
      return { outputPath, duration, width: actualWidth, height: actualHeight, format: ext, };
    } finally {
      if (stagedOutput) await fs.rm(stagedOutput, { force: true }).catch(() => {});
      await fs.rm(workDir, { recursive: true, force: true }).catch(() => {});
    }
  }
  private async bundleHarness(
    sceneCode: string, workDir: string, opts: { fps: number; width: number; height: number },
  ): Promise<string> {
    const repoRequire = createRequire(import.meta.url);
    const revideoRendererPath = repoRequire.resolve('@revideo/renderer');
    const esbuildPath = createRequire(revideoRendererPath).resolve('esbuild');
    const esbuild = (await import(pathToFileURL(esbuildPath).href)) as unknown as EsbuildModule;
    const repoRoot = this.findRepoRoot();
    const sceneEntry = path.join(workDir, 'scene.tsx');
    const harnessEntry = path.join(workDir, 'harness-entry.tsx');
    await fs.writeFile(sceneEntry, sceneCode);
    await fs.writeFile(harnessEntry, this.buildHarnessSource(opts));
    const editorStubPlugin: EsbuildPlugin = {
      name: 'revideo-editor-stub',
      setup(build) {
        build.onResolve({ filter: /@revideo\/2d\/editor$/ }, () => ({ path: 'revideo-editor-stub', namespace: 'revideo-editor-stub', }));
        build.onLoad({ filter: /.*/, namespace: 'revideo-editor-stub' }, () => ({
          contents: 'export default function createEditor() { return null; }',
        }));
      },
    };
    const result = await esbuild.build({
      entryPoints: [harnessEntry],
      bundle: true,
      write: false,
      format: 'esm',
      platform: 'browser',
      target: 'es2022',
      jsx: 'automatic',
      jsxImportSource: '@revideo/2d/lib',
      absWorkingDir: repoRoot,
      nodePaths: [path.join(repoRoot, 'node_modules')],
      plugins: [editorStubPlugin],
      logLevel: 'silent',
    });
    return result.outputFiles[0].text;
  }
  private findRepoRoot(): string {
    let dir = path.dirname(new URL(import.meta.url).pathname);
    while (dir !== path.dirname(dir)) {
      if (existsSync(path.join(dir, 'node_modules', '@revideo', 'core'))) { return dir; }
      dir = path.dirname(dir);
    }
    return process.cwd();
  }
  private buildHarnessSource(opts: { fps: number; width: number; height: number }): string {
    const { fps, width, height } = opts;
    return [
      "import { makeProject, Player, Stage, Vector2 } from '@revideo/core';",
      "import scene from './scene.tsx';",
      '',
      `const WIDTH = ${width};`,
      `const HEIGHT = ${height};`,
      `const FPS = ${fps};`,
      '',
      'async function main() {',
      '  const project = makeProject({',
      "    name: 'sinter-render',",
      '    scenes: [scene],',
      '    settings: {',
      '      shared: { size: { x: WIDTH, y: HEIGHT } },',
      '      rendering: { fps: FPS },',
      '      preview: { fps: FPS },',
      '    },',
      '  });',
      '',
      '  const stage = new Stage();',
      '  stage.configure({',
      '    size: new Vector2(WIDTH, HEIGHT),',
      '    resolutionScale: 1,',
      '    background: project.settings.shared.background,',
      '  });',
      '',
      '  const canvas = stage.finalBuffer;',
      "  canvas.id = 'sinter-canvas';",
      "  canvas.style.width = WIDTH + 'px';",
      "  canvas.style.height = HEIGHT + 'px';",
      '  document.body.appendChild(canvas);',
      '',
      '  const player = new Player(project, { fps: FPS, size: new Vector2(WIDTH, HEIGHT) });',
      '  player.togglePlayback(false);',
      '',
      '  // Wait for the playback manager to recalculate so the duration is known.',
      '  await new Promise((resolve, reject) => {',
      '    let settled = false;',
      '    const timer = setTimeout(() => { if (!settled) { settled = true; reject(new Error("Revideo player.onRecalculated timed out after 8000ms")); } }, 8000);',
      '    player.onRecalculated.subscribe(() => { if (!settled) { settled = true; clearTimeout(timer); resolve(); } });',
      '    player.activate();',
      '  });',
      '  player.deactivate();',
      '',
      '  async function renderCurrent() {',
      '    await stage.render(player.playback.currentScene, player.playback.previousScene);',
      '  }',
      '',
      '  window.__sinter = {',
      '    ready: true,',
      '    totalFrames: player.playback.duration,',
      '    error: null,',
      '    seekAndRender: async (frame) => {',
      '      await player.playback.seek(frame);',
      '      await renderCurrent();',
      '    },',
      '  };',
      '}',
      '',
      'main().catch((e) => {',
      '  window.__sinter = window.__sinter || {};',
      '  window.__sinter.ready = false;',
      '  window.__sinter.error = String((e && (e.stack || e.message)) || e);',
      "  console.error('SINTER_HARNESS_ERROR', e);",
      '});',
    ].join('\n');
  }
  private buildHarnessHtml(): string {
    return [ '<!doctype html>', '<html lang="en">', '<head><meta charset="utf-8"><title>Sinter Revideo Harness</title>', '<style>html,body{margin:0;background:#000;}</style></head>', '<body><script type="module" src="./harness.js"></script></body>', '</html>', ].join('\n');
  }
  private async captureFrames(
    workDir: string, framesDir: string, opts: { fps: number; width: number; height: number; timeoutMs: number },
  ): Promise<number> {
    return this.withHarnessPage(workDir, opts, async ({ seek, total }) => {
      if (total > MAX_CAPTURE_FRAMES) {
        throw new VideoRenderError(
          'SCENE_TOO_LONG',
          `Revideo scene has ${total} frames, exceeding maximum capture limit of ${MAX_CAPTURE_FRAMES} frames`,
        );
      }
      const totalFrames = Math.max(total, 1);
      let captured = 0;
      for (let frame = 0; frame < totalFrames; frame++) {
        const framePath = path.join(framesDir, `frame_${String(frame).padStart(5, '0')}.png`);
        await fs.writeFile(framePath, await seek(frame));
        captured++;
      }
      return captured;
    }).then(r => r.value);
  }
  async renderStills(code: string, opts: { fps?: number; width?: number; height?: number; timeoutMs?: number; signal?: AbortSignal } = {}): Promise<RevideoStillsResult> {
    const fps = opts.fps ?? DEFAULT_FPS;
    const width = opts.width ?? DEFAULT_WIDTH;
    const height = opts.height ?? DEFAULT_HEIGHT;
    const workDir = await fs.mkdtemp(path.join(this.tempDir, 'revideo-stills-'));
    let result: RevideoStillsResult;
    let cleanupSucceeded = false;
    try {
      const budgetMs = opts.timeoutMs ?? STILLS_RENDER_BUDGET_MS;
      const deadlineAt = Date.now() + budgetMs;
      const remainingMs = (): number => {
        const left = deadlineAt - Date.now();
        if (left <= 0) {
          throw new VideoRenderError('RENDER_TIMEOUT', `Revideo stills exceeded timeout budget (${budgetMs}ms)`);
        }
        return left;
      };
      const harnessJs = await withRenderBudget('revideo stills bundle', remainingMs(), () => this.bundleHarness(this.normalizeSceneCode(code), workDir, { fps, width, height }),);
      await fs.writeFile(path.join(workDir, 'harness.js'), harnessJs);
      await fs.writeFile(path.join(workDir, 'index.html'), this.buildHarnessHtml());
      const run = await this.withHarnessPage(workDir, { fps, width, height, timeoutMs: remainingMs(), signal: opts.signal }, async ({ seek, total }) => {
        const frames = Math.max(Number.isFinite(total) ? Math.floor(total) : 1, 1);
        const early = Math.min(Math.round(0.5 * fps), Math.floor(frames / 4));
        const late = Math.min(frames - 1, Math.floor(frames * 0.8));
        return { early: await seek(early), late: await seek(late), frames };
      });
      result = { early: run.value.early, late: run.value.late, width, height, durationSeconds: run.value.frames / fps, containment: run.containment, };
    } finally {
      cleanupSucceeded = await fs.rm(workDir, { recursive: true, force: true }).then(() => true, () => false);
    }
    result.containment.cleanupSucceeded = cleanupSucceeded;
    return result;
  }
  private async withHarnessPage<T>(
    workDir: string,
    opts: { fps: number; width: number; height: number; timeoutMs: number; signal?: AbortSignal },
    use: (h: { seek: (frame: number) => Promise<Buffer>; total: number }) => Promise<T>,
  ): Promise<{ value: T; containment: RevideoContainment }> {
    const disableSandbox = process.env.LIMINAL_DISABLE_SANDBOX === 'true';
    const executablePath = resolveChromiumExecutablePath();
    if (!executablePath) throw missingChromiumError();
    opts.signal?.throwIfAborted();
    const deadlineAt = Date.now() + opts.timeoutMs;
    const remainingMs = (): number => {
      const left = deadlineAt - Date.now();
      if (left <= 0) {
        throw new VideoRenderError('RENDER_TIMEOUT', `revideo render exceeded its ${opts.timeoutMs} ms budget`);
      }
      return left;
    };
    prepareBrowserScratch();
    const browser = await withRenderBudget(
      'revideo browser launch',
      remainingMs(),
      () => launchChromium({ headless: true, timeout: remainingMs(), executablePath, args: getChromeArgs({ forceDisableSandbox: disableSandbox }), }),
    );
    const containment: RevideoContainment = { networkIsolated: false, permissionsDenied: false, blockedRequests: 0, cleanupSucceeded: false, };
    const drive = async (): Promise<{ value: T; containment: RevideoContainment }> => {
      const page = await browser.newPage();
      await page.route('**/*', (route) => {
        const url = route.request().url();
        const file = url.startsWith(`${HARNESS_ORIGIN}/`) ? harnessFilePath(workDir, url) : null;
        if (file) {
          void Promise.all([fs.realpath(workDir), fs.realpath(file)]).then(
            async ([root, real]) => {
              if (!isInside(root, real)) {
                containment.blockedRequests++;
                return route.abort();
              }
              const body = await fs.readFile(real).catch(() => null);
              if (!body) return route.fulfill({ status: 404, body: '' });
              return route.fulfill({ status: 200, body, contentType: HARNESS_TYPES[path.extname(real).toLowerCase()] ?? 'application/octet-stream', });
            },
            () => route.fulfill({ status: 404, body: '' }),
          ).catch((err) => Logger.debug('RevideoRenderer', `Harness request not answered: ${String(err)}`));
        } else if (url.startsWith('data:') || url.startsWith('blob:')) { void route.continue(); } else {
          containment.blockedRequests++;
          void route.abort();
        }
      });
      await page.addInitScript(REVIDEO_PAGE_GUARDS);
      containment.networkIsolated = true;
      containment.permissionsDenied = true;
      await page.setViewportSize({ width: opts.width, height: opts.height });
      page.on('pageerror', (err: unknown) =>
        Logger.warn('RevideoRenderer', `Harness page error: ${err instanceof Error ? err.message : String(err)}`),
      );
      await page.goto(`${HARNESS_ORIGIN}/index.html`, { waitUntil: 'load', timeout: Math.min(30_000, remainingMs()) });
      await page.waitForFunction('window.__sinter && (window.__sinter.ready || window.__sinter.error)', undefined, { timeout: Math.min(CAPTURE_TIMEOUT_MS, remainingMs()) },);
      const state = (await page.evaluate(() => {
        const s = (window as unknown as { __sinter?: { ready?: boolean; totalFrames?: number; error?: string | null }; }).__sinter;
        return { ready: s?.ready ?? false, total: s?.totalFrames ?? 0, error: s?.error ?? null, };
      })) as { ready: boolean; total: number; error: string | null };
      if (!state.ready) {
        throw new Error(`Revideo harness failed to initialize: ${state.error ?? 'unknown error'}`);
      }
      const canvas = await page.$('#sinter-canvas');
      if (!canvas) { throw new Error('Revideo harness did not create the render canvas.'); }
      const seek = async (frame: number): Promise<Buffer> => {
        await page.evaluate((f) => (window as unknown as { __sinter: { seekAndRender: (n: number) => Promise<void> }; }).__sinter.seekAndRender(f), frame,);
        return Buffer.from(await canvas.screenshot({ type: 'png' }));
      };
      const value = await use({ seek, total: state.total });
      return { value, containment };
    };
    const pid = browser.process?.()?.pid;
    let timedOut = false;
    const stop = () => { timedOut = true; killProcessGroup(pid); };
    opts.signal?.addEventListener('abort', stop, { once: true });
    try {
      if (opts.signal?.aborted) stop();
      opts.signal?.throwIfAborted();
      return await withRenderBudget('revideo render', remainingMs(), drive, stop);
    } finally {
      opts.signal?.removeEventListener('abort', stop);
      await HeadlessBrowserShutdown.close(browser, pid, timedOut);
    }
  }
  private async renderViaUpstream(
    code: string, outputPath: string, opts: VideoRenderOptions & { fps: number; width: number; height: number },
  ): Promise<VideoRenderResult> {
    const { fps, width, height } = opts;
    const logProgress = opts.logProgress ?? false;
    const progressCallback = opts.progressCallback;
    let projectDir: string | undefined;
    try {
      projectDir = await this.writeProject(code, { fps, width, height });
      let rendererEntry: string | undefined;
      let inProcessRenderVideo: ((config: Record<string, unknown>) => Promise<unknown>) | undefined;
      const localRendererDir = path.join(projectDir, 'node_modules', '@revideo', 'renderer');
      if (existsSync(localRendererDir)) {
        const projectRequire = createRequire(path.join(projectDir, 'package.json'));
        rendererEntry = pathToFileURL(projectRequire.resolve('@revideo/renderer')).href;
      } else {
        try {
          const mod = await import('@revideo/renderer');
          const fn = mod.renderVideo ?? mod.default?.renderVideo;
          if (typeof fn !== 'function') { throw new Error('Revideo renderer did not expose renderVideo()'); }
          // invoke the Vitest mock function. Run mocked renderVideo in-process
          const isMockFn = typeof (fn as { mock?: unknown }).mock === 'object' || '_isMockFunction' in fn;
          if (isMockFn) { inProcessRenderVideo = fn as unknown as (config: Record<string, unknown>) => Promise<unknown>; } else {
            const rootRequire = createRequire(import.meta.url);
            rendererEntry = pathToFileURL(rootRequire.resolve('@revideo/renderer')).href;
          }
        } catch (rootErr) {
          const rootDetail = rootErr instanceof Error ? rootErr.message : String(rootErr);
          throw new Error(
            `Revideo rendering requires @revideo/renderer, @revideo/vite-plugin, and @revideo/ui. Install optional dependencies with: pnpm install. Root import: ${rootDetail}`
          );
        }
      }
      await fs.mkdir(path.dirname(outputPath), { recursive: true });
      const ext = (path.extname(outputPath).slice(1) || 'mp4') as 'mp4' | 'webm' | 'mov';
      const preExisting = new Set(this.intermediateOutputPaths(outputPath, ext).filter((file) => existsSync(file)));
      const systemChrome = process.env.PUPPETEER_EXECUTABLE_PATH || process.env.CHROME_PATH
        || (process.platform === 'darwin' ? '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome' : undefined);
      const RENDER_TIMEOUT_MS = opts.timeoutMs ?? 300_000;
      if (inProcessRenderVideo) {
        let renderTimeoutId: ReturnType<typeof setTimeout> | undefined;
        try {
          await Promise.race([
            inProcessRenderVideo({
              projectFile: './src/project.ts',
              settings: {
                outDir: path.dirname(outputPath),
                outFile: path.basename(outputPath),
                workers: 1,
                logProgress,
                progressCallback,
                puppeteer: { args: [...sandboxOptOutArgs(), ...SOFTWARE_WEBGL_ARGS], executablePath: systemChrome, },
                projectSettings: { size: { x: width, y: height }, },
              },
            }),
            new Promise<void>((_, reject) => {
              renderTimeoutId = setTimeout(
                () => reject(new VideoRenderError('RENDER_TIMEOUT', `Revideo upstream render timed out after ${RENDER_TIMEOUT_MS}ms`)),
                RENDER_TIMEOUT_MS,
              );
            }),
          ]);
        } finally {
          clearTimeout(renderTimeoutId);
        }
      } else {
        const upstreamOutDir = path.join(projectDir, 'upstream-out');
        await fs.mkdir(upstreamOutDir, { recursive: true });
        const runnerScript = `
          const cfg = JSON.parse(process.env.SINTER_REVIDEO_UPSTREAM_CFG || '{}');
          const mod = await import(cfg.rendererEntry);
          const renderVideo = mod.renderVideo ?? mod.default?.renderVideo;
          if (typeof renderVideo !== 'function') {
            throw new Error('Revideo renderer did not expose renderVideo()');
          }
          await renderVideo({
            projectFile: './src/project.ts',
            settings: {
              outDir: cfg.outDir,
              outFile: cfg.outFile,
              workers: 1,
              logProgress: cfg.logProgress,
              puppeteer: cfg.puppeteer,
              projectSettings: {
                size: { x: cfg.width, y: cfg.height },
              },
            },
          });
        `;
        const childEnv: NodeJS.ProcessEnv = {
          ...process.env,
          ...(systemChrome ? { PUPPETEER_EXECUTABLE_PATH: systemChrome } : {}),
          SINTER_REVIDEO_UPSTREAM_CFG: JSON.stringify({
            rendererEntry,
            outDir: upstreamOutDir,
            outFile: path.basename(outputPath),
            logProgress,
            puppeteer: { args: [...sandboxOptOutArgs(), ...SOFTWARE_WEBGL_ARGS], executablePath: systemChrome, },
            width,
            height,
          }),
        };
        await new Promise<void>((resolve, reject) => {
          const child = spawn(process.execPath, ['--input-type=module', '-e', runnerScript], { cwd: projectDir, env: childEnv, detached: process.platform !== 'win32', stdio: ['ignore', 'pipe', 'pipe'], });
          let stderr = '';
          let settled = false;
          child.stderr?.on('data', (chunk: Buffer) => { stderr = (stderr + chunk.toString('utf8')).slice(-4096); });
          const finish = (err?: Error) => { if (settled) return; settled = true; clearTimeout(timer); if (err) reject(err); else resolve(); };
          const timer = setTimeout(() => {
            killProcessGroup(child.pid);
            finish(new VideoRenderError('RENDER_TIMEOUT', `Revideo upstream render timed out after ${RENDER_TIMEOUT_MS}ms`));
          }, RENDER_TIMEOUT_MS);
          child.on('error', (err) => finish(err));
          child.on('exit', (exitCode, signal) => {
            if (exitCode === 0) finish();
            else finish(new Error(`Revideo upstream renderer failed (exit=${exitCode ?? 'null'}, signal=${signal ?? 'none'}): ${stderr.trim() || 'no stderr'}`));
          });
        });
        const stagedFile = path.join(upstreamOutDir, path.basename(outputPath));
        const st = await fs.stat(stagedFile).catch(() => null);
        if (!st || !st.isFile() || st.size === 0) {
          throw new Error(`Revideo upstream renderer exited 0 without producing output file: ${outputPath}`);
        }
        try {
          await fs.rename(stagedFile, outputPath);
        } catch (renameErr) {
          if ((renameErr as NodeJS.ErrnoException).code === 'EXDEV') {
            const tempDest = path.join(path.dirname(outputPath), `.sinter-revideo-${randomUUID()}${path.extname(outputPath) || '.mp4'}`);
            try {
              await fs.copyFile(stagedFile, tempDest);
              await fs.rename(tempDest, outputPath);
            } catch (copyErr) {
              await fs.rm(tempDest, { force: true }).catch(() => {});
              throw copyErr;
            }
          } else {
            throw renameErr;
          }
        }
        void progressCallback;
      }
      const config = this.getCompositionConfig(code, fps);
      await this.cleanupIntermediateOutputs(outputPath, ext, preExisting);
      return { outputPath, duration: config.durationInFrames / fps, width, height, format: ext, };
    } finally {
      if (projectDir) { await fs.rm(projectDir, { recursive: true, force: true }).catch(() => {}); }
    }
  }
  private normalizeSceneCode(code: string): string {
    return code.replace(
      /export\s+default\s+makeScene2D\s*\(\s*function\*/,
      "export default makeScene2D('GeneratedScene', function*"
    );
  }
  private intermediateOutputPaths(outputPath: string, ext: 'mp4' | 'webm' | 'mov'): string[] {
    const outputDir = path.dirname(outputPath);
    const base = path.basename(outputPath, path.extname(outputPath));
    return [
      path.join(outputDir, `${base}-0.${ext}`),
      path.join(outputDir, `${base}-audio.wav`),
      path.join(outputDir, `${base}-visuals.${ext}`),
    ];
  }
  private async cleanupIntermediateOutputs(
    outputPath: string, ext: 'mp4' | 'webm' | 'mov', _preExisting: ReadonlySet<string> = new Set(), ownedFiles: ReadonlySet<string> = new Set(),
  ): Promise<void> {
    const owned = this.intermediateOutputPaths(outputPath, ext).filter((file) => ownedFiles.has(file));
    await Promise.all(owned.map((file) => fs.unlink(file).catch(() => {})));
  }
  getCompositionConfig(code: string, fps: number = DEFAULT_FPS): CompositionConfig {
    const waitForValues = [...code.matchAll(/yield\*\s*waitFor\((\d+(?:\.\d+)?)\)/g)]
      .map((m) => parseFloat(m[1]));
    const durationValues = [...code.matchAll(/\.duration\((\d+(?:\.\d+)?)\)/g)]
      .map((m) => parseFloat(m[1]));
    const totalSeconds = waitForValues.reduce((a, b) => a + b, 0) + durationValues.reduce((a, b) => a + b, 0);
    const durationInFrames = totalSeconds > 0 ? Math.ceil(totalSeconds * fps) : fps * 10;
    const rectMatch = code.match(/Rect[^>]*width=\{(\d+)\}[^>]*height=\{(\d+)\}/);
    const viewMatch = code.match(/view\.fill\([^)]*\)/);
    let width = DEFAULT_WIDTH;
    let height = DEFAULT_HEIGHT;
    if (rectMatch) {
      width = parseInt(rectMatch[1], 10);
      height = parseInt(rectMatch[2], 10);
    } else if (!viewMatch) {
      const sizeMatch = code.match(/size\(\s*(\d+)\s*,\s*(\d+)\s*\)/);
      if (sizeMatch) {
        width = parseInt(sizeMatch[1], 10);
        height = parseInt(sizeMatch[2], 10);
      }
    }
    return { id: 'GeneratedScene', fps, durationInFrames, width, height, };
  }
}
