import { describe, it, expect } from 'vitest';
import { mapToVisualParams } from '../../../src/audio/AudioToVisualMapper.js';
import type { AudioFeatures, PitchData, TimbreData } from '../../../src/audio/types.js';

function makeFeatures(overrides: Partial<AudioFeatures> = {}): AudioFeatures {
  return {
    rms: 0.5, energy: 0.5, spectralCentroid: 3000,
    spectralFlatness: 0.3, zcr: 100, mfcc: [1, 2, 3, 4, 5],
    loudness: -10, spectralFlux: 0.2, chroma: new Float32Array(12),
    perceptualSharpness: 0.4, ...overrides
  };
}

function makePitch(overrides: Partial<PitchData> = {}): PitchData {
  return { frequency: 440, clarity: 0.9, midi: 69, noteName: 'A4', ...overrides };
}

function makeTimbre(overrides: Partial<TimbreData> = {}): TimbreData {
  return { brightness: 0.5, roughness: 0.3, warmth: 0.5, noisiness: 0.2, ...overrides };
}

describe('AudioToVisualMapper', () => {
  it('returns VisualMappingParams with all sub-objects', () => {
    const result = mapToVisualParams(makeFeatures(), makePitch(), makeTimbre());
    expect(result.palette.hues).toEqual([0.75, expect.closeTo(1 / 3, 6), 0]);
    expect(result.palette.saturations).toEqual([expect.closeTo(0.66, 6), expect.closeTo(0.72, 6), expect.closeTo(0.72, 6)]);
    expect(result.palette.lightness).toEqual([expect.closeTo(0.35333, 4), expect.closeTo(0.40333, 4), expect.closeTo(0.45333, 4)]);
    expect(result.motion).toEqual({"speed":1,"turbulence":0.2,"rhythm":"smooth"});
    expect(result.form).toEqual({"complexity":0.455,"sharpness":0.7,"scale":0.5});
    expect(result.dynamics).toEqual({ energy: 0.5, envelope: [0.5, 0.5, expect.closeTo(1 / 6, 6)], onsets: [] });
    expect(result.composition).toEqual({"focalWeight":0.35,"balance":0.7625});
  });

  it('pitch maps to chromatic-circle hues via pitch class', () => {
    // 440Hz = A4 → pitch class 9 → hue 270° → normalized 0.75
    const result = mapToVisualParams(makeFeatures(), makePitch({ frequency: 440, midi: 69 }));
    expect(result.palette.hues[0]).toBeCloseTo(270 / 360, 1);
  });

  it('low C maps to red hue (pitch class 0 → 0°)', () => {
    // 130Hz ≈ C3 → pitch class 0 → hue 0°
    const result = mapToVisualParams(makeFeatures(), makePitch({ frequency: 130, midi: 48 }));
    expect(result.palette.hues[0]).toBeCloseTo(0, 1);
  });

  it('high energy maps to high dynamics.energy', () => {
    const result = mapToVisualParams(makeFeatures({ rms: 0.9, energy: 0.9 }), makePitch(), makeTimbre());
    expect(result.dynamics.energy).toBeGreaterThan(0.7);
  });

  it('high spectral flux maps to high turbulence', () => {
    const result = mapToVisualParams(makeFeatures({ spectralFlux: 0.9 }), makePitch(), makeTimbre());
    expect(result.motion.turbulence).toBeGreaterThan(0.5);
  });

  it('high spectral flatness maps to smooth form', () => {
    const result = mapToVisualParams(makeFeatures({ spectralFlatness: 0.9 }), makePitch(), makeTimbre());
    expect(result.form.sharpness).toBeLessThan(0.5); // flat = smooth
  });

  it('all outputs are clamped to [0, 1]', () => {
    const extreme = makeFeatures({ rms: 10, energy: 10, spectralCentroid: 50000, spectralFlatness: 10, zcr: 100000, loudness: 100, spectralFlux: 10, perceptualSharpness: 10 });
    const result = mapToVisualParams(extreme, makePitch({ frequency: 20000 }), makeTimbre({ brightness: 10, roughness: 10, warmth: 10, noisiness: 10 }));
    // Check numeric values in range
    const checkRange = (v: number) => { expect(v).toBeGreaterThanOrEqual(0); expect(v).toBeLessThanOrEqual(1); };
    checkRange(result.motion.speed);
    checkRange(result.motion.turbulence);
    checkRange(result.form.complexity);
    checkRange(result.form.sharpness);
    checkRange(result.form.scale);
    checkRange(result.dynamics.energy);
    checkRange(result.composition.focalWeight);
    checkRange(result.composition.balance);
  });

  it('null pitch produces sensible defaults', () => {
    const result = mapToVisualParams(makeFeatures(), null, makeTimbre());

    expect(result.palette.hues?.length).toBeGreaterThan(0);
  });

  it('rhythm is one of smooth, pulsing, chaotic', () => {
    const result = mapToVisualParams(makeFeatures(), makePitch(), makeTimbre());
    expect(['smooth', 'pulsing', 'chaotic']).toContain(result.motion.rhythm);
  });
});

it('preserves supported tempo evidence and omits it on silence', () => {
  const rms = Array.from({ length: 500 }, (_, i) => i % 40 === 0 ? 1 : 0);
  const result = mapToVisualParams(makeFeatures(), null, makeTimbre(), rms);
  expect(result.composition.tempo).toMatchObject({ bpm: 150, confidence: 1 });
  expect(mapToVisualParams(makeFeatures(), null, makeTimbre(), rms.map(() => 0)).composition.tempo).toBeUndefined();
});
