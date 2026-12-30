import { createHash } from 'node:crypto';
import { existsSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { describe, expect, it } from 'vitest';

// Legal C1: every copyleft bundle in vendor/ ships with its corresponding
// source in the npm package, and a directions file sits beside the object file.

type Asset = { id: string; file: string; license: string; source?: string };
type Source = { archive: string; assets: string[]; repository: string; ref: string; sha256: string; bytes: number };

const read = (path: string) => readFileSync(path, 'utf8');
const assets = (JSON.parse(read('vendor/manifest.json')) as { assets: Asset[] }).assets;
const sources = (JSON.parse(read('vendor/source/SOURCES.json')) as { sources: Source[] }).sources;
const copyleft = assets.filter((asset) => /GPL/.test(asset.license) && !asset.license.includes('(own code)'));

describe('vendored copyleft source offer', () => {
  it('covers hydra-synth, both strudel files and p5', () => {
    expect(copyleft.map((asset) => asset.id).sort()).toEqual(['hydra-synth', 'p5', 'strudel-web', 'strudel-web.clockworker']);
  });

  it('links every copyleft asset to a source archive that lists it', () => {
    for (const asset of copyleft) {
      const entry = sources.find((source) => source.archive === asset.source);
      expect(entry?.assets ?? [], `${asset.id} -> ${asset.source}`).toContain(asset.id);
    }
  });

  it('ships each source archive with the pinned sha256 and size', () => {
    for (const source of sources) {
      const bytes = readFileSync(join('vendor', source.archive));
      expect(createHash('sha256').update(bytes).digest('hex'), source.archive).toBe(source.sha256);
      expect(bytes.length, source.archive).toBe(source.bytes);
      expect(source.ref, source.archive).toMatch(/^[0-9a-f]{40}$/);
      expect(source.archive, 'archive name carries the short commit').toContain(source.ref.slice(0, 7));
    }
  });

  it('puts a SOURCE.md beside each copyleft object file naming its archive and commit', () => {
    for (const asset of copyleft) {
      const directions = join('vendor', dirname(asset.file).split('/').slice(0, 2).join('/'), 'SOURCE.md');
      const text = existsSync(directions) ? read(directions) : '';
      const entry = sources.find((source) => source.archive === asset.source);
      expect(text, directions).toContain(`vendor/${asset.source}`);
      expect(text, directions).toContain(entry?.ref ?? 'missing source entry');
    }
  });

  it('packs vendor/source into the npm tarball while keeping GSAP excluded', () => {
    const files = (JSON.parse(read('package.json')) as { files: string[] }).files;
    expect(files).toContain('vendor');
    expect(files.filter((entry) => entry.startsWith('!vendor'))).toEqual(['!vendor/gsap/**']);
  });
});

describe('served pages expose the source offer (Legal C3)', () => {
  it('keeps the runtime offer table in step with SOURCES.json', async () => {
    const { VENDOR_SOURCE_OFFERS } = await import('../../../src/utils/vendorAssets.js');
    const offers = Object.entries(VENDOR_SOURCE_OFFERS);
    expect(offers.map(([path]) => path).sort()).toEqual(copyleft.filter((a) => a.id !== 'strudel-web.clockworker').map((a) => `/vendor/${a.file}`).sort());
    for (const [path, offer] of offers) {
      const asset = copyleft.find((a) => `/vendor/${a.file}` === path);
      const entry = sources.find((source) => source.archive === asset?.source);
      expect(offer.archive, path).toBe(`/vendor/${asset?.source}`);
      expect(offer.commit, path).toBe(entry?.ref);
      expect(existsSync(offer.directions.slice(1)), offer.directions).toBe(true);
    }
  });

  it('puts the offer right before each copyleft script in a wrapped page', async () => {
    const { HTMLWrapper } = await import('../../../src/utils/htmlWrapper.js');
    const { VENDOR_ASSETS, sourceOfferComment } = await import('../../../src/utils/vendorAssets.js');
    const p5 = HTMLWrapper.wrap('function setup(){createCanvas(100,100)}\nfunction draw(){background(0)}', 'p5');
    const hydra = HTMLWrapper.wrap('osc(10).out()', 'hydra');
    expect(p5).toContain(`${sourceOfferComment(VENDOR_ASSETS.p5)}\n<script src="${VENDOR_ASSETS.p5}"`);
    expect(hydra).toContain(`${sourceOfferComment(VENDOR_ASSETS.hydra)}\n<script src="${VENDOR_ASSETS.hydra}"`);
    expect(sourceOfferComment(VENDOR_ASSETS.hydra)).toContain('/vendor/source/hydra-synth-3dda975.tar.gz');
  });

  it('adds the offer once, however often a page is wrapped', async () => {
    const { withSourceOffers, VENDOR_ASSETS } = await import('../../../src/utils/vendorAssets.js');
    const page = `<script src="${VENDOR_ASSETS.strudel}"></script><script src="${VENDOR_ASSETS.tone}"></script>`;
    const once = withSourceOffers(page);
    expect(withSourceOffers(once)).toBe(once);
    expect(once.split('S1NTR source offer:').length).toBe(2);
  });

  it('keeps the offer and the upstream header when the renderer inlines bundles', async () => {
    const { withSourceOffers, inlineVendorAssets, VENDOR_ASSETS, sourceOfferComment } = await import('../../../src/utils/vendorAssets.js');
    const inlined = await inlineVendorAssets(withSourceOffers(`<script src="${VENDOR_ASSETS.p5}"></script>`));
    expect(inlined).toContain(sourceOfferComment(VENDOR_ASSETS.p5));
    expect(inlined).toContain('/*! p5.js v1.9.0 November 28, 2023 */');
  });
});
