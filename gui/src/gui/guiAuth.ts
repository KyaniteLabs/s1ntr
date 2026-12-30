const STORAGE_KEY = 'liminalGuiToken';
export interface GuiAuthEnvironment { href: string; storage: Pick<Storage, 'getItem' | 'setItem'>; replaceUrl: (next: string) => void; fetch: typeof fetch; }
export interface GuiAuthResult { token: string | null; href: string; }
export function readGuiToken(environment: Pick<GuiAuthEnvironment, 'href' | 'storage' | 'replaceUrl'>): GuiAuthResult {
  const url = new URL(environment.href);
  const fromQuery = url.searchParams.get('token');
  if (fromQuery) {
    environment.storage.setItem(STORAGE_KEY, fromQuery);
    url.searchParams.delete('token');
    environment.replaceUrl(url.toString());
    return { token: fromQuery, href: url.toString() };
  }
  return { token: environment.storage.getItem(STORAGE_KEY), href: environment.href };
}
function isSameOriginApi(input: RequestInfo | URL, origin: string): boolean {
  const raw = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
  if (raw.startsWith('/')) return raw.startsWith('/api/');
  try {
    const url = new URL(raw, origin);
    return url.origin === origin && url.pathname.startsWith('/api/');
  } catch { return false; }
}
function withToken(init: RequestInit, token: string): RequestInit {
  const headers = new Headers(init.headers);
  if (!headers.has('Authorization')) headers.set('Authorization', `Bearer ${token}`);
  return { ...init, headers };
}
let activeSessionPromise: Promise<void> = Promise.resolve();
export function ensureGuiAuthSession(): Promise<void> {
  return activeSessionPromise;
}
export function installGuiAuth(environment: GuiAuthEnvironment = { href: window.location.href, storage: window.sessionStorage, replaceUrl: (next) => window.history.replaceState({}, '', next), fetch: window.fetch.bind(window), }): () => void {
  const { token } = readGuiToken(environment);
  if (!token) {
    activeSessionPromise = Promise.resolve();
    return () => undefined;
  }
  const origin = new URL(environment.href).origin;
  const original = environment.fetch;
  const session = original(`${origin}/api/auth/session`, withToken({ method: 'POST' }, token))
    .then(() => undefined)
    .catch(() => undefined);
  activeSessionPromise = session;
  const wrapped = ((input: RequestInfo | URL, init: RequestInit = {}) =>
    isSameOriginApi(input, origin) ? session.then(() => original(input, withToken(init, token))) : original(input, init)) as typeof fetch;
  window.fetch = wrapped;
  return () => { window.fetch = original; activeSessionPromise = Promise.resolve(); };
}
