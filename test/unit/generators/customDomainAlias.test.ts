import { describe, expect, it } from 'vitest';
import { entryNameForDomain } from '../../../src/core/GenerationOrchestrator.js';
import { CodeValidator } from '../../../src/core/CodeValidator.js';
import { canonicalDomainId } from '../../../src/types/domains.js';

// The catch-all art medium is canonical `freeform`. `custom`, `meta`, and `invented`
// stay backward-compatible aliases so running benches, the hillclimb and old corpora keep working.
describe('freeform domain: --domain freeform, custom, and meta resolve to the same generator', () => {
  it.each(['freeform', 'custom', 'meta', 'META', ' Meta ', 'invented'])('--domain %j dispatches to the custom generator entry', (flag) => {
    expect(entryNameForDomain(flag)).toBe('custom');
  });

  it('the CLI boundary rewrites meta/custom/invented to freeform and leaves other domains alone', () => {
    expect(canonicalDomainId('meta')).toBe('freeform');
    expect(canonicalDomainId('custom')).toBe('freeform');
    expect(canonicalDomainId('invented')).toBe('freeform');
    expect(canonicalDomainId('freeform')).toBe('freeform');
    expect(canonicalDomainId('dataviz')).toBe('dataviz');
  });

  it('a corpus row labelled meta or custom validates exactly like one labelled freeform', () => {
    const page = '<!--SINTER-META-DESCRIPTOR {"name":"x","runtime":"canvas","libraries":[],"renderTarget":"canvas","notes":"n"} -->\n'
      + '<!DOCTYPE html><html><head><meta charset="utf-8"><title>T</title></head><body><canvas id="c"></canvas><script>'
      + 'const c=document.getElementById("c").getContext("2d");c.fillRect(0,0,10,10);'.repeat(8)
      + '</script></body></html>';
    const viaFreeform = CodeValidator.validate(page, 'freeform');
    const viaCustom = CodeValidator.validate(page, 'custom');
    const viaMeta = CodeValidator.validate(page, 'meta');
    expect(viaCustom.valid).toBe(viaFreeform.valid);
    expect(viaCustom.errors).toEqual(viaFreeform.errors);
    expect(viaMeta.valid).toBe(viaFreeform.valid);
    expect(viaMeta.errors).toEqual(viaFreeform.errors);
  });
});
