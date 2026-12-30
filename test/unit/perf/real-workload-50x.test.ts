import { createHash } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import sharp from 'sharp';
import { CodeValidator } from '../../../src/core/CodeValidator.js';
import { stripToMarkup, validatorCacheKey, walkMarkup } from '../../../src/core/validators/types.js';
import { analyzeDecodedScreenshot, analyzeScreenshotBuffer, decodeImagePixels, decodeScreenshotFrame } from '../../../src/render/DecodedImageVisibility.js';
import { frameDescriptorText } from '../../../src/render/FrameDescriptor.js';
import { measureFrameCoverage } from '../../../src/render/FrameCoverage.js';
import { measureValueStructure } from '../../../src/render/ValueStructure.js';
import { FileLiminalOperationJournal } from '../../../src/runtime-core/LiminalCommandFilePersistence.js';
import {
  FileLiminalProductCommandStore,
  type LiminalProductProjection,
} from '../../../src/runtime-core/LiminalProductCommandPort.js';
import { smokeFrameProblem } from '../../../src/runtime-core/SmokeFrameCheck.js';
import { inlineVendorAssets, readVendorAsset, readVendorAssetBytes, VENDOR_ASSETS } from '../../../src/utils/vendorAssets.js';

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

describe('real-workload 50x compute and memory optimizations', () => {
  it('externalizes >=16 KiB journal strings as schemaVersion 5 sinter.string-ref.v1 and repairs size-preserving corruption', async () => {
    const dir = makeTempDir('s1ntr-perf-jstr-');
    const file = path.join(dir, 'operation-journal.json');
    const journal = new FileLiminalOperationJournal(file);
    const admission = await journal.begin('create-big', {
      operationId: 'op:big-string',
      lineageId: 'lin:big-string',
      commandDigest: 'a'.repeat(64),
      attemptsConsumed: 0,
    });
    const reservation = await journal.reserveEffect(admission.operationId, 'generation', { prompt: 'big' });
    await journal.startEffect(reservation);
    const bigPlayable = `<!doctype html><html><body>${'x'.repeat(70_000)}</body></html>`;
    const smallSource = 'function setup(){createCanvas(10,10);}';
    const expected = { source: smallSource, playable: bigPlayable, provenance: 'unit-test' };
    await journal.completeEffect(reservation, expected);

    const rawJournal = JSON.parse(fs.readFileSync(file, 'utf8'));
    expect(rawJournal.schemaVersion).toBe(5);
    const storedResult = rawJournal.effects[reservation.effectId].result;
    expect(storedResult.source).toBe(smallSource);
    expect(storedResult.playable.$type).toBe('sinter.string-ref.v1');
    expect(storedResult.playable.length).toBe(Buffer.byteLength(bigPlayable, 'utf8'));
    expect(fs.statSync(file).size).toBeLessThan(8_192);

    // Fresh journal instance replays identical string from content-addressed blob.
    const replayed = await new FileLiminalOperationJournal(file).completedEffect<typeof expected>(admission.operationId, 'generation');
    expect(replayed).toEqual(expected);

    // Corrupting the blob with same-size bytes fails closed on read and is repaired even on the SAME journal instance.
    const blobPath = path.join(`${file}.blobs`, storedResult.playable.sha256);
    const corruptedSameSize = Buffer.alloc(storedResult.playable.length, 0x5a);
    fs.writeFileSync(blobPath, corruptedSameSize);
    await expect(journal.completedEffect(admission.operationId, 'generation'))
      .rejects.toThrow('JOURNAL_BLOB_DIGEST_MISMATCH');

    const admission2 = await journal.begin('create-big-2', {
      operationId: 'op:big-string-2',
      lineageId: 'lin:big-string-2',
      commandDigest: 'b'.repeat(64),
      attemptsConsumed: 0,
    });
    const reservation2 = await journal.reserveEffect(admission2.operationId, 'generation', { prompt: 'big2' });
    await journal.startEffect(reservation2);
    await journal.completeEffect(reservation2, expected);
    expect(await journal.completedEffect<typeof expected>(admission.operationId, 'generation'))
      .toEqual(expected);

    // Invalid string-ref shape fails closed.
    rawJournal.effects[reservation.effectId].result.playable = { $type: 'sinter.string-ref.v1', sha256: 'bad', length: -1 };
    fs.writeFileSync(file, JSON.stringify(rawJournal));
    await expect(new FileLiminalOperationJournal(file).completedEffect(admission.operationId, 'generation'))
      .rejects.toThrow('JOURNAL_BLOB_REFERENCE_INVALID');
  });

  it('writes byte-identical pretty JSON incrementally and re-serializes mutated projection objects', async () => {
    const dir = makeTempDir('s1ntr-perf-store-');
    const file = path.join(dir, 'product-projections.json');
    const store = new FileLiminalProductCommandStore(file);
    const p1: LiminalProductProjection = {
      kind: 'proposal',
      status: 'proposed',
      commandDigest: '1'.repeat(64),
      proposal: {
        schema: 'sinter.liminal-proposal',
        schemaVersion: 1,
        idempotencyKey: 'k1',
        requestedKind: 'generate-candidate',
        briefDigest: '2'.repeat(64),
        authorityDigest: '3'.repeat(64),
      },
    };
    const p2: LiminalProductProjection = {
      kind: 'proposal',
      status: 'proposed',
      commandDigest: '4'.repeat(64),
      proposal: {
        schema: 'sinter.liminal-proposal',
        schemaVersion: 1,
        idempotencyKey: 'k2\n"quoted"',
        briefDigest: '5'.repeat(64),
        authorityDigest: '6'.repeat(64),
      },
    };
    await store.write('key-1', p1);
    await store.write('key-2', p2);
    const diskText = fs.readFileSync(file, 'utf8');
    expect(diskText).toBe(`${JSON.stringify({ 'key-1': p1, 'key-2': p2 }, null, 2)}\n`);
    expect(await new FileLiminalProductCommandStore(file).read('key-2')).toEqual(p2);

    // Mutating the same projection object in place and re-writing must not persist stale JSON.
    const mutable = p1 as { status: string };
    mutable.status = 'completed';
    await store.write('key-1', p1);
    const mutatedDisk = fs.readFileSync(file, 'utf8');
    expect(mutatedDisk).toBe(`${JSON.stringify({ 'key-1': p1, 'key-2': p2 }, null, 2)}\n`);
    expect((await new FileLiminalProductCommandStore(file).read('key-1'))?.status).toBe('completed');
  });

  it('preserves exact pixel metrics and fails cleanly on invalid PNG input without poisoning cache', async () => {
    const fixture = fs.readFileSync(path.resolve('test/fixtures/glitch-alive/feedback-high-r2-r3-early.png'));
    const lateFixture = fs.readFileSync(path.resolve('test/fixtures/glitch-alive/feedback-high-r2-r3-late.png'));

    const bad = await analyzeScreenshotBuffer(Buffer.from('not-a-png'));
    expect(bad.hasVisibleContent).toBe(false);
    expect(bad.reason).toContain('decoded image data unavailable');

    // Malformed PNG passed through decodeScreenshotFrame -> analyzeDecodedScreenshot must not emit unhandledRejection.
    const unhandled: unknown[] = [];
    const onUnhandled = (reason: unknown) => { unhandled.push(reason); };
    process.on('unhandledRejection', onUnhandled);
    try {
      const badBase64 = Buffer.from('not-a-png-either').toString('base64');
      const analyzedBad = await analyzeDecodedScreenshot(decodeScreenshotFrame(badBase64), badBase64);
      await new Promise((resolve) => setImmediate(resolve));
      expect(analyzedBad.hasVisibleContent).toBe(false);
      expect(analyzedBad.reason).toContain('decoded image data unavailable');
      expect(unhandled).toHaveLength(0);
    } finally {
      process.off('unhandledRejection', onUnhandled);
    }

    const px1 = await decodeImagePixels(fixture);
    const px2 = await decodeImagePixels(fixture);
    expect(px2).toEqual(px1);
    expect(px2.data).not.toBe(px1.data);
    const originalFirstByte = px2.data[0];
    px2.data[0] = originalFirstByte ^ 0xff;
    expect((await decodeImagePixels(fixture)).data[0]).toBe(originalFirstByte);

    // decodeScreenshotFrame must return isolated bytes, and mutating input buffer during async decode must not poison cache.
    const frameCopy = await decodeScreenshotFrame(fixture.toString('base64'));
    frameCopy.data[0] = originalFirstByte ^ 0xaa;
    expect((await decodeScreenshotFrame(fixture.toString('base64'))).data[0]).toBe(originalFirstByte);

    const freshPng = await sharp(
      Buffer.from([
        123, 45, 67, 255, 20, 200, 10, 255,
        240, 15, 90, 255, 80, 90, 100, 255,
      ]),
      { raw: { width: 2, height: 2, channels: 4 } },
    ).png().toBuffer();
    const freshSnapshot = Buffer.from(freshPng);
    const inflightDecode = decodeImagePixels(freshPng);
    freshPng.fill(0);
    expect((await inflightDecode).data[0]).toBe(123);
    expect((await decodeImagePixels(freshSnapshot)).data[0]).toBe(123);

    const vs = measureValueStructure(px1);
    expect(vs?.lightP98).toBeCloseTo(0.9399878047423644, 12);
    expect(vs?.lumaSpread).toBeCloseTo(0.5379585598317682, 12);
    expect(vs?.meanChroma).toBeCloseTo(0.19902924411049122, 12);
    expect(vs?.localContrast).toBeCloseTo(0.14139751785257373, 12);
    expect(vs?.accentShare).toBeCloseTo(0.65403125, 12);
    expect(vs?.muddyFrame).toBe(false);

    const fc = measureFrameCoverage(px1);
    expect(fc?.coverageShare).toBeCloseTo(0.974625, 12);
    expect(fc?.backgroundRgb).toEqual([0, 251, 0]);
    expect(fc?.edgeClipped).toBe(true);
    expect(fc?.occupiedQuadrants).toBe(4);

    const desc1 = await frameDescriptorText(fixture);
    const desc2 = await frameDescriptorText(fixture);
    expect(desc2).toBe(desc1);
    expect(createHash('sha256').update(desc1).digest('hex'))
      .toBe('18ca7ee7d06d2c002e9ae3bc94ca5d41827715ab19eeefb3828fdb1a0ca2ce37');

    // Smoke check operates directly on PNG buffers and detects static, too-dark, washout, and temporalDecay.
    expect(await smokeFrameProblem('hydra', {
      screenshot: { success: true, buffer: fixture, width: px1.width, height: px1.height },
      lateScreenshot: { success: true, buffer: lateFixture, width: px1.width, height: px1.height },
    })).toBeNull();
    expect(await smokeFrameProblem('hydra', {
      screenshot: { success: true, buffer: fixture, width: px1.width, height: px1.height },
      lateScreenshot: { success: true, buffer: fixture, width: px1.width, height: px1.height },
    })).toContain('your frame is static');

    // Construct textured dark and washed-out PNGs (non-solid so blank check passes and luminance verdict fires).
    const makeTexturedPng = async (base: number, bump: number) => {
      const w = 32;
      const h = 32;
      const raw = Buffer.alloc(w * h * 4);
      for (let i = 0; i < w * h; i += 1) {
        const v = i % 16 === 0 ? bump : base;
        raw[i * 4] = v;
        raw[i * 4 + 1] = v;
        raw[i * 4 + 2] = v;
        raw[i * 4 + 3] = 255;
      }
      return sharp(raw, { raw: { width: w, height: h, channels: 4 } }).png().toBuffer();
    };
    const darkPng = await makeTexturedPng(4, 18);
    const whitePng = await makeTexturedPng(245, 225);
    expect(await smokeFrameProblem('p5', {
      screenshot: { success: true, buffer: darkPng, width: 32, height: 32 },
    })).toContain('too dark');
    expect(await smokeFrameProblem('p5', {
      screenshot: { success: true, buffer: whitePng, width: 32, height: 32 },
    })).toContain('washed out');
    expect(await smokeFrameProblem('p5', {
      screenshot: { success: true, buffer: fixture, width: px1.width, height: px1.height },
      lateScreenshot: { success: true, buffer: darkPng, width: 32, height: 32 },
    })).toContain('decays into this');
  });

  it('keeps validator HTML walks, security checks, and unified vendorAssets consistent', async () => {
    const html = '<!doctype html><html><head><meta charset="utf-8"><title>t</title></head><body><script>const x = 1;</script><div onclick="alert(1)">hi</div></body></html>';
    const w1 = walkMarkup(html);
    const w2 = walkMarkup(html);
    expect(w2).toBe(w1);
    expect(Object.isFrozen(w1)).toBe(true);
    expect(Object.isFrozen(w1.tags)).toBe(true);
    expect(stripToMarkup(html)).toBe(stripToMarkup(html));
    const res = CodeValidator.validate(html, 'html');
    expect(res.valid).toBe(false);
    expect(res.errors.some(e => e.includes('Event handler attributes'))).toBe(true);

    // validatorCacheKey must never collide between a short sha256:<digest> string and the long payload.
    const longBody = Array.from({ length: 60 }, (_, i) => `const v${i} = ${i};`).join('');
    const longPayload = `<!doctype html><html><head><meta charset="utf-8"><title>L</title></head><body><script>${longBody}</script></body></html>`;
    const spoofedShort = `sha256:${createHash('sha256').update(longPayload).digest('hex')}`;
    expect(validatorCacheKey(spoofedShort, 'html')).not.toBe(validatorCacheKey(longPayload, 'html'));
    const shortRes = CodeValidator.validate(spoofedShort, 'html');
    const longRes = CodeValidator.validate(longPayload, 'html');
    expect(shortRes.valid).toBe(false);
    expect(longRes.valid).toBe(true);

    // Distinct >512-char inputs differing only by lone surrogate vs U+FFFD must not collide in UTF-16LE hash key.
    const prefix520 = 'a'.repeat(520);
    const loneSurrogate = `${prefix520}\uD800`;
    const replacementChar = `${prefix520}\uFFFD`;
    expect(validatorCacheKey(loneSurrogate, 'textgen')).not.toBe(validatorCacheKey(replacementChar, 'textgen'));
    const rSur = CodeValidator.validate(loneSurrogate, 'textgen');
    const rRep = CodeValidator.validate(replacementChar, 'textgen');
    expect(rSur.cleanedCode.charCodeAt(520)).toBe(0xd800);
    expect(rRep.cleanedCode.charCodeAt(520)).toBe(0xfffd);

    const [text, bytes] = await Promise.all([
      readVendorAsset(VENDOR_ASSETS.p5),
      readVendorAssetBytes(VENDOR_ASSETS.p5),
    ]);
    expect(text.length).toBe(bytes.toString('utf8').length);
    const expectedDigest = createHash('sha256').update(bytes).digest('hex');
    const origByte = bytes[0];
    bytes[0] = origByte ^ 0xff;
    expect((await readVendorAssetBytes(VENDOR_ASSETS.p5))[0]).toBe(origByte);
    await expect(readVendorAsset('/vendor/does-not-exist/0.0.0/x.js')).rejects.toThrow('unregistered vendored asset');

    const wrapped = '<!doctype html><html><head><script src="/vendor/p5/1.9.0/p5.min.js"></script></head><body></body></html>';
    const digests: string[] = [];
    const inlined = await inlineVendorAssets(wrapped, (d) => digests.push(d));
    expect(inlined).toContain('<script>');
    expect(digests).toEqual([expectedDigest]);
  });

  it('dispatches local CLI subcommands without loading the monolith barrel or lodash/archiver/sqlite', () => {
    const home = makeTempDir('s1ntr-perf-cli-');
    for (const { args, forbidSqlite } of [
      { args: ['plugins', 'status'], forbidSqlite: true },
      { args: ['entropy'], forbidSqlite: true },
      { args: ['ledger', 'list'], forbidSqlite: false },
    ]) {
      const out = execFileSync('/bin/sh', [
        '-c',
        'exec "$@" 2>&1 >/dev/null',
        '--',
        process.execPath,
        'bin/sinter',
        ...args,
      ], {
        encoding: 'utf8',
        env: { ...process.env, HOME: home, NODE_ENV: 'test', DOTENV_CONFIG_QUIET: 'true', SINTER_TRACE_MODULE_LOADS: '1' },
      });
      const match = /SINTER_TRACE_MODULE_LOADS=(\[.*\])/.exec(out);
      expect(match?.[1] ?? '').toMatch(/^\[.*\]$/);
      const modules = JSON.parse(match![1]) as string[];
      expect(modules.length).toBeLessThan(20);
      expect(modules.some(m => m.includes('lodash') || m.includes('archiver') || m.includes('@babel/') || m.includes('undici'))).toBe(false);
      if (forbidSqlite) expect(modules.some(m => m.includes('better-sqlite3'))).toBe(false);
    }
  });
});
