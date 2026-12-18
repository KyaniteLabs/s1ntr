import { describe, expect, it } from 'vitest';
import { checkPlan, materialize, sha, type Preservation } from '../../../src/editions/Preservation.js';

const source = 'café 😀 alpha 東京 omega';
const family = 'a'.repeat(64);

const base = (): Preservation => ({
  source,
  domain: 'ascii',
  family,
  libraries: [],
  plan: {
    sourceDigest: sha(source),
    request: 'swap alpha for beta',
    slot: { kind: 'text', find: 'alpha' },
    axis: 'wording',
    direction: 'change',
  },
});

describe('Preservation', () => {
  it('preserves multibyte source around the edit', () => {
    const edit = base();
    const out = materialize(edit, JSON.stringify({ replacement: 'beta' }));
    expect(out.source).toBe('café 😀 beta 東京 omega');
    expect(out.edition).toEqual({
      ...edit.plan,
      replacement: 'beta',
      family,
      offset: source.indexOf('alpha'),
    });
  });

  it('rejects stale source', () => {
    const edit = base();
    expect(() => checkPlan({ ...edit, source: `${source}!` })).toThrow(/Stale source or invalid family/);
  });

  it('rejects text slots for executable media', () => {
    expect(() => checkPlan({ ...base(), domain: 'html' })).toThrow(/numeric or color slots/);
  });

  it('rejects unknown plan and slot keys', () => {
    const edit = base();
    const badPlan = { ...edit, plan: { ...edit.plan, extra: true } };
    const badSlot = { ...edit, plan: { ...edit.plan, slot: { ...edit.plan.slot, extra: true } } };
    expect(() => checkPlan(badPlan)).toThrow(/Invalid edit plan/);
    expect(() => checkPlan(badSlot)).toThrow(/Invalid edit plan/);
  });

  it('accepts an exact change', () => {
    const edit = base();
    const exact = { ...edit, plan: { ...edit.plan, slot: { ...edit.plan.slot, exact: 'beta' } } };
    expect(checkPlan(exact).offset).toBe(source.indexOf('alpha'));
    const out = materialize(exact, JSON.stringify({ replacement: 'beta' }));
    expect(out.source).toBe('café 😀 beta 東京 omega');
  });

  it('rejects a complete-rewrite reply shape', () => {
    const edit = base();
    expect(() => materialize(edit, JSON.stringify({ source: 'café 😀 beta 東京 omega' })))
      .toThrow(/Expected only a replacement string/);
    expect(() => materialize(edit, JSON.stringify({ replacement: 'beta', source: 'café 😀 beta 東京 omega' })))
      .toThrow(/Expected only a replacement string/);
  });

  it('rejects unsafe output bytes and no-op edits', () => {
    const edit = base();
    expect(() => materialize(edit, JSON.stringify({ replacement: '\uD800' })))
      .toThrow(/Invalid edited bytes/);
    expect(() => materialize(edit, JSON.stringify({ replacement: 'alpha' })))
      .toThrow(/no-op/);
  });
});