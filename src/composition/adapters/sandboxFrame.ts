/**
 * sandboxFrame - run generated sketch code in a sandboxed iframe (#1533).
 *
 * Generated p5 / Tone / Three / Hydra code must never run in the host realm.
 * The GeneratedCodeGuard is a pre-check (a denylist can be bypassed), the
 * iframe is the boundary:
 *
 *  - sandbox="allow-scripts" only: no allow-same-origin, so the frame gets an
 *    opaque origin and cannot reach the parent's DOM, cookies or storage;
 *    no allow-forms/popups/top-navigation either.
 *  - srcdoc carries a CSP meta with default-src 'none': no network, no
 *    nested frames, no workers. Only inline script/style and data:/blob:
 *    media are allowed, so a vendored library must be inlined, never linked.
 *  - the host only sees what the frame posts back (a small, typed state
 *    object). Messages are accepted only from this frame's own window.
 */
import { readVendorAsset } from '../../utils/vendorAssets.js';
import { scriptSafe } from '../../utils/scriptEmbed.js';
export const SANDBOX_ATTRIBUTE = 'allow-scripts';
export const SANDBOX_CSP =
  "default-src 'none'; script-src 'unsafe-inline' 'unsafe-eval'; style-src 'unsafe-inline'; img-src data: blob:; media-src data: blob:; base-uri 'none'; form-action 'none';";
