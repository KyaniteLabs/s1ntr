import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { decodeImagePixels } from '../../../src/render/DecodedImageVisibility.js';
import {
  measureValueStructure,
  OVERMIXED_SCORE_CAP,
  overmixedRepairAdvice,
  valueStructureSummary,
} from '../../../src/render/ValueStructure.js';

const fixture = async (name: string) => measureValueStructure(
  await decodeImagePixels(readFileSync(new URL(`../../fixtures/mud-camo/${name}.png`, import.meta.url))),
);

const overrideFixture = async (name: string) => measureValueStructure(
  await decodeImagePixels(readFileSync(new URL(`../../fixtures/overrides/${name}.png`, import.meta.url))),
);

function solid(w: number, h: number, rgb: [number, number, number], accent?: [number, number, number]) {
  const data = new Uint8Array(w * h * 4);
  for (let p = 0; p < w * h; p++) {
    const c = accent && p % 7 === 0 ? accent : rgb;
    data.set([c[0], c[1], c[2], 255], p * 4);
  }
  return { width: w, height: h, data };
}

describe('ValueStructure (overmixed / lost value structure)', () => {
  it('flags thumbed-down mud camo frames from real wall posters', async () => {
    const d0 = await fixture('down0');
    const d1 = await fixture('down1');
    expect(d0?.overmixed).toBe(true);
    expect(d0?.muddyFrame).toBe(true);
    expect(d0?.accentShare).toBe(0);
    expect(d0?.localContrast).toBeCloseTo(0.0188, 3);
    expect(d1?.overmixed).toBe(true);
    expect(d1?.muddyFrame).toBe(true);
    expect(d1?.meanChroma).toBeCloseTo(0.017, 2);
  });

  it('passes a thumbed-up frame with muddyFrame false and saturated contrast metrics', async () => {
    const u0 = await fixture('up0');
    expect(u0?.overmixed).toBe(false);
    expect(u0?.muddyFrame).toBe(false);
    expect(u0?.lumaSpread).toBeCloseTo(0.62, 2);
    expect(u0?.meanChroma).toBeCloseTo(0.104, 2);
  });

  it('flags low-contrast non-olive hydra feedback mud frames via muddyFrame', async () => {
    const late = await overrideFixture('hydra-feedback-high-r2-r1.late');
    expect(late?.overmixed).toBe(false);
    expect(late?.muddyFrame).toBe(true);
    expect(late?.lumaSpread).toBeCloseTo(0.164, 2);
    expect(late?.meanChroma).toBeCloseTo(0.018, 2);
    expect(late?.localContrast).toBeCloseTo(0.0027, 3);
  });

  it('is palette-agnostic about muted work that keeps a real light', () => {
    // dull olive field with a true bright accent: a deliberate value plan
    const m = measureValueStructure(solid(32, 32, [60, 70, 50], [250, 245, 220]));
    expect(m?.lightP98).toBeGreaterThan(0.8);
    expect(m?.overmixed).toBe(false);
    expect(m?.muddyFrame).toBe(false);
  });

  it('keeps a dark scene lit by a thin bright line: a real light under 2% of the frame is not mud (trace-router, mainframe-boot)', () => {
    // 1 pixel in 250 (0.4%) is a near-white accent on a dark green-teal field; p98 stays dark, but the light is real
    const w = 50; const h = 50; const data = new Uint8Array(w * h * 4);
    for (let p = 0; p < w * h; p++) data.set(p % 250 === 0 ? [235, 255, 245, 255] : [16, 55, 47, 255], p * 4);
    const m = measureValueStructure({ width: w, height: h, data });
    expect(m?.lightP98).toBeLessThan(0.8);
    expect(m?.accentShare).toBeCloseTo(0.004, 3);
    expect(m?.overmixed).toBe(false);
    expect(m?.muddyFrame).toBe(false);
  });

  it('still flags the same dark field with no accent at all', () => {
    const m = measureValueStructure(solid(50, 50, [16, 55, 47]));
    expect(m?.overmixed).toBe(true);
    expect(m?.muddyFrame).toBe(true);
    expect(m?.lumaSpread).toBe(0);
    expect(m?.localContrast).toBe(0);
  });

  it('returns undefined for empty or truncated pixel buffers', () => {
    expect(measureValueStructure({ width: 0, height: 0, data: new Uint8Array(0) })).toBeUndefined();
    expect(measureValueStructure({ width: 4, height: 4, data: new Uint8Array(4) })).toBeUndefined();
  });

  it('does not flag a clean saturated frame or a muddy hue outside the band, while flagging achromatic mid-grey collapse', () => {
    const kaleid = measureValueStructure(solid(32, 32, [20, 20, 40], [255, 30, 30]));
    expect(kaleid?.overmixed).toBe(false);
    expect(kaleid?.muddyFrame).toBe(false);
    expect(measureValueStructure(solid(32, 32, [70, 40, 60]))?.overmixed).toBe(false);
    const grey = measureValueStructure(solid(32, 32, [110, 110, 112]));
    expect(grey?.overmixed).toBe(true);
    expect(grey?.muddyFrame).toBe(true);
  });

  it('names the collapse and the mechanism fix in painter language and summarizes new OKLab metrics', () => {
    const sample = {
      lightP98: 0.5,
      lightP02: 0.2,
      lumaSpread: 0.16,
      chromaP95: 0.08,
      meanChroma: 0.03,
      localContrast: 0.01,
      muddyHueShare: 0.9,
      accentShare: 0,
      overmixed: true,
      muddyFrame: true,
    };
    const summary = valueStructureSummary(sample);
    expect(summary).toBe('lightP98=0.50, lumaSpread=0.16, meanChroma=0.03, chromaP95=0.08, localContrast=0.01, muddyHue=0.90, muddy-frame');
    const cleanSummary = valueStructureSummary({ ...sample, overmixed: false, muddyFrame: false });
    expect(cleanSummary).toBe('lightP98=0.50, lumaSpread=0.16, meanChroma=0.03, chromaP95=0.08, localContrast=0.01, muddyHue=0.90');
    const advice = overmixedRepairAdvice(sample);
    expect(advice.issue).toMatch(/Overmixed \/ lost value structure/);
    expect(advice.fix).toMatch(/blend\/modulate\/feedback average toward grey/);
    expect(OVERMIXED_SCORE_CAP).toBeLessThan(0.3);
  });
});
