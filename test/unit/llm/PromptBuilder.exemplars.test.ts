/**
 * Local-tier exemplars: the one example a local model imitates must be a finished,
 * valid program in its own domain (no placeholder, no undefined globals).
 */

import { describe, it, expect, vi } from 'vitest';

vi.mock('../../../src/llm/ModelTier.js', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../../src/llm/ModelTier.js')>();
  return { ...actual, detectModelTier: vi.fn().mockReturnValue('local') };
});

vi.mock('../../../src/utils/Logger.js', async (importOriginal) => ({
  ...await importOriginal<typeof import('../../../src/utils/Logger.js')>(),
  Logger: { debug: vi.fn(), info: vi.fn(), warn: vi.fn(), error: vi.fn() },
}));

import { PromptBuilder, type PromptContext } from '../../../src/llm/PromptBuilder.js';
import { P5Validator } from '../../../src/core/validators/P5Validator.js';
import { GLSLValidator } from '../../../src/core/validators/GLSLValidator.js';
import { ThreeValidator } from '../../../src/core/validators/ThreeValidator.js';
import { HydraValidator } from '../../../src/core/validators/HydraValidator.js';
import { KineticValidator } from '../../../src/core/validators/KineticValidator.js';
import { validateSVG } from '../../../src/generators/svg/SVGValidator.js';
import { DataVizGenerator } from '../../../src/generators/dataviz/DataVizGenerator.js';

const LOCAL_DOMAINS = ['p5', 'shader', 'three', 'svg', 'hydra', 'kinetic', 'dataviz'];

type Verdict = { valid: boolean; errors?: string[]; error?: string };

function localExample(domain: string): string {
  const builder = new PromptBuilder({ baseUrl: 'http://localhost:11434/v1', model: 'test-model' });
  const ctx: PromptContext = { userRequest: 'Make something cool', domain };
  const example = builder.build(ctx).user.match(/<example>\n([\s\S]*?)\n<\/example>/)?.[1];
  expect(typeof example, `local prompt for ${domain} carries an example`).toBe('string');
  return example ?? '';
}

describe('local-tier exemplars', () => {
  it('are finished programs, not placeholders', () => {
    for (const domain of LOCAL_DOMAINS) {
      expect(localExample(domain)).not.toContain('// Code here');
    }
  });

  it('pass their domain validator', () => {
    const cases: Array<[string, (code: string) => Verdict]> = [
      ['p5', (code) => P5Validator.validate(code)],
      ['shader', (code) => GLSLValidator.validate(code)],
      ['three', (code) => ThreeValidator.validate(code)],
      ['hydra', (code) => HydraValidator.validate(code)],
      ['kinetic', (code) => KineticValidator.validate(code)],
      ['svg', (code) => validateSVG(code)],
    ];
    for (const [domain, validate] of cases) {
      const verdict = validate(localExample(domain));
      expect(verdict.valid, `${domain}: ${JSON.stringify(verdict.errors ?? verdict.error)}`).toBe(true);
    }

    const dataviz = new DataVizGenerator() as unknown as { validateOutput(code: string): Verdict };
    const verdict = dataviz.validateOutput(localExample('dataviz'));
    expect(verdict.valid, `dataviz: ${verdict.error}`).toBe(true);
  });

  it('keep the unknown-domain placeholder for domains without an exemplar', () => {
    expect(localExample('processing')).toBe('// Code here');
  });
});