export const SANDBOX_MESSAGE_TAG = 's1ntr-sandbox-state';
export const SANDBOX_ERROR_TAG = 's1ntr-sandbox-error';
const UNSAFE_STATE_KEYS = new Set(['__proto__', 'constructor', 'prototype']);
function sanitizeStateValue(
  value: unknown, memo: WeakMap<object, { done: boolean; clean: unknown }> = new WeakMap(),
): unknown {
  if (value === null || typeof value !== 'object') return value;
  const visited = memo.get(value);
  if (visited) return visited.done ? visited.clean : undefined;
  const entry = { done: false, clean: undefined as unknown };
  memo.set(value, entry);
  if (Array.isArray(value)) {
    entry.clean = value.map((item) => sanitizeStateValue(item, memo));
    entry.done = true;
    return entry.clean;
  }
  const proto = Object.getPrototypeOf(value);
  if (proto !== Object.prototype && proto !== null) {
    entry.clean = value;
    entry.done = true;
    return value;
  }
  const clean: Record<string, unknown> = {};
  for (const key of Object.keys(value)) {
    if (UNSAFE_STATE_KEYS.has(key)) continue;
    Object.defineProperty(clean, key, { value: sanitizeStateValue((value as Record<string, unknown>)[key], memo), writable: true, enumerable: true, configurable: true, });
  }
  entry.done = true;
  entry.clean = clean;
  return clean;
}
export interface SandboxFrameOptions { libs: string[]; script: string; width: number; height: number; transparent?: boolean; title: string; settleTimeoutMs?: number; }
export const DEFAULT_SETTLE_TIMEOUT_MS = 10_000;
export interface SandboxFrame {
  iframe: HTMLIFrameElement;
  readonly state: Record<string, unknown>;
  readonly ready: boolean;
  readonly error: string | null;
  whenSettled(cb: (ok: boolean) => void): void;
  destroy(): void;
}
export async function loadSandboxLib(urlPath: string): Promise<string> {
  if (typeof window !== 'undefined' && typeof fetch === 'function') {
    try {
      const res = await fetch(urlPath, { signal: AbortSignal.timeout(DEFAULT_SETTLE_TIMEOUT_MS) });
      if (res.ok) return await res.text();
      await res.body?.cancel?.().catch(() => undefined);
    } catch {
      // No network origin to resolve against (tests, Node): read the vendored file.
    }
  }
  return readVendorAsset(urlPath);
}
function attrEscape(text: string): string {
  return text.replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;');
}
export function buildSandboxSrcdoc(opts: SandboxFrameOptions): string {
  const bg = opts.transparent ? 'transparent' : '#000';
  const libs = opts.libs.map((src) => `<script>${scriptSafe(src)}</script>`).join('\n');
  const bridge = `
window.__s1ntrReport = function (state) {
  try { parent.postMessage({ tag: ${JSON.stringify(SANDBOX_MESSAGE_TAG)}, state: state }, '*'); } catch (err) { console.debug('[sinter] best-effort step failed (src/composition/adapters/sandboxFrame.ts):', err); }
};
function __s1ntrFail(m) {
  try { parent.postMessage({ tag: ${JSON.stringify(SANDBOX_ERROR_TAG)}, message: String(m).slice(0, 500) }, '*'); } catch (err) { console.debug('[sinter] best-effort step failed (src/composition/adapters/sandboxFrame.ts):', err); }
}
window.addEventListener('error', function (e) { __s1ntrFail(e && e.message ? e.message : 'error'); });
window.addEventListener('unhandledrejection', function (e) { __s1ntrFail(e && e.reason && e.reason.message ? e.reason.message : 'unhandled rejection'); });`;
  return [
    '<!doctype html>',
    '<html><head><meta charset="utf-8">',
    `<meta http-equiv="Content-Security-Policy" content="${attrEscape(SANDBOX_CSP)}">`,
    `<title>${attrEscape(opts.title)}</title>`,
    `<style>html,body{margin:0;padding:0;overflow:hidden;background:${bg}}canvas{display:block}</style>`,
    '</head><body>',
    `<script>${scriptSafe(bridge + COMMAND_LISTENER)}</script>`,
    libs,
    `<script>${scriptSafe(opts.script)}</script>`,
    '</body></html>',
  ].join('\n');
}
export function mountSandboxFrame(container: HTMLElement, opts: SandboxFrameOptions): SandboxFrame {
  const iframe = document.createElement('iframe');
  iframe.setAttribute('sandbox', SANDBOX_ATTRIBUTE);
  iframe.setAttribute('title', opts.title);
  iframe.style.width = '100%';
  iframe.style.height = '100%';
  iframe.style.border = '0';
  iframe.width = String(opts.width);
  iframe.height = String(opts.height);
  iframe.srcdoc = buildSandboxSrcdoc(opts);
  const state: Record<string, unknown> = {};
  let ready = false;
  let error: string | null = null;
  const waiters: Array<(ok: boolean) => void> = [];
  let outcome: boolean | null = null;
  let timer: ReturnType<typeof setTimeout> | null = null;
  const settle = (ok: boolean): void => {
    if (outcome !== null) return;
    outcome = ok;
    if (timer !== null) { clearTimeout(timer); timer = null; }
    for (const cb of waiters.splice(0)) cb(ok);
  };
  const onMessage = (event: MessageEvent): void => {
    if (event.source !== iframe.contentWindow) return;
    const data = event.data as { tag?: unknown; state?: unknown; message?: unknown } | null;
    if (!data) return;
    if (data.tag === SANDBOX_ERROR_TAG) {
      if (error === null) {
        error = typeof data.message === 'string' ? data.message : 'error';
        settle(false);
      }
      return;
    }
    if (data.tag !== SANDBOX_MESSAGE_TAG) return;
    if (data.state && typeof data.state === 'object' && !Array.isArray(data.state)) {
      const incoming = data.state as Record<string, unknown>;
      for (const key of Object.keys(incoming)) {
        if (UNSAFE_STATE_KEYS.has(key)) continue;
        Object.defineProperty(state, key, { value: sanitizeStateValue(incoming[key]), writable: true, enumerable: true, configurable: true, });
      }
      if (!ready) {
        ready = true;
        settle(error === null);
      }
    }
  };
  window.addEventListener('message', onMessage);
  container.appendChild(iframe);
  const timeoutMs = opts.settleTimeoutMs ?? DEFAULT_SETTLE_TIMEOUT_MS;
  if (timeoutMs > 0) {
    timer = setTimeout(() => {
      timer = null;
      if (outcome !== null) return;
      if (error === null) error = `sandbox frame reported nothing within ${timeoutMs} ms`;
      settle(false);
    }, timeoutMs);
  }
  return {
    iframe,
    state,
    get ready() { return ready; },
    get error() { return error; },
    whenSettled(cb: (ok: boolean) => void): void {
      if (outcome !== null) cb(outcome);
      else waiters.push(cb);
    },
    destroy(): void {
      if (timer !== null) { clearTimeout(timer); timer = null; }
      window.removeEventListener('message', onMessage);
      settle(false);
      iframe.remove();
    },
  };
}
export interface SandboxedInstance {
  iframe: HTMLIFrameElement | null;
  readonly state: Record<string, unknown>;
  readonly ready: boolean;
  readonly error: string | null;
  whenSettled(cb: (ok: boolean) => void): void;
  blocked: string[];
  send(command: string): void;
  destroy(): void;
}
export function importsPrelude(imports: Record<string, unknown> | undefined): string {
  if (!imports) return '';
  const lines: string[] = [];
  for (const [key, value] of Object.entries(imports)) {
    if (!/^[A-Za-z_$][\w$]*$/.test(key)) continue;
    if (typeof value === 'number' || typeof value === 'boolean') {
      lines.push(`var __import_${key} = ${Number.isFinite(value as number) || typeof value === 'boolean' ? String(value) : 'null'};`);
    } else if (typeof value === 'string') {
      lines.push(`var __import_${key} = ${JSON.stringify(value).replace(/</g, '\\u003c')};`);
    }
  }
  return lines.join('\n');
}
export const COMMAND_LISTENER = `
window.addEventListener('message', function (e) {
  if (e.source === parent && e.data && typeof e.data.cmd === 'string' && typeof window.__s1ntrOnCommand === 'function') {
    window.__s1ntrOnCommand(e.data.cmd);
  }
});`;
/**
 * Pre-check, then mount. `violations` come from GeneratedCodeGuard plus the
 * adapter's own pattern list; when any exist the code is never mounted.
 */
