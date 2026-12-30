/**
 * UltraQA U2: hostile HTTP against the Studio bridge server (`sinter serve`).
 *
 * In-process (TuiBridgeServer on an ephemeral loopback port) for the body limits, the auth/CSRF guards and the
 * protocol edges; the real `bin/sinter serve` for the parts that touch the filesystem (`/gui/*`, `/api/export`),
 * process shutdown and session isolation.
 */
import { spawn, spawnSync, type ChildProcess } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readdirSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import net from 'node:net';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { fakeProviderEnv } from '../../helpers/fakeProviderServer.js';
import { TuiBridgeService } from '../../../src/tui-bridge/TuiBridgeService.js';
import { TuiBridgeServer } from '../../../src/tui-bridge/TuiBridgeServer.js';

interface Reply { status: number; body: string }
interface RawReply { status?: number; body: string; err?: string; ms: number }
interface PortHolder { server: { address: () => { port: number } } }

type Headers = Headers & { getSetCookie?: () => string[] };

async function call(base: string, method: string, p: string, body?: string, headers: Record<string, string> = {}): Promise<Reply> {
  const r = await fetch(base + p, { method, body, headers, signal: AbortSignal.timeout(15_000) });
  return { status: r.status, body: await r.text() };
}

/** One raw HTTP/1.1 exchange: for bytes `fetch` will not send (bad UTF-8, duplicate or oversized headers). */
function raw(port: number, data: string | Buffer, timeoutMs = 6000): Promise<RawReply> {
  return new Promise((resolve) => {
    const t0 = Date.now(); let buf = Buffer.alloc(0); let err: string | undefined; let done = false;
    const socket = net.connect(port, '127.0.0.1', () => { socket.write(data); });
    const timer = setTimeout(() => { err = 'no answer'; finish(); }, timeoutMs);
    const finish = () => {
      if (done) return; done = true; clearTimeout(timer); socket.destroy();
      const text = buf.toString('latin1'); const i = text.indexOf('\r\n\r\n');
      const m = /^HTTP\/1\.[01] (\d{3})/.exec(text);
      resolve({ status: m ? Number(m[1]) : undefined, body: i >= 0 ? text.slice(i + 4) : '', err, ms: Date.now() - t0 });
    };
    socket.on('data', (d) => {
      buf = Buffer.concat([buf, d]);
      const text = buf.toString('latin1'); const i = text.indexOf('\r\n\r\n');
      const length = i >= 0 ? /content-length: (\d+)/i.exec(text.slice(0, i)) : null;
      if (length && buf.length >= i + 4 + Number(length[1])) finish();
    });
    socket.on('error', (e) => { err = e.message; finish(); });
    socket.on('close', () => finish());
  });
}

const statusOf = (text: string): number | undefined => Number(/^HTTP\/1\.[01] (\d{3})/.exec(text)?.[1]);

async function freePort(): Promise<number> {
  const s = net.createServer();
  await new Promise<void>((ok) => s.listen(0, '127.0.0.1', () => ok()));
  const { port } = s.address() as { port: number };
  await new Promise((ok) => s.close(() => ok()));
  return port;
}

/** The JSON payload of a chunked reply. */
const chunked = (body: string): string => body.replace(/^[0-9a-f]+\r\n|\r\n0\r\n\r\n$|\r\n(?=[0-9a-f]+\r\n)/gi, '');

async function sseFor(base: string, sessionId: string, ms: number): Promise<string> {
  const ac = new AbortController();
  const r = await fetch(`${base}/api/tui/session/${sessionId}/events`, { signal: ac.signal });
  const timer = setTimeout(() => ac.abort(), ms);
  let text = '';
  try {
    const reader = r.body!.getReader();
    for (;;) { const { value, done } = await reader.read(); if (done) break; text += new TextDecoder().decode(value); }
  } catch { /* aborted by the timer */ } finally { clearTimeout(timer); }
  return text;
}

