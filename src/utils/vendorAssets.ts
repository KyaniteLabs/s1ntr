import { createHash } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { VENDORED_LIBRARIES } from '../core/wrappers/VendoredLibraries.js';
export const VENDOR_BASE_PATH = '/vendor';
export const VENDOR_ASSETS = {
  p5: '/vendor/p5/1.9.0/p5.min.js',
  p5Sound: '/vendor/p5/1.9.0/p5.sound.min.js',
  threeGlobal: '/vendor/three/r128/three.min.js',
  threeModule: '/vendor/three/0.160.0/three.module.js',
  threeOrbitControls: '/vendor/three/0.160.0/examples/jsm/controls/OrbitControls.js',
  tone: '/vendor/tone/14.8.49/Tone.js',
  hydra: '/vendor/hydra-synth/1.3.10/hydra-synth.js',
  strudel: '/vendor/strudel-web/1.3.0/strudel-web.js',
  strudelClockworker: '/vendor/strudel-web/1.3.0/assets/clockworker-ZDiUtESR.js',
  d3: '/vendor/d3/7.9.0/d3.min.js',
  gsap: '/vendor/gsap/3.15.0/gsap.min.js',
  threeWebgpuCore: '/vendor/three-webgpu/0.185.1/three.core.min.js',
  threeWebgpuModule: '/vendor/three-webgpu/0.185.1/three.module.min.js',
  holospot: '/vendor/holospot/0.1.0/dist/holo.js',
  holospotBumpsScratches: '/vendor/holospot/0.1.0/assets/bumps/scratches.jpg',
  holospotBumpsBrushed: '/vendor/holospot/0.1.0/assets/bumps/brushed.png',
  holospotBumpsCrinkle: '/vendor/holospot/0.1.0/assets/bumps/crinkle.png',
  holospotBumpsHammered: '/vendor/holospot/0.1.0/assets/bumps/hammered.png',
  holospotBumpsLinen: '/vendor/holospot/0.1.0/assets/bumps/linen.png',
  holospotBumpsSandblast: '/vendor/holospot/0.1.0/assets/bumps/sandblast.png',
  holospotVolumeEagle: '/vendor/holospot/0.1.0/assets/holo3d/eagle.sdf',
  holospotVolumeChip: '/vendor/holospot/0.1.0/assets/holo3d/chip.sdf',
  holospotVolumeWolf: '/vendor/holospot/0.1.0/assets/holo3d/wolf.sdf',
  holospotVolumeGlobe: '/vendor/holospot/0.1.0/assets/holo3d/globe.sdf',
  holospotVolumeFalcon: '/vendor/holospot/0.1.0/assets/holo3d/falcon.sdf',
  holospotLogoRosette: '/vendor/holospot/0.1.0/assets/logos/rosette.svg',
  holospotLogoKoru: '/vendor/holospot/0.1.0/assets/logos/koru.svg',
  holospotLogoLeaf: '/vendor/holospot/0.1.0/assets/logos/leaf.svg',
  holospotLogoFacets: '/vendor/holospot/0.1.0/assets/logos/facets.svg',
} as const;
export type VendorAssetPath = (typeof VENDOR_ASSETS)[keyof typeof VENDOR_ASSETS];
const VENDOR_ASSET_PATHS: ReadonlySet<string> = new Set([...Object.values(VENDOR_ASSETS), ...Object.values(VENDORED_LIBRARIES).map((entry) => entry.file).filter((file) => !file.endsWith('/')),]);
export function isVendorAssetPath(path: string): boolean { return VENDOR_ASSET_PATHS.has(path); }
export function vendorRoot(): string { return fileURLToPath(new URL('../../vendor/', import.meta.url)); }
/**
 * Copyleft bundles and where their corresponding source ships (Legal C1/C3).
 * `vendor/source/SOURCES.json` is the pin; a test keeps this table in step.
 */
