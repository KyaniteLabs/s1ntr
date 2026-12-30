import { existsSync, readdirSync } from 'node:fs';
import { createRequire } from 'node:module';
import { createHash } from 'node:crypto';
import { isAbsolute, relative, resolve } from 'node:path';
import { readVendorAsset } from './vendorAssets.js';
import { VENDORED_LIBRARIES } from '../core/wrappers/VendoredLibraries.js';
import { ensurePurgeResistantBrowserEnv, checkDiskPressureOnce, attemptBrowserInstallOnce, scanLegacyBrowserCaches, defaultPlaywrightBrowsersPath, isUsableBrowserBinary, type BrowserPreflightOptions, } from './browserPreflight.js';
const require = createRequire(import.meta.url);
const LEGACY_CDN_URLS: Readonly<Record<string, string>> = {
  'https://cdnjs.cloudflare.com/ajax/libs/p5.js/1.9.0/p5.min.js': '/vendor/p5/1.9.0/p5.min.js',
  'https://cdnjs.cloudflare.com/ajax/libs/p5.js/1.9.0/addons/p5.sound.min.js': '/vendor/p5/1.9.0/p5.sound.min.js',
  'https://cdnjs.cloudflare.com/ajax/libs/three.js/r128/three.min.js': '/vendor/three/r128/three.min.js',
  'https://cdnjs.cloudflare.com/ajax/libs/tone/14.8.49/Tone.js': '/vendor/tone/14.8.49/Tone.js',
  'https://unpkg.com/three@0.160.0/build/three.module.js': '/vendor/three/0.160.0/three.module.js',
  'https://unpkg.com/tone@14.8.49/build/Tone.js': '/vendor/tone/14.8.49/Tone.js',
  'https://cdn.jsdelivr.net/npm/three@0.160.0/build/three.module.js': '/vendor/three/0.160.0/three.module.js',
  'https://unpkg.com/hydra-synth': '/vendor/hydra-synth/1.3.10/hydra-synth.js',
  'https://cdn.jsdelivr.net/npm/hydra-synth@1.3.10/dist/hydra-synth.js': '/vendor/hydra-synth/1.3.10/hydra-synth.js',
  'https://cdn.jsdelivr.net/npm/@strudel/web@1.3.0/dist/index.js': '/vendor/strudel-web/1.3.0/strudel-web.js',
  'https://cdn.jsdelivr.net/npm/d3@7': '/vendor/d3/7.9.0/d3.min.js',
  'https://cdn.jsdelivr.net/npm/gsap@3/dist/gsap.min.js': '/vendor/gsap/3.15.0/gsap.min.js',
};
function isP5CdnUrl(rawUrl: string): 'p5' | 'p5Sound' | null {
  try {
    const url = new URL(rawUrl);
    if (url.hostname !== 'cdnjs.cloudflare.com' && url.hostname !== 'cdn.jsdelivr.net') return null;
    const pathname = url.pathname.toLowerCase();
    const isP5 = pathname.includes('/p5.js/') || pathname.includes('/p5@') || pathname.endsWith('/p5.min.js') || pathname.endsWith('/p5.js');
    if (!isP5) return null;
    if (
      pathname.endsWith('/p5.sound.min.js') || pathname.endsWith('/p5.sound.js') || pathname.endsWith('/addons/p5.sound.min.js')
      || pathname.endsWith('/addons/p5.sound.js')
      || pathname.includes('/p5.sound')
    ) { return 'p5Sound'; }
    if (pathname.endsWith('/p5.min.js') || pathname.endsWith('/p5.js') || pathname.includes('/lib/p5.min.js') || pathname.includes('/lib/p5.js')) { return 'p5'; }
  } catch { return null; }
  return null;
}
export function isPuppeteerChromeCompatible(
  executablePath: string, platform = process.platform, arch = process.arch,
): boolean { return !(platform === 'linux' && arch === 'arm64' && executablePath.includes('/chrome-linux64/')); }
function isD3V7CdnUrl(rawUrl: string): boolean {
  let url: URL;
  try { url = new URL(rawUrl); } catch { return false; }
  const host = url.hostname.toLowerCase();
  const p = url.pathname.toLowerCase();
  if (host === 'd3js.org') return p === '/d3.v7.min.js' || p === '/d3.v7.js' || p === '/d3.min.js' || p === '/d3.js';
  if (host === 'cdn.jsdelivr.net' || host === 'unpkg.com') {
    return /^\/(npm\/)?d3@7(\.\d+){0,2}(\/(dist\/d3(\.min)?\.js)?)?$/.test(p);
  }
  if (host === 'cdnjs.cloudflare.com') return /^\/ajax\/libs\/d3\/7\.\d+\.\d+\/d3(\.min)?\.js$/.test(p);
  return false;
}
const SCRIPT_LIBRARIES = Object.entries(VENDORED_LIBRARIES) .filter(([, e]) => e.load === 'script') .map(([id, e]) => ({ npm: (e.npm ?? id).toLowerCase(), version: e.file.split('/')[3], file: e.file }));
function sameApiLine(requested: string, vendored: string): boolean {
  const [rMaj, rMin] = requested.split('.');
  const [vMaj, vMin] = vendored.split('.');
  if (rMaj !== vMaj) return false;
  return vMaj !== '0' || rMin === vMin;
}
function vendoredLibraryForCdnUrl(rawUrl: string): string | null {
  let url: URL;
  try { url = new URL(rawUrl); } catch { return null; }
  const host = url.hostname.toLowerCase();
  const p = url.pathname.toLowerCase();
  if (p.includes('+esm') || p.endsWith('.mjs') || /\/(esm|es)\//.test(p)) return null;
  let pkg: string | undefined;
  let version: string | undefined;
  if (host === 'cdn.jsdelivr.net' || host === 'unpkg.com') {
    const m = /^\/(?:npm\/)?((?:@[^/]+\/)?[^/@]+)@(\d+(?:\.\d+){0,2})(?:\/|$)/.exec(p);
    [pkg, version] = m ? [m[1], m[2]] : [];
  } else if (host === 'cdnjs.cloudflare.com') {
    const m = /^\/ajax\/libs\/([^/]+)\/(\d+(?:\.\d+){0,2})\//.exec(p);
    [pkg, version] = m ? [m[1], m[2]] : [];
  }
  if (!pkg || !version) return null;
  const lib = SCRIPT_LIBRARIES.find((l) => l.npm === pkg || `${l.npm}.js` === pkg || l.npm === `${pkg}.js`);
  return lib && sameApiLine(version, lib.version) ? lib.file : null;
}
function vendoredThreeForCdnUrl(rawUrl: string): string | null {
  let url: URL;
  try { url = new URL(rawUrl); } catch { return null; }
  const host = url.hostname.toLowerCase();
  if (host !== 'cdn.jsdelivr.net' && host !== 'unpkg.com') return null;
  const m = /^\/(?:npm\/)?three@(\d+(?:\.\d+){0,2})\/build\/(three\.module\.js|three\.min\.js)$/i.exec(url.pathname);
  if (!m) return null;
  if (m[2].toLowerCase() === 'three.min.js') return '/vendor/three/r128/three.min.js';
  return /^0\.160(\.\d+)?$/.test(m[1]) ? '/vendor/three/0.160.0/three.module.js' : null;
}
function isGsapV3CdnUrl(rawUrl: string): boolean {
  let url: URL;
  try { url = new URL(rawUrl); } catch { return false; }
  if (url.protocol !== 'https:' && url.protocol !== 'http:') return false;
  if (url.hostname === 'cdnjs.cloudflare.com') {
    return /^\/ajax\/libs\/gsap\/3\.\d+\.\d+\/gsap(?:\.min)?\.js$/.test(url.pathname);
  }
  const prefix = url.hostname === 'cdn.jsdelivr.net' ? '/npm/' : '/';
  return (url.hostname === 'cdn.jsdelivr.net' || url.hostname === 'unpkg.com') && url.pathname.startsWith(prefix)
    && /^gsap@3(?:\.\d+){0,2}(?:\/dist\/gsap(?:\.min)?\.js|\/?)$/.test(url.pathname.slice(prefix.length));
}
export function vendorPathForUrl(rawUrl: string): string | null {
  if (rawUrl.startsWith('/vendor/')) return rawUrl;
  const legacy = LEGACY_CDN_URLS[rawUrl];
  if (legacy) return legacy;
  if (isD3V7CdnUrl(rawUrl)) return '/vendor/d3/7.9.0/d3.min.js';
  if (isGsapV3CdnUrl(rawUrl)) return '/vendor/gsap/3.15.0/gsap.min.js';
  const library = vendoredLibraryForCdnUrl(rawUrl);
  if (library) return library;
  const three = vendoredThreeForCdnUrl(rawUrl);
  if (three) return three;
  const p5Key = isP5CdnUrl(rawUrl);
  if (p5Key) { return p5Key === 'p5' ? '/vendor/p5/1.9.0/p5.min.js' : '/vendor/p5/1.9.0/p5.sound.min.js'; }
  return null;
}
export function unservedScriptUrls(html: string): string[] {
  const urls: string[] = [];
  for (const m of html.matchAll(/<script\b[^>]*\bsrc\s*=\s*(["'])(.*?)\1/gi)) {
    const src = m[2].trim();
    if (/^(?:https?:)?\/\//i.test(src) && !vendorPathForUrl(src.startsWith('//') ? `https:${src}` : src)) urls.push(src);
  }
  return urls;
}
export async function getVendoredScriptForUrl(rawUrl: string): Promise<string | null> {
  const vendorPath = vendorPathForUrl(rawUrl);
  if (!vendorPath) return null;
  return readVendorAsset(vendorPath);
}
export async function getLocalP5ScriptForUrl(rawUrl: string): Promise<string | null> { return getVendoredScriptForUrl(rawUrl); }
export interface PinnedBrowserAsset { readonly id: string; readonly body: string; readonly digest: string; }
export async function getPinnedBrowserAssetForUrl(
  rawUrl: string,
): Promise<PinnedBrowserAsset | null> {
  const vendorPath = vendorPathForUrl(rawUrl);
  if (!vendorPath) return null;
  const body = await readVendorAsset(vendorPath);
  return Object.freeze({ id: vendorPath, body, digest: createHash('sha256').update(body).digest('hex') });
}
export function resolveChromiumExecutablePathLookup(): string | undefined {
  if (process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH) {
    const override = process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH;
    if (existsSync(override)) return override;
    return undefined;
  }
  const explicitBrowsersPath = process.env.PLAYWRIGHT_BROWSERS_PATH;
  // scanner in test/security/playwright-sandbox.test.ts can track it.
  let preferredPath: string | undefined;
  try {
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    preferredPath = require('playwright').chromium.executablePath();
  } catch { preferredPath = undefined; }
  if (preferredPath && isUsableBrowserBinary(preferredPath)) {
    const rel = explicitBrowsersPath ? relative(resolve(explicitBrowsersPath), resolve(preferredPath)) : '';
    const insidePinned = !explicitBrowsersPath || (rel !== '' && !rel.startsWith('..') && !isAbsolute(rel));
    if (insidePinned) { return preferredPath; }
  }
  const browsersPath = explicitBrowsersPath ?? '/opt/pw-browsers';
  if (existsSync(browsersPath)) {
    try {
      const revisionOf = (name: string): number => {
        const m = /(\d+)$/.exec(name);
        return m ? Number.parseInt(m[1], 10) : -1;
      };
      const dirs = readdirSync(browsersPath) .filter((d) => d.startsWith('chromium')) .sort((a, b) => revisionOf(b) - revisionOf(a) || b.localeCompare(a));
      for (const dir of dirs) {
        for (const subPath of [ 'chrome-linux/chrome', 'chrome-linux64/chrome', 'chrome-mac/Chromium.app/Contents/MacOS/Chromium', 'chrome-mac-arm64/Google Chrome for Testing.app/Contents/MacOS/Google Chrome for Testing', 'chrome-mac/Google Chrome for Testing.app/Contents/MacOS/Google Chrome for Testing', ]) {
          const candidate = `${browsersPath}/${dir}/${subPath}`;
          if (isUsableBrowserBinary(candidate)) return candidate;
        }
      }
    } catch {
      // Scan failure — fall through.
    }
  }
  if (explicitBrowsersPath && explicitBrowsersPath !== defaultPlaywrightBrowsersPath()) return undefined;
  return scanLegacyBrowserCaches();
}
export function resolveChromiumExecutablePath(
  options: BrowserPreflightOptions & { skipInstall?: boolean } = {},
): string | undefined {
  ensurePurgeResistantBrowserEnv();
  checkDiskPressureOnce(options);
  const found = resolveChromiumExecutablePathLookup();
  if (found) return found;
  if (options.skipInstall || process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH?.trim()) { return undefined; }
  attemptBrowserInstallOnce('playwright-chromium', options);
  return resolveChromiumExecutablePathLookup();
}
export interface AllDegradedGuardResult { allDegraded: boolean; exitCode: number; message: null | string; }
export function allDegradedGuard(
  totalEntries: number, honestEntries: number,
): AllDegradedGuardResult {
  if (totalEntries > 0 && honestEntries === 0) {
    return {
      allDegraded: true,
      exitCode: 1,
      message: `[rescore] FATAL: all ${totalEntries} entries infra-degraded — render infrastructure down?`,
    };
  }
  return { allDegraded: false, exitCode: 0, message: null };
}
