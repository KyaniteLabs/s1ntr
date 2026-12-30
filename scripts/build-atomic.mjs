#!/usr/bin/env node
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { copyFileSync, cpSync, existsSync, mkdirSync, readdirSync, readFileSync, renameSync, rmSync, statSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const dist = path.join(root, 'dist');
const next = path.join(root, `dist.build-${process.pid}`);
const prev = path.join(root, `dist.prev-${process.pid}`);
const tsc = path.join(root, 'node_modules', 'typescript', 'bin', 'tsc');
const audioCoreDir = path.join(root, 'packages', 'audio-core');
const audioCoreTsconfig = path.join(audioCoreDir, 'tsconfig.json');
if (existsSync(audioCoreTsconfig)) {
  const audioRun = spawnSync(process.execPath, [tsc, '-p', audioCoreTsconfig], { cwd: audioCoreDir, stdio: 'inherit' });
  if (audioRun.status !== 0) process.exit(audioRun.status ?? 1);
}
rmSync(next, { recursive: true, force: true });
const useIncremental = process.env.SINTER_BUILD_COLD !== '1';
let sharedBuildInfo = null;
let sharedSourcesFile = null;
let localBuildInfo = null;
let currentSources = null;
function listSourceFiles(dir, rel = '') {
  const out = [];
  if (!existsSync(dir)) return out;
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const childRel = rel ? `${rel}/${entry.name}` : entry.name;
    const childAbs = path.join(dir, entry.name);
    if (entry.isDirectory()) out.push(...listSourceFiles(childAbs, childRel));
    else if (/\.tsx?$/.test(entry.name)) out.push(childRel);
  }
  return out;
}
const lock = path.join(root, 'dist.swap-lock');
const sleep = (ms) => Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);
function acquireSwapLock() {
  for (let tries = 0; ; tries += 1) {
    try { mkdirSync(lock); return; } catch (e) {
      if (e.code !== 'EEXIST') throw e;
      try { if (Date.now() - statSync(lock).mtimeMs > 60_000) rmSync(lock, { recursive: true, force: true }); } catch { /* raced */ }
      if (tries > 600) { rmSync(next, { recursive: true, force: true }); console.error('build-atomic: dist.swap-lock held for 60s'); process.exit(1); }
      sleep(100);
    }
  }
}
function releaseSwapLock() { rmSync(lock, { recursive: true, force: true }); }
const tscArgs = useIncremental ? ['--incremental'] : ['--incremental', 'false'];
if (useIncremental) {
  const rootHash = createHash('sha256').update(root).digest('hex').slice(0, 16);
  const preferredCacheDir = path.join(root, 'node_modules', '.cache', 'sinter-build');
  const cacheDir = existsSync(path.join(root, 'node_modules')) ? preferredCacheDir : path.join(os.tmpdir(), 'sinter-build-cache');
  sharedBuildInfo = path.join(cacheDir, `${rootHash}.tsbuildinfo`);
  sharedSourcesFile = path.join(cacheDir, `${rootHash}.sources.json`);
  localBuildInfo = path.join(next, '.tsbuildinfo');
  currentSources = listSourceFiles(path.join(root, 'src')).sort();
  mkdirSync(next, { recursive: true });
  acquireSwapLock();
  try {
    let canReuse = existsSync(dist) && existsSync(sharedBuildInfo) && existsSync(sharedSourcesFile) && readdirSync(dist).length > 0;
    if (canReuse) {
      try {
        const prevMeta = JSON.parse(readFileSync(sharedSourcesFile, 'utf8'));
        const currentSet = new Set(currentSources);
        const indexStat = statSync(path.join(dist, 'index.js'));
        const currentDistFingerprint = `${indexStat.mtimeMs}:${indexStat.size}`;
        if (
          !prevMeta
          || typeof prevMeta !== 'object'
          || prevMeta.distFingerprint !== currentDistFingerprint
          || !Array.isArray(prevMeta.sources)
          || prevMeta.sources.some((p) => !currentSet.has(p))
        ) canReuse = false;
      } catch { canReuse = false; }
    }
    if (canReuse) {
      try {
        cpSync(dist, next, { recursive: true });
        copyFileSync(sharedBuildInfo, localBuildInfo);
      } catch {
        rmSync(next, { recursive: true, force: true });
        mkdirSync(next, { recursive: true });
      }
    }
  } finally {
    releaseSwapLock();
  }
  tscArgs.push('--tsBuildInfoFile', localBuildInfo);
}
tscArgs.push('--outDir', next);
let run = spawnSync(process.execPath, [tsc, ...tscArgs], { cwd: root, stdio: 'inherit' });
if (run.status === 0 && useIncremental && existsSync(path.join(root, 'src', 'index.ts')) && !existsSync(path.join(next, 'index.js'))) {
  rmSync(next, { recursive: true, force: true });
  mkdirSync(next, { recursive: true });
  run = spawnSync(process.execPath, [tsc, '--incremental', 'false', '--outDir', next], { cwd: root, stdio: 'inherit' });
}
if (run.status !== 0) {
  rmSync(next, { recursive: true, force: true });
  process.exit(run.status ?? 1);
}
let pendingBuildInfo = null;
if (sharedBuildInfo && sharedSourcesFile && localBuildInfo) {
  if (existsSync(localBuildInfo)) {
    pendingBuildInfo = path.join(root, `dist.tsbuildinfo-${process.pid}`);
    try { copyFileSync(localBuildInfo, pendingBuildInfo); } catch { pendingBuildInfo = null; }
  }
  rmSync(localBuildInfo, { force: true });
}
const audioCoreDist = path.join(root, 'packages', 'audio-core', 'dist');
const nextAudio = path.join(next, 'audio');
if (existsSync(audioCoreDist) && existsSync(nextAudio)) {
  cpSync(audioCoreDist, path.join(next, '_audio-core'), {
    recursive: true,
    filter: (src) => !src.endsWith('.map'),
  });
  for (const entry of readdirSync(nextAudio)) {
    if (!entry.endsWith('.js') && !entry.endsWith('.d.ts')) continue;
    const filePath = path.join(nextAudio, entry);
    const text = readFileSync(filePath, 'utf8');
    if (text.includes('@sinter/audio-core/')) {
      writeFileSync(filePath, text.replaceAll('@sinter/audio-core/', '../_audio-core/'));
    }
  }
}
function exchange(a, b) {
  if (process.platform !== 'linux') return false;
  const code = `
import ctypes, os, sys
renameat2 = ctypes.CDLL(None).renameat2
AT_FDCWD, RENAME_EXCHANGE = -100, 2
left, right = map(os.fsencode, sys.argv[1:])
sys.exit(renameat2(AT_FDCWD, left, AT_FDCWD, right, RENAME_EXCHANGE) != 0)
`;
  const r = spawnSync('python3', ['-c', code, a, b], { stdio: 'ignore' });
  return r.status === 0;
}
acquireSwapLock();
try {
  const had = existsSync(dist);
  if (had && !process.env.BUILD_ATOMIC_NO_EXCHANGE && exchange(next, dist)) { rmSync(next, { recursive: true, force: true }); } else {
    if (had) renameSync(dist, prev);
    if (process.env.BUILD_ATOMIC_TEST_SWAP_DELAY_MS) sleep(Number(process.env.BUILD_ATOMIC_TEST_SWAP_DELAY_MS));
    renameSync(next, dist);
  }
  if (pendingBuildInfo && sharedBuildInfo && sharedSourcesFile && existsSync(pendingBuildInfo)) {
    try {
      const indexStat = statSync(path.join(dist, 'index.js'));
      const distFingerprint = `${indexStat.mtimeMs}:${indexStat.size}`;
      mkdirSync(path.dirname(sharedBuildInfo), { recursive: true });
      const tmpInfo = `${sharedBuildInfo}.tmp-${process.pid}`;
      copyFileSync(pendingBuildInfo, tmpInfo);
      renameSync(tmpInfo, sharedBuildInfo);
      const tmpSources = `${sharedSourcesFile}.tmp-${process.pid}`;
      writeFileSync(tmpSources, JSON.stringify({ sources: currentSources, distFingerprint }));
      renameSync(tmpSources, sharedSourcesFile);
    } catch { /* best-effort cache save after atomic swap */ }
  }
} finally {
  if (pendingBuildInfo) rmSync(pendingBuildInfo, { force: true });
  releaseSwapLock();
}
rmSync(prev, { recursive: true, force: true });
const buildPlugins = path.join(root, 'scripts', 'build-plugins.mjs');
if (existsSync(buildPlugins)) {
  const pluginRun = spawnSync(process.execPath, [buildPlugins], { cwd: root, stdio: 'inherit' });
  if (pluginRun.status !== 0) process.exit(pluginRun.status ?? 1);
}
