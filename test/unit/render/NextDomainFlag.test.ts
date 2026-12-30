import { describe, expect, it } from 'vitest';
import { entryNameForDomain } from '../../../src/core/GenerationOrchestrator.js';
import { renderNextDomain } from '../../../src/render/NextDomainRenderer.js';
import { HeadlessRenderer } from '../../../src/render/HeadlessRenderer.js';

describe('datamosh release routing (no feature flag required)', () => {
  it('routes datamosh unconditionally alongside release domains', () => {
    expect(entryNameForDomain('datamosh')).toBe('datamosh');
    expect(entryNameForDomain('mosh')).toBe('datamosh');
    expect(entryNameForDomain('blender')).toBe('blender');
    expect(entryNameForDomain('glsl')).toBe('shader');
    expect(entryNameForDomain('p5')).toBe('p5');
  });

  it('renderNextDomain accepts datamosh directly and reports plan failures loudly', async () => {
    const r = await renderNextDomain('datamosh', '{"segments":[{"clip":"nope","start":0,"duration":2}]}', {});
    expect(r.success).toBe(false);
    expect(r.error).toMatch(/datamosh plan failure/);
  });

  it('HeadlessRenderer routes datamosh to the native codec pipeline without SINTER_NEXT_DOMAINS', async () => {
    const r = await new HeadlessRenderer().render('{"segments":[{"clip":"nope","start":0,"duration":2}]}', { domain: 'datamosh' as never });
    expect(r.success).toBe(false);
    expect(r.error).toMatch(/datamosh plan failure/);
  });
});
