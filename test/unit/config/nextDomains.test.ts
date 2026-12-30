import { describe, expect, it } from 'vitest';
import {
  NEXT_DOMAINS_ENV, NEXT_DOMAIN_IDS, assertNextDomainEnabled, isNextDomainId, nextDomainActive,
} from '../../../src/config/nextDomains.js';

describe('next-release domain flag', () => {
  it('starts empty after datamosh graduated to a live release medium', () => {
    expect(NEXT_DOMAIN_IDS).toEqual([]);
    expect(isNextDomainId('datamosh')).toBe(false);
    expect(isNextDomainId('p5')).toBe(false);
    expect(isNextDomainId('blender')).toBe(false);
  });

  it('never enables non-staged or release ids even when the env var is set', () => {
    expect(nextDomainActive('datamosh', {})).toBe(false);
    expect(nextDomainActive('datamosh', { [NEXT_DOMAINS_ENV]: '1' })).toBe(false);
    expect(nextDomainActive('p5', { [NEXT_DOMAINS_ENV]: '1' })).toBe(false);
  });

  it('assertNextDomainEnabled throws a message naming the env var for non-active ids', () => {
    expect(() => assertNextDomainEnabled('future-medium', {})).toThrow(/SINTER_NEXT_DOMAINS/);
  });
});
