import { lookup as defaultDnsLookup } from 'dns/promises';
import { lookup as callbackDnsLookup, type LookupAddress } from 'node:dns';
import http from 'node:http';
import https from 'node:https';
import { isIP } from 'node:net';
import { logSSRFAttempt } from './SecurityLogger.js';
import { PROVIDER_DEFAULTS } from '../config/ProviderRuntime.js';
export type DnsLookupFn = typeof defaultDnsLookup;
export class SSRFError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'SSRFError';
  }
}
export interface UrlValidationOptions { allowedHosts?: string[]; allowPrivateIPs?: boolean; allowLocalhost?: boolean; timeoutMs?: number; }
const PROVIDER_DEFAULT_HOSTS = Object.values(PROVIDER_DEFAULTS).flatMap(({ baseUrl }) => { try { return [new URL(baseUrl).hostname.toLowerCase()]; } catch { return []; } });
const DEFAULT_ALLOWED_HOSTS = [
  ...PROVIDER_DEFAULT_HOSTS,
  'api.openai.com',
  'api.minimaxi.com',    // MiniMax Chinese domestic
  'api.minimaxi.chat',   // MiniMax alternative
  'api.minimax.io',       // MiniMax International Token Plan
  'localhost',
  '127.0.0.1',
] as const;
const BLOCKED_HOSTS = [
  '169.254.169.254',  // AWS, GCP, Azure metadata
  '169.254.170.2',    // AWS ECS metadata
  'fd00:ec2::254',    // AWS IMDSv2 IPv6 metadata
  ['100', '100', '100', '200'].join('.'), // Alibaba Cloud metadata
  'metadata.google.internal',
  'metadata.oraclecloud.com',
];
const PRIVATE_IP_PATTERNS = [
  /^10\./,                          // 10.0.0.0/8
  /^100\.(6[4-9]|[7-9]\d|1[01]\d|12[0-7])\./, // RFC 6598 CGNAT (/10)
  /^172\.(1[6-9]|2[0-9]|3[0-1])\./, // 172.16.0.0/12
  /^192\.168\./,                    // 192.168.0.0/16
  /^127\./,                         // 127.0.0.0/8 (loopback)
  /^0\./,                           // 0.0.0.0/8
  /^169\.254\./,                    // 169.254.0.0/16 (link-local, cloud metadata)
  /^2(2[4-9]|3\d)\./,               // 224.0.0.0/4 (IPv4 multicast)
  /^2(4\d|5[0-5])\./,               // 240.0.0.0/4 (reserved/broadcast)
  /^::1?$/,                         // IPv6 loopback and unspecified
  /^f[cd][0-9a-f]{2}:/,             // fc00::/7 (IPv6 unique local)
  /^fe[89ab][0-9a-f]:/,             // fe80::/10 (IPv6 link-local)
  /^ff[0-9a-f]{2}:/,                // ff00::/8 (IPv6 multicast)
  /^64:ff9b:/,                      // 64:ff9b::/96 (NAT64 well-known prefix)
];
function parseIPv6Groups(address: string): number[] | null {
  if (!address.includes(':')) return null;
  let work = address;
  const ipv4Tail = /^(.*:)(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/.exec(work);
  if (ipv4Tail) {
    const octets = ipv4Tail.slice(2, 6).map(Number);
    if (octets.some((n) => !Number.isInteger(n) || n < 0 || n > 255)) return null;
    work = `${ipv4Tail[1]}${((octets[0] << 8) | octets[1]).toString(16)}:${((octets[2] << 8) | octets[3]).toString(16)}`;
  }
  const halves = work.split('::');
  if (halves.length > 2) return null;
  const left = halves[0] ? halves[0].split(':') : [];
  const right = halves.length === 2 && halves[1] ? halves[1].split(':') : [];
  const missing = 8 - (left.length + right.length);
  if (halves.length === 1 ? missing !== 0 : missing < 1) return null;
  const parts = halves.length === 2 ? [...left, ...Array<string>(missing).fill('0'), ...right] : left;
  if (parts.length !== 8) return null;
  const groups: number[] = [];
  for (const part of parts) {
    if (!/^[0-9a-f]{1,4}$/i.test(part)) return null;
    groups.push(parseInt(part, 16));
  }
  return groups;
}
function normalizeIP(ip: string): string {
  const bare = ip.toLowerCase().replace(/^\[|\]$/g, '').replace(/%.*$/, '').replace(/\.+$/, '');
  const groups = parseIPv6Groups(bare);
  if (groups) {
    const allZeroPrefix6 = groups.slice(0, 6).every((g) => g === 0);
    if (allZeroPrefix6 && groups[6] === 0 && groups[7] === 0) return '::';
    if (allZeroPrefix6 && groups[6] === 0 && groups[7] === 1) return '::1';
    const isIpv4Compatible = allZeroPrefix6;
    const isMappedIPv4 = groups.slice(0, 5).every((g) => g === 0) && groups[5] === 0xffff;
    const isIpv4Translated = groups.slice(0, 4).every((g) => g === 0) && groups[4] === 0xffff && groups[5] === 0;
    const isNat64 = groups[0] === 0x0064 && groups[1] === 0xff9b && groups.slice(2, 6).every((g) => g === 0);
    if (isIpv4Compatible || isMappedIPv4 || isIpv4Translated || isNat64) {
      const high = groups[6];
      const low = groups[7];
      return `${high >> 8}.${high & 255}.${low >> 8}.${low & 255}`;
    }
    return groups.map((g) => g.toString(16)).join(':');
  }
  return bare;
}
function isSubdomainWildcardEligible(host: string): boolean {
  if (!host.includes('.') || host.includes(':')) return false;
  if (host === 'localhost' || /^\d+\.\d+\.\d+\.\d+$/.test(host)) return false;
  return true;
}
function assertAllowedHost(urlString: string, hostname: string, allowedHosts: readonly string[] | undefined): void {
  if (!allowedHosts || allowedHosts.length === 0) return;
  const allAllowedHosts = [...DEFAULT_ALLOWED_HOSTS, ...allowedHosts].map(normalizeIP);
  const isAllowed = allAllowedHosts.some((allowed) => {
    if (allowed === hostname) return true;
    if (isSubdomainWildcardEligible(allowed) && hostname.endsWith(`.${allowed}`)) return true;
    return false;
  });
  if (!isAllowed) {
    logSSRFAttempt(urlString, { details: { blockedHost: hostname, reason: 'not_in_allowlist' }, });
    throw new SSRFError(`Host ${hostname} is not in the allowed list`);
  }
}
function isPrivateIP(ip: string): boolean {
  const address = normalizeIP(ip);
  return PRIVATE_IP_PATTERNS.some(pattern => pattern.test(address));
}
const NORMALIZED_BLOCKED_HOSTS = new Set(BLOCKED_HOSTS.map(normalizeIP));
function isBlockedHost(host: string): boolean { return NORMALIZED_BLOCKED_HOSTS.has(normalizeIP(host)); }
function isLocalhostName(hostname: string): boolean {
  const norm = normalizeIP(hostname);
  return norm === 'localhost' || norm === '127.0.0.1' || norm === '::1';
}
function checkResolvedAddress(
  urlString: string, hostname: string, resolvedIP: string, allowPrivateIPs: boolean, allowLocalhost: boolean,
): void {
  if (isBlockedHost(resolvedIP)) {
    logSSRFAttempt(urlString, { details: { blockedHost: hostname, resolvedIP, reason: 'cloud_metadata' } });
    throw new SSRFError(`Access to ${hostname} is blocked (resolves to cloud metadata endpoint ${resolvedIP})`);
  }
  if (isPrivateIP(resolvedIP) && !allowPrivateIPs && !(isLocalhostName(hostname) && allowLocalhost)) {
    logSSRFAttempt(urlString, { details: { blockedHost: hostname, resolvedIP, reason: 'private_ip' } });
    throw new SSRFError(`Access to private IP ${resolvedIP} (resolved from ${hostname}) is blocked`);
  }
}
export async function validateUrl(
  urlString: string, options: UrlValidationOptions = {}, dnsLookup: DnsLookupFn = defaultDnsLookup,
): Promise<void> {
  const { allowedHosts = [], allowPrivateIPs = false, allowLocalhost = true } = options;
  let parsed: URL;
  try {
    parsed = new URL(urlString);
  } catch {
    throw new SSRFError(`Invalid URL: ${urlString}`);
  }
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    throw new SSRFError(`Unsupported protocol ${parsed.protocol}`);
  }
  const hostname = normalizeIP(parsed.hostname);
  if (isBlockedHost(hostname)) {
    logSSRFAttempt(urlString, { details: { blockedHost: hostname, reason: 'cloud_metadata' } });
    throw new SSRFError(`Access to ${hostname} is blocked (cloud metadata endpoint)`);
  }
  // SECURITY: Resolve hostname to IP and validate (prevents DNS rebinding)
  let resolvedIPs: string[] = [];
  try {
    const lookupResult: unknown = await dnsLookup(hostname, { all: true });
    const answers = Array.isArray(lookupResult) ? lookupResult : [lookupResult];
    resolvedIPs = answers.map(answer => (answer as { address: string }).address);
  } catch (error) {
    // SECURITY: Fail closed when DNS lookup fails - do not continue with degraded protection
    const reason = error instanceof Error ? error.message : String(error);
    logSSRFAttempt(urlString, {
      details: {
        hostname,
        reason: `dns_lookup_failed: ${reason}`,
      },
    });
    throw new SSRFError(`DNS lookup failed for ${hostname} - potential SSRF attack`);
  }
  if (resolvedIPs.length === 0) {
    logSSRFAttempt(urlString, { details: { hostname, reason: 'dns_lookup_empty' } });
    throw new SSRFError(`DNS lookup returned no addresses for ${hostname}`);
  }
  for (const resolvedIP of resolvedIPs) { checkResolvedAddress(urlString, hostname, resolvedIP, allowPrivateIPs, allowLocalhost); }
  const isLocalhost = isLocalhostName(hostname);
  if (isLocalhost && !allowLocalhost) {
    logSSRFAttempt(urlString, { details: { blockedHost: hostname, reason: 'localhost_blocked' } });
    throw new SSRFError(`Access to localhost ${hostname} is blocked`);
  }
  const hostnameIsPrivateIP = isPrivateIP(hostname);
  if (hostnameIsPrivateIP && !isLocalhost && !allowPrivateIPs) {
    logSSRFAttempt(urlString, { details: { blockedHost: hostname, reason: 'private_ip' } });
    throw new SSRFError(`Access to private IP ${hostname} is blocked`);
  }
  assertAllowedHost(urlString, hostname, allowedHosts);
}
const MAX_REDIRECTS = 5;
type CallbackLookup = typeof callbackDnsLookup;
type ConnectLookup = (hostname: string, opts: { all?: boolean; family?: number }, cb: (err: Error | null, address: string | LookupAddress[], family?: number) => void,) => void;
export function createPinnedLookup(
  options: UrlValidationOptions = {}, lookupImpl: CallbackLookup = callbackDnsLookup,
): ConnectLookup {
  const { allowPrivateIPs = false, allowLocalhost = true } = options;
  return (hostname, opts, cb) => {
    lookupImpl(hostname, { ...opts, all: true }, (err, answers) => {
      if (err) return cb(err, []);
      const list = answers as unknown as LookupAddress[];
      try {
        if (list.length === 0) throw new SSRFError(`DNS lookup returned no address for ${hostname}`);
        for (const answer of list) {
          checkResolvedAddress(`connect://${hostname}`, hostname.toLowerCase(), answer.address, allowPrivateIPs, allowLocalhost);
        }
      } catch (error) { return cb(error as Error, []); }
      if (opts.all) return cb(null, list);
      return cb(null, list[0].address, list[0].family);
    });
  };
}
const PINNED_FETCH_MAX_BYTES = 20 * 1024 * 1024;
const MAX_SAFE_TIMEOUT_MS = 2_147_483_647;
function resolveTimeoutMs(timeoutMs: number | undefined, target: string): number {
  if (timeoutMs === undefined) return 10_000;
  if (typeof timeoutMs !== 'number' || !Number.isFinite(timeoutMs) || timeoutMs <= 0) {
    throw new SSRFError(`Request to ${target} timed out`);
  }
  return Math.min(MAX_SAFE_TIMEOUT_MS, Math.max(1, Math.floor(timeoutMs)));
}
function adaptDnsLookup(dnsLookup: DnsLookupFn): CallbackLookup {
  const adapted = (
    hostname: string,
    opts: { all?: boolean; family?: number },
    cb: (err: NodeJS.ErrnoException | null, address: string | LookupAddress[], family?: number) => void,
  ): void => {
    void Promise.resolve()
      .then(() => dnsLookup(hostname, { all: true }))
      .then((result: unknown) => {
        const answers = (Array.isArray(result) ? result : [result]) as LookupAddress[];
        if (opts.all) {
          cb(null, answers);
        } else if (answers.length > 0) {
          cb(null, answers[0].address, answers[0].family);
        } else {
          cb(null, []);
        }
      })
      .catch((error: unknown) => {
        cb(error as NodeJS.ErrnoException, []);
      });
  };
  return adapted as CallbackLookup;
}
export function pinnedFetch(
  urlString: string, options: UrlValidationOptions = {}, lookupImpl: CallbackLookup = callbackDnsLookup,
): Promise<Response> {
  let url: URL;
  try {
    url = new URL(urlString);
  } catch {
    return Promise.reject(new SSRFError(`Invalid URL: ${urlString}`));
  }
  const client = url.protocol === 'https:' ? https : url.protocol === 'http:' ? http : null;
  if (!client) return Promise.reject(new SSRFError(`Unsupported protocol ${url.protocol}`));
  const hostname = normalizeIP(url.hostname);
  if (isBlockedHost(hostname)) {
    logSSRFAttempt(urlString, { details: { blockedHost: hostname, reason: 'cloud_metadata' } });
    return Promise.reject(new SSRFError(`Access to ${hostname} is blocked (cloud metadata endpoint)`));
  }
  const allowLocalhost = options.allowLocalhost !== false;
  const allowPrivateIPs = options.allowPrivateIPs === true;
  const isLocalhost = isLocalhostName(hostname);
  if (isLocalhost && !allowLocalhost) {
    logSSRFAttempt(urlString, { details: { blockedHost: hostname, reason: 'localhost_blocked' } });
    return Promise.reject(new SSRFError(`Access to localhost ${hostname} is blocked`));
  }
  if (isPrivateIP(hostname) && !isLocalhost && !allowPrivateIPs) {
    logSSRFAttempt(urlString, { details: { blockedHost: hostname, reason: 'private_ip' } });
    return Promise.reject(new SSRFError(`Access to private IP ${hostname} is blocked`));
  }
  let timeoutMs: number;
  try {
    assertAllowedHost(urlString, hostname, options.allowedHosts);
    timeoutMs = resolveTimeoutMs(options.timeoutMs, url.hostname);
  } catch (error) { return Promise.reject(error); }
  return new Promise((resolve, reject) => {
    let settled = false;
    const timer: { handle?: ReturnType<typeof setTimeout> } = {};
    const finish = (cb: () => void): void => {
      if (settled) return;
      settled = true;
      if (timer.handle !== undefined) clearTimeout(timer.handle);
      cb();
    };
    const reqOpts: https.RequestOptions = {
      lookup: createPinnedLookup(options, lookupImpl) as never,
      timeout: timeoutMs,
      ...(url.protocol === 'https:' && isIP(hostname) === 0 ? { servername: hostname } : {}),
    };
    const req = client.get(url, reqOpts, (res) => {
      const status = res.statusCode ?? 502;
      if (status < 200 || status > 599) {
        res.resume();
        const err = new SSRFError(`Invalid HTTP status ${status} from ${url.hostname}`);
        req.destroy(err);
        finish(() => reject(err));
        return;
      }
      const headers = new Headers();
      for (const [name, value] of Object.entries(res.headers)) {
        if (value === undefined) continue;
        for (const v of Array.isArray(value) ? value : [value]) headers.append(name, v);
      }
      if (status >= 300 && status < 400 && headers.get('location') !== null) {
        res.resume();
        req.destroy();
        try {
          const response = new Response(null, { status, statusText: res.statusMessage ?? '', headers });
          finish(() => resolve(response));
        } catch (err) {
          const wrapped = err instanceof Error ? err : new Error(String(err));
          finish(() => reject(wrapped));
        }
        return;
      }
      const chunks: Buffer[] = [];
      let size = 0;
      res.on('data', (chunk: Buffer) => {
        if (settled) return;
        size += chunk.length;
        if (size > PINNED_FETCH_MAX_BYTES) {
          const err = new SSRFError(`Response from ${url.hostname} exceeds ${PINNED_FETCH_MAX_BYTES} bytes`);
          req.destroy(err);
          finish(() => reject(err));
          return;
        }
        chunks.push(chunk);
      });
      res.on('error', (err) => finish(() => reject(err)));
      res.on('end', () => {
        if (settled) return;
        try {
          const body = [204, 205, 304].includes(status) ? null : Buffer.concat(chunks);
          const response = new Response(body, { status, statusText: res.statusMessage ?? '', headers });
          finish(() => resolve(response));
        } catch (err) {
          const wrapped = err instanceof Error ? err : new Error(String(err));
          req.destroy(wrapped);
          finish(() => reject(wrapped));
        }
      });
    });
    timer.handle = setTimeout(() => {
      const err = new SSRFError(`Request to ${url.hostname} timed out`);
      req.destroy(err);
      finish(() => reject(err));
    }, timeoutMs);
    timer.handle.unref?.();
    req.on('timeout', () => {
      const err = new SSRFError(`Request to ${url.hostname} timed out`);
      req.destroy(err);
      finish(() => reject(err));
    });
    req.on('error', (err) => finish(() => reject(err)));
  });
}
export async function fetchValidated(
  urlString: string, options: UrlValidationOptions = {}, dnsLookup: DnsLookupFn = defaultDnsLookup, fetchImpl?: typeof fetch,
): Promise<Response> {
  let current = urlString;
  const totalTimeoutMs = resolveTimeoutMs(options.timeoutMs, urlString);
  const deadlineAt = Date.now() + totalTimeoutMs;
  const callbackLookup = dnsLookup === defaultDnsLookup ? callbackDnsLookup : adaptDnsLookup(dnsLookup);
  for (let hop = 0; hop <= MAX_REDIRECTS; hop++) {
    await validateUrl(current, options, dnsLookup);
    const remainingMs = deadlineAt - Date.now();
    if (!Number.isFinite(remainingMs) || remainingMs <= 0) {
      throw new SSRFError(`Request to ${current} timed out`);
    }
    const hopTimeoutMs = Math.min(MAX_SAFE_TIMEOUT_MS, Math.max(1, Math.floor(remainingMs)));
    const response = fetchImpl
      ? await fetchImpl(current, { redirect: 'manual', signal: AbortSignal.timeout(hopTimeoutMs) })
      : await pinnedFetch(current, { ...options, timeoutMs: hopTimeoutMs }, callbackLookup);
    const location = response.status >= 300 && response.status < 400 ? response.headers.get('location') : null;
    if (location === null) return response;
    await response.body?.cancel().catch(() => {});
    current = new URL(location, current).toString();
  }
  throw new SSRFError(`Too many redirects (more than ${MAX_REDIRECTS}) from ${urlString}`);
}
export function validateUrlSync(
  urlString: string, options: UrlValidationOptions = {}
): void {
  const { allowedHosts = [], allowPrivateIPs = false, allowLocalhost = true } = options;
  let parsed: URL;
  try {
    parsed = new URL(urlString);
  } catch {
    throw new SSRFError(`Invalid URL: ${urlString}`);
  }
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    throw new SSRFError(`Unsupported protocol ${parsed.protocol}`);
  }
  const hostname = normalizeIP(parsed.hostname);
  if (isBlockedHost(hostname)) {
    logSSRFAttempt(urlString, { details: { blockedHost: hostname, reason: 'cloud_metadata' } });
    throw new SSRFError(`Access to ${hostname} is blocked (cloud metadata endpoint)`);
  }
  const isLocalhost = isLocalhostName(hostname);
  if (isLocalhost && !allowLocalhost) {
    logSSRFAttempt(urlString, { details: { blockedHost: hostname, reason: 'localhost_blocked' } });
    throw new SSRFError(`Access to localhost ${hostname} is blocked`);
  }
  const hostnameIsPrivateIP = isPrivateIP(hostname);
  if (hostnameIsPrivateIP && !isLocalhost && !allowPrivateIPs) {
    logSSRFAttempt(urlString, { details: { blockedHost: hostname, reason: 'private_ip' } });
    throw new SSRFError(`Access to private IP ${hostname} is blocked`);
  }
  assertAllowedHost(urlString, hostname, allowedHosts);
}
export function getAllowedHostsFromEnv(): string[] {
  const envHosts = process.env.LIMINAL_ALLOWED_HOSTS;
  if (!envHosts) return [];
  return envHosts.split(',').map(h => h.trim()).filter(Boolean);
}
