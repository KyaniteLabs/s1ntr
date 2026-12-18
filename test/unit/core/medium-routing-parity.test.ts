import { expect, it } from 'vitest';
import { detectPromptDomain } from '../../../src/core/detectPromptDomain.js';
import { buildCreativeDomainPlan, hasExplicitCreativeDomainCue } from '../../../src/tui-bridge/CreativeDomainRouting.js';
import { CREATIVE_DOMAIN_GAUNTLET_DOMAINS } from '../../../src/runtime-core/CreativeDomainGauntlet.js';

it.each(CREATIVE_DOMAIN_GAUNTLET_DOMAINS)('routes $id consistently in the CLI and Studio', async ({ id, prompt }) => {
  expect(await detectPromptDomain(prompt)).toBe(id);
  expect(buildCreativeDomainPlan(prompt)).toEqual([id]);
});

it.each(['tidal pool', 'intertidal zone', 'tidal flats'])('avoids audio routing for %s', async subject => {
  expect(await detectPromptDomain('a GLSL shader of a ' + subject)).toBe('glsl');
  expect(hasExplicitCreativeDomainCue(subject)).toBe(false);
});

it.each(['TidalCycles', 'Tidal cycles music', 'Strudel'])('preserves %s music requests', async subject => {
  expect(await detectPromptDomain(subject)).toBe('strudel');
  expect(buildCreativeDomainPlan(subject)).toEqual(['strudel']);
});

import { Domain } from '../../../src/types/domains.js';
import { validateGeneratedDomainForRequest } from '../../../src/tui-bridge/CreativeDomainRouting.js';

it.each([
  [Domain.SVG, '<svg xmlns="http://www.w3.org/2000/svg"><circle r="15"/></svg>', 'svg'],
  [Domain.BLENDER, 'import bpy\nbpy.ops.mesh.primitive_cube_add()', 'blender'],
  [Domain.TEXTGEN, '         foam\n   upon\nfoam', 'ascii'],
  [Domain.CUSTOM, '<html><body>A</body></html>', 'html'],
] as const)('uses the correct preview for %s and rejects an unrelated p5 result', (domain, code, detected) => {
  expect(validateGeneratedDomainForRequest(code, domain)).toMatchObject({ ok: true, detected });
  expect(validateGeneratedDomainForRequest('function setup() {createCanvas(300,300)}', domain).ok).toBe(false);
});
