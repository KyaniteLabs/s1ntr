import { mkdirSync, statfsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { resolve, sep } from 'node:path';
export const DEFAULT_DATA_VOLUME = '/srv/models-nvme';
export const DEFAULT_MIN_FREE_MB = 512;
const SYSTEM_TMP = '/tmp';
const MODULE_LOAD_TMPDIR = resolve(tmpdir());
const rememberedTmpDirs = new Set<string>([MODULE_LOAD_TMPDIR]);
export function getAllowedTmpDirs(env: NodeJS.ProcessEnv = process.env): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const candidate of [tmpdir(), env.TMPDIR?.trim(), env.SINTER_ORIGINAL_TMPDIR?.trim(), ...rememberedTmpDirs]) {
    if (!candidate) continue;
    const normalized = resolve(candidate);
    if (seen.has(normalized)) continue;
    seen.add(normalized);
    out.push(normalized);
  }
  return out;
}
export class LowDiskError extends Error {
  constructor(
    readonly dir: string, readonly freeMb: number, readonly minMb: number,
  ) {
    super(
      `Not enough free disk space to render: ${freeMb} MB free under ${dir}, need at least ${minMb} MB. `
      + `Free some space, or point SINTER_BROWSER_TMP at a roomier directory, `
      + `or lower SINTER_MIN_FREE_MB. Nothing was started.`,
    );
    this.name = 'LowDiskError';
  }
}
function under(path: string, root: string): boolean {
  const p = resolve(path), r = resolve(root);
  return p === r || p.startsWith(r + sep);
}
export function browserTmpDir(env: NodeJS.ProcessEnv = process.env, current: string = tmpdir()): string {
  const explicit = env.SINTER_BROWSER_TMP?.trim();
  const candidate = resolve(explicit || current);
  if (process.platform !== 'win32' && Buffer.byteLength(candidate) > 40) {
    if (explicit) throw new Error('SINTER_BROWSER_TMP must be at most 40 bytes for a browser socket');
    return '/tmp';
  }
  if (explicit) return candidate;
  const volume = env.SINTER_DATA_VOLUME?.trim() || DEFAULT_DATA_VOLUME;
  return under(current, volume) ? SYSTEM_TMP : current;
}
export function useSystemTmpForBrowsers(env: NodeJS.ProcessEnv = process.env): string {
  const prev = env.TMPDIR?.trim() || tmpdir();
  rememberedTmpDirs.add(resolve(prev));
  if (!env.SINTER_ORIGINAL_TMPDIR) env.SINTER_ORIGINAL_TMPDIR = prev;
  const dir = browserTmpDir(env, prev);
  if (resolve(dir) !== resolve(prev)) {
    try { mkdirSync(dir, { recursive: true }); } catch { /* the free-space check reports an unusable dir */ }
    env.TMPDIR = dir;
  }
  return dir;
}
export function freeMb(dir: string): number | null {
  try {
    const s = statfsSync(dir);
    return Math.floor((Number(s.bavail) * Number(s.bsize)) / (1024 * 1024));
  } catch { return null; }
}
export function assertFreeSpace(dir: string, env: NodeJS.ProcessEnv = process.env, probe: (d: string) => number | null = freeMb): number | null {
  if (env.SINTER_SKIP_DISK_PREFLIGHT === '1') return null;
  const minMb = Number(env.SINTER_MIN_FREE_MB) > 0 ? Number(env.SINTER_MIN_FREE_MB) : DEFAULT_MIN_FREE_MB;
  const free = probe(dir);
  if (free !== null && free < minMb) throw new LowDiskError(dir, free, minMb);
  return free;
}
export function prepareBrowserScratch(env: NodeJS.ProcessEnv = process.env): string {
  const dir = useSystemTmpForBrowsers(env);
  assertFreeSpace(dir, env);
  return dir;
}