export function mountGuardedFrame(
  container: HTMLElement, violations: string[], opts: SandboxFrameOptions,
): SandboxedInstance {
  if (violations.length > 0) {
    return { iframe: null, state: {}, ready: false, error: null, whenSettled(cb) { cb(false); }, blocked: violations, send() {}, destroy() {} };
  }
  const frame = mountSandboxFrame(container, opts);
  return {
    iframe: frame.iframe,
    state: frame.state,
    get ready() { return frame.ready; },
    get error() { return frame.error; },
    whenSettled: (cb) => frame.whenSettled(cb),
    blocked: [],
    send(command: string): void { frame.iframe.contentWindow?.postMessage({ cmd: command }, '*'); },
    destroy: () => frame.destroy(),
  };
}
const DANGEROUS_SANDBOX_PATTERNS: ReadonlyArray<{ pattern: RegExp; name: string }> = [
  { pattern: /\bwindow\s*[[.]/i, name: 'window access' }, { pattern: /\bdocument\s*[[.]/i, name: 'document access' },
  { pattern: /\bfetch\s*\(/i, name: 'fetch API' }, { pattern: /\beval\s*\(/i, name: 'eval()' },
  { pattern: /\bnew\s+Function\s*\(/i, name: 'Function constructor' }, { pattern: /\bFunction\s*\(/i, name: 'Function constructor' },
  { pattern: /\bsetTimeout\s*\(\s*['"`]/i, name: 'setTimeout string execution' }, { pattern: /\bsetInterval\s*\(\s*['"`]/i, name: 'setInterval string execution' },
  { pattern: /\bimport\s*\(/i, name: 'dynamic import()' }, { pattern: /\bimportScripts\s*\(/i, name: 'importScripts()' },
  { pattern: /\bXMLHttpRequest\b/i, name: 'XMLHttpRequest' }, { pattern: /\bWebSocket\b/i, name: 'WebSocket' },
  { pattern: /\bWorker\b/i, name: 'Web Worker' }, { pattern: /\blocalStorage\b/i, name: 'localStorage' },
  { pattern: /\bsessionStorage\b/i, name: 'sessionStorage' }, { pattern: /\bindexedDB\b/i, name: 'indexedDB' },
  { pattern: /\bopen\s*\(\s*['"`]/i, name: 'window.open()' }, { pattern: /\blocation\s*[=.]/i, name: 'location access' },
  { pattern: /\bparent\s*[[.]/i, name: 'parent access' }, { pattern: /\btop\s*[[.]/i, name: 'top access' },
];
const DANGEROUS_SANDBOX_MARKUP_PATTERNS: ReadonlyArray<{ pattern: RegExp; name: string }> = [
  { pattern: /<script\b/i, name: 'script tag' }, { pattern: /\son\w+\s*=/i, name: 'inline event handler' },
  { pattern: /javascript:/i, name: 'javascript URL' }, { pattern: /data:text\/javascript/i, name: 'javascript data URL' },
];
export function findDangerousSandboxCodePatterns(code: string, includeMarkup = false): string[] {
  const out: string[] = [];
  for (const { pattern, name } of DANGEROUS_SANDBOX_PATTERNS) if (pattern.test(code)) out.push(name);
  if (includeMarkup) for (const { pattern, name } of DANGEROUS_SANDBOX_MARKUP_PATTERNS) if (pattern.test(code)) out.push(name);
  return out;
}
