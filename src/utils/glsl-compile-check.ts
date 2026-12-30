import { spawnSync } from 'node:child_process';
import { prepareBrowserScratch } from './scratchSpace.js';
import { launchChromium, type ChromiumBrowser } from './playwrightBrowser.js';
export type CompileCheckStatus = 'pass' | 'compile-error' | 'infra-unavailable';
export interface CompileCheckResult { success: boolean; status: CompileCheckStatus; error?: string; }
export interface ShaderSources { isGlsl300: boolean; vertexShaderSrc: string; fragmentShaderSrc: string; }
export function buildShaderSources(shaderCode: string): ShaderSources {
  const isGlsl300 = /^#version\s+300\s+es\b/m.test(shaderCode);
  const hasMain = /\bvoid\s+main\s*\(/.test(shaderCode);
  let source: string;
  if (isGlsl300) { source = shaderCode; } else {
    let preamble = 'precision mediump float;\n';
    if (!/\bu_resolution\b/.test(shaderCode)) { preamble += 'uniform vec2 u_resolution;\n'; }
    if (!/\bu_time\b/.test(shaderCode)) { preamble += 'uniform float u_time;\n'; }
    const directives: string[] = [];
    const rest: string[] = [];
    for (const line of shaderCode.split('\n')) {
      (/^[ \t]*#[ \t]*(?:version|extension)\b/.test(line) ? directives : rest).push(line);
    }
    source = (directives.length ? directives.join('\n') + '\n' : '') + preamble + rest.join('\n');
  }
  const vertexShaderSrc = isGlsl300
    ? '#version 300 es\nin vec2 a_position; void main() { gl_Position = vec4(a_position, 0.0, 1.0); }'
    : 'attribute vec2 a_position; void main() { gl_Position = vec4(a_position, 0.0, 1.0); }';
  const hasMainImage = /\bvoid\s+mainImage\s*\(/.test(source);
  const fragmentShaderSrc = (isGlsl300 || hasMain)
    ? source
    : hasMainImage
      ? `${source}\nvoid main(){mainImage(gl_FragColor, gl_FragCoord.xy);}`
      : source;
  return { isGlsl300, vertexShaderSrc, fragmentShaderSrc };
}
let browserInstance: ChromiumBrowser | null = null;
let browserInitPromise: Promise<ChromiumBrowser | null> | null = null;
const LAUNCH_TIMEOUT_MS = 10_000;
const PAGE_TIMEOUT_MS = 15_000;
let browserShutdownGen = 0;
let idleCloseTimer: NodeJS.Timeout | null = null;
let exitHookInstalled = false;
const IDLE_CLOSE_MS = 15_000;
function scheduleIdleClose(): void {
  if (idleCloseTimer) clearTimeout(idleCloseTimer);
  idleCloseTimer = setTimeout(() => { idleCloseTimer = null; void browserShutdown(); }, IDLE_CLOSE_MS);
  idleCloseTimer.unref();
}
export async function getOrCreateBrowser(): Promise<ChromiumBrowser | null> {
  if (!exitHookInstalled) {
    exitHookInstalled = true;
    process.once('exit', () => {
      try { browserInstance?.process?.()?.kill('SIGKILL'); } catch { /* already exited */ }
    });
  }
  if (browserInstance !== null) {
    if (browserInstance.isConnected() !== false) {
      scheduleIdleClose();
      return browserInstance;
    }
    browserInstance = null;
  }
  if (browserInitPromise !== null) return browserInitPromise;
  const disableSandbox = process.env.LIMINAL_DISABLE_SANDBOX === 'true';
  const gen = browserShutdownGen;
  browserInitPromise = (async () => {
    try {
      const fs = await import('node:fs');
      const chromePaths = [
        '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
        '/Applications/Chromium.app/Contents/MacOS/Chromium',
        '/usr/bin/google-chrome',
        '/usr/bin/chromium-browser',
        '/usr/bin/chromium',
        process.platform === 'win32' ? 'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe' : null,
        process.platform === 'win32' ? 'C:\\Program Files (x86)\\Google\\Chrome\\Application\\chrome.exe' : null,
      ].filter(Boolean) as string[];
      let chromeExecutablePath: string | undefined;
      for (const p of chromePaths) {
        if (fs.existsSync(p)) {
          chromeExecutablePath = p;
          break;
        }
      }
      const { getChromeArgs } = await import('../security/SandboxConfig.js');
      prepareBrowserScratch();
      const launched = await launchChromium({
        headless: true,
        executablePath: chromeExecutablePath,
        timeout: LAUNCH_TIMEOUT_MS,
        args: [...getChromeArgs({ forceDisableSandbox: disableSandbox }), '--enable-webgl', '--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist',],
      });
      if (gen !== browserShutdownGen) {
        await launched.close().catch(() => undefined);
        return null;
      }
      if (typeof launched.on === 'function') { launched.on('disconnected', () => { if (browserInstance === launched) { browserInstance = null; browserInitPromise = null; } }); }
      browserInstance = launched;
      scheduleIdleClose();
      return browserInstance;
    } catch {
      browserInstance = null;
      browserInitPromise = null;
      return null;
    }
  })();
  return browserInitPromise;
}
export async function browserShutdown(): Promise<void> {
  if (idleCloseTimer) {
    clearTimeout(idleCloseTimer);
    idleCloseTimer = null;
  }
  browserShutdownGen += 1;
  const browser = browserInstance;
  browserInstance = null;
  browserInitPromise = null;
  if (browser) {
    try {
      await browser.close();
    } catch {
      // Ignore close errors
    }
  }
}
type HarnessResult = { error: string | null; infra?: boolean };
export async function checkGLSLCompile(fragmentShader: string): Promise<CompileCheckResult> {
  const browser = await getOrCreateBrowser();
  if (!browser) { return { success: false, status: 'infra-unavailable', error: 'Chrome/Chromium unavailable', }; }
  let page: import('playwright').Page | null = null;
  try {
    page = await browser.newPage();
    await page.goto('about:blank', { waitUntil: 'domcontentloaded', timeout: PAGE_TIMEOUT_MS });
    const { isGlsl300, vertexShaderSrc, fragmentShaderSrc } = buildShaderSources(fragmentShader);
    const result = await new Promise<HarnessResult>((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error('Shader evaluation timed out')), PAGE_TIMEOUT_MS);
      page!.evaluate(({ isGlsl300, vertexShaderSrc, fragmentShaderSrc }: ShaderSources) => {
        const canvas = document.createElement('canvas');
        canvas.width = 1;
        canvas.height = 1;
        let gl: WebGLRenderingContext | WebGL2RenderingContext | null = null;
        if (isGlsl300) { gl = (canvas.getContext('webgl2') as WebGL2RenderingContext | null); }
        if (!gl) {
          gl = (canvas.getContext('webgl') ||
            (canvas as HTMLCanvasElement & { getContext(x: string): WebGLRenderingContext | null }).getContext('experimental-webgl')) as WebGLRenderingContext | null;
        }
        if (!gl) { return { error: 'WebGL not available', infra: true }; }
        gl.getExtension('OES_standard_derivatives');
        const vs = gl.createShader(gl.VERTEX_SHADER);
        if (!vs) return { error: 'Failed to create vertex shader' };
        gl.shaderSource(vs, vertexShaderSrc);
        gl.compileShader(vs);
        if (!gl.getShaderParameter(vs, gl.COMPILE_STATUS)) {
          const log = gl.getShaderInfoLog(vs) || 'Unknown vertex shader error';
          gl.deleteShader(vs);
          return { error: `Vertex: ${log}` };
        }
        const fs = gl.createShader(gl.FRAGMENT_SHADER);
        if (!fs) { gl.deleteShader(vs); return { error: 'Failed to create fragment shader' }; }
        gl.shaderSource(fs, fragmentShaderSrc);
        gl.compileShader(fs);
        if (!gl.getShaderParameter(fs, gl.COMPILE_STATUS)) {
          const log = gl.getShaderInfoLog(fs) || 'Unknown fragment shader error';
          gl.deleteShader(vs);
          gl.deleteShader(fs);
          return { error: `Fragment: ${log}` };
        }
        const program = gl.createProgram();
        if (!program) { gl.deleteShader(vs); gl.deleteShader(fs); return { error: 'Failed to create program' }; }
        gl.attachShader(program, vs);
        gl.attachShader(program, fs);
        gl.linkProgram(program);
        if (!gl.getProgramParameter(program, gl.LINK_STATUS)) {
          const log = gl.getProgramInfoLog(program) || 'Unknown link error';
          gl.deleteShader(vs);
          gl.deleteShader(fs);
          gl.deleteProgram(program);
          return { error: `Link: ${log}` };
        }
        gl.deleteProgram(program);
        gl.deleteShader(vs);
        gl.deleteShader(fs);
        return { error: null };
      }, { isGlsl300, vertexShaderSrc, fragmentShaderSrc }).then(resolve).catch(reject).finally(() => clearTimeout(timer));
    });
    if (result.infra) { return { success: false, status: 'infra-unavailable', error: result.error ?? undefined }; }
    if (result.error) {
      // eslint-disable-next-line no-control-regex -- intentionally match non-printing diagnostic bytes
      const error = result.error.replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/g, '');
      return { success: false, status: 'compile-error', error };
    }
    return { success: true, status: 'pass' };
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    return { success: false, status: 'infra-unavailable', error: `Browser error: ${message}` };
  } finally {
    if (page) {
      try { await page.close(); } catch { /* ignore */ }
    }
  }
}
export async function glslCompileCheck(fragmentShader: string): Promise<CompileCheckResult> {
  const browserResult = await checkGLSLCompile(fragmentShader);
  if (browserResult.status !== 'infra-unavailable') return browserResult;
  const reference = glslangCompileCheck(fragmentShader);
  if (reference) return reference;
  return browserResult;
}
export function glslangCompileCheck(fragmentShader: string): CompileCheckResult | null {
  const { fragmentShaderSrc } = buildShaderSources(fragmentShader);
  const run = spawnSync('glslangValidator', ['--stdin', '-S', 'frag'], { input: fragmentShaderSrc, encoding: 'utf8', timeout: PAGE_TIMEOUT_MS, });
  if (run.error) return null;
  if (run.status === 0) return { success: true, status: 'pass' };
  const log = `${run.stdout ?? ''}${run.stderr ?? ''}`;
  const errors = log.split('\n').filter((l) => /^ERROR:/.test(l) && !/compilation errors/.test(l));
  return {
    success: false,
    status: 'compile-error',
    error: `Fragment (glslang): ${(errors.length ? errors.join('\n') : log).trim().slice(0, 2000)}`,
  };
}
