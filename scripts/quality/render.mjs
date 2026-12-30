import fs from 'fs';
import path from 'path';
import { chromium } from 'playwright';
import { HTMLWrapper } from '../../dist/utils/htmlWrapper.js';
import { GenericWrapper } from '../../dist/core/wrappers/GenericWrapper.js';
import { findRevideoArtifact } from './revideo-render.mjs';
import { prepareBrowserScratch } from '../lib/scratch-space.mjs';
const SRC = '.omx/proof/live-creative-domains';
const OUT = '.quality/renders';
fs.mkdirSync(OUT, { recursive: true });
const read = (f) => fs.readFileSync(path.join(SRC, f), 'utf-8');
const wrapPre = (txt) => {
  const lines = txt.split('\n');
  const longest = Math.max(1, ...lines.map((l) => l.length));
  const fitWidth = (900 * 0.9) / (longest * 0.6);
  const fitHeight = (600 * 0.9) / (lines.length * 1.25);
  const fontPx = Math.max(14, Math.min(34, Math.floor(Math.min(fitWidth, fitHeight))));
  return `<!DOCTYPE html><html><head><meta charset="utf-8"><style>html,body{margin:0;height:100%;background:#06080f;color:#cfe;font:${fontPx}px ui-monospace,Menlo,monospace;display:flex;align-items:center;justify-content:center}pre{padding:18px;white-space:pre;line-height:1.25}</style></head><body><pre>${txt.replace(/[&<>]/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;'}[c]))}</pre></body></html>`;
};
const wrapSvg = (svg) =>
  `<!DOCTYPE html><html><head><meta charset="utf-8"><style>html,body{margin:0;height:100%;display:flex;align-items:center;justify-content:center}body{background:#858585;background-image:linear-gradient(45deg,#999 25%,transparent 25%,transparent 75%,#999 75%),linear-gradient(45deg,#999 25%,#737373 25%,#737373 75%,#999 75%);background-size:32px 32px;background-position:0 0,16px 16px}svg{width:90vmin;height:90vmin;max-width:90vw;max-height:90vh}</style></head><body>${svg}</body></html>`;
const revideoArtifact = findRevideoArtifact(SRC);
const JOBS = [
  { name: 'p5',          html: () => HTMLWrapper.wrap(read('p5.js'), { domain: 'p5' }) },
  { name: 'shader-glsl', html: () => HTMLWrapper.wrap(read('glsl.frag'), { domain: 'shader' }) },
  { name: 'three',       html: () => HTMLWrapper.wrap(read('three.js'), { domain: 'three' }) },
  { name: 'hydra',       html: () => HTMLWrapper.wrap(read('hydra.js'), { domain: 'hydra' }) },
  { name: 'svg',         html: () => wrapSvg(read('svg.svg')) },
  { name: 'kinetic',     html: () => read('kinetic.html') },
  { name: 'hyperframes', html: () => read('hyperframes.html') },
  { name: 'tone',        html: () => read('tone.html') },
  { name: 'ascii',       html: () => wrapPre(read('ascii.txt')) },
  { name: 'textgen',     html: () => wrapPre(read('textgen.txt')) },
  ...(revideoArtifact ? [{ name: 'revideo', previewStill: true, html: () => GenericWrapper.wrap(read(path.basename(revideoArtifact)), { domain: 'revideo' }) }] : []),
];
prepareBrowserScratch();
const browser = await chromium.launch({ headless: true, args: [ '--no-sandbox', '--disable-setuid-sandbox', '--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--enable-webgl', '--ignore-gpu-blocklist', '--disable-gpu-sandbox', ], });
const results = [];
for (const job of JOBS) {
  const page = await browser.newPage();
  await page.setViewportSize({ width: 900, height: 600, deviceScaleFactor: 1 });
  const errors = [];
  page.on('pageerror', e => errors.push(String(e).slice(0, 140)));
  page.on('console', m => { if (m.type() === 'error') errors.push(m.text().slice(0, 140)); });
  let status = 'ok';
  try {
    const html = job.html();
    await page.setContent(html, { waitUntil: 'domcontentloaded', timeout: 15000 });
    await new Promise(r => setTimeout(r, 4000));
    await page.evaluate(() => {
      const tls = window.__timelines || {};
      for (const k of Object.keys(tls)) {
        try { tls[k].progress(0.65); } catch { /* not a gsap timeline */ }
      }
    }).catch(() => {});
    await new Promise(r => setTimeout(r, 400));
    const out = path.join(OUT, `${job.name}.png`);
    await page.screenshot({ path: out });
    const sz = fs.statSync(out).size;
    if (sz < 1500) status = `suspect-tiny(${sz}b)`;
  } catch (e) { status = 'RENDER-FAIL: ' + String(e.message).slice(0, 100); }
  results.push({ name: job.name, previewStill: job.previewStill ?? false, status, errors: errors.slice(0, 3) });
  await page.close();
}
await browser.close();
let engineOk = 0, previewStillOk = 0, failures = 0;
for (const r of results) {
  const succeeded = r.status === 'ok' || r.status.startsWith('ok ');
  const displayStatus = (succeeded && r.previewStill) ? 'preview-still (engine render disabled)' : r.status;
  const icon = succeeded ? (r.previewStill ? '🖼️ ' : '✅') : r.status.startsWith('SKIPPED') ? '⏭️ ' : '⚠️ ';
  console.log(`${icon} ${r.name.padEnd(12)} ${displayStatus}${r.errors.length ? '  | console: ' + r.errors.join(' ; ') : ''}`);
  if (succeeded && r.previewStill) previewStillOk++;
  else if (succeeded) engineOk++;
  else if (!r.status.startsWith('SKIPPED')) failures++;
}
console.log('⏭️  strudel      skipped (audio — cannot be vision-graded)');
console.log(`\n${engineOk} engine-rendered ok, ${previewStillOk} preview-still (CSS fallback, engine render disabled), ${failures} failed`);
process.exit(0);
