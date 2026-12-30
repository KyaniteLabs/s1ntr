import { describe, it, expect } from 'vitest';
import { redactUrlCredentials } from '../../../src/utils/redactUrl.js';

describe('redactUrlCredentials', () => {
  it('masks the password of embedded credentials', () => {
    expect(redactUrlCredentials('https://user:secret@host/')).toBe('https://user:***@host/');
    expect(redactUrlCredentials('http://bob:p@ss:word@127.0.0.1:1234/v1?x=1')).toBe('http://bob:***@127.0.0.1:1234/v1?x=1');
  });

  it('leaves URLs without a password and empty values unchanged', () => {
    expect(redactUrlCredentials('https://user@host/v1')).toBe('https://user@host/v1');
    expect(redactUrlCredentials('http://127.0.0.1:1234/v1')).toBe('http://127.0.0.1:1234/v1');
    expect(redactUrlCredentials('not a url')).toBe('not a url');
    expect(redactUrlCredentials('')).toBe('');
    expect(redactUrlCredentials(undefined)).toBeUndefined();
  });
});
