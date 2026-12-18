import { describe, it, expect } from 'vitest';
import { audioFloorFailure, measureAudio } from '../../../src/render/AudioFloor.js';
import { summarizeAudioCapture } from '../../../src/render/AudioEvidence.js';

const RATE = 44_100;
const seconds = (s: number) => new Float32Array(Math.round(RATE * s));

/** Deterministic pseudo-random, so the noise case never flakes. */
function rng(seed: number) {
  return () => { seed = (seed * 1664525 + 1013904223) >>> 0; return seed / 2 ** 32; };
}

function chord(): Float32Array {
  const x = seconds(3);
  for (let i = 0; i < x.length; i++) {
    const t = i / RATE;
    const beat = Math.exp(-((t * 2) % 1) * 4); // a pulse every half second
    x[i] = 0.25 * beat * (Math.sin(2 * Math.PI * 220 * t) + Math.sin(2 * Math.PI * 277.2 * t) + Math.sin(2 * Math.PI * 329.6 * t));
  }
  return x;
}

function whiteNoise(): Float32Array {
  const x = seconds(3);
  const r = rng(7);
  for (let i = 0; i < x.length; i++) x[i] = (r() * 2 - 1) * 0.5;
  return x;
}

describe('audio floor (#1631)', () => {
  it('lets tonal music through', () => {
    const m = measureAudio(chord());
    expect(m?.noisiness).toBeLessThan(0.3);
    expect(audioFloorFailure(m)).toBeNull();
  });

  it('rejects white noise', () => {
    const m = measureAudio(whiteNoise());
    expect(m?.noisiness).toBeGreaterThan(0.6);
    expect(audioFloorFailure(m)).toMatch(/^noise-like/);
  });

  it('rejects near-silence', () => {
    const x = seconds(3);
    x.fill(0.0001);
    const m = measureAudio(x);
    expect(m?.silentShare).toBe(1);
    expect(m?.noisiness).toBeNull();
    expect(audioFloorFailure(m)).toBe('silent 100% of the time');
  });

  it('does not judge a capture too short to measure', () => {
    expect(measureAudio(new Float32Array(100))).toBeNull();
    expect(audioFloorFailure(null)).toBeNull();
  });

  it('puts the measurements and verdict on the render evidence', () => {
    const evidence = summarizeAudioCapture({ samples: whiteNoise(), sampleRate: RATE, duration: 3, success: true });
    expect(evidence?.success).toBe(true);
    expect(evidence?.floorFailure).toMatch(/^noise-like/);
    expect(evidence?.silentShare).toBe(0);
  });
});

describe('audio output safety', () => {
  const capture = (samples: Float32Array) => summarizeAudioCapture({
    samples, sampleRate: RATE, duration: samples.length / RATE, success: true,
  });

  it('preserves tonal samples and reports over-full-scale peaks between analysis frames', () => {
    const mix = chord();
    mix[mix.length - 1] = -3.651345;
    const original = mix.slice();
    const report = capture(mix);
    expect(report?.success).toBe(true);
    expect(report?.peakAmplitude).toBeCloseTo(3.651345, 5);
    expect(report?.floorFailure).toMatch(/peak 3\.65.*full scale/i);
    expect(mix.every((sample, index) => sample === original[index])).toBe(true);
  });

  it('checks even short captures and distinguishes full scale from a sub-rounding excess', () => {
    expect(capture(Float32Array.of(1, -1))?.floorFailure).toBeUndefined();
    expect(capture(Float32Array.of(1 + 2 ** -23))?.floorFailure).toMatch(/full scale/i);
  });

  it.each([NaN, Infinity, -Infinity])('rejects %s without publishing invalid numeric evidence', (sample) => {
    const report = capture(Float32Array.of(0.1, sample));
    expect(report?.floorFailure).toMatch(/non-finite/i);
    expect(report?.success).toBe(false);
    expect(report?.peakAmplitude).toBeUndefined();
    expect(report?.rmsAmplitude).toBeUndefined();
  });
});

it('measures silence within an explicit duration and still catches faults in the captured tail', () => {
  const samples = seconds(10);
  samples.set(chord().subarray(0, RATE));
  const clip = { samples, sampleRate: RATE, duration: 10, success: true };
  expect(summarizeAudioCapture(clip)?.floorFailure).toMatch(/^silent/);
  expect(summarizeAudioCapture(clip, 1)?.floorFailure).toBeUndefined();
  expect(summarizeAudioCapture(clip, 1)?.silentShare).toBe(0);
  samples[samples.length - 1] = 1.8;
  expect(summarizeAudioCapture(clip, 1)?.floorFailure).toMatch(/^peak/);
});
