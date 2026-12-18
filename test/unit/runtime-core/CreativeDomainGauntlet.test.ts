import { PUBLIC_MEDIUMS } from '../../../src/types/mediumNames.js';
import { describe, expect, it } from 'vitest';
import {
  CREATIVE_DOMAIN_GAUNTLET_DOMAINS,
  runCreativeDomainGauntlet,
} from '../../../src/runtime-core/CreativeDomainGauntlet.js';

describe('runCreativeDomainGauntlet', () => {
  it('covers every preserved creative domain with route, implementation, and verification metadata', () => {
    const result = runCreativeDomainGauntlet();

    expect(result.domains.map(d => d.id).sort()).toEqual(PUBLIC_MEDIUMS.map(d => d === 'shader' ? 'glsl' : d).sort());
    expect(result.total).toBe(CREATIVE_DOMAIN_GAUNTLET_DOMAINS.length);
    expect(result.failed).toBe(0);
    expect(result.passed).toBe(result.total);
    expect(result.ready).toBe(true);
    expect(result.domains.map((domain) => domain.id)).toEqual([
      'p5',
      'glsl',
      'three',
      'svg',
      'hydra',
      'strudel',
      'tone',
      'ascii',
      'kinetic',
      'textgen',
      'html',
      'dataviz',
      'nbe',
      'blender',
      'custom',
    ]);
    expect(result.domains.every((domain) => domain.checks.route && domain.checks.implementation && domain.checks.verification)).toBe(true);
  });

  it('labels the default gauntlet as a source-contract check rather than live generation', () => {
    const result = runCreativeDomainGauntlet();

    expect(result.mode).toBe('source-contract');
    expect(result.domains.every((domain) => domain.checks.liveExecution === false)).toBe(true);
  });
});
