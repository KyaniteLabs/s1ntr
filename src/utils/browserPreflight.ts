import { existsSync, mkdirSync, readdirSync, statfsSync } from 'node:fs';
import { homedir, userInfo } from 'node:os';
import { join } from 'node:path';
import { spawnSync } from 'node:child_process';
import { Logger } from './Logger.js';
export const DEFAULT_BROWSERS_HOME = join(homedir(), '.sinter', 'browsers');
export const PLAYWRIGHT_BROWSERS_SUBDIR = 'playwright';
export const PUPPETEER_CACHE_SUBDIR = 'puppeteer';
export const DISK_PRESSURE_FREE_RATIO = 0.1;
export type BrowserInstallKind = 'playwright-chromium' | 'puppeteer-chrome';
export interface BrowserInstallResult { ok: boolean; offlineOrUnavailable?: boolean; message: string; kind: BrowserInstallKind; }
export type BrowserInstaller = (kind: BrowserInstallKind) => BrowserInstallResult;
export interface DiskPressureFinding {
  underPressure: boolean;
  path: string;
  freeBytes: number;
  totalBytes: number;
  freeRatio: number;
  freeGB: number;
  freePct: number;
  message: string | null;
}
export interface BrowserPreflightOptions {
  installer?: BrowserInstaller;
  diskProbe?: (path: string) => DiskPressureFinding | null;
  skipInstall?: boolean;
  forceDiskCheck?: boolean;
  forceInstallAttempt?: boolean;
  stderrWrite?: (chunk: string) => void;
  recordFinding?: (finding: DiskPressureFinding) => void;
}
export interface ChromiumLaunchOptions { headless: true; executablePath?: string; }
export function chromiumLaunchOptions(
  env: NodeJS.ProcessEnv = process.env, resolveManaged?: () => string | undefined,
): ChromiumLaunchOptions {
  const executablePath = env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH?.trim();
  const injectedExecutable = !executablePath ? resolveManaged?.() : undefined;
  if (injectedExecutable) return { headless: true, executablePath: injectedExecutable };
  if (!executablePath && env === process.env) {
    const { playwrightPath } = ensurePurgeResistantBrowserEnv(env);
    const durableExecutable = scanChromiumUnder(playwrightPath);
    if (durableExecutable) return { headless: true, executablePath: durableExecutable };
  }
  return { headless: true, ...(executablePath ? { executablePath } : {}), };
}
let envApplied = false;
const installAttemptResults = new Map<BrowserInstallKind, BrowserInstallResult>();
let diskChecked = false;
let lastDiskFinding: DiskPressureFinding | null = null;
export function __resetBrowserPreflightForTests(): void {
  envApplied = false;
  installAttemptResults.clear();
  diskChecked = false;
  lastDiskFinding = null;
}
export function defaultPlaywrightBrowsersPath(home = DEFAULT_BROWSERS_HOME): string { return join(home, PLAYWRIGHT_BROWSERS_SUBDIR); }
export function defaultPuppeteerCacheDir(home = DEFAULT_BROWSERS_HOME): string { return join(home, PUPPETEER_CACHE_SUBDIR); }
export function ensurePurgeResistantBrowserEnv(
  env: NodeJS.ProcessEnv = process.env, options?: { home?: string; mkdir?: boolean },
): { playwrightPath: string; puppeteerPath: string; applied: boolean } {
  const home = options?.home ?? DEFAULT_BROWSERS_HOME;
  const playwrightDefault = defaultPlaywrightBrowsersPath(home);
  const puppeteerDefault = defaultPuppeteerCacheDir(home);
  const ciProvisioned = '/opt/pw-browsers';
  let applied = false;
  if (!env.PLAYWRIGHT_BROWSERS_PATH) {
    const useCi = existsSync(ciProvisioned) && !hasChromiumDir(playwrightDefault) && hasChromiumDir(ciProvisioned);
    env.PLAYWRIGHT_BROWSERS_PATH = useCi ? ciProvisioned : playwrightDefault;
    applied = true;
  }
  if (!env.PUPPETEER_CACHE_DIR) {
    env.PUPPETEER_CACHE_DIR = puppeteerDefault;
    applied = true;
  }
  if (options?.mkdir !== false) {
    try {
      mkdirSync(env.PLAYWRIGHT_BROWSERS_PATH, { recursive: true });
      mkdirSync(env.PUPPETEER_CACHE_DIR, { recursive: true });
    } catch (err) { Logger.warn('browserPreflight', 'could not create browser cache directories:', err); }
  }
  envApplied = true;
  return { playwrightPath: env.PLAYWRIGHT_BROWSERS_PATH, puppeteerPath: env.PUPPETEER_CACHE_DIR, applied: applied || envApplied, };
}
function hasChromiumDir(browsersPath: string): boolean {
  try {
    return readdirSync(browsersPath).some((d) => d.startsWith('chromium'));
  } catch { return false; }
}
export function probeDiskPressure(
  targetPath: string, threshold = DISK_PRESSURE_FREE_RATIO,
): DiskPressureFinding | null {
  const statfs = typeof statfsSync === 'function' ? statfsSync : null;
  if (!statfs) return null;
  try {
    const s = statfs(targetPath);
    const bsize = Number(s.bsize);
    const blocks = Number(s.blocks);
    const bavail = Number(s.bavail);
    if (!Number.isFinite(bsize) || !Number.isFinite(blocks) || blocks <= 0) { return null; }
    const totalBytes = blocks * bsize;
    const freeBytes = bavail * bsize;
    const freeRatio = freeBytes / totalBytes;
    const freeGB = freeBytes / (1024 ** 3);
    const freePct = freeRatio * 100;
    const underPressure = freeRatio < threshold;
    const message = underPressure
      ? `[browser-preflight] DISK PRESSURE: volume for "${targetPath}" has ` +
        `${freeGB.toFixed(1)}GB free (${freePct.toFixed(1)}% < ${(threshold * 100).toFixed(0)}%). ` +
        `macOS purges regenerable caches first (~/.cache/puppeteer, ~/Library/Caches/ms-playwright), ` +
        `which silently breaks render and sandbox. Durable browser home: ${DEFAULT_BROWSERS_HOME}.`
      : null;
    return { underPressure, path: targetPath, freeBytes, totalBytes, freeRatio, freeGB, freePct, message, };
  } catch { return null; }
}
export function checkDiskPressureOnce(
  options: BrowserPreflightOptions = {},
): DiskPressureFinding | null {
  if (diskChecked && !options.forceDiskCheck) { return lastDiskFinding; }
  diskChecked = true;
  const target = process.env.PLAYWRIGHT_BROWSERS_PATH ?? process.env.PUPPETEER_CACHE_DIR ?? DEFAULT_BROWSERS_HOME;
  const probe = options.diskProbe ?? probeDiskPressure;
  const finding = probe(target);
  lastDiskFinding = finding;
  if (finding?.underPressure && finding.message) {
    const write = options.stderrWrite ?? ((c: string) => {
      process.stderr.write(c.endsWith('\n') ? c : `${c}\n`);
    });
    write(finding.message);
    const record = options.recordFinding ?? defaultRecordDiskFinding;
    try {
      record(finding);
    } catch {
      // telemetry must never break preflight
    }
  }
  return finding;
}
function defaultRecordDiskFinding(finding: DiskPressureFinding): void {
  void import('../telemetry/EventLedger.js')
    .then(({ recordEvent }) =>
      recordEvent({
        event: 'infra.diskPressure',
        model: null,
        provider: null,
        role: null,
        runId: null,
        episodeId: null,
        domain: null,
        inputHash: null,
        verdict: 'warning',
        latencyMs: null,
        costUsd: null,
        evidenceRefs: [],
        payload: {
          path: finding.path,
          freeBytes: finding.freeBytes,
          totalBytes: finding.totalBytes,
          freeRatio: finding.freeRatio,
          freeGB: Number(finding.freeGB.toFixed(2)),
          freePct: Number(finding.freePct.toFixed(2)),
          browsersHome: DEFAULT_BROWSERS_HOME,
        },
      }),
    )
    .catch(() => {
      /* ignore */
    });
}
export function defaultBrowserInstaller(kind: BrowserInstallKind): BrowserInstallResult {
  const cmds: Record<BrowserInstallKind, { cmd: string; args: string[] }> = {
    'playwright-chromium': { cmd: process.platform === 'win32' ? 'npx.cmd' : 'npx', args: ['--yes', 'playwright', 'install', 'chromium'], },
    'puppeteer-chrome': { cmd: process.platform === 'win32' ? 'npx.cmd' : 'npx', args: ['--yes', 'puppeteer', 'browsers', 'install', 'chrome'], },
  };
  const { cmd, args } = cmds[kind];
  try {
    const result = spawnSync(cmd, args, { encoding: 'utf8', env: process.env, timeout: 10 * 60 * 1000, });
    if (result.error) {
      const err = result.error as NodeJS.ErrnoException;
      const offline =
        err.code === 'ENOENT'
        || /ENOTFOUND|EAI_AGAIN|ENETUNREACH|ECONNREFUSED/i.test(String(err.message));
      return {
        ok: false,
        offlineOrUnavailable: offline || err.code === 'ENOENT',
        message: `Failed to spawn ${cmd}: ${err.message}`,
        kind,
      };
    }
    if (result.status === 0) {
      return { ok: true, message: `${kind} install succeeded`, kind };
    }
    const combined = `${result.stderr ?? ''}\n${result.stdout ?? ''}`.trim();
    const offline = /ENOTFOUND|EAI_AGAIN|network|offline|getaddrinfo|ETIMEDOUT/i.test(combined);
    return {
      ok: false,
      offlineOrUnavailable: offline,
      message: combined.slice(0, 500) || `${kind} install exited ${result.status}`,
      kind,
    };
  } catch (err) { return { ok: false, offlineOrUnavailable: true, message: err instanceof Error ? err.message : String(err), kind, }; }
}
function shouldSkipDefaultInstall(options: BrowserPreflightOptions): boolean {
  if (options.installer) return false;
  if (process.env.LIMINAL_ALLOW_BROWSER_INSTALL === '1') return false;
  return (
    process.env.LIMINAL_SKIP_BROWSER_INSTALL === '1' || process.env.SINTER_PROOF_ISOLATION === '1' || process.env.LIMINAL_CI_FAST === '1'
    || process.env.VITEST === 'true'
    || process.env.VITEST === '1'
  );
}
export function attemptBrowserInstallOnce(
  kind: BrowserInstallKind, options: BrowserPreflightOptions = {},
): BrowserInstallResult {
  const existing = installAttemptResults.get(kind);
  if (existing && !options.forceInstallAttempt) { return existing; }
  const write = options.stderrWrite ?? ((c: string) => {
    process.stderr.write(c.endsWith('\n') ? c : `${c}\n`);
  });
  if (shouldSkipDefaultInstall(options)) {
    const result: BrowserInstallResult = {
      ok: false,
      offlineOrUnavailable: true,
      message:
        'Browser auto-install skipped (test/CI-fast). Inject installer in tests, ' + 'or set LIMINAL_ALLOW_BROWSER_INSTALL=1 for a real install.',
      kind,
    };
    installAttemptResults.set(kind, result);
    write(`[browser-preflight] ${result.message}`);
    return result;
  }
  write(
    `[browser-preflight] Chromium missing — attempting one-shot install (${kind}). ` +
    `Durable home: ${process.env.PLAYWRIGHT_BROWSERS_PATH ?? DEFAULT_BROWSERS_HOME}`,
  );
  const installer = options.installer ?? defaultBrowserInstaller;
  const result = installer(kind);
  installAttemptResults.set(kind, result);
  if (result.ok) {
    write(`[browser-preflight] Install succeeded (${kind}).`);
  } else {
    write(`[browser-preflight] Install failed (${kind}): ${result.message}`);
  }
  return result;
}
export function missingChromiumError(details?: { installResult?: BrowserInstallResult | null; browsersPath?: string; }): Error {
  const browsersPath = details?.browsersPath ?? process.env.PLAYWRIGHT_BROWSERS_PATH ?? defaultPlaywrightBrowsersPath();
  const install = details?.installResult;
  const offline = install?.offlineOrUnavailable ? ' Network/offline gap — install requires network access.' : '';
  const installNote = install && !install.ok
    ? ` Auto-install failed: ${install.message}.`
    : install?.ok ? ' Auto-install reported success but binary still missing.' : ' Auto-install was not possible.';
  return new Error(
    `[browser-preflight] FATAL: Chromium executable not found under "${browsersPath}".` +
    `${installNote}${offline} ` +
    `Fix: \`pnpm exec playwright install chromium\` and/or \`pnpm exec puppeteer browsers install chrome\` ` +
    `(or set PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH). ` +
    `Browsers live at ${DEFAULT_BROWSERS_HOME} (purge-resistant; not under Caches). ` +
    `Also looked in the shared caches: ${sharedBrowserCacheRoots().join(', ')}. ` +
    `See docs/agents/browser-home.md.`,
  );
}
export function preflightChromiumExecutablePath(
  resolve: () => string | undefined, options: BrowserPreflightOptions & { installKind?: BrowserInstallKind; throwIfMissing?: boolean; } = {},
): string | undefined {
  ensurePurgeResistantBrowserEnv();
  checkDiskPressureOnce(options);
  const found = resolve();
  if (found) return found;
  if (options.skipInstall) {
    if (options.throwIfMissing) throw missingChromiumError({ installResult: null });
    return undefined;
  }
  const kind = options.installKind ?? 'playwright-chromium';
  const installResult = attemptBrowserInstallOnce(kind, options);
  const after = resolve();
  if (after) return after;
  if (options.throwIfMissing !== false) { throw missingChromiumError({ installResult }); }
  return undefined;
}
export function sharedBrowserCacheRoots(): string[] {
  const homes = new Set<string>([homedir()]);
  try {
    homes.add(userInfo().homedir);
  } catch {
    // No passwd entry (containers); HOME alone is searched.
  }
  const roots: string[] = [];
  const envPath = process.env.PLAYWRIGHT_BROWSERS_PATH;
  if (envPath && envPath !== '0') roots.push(envPath);
  for (const home of homes) {
    roots.push(join(home, '.sinter', 'browsers', PLAYWRIGHT_BROWSERS_SUBDIR));
    roots.push(join(home, '.sinter', 'browsers', PUPPETEER_CACHE_SUBDIR));
  }
  for (const home of homes) {
    if (process.platform === 'darwin') roots.push(join(home, 'Library', 'Caches', 'ms-playwright'));
    roots.push(join(home, '.cache', 'ms-playwright'));
    roots.push(join(home, '.cache', 'puppeteer'));
  }
  return [...new Set(roots)];
}
export function scanLegacyBrowserCaches(): string | undefined {
  for (const root of sharedBrowserCacheRoots()) {
    if (!existsSync(root)) continue;
    const found = scanChromiumUnder(root);
    if (found) return found;
  }
  return undefined;
}
export function isUsableBrowserBinary(binaryPath: string): boolean {
  if (!binaryPath || !existsSync(binaryPath)) return false;
  const macOsAt = binaryPath.lastIndexOf('/Contents/MacOS/');
  if (macOsAt >= 0) {
    const frameworks = join(binaryPath.slice(0, macOsAt), 'Contents', 'Frameworks');
    try {
      if (readdirSync(frameworks).length === 0) return false;
    } catch { return false; }
    const pwMatch = /^(.*\/chromium(?:_headless_shell)?-\d+)\//.exec(binaryPath.replace(/\\/g, '/'));
    if (pwMatch && !existsSync(join(pwMatch[1], 'INSTALLATION_COMPLETE'))) { return false; }
  }
  return true;
}
function isCompleteInstall(browsersPath: string, dir: string, binary: string): boolean {
  const playwrightLayout = /^chromium(_headless_shell)?-\d+$/.test(dir);
  if (playwrightLayout && !existsSync(join(browsersPath, dir, 'INSTALLATION_COMPLETE'))) return false;
  const macOsAt = binary.lastIndexOf('/Contents/MacOS/');
  if (macOsAt >= 0) {
    const frameworks = join(binary.slice(0, macOsAt), 'Contents', 'Frameworks');
    try {
      if (readdirSync(frameworks).length === 0) return false;
    } catch { return false; }
  }
  return true;
}
export function scanChromiumUnder(browsersPath: string): string | undefined {
  try {
    const dirs = readdirSync(browsersPath);
    for (const dir of dirs) {
      if (!dir.startsWith('chromium') && !dir.startsWith('chrome')) continue;
      const found = scanBrowserDir(browsersPath, dir);
      if (!found) continue;
      if (isCompleteInstall(browsersPath, dir, found)) return found;
      Logger.warn('browserPreflight', `skipping incomplete browser install (interrupted download?): ${join(browsersPath, dir)}`);
    }
  } catch { return undefined; }
  return undefined;
}
function scanBrowserDir(browsersPath: string, dir: string): string | undefined {
  for (const sub of [ 'chrome-linux/chrome', 'chrome-linux64/chrome', 'chrome-mac/Chromium.app/Contents/MacOS/Chromium', 'chrome-mac-x64/Google Chrome for Testing.app/Contents/MacOS/Google Chrome for Testing', 'chrome-mac-arm64/Google Chrome for Testing.app/Contents/MacOS/Google Chrome for Testing', 'chrome/mac_arm-*/chrome-mac-arm64/Google Chrome for Testing.app/Contents/MacOS/Google Chrome for Testing', ]) {
    if (sub.includes('*')) continue;
    const candidate = join(browsersPath, dir, sub);
    if (existsSync(candidate)) return candidate;
  }
  const chromeDir = join(browsersPath, dir);
  if (dir === 'chrome' || existsSync(chromeDir)) {
    const nested = findChromeBinaryRecursive(chromeDir, 4);
    if (nested) return nested;
  }
  return undefined;
}
function findChromeBinaryRecursive(root: string, depth: number): string | undefined {
  if (depth < 0 || !existsSync(root)) return undefined;
  try {
    const entries = readdirSync(root, { withFileTypes: true });
    for (const ent of entries) {
      const full = join(root, ent.name);
      if (ent.isFile() && (ent.name === 'chrome' || ent.name === 'Chromium' || ent.name === 'Google Chrome for Testing')) { return full; }
      if (ent.isDirectory()) {
        const found = findChromeBinaryRecursive(full, depth - 1);
        if (found) return found;
      }
    }
  } catch { return undefined; }
  return undefined;
}