describe('bridge server in process: hostile requests', () => {
  let server: TuiBridgeServer; let base: string; let port: number; let service: TuiBridgeService;

  beforeAll(async () => {
    for (const k of ['LIMINAL_RATE_LIMIT_GENERAL', 'LIMINAL_RATE_LIMIT_EXPORT', 'LIMINAL_RATE_LIMIT_SANDBOX']) vi.stubEnv(k, '100000');
    service = new TuiBridgeService();
    // Outside NODE_ENV=test the preview surface enforces its real CSRF double-submit; the service itself needs test.
    vi.stubEnv('NODE_ENV', 'development');
    server = new TuiBridgeServer(service, { host: '127.0.0.1', port: 0, bodyTimeoutMs: 300 });
    vi.stubEnv('NODE_ENV', 'test');
    await server.start();
    port = (server as unknown as PortHolder).server.address().port;
    base = `http://127.0.0.1:${port}`;
  });
  afterAll(async () => { await server?.stop(); vi.unstubAllEnvs(); });

  const post = (p: string, body: string, headers: Record<string, string> = {}) => call(base, 'POST', p, body, headers);
  const create = async (): Promise<string> => JSON.parse((await post('/api/tui/session', '')).body).sessionId as string;
  const rawPost = (p: string, body: string, extraHeaders: string) =>
    raw(port, `POST ${p} HTTP/1.1\r\nHost: 127.0.0.1:${port}\r\nConnection: close\r\n${extraHeaders}\r\n${body}`);

  it('malformed bodies are 400 with a JSON error and the server stays up', async () => {
    const sid = await create();
    const bad: Array<[string, string, string]> = [
      ['invalid JSON', `/api/tui/session/${sid}/input`, '{bad'], ['empty body', `/api/tui/session/${sid}/input`, ''],
      ['array', `/api/tui/session/${sid}/input`, '[1,2]'], ['null', `/api/tui/session/${sid}/input`, 'null'],
      ['mic update array', `/api/tui/session/${sid}/mic-preview/update`, '[]'],
      ['artist review', `/api/tui/session/${sid}/artist-review`, '{bad'],
      ['session with an extra key', '/api/tui/session', '{"x":1}'], ['session grant of the wrong type', '/api/tui/session', '{"artistReviewGrant":5}'],
    ];
    for (const [name, p, body] of bad) {
      const r = await post(p, body);
      expect(r.status, name).toBe(400);
      expect(typeof JSON.parse(r.body).error, name).toBe('string');
    }
    expect((await call(base, 'GET', '/health')).status).toBe(200);
  });

  it('an input with missing fields or wrong field types is a 400, not a 500', async () => {
    const sid = await create();
    for (const body of ['{}', JSON.stringify({ mode: 5, text: { a: 1 }, clientIntent: ['x'] }), JSON.stringify({ mode: 'chat', text: null }), JSON.stringify({ mode: 'chat', text: 7 })]) {
      const r = await post(`/api/tui/session/${sid}/input`, body);
      expect(r.status, body).toBe(400);
      expect(JSON.parse(r.body).error).toBe('Input request must carry a string text.');
    }
    // A session id segment that resolves to the empty string reaches the same input handler.
    expect((await post('/api/tui/session/./status/input', '{}')).status).toBe(400);
    const alive = await post(`/api/tui/session/${sid}/input`, JSON.stringify({ mode: 'chat', clientIntent: 'chat', text: 'hello' }));
    expect(alive.status).toBe(200);
  });

  it('bytes that are not UTF-8, or a content-length that lies, are refused at the HTTP parser', async () => {
    const sid = await create();
    const invalid = await raw(port, Buffer.concat([Buffer.from(`POST /api/tui/session/${sid}/input HTTP/1.1\r\nHost: 127.0.0.1:${port}\r\nConnection: close\r\nContent-Length: 4\r\n\r\n`), Buffer.from([0xff, 0xfe]), Buffer.from('{}')]));
    expect(invalid.status).toBe(400);
    const lying = await rawPost(`/api/tui/session/${sid}/input`, '{}', 'Content-Length: 1\r\nContent-Type: application/json\r\n');
    expect(lying.status).toBe(400);
    expect((await call(base, 'GET', '/health')).status).toBe(200);
  });

  it('a body above the route limit is 413', async () => {
    const sid = await create();
    expect((await post(`/api/tui/session/${sid}/input`, JSON.stringify({ mode: 'chat', text: 'a'.repeat(1024 * 1024) }))).status).toBe(413);
    const csp = await post('/api/csp-report', 'x'.repeat(100 * 1024 + 1));
    expect(csp.status).toBe(413);
    expect(JSON.parse(csp.body).error).toBe('Request body too large');
    expect((await call(base, 'GET', '/health')).status).toBe(200);
  });

  it('a body that trickles slower than the read timeout is 408 and the socket is released', async () => {
    const sid = await create();
    const reply = await new Promise<RawReply>((resolve) => {
      const t0 = Date.now(); let buf = Buffer.alloc(0); let settled = false;
      const socket = net.connect(port, '127.0.0.1', () => {
        socket.write(`POST /api/tui/session/${sid}/input HTTP/1.1\r\nHost: 127.0.0.1:${port}\r\nContent-Type: application/json\r\nContent-Length: 200\r\n\r\n{`);
      });
      const trickle = setInterval(() => { socket.write(' '); }, 40);
      const bail = setTimeout(() => done('still open after 8s'), 8000);
      const done = (err?: string) => {
        if (settled) return; settled = true; clearInterval(trickle); clearTimeout(bail); socket.destroy();
        resolve({ status: statusOf(buf.toString('latin1')), body: buf.toString('latin1'), err, ms: Date.now() - t0 });
      };
      socket.on('data', (d) => { buf = Buffer.concat([buf, d]); });
      socket.on('close', () => done());
      socket.on('error', (e) => done(e.message));
    });
    expect(reply.err).toBeUndefined();
    expect(reply.status).toBe(408);
    expect(reply.ms).toBeLessThan(5000);
    expect((await call(base, 'GET', '/health')).status).toBe(200);
  });

  it('owner routes want the session bearer: none is 401, a wrong one 403', async () => {
    const sid = await create();
    const p = `/api/tui/session/${sid}/artist-review/checkpoints`;
    const action = JSON.stringify({ action: { type: 'approve' } });
    expect((await post(p, action)).status).toBe(401);
    const wrong = await post(p, action, { authorization: 'Bearer not-the-owner' });
    expect(wrong.status).toBe(403);
    // Node keeps the last of duplicated Authorization headers; no combination yields a pass.
    const dup = await rawPost(p, action, 'Content-Length: ' + Buffer.byteLength(action) + '\r\nAuthorization: Bearer a\r\nAuthorization: Bearer b\r\n');
    expect(dup.status).toBe(403);
  });

  it('cross-site and cross-port writes are 403 before any session is created', async () => {
    const spy = vi.spyOn(service, 'createSession');
    const hostile: Record<string, Record<string, string>> = {
      'foreign origin': { origin: 'https://evil.example' }, 'null origin': { origin: 'null' },
      'sec-fetch-site cross-site': { 'sec-fetch-site': 'cross-site' },
      'another loopback port': { origin: `http://127.0.0.1:${port + 1}` }, 'another loopback name and port': { origin: 'http://localhost:1' },
    };
    for (const [name, headers] of Object.entries(hostile)) {
      const r = await post('/api/tui/session', '{}', headers);
      expect(r.status, name).toBe(403);
      expect(JSON.parse(r.body).error, name).toBe('Forbidden origin');
    }
    const foreignHost = await rawPost('/api/tui/session', '{}', 'Content-Length: 2\r\nOrigin: http://127.0.0.1:1\r\nHost: evil.example:80\r\n');
    expect(foreignHost.status).toBe(403);
    const dupOrigin = await rawPost('/api/tui/session', '{}', `Content-Length: 2\r\nOrigin: http://127.0.0.1:${port}\r\nOrigin: https://evil.example\r\n`);
    expect(dupOrigin.status).toBe(403);
    expect(spy).not.toHaveBeenCalled();
    const own = await post('/api/tui/session', '{}', { origin: `http://127.0.0.1:${port}` });
    expect(own.status).toBe(201);
    expect(spy).toHaveBeenCalledTimes(1);
    spy.mockRestore();
  });

  it('the preview CSRF double-submit refuses a missing, forged or header-less token', async () => {
    const issued = await fetch(base + '/api/csrf-token');
    const cookie = (issued.headers as Headers).getSetCookie?.()[0] ?? '';
    const token = JSON.parse(await issued.text()).csrfToken as string;
    expect(cookie).toMatch(new RegExp(`^x-csrf-token=${token}\\.[0-9a-f]{64};`));
    const run = JSON.stringify({ code: '<html></html>' });
    const refused: Array<[string, Record<string, string>]> = [
      ['no token', {}], ['forged pair', { 'x-csrf-token': 'a', cookie: 'x-csrf-token=a.b' }],
      ['cookie only', { cookie }], ['header only', { 'x-csrf-token': token }],
      ['token from elsewhere with the real cookie', { 'x-csrf-token': 'f'.repeat(64), cookie }],
    ];
    for (const [name, headers] of refused) {
      const r = await post('/api/sandbox/run', run, headers);
      expect(r.status, name).toBe(403);
      expect(JSON.parse(r.body).error, name).toBe('invalid csrf token');
    }
    const ok = await post('/api/sandbox/run', run, { 'x-csrf-token': token, cookie });
    expect(ok.status).toBe(200);
    expect(JSON.parse(ok.body).url).toBe('/preview?version=1');
  });

  it('unknown routes and wrong methods are 404; oversized headers 431; a bad request line 400', async () => {
    for (const [method, p] of [['GET', '/nope'], ['GET', '/api/nope'], ['GET', '/api/export'], ['DELETE', '/api/tui/session'], ['PUT', '/api/tui/session/x/input'], ['GET', '/api/tui/session//input']] as const) {
      const r = await call(base, method, p, method === 'GET' ? undefined : '{}');
      expect(r.status, `${method} ${p}`).toBe(404);
      expect(JSON.parse(r.body).error).toBe('Not found');
    }
    expect((await raw(port, `GET /health HTTP/1.1\r\nHost: 127.0.0.1:${port}\r\nX-A: ${'a'.repeat(20_000)}\r\n\r\n`)).status).toBe(431);
    expect((await raw(port, `GET /health HTTP/1.1\r\nHost: 127.0.0.1:${port}\r\n${Array.from({ length: 60 }, (_, i) => `X-${i}: ${'b'.repeat(300)}\r\n`).join('')}\r\n`)).status).toBe(431);
    expect((await raw(port, '@ /health HTTP/1.1\r\nHost: 127.0.0.1:${port}\r\n\r\n')).status).toBe(400);
    expect((await call(base, 'GET', '/health')).status).toBe(200);
  });

  it('an unknown session is a typed 404 and one session never sees another\'s input', async () => {
    for (const [method, suffix] of [['GET', '/status'], ['POST', '/input'], ['POST', '/actions/a/confirm'], ['POST', '/cancel'], ['GET', '/artist-review']] as const) {
      const r = await call(base, method, `/api/tui/session/nope${suffix}`, method === 'POST' ? JSON.stringify({ mode: 'chat', text: 'x' }) : undefined);
      expect(r.status, suffix).toBe(404);
      expect(JSON.parse(r.body).error, suffix).toBe('Unknown TUI session: nope');
    }
    const a = await create(); const b = await create();
    expect(a).not.toBe(b);
    const before = (await call(base, 'GET', `/api/tui/session/${b}/status`)).body;
    const streamB = sseFor(base, b, 900);
    const mark = `MARK-FOR-A-${Date.now()}`;
    expect((await post(`/api/tui/session/${a}/input`, JSON.stringify({ mode: 'chat', clientIntent: 'chat', text: mark }))).status).toBe(200);
    expect(await streamB).not.toContain(mark);
    expect((await call(base, 'GET', `/api/tui/session/${b}/status`)).body).toBe(before);
    expect((await call(base, 'GET', `/api/tui/session/${a}/status`)).body).toContain(a);
    expect((await call(base, 'GET', `/api/tui/session/${b}/status`)).body).not.toContain(a);
  });

  it('stop() leaves no listening socket', async () => {
    const other = new TuiBridgeServer(new TuiBridgeService(), { host: '127.0.0.1', port: 0 });
    await other.start();
    const otherPort = (other as unknown as PortHolder).server.address().port;
    expect((await call(`http://127.0.0.1:${otherPort}`, 'GET', '/health')).status).toBe(200);
    await other.stop();
    await expect(call(`http://127.0.0.1:${otherPort}`, 'GET', '/health')).rejects.toThrow();
  });
});

