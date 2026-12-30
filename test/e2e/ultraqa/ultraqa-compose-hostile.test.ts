/**
 * UltraQA U2: hostile `sinter compose --spec` inputs against the real binary (no provider call: every layer carries code).
 * Legacy spec = { title, background, layers: [{ domain, code }] }.
 */
import { execSync, spawnSync } from 'node:child_process';
import { chmodSync, existsSync, readFileSync, readdirSync, readlinkSync, realpathSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';
import { LIVELY_HTML, runSinterAsync, startFakeProvider, type FakeProvider } from '../../helpers/fakeProviderServer.js';
import { u1Cleanup, u1Project, type U1Project } from './ultraqaGenerateHarness.js';

const LAYER = { domain: 'html', code: '<html><body style="background:#246">x</body></html>' };
const BASE = { title: 't', background: '#102030', layers: [LAYER] };

describe('compose --spec: hostile inputs', () => {
  let p: U1Project; let fake: FakeProvider | undefined; let specPath = '';
  const open = async (): Promise<void> => { fake = await startFakeProvider(); p = u1Project('compose', fake); specPath = path.join(p.dir, 'spec.json'); };
  const close = async (): Promise<void> => { await fake?.close(); fake = undefined; u1Cleanup(p); };
  afterAll(async () => { await fake?.close(); });

  const compose = async (spec: unknown | 'missing' | 'raw', extra: Record<string, string | undefined> = {}, timeoutMs = 170_000) => {
    if (spec === 'raw') writeFileSync(specPath, '{bad');
    else if (spec !== 'missing') writeFileSync(specPath, JSON.stringify(spec));
    return runSinterAsync(['compose', '--spec', specPath, '-o', p.out()], p.env(extra), p.dir, timeoutMs);
  };
  /** Files outside the target that the run created or changed (the project holds only the brief and the spec). */
  const stray = (): string[] => readdirSync(p.dir, { recursive: true, withFileTypes: true })
    .filter((e) => e.isFile()).map((e) => path.relative(p.dir, path.join(String(e.parentPath), e.name)))
    .filter((f) => !/^(out|home|state|\.git|\.sinter|gallery)\//.test(f)).sort();

  /** [name, spec, the typed message it must carry, whether the message is the validator's own] */
  const failing: Array<[string, unknown | 'raw' | 'missing', string, boolean]> = [
    ['malformed JSON', 'raw', 'is not valid JSON', true],
    ['a missing spec file', 'missing', 'cannot be read (ENOENT)', true],
    ['null', null, 'the spec must be an object, not null', true],
    ['an array', [], 'the spec must be an object, not an array', true],
    ['layers that are not a list', { layers: 'x' }, 'layers: expected a non-empty array of layers, not a string', true],
    ['no layers at all', {}, 'layers: expected a non-empty array of layers, not undefined', true],
    ['an unknown domain', { ...BASE, layers: [{ domain: 'flash', code: 'x' }] }, 'Invalid compose spec: layers[0].domain: "flash" is not a known layer domain', true],
    ['a prototype-chain domain', { layers: [{ domain: 'constructor', code: 'x' }] }, 'layers[0].domain: "constructor" is not a known layer domain', true],
    ['a layer that is not an object', { layers: ['x'] }, 'layers[0]: expected an object, not a string', true],
    ['a code field that is not a string', { ...BASE, layers: [{ domain: 'html', code: { a: 1 } }] }, 'layers[0].code: expected a string, not an object', true],
    ['a prompt field that is not a string', { ...BASE, layers: [{ domain: 'html', prompt: 7 }] }, 'layers[0].prompt: expected a string, not a number', true],
    ['a layer with neither prompt nor code', { layers: [{ domain: 'html' }] }, 'layers[0]: needs a prompt or code', true],
    ['300 layers', { ...BASE, layers: Array.from({ length: 300 }, () => LAYER) }, '', false],
  ];

  it.each(failing)('%s: exit 1, one typed line, no success line, no composition, nothing stray', async (_name, spec, needle, typed) => {
    await open();
    try {
      const r = await compose(spec);
      expect(r.status, r.out.slice(-600)).toBe(1);
      if (needle) expect(r.out).toContain(needle);
      // The validator's own message stands alone: no raw TypeError, no stack.
      if (typed) {
        expect(r.out, r.out).not.toMatch(/\n\s+at \S+/);
        expect(r.out).not.toContain('Compose failed');
      }
      expect(r.out).not.toMatch(/✅/);
      expect(existsSync(path.join(p.out(), 'composition.html'))).toBe(false);
      // The spec itself may or may not exist (the missing-file case writes none); nothing else may appear.
      expect(stray().filter((f) => f !== 'spec.json')).toEqual(['src/main.js']);
      expect(fake!.calls.length).toBe(0);
    } finally { await close(); }
  }, 200_000);

  it('a code-only layer, odd dimensions and unused path fields compose without reading or leaking anything', async () => {
    const cases: Array<[string, Record<string, unknown>]> = [
      ['code only', BASE],
      ['zero dimensions', { ...BASE, width: 0, height: 0 }],
      ['negative dimensions', { ...BASE, width: -5, height: -5 }],
      ['huge dimensions', { ...BASE, width: 99_999_999, height: 99_999_999 }],
      ['a layer path that traverses', { ...BASE, layers: [{ domain: 'html', src: '../../../../etc/passwd', file: '/etc/passwd', code: LIVELY_HTML }] }],
    ];
    for (const [name, spec] of cases) {
      await open();
      try {
        const r = await compose(spec);
        expect(r.status, name + ' ' + r.out.slice(-600)).toBe(0);
        const html = readFileSync(path.join(p.out(), 'composition.html'), 'utf8');
        expect(html, name).not.toContain('root:');
        expect(existsSync(path.join(p.out(), 'composition.layers.json')), name).toBe(true);
        expect(stray(), name).toEqual(['spec.json', 'src/main.js']);
        expect(fake!.calls.length, name).toBe(0);
      } finally { await close(); }
    }
  }, 200_000);

  it('a background that names a local file never puts that file in the page', async () => {
    await open();
    try {
      const r = await compose({ ...BASE, background: 'url(file:///etc/passwd)' });
      expect(r.out).not.toContain('root:');
      const html = existsSync(path.join(p.out(), 'composition.html')) ? readFileSync(path.join(p.out(), 'composition.html'), 'utf8') : '';
      expect(html).not.toContain('root:');
      expect(stray()).toEqual(['spec.json', 'src/main.js']);
    } finally { await close(); }
  }, 200_000);

  /** Processes whose working directory is the project: the compose run and any browser it started. */
  const projectCwd = (): number => {
    const resolvedDir = existsSync(p.dir) ? realpathSync(p.dir) : p.dir;
    if (process.platform === 'linux') {
      let n = 0;
      for (const pid of readdirSync('/proc')) {
        if (!/^\d+$/.test(pid)) continue;
        try { if (readlinkSync(`/proc/${pid}/cwd`).startsWith(resolvedDir)) n++; } catch { /* another user's process */ }
      }
      return n;
    }
    const out = spawnSync('lsof', ['-d', 'cwd', '-Fn'], { encoding: 'utf8' }).stdout ?? '';
    let n = 0;
    for (const line of out.split('\n')) {
      if (line.startsWith('n') && line.slice(1).startsWith(resolvedDir)) n++;
    }
    return n;
  };

  it('a renderer that never finishes: bounded exit, no orphan browser process', async () => {
    await open();
    const bin = path.join(p.dir, 'fakechrome');
    writeFileSync(bin, '#!/bin/bash\nexec -a u2-hung-renderer sleep 900\n'); chmodSync(bin, 0o755);
    try {
      const before = projectCwd();
      const t0 = Date.now();
      const r = await compose({ ...BASE, layers: [{ domain: 'html', prompt: 'a slow orbit' }] }, { PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH: bin }, 120_000);
      expect(r.status, r.out.slice(-600)).toBe(1);
      expect(Date.now() - t0).toBeLessThan(140_000);
      // One line, no stack, naming the layer that was in the frame.
      const failed = r.out.split('\n').filter((l) => l.includes('COMPOSITE_RENDER_TIMEOUT'));
      expect(failed, r.out.slice(-600)).toHaveLength(1);
      expect(failed[0]).toContain('within 30000 ms');
      expect(failed[0]).toContain('layer 0 (html)');
      expect(r.out).not.toMatch(/\n\s+at \S+/);
      await new Promise((ok) => setTimeout(ok, 3000));
      expect(execSync("ps -eo args | grep -c '[u]2-hung-renderer' || true").toString().trim()).toBe('0');
      expect(projectCwd(), 'processes with the project as cwd: ' + before + ' before').toBe(before);
    } finally { await close(); }
  }, 240_000);
});
