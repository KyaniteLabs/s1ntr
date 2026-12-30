#!/usr/bin/env node
import { existsSync, mkdirSync, readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { dirname, join, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { isMainModule } from '../lib/isMainModule.mjs';
const TEXT_EXTS = new Set(['.ts', '.tsx', '.js', '.mjs', '.cjs', '.json', '.yml', '.yaml', '.sh', '.py', '.md']);
const EXCLUDED = new Set(['scripts/ci/check-stage1-engineering.mjs', 'test/unit/scripts/stage1-engineering.test.ts']);
const REPO_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '../..');
const CACHE_PATH = join(REPO_ROOT, 'node_modules/.cache/sinter-gates/stage1-v2.json');
const DIR_TTL_MS = 1000;
let memCache = null;
function walkFiles(dir, out = []) {
  if (!existsSync(dir)) return out;
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    if (entry.name === 'node_modules' || entry.name === 'dist' || entry.name === '.git') continue;
    const full = join(dir, entry.name);
    if (entry.isDirectory()) walkFiles(full, out);
    else if (entry.isFile()) {
      const dot = entry.name.lastIndexOf('.');
      const ext = dot >= 0 ? entry.name.slice(dot) : '';
      if (TEXT_EXTS.has(ext) || !ext) out.push(full);
    }
  }
  return out;
}
function loadDiskCache() {
  if (memCache) return memCache;
  try {
    memCache = JSON.parse(readFileSync(CACHE_PATH, 'utf8'));
    if (!memCache || memCache.v !== 2 || typeof memCache.files !== 'object') memCache = { v: 2, files: {} };
  } catch { memCache = { v: 2, files: {} }; }
  return memCache;
}
function saveDiskCache(cache) {
  try {
    mkdirSync(dirname(CACHE_PATH), { recursive: true });
    writeFileSync(CACHE_PATH, JSON.stringify(cache));
  } catch { /* cache write failure must not break gate */ }
}
const ARCH_SUBS = new Set(['src', 'scripts', 'test']);
const NUCBOX_SUBS = new Set(['src', 'packages', 'scripts/ci', '.forgejo', '.github']);
const TAILNET_RE = /\b100\.(?:6[4-9]|[7-9]\d|1[01]\d|12[0-7])\.\d{1,3}\.\d{1,3}\b(?!\/\d{1,2}\b)/;
const PERSONAL_HOME_RE = /\/(?:Users|home)\/(?!user\b|test\b|testuser\b|tmp\b|runner\b|node\b)[A-Za-z0-9._-]+\/(?:workspaces|liminal|s1ntr|\.claude|\.sinter)/;
function scanFile(file, rel, checkArch, checkNucbox, checkIp) {
  let text;
  try { text = readFileSync(file, 'utf8'); } catch { return 0; }
  let mask = 0;
  if (checkArch && text.includes('narrative/data/')) mask |= 1;
  if (checkNucbox && ((text.includes('<fleet-node>') && /\bnucbox\b/.test(text)) || text.includes('<internal-host>'))) mask |= 2;
  else if (checkIp && text.includes('<internal-host>')) mask |= 4;
  if ((checkNucbox || checkIp) && TAILNET_RE.test(text) && !text.includes('<internal-host>') && !rel.endsWith('sync-public-mirror.sh')) mask |= 8;
  if ((checkNucbox || checkIp) && PERSONAL_HOME_RE.test(text)) mask |= 16;
  return mask;
}
function maskToViolations(rel, mask) {
  const out = [];
  if (mask & 1) out.push({ rule: 'no-narrative-archaeology', file: rel, message: `${rel}: references narrative/data/. Fix: move archaeology inputs/outputs to ~/workspaces/dev-archaeology/ instead of referencing narrative/data/ inside s1ntr-private.` });
  if (mask & 2) out.push({ rule: 'no-retired-<fleet-node>', file: rel, message: `${rel}: references retired host <fleet-node> / <internal-host>. Fix: replace with an active fleet host or abstract <fleet-node> label; <fleet-node> is retired.` });
  if (mask & 4) out.push({ rule: 'no-retired-<fleet-node>', file: rel, message: `${rel}: references retired host IP <internal-host>. Fix: remove or replace with an active fleet host; <fleet-node> is retired.` });
  if (mask & 8) out.push({ rule: 'no-tailnet-ip', file: rel, message: `${rel}: embeds a tailnet IP (<internal-host>/10). Fix: resolve endpoint from environment configuration.` });
  if (mask & 16) out.push({ rule: 'no-personal-home-path', file: rel, message: `${rel}: embeds a personal local home path. Fix: use repo-relative paths or environment variables.` });
  return out;
}
let lastRepoResult = null;
let lastRepoAt = 0;
export function runStage1Checks(rootDir) {
  const root = resolve(rootDir);
  const useCache = root === REPO_ROOT && existsSync(join(root, 'node_modules'));
  const now = Date.now();
  if (useCache && lastRepoResult && now - lastRepoAt < DIR_TTL_MS && process.env.SINTER_NO_GATE_CACHE !== '1') { return lastRepoResult.slice(); }
  const cache = useCache ? loadDiskCache() : null;
  let dirty = false;
  const violations = [];
  const nextFiles = cache ? {} : null;
  const subs = ['src', 'scripts', 'test', 'packages', '.forgejo', '.github'];
  const seen = new Set();
  for (const sub of subs) {
    const dir = join(root, sub);
    if (!existsSync(dir)) continue;
    for (const file of walkFiles(dir)) {
      if (seen.has(file)) continue;
      seen.add(file);
      const rel = relative(root, file).replace(/\\/g, '/');
      if (EXCLUDED.has(rel)) continue;
      const top = rel.split('/')[0];
      const checkArch = ARCH_SUBS.has(top);
      const checkNucbox = NUCBOX_SUBS.has(top) || rel.startsWith('scripts/ci/');
      const checkIp = !checkNucbox && top === 'scripts' && !rel.startsWith('scripts/atelier/sync-public-mirror.sh');
      if (!checkArch && !checkNucbox && !checkIp) continue;
      let mask = 0;
      if (cache) {
        const st = statSync(file);
        const stamp = `${st.size}:${st.mtimeMs}:${checkArch ? 1 : 0}${checkNucbox ? 1 : 0}${checkIp ? 1 : 0}`;
        const prev = cache.files[rel];
        if (prev && prev.s === stamp) mask = prev.m;
        else { mask = scanFile(file, rel, checkArch, checkNucbox, checkIp); dirty = true; }
        nextFiles[rel] = { s: stamp, m: mask };
      } else { mask = scanFile(file, rel, checkArch, checkNucbox, checkIp); }
      if (mask) violations.push(...maskToViolations(rel, mask));
    }
  }
  const packagesDir = join(root, 'packages');
  if (existsSync(packagesDir) && statSync(packagesDir).isDirectory()) {
    for (const entry of readdirSync(packagesDir, { withFileTypes: true })) {
      if (!entry.isDirectory()) continue;
      const pkgPath = join(packagesDir, entry.name, 'package.json');
      if (!existsSync(pkgPath)) continue;
      const rel = relative(root, pkgPath).replace(/\\/g, '/');
      let pkg;
      try { pkg = JSON.parse(readFileSync(pkgPath, 'utf8')); }
      catch (err) {
        violations.push({ rule: 'workspace-package-license', file: rel, message: `${rel}: invalid JSON (${err.message}). Fix: restore valid JSON with an explicit SPDX "license" field (e.g. "Apache-2.0").` });
        continue;
      }
      if (typeof pkg.license !== 'string' || pkg.license.trim().length === 0) {
        violations.push({ rule: 'workspace-package-license', file: rel, message: `${rel}: missing SPDX "license" field. Fix: add "license": "Apache-2.0" (for CLI/SDK/plugin packages) or the package's SPDX identifier in ${rel}.` });
      }
    }
  }
  if (cache) {
    if (dirty || Object.keys(cache.files).length !== Object.keys(nextFiles).length) {
      cache.files = nextFiles;
      saveDiskCache(cache);
    }
    lastRepoResult = violations;
    lastRepoAt = now;
  }
  return violations;
}
const isMain = isMainModule(import.meta.url, process.argv[1]);
if (isMain) {
  const violations = runStage1Checks(process.argv[2] ?? process.cwd());
  if (violations.length > 0) {
    for (const v of violations) console.error(`[stage1:${v.rule}] ${v.message}`);
    process.exit(1);
  }
  console.log('stage1-engineering OK (3 checks)');
}
