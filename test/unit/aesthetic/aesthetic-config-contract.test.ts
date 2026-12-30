import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { AestheticCritic } from '../../../src/aesthetic/AestheticCritic.js';
import { assertGovernedCliCompatibility } from '../../../src/cli/LiminalProductionGenerate.js';

describe('aesthetic config contract', () => {
  it('retires dead aesthetic CLI flags and fails them closed on governed generation', () => {
    const cli = [readFileSync('bin/sinter', 'utf8'), readFileSync('bin/lib/helpText.mjs', 'utf8')].join('\n');

    expect(cli).not.toContain('--aesthetic <preset>');
    expect(cli).not.toContain('--aesthetic-config <path>');
    expect(cli).not.toContain('Aesthetic guardrail preset (lenient|moderate|strict)');
    expect(cli).toContain('Unknown option: ${arg}');
    expect(() => assertGovernedCliCompatibility({ aesthetic: true }))
      .toThrow('GOVERNED_GENERATE_FLAGS_UNSUPPORTED:--aesthetic/--aesthetic-config');
  });

  it('applies named presets before caller constraint overrides', () => {
    const critic = new AestheticCritic();
    const colorfulCode = `
      fill('#ff0000'); fill('#00ff00'); fill('#0000ff');
      fill('#ffff00'); fill('#ff00ff'); fill('#00ffff');
    `;

    const minimalist = critic.critique(colorfulCode, { preset: 'minimalist' } as any);
    const overridden = critic.critique(colorfulCode, {
      preset: 'minimalist',
      constraints: { color: { maxColors: 10 } },
    } as any);

    expect(minimalist.violations.some(v => v.message.includes('exceeding max of 2'))).toBe(true);
    expect(overridden.violations.some(v => v.message.includes('exceeding max of 2'))).toBe(false);
  });
});
