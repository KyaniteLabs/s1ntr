import { describe, expect, it } from 'vitest';
import { detectPitch } from '@sinter/audio-core/PitchDetector.js';
import { detectBPM } from '@sinter/audio-core/BPMKeyDetector.js';
import { mapToVisualParams } from '@sinter/audio-core/AudioToVisualMapper.js';
import { detectPitch as cliPitch } from '../../../src/audio/PitchDetector.js';
import { detectBPM as cliBpm } from '../../../src/audio/BPMKeyDetector.js';
import { mapToVisualParams as cliMap } from '../../../src/audio/AudioToVisualMapper.js';

describe('audio-core and CLI feature parity', () => {
  it.each([110, 440, 998])('shares pitch estimates on %i Hz tones with DC offset', hz => {
    const tone = Float32Array.from({ length: 2048 }, (_, i) => Math.sin(2 * Math.PI * hz * i / 48000) * 0.5 + 0.28);
    const pitch = detectPitch(tone, 48000);
    expect(pitch.frequency).toBeCloseTo(hz, 1);
    expect(pitch).toEqual(cliPitch(tone, 48000));
  });

  it('retains a measured tempo in the visual composition, excluding unmeasured silence', () => {
    const history = Array.from({ length: 250 }, (_, i) => i % 50 === 1 ? 1 : 0);
    const features = {
      rms: 0.3, energy: 0.5, spectralCentroid: 440, spectralFlatness: 0, zcr: 0, loudness: -14,
      mfcc: Array(13).fill(0), spectralFlux: 0.1, chroma: new Float32Array(12), perceptualSharpness: 0.3,
    };
    const mapping = mapToVisualParams(features, null, undefined, history);
    expect(mapping.composition.tempo?.bpm).toBe(120);
    expect(mapping).toEqual(cliMap(features, null, undefined, history));
    const silence = Array(20).fill(0);
    expect(detectBPM(silence)).toEqual(cliBpm(silence));
    expect(mapToVisualParams(features, null, undefined, silence).composition.tempo).toBeUndefined();
  });
});