describe('sinter serve (the real binary): paths, shutdown, secrets', () => {
  let child: ChildProcess | undefined; let base = ''; let dir = ''; let out = ''; let port = 0;
  const outside = ['escape1.html', 'escape2.html', 'escape4.html', 'escape5.html', 'escape6.zip', 'escape-target.html'];

  const start = (): Promise<void> => new Promise((resolve, reject) => {
    base = `http://127.0.0.1:${port}`;
    const env = fakeProviderEnv({ baseUrl: 'http://127.0.0.1:9/v1' }, { home: path.join(dir, 'home'), stateRoot: path.join(dir, 'state'), projectRoot: dir });
    // The real export limiter (10 per hour per address) would hide the path verdicts behind 429s.
    env.LIMINAL_RATE_LIMIT_EXPORT = '1000';
    child = spawn(process.execPath, [path.resolve('bin/sinter'), 'serve', String(port)], { cwd: dir, env });
    let seen = '';
    child.stdout!.on('data', (d: Buffer) => { out += d; seen += d; if (/Listening|Server running/.test(seen)) resolve(); });
    child.stderr!.on('data', (d: Buffer) => { out += d; seen += d; });
    const timer = setTimeout(() => reject(new Error(`never listened: ${seen.slice(-400)}`)), 60_000);
    child.on('exit', (c) => { clearTimeout(timer); reject(new Error(`serve exited ${c}: ${seen.slice(-400)}`)); });
  });
  const walk = (d: string): string[] => readdirSync(d, { withFileTypes: true })
    .flatMap((e) => e.isDirectory() ? walk(path.join(d, e.name)) : [path.relative(dir, path.join(d, e.name))]);
  const projectFiles = (): string[] => walk(dir).filter((f) => !/^(home|state)\//.test(f)).sort();

  beforeAll(async () => {
    dir = mkdtempSync(path.join(tmpdir(), 'u2-serve-'));
    mkdirSync(path.join(dir, 'gui', 'sub'), { recursive: true }); mkdirSync(path.join(dir, 'output', 'sub'), { recursive: true });
    writeFileSync(path.join(dir, 'gui', 'index.html'), '<h1>gui</h1>'); writeFileSync(path.join(dir, 'gui', 'sub', 'app.js'), 'console.log(1)');
    writeFileSync(path.join(dir, 'secret.txt'), 'SECRET-OUTSIDE');
    symlinkSync(path.join(dir, 'secret.txt'), path.join(dir, 'gui', 'link.html'));
    symlinkSync(path.join(dir, 'escape-target.html'), path.join(dir, 'output', 'link.html'));
    symlinkSync(path.join(dir, 'secret.txt'), path.join(dir, 'gui', 'dangling.js'));
    port = await freePort();
    await start();
  });
  afterAll(() => {
    child?.kill('SIGKILL');
    rmSync(dir, { recursive: true, force: true });
  });

  it('/gui/* serves only files inside gui/: traversal, absolute, symlink and encoded forms are refused', async () => {
    for (const p of ['/gui/..%2fsecret.txt', '/gui/sub%2f..%2f..%2fsecret.txt', '/gui/%2fetc%2fpasswd', '/gui/%00', '/gui/%ff%fe',
      '/gui/link.html', '/gui/dangling.js', '/gui/%2e%2e/secret.txt', '/gui/C:%5cWindows%5cwin.ini', '/gui/sub%5c..%5csecret.txt']) {
      const r = await call(base, 'GET', p);
      expect([400, 404], p).toContain(r.status);
      expect(r.body, p).not.toContain('SECRET-OUTSIDE');
    }
    expect((await call(base, 'GET', '/gui/index.html')).body).toBe('<h1>gui</h1>');
    expect((await call(base, 'GET', '/gui/sub/app.js')).status).toBe(200);
    expect((await call(base, 'GET', '/vendor/../package.json')).status).toBe(404);
  });

  it('/api/export never writes outside output/, whatever the path, name or symlink says', async () => {
    const issued = await fetch(base + '/api/csrf-token');
    const cookie = (issued.headers as Headers).getSetCookie?.()[0] ?? '';
    const headers = { 'x-csrf-token': JSON.parse(await issued.text()).csrfToken as string, cookie };
    // The exporter runs its own document validation on top of the route's; this is a known-good page.
    const code = (await import('../../helpers/fakeProviderServer.js')).LIVELY_HTML;
    const refused: Array<[string, Record<string, unknown>, number]> = [
      ['relative ..', { code, outputPath: '../escape1.html' }, 400], ['absolute path outside', { code, outputPath: path.join(dir, 'escape2.html') }, 400],
      ['/tmp', { code, outputPath: '/tmp/u2-escape3.html' }, 400], ['inner ..', { code, outputPath: 'sub/../../escape4.html' }, 400],
      ['symlink inside output/', { code, outputPath: 'link.html' }, 400], ['same symlink, absolute', { code, outputPath: path.join(dir, 'output', 'link.html') }, 400],
      ['project name with ..', { code, projectName: '../escape5' }, 400], ['project name with a separator', { code, projectName: 'a/b' }, 400],
      ['NUL byte', { code, outputPath: 'a\0../x' }, 400], ['zip ..', { format: 'zip', iterations: [{ version: 1, code: 'x' }], outputPath: '../escape6.zip' }, 400],
      ['outputPath of the wrong type', { code, outputPath: 5 }, 400], ['unknown format', { format: 'pdf', code }, 400],
      ['no code', { format: 'html' }, 400], ['code of the wrong type', { code: { a: 1 } }, 400],
    ];
    for (const [name, body, status] of refused) {
      const r = await call(base, 'POST', '/api/export', JSON.stringify(body), headers);
      expect(r.status, name).toBe(status);
      expect(typeof JSON.parse(r.body).error, name).toBe('string');
    }
    for (const body of ['[1]', 'null', '{bad']) expect((await call(base, 'POST', '/api/export', body, headers)).status).toBe(400);
    expect(projectFiles().filter((f) => f.startsWith('output/'))).toEqual(['output/link.html']);
    // A document the exporter's own validation rejects is a 400 that carries its reason, not a 500.
    const rejected = await call(base, 'POST', '/api/export', JSON.stringify({ code: 'function setup() {' }), headers);
    expect(rejected.status, rejected.body).toBe(400);
    expect(JSON.parse(rejected.body).error).toMatch(/^Code validation failed: /);
    expect(projectFiles().filter((f) => f.startsWith('output/'))).toEqual(['output/link.html']);
    // The two legal spellings do write, inside output/.
    expect((await call(base, 'POST', '/api/export', JSON.stringify({ code, outputPath: 'sub/ok.html' }), headers)).status).toBe(200);
    expect(existsSync(path.join(dir, 'output', 'sub', 'ok.html'))).toBe(true);
    expect((await call(base, 'POST', '/api/export', JSON.stringify({ code, projectName: 'named' }), headers)).status).toBe(200);
    expect(existsSync(path.join(dir, 'output', 'named.html'))).toBe(true);
    for (const f of outside) expect(existsSync(path.join(dir, f)), f).toBe(false);
    expect(existsSync('/tmp/u2-escape3.html')).toBe(false);
  });

  it('unknown sessions and malformed input are typed errors; no secret reaches a response or the log', async () => {
    const unknown = await call(base, 'POST', '/api/tui/session/nope/input', JSON.stringify({ mode: 'chat', text: 'x' }));
    expect(unknown.status).toBe(404);
    expect(JSON.parse(unknown.body).error).toBe('Unknown TUI session: nope');
    const created = await call(base, 'POST', '/api/tui/session', '{}');
    expect(created.status).toBe(201);
    const sid = JSON.parse(created.body).sessionId as string;
    const wrongType = await call(base, 'POST', `/api/tui/session/${sid}/input`, JSON.stringify({ mode: 'chat', text: 5 }));
    expect(wrongType.status).toBe(400);
    expect(JSON.parse(wrongType.body).error).toBe('Input request must carry a string text.');
    const secrets = ['sk-SECRET-TOKEN-123', 'TEXT-SECRET-MARK'];
    const replies = [unknown.body, created.body, wrongType.body,
      (await call(base, 'POST', `/api/tui/session/${sid}/artist-review/checkpoints`, JSON.stringify({ action: { type: 'approve' } }), { authorization: 'Bearer sk-SECRET-TOKEN-123' })).body,
      (await call(base, 'POST', '/api/tui/session/nope/input', JSON.stringify({ mode: 'chat', text: secrets[1] }), { authorization: 'sk-SECRET-TOKEN-123' })).body];
    for (const s of secrets) {
      for (const r of replies) expect(r, s).not.toContain(s);
      expect(out, s).not.toContain(s);
    }
    expect(out).not.toContain('fake-key');
  });

  it('SIGTERM shuts the server down: no listening socket, no child process', async () => {
    const pid = child!.pid!;
    expect(spawnSync('pgrep', ['-P', String(pid)]).stdout.toString().trim()).toBe('');
    const exited = new Promise((ok) => child!.on('exit', ok));
    child!.kill('SIGTERM');
    expect(await exited).toBe(0);
    await expect(call(base, 'GET', '/health')).rejects.toThrow();
    expect(() => process.kill(pid, 0)).toThrow();
    child = undefined;
  });
});
