export const ALLOWED_RENDER_HOSTS: ReadonlySet<string> = new Set(['cdnjs.cloudflare.com', 'cdn.jsdelivr.net', 'unpkg.com', 'd3js.org', 'strudel.b-cdn.net',]);
export const ALLOWED_STRUDEL_GITHUB_PREFIXES: readonly string[] = ['/tidalcycles/Dirt-Samples/', '/ritchse/tidal-drum-machines/main/machines/', '/sgossner/VCSL/master/', '/felixroos/dough-samples/main/piano/',];
export function isAllowedStrudelSampleUrl(url: URL): boolean {
  if (url.protocol !== 'https:') return false;
  if (url.hostname.toLowerCase() !== 'raw.githubusercontent.com') return false;
  if (url.search !== '' || url.username !== '' || url.password !== '') return false;
  if (/%2e|%2f|%5c/i.test(url.pathname)) return false;
  return ALLOWED_STRUDEL_GITHUB_PREFIXES.some((prefix) => url.pathname.startsWith(prefix));
}
export function isAllowedRenderRequestUrl(rawUrl: string, policy: 'assets-only' | 'isolated' = 'assets-only'): boolean {
  let url: URL;
  try {
    url = new URL(rawUrl);
  } catch { return false; }
  if (url.protocol === 'file:') return policy !== 'isolated';
  if (url.protocol === 'data:' || url.protocol === 'blob:' || url.protocol === 'about:') { return true; }
  if (url.protocol !== 'http:' && url.protocol !== 'https:') { return false; }
  if (policy === 'isolated') {
    const host = url.hostname.toLowerCase();
    return host === 'strudel.b-cdn.net' || isAllowedStrudelSampleUrl(url);
  }
  const host = url.hostname.toLowerCase();
  if (host === 'localhost' || host === '127.0.0.1' || host === '[::1]' || host === '::1') { return true; }
  return ALLOWED_RENDER_HOSTS.has(host) || isAllowedStrudelSampleUrl(url);
}
export const RENDER_ORIGIN = 'http://sinter-render.invalid';
export function engineLoadTimeoutError(html: string, err: unknown, timeoutMs: number): Error | undefined {
  const engine = html.match(/<html\b[^>]*\bdata-sinter-engine="([A-Za-z0-9_-]+)"/)?.[1];
  if (!engine) return undefined;
  const e = err as { name?: unknown; message?: unknown } | null;
  const message = typeof e?.message === 'string' ? e.message : String(err);
  const timedOut = e?.name === 'TimeoutError' || /Timeout \d+ms exceeded/.test(message);
  if (!timedOut) return undefined;
  return new Error(`ENGINE_NOT_READY:${engine}: page did not finish loading within ${timeoutMs} ms (${message.split('\n')[0]})`);
}
