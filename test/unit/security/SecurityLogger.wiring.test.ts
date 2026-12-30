import type { IncomingMessage, ServerResponse } from 'node:http';
import { afterEach, describe, expect, it, vi } from 'vitest';

// The default logger is a module singleton built on first use, so each case loads a fresh
// module graph after stubbing the environment.
async function freshSecurityModules() {
  vi.resetModules();
  const [security, guard, Logger] = await Promise.all([
    import('../../../src/security/SecurityLogger.js'),
    import('../../../src/security/LocalRequestGuard.js'),
    import('../../../src/utils/Logger.js'),
  ]);
  return { security, guard, Logger: Logger.Logger };
}

describe('SecurityLogger wiring', () => {
  afterEach(() => {
    vi.unstubAllEnvs();
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it('forwards the first logged event to SINTER_SIEM_ENDPOINT with the configured bearer token', async () => {
    vi.stubEnv('SINTER_SIEM_ENDPOINT', ' https://siem.example.test/events ');
    vi.stubEnv('SINTER_SIEM_API_KEY', 'siem-key');
    const fetch = vi.fn().mockResolvedValue({ ok: true });
    vi.stubGlobal('fetch', fetch);
    const { security, Logger } = await freshSecurityModules();
    const error = vi.spyOn(Logger, 'error').mockImplementation(() => undefined);

    security.logSSRFAttempt('http://169.254.169.254/');

    expect(error.mock.calls[0][1]).toBe('[SECURITY:ssrf_blocked] SSRF attempt blocked: http://169.254.169.254/');
    await vi.waitFor(() => expect(fetch).toHaveBeenCalledTimes(1));
    const [url, init] = fetch.mock.calls[0] as [string, RequestInit];
    expect(url).toBe('https://siem.example.test/events');
    expect(init.headers).toMatchObject({ Authorization: 'Bearer siem-key' });
    expect(JSON.parse(String(init.body))).toMatchObject({ type: 'ssrf_blocked', severity: 'high' });
  });

  it('records the event without forwarding when the endpoint is blank', async () => {
    vi.stubEnv('SINTER_SIEM_ENDPOINT', '   ');
    const fetch = vi.fn();
    vi.stubGlobal('fetch', fetch);
    const { security, Logger } = await freshSecurityModules();
    const error = vi.spyOn(Logger, 'error').mockImplementation(() => undefined);

    security.logSSRFAttempt('http://169.254.169.254/');

    expect(error.mock.calls[0][1]).toContain('[SECURITY:ssrf_blocked]');
    expect(fetch).not.toHaveBeenCalled();
  });

  it('records a CSRF failure when the local request guard refuses a cross-site write', async () => {
    const { guard, Logger } = await freshSecurityModules();
    const warn = vi.spyOn(Logger, 'warn').mockImplementation(() => undefined);
    const req = {
      method: 'POST',
      url: '/api/generate',
      headers: { host: 'localhost:3000', origin: 'https://evil.example', 'sec-fetch-site': 'cross-site' },
    } as unknown as IncomingMessage;
    const res = { writeHead: vi.fn(), end: vi.fn() } as unknown as ServerResponse;

    expect(guard.rejectForeignRequest(req, res, guard.allowedHostsFor('localhost'))).toBe(true);

    expect(warn.mock.calls[0][1]).toBe('[SECURITY:csrf_failure] CSRF validation failed: /api/generate');
    expect(warn.mock.calls[0][2]).toMatchObject({ details: { reason: 'Forbidden origin', origin: 'https://evil.example' } });
  });
});
