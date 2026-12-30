/**
 * UltraQA U1: hostile input and key preflight against the REAL `bin/sinter generate`. Each case is a scenario that was
 * run first as an exploratory probe on base (audits/wave5-U1-ultraqa-generate.md); what is asserted is what a user
 * must be able to rely on: a plain usage error, a non-zero exit, nothing written outside -o, unrelated files untouched.
 */
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { LIVELY_HTML, goodJudgeReply, startFakeProvider, type FakeProvider } from '../../helpers/fakeProviderServer.js';
import { u1Args, u1Cleanup, u1Files, u1Project, u1Run, u1TreeHashes } from './ultraqaGenerateHarness.js';

vi.setConfig({ testTimeout: 290_000, hookTimeout: 290_000 });
const STACK = /^\s+at .+\(file:/m;
const say = (out: string) => out.replace(/\s+/g, ' ');

describe('generate: malformed input', () => {
  let p: ReturnType<typeof u1Project>;
  beforeAll(() => { p = u1Project('input', null); });
  afterAll(() => u1Cleanup(p));

  it('an unknown flag is a usage error, not a run', async () => {
    const r = await u1Run(p, ['--nope', ...u1Args(p)], {}, false);
    expect(r.status).toBe(1);
    expect(r.out).toContain('Unknown option: --nope');
    expect(r.out).toContain('sinter --help');
    expect(existsSync(p.out())).toBe(false);
  });
  it('--max-iterations refuses non-numeric, fractional, zero and out-of-range values by name', async () => {
    for (const bad of ['abc', '', '2.5', '0']) {
      const r = await u1Run(p, u1Args(p, ['-m', bad]), {}, false);
      expect(r.status, bad).toBe(1);
      expect(r.out, bad).toContain('Invalid value for --max-iterations (-m): expected a positive integer.');
    }
    const nine = await u1Run(p, u1Args(p, ['-m', '9']), {}, false);
    expect(nine.status).toBe(1);
    expect(nine.out).toContain('--max-iterations must be an integer between 1 and 5');
    expect(existsSync(p.out())).toBe(false);
  });
  it('a missing or empty prompt is refused before anything is created', async () => {
    for (const args of [['-o', p.out(), '--domain', 'html'], ['-o', p.out(), '--domain', 'html', '']]) {
      const r = await u1Run(p, args, {}, false);
      expect(r.status).toBe(1);
      expect(r.out).toContain('Error: --prompt is required');
    }
    expect(existsSync(p.out())).toBe(false);
  });
  it('--output that names an existing file is refused and the file is left alone', async () => {
    const file = path.join(p.dir, 'not-a-dir'); writeFileSync(file, 'keep me');
    const r = await u1Run(p, u1Args(p).map((a) => (a === p.out() ? file : a)), {}, false);
    expect(r.status).toBe(1);
    expect(r.out).toContain(`Error: --output ${file} exists and is not a directory.`);
    expect(readFileSync(file, 'utf8')).toBe('keep me');
  });
});

describe('generate: odd briefs and odd targets', () => {
  let fake: FakeProvider; let p: ReturnType<typeof u1Project>;
  const outside = path.join(tmpdir(), `u1-abs-${process.pid}`);
  beforeAll(async () => { fake = await startFakeProvider({ judge: () => goodJudgeReply(0.8) }); p = u1Project('odd', fake); });
  afterAll(async () => { await fake.close(); u1Cleanup(p); rmSync(outside, { recursive: true, force: true }); });

  it('bidi controls and zero-width characters reach the model unchanged (a trailing BOM is dropped) and the piece validates', async () => {
    const brief = 'a slow orbit\u202E of colored light \u202Eexe.pgn\u00A0 \u200B\u200C\u2060\uFEFF';
    const r = await u1Run(p, u1Args(p, [], brief));
    expect(r.status, r.out.slice(-800)).toBe(0);
    expect(fake.generated).toHaveLength(1);
    expect(fake.generated[0].user.startsWith(`BEGIN_OPERATOR_BRIEF\n${brief.slice(0, -1)}\nEND_OPERATOR_BRIEF\n\nCANONICAL CREATIVE INTELLIGENCE CONTRACT`)).toBe(true);
    const [source] = u1Files(path.join(p.out(), 'artifacts')).filter((f) => f.endsWith('/source.txt'));
    expect(readFileSync(path.join(p.out(), 'artifacts', source), 'utf8')).toBe(LIVELY_HTML);
  });
  it('a 100k-character brief generates', async () => {
    const before = fake.generated.length;
    const r = await u1Run(p, u1Args(p, [], 'draw '.repeat(20_000)), {}, true, 150_000);
    expect(r.status, r.out.slice(-800)).toBe(0);
    expect(fake.generated[before].user.length).toBeGreaterThan(100_000);
  });
  it('--output outside the project writes only there', async () => {
    const before = new Set(u1Files(p.dir));
    const r = await u1Run(p, u1Args(p).map((a) => (a === p.out() ? outside : a)));
    expect(r.status, r.out.slice(-800)).toBe(0);
    expect(u1Files(outside).filter((f) => f.endsWith('/source.txt'))).toHaveLength(1);
    // Away from -o the run touches only its own bookkeeping (the project store, the gallery) plus HOME and the state root.
    expect(u1Files(p.dir).filter((f) => !before.has(f) && !/^(\.sinter|\.omx|gallery|home|state)\//.test(f))).toEqual([]);
  });
});

describe('generate: no key, corrupt config', () => {
  let p: ReturnType<typeof u1Project>;
  const loopback = { LIMINAL_LLM_BASE_URL: 'http://127.0.0.1:9/v1', LIMINAL_LLM_MODEL: 'gpt-5.4' };
  const config = () => path.join(p.home, '.sinter', 'config.json');
  beforeAll(() => { p = u1Project('nokey', null); });
  afterAll(() => u1Cleanup(p));

  it('an empty HOME with no key stops at the documented preflight', async () => {
    const r = await u1Run(p, u1Args(p), {}, false);
    expect(r.status).toBe(1);
    expect(say(r.out)).toContain('Missing API key for anthropic. Set ANTHROPIC_API_KEY or run: sinter provider set-key anthropic <KEY> --use');
    expect(existsSync(p.out())).toBe(false);
  });
  it('a blank key against a loopback server that is down fails at connect, with no stack', async () => {
    for (const key of ['', '   ']) {
      const q = u1Project(`down-${key.length}`, null); // a fresh state root: a second run of one prompt meets the first's unknown outcome
      try {
        const r = await u1Run(q, u1Args(q), { ...loopback, LIMINAL_LLM_API_KEY: key }, false);
        expect(r.status, JSON.stringify(key)).toBe(1);
        expect(r.out).toMatch(/Could not reach the model server at 127\.0\.0\.1:9/);
        expect(r.out).not.toMatch(STACK);
      } finally { u1Cleanup(q); }
    }
  });
  it('a corrupt config is a typed, named error naming the file', async () => {
    for (const [body, message] of [['{not json', 'USER_CONFIG_INVALID: ' + config() + ': Expected property name'],
      ['[]', 'USER_CONFIG_INVALID: ' + config() + ': Invalid user config structure']] as const) {
      mkdirSync(path.dirname(config()), { recursive: true }); writeFileSync(config(), body);
      const r = await u1Run(p, u1Args(p), { ...loopback, LIMINAL_LLM_API_KEY: 'k' }, false);
      expect(r.status, body).toBe(1);
      expect(say(r.out)).toContain('Error: ' + message);
      // The clear line is the whole story: no role-config stack above it unless SINTER_DEBUG is set.
      expect(r.out).not.toMatch(STACK);
    }
  });
});

describe('generate: a dirty worktree', () => {
  it('leaves modified and untracked files byte-identical', async () => {
    const fake = await startFakeProvider({ judge: () => goodJudgeReply(0.8) });
    const p = u1Project('dirty', fake);
    try {
      writeFileSync(path.join(p.dir, 'src', 'main.js'), 'console.log("modified, uncommitted");\n');
      writeFileSync(path.join(p.dir, 'notes.txt'), 'untracked\n');
      const before = u1TreeHashes(p.dir);
      const r = await u1Run(p, u1Args(p));
      expect(r.status, r.out.slice(-800)).toBe(0);
      const after = u1TreeHashes(p.dir);
      expect(Object.keys(before).filter((f) => before[f] !== after[f])).toEqual([]);
      expect(after['notes.txt']).toBe(Buffer.from('untracked\n').toString('base64'));
    } finally { await fake.close(); u1Cleanup(p); }
  });
});