export const VENDOR_SOURCE_OFFERS: Readonly<Record<string, {
  readonly name: string; readonly license: string; readonly archive: string;
  readonly directions: string; readonly upstream: string; readonly commit: string;
}>> = {
  [VENDOR_ASSETS.p5]: { name: 'p5.js 1.9.0', license: 'LGPL-2.1', archive: '/vendor/source/p5.js-37d3324.tar.gz', directions: '/vendor/p5/1.9.0/SOURCE.md', upstream: 'https://github.com/processing/p5.js', commit: '37d3324b457b177319ed65468201f2806a66eff5' },
  [VENDOR_ASSETS.hydra]: { name: 'hydra-synth 1.3.10', license: 'AGPL-3.0', archive: '/vendor/source/hydra-synth-3dda975.tar.gz', directions: '/vendor/hydra-synth/1.3.10/SOURCE.md', upstream: 'https://github.com/ojack/hydra-synth', commit: '3dda97503fbd2167633405de811b18e0440875be' },
  [VENDOR_ASSETS.strudel]: { name: '@strudel/web 1.3.0', license: 'AGPL-3.0-or-later', archive: '/vendor/source/strudel-f610965.tar.gz', directions: '/vendor/strudel-web/1.3.0/SOURCE.md', upstream: 'https://codeberg.org/uzu/strudel', commit: 'f610965f4332837febe45743105da170e8b331ed' },
};
const SOURCE_OFFER_MARK = 'S1NTR source offer:';
export function sourceOfferComment(urlPath: string): string {
  const offer = VENDOR_SOURCE_OFFERS[urlPath];
  if (!offer) return '';
  return `<!-- ${SOURCE_OFFER_MARK} ${offer.name} (${offer.license}). Corresponding source: ${offer.archive} ` +
    `(directions: ${offer.directions}); upstream ${offer.upstream} at ${offer.commit}. -->`;
}
export function withSourceOffers(html: string): string {
  if (!html.includes(`${VENDOR_BASE_PATH}/`)) return html;
  return html.replace(/<script\b[^>]*\bsrc\s*=\s*(["'])(\/vendor\/[^"']+)\1[^>]*>/gi, (tag, _q: string, path: string, offset: number, whole: string) => {
    const comment = sourceOfferComment(path);
    if (!comment || whole.slice(Math.max(0, offset - comment.length - 1), offset).includes(comment)) return tag;
    return `${comment}\n${tag}`;
  });
}
const SOURCE_FILES: ReadonlyMap<string, string> = new Map(Object.values(VENDOR_SOURCE_OFFERS).flatMap((offer) => [
  [offer.archive, 'application/gzip'],
  [offer.directions, 'text/markdown; charset=utf-8'],
] as const));
export function vendorSourceContentType(urlPath: string): string | undefined {
  return SOURCE_FILES.get(urlPath);
}
export function readVendorSourceFile(urlPath: string): Promise<Buffer> {
  if (!SOURCE_FILES.has(urlPath)) {
    return Promise.reject(new Error(`vendorAssets: not a registered source-offer file: ${urlPath}`));
  }
  return readFile(`${vendorRoot()}${urlPath.slice(VENDOR_BASE_PATH.length + 1)}`);
}
const VENDOR_MIME_BY_EXT: Readonly<Record<string, string>> = {
  '.js': 'application/javascript; charset=utf-8',
  '.mjs': 'application/javascript; charset=utf-8',
  '.wasm': 'application/wasm',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.svg': 'image/svg+xml',
  '.sdf': 'application/octet-stream',
};
export function vendorAssetContentType(urlPath: string): string {
  const dot = urlPath.lastIndexOf('.');
  if (dot === -1) return 'application/octet-stream';
  const ext = urlPath.slice(dot).toLowerCase();
  return VENDOR_MIME_BY_EXT[ext] ?? 'application/octet-stream';
}
/**
 * Vendored files the public source tree does not ship. GSAP's Standard
 * "No Charge" License is Webflow's own licence and does not clearly allow
 * redistribution in a public repo, so scripts/atelier/sync-public-mirror.sh
 * leaves vendor/gsap/ out of the public snapshot. Where the file is absent,
 * GSAP is fetched at runtime from its CDN, once per process, and used only if
 * its sha256 matches the manifest pin. The private tree keeps the vendored copy.
 */
export const RUNTIME_FETCHED_ASSETS: Readonly<Record<string, { url: string; sha256: string }>> = Object.freeze({
  '/vendor/gsap/3.15.0/gsap.min.js': {
    url: 'https://cdn.jsdelivr.net/npm/gsap@3.15.0/dist/gsap.min.js',
    sha256: '92bb9a96476f983d212a2bc4f54c889039c1696dd4461d40a736860938570fbb',
  },
});
const RUNTIME_FETCH_TIMEOUT_MS = 30_000;
const RUNTIME_FETCH_MAX_BYTES = 10 * 1024 * 1024;
export async function fetchPinnedRuntimeAsset(
  urlPath: string, fetchImpl: typeof fetch = globalThis.fetch,
): Promise<Buffer> {
  const pin = RUNTIME_FETCHED_ASSETS[urlPath];
  if (!pin) throw new Error(`vendorAssets: no runtime source for ${urlPath}`);
  const res = await fetchImpl(pin.url, { signal: AbortSignal.timeout(RUNTIME_FETCH_TIMEOUT_MS) });
  if (!res.ok) {
    await res.body?.cancel?.().catch(() => undefined);
    throw new Error(`vendorAssets: ${pin.url} answered HTTP ${res.status}`);
  }
  const lenHeader = res.headers?.get?.('content-length');
  if (lenHeader && Number(lenHeader) > RUNTIME_FETCH_MAX_BYTES) {
    await res.body?.cancel?.().catch(() => undefined);
    throw new Error(`vendorAssets: ${pin.url} content-length ${lenHeader} exceeds ${RUNTIME_FETCH_MAX_BYTES} bytes`);
  }
  let bytes: Buffer;
  if (res.body && typeof res.body.getReader === 'function') {
    const reader = res.body.getReader();
    const chunks: Buffer[] = [];
    let totalBytes = 0;
    try {
      for (;;) {
        const { done, value } = await reader.read();
        if (done) break;
        if (!value || value.byteLength === 0) continue;
        totalBytes += value.byteLength;
        if (totalBytes > RUNTIME_FETCH_MAX_BYTES) {
          await reader.cancel().catch(() => undefined);
          throw new Error(`vendorAssets: ${pin.url} body ${totalBytes} exceeds ${RUNTIME_FETCH_MAX_BYTES} bytes`);
        }
        chunks.push(Buffer.from(value.buffer, value.byteOffset, value.byteLength));
      }
    } finally {
      reader.releaseLock?.();
    }
    bytes = Buffer.concat(chunks, totalBytes);
  } else {
    bytes = Buffer.from(await res.arrayBuffer());
    if (bytes.byteLength > RUNTIME_FETCH_MAX_BYTES) {
      throw new Error(`vendorAssets: ${pin.url} body ${bytes.byteLength} exceeds ${RUNTIME_FETCH_MAX_BYTES} bytes`);
    }
  }
  const digest = createHash('sha256').update(bytes).digest('hex');
  if (digest !== pin.sha256) {
    throw new Error(`vendorAssets: ${pin.url} sha256 ${digest} does not match the pin ${pin.sha256}`);
  }
  return bytes;
}
interface CachedVendorAsset { bytes: Buffer; sha256: string; body?: string; inlineScript?: string; dataUrl?: string; }
const assetCache = new Map<string, Promise<CachedVendorAsset>>();
const resolvedAssetCache = new Map<string, CachedVendorAsset>();
const INLINE_CACHE_MAX_ENTRIES = 2;
const INLINE_CACHE_MAX_BYTES = 6 * 1024 * 1024;
interface InlineCacheEntry { result: string; digests: string[]; bytes: number; }
const inlineCache = new Map<string, InlineCacheEntry>();
let inlineCacheBytes = 0;
function getAssetBody(record: CachedVendorAsset): string {
  if (record.body === undefined) record.body = record.bytes.toString('utf8');
  return record.body;
}
function getAssetInlineScript(record: CachedVendorAsset): string {
  if (record.inlineScript === undefined) record.inlineScript = `<script>${escapeScriptClose(getAssetBody(record))}</script>`;
  return record.inlineScript;
}
function getAssetDataUrl(record: CachedVendorAsset): string {
  if (record.dataUrl === undefined) record.dataUrl = `data:text/javascript;base64,${record.bytes.toString('base64')}`;
  return record.dataUrl;
}
function inlineCacheGet(key: string): InlineCacheEntry | undefined {
  const entry = inlineCache.get(key);
  if (!entry) return undefined;
  inlineCache.delete(key);
  inlineCache.set(key, entry);
  return entry;
}
function inlineCacheSet(key: string, result: string, digests: string[]): void {
  const bytes = Buffer.byteLength(result, 'utf8');
  if (bytes > INLINE_CACHE_MAX_BYTES) return;
  const prev = inlineCache.get(key);
  if (prev) {
    inlineCache.delete(key);
    inlineCacheBytes -= prev.bytes;
  }
  inlineCache.set(key, { result, digests, bytes });
  inlineCacheBytes += bytes;
  while (inlineCache.size > INLINE_CACHE_MAX_ENTRIES || inlineCacheBytes > INLINE_CACHE_MAX_BYTES) {
    const oldestKey = inlineCache.keys().next().value;
    if (oldestKey === undefined) break;
    const oldest = inlineCache.get(oldestKey);
    inlineCache.delete(oldestKey);
    if (oldest) inlineCacheBytes -= oldest.bytes;
  }
}
function buildCachedVendorAsset(bytes: Buffer, precomputedSha256?: string): CachedVendorAsset {
  return { bytes, sha256: precomputedSha256 ?? createHash('sha256').update(bytes).digest('hex') };
}
function loadVendorAssetRecord(urlPath: string): Promise<CachedVendorAsset> {
  if (!urlPath.startsWith(`${VENDOR_BASE_PATH}/`)) {
    return Promise.reject(new Error(`vendorAssets: not a ${VENDOR_BASE_PATH}/ path: ${urlPath}`));
  }
  if (!isVendorAssetPath(urlPath)) {
    return Promise.reject(new Error(`vendorAssets: unregistered vendored asset: ${urlPath}`));
  }
  let cached = assetCache.get(urlPath);
  if (!cached) {
    const rel = urlPath.slice(VENDOR_BASE_PATH.length + 1);
    const pin = RUNTIME_FETCHED_ASSETS[urlPath];
    cached = readFile(`${vendorRoot()}${rel}`).then((bytes) => {
      const digest = createHash('sha256').update(bytes).digest('hex');
      if (pin && digest !== pin.sha256) {
        throw new Error(`vendorAssets: local ${urlPath} sha256 ${digest} does not match the pin ${pin.sha256}`);
      }
      return buildCachedVendorAsset(bytes, digest);
    }).catch((err: unknown) => {
      if (pin && (err as NodeJS.ErrnoException)?.code === 'ENOENT') {
        return fetchPinnedRuntimeAsset(urlPath).then((fetched) => buildCachedVendorAsset(fetched, pin.sha256));
      }
      const message = err instanceof Error ? err.message : String(err);
      if (message.includes('does not match the pin')) throw err instanceof Error ? err : new Error(message);
      throw new Error(
        `vendorAssets: vendored asset missing on disk: ${urlPath} (${message}). ` +
        'Artifacts must not fall back to CDNs — restore the vendor/ file.',
      );
    }).then((record) => {
      resolvedAssetCache.set(urlPath, record);
      return record;
    }).catch((err: unknown) => {
      assetCache.delete(urlPath);
      resolvedAssetCache.delete(urlPath);
      throw err;
    });
    assetCache.set(urlPath, cached);
  }
  return cached;
}
export function readVendorAsset(urlPath: string): Promise<string> { return loadVendorAssetRecord(urlPath).then(getAssetBody); }
export function readVendorAssetBytes(urlPath: string): Promise<Buffer> { return loadVendorAssetRecord(urlPath).then((record) => Buffer.from(record.bytes)); }
const VENDOR_SCRIPT_SRC_RE = /<script\b[^>]*\bsrc\s*=\s*(["'])((?:\/vendor\/)[^"']+)\1[^>]*>\s*<\/script>/gi;
const IMPORT_MAP_RE = /<script\b[^>]*type="importmap"[^>]*>([\s\S]*?)<\/script>/gi;
const IFRAME_SRCDOC_RE = /<iframe\b[^>]*\bsrcdoc="([^"]*)"[^>]*>/gi;
const SRCDOC_ENTITIES: Record<string, string> = { amp: '&', quot: '"', '#39': "'", lt: '<', gt: '>', };
function escapeScriptClose(source: string): string {
  return source.replace(/<\/script/gi, '<\\/script');
}
async function vendorDataUrl(urlPath: string, onDigest: (digest: string) => void): Promise<string> {
  const record = resolvedAssetCache.get(urlPath) ?? await loadVendorAssetRecord(urlPath);
  onDigest(record.sha256);
  return getAssetDataUrl(record);
}
export function hasVendorImportMap(html: string): boolean {
  if (!html.includes('importmap') || !html.includes(`${VENDOR_BASE_PATH}/`)) return false;
  return [...html.matchAll(IMPORT_MAP_RE)].some(m => m[1].includes(`"${VENDOR_BASE_PATH}/`));
}
export async function inlineVendorAssets(
  html: string, onInlineAsset?: (digest: string) => void, options: { keepImportMaps?: boolean } = {},
): Promise<string> {
  const hasVendor = html.includes(`${VENDOR_BASE_PATH}/`);
  const hasSrcdoc = html.includes('srcdoc=');
  if (!hasVendor && !hasSrcdoc) return html;
  const cacheKey = `${options.keepImportMaps ? '1:' : '0:'}${createHash('sha256').update(html).digest('hex')}`;
  const cached = inlineCacheGet(cacheKey);
  if (cached) {
    if (onInlineAsset) {
      for (let i = 0; i < cached.digests.length; i += 1) { onInlineAsset(cached.digests[i]); }
    }
    return cached.result;
  }
  const digests: string[] = [];
  const recordDigest = (digest: string): void => { digests.push(digest); onInlineAsset?.(digest); };
  let embedded = html;
  if (hasSrcdoc) {
    const frameRe = new RegExp(IFRAME_SRCDOC_RE.source, 'gi');
    const frames = [...html.matchAll(frameRe)];
    for (const frame of frames) {
      const source = frame[1].replace(/&(amp|quot|#39|lt|gt);/g,
        (_entity, name: string) => SRCDOC_ENTITIES[name]);
      const body = await inlineVendorAssets(source, recordDigest, options);
      const escaped = body.replace(/&/g, '&amp;').replace(/"/g, '&quot;')
        .replace(/'/g, '&#39;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
      embedded = embedded.replace(frame[0], () => frame[0].replace(
        /\bsrcdoc="[^"]*"/i, () => `srcdoc="${escaped}"`));
    }
  }
  const hasImportMap = !options.keepImportMaps && embedded.includes('importmap');
  // Use a single exec pass + slice/concat (V8 ConsString) instead of
  let inlined = embedded;
  if (embedded.includes(`${VENDOR_BASE_PATH}/`)) {
    const matches: Array<{ start: number; end: number; urlPath: string }> = [];
    const missingPaths = new Set<string>();
    const scanRe = new RegExp(VENDOR_SCRIPT_SRC_RE.source, 'gi');
    let m: RegExpExecArray | null;
    while ((m = scanRe.exec(embedded)) !== null) {
      const urlPath = m[2];
      matches.push({ start: m.index, end: m.index + m[0].length, urlPath });
      if (!resolvedAssetCache.has(urlPath)) missingPaths.add(urlPath);
    }
    if (missingPaths.size > 0) { await Promise.all([...missingPaths].map((p) => loadVendorAssetRecord(p))); }
    if (matches.length > 0) {
      let out = '';
      let cursor = 0;
      for (let i = 0; i < matches.length; i += 1) {
        const match = matches[i];
        const record = resolvedAssetCache.get(match.urlPath)!;
        recordDigest(record.sha256);
        out += embedded.slice(cursor, match.start) + getAssetInlineScript(record);
        cursor = match.end;
      }
      inlined = out + embedded.slice(cursor);
    }
  }
  if (hasImportMap) {
    const importMapRe = new RegExp(IMPORT_MAP_RE.source, 'gi');
    const importMaps = [...inlined.matchAll(importMapRe)];
    for (const mapMatch of importMaps) {
      let mapJson: Record<string, unknown>;
      try {
        mapJson = JSON.parse(mapMatch[1]) as Record<string, unknown>;
      } catch { continue; }
      const imports = mapJson.imports;
      if (!imports || typeof imports !== 'object') continue;
      const next: Record<string, string> = {};
      let changed = false;
      for (const [specifier, target] of Object.entries(imports as Record<string, unknown>)) {
        if (typeof target !== 'string' || !target.startsWith(`${VENDOR_BASE_PATH}/`)) {
          next[specifier] = String(target);
          continue;
        }
        if (specifier.endsWith('/')) {
          changed = true;
          continue;
        }
        next[specifier] = await vendorDataUrl(target, recordDigest);
        changed = true;
      }
      if (changed) {
        mapJson.imports = next;
        inlined = inlined.replace(
          mapMatch[0],
          () => `<script type="importmap">${JSON.stringify(mapJson)}</script>`,
        );
      }
    }
  }
  inlineCacheSet(cacheKey, inlined, digests);
  return inlined;
}
