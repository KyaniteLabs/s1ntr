import { describe, it, expect, afterEach } from 'vitest';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import sharp from 'sharp';
import {
  analyzePixelsForIntricacy,
  decodePngSync,
  formatRenderedIntricacyFacts,
  measureRenderedIntricacy,
  measureRenderedIntricacySyncFromFiles,
  renderedIntricacyProblem,
} from '../../../src/render/RenderedIntricacy.js';
import { buildRevisionPrompt } from '../../../src/generators/revision/RevisionBrief.js';
import { smokeFrameProblem } from '../../../src/runtime-core/SmokeFrameCheck.js';

const tmpDirs: string[] = [];
afterEach(() => {
  for (const d of tmpDirs.splice(0)) rmSync(d, { recursive: true, force: true });
});

async function makeBarrenPng(w: number, h: number, value: number): Promise<Buffer> {
  const raw = Buffer.alloc(w * h * 4);
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const idx = (y * w + x) * 4;
      const inTinyDot = x >= 2 && x <= 14 && y >= 2 && y <= 14;
      const v = inTinyDot ? 220 : value;
      raw[idx] = v;
      raw[idx + 1] = v;
      raw[idx + 2] = v;
      raw[idx + 3] = 255;
    }
  }
  return sharp(raw, { raw: { width: w, height: h, channels: 4 } }).png().toBuffer();
}

async function makeRichPng(w: number, h: number, shift: number): Promise<Buffer> {
  const raw = Buffer.alloc(w * h * 4);
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const idx = (y * w + x) * 4;
      const band = ((x + shift) % 32) < 6;
      const wave = Math.sin((x + shift) * 0.07) * 0.5 + Math.cos(y * 0.09) * 0.5;
      const base = Math.round(90 + wave * 70);
      raw[idx] = band ? 230 : Math.max(0, Math.min(255, base + 40));
      raw[idx + 1] = band ? 70 : Math.max(0, Math.min(255, base + 10));
      raw[idx + 2] = band ? 40 : Math.max(0, Math.min(255, 220 - base));
      raw[idx + 3] = 255;
    }
  }
  return sharp(raw, { raw: { width: w, height: h, channels: 4 } }).png().toBuffer();
}

describe('RenderedIntricacy', () => {
  it('decodes valid 8-bit PNGs synchronously and rejects invalid stubs safely', async () => {
    const rich = await makeRichPng(64, 64, 0);
    const decoded = decodePngSync(rich);
    expect(decoded?.width).toBe(64);
    expect(decoded?.height).toBe(64);
    expect(decoded?.data.length).toBe(64 * 64 * 4);
    expect(decodePngSync(Buffer.from('png'))).toBeNull();
    expect(decodePngSync(Buffer.alloc(0))).toBeNull();
  });

  it('distinguishes barren 240+ frames from rich evolving frames and flags barren cinema frames in SmokeFrameCheck', async () => {
    const barren = await makeBarrenPng(320, 240, 24);
    const richA = await makeRichPng(320, 240, 0);
    const richB = await makeRichPng(320, 240, 48);

    const barrenMeasure = (await measureRenderedIntricacy(barren, barren))!;
    expect(barrenMeasure.tonalBandCount).toBe(1);
    expect(barrenMeasure.fineEdgeDensity).toBeLessThan(0.004);
    expect(renderedIntricacyProblem('cinema', barrenMeasure)).toMatch(/visually barren/);

    const staticRich = (await measureRenderedIntricacy(richA, richA))!;
    expect(staticRich.intricacyScore).toBeGreaterThan(0.6);
    expect(staticRich.tonalBandCount).toBeGreaterThanOrEqual(4);
    expect(renderedIntricacyProblem('cinema', staticRich)).toMatch(/barely moves structurally/);

    const movingRich = (await measureRenderedIntricacy(richA, richB))!;
    expect(movingRich.temporalStructuralDelta!).toBeGreaterThan(0.002);
    expect(renderedIntricacyProblem('cinema', movingRich)).toBeNull();

    // Small 64x64 synthetic frames are never flagged as barren
    const tinyBarren = analyzePixelsForIntricacy(decodePngSync(await makeBarrenPng(64, 64, 24))!);
    expect(renderedIntricacyProblem('cinema', tinyBarren)).toBeNull();

    // SmokeFrameCheck catches cinema static frames and leaves rich moving frames clean
    expect(await smokeFrameProblem('cinema', {
      screenshot: { buffer: richA, width: 320, height: 240, success: true },
      lateScreenshot: { buffer: richA, width: 320, height: 240, success: true },
    })).toMatch(/static/);
    expect(await smokeFrameProblem('cinema', {
      screenshot: { buffer: richA, width: 320, height: 240, success: true },
      lateScreenshot: { buffer: richB, width: 320, height: 240, success: true },
    })).toBeNull();
  });

  it('injects measured rendered frame intricacy facts into RevisionBrief when real PNG frames exist on disk', async () => {
    const dir = mkdtempSync(path.join(os.tmpdir(), 'ri-rev-'));
    tmpDirs.push(dir);
    const early = path.join(dir, 'early-frame.png');
    const late = path.join(dir, 'late-frame.png');
    writeFileSync(early, await makeRichPng(128, 128, 0));
    writeFileSync(late, await makeRichPng(128, 128, 32));

    const m = measureRenderedIntricacySyncFromFiles([early, late])!;
    expect(formatRenderedIntricacyFacts(m, 'p5')).toContain('edge detail');
    expect(measureRenderedIntricacySyncFromFiles([path.join(dir, 'missing.png')])).toBeNull();

    const revPrompt = buildRevisionPrompt({
      request: 'Layered study',
      loop: 2,
      of: 3,
      priorSource: 'function setup(){createCanvas(800,600)}',
      priorScore: 0.65,
      critique: 'Too thin in the mid-layer.',
      rejectionReasons: [],
      frames: [early, late],
    });
    expect(revPrompt).toContain('MEASURED RENDERED FRAME INTRICACY:');
    expect(revPrompt).toContain('early->late block shift');
  });
});
