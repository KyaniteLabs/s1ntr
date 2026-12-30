import { describe, expect, it } from 'vitest';
import {
  buildWorkbenchPrompt,
  buildWorkbenchRunOptions,
  buildWorkbenchRunOptionsForMode,
  CREATE_MODE_OPTIONS,
  detectPromptCreateMode,
  getCreateModeOption,
  requiresBridgeSession,
  usesOrganismApi,
  type CreateModeId,
} from '../../gui/src/gui/createModes';

describe('createModes', () => {
  it('exposes the full 16 live release mediums plus auto and organism', () => {
    expect(CREATE_MODE_OPTIONS.map((option) => option.id)).toEqual([
      'auto',
      'p5',
      'three',
      'glsl',
      'hydra',
      'svg',
      'html',
      'dataviz',
      'kinetic',
      'ascii',
      'textgen',
      'strudel',
      'tone',
      'nbe',
      'datamosh',
      'blender',
      'freeform',
      'organism',
    ]);
    expect(CREATE_MODE_OPTIONS.map((option) => option.id)).not.toContain('revideo');
    expect(CREATE_MODE_OPTIONS.map((option) => option.id)).not.toContain('hyperframes');
    expect(CREATE_MODE_OPTIONS.map((option) => option.id)).not.toContain('text');
  });

  it('adds domain hints for explicit bridge modes while leaving auto untouched', () => {
    expect(buildWorkbenchPrompt('auto', 'make a flower')).toBe('make a flower');
    expect(buildWorkbenchPrompt('three', 'make a flower')).toContain('Three.js 3D scene');
    expect(buildWorkbenchPrompt('svg', 'make a flower')).toContain('raw SVG vector asset');
    expect(buildWorkbenchPrompt('glsl', 'make a flower')).toContain('GLSL fragment shader');
    expect(buildWorkbenchPrompt('html', 'make a light chamber')).toContain('net.art');
    expect(buildWorkbenchPrompt('datamosh', 'melt waves')).toContain('datamosh');
    expect(buildWorkbenchPrompt('kinetic', 'make moving typography')).toContain('CSS kinetic typography');
  });

  it('lets explicit prompt domain override a stale selected mode hint', () => {
    const prompt = buildWorkbenchPrompt('tone', 'make a hydra visual of icebergs dancing in the sky');

    expect(prompt).toContain('Hydra video synth');
    expect(prompt).not.toContain('Tone.js audio');
    expect(detectPromptCreateMode('make a hydra visual')).toBe('hydra');
    expect(detectPromptCreateMode('make a net.art chamber in CSS')).toBe('html');
    expect(detectPromptCreateMode('make kinetic typography')).toBe('kinetic');
    expect(detectPromptCreateMode('datamosh two drifting waves')).toBe('datamosh');
    expect(detectPromptCreateMode('fluid light simulation with vortices')).toBe('nbe');
  });

  it('keeps organism as the dedicated paired music and visual API mode', () => {
    expect(usesOrganismApi('organism')).toBe(true);
    for (const mode of ['auto', 'p5', 'three', 'svg', 'hydra', 'strudel'] as CreateModeId[]) {
      expect(usesOrganismApi(mode)).toBe(false);
      expect(requiresBridgeSession(mode)).toBe(true);
    }
    expect(requiresBridgeSession('organism')).toBe(false);
    expect(getCreateModeOption('missing').id).toBe('auto');
    expect(getCreateModeOption('custom').id).toBe('freeform');
    expect(getCreateModeOption('meta').id).toBe('freeform');
    expect(getCreateModeOption('invented').id).toBe('freeform');
  });

  it('builds fast draft run options separately from the slower prove path', () => {
    expect(buildWorkbenchRunOptions('draft', 7)).toEqual({
      executionMode: 'draft',
      maxIterations: 7,
      candidateCount: 3,
      timeoutMinutes: 1,
    });

    expect(buildWorkbenchRunOptions('prove', 7)).toEqual({
      executionMode: 'prove',
      maxIterations: 7,
      candidateCount: 3,
      timeoutMinutes: 3,
    });
  });

  it('gives slower draft domains enough time to return a visible preview', () => {
    expect(buildWorkbenchRunOptionsForMode('draft', 7, 'strudel')).toMatchObject({
      executionMode: 'draft',
      timeoutMinutes: 3,
    });
    expect(buildWorkbenchRunOptionsForMode('draft', 7, 'hydra')).toMatchObject({
      executionMode: 'draft',
      timeoutMinutes: 3,
    });
    expect(buildWorkbenchRunOptionsForMode('draft', 7, 'p5')).toMatchObject({
      executionMode: 'draft',
      timeoutMinutes: 1,
    });
  });

  it('honors the visible loop timeout for Studio draft generation', () => {
    expect(buildWorkbenchRunOptionsForMode('draft', 7, 'glsl', 30)).toMatchObject({
      executionMode: 'draft',
      maxIterations: 7,
      candidateCount: 3,
      timeoutMinutes: 30,
    });
    expect(buildWorkbenchRunOptionsForMode('draft', 7, 'p5', 10)).toMatchObject({
      executionMode: 'draft',
      maxIterations: 7,
      candidateCount: 3,
      timeoutMinutes: 10,
    });
  });
});
