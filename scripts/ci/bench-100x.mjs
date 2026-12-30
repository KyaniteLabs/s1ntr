#!/usr/bin/env node
import { execFileSync, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { performance } from 'node:perf_hooks';
import { pathToFileURL } from 'node:url';
const ROOT = process.cwd();
const args = process.argv.slice(2);
const outIdx = args.indexOf('--out');
const outPath = outIdx >= 0 ? args[outIdx + 1] : null;
const cmpIdx = args.indexOf('--compare');
const comparePath = cmpIdx >= 0 ? args[cmpIdx + 1] : null;
function median(values) {
  const sorted = [...values].sort((a, b) => a - b);
  return sorted[Math.floor(sorted.length / 2)] ?? 0;
}
function benchSync(fn, warm = 5, runs = 50) {
  for (let i = 0; i < warm; i++) fn();
  const samples = [];
  for (let i = 0; i < runs; i++) {
    const t0 = performance.now();
    fn();
    samples.push(performance.now() - t0);
  }
  return median(samples);
}
async function benchAsync(fn, warm = 3, runs = 30) {
  for (let i = 0; i < warm; i++) await fn();
  const samples = [];
  for (let i = 0; i < runs; i++) {
    const t0 = performance.now();
    await fn();
    samples.push(performance.now() - t0);
  }
  return median(samples);
}
function benchLoopSync(fn, inner = 200, outer = 9) {
  for (let i = 0; i < inner; i++) fn();
  const samples = [];
  for (let r = 0; r < outer; r++) {
    const t0 = performance.now();
    for (let i = 0; i < inner; i++) fn();
    samples.push((performance.now() - t0) / inner);
  }
  return median(samples);
}
async function benchLoopAsync(fn, inner = 50, outer = 7) {
  for (let i = 0; i < Math.min(10, inner); i++) await fn();
  const samples = [];
  for (let r = 0; r < outer; r++) {
    const t0 = performance.now();
    for (let i = 0; i < inner; i++) await fn();
    samples.push((performance.now() - t0) / inner);
  }
  return median(samples);
}
async function main() {
  const results = {};
  // 0. Empty Node v8 subprocess cold-start floor (reference baseline for subprocess metrics)
  results.nodeEmptyFloorMs = benchSync(() => { execFileSync(process.execPath, ['-e', ''], { cwd: ROOT, stdio: 'ignore' }); }, 1, 5);
  results.cliSubprocessVersionMs = benchSync(() => { execFileSync(process.execPath, ['bin/sinter', '--version'], { cwd: ROOT, stdio: 'ignore' }); }, 1, 5);
  results.cliSubprocessHelpMs = benchSync(() => { execFileSync(process.execPath, ['bin/sinter', '--help'], { cwd: ROOT, stdio: 'ignore' }); }, 1, 5);
  const fastCliPath = path.join(ROOT, 'bin/lib/fastCli.mjs');
  if (fs.existsSync(fastCliPath)) {
    const { dispatchFastCli } = await import(pathToFileURL(fastCliPath).href);
    const noopIo = { write: () => {} };
    results.cliInProcessVersionMs = benchLoopSync(() => { dispatchFastCli(['--version'], noopIo); }, 500, 9);
    results.cliInProcessHelpMs = benchLoopSync(() => { dispatchFastCli(['--help'], noopIo); }, 500, 9);
  } else {
    results.cliInProcessVersionMs = results.cliSubprocessVersionMs;
    results.cliInProcessHelpMs = results.cliSubprocessHelpMs;
  }
  const { CodeValidator } = await import(pathToFileURL(path.join(ROOT, 'dist/core/CodeValidator.js')).href);
  const sampleHtml = `<!doctype html><html lang="en"><head><meta charset="utf-8"><title>Test</title><style>body{margin:0;background:#111;color:#fff}</style></head><body><main><h1>Kinetic Field</h1><canvas id="c" width="400" height="400"></canvas></main><script>const c=document.getElementById('c');const ctx=c.getContext('2d');ctx.fillStyle='#f50';ctx.fillRect(40,40,320,320);for(let i=0;i<12;i++){ctx.beginPath();ctx.arc(200,200,20+i*12,0,Math.PI*2);ctx.strokeStyle='#fff';ctx.stroke();}</script></body></html>`;
  const sampleP5 = `function setup(){createCanvas(400,400);noiseSeed(7);randomSeed(7);background(18);}function draw(){background(18,24);stroke(245,190,90);noFill();for(let i=0;i<24;i++){const a=i*0.26+frameCount*0.02;const r=40+noise(i*0.2,frameCount*0.01)*120;ellipse(200+cos(a)*r,200+sin(a)*r,18,18);}}`;
  results.htmlValidateMs = benchLoopSync(() => CodeValidator.validate(sampleHtml, 'html'), 200, 9);
  results.p5ValidateMs = benchLoopSync(() => CodeValidator.validate(sampleP5, 'p5'), 200, 9);
  const prepress = await import(pathToFileURL(path.join(ROOT, 'dist/kiln/StickerPrepress.js')).href);
  const sampleSvg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 240 240"><rect x="18" y="18" width="204" height="204" rx="44" fill="#fbf7f0" stroke="#1b1815" stroke-width="5"/><circle cx="120" cy="120" r="68" fill="#c44a27"/></svg>`;
  const candidate = {
    sku: 'K1LN-BENCH',
    slug: 'bench-kiln',
    title: 'Bench Kiln',
    titleEs: 'Horno Bench',
    medium: 'svg',
    prompt: 'Geometric ceramic kiln emblem with rounded contour',
    sourceCode: 'const r = 68;',
    previewSvg: sampleSvg,
    seedIds: ['dopamine-depot:bench-01'],
    originModel: 'bench-model',
    finishOptions: ['holographic', 'matte'],
    singlePriceCents: 500,
    physics: { width: 1024, height: 1024, dpi: 300, bleedMm: 3.175, activeRatio: 0.42, borderInkRatio: 0.08, pageErrors: [] },
  };
  results.kilnPrepressMs = benchLoopSync(() => prepress.certifyStickerEdition(candidate), 100, 9);
  results.kilnQaMs = benchLoopSync(() => prepress.runThreeBatteryQa(candidate), 100, 9);
  const mintTmp = fs.mkdtempSync(path.join(os.tmpdir(), 's1ntr-bench-mint-'));
  try {
    const catalogFile = path.join(mintTmp, 'catalog.json');
    execFileSync(process.execPath, ['scripts/kiln/mint-sticker-cohort.mjs', '--out', catalogFile], { cwd: ROOT, stdio: 'ignore' });
    const catalog = JSON.parse(fs.readFileSync(catalogFile, 'utf8'));
    const { createKilnRequestHandler } = await import(pathToFileURL(path.join(ROOT, 'dist/kiln/KilnStoreServer.js')).href);
    const handler = createKilnRequestHandler({ editions: catalog.editions, printAssetsReady: false });
    const mockReqRes = (url) => {
      let body = null;
      const headers = {};
      const res = {
        statusCode: 200,
        writeHead(code, hdrs) { this.statusCode = code; if (hdrs) Object.assign(headers, hdrs); return this; },
        setHeader(k, v) { headers[k] = v; },
        getHeader(k) { return headers[k]; },
        end(chunk) { body = chunk; },
      };
      const ret = handler({ method: 'GET', url, headers: { host: 'k1ln.dev' } }, res);
      return ret && typeof ret.then === 'function' ? ret.then(() => body) : body;
    };
    results.kilnStoreHomeMs = await benchLoopAsync(() => mockReqRes('/'), 100, 7);
    results.kilnStoreCatalogMs = await benchLoopAsync(() => mockReqRes('/api/catalog'), 200, 7);
    results.kilnStoreSearchMs = await benchLoopAsync(() => mockReqRes('/.well-known/search?q=foil'), 200, 7);
  } finally {
    fs.rmSync(mintTmp, { recursive: true, force: true });
  }
  const { inlineVendorAssets } = await import(pathToFileURL(path.join(ROOT, 'dist/utils/vendorAssets.js')).href);
  const p5Html = '<!doctype html><html><head><script src="/vendor/p5/1.9.0/p5.min.js"></script></head><body><script>function setup(){createCanvas(10,10);}</script></body></html>';
  results.vendorInlineCachedMs = await benchLoopAsync(() => inlineVendorAssets(p5Html), 50, 7);
  let uniq = 0;
  results.vendorInlineUniqueMs = await benchLoopAsync(() => inlineVendorAssets(
    `<!doctype html><html><head><script src="/vendor/p5/1.9.0/p5.min.js"></script></head><body><script>const id=${uniq++};</script></body></html>`,
  ), 30, 7);
  const archTmp = fs.mkdtempSync(path.join(os.tmpdir(), 's1ntr-bench-arch-'));
  try {
    const archPath = path.join(archTmp, 'quality_archive.json');
    const entries = Array.from({ length: 400 }, (_, i) => ({
      id: `entry-${i}`,
      domain: i % 2 === 0 ? 'p5' : 'glsl',
      prompt: `prompt ${i}`,
      output: `// output ${i}\n` + 'x'.repeat(120),
      qualityScore: 0.5 + (i % 50) / 100,
      createdAt: new Date(Date.now() - i * 60_000).toISOString(),
      metadata: {},
    }));
    fs.writeFileSync(archPath, JSON.stringify({ archives: { p5: entries.filter((_, i) => i % 2 === 0), glsl: entries.filter((_, i) => i % 2 === 1) }, lastUpdated: new Date().toISOString() }));
    const { createArchiveStore } = await import(pathToFileURL(path.join(ROOT, 'gui/archiveStore.js')).href);
    const store = createArchiveStore(archPath);
    results.archiveReadAllMs = benchLoopSync(() => store.readAll(), 50, 7);
    results.archiveReadTopsMs = benchLoopSync(() => store.readTops(), 50, 7);
    results.archiveFindByIdMs = benchLoopSync(() => store.findById('entry-199'), 200, 7);
    const { QualityArchive: QA } = await import(pathToFileURL(path.join(ROOT, 'dist/learning/QualityArchive.js')).href);
    const qa = new QA({ path: archPath });
    await qa.load();
    results.qualityArchiveQueryMs = benchLoopSync(() => qa.query('p5', { limit: 10, minQuality: 0.6 }), 500, 9);
  } finally {
    fs.rmSync(archTmp, { recursive: true, force: true });
  }
  const { buildDomainTeaching } = await import(pathToFileURL(path.join(ROOT, 'dist/generators/DomainTeaching.js')).href);
  results.domainTeachingMs = benchLoopSync(() => buildDomainTeaching('p5'), 200, 9);
  const { runStage1Checks } = await import(pathToFileURL(path.join(ROOT, 'scripts/ci/check-stage1-engineering.mjs')).href);
  results.stage1ChecksMs = benchSync(() => runStage1Checks(ROOT), 1, 5);
  const { buildManifest } = await import(pathToFileURL(path.join(ROOT, 'scripts/mece/manifest.mjs')).href);
  results.meceManifestMs = benchSync(() => buildManifest(ROOT), 1, 5);
  results.gateOrphansMs = benchSync(() => { const r = spawnSync('bash', ['scripts/check-orphans.sh'], { cwd: ROOT, stdio: 'ignore' }); if (r.status !== 0) throw new Error('check-orphans failed'); }, 1, 3);
  results.gateTestQualityMs = benchSync(() => {
    const r = spawnSync(process.execPath, ['scripts/testing/test-quality-check.mjs', '--strict', '--baseline', 'scripts/testing/test-quality-baseline.txt'], { cwd: ROOT, stdio: 'ignore' });
    if (r.status !== 0) throw new Error('test-quality failed');
  }, 1, 3);
  const payload = { recordedAt: new Date().toISOString(), node: process.version, metrics: results };
  if (outPath) {
    fs.mkdirSync(path.dirname(outPath), { recursive: true });
    fs.writeFileSync(outPath, JSON.stringify(payload, null, 2) + '\n');
  }
  if (comparePath && fs.existsSync(comparePath)) {
    const base = JSON.parse(fs.readFileSync(comparePath, 'utf8')).metrics;
    console.log('metric                        baseline_ms    after_ms     speedup');
    console.log('----------------------------  -----------  ----------  ----------');
    for (const [k, after] of Object.entries(results)) {
      const before = base[k];
      if (typeof before !== 'number' || before <= 0) continue;
      const mult = before / Math.max(after, 1e-6);
      console.log(`${k.padEnd(28)}  ${before.toFixed(4).padStart(11)}  ${after.toFixed(4).padStart(10)}  ${mult.toFixed(1).padStart(9)}x`);
    }
  } else { console.log(JSON.stringify(payload, null, 2)); }
}
main().catch((err) => { console.error(err); process.exit(1); });
