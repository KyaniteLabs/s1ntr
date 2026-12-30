import { describe, it, expect } from 'vitest';
import { createHash } from 'crypto';
import { sha256Hex } from '../../../src/utils/sha256.js';
import { truncateWithEllipsis, truncateWithEllipsisClamped } from '../../../src/utils/truncate.js';
import { parseJsonOrNull } from '../../../src/utils/json.js';
import { TRANSIENT_PROVIDER_FAILURE_SOURCE } from '../../../src/utils/retryableFailure.js';

describe('shared utilities (byte-identical to the copies they replace)', () => {
  it('sha256Hex matches node crypto', () => {
    for (const text of ['', 'abc', 'ünïcode ✓']) {
      expect(sha256Hex(text)).toBe(createHash('sha256').update(text).digest('hex'));
    }
    expect(sha256Hex('abc')).toBe('ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad');
  });

  it('truncateWithEllipsis keeps text within the limit and marks the cut', () => {
    expect(truncateWithEllipsis('abcdef', 6)).toBe('abcdef');
    expect(truncateWithEllipsis('abcdef', 5)).toBe('ab...');
    expect(truncateWithEllipsis('abcdef', 2)).toBe('abcde...'); // slice(0, limit - 3) is the preserved behaviour
  });

  it('truncateWithEllipsisClamped clamps a limit below 3', () => {
    expect(truncateWithEllipsisClamped('abcdef', 6)).toBe('abcdef');
    expect(truncateWithEllipsisClamped('abcdef', 5)).toBe('ab...');
    expect(truncateWithEllipsisClamped('abcdef', 1)).toBe('...');
  });

  it('parseJsonOrNull returns the value or null', () => {
    expect(parseJsonOrNull('{"a":[1,2]}')).toEqual({ a: [1, 2] });
    expect(parseJsonOrNull('null')).toBeNull();
    expect(parseJsonOrNull('{torn')).toBeNull();
  });

  it('transient failure source matches the former status.ts regex', () => {
    const re = new RegExp(TRANSIENT_PROVIDER_FAILURE_SOURCE, 'i');
    expect(re.test('HTTP 429 rate limit')).toBe(true);
    expect(re.test('upstream Timeout')).toBe(true);
    expect(re.test('finish_reason=length')).toBe(false);
  });
});
