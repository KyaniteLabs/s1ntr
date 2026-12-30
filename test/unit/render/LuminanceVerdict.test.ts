import { describe, expect, it } from 'vitest';
import {
  DARK_LUMINANCE_THRESHOLD,
  WASHOUT_MEAN_LUMINANCE,
  SPARSE_DIM_MAX_MEAN_LUMINANCE,
  SPARSE_DIM_MIN_DARK_FRACTION,
  SPARSE_DIM_MAX_BRIGHT_FRACTION,
  GLOOM_MAX_MEAN_LUMINANCE,
  GLOOM_MIN_DARK_FRACTION,
  GLOOM_MAX_BRIGHT_FRACTION,
  luminanceFromRgb8,
  verdictFromMeasure,
} from '../../../src/render/LuminanceVerdict.js';
// @ts-expect-error — plain .mjs helper shared with scripts/quality/measure-domain-luminance.mjs
import { summarizeDomainAndSeatLuminance } from '../../../scripts/quality/measure-domain-luminance.mjs';

const measure = (
  meanLuminance: number,
  brightnessStd: number,
  brightFraction = 0.3,
  darkFraction = 0.1,
) => ({
  meanLuminance,
  brightFraction,
  darkFraction,
  brightnessStd,
});

describe('LuminanceVerdict', () => {
  it('uses the F19 labeled fixtures for structure-aware washout and darkness', () => {
    expect(verdictFromMeasure(measure(0.8296, 8.7951))).toBe('washout'); // hydra fog
    expect(verdictFromMeasure(measure(0.9386, 9.4877))).toBe('washout'); // three blank-pink
    expect(verdictFromMeasure(measure(0.831, 20.4243))).toBe('ok'); // pastel flower field A
    expect(verdictFromMeasure(measure(0.8173, 18.4812))).toBe('ok'); // pastel flower field B
    expect(verdictFromMeasure(measure(0.0654, 11.3449, 0.0))).toBe('ok'); // glowing-pond nocturne
    expect(verdictFromMeasure(measure(0.03, 0.5, 0.0))).toBe('too-dark'); // dead black render
  });

  it('flags structureless full-bright fog even below the washout luminance bar (2026-06-11 addendum, n=39+probe)', () => {
    expect(verdictFromMeasure(measure(0.5132, 7.363, 1.0))).toBe('washout'); // hydra fog, q0.65
    expect(verdictFromMeasure(measure(0.7, 7.9085, 1.0))).toBe('washout'); // hydra fog, q0.65
    expect(verdictFromMeasure(measure(0.731, 4.76, 1.0))).toBe('washout'); // live hydra probe (ferrofluid chapel)
    expect(verdictFromMeasure(measure(0.7472, 12.422, 1.0))).toBe('ok'); // vivid hydra marble, q0.85
    expect(verdictFromMeasure(measure(0.7415, 11.1868, 0.9988))).toBe('ok'); // three lanterns, q0.95 — nearest good work
    expect(verdictFromMeasure({ meanLuminance: 0.7, brightFraction: 1.0, darkFraction: 0 })).toBe('ok'); // no std measured → conservative
  });

  it('does not flag a solid flat panel (designed card on a dark page) as clipped', () => {
    expect(verdictFromMeasure({
      meanLuminance: 0.4,
      brightFraction: 0.34,
      darkFraction: 0.65,
      brightnessStd: 121,
      clippedHighlightFraction: 0.34,
      clippedBoundsFill: 0.95,
    })).toBe('ok');
    expect(verdictFromMeasure({
      meanLuminance: 0.4,
      brightFraction: 0.34,
      darkFraction: 0.65,
      brightnessStd: 121,
      clippedHighlightFraction: 0.34,
      clippedBoundsFill: 0.77,
    })).toBe('highlight-clipped');
  });

  it('flags concentrated clipped highlights in an otherwise dark structured frame', () => {
    expect(verdictFromMeasure({
      meanLuminance: 0.47,
      brightFraction: 0.39,
      darkFraction: 0.14,
      brightnessStd: 86,
      clippedHighlightFraction: 0.18,
    })).toBe('highlight-clipped');

    expect(verdictFromMeasure({
      meanLuminance: 0.83,
      brightFraction: 0.92,
      darkFraction: 0,
      brightnessStd: 20,
      clippedHighlightFraction: 0.18,
    })).toBe('ok');
  });

  it('keeps threshold names and the luminance formula stable for callers', () => {
    expect(WASHOUT_MEAN_LUMINANCE).toBe(0.8);
    expect(DARK_LUMINANCE_THRESHOLD).toBe(0.12);
    expect(luminanceFromRgb8(255, 255, 255)).toBe(1);
    expect(luminanceFromRgb8(0, 0, 0)).toBe(0);
  });

  it('flags mid-grey mud only when opted in (2026-06-12 fog-audit calibration)', () => {
    // Flat-slate three (thr_d6022aa7): lum 0.483, std 9.1, brightF 0.006, darkF ~0.
    expect(verdictFromMeasure(measure(0.483, 9.1, 0.006, 0.0), { lowContrast: true })).toBe('low-contrast');
    // Same frame without the option: existing callers keep their behavior.
    expect(verdictFromMeasure(measure(0.483, 9.1, 0.006, 0.0))).toBe('ok');
    // Kinetic borderline (kin_c00f7cca, std 14.8): above MUD_MAX_STD, stays ok.
    expect(verdictFromMeasure(measure(0.424, 14.8, 0.022, 0.0), { lowContrast: true })).toBe('ok');
    // Deep dark gloom (p5_62dfe69d): caught by #1852 gloom floor, never mud.
    expect(verdictFromMeasure(measure(0.06, 13.4, 0.001, 0.85), { lowContrast: true })).toBe('too-dark');
    // Hydra fog keeps its washout verdict — fog precedence over mud.
    expect(verdictFromMeasure(measure(0.7, 7.9, 1.0, 0.0), { lowContrast: true })).toBe('washout');
    // Known blind band stays blind: full-bright with std between FOG_MAX_STD
    // and MUD_MAX_STD (hyd_70f3789c measured 10.9) — the nearest GOOD work
    // (three lanterns) measures std 11.19, so neither rule may claim it.
    expect(verdictFromMeasure(measure(0.717, 10.9, 1.0, 0.0), { lowContrast: true })).toBe('ok');
    // Flat-shaded meadow (thr_61079820, std 28.1): healthy spread, stays ok.
    expect(verdictFromMeasure(measure(0.63, 28.1, 0.905, 0.0), { lowContrast: true })).toBe('ok');
    // No measured std: conservative, stays ok even when opted in.
    expect(verdictFromMeasure({ meanLuminance: 0.48, brightFraction: 0.01, darkFraction: 0 }, { lowContrast: true })).toBe('ok');
  });

  it('flags dim-sparse frames even when std is inflated by a few dim points (W6c)', () => {
    // Beauty-campaign run1: mean ~0.022, std ~7.4 (escapes classic too-dark), darkF ~0.997, brightF ~0.0005
    expect(verdictFromMeasure({
      meanLuminance: 0.0219,
      brightFraction: 0.0005,
      darkFraction: 0.9975,
      brightnessStd: 7.37,
    })).toBe('too-dark');
    // Campaign run3: mean ~0.021, std ~5.45, darkF ~0.992, brightF 0
    expect(verdictFromMeasure({
      meanLuminance: 0.0209,
      brightFraction: 0,
      darkFraction: 0.9919,
      brightnessStd: 5.45,
    })).toBe('too-dark');
    // Campaign run2 luminous bokeh: <=0.085 mean, >=0.85 dark, <0.005 bright — now caught by #1852 gloom rule.
    expect(verdictFromMeasure({
      meanLuminance: 0.0444,
      brightFraction: 0.0035,
      darkFraction: 0.9753,
      brightnessStd: 13.56,
    })).toBe('too-dark');
    // Dim frame without real bright accents (>=85% dark, <0.5% bright) — caught by #1852 gloom rule.
    expect(verdictFromMeasure({
      meanLuminance: 0.06,
      brightFraction: 0.001,
      darkFraction: 0.85,
      brightnessStd: 13.4,
    })).toBe('too-dark');
  });

  it('closes the std >= 5 dark-gloom gap while preserving dark-lit neon accents (#1852)', () => {
    expect(GLOOM_MAX_MEAN_LUMINANCE).toBe(0.085);
    expect(GLOOM_MIN_DARK_FRACTION).toBe(0.85);
    expect(GLOOM_MAX_BRIGHT_FRACTION).toBe(0.005);

    // Dim SDF pillars: high std from faint silhouettes, almost no bright pixels.
    expect(verdictFromMeasure({
      meanLuminance: 0.07,
      darkFraction: 0.90,
      brightFraction: 0.002,
      brightnessStd: 13.5,
    })).toBe('too-dark');

    // Dark-lit neon traces: same mean/dark range, but real bright accents (>= 0.005).
    expect(verdictFromMeasure({
      meanLuminance: 0.07,
      darkFraction: 0.88,
      brightFraction: 0.015,
      brightnessStd: 22,
    })).toBe('ok');
  });

  it('groups luminance entries by domain and seat and ignores empty/invalid inputs', () => {
    expect(summarizeDomainAndSeatLuminance(null)).toEqual({ total: 0, byDomain: {}, bySeat: {} });
    expect(summarizeDomainAndSeatLuminance([])).toEqual({ total: 0, byDomain: {}, bySeat: {} });

    const summary = summarizeDomainAndSeatLuminance([
      { domain: 'glsl', seat: 'kimi-k3', meanLuminance: 0.07, darkFraction: 0.90, brightFraction: 0.002, verdict: 'too-dark' },
      { domain: 'glsl', seat: 'gemini-3.6', meanLuminance: 0.35, darkFraction: 0.20, brightFraction: 0.12, verdict: 'ok' },
      { domain: 'p5', seat: 'kimi-k3', meanLuminance: 0.50, darkFraction: 0.10, brightFraction: 0.40, verdict: 'ok' },
      { domain: 'glsl', seat: 'kimi-k3', meanLuminance: Number.NaN, darkFraction: 0.5, brightFraction: 0.1, verdict: 'ok' },
      null,
      { domain: 'broken', meanLuminance: 'bad', darkFraction: 0.2, brightFraction: 0.1 },
    ]);

    expect(summary.total).toBe(3);
    expect(summary.byDomain.glsl).toEqual({
      count: 2,
      tooDarkCount: 1,
      tooDarkRate: 0.5,
      avgMeanLuminance: 0.21,
      avgDarkFraction: 0.55,
      avgBrightFraction: 0.061,
    });
    expect(summary.byDomain.p5).toEqual({
      count: 1,
      tooDarkCount: 0,
      tooDarkRate: 0,
      avgMeanLuminance: 0.5,
      avgDarkFraction: 0.1,
      avgBrightFraction: 0.4,
    });
    expect(summary.bySeat['kimi-k3']).toEqual({
      count: 2,
      tooDarkCount: 1,
      tooDarkRate: 0.5,
      avgMeanLuminance: expect.closeTo(0.285, 6),
      avgDarkFraction: 0.5,
      avgBrightFraction: expect.closeTo(0.201, 6),
    });
    expect(summary.bySeat['gemini-3.6']).toEqual({
      count: 1,
      tooDarkCount: 0,
      tooDarkRate: 0,
      avgMeanLuminance: 0.35,
      avgDarkFraction: 0.2,
      avgBrightFraction: 0.12,
    });
  });

  it('keeps sparse-dim thresholds stable for callers', () => {
    expect(SPARSE_DIM_MAX_MEAN_LUMINANCE).toBe(0.035);
    expect(SPARSE_DIM_MIN_DARK_FRACTION).toBe(0.98);
    expect(SPARSE_DIM_MAX_BRIGHT_FRACTION).toBe(0.005);
  });
});
