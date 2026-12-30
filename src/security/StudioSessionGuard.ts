/**
 * StudioSessionGuard — shared security guard consumed by gui/server.js and
 * TuiBridgeServer (ADR-0005 retains the bridge adapter for Studio).
 */
import { createHash, timingSafeEqual } from 'node:crypto';
export function sanitizeClientErrorMessage(err: unknown): string {
  const raw = err instanceof Error ? err.message : String(err ?? 'Internal error');
  return raw
    .replace(/([a-z]+:\/\/)[^@\s/]+@/gi, '$1***@')
    .replace(/\b(?:sk|rk|pk|ghp|gho|glpat|xoxb|AIza|Bearer\s+)[A-Za-z0-9._-]{12,}/g, '[redacted]')
    .replace(/(?:\/Users|\/home)\/[^/\s'"]+\/[^\s'"]*/g, '[local-path]')
    .replace(/[A-Za-z]:\\Users\\[^\\\s'"]+\\[^\s'"]*/g, '[local-path]')
    .slice(0, 300);
}
export function isPrivateStudioPath(pathname: string | null | undefined): boolean {
  const normalized = '/' + String(pathname || '') .toLowerCase() .split('/') .filter(Boolean) .join('/');
  return normalized === '/api' || normalized.startsWith('/api/') || normalized === '/progress' || normalized.startsWith('/progress/')
    || normalized === '/preview'
    || normalized.startsWith('/preview/');
}
export function constantTimeTokensMatch(provided: string, expected: string): boolean {
  const a = createHash('sha256').update(String(provided)).digest();
  const b = createHash('sha256').update(String(expected)).digest();
  return timingSafeEqual(a, b);
}
export function isCrossSiteWriteRequest(
  headers: Record<string, string | string[] | undefined>, allowedHosts: ReadonlySet<string> | null, extraOriginsEnv: string = process.env.SINTER_GUI_ALLOWED_ORIGINS || '',
): boolean {
  const secFetchSite = headers['sec-fetch-site'];
  if (secFetchSite === 'cross-site') return true;
  const rawOrigin = headers.origin;
  const origin = Array.isArray(rawOrigin) ? rawOrigin[0] : rawOrigin;
  if (origin === undefined) return false;
  if (origin === 'null') return true;
  let parsed: URL;
  try {
    parsed = new URL(origin);
  } catch { return true; }
  const hostname = parsed.hostname.toLowerCase().replace(/^\[|\]$/g, '');
  if (allowedHosts !== null && !allowedHosts.has(hostname)) return true;
  const originHostPort = parsed.host.toLowerCase();
  const rawHost = headers.host;
  const reqHost = (Array.isArray(rawHost) ? rawHost[0] : rawHost ?? '').toLowerCase();
  const extraOrigins = String(extraOriginsEnv) .split(',') .map((s) => s.trim().toLowerCase()) .filter(Boolean);
  const trustedDevPorts = new Set(['5173', '5174']);
  const originPort = parsed.port || (parsed.protocol === 'https:' ? '443' : '80');
  if (reqHost && originHostPort === reqHost) return false;
  if (extraOrigins.includes(parsed.origin.toLowerCase())) return false;
  if (trustedDevPorts.has(originPort) && (hostname === 'localhost' || hostname === '127.0.0.1' || hostname === '::1')) return false;
  return Boolean(reqHost);
}
