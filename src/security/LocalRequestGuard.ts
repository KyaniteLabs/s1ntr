import type { IncomingHttpHeaders, IncomingMessage, ServerResponse } from 'node:http';
import { logCSRFFailure } from './SecurityLogger.js';
const LOOPBACK_HOSTNAMES = ['localhost', '127.0.0.1', '::1'];
const WILDCARD_HOSTNAMES = new Set(['0.0.0.0', '::']);
const SAFE_METHODS = new Set(['GET', 'HEAD', 'OPTIONS']);
const normalize = (name: string): string => name.toLowerCase().replace(/^\[|\]$/g, '');
export function allowedHostsFor(bindHost?: string | null): ReadonlySet<string> | null {
  const bound = normalize((bindHost ?? '').trim());
  if (WILDCARD_HOSTNAMES.has(bound)) return null;
  const names = [...LOOPBACK_HOSTNAMES];
  if (bound) names.push(bound);
  return new Set(names.map(normalize));
}
export function hostnameOf(hostHeader: string | undefined): string | null {
  if (hostHeader === undefined) return null;
  if (typeof hostHeader !== 'string' || hostHeader === '' || /\s/.test(hostHeader)) return '';
  try {
    const parsed = new URL(`http://${hostHeader}`);
    if (parsed.username !== '' || parsed.password !== '' || parsed.pathname !== '/' || parsed.search !== '' || parsed.hash !== '') { return ''; }
    return normalize(parsed.hostname);
  } catch { return ''; }
}
export function portOf(hostHeader: string | undefined): string | null {
  if (hostHeader === undefined) return null;
  if (typeof hostHeader !== 'string' || hostHeader === '' || /\s/.test(hostHeader)) return null;
  try {
    const parsed = new URL(`http://${hostHeader}`);
    if (parsed.username !== '' || parsed.password !== '' || parsed.pathname !== '/' || parsed.search !== '' || parsed.hash !== '') { return null; }
    return parsed.port;
  } catch { return null; }
}
export function isCrossSiteWrite(headers: IncomingHttpHeaders, allowedHosts: ReadonlySet<string> | null): boolean {
  const sfs = headers['sec-fetch-site'];
  const sfsValues = Array.isArray(sfs) ? sfs : sfs !== undefined ? [sfs] : [];
  if (sfsValues.some((v) => v.trim().toLowerCase() === 'cross-site')) return true;
  const origin = headers.origin;
  if (origin === undefined) return false;
  if (origin === 'null') return true;
  let originUrl: URL;
  try {
    originUrl = new URL(origin);
  } catch { return true; }
  const originHost = normalize(originUrl.hostname);
  if (allowedHosts !== null && !allowedHosts.has(originHost)) return true;
  const hostHeader = headers.host;
  if (hostHeader !== undefined) {
    const targetHost = hostnameOf(hostHeader);
    if (!targetHost) return true;
    if (allowedHosts === null && originHost !== targetHost) return true;
    const targetPort = portOf(hostHeader);
    if (targetPort === null) return true;
    const effectiveOriginPort = originUrl.port || (originUrl.protocol === 'https:' ? '443' : '80');
    const effectiveTargetPort = targetPort || '80';
    if (effectiveOriginPort !== effectiveTargetPort) return true;
  } else if (allowedHosts === null) { return true; }
  return false;
}
export function rejectForeignRequest(
  req: IncomingMessage, res: ServerResponse, allowedHosts: ReadonlySet<string> | null,
): boolean {
  let error: string | null = null;
  if (allowedHosts) {
    const hostname = hostnameOf(req.headers.host);
    if (hostname !== null && !allowedHosts.has(hostname)) error = 'Forbidden host';
  }
  if (!error && !SAFE_METHODS.has((req.method ?? 'GET').toUpperCase()) && isCrossSiteWrite(req.headers, allowedHosts)) { error = 'Forbidden origin'; }
  if (!error) return false;
  logCSRFFailure(req.url ?? 'unknown', { userAgent: req.headers['user-agent'], details: { reason: error, method: req.method, host: req.headers.host ?? null, origin: req.headers.origin ?? null }, });
  res.writeHead(403, { 'Content-Type': 'application/json' });
  res.end(JSON.stringify({ error }));
  return true;
}
