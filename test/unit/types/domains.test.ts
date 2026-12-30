import { describe, it, expect } from 'vitest';
import { Domain, normalizeDomain, isValidDomain, canonicalDomainId } from '../../../src/types/domains.js';

describe('normalizeDomain', () => {
  it('returns the canonical Domain for a valid label', () => {
    expect(normalizeDomain('p5')).toBe(Domain.P5);
    expect(normalizeDomain('hydra')).toBe(Domain.HYDRA);
  });

  it('resolves the webgl synonym to WEBGL and fragment to GLSL', () => {
    expect(normalizeDomain('webgl')).toBe(Domain.WEBGL);
    expect(normalizeDomain('fragment')).toBe(Domain.GLSL);
  });

  it('recognizes the newly-canonical svg/html/textgen domains', () => {
    expect(normalizeDomain('svg')).toBe(Domain.SVG);
    expect(normalizeDomain('html')).toBe(Domain.HTML);
    expect(normalizeDomain('textgen')).toBe(Domain.TEXTGEN);
  });

  it('resolves freeform, and its deprecated custom/meta aliases, to the FREEFORM catch-all domain', () => {
    expect(normalizeDomain('freeform')).toBe(Domain.FREEFORM);
    expect(normalizeDomain('custom')).toBe(Domain.FREEFORM);
    expect(normalizeDomain('meta')).toBe(Domain.FREEFORM);
    expect(normalizeDomain('META')).toBe(Domain.FREEFORM);
    expect(normalizeDomain('invented')).toBe(Domain.FREEFORM);
    expect(Domain.FREEFORM).toBe('freeform');
    expect(Domain.CUSTOM).toBe('freeform');
  });

  it('canonicalDomainId maps deprecated meta/custom to freeform, notifies once each, and leaves other ids alone', () => {
    const seen: Array<[string, string]> = [];
    expect(canonicalDomainId('meta', (from, to) => seen.push([from, to]))).toBe('freeform');
    expect(canonicalDomainId(' Meta ')).toBe('freeform');
    expect(canonicalDomainId('custom', (from, to) => seen.push([from, to]))).toBe('freeform');
    expect(seen).toEqual([['meta', 'freeform'], ['custom', 'freeform']]);
    expect(canonicalDomainId('freeform', () => seen.push(['x', 'x']))).toBe('freeform');
    expect(canonicalDomainId('invented', () => seen.push(['y', 'y']))).toBe('freeform');
    expect(canonicalDomainId('p5')).toBe('p5');
    expect(canonicalDomainId('')).toBe('');
    expect(seen).toHaveLength(2);
  });

  it('resolves blender and its bpy synonym to the BLENDER domain', () => {
    expect(normalizeDomain('blender')).toBe(Domain.BLENDER);
    expect(normalizeDomain(' BPY ')).toBe(Domain.BLENDER);
  });

  it('is case-insensitive and trims whitespace', () => {
    expect(normalizeDomain('  P5 ')).toBe(Domain.P5);
    expect(normalizeDomain('HYDRA')).toBe(Domain.HYDRA);
  });

  it('returns UNKNOWN for unrecognized labels instead of lying', () => {
    expect(normalizeDomain('not-a-domain')).toBe(Domain.UNKNOWN);
    expect(normalizeDomain('constructor')).toBe(Domain.UNKNOWN);
    expect(normalizeDomain('toString')).toBe(Domain.UNKNOWN);
    expect(normalizeDomain('')).toBe(Domain.UNKNOWN);
    expect(normalizeDomain(undefined)).toBe(Domain.UNKNOWN);
    expect(normalizeDomain(null)).toBe(Domain.UNKNOWN);
  });

  it('keeps tone and strudel distinct (both music, different generators)', () => {
    expect(normalizeDomain('tone')).toBe(Domain.TONE);
    expect(normalizeDomain('strudel')).toBe(Domain.STRUDEL);
    expect(Domain.TONE).not.toBe(Domain.STRUDEL);
  });

  it('svg/html/textgen are now valid canonical domains', () => {
    expect(isValidDomain('svg')).toBe(true);
    expect(isValidDomain('html')).toBe(true);
    expect(isValidDomain('textgen')).toBe(true);
  });
});
