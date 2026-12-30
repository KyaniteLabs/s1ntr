import { afterEach, describe, expect, it } from 'vitest';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { CodeValidator } from '../../../src/core/CodeValidator.js';
import { certifyStickerEdition, runThreeBatteryQa, type StickerEditionInput } from '../../../src/kiln/StickerPrepress.js';
import { createKilnRequestHandler } from '../../../src/kiln/KilnStoreServer.js';
import { inlineVendorAssets } from '../../../src/utils/vendorAssets.js';
import { QualityArchive } from '../../../src/learning/QualityArchive.js';

const tempDirs: string[] = [];

function makeTempDir(prefix: string): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), prefix));
  tempDirs.push(dir);
  return dir;
}

afterEach(() => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop();
    if (dir) fs.rmSync(dir, { recursive: true, force: true });
  }
});

const SAMPLE_EDITION: StickerEditionInput = {
  sku: 'K1LN-PERF-01',
  slug: 'perf-kiln',
  title: 'Perf Kiln',
  titleEs: 'Horno Perf',
  medium: 'svg',
  prompt: 'Geometric ceramic emblem with rounded die-cut margin',
  sourceCode: 'const r = 64;',
  previewSvg: '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 240 240"><rect x="18" y="18" width="204" height="204" rx="44" fill="#fbf7f0" stroke="#1b1815" stroke-width="5"/><circle cx="120" cy="120" r="64" fill="#c44a27"/></svg>',
  seedIds: ['dopamine-depot:perf-01'],
  originModel: 'test-model',
  finishOptions: ['holographic', 'matte'],
  singlePriceCents: 500,
  physics: { width: 1024, height: 1024, dpi: 300, bleedMm: 3.175, activeRatio: 0.42, borderInkRatio: 0.08, pageErrors: [] },
};

describe('hot-path caching invariants', () => {
  it('dispatches --version and --help in-process identically via fastCli', async () => {
    const fastCliUrl = pathToFileURL(path.resolve('bin/lib/fastCli.mjs')).href;
    const { dispatchFastCli } = await import(fastCliUrl);
    const out: string[] = [];
    const io = { write: (chunk: string) => { out.push(chunk); } };
    expect(dispatchFastCli(['--version'], io)).toBe(true);
    expect(out.join('')).toBe(`Sinter v${JSON.parse(fs.readFileSync('package.json', 'utf8')).version}\n`);
    out.length = 0;
    expect(dispatchFastCli(['--help'], io)).toBe(true);
    expect(out.join('')).toContain('S1NTR: a tool for coding art.');
    expect(dispatchFastCli(['generate', 'waves'], io)).toBe(false);
  });

  it('returns isolated clones from CodeValidator cache', () => {
    const badHtml = '<html><body><script>eval("x")</script></body></html>';
    const first = CodeValidator.validate(badHtml, 'html');
    expect(first.valid).toBe(false);
    const origCount = first.errors.length;
    first.errors.push('MUTATED_BY_CALLER');
    const second = CodeValidator.validate(badHtml, 'html');
    expect(second.valid).toBe(false);
    expect(second.errors).toHaveLength(origCount);
    expect(second.errors).not.toContain('MUTATED_BY_CALLER');
  });

  it('returns isolated clones from StickerPrepress caches and matches QA', () => {
    const first = certifyStickerEdition(SAMPLE_EDITION);
    const qa = runThreeBatteryQa(SAMPLE_EDITION);
    expect(first.cert.approved).toBe(true);
    expect(qa.approved).toBe(true);
    first.cert.errors.push('MUTATED_ERROR');
    const second = certifyStickerEdition(SAMPLE_EDITION);
    expect(second.cert.errors).toEqual([]);
  });

  it('replays pinned runtime digests on inlineVendorAssets cache hits', async () => {
    const html = '<!doctype html><html><head><script src="/vendor/p5/1.9.0/p5.min.js"></script></head><body><script>function setup(){createCanvas(4,4);}</script></body></html>';
    const d1: string[] = [];
    const d2: string[] = [];
    const out1 = await inlineVendorAssets(html, (digest) => d1.push(digest));
    const out2 = await inlineVendorAssets(html, (digest) => d2.push(digest));
    expect(out1).toBe(out2);
    expect(d1).toHaveLength(1);
    expect(d2).toEqual(d1);
    const plain = '<!doctype html><html><body>no vendor</body></html>';
    expect(await inlineVendorAssets(plain)).toBe(plain);
  });

  it('serves cached immutable buffers from KilnStoreServer', async () => {
    const edition = certifyStickerEdition(SAMPLE_EDITION);
    const handler = createKilnRequestHandler({ editions: [edition], printAssetsReady: false });
    const call = async (url: string) => {
      let body = Buffer.alloc(0);
      let status = 0;
      const res = {
        statusCode: 0,
        writeHead(code: number) { status = code; return this; },
        setHeader() {},
        getHeader() { return undefined; },
        end(chunk?: string | Buffer) { body = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk ?? ''); },
      };
      await handler({ method: 'GET', url, headers: { host: 'k1ln.dev' } } as never, res as never);
      return { status, body: body.toString('utf8') };
    };
    const r1 = await call('/api/catalog');
    const r2 = await call('/api/catalog');
    expect(r1.status).toBe(200);
    expect(r2.body).toBe(r1.body);
    const s1 = await call('/.well-known/search?q=perf');
    expect(s1.status).toBe(200);
    expect(s1.body).toContain('K1LN-PERF-01');
  });

  it('invalidates archiveStore and QualityArchive caches when disk state changes', async () => {
    const dir = makeTempDir('s1ntr-perf-arch-');
    const archPath = path.join(dir, 'quality_archive.json');
    const writeArchive = (id: string, score: number) => {
      fs.writeFileSync(archPath, JSON.stringify({
        archives: { p5: [{ id, domain: 'p5', prompt: 'test', output: '// ok', qualityScore: score, createdAt: '2026-12-24T00:00:00.000Z', metadata: { tag: 'v1' } }] },
        lastUpdated: '2026-12-24T00:00:00.000Z',
      }));
    };
    writeArchive('a-1', 0.8);
    const { createArchiveStore } = await import(pathToFileURL(path.resolve('gui/archiveStore.js')).href);
    const store = createArchiveStore(archPath);
    expect(store.findById('a-1')?.qualityScore).toBe(0.8);
    const qa = new QualityArchive({ path: archPath });
    await qa.load();
    const q1 = qa.query('p5', { limit: 5 });
    expect(q1[0]?.id).toBe('a-1');
    q1[0].metadata.tag = 'mutated';
    expect(qa.query('p5', { limit: 5 })[0]?.metadata.tag).toBe('v1');
    // Bump file content and size/mtime to confirm immediate invalidation.
    writeArchive('a-2-updated', 0.95);
    const future = new Date(Date.now() + 2000);
    fs.utimesSync(archPath, future, future);
    expect(store.findById('a-2-updated')?.qualityScore).toBe(0.95);
    expect(store.findById('a-1')).toBeNull();
    store.close();
  });

  it('keeps bin/sinter --version output exact', () => {
    const tempHome = makeTempDir('s1ntr-perf-home-');
    const out = execFileSync(process.execPath, ['bin/sinter', '--version'], {
      encoding: 'utf8',
      env: { ...process.env, HOME: tempHome, SINTER_CONFIG: path.join(tempHome, 'sinter.json') },
    });
    expect(out).toBe(`Sinter v${JSON.parse(fs.readFileSync('package.json', 'utf8')).version}\n`);
  });
});
