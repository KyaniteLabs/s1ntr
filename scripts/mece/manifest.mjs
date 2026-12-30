#!/usr/bin/env node
import { execSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { assignCluster, CLUSTERS } from './clusters.mjs';
import { isMainModule } from '../lib/isMainModule.mjs';
const manifestMemo = new Map();
function gitStamp(cwd) {
  try {
    const gitPtr = path.join(cwd, '.git');
    const st = fs.statSync(gitPtr);
    const gitDir = st.isDirectory()
      ? gitPtr
      : path.resolve(cwd, fs.readFileSync(gitPtr, 'utf8').trim().replace(/^gitdir:\s*/, ''));
    const idx = fs.statSync(path.join(gitDir, 'index'));
    const head = fs.readFileSync(path.join(gitDir, 'HEAD'), 'utf8').trim();
    const refFile = head.startsWith('ref: ') ? path.join(gitDir, head.slice(5)) : null;
    const refSig = refFile && fs.existsSync(refFile) ? fs.readFileSync(refFile, 'utf8').trim() : head;
    return `${idx.ino}:${idx.size}:${idx.mtimeMs}:${idx.ctimeMs}:${refSig}`;
  } catch { return null; }
}
export function listTrackedFiles(cwd = process.cwd()) {
  const out = execSync('git ls-files -z', { cwd, encoding: 'buffer' });
  return out.toString('utf8').split('\0').filter(Boolean).map((p) => p.replace(/\\/g, '/'));
}
export function buildManifest(cwd = process.cwd()) {
  const root = path.resolve(cwd);
  const stamp = gitStamp(root);
  const cached = stamp ? manifestMemo.get(root) : null;
  if (cached && cached.stamp === stamp) return cached.manifest;
  const files = listTrackedFiles(root);
  const rows = [];
  const unowned = [];
  const byCluster = Object.fromEntries(Object.keys(CLUSTERS).map((k) => [k, 0]));
  let excluded = 0;
  for (const file of files) {
    const a = assignCluster(file);
    if (a.kind === 'exclude') {
      excluded += 1;
      rows.push({ path: file, status: 'exclude', reason: a.reason });
    } else if (a.kind === 'unowned') {
      unowned.push(file);
      rows.push({ path: file, status: 'unowned' });
    } else {
      byCluster[a.clusterId] = (byCluster[a.clusterId] || 0) + 1;
      rows.push({ path: file, status: 'owned', clusterId: a.clusterId });
    }
  }
  const sha = execSync('git rev-parse HEAD', { cwd: root, encoding: 'utf8' }).trim();
  const manifest = {
    schema: 'sinter-mece-manifest-v1',
    commitSha: sha,
    generatedAt: new Date().toISOString(),
    counts: { tracked: files.length, owned: files.length - unowned.length - excluded, excluded, unowned: unowned.length, byCluster },
    unowned,
    doubleOwned: [],
    rows,
  };
  if (stamp) manifestMemo.set(root, { stamp, manifest });
  return manifest;
}
export function validateManifest(manifest) {
  const errors = [];
  if (manifest.unowned?.length) errors.push(`unowned paths: ${manifest.unowned.length} (e.g. ${manifest.unowned.slice(0, 5).join(', ')})`);
  if (manifest.doubleOwned?.length) errors.push(`double-owned paths: ${manifest.doubleOwned.length}`);
  return { ok: errors.length === 0, errors };
}
export function main(argv = process.argv.slice(2)) {
  const writeIdx = argv.indexOf('--write');
  const writePath = writeIdx >= 0 ? argv[writeIdx + 1] : null;
  const check = argv.includes('--check');
  const manifest = buildManifest();
  const v = validateManifest(manifest);
  if (writePath) {
    fs.mkdirSync(path.dirname(writePath), { recursive: true });
    fs.writeFileSync(writePath, JSON.stringify({ ...manifest, rows: undefined, sampleRows: manifest.rows.slice(0, 20), unowned: manifest.unowned }, null, 2));
  }
  if (check || !writePath) {
    console.log(JSON.stringify({ ok: v.ok, counts: manifest.counts, unownedSample: manifest.unowned.slice(0, 10), errors: v.errors }, null, 2));
  }
  process.exit(v.ok ? 0 : 1);
}
if (isMainModule(import.meta.url, process.argv[1])) main();
