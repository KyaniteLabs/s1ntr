/**
 * UltraQA U1: Ctrl-C (SIGINT) and SIGTERM against the REAL `bin/sinter generate`, then the rerun.
 * A hung fake provider holds the run in the generation turn or the judge turn; the signal goes to the CLI process
 * alone (harder than a terminal's whole foreground group). What must hold: a prompt exit with 130/143 and a line
 * that says how to resume, no process left behind
 * with the project as its cwd, no second dispatch of an attempt whose outcome is unknown, and a resume that works.
 */
import { spawn, spawnSync } from 'node:child_process';
import { existsSync, readdirSync, readlinkSync, realpathSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterAll, describe, expect, it, vi } from 'vitest';
import { fakeProviderEnv, goodJudgeReply, runSinterAsync, startFakeProvider } from '../../helpers/fakeProviderServer.js';
import { u1Args, u1Cleanup, u1Project } from './ultraqaGenerateHarness.js';

vi.setConfig({ testTimeout: 290_000, hookTimeout: 290_000 });
const bin = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../../bin/sinter');
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
type Project = ReturnType<typeof u1Project>;
const envOf = (fake: { baseUrl: string }, p: Project) => fakeProviderEnv(fake, { home: p.home, stateRoot: p.state, projectRoot: p.dir });
/** Processes whose cwd is inside `dir`, whatever their process group (the browser is not a group member). */
const procsUnder = (dir: string) => {
  const resolvedDir = existsSync(dir) ? realpathSync(dir) : dir;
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

async function interrupt(p: Project, phase: 'generate' | 'judge', signal: NodeJS.Signals) {
  const fake = await startFakeProvider(phase === 'judge' ? { respond: (c) => c.images > 0, judge: () => goodJudgeReply(0.8) } : { respond: () => true });
  try {
    const child = spawn(process.execPath, [bin, 'generate', ...u1Args(p)], { cwd: p.dir, env: envOf(fake, p), stdio: ['ignore', 'ignore', 'pipe'] });
    let said = ''; child.stderr?.on('data', (d) => { said += d; });
    const t0 = Date.now();
    while ((phase === 'judge' ? fake.judged.length : fake.generated.length) === 0 && Date.now() - t0 < 60_000) await sleep(50);
    await sleep(1500);
    const exit = new Promise<string | number | null>((resolve) => child.on('exit', (code, sig) => resolve(sig ?? code)));
    const t1 = Date.now(); child.kill(signal);
    const how = await Promise.race([exit, sleep(10_000).then(() => null)]);
    if (how === null) child.kill('SIGKILL');
    await sleep(500);
    return { how: how as string | number | null, exitMs: Date.now() - t1, orphans: procsUnder(p.dir), said };
  } finally { await fake.close(); }
}

async function rerun(p: Project, more: string[] = []) {
  const fake = await startFakeProvider({ judge: () => goodJudgeReply(0.8) });
  try {
    const r = await runSinterAsync(['generate', ...u1Args(p, more)], envOf(fake, p), p.dir);
    return { r, generated: fake.generated.length, judged: fake.judged.length };
  } finally { await fake.close(); }
}

describe.each(['SIGINT', 'SIGTERM'] as const)('generate interrupted with %s', (signal) => {
  let p: Project;
  afterAll(() => u1Cleanup(p));

  it('exits at once during the generation turn, leaves nothing behind, and resumes with --retry-unknown', async () => {
    p = u1Project(`sig-gen-${signal}`, null);
    const first = await interrupt(p, 'generate', signal);
    // 128 + signal number, as a shell reports it: a script must never read Ctrl-C as a finished run.
    expect(first.how).toBe(signal === 'SIGINT' ? 130 : 143);
    expect(first.said).toContain(`Interrupted by ${signal}`);
    expect(first.said).toContain('--retry-unknown');
    expect(first.exitMs).toBeLessThan(5000);
    expect(first.orphans).toBe(0);
    const plain = await rerun(p);
    expect(plain.r.status).toBe(1);
    expect(plain.generated).toBe(0);
    expect(plain.r.out).toContain('EFFECT_OUTCOME_UNRESOLVED');
    expect(plain.r.out).toContain('Re-run with --retry-unknown');
    const resumed = await rerun(p, ['--retry-unknown']);
    expect(resumed.r.status, resumed.r.out.slice(-900)).toBe(0);
    expect(resumed.generated).toBe(1);
  });
});

describe('generate interrupted with SIGTERM during the judge turn', () => {
  let p: Project;
  afterAll(() => u1Cleanup(p));

  it('exits at once once frames exist, leaves no browser behind, and resumes with --retry-unknown', async () => {
    p = u1Project('sig-judge', null);
    const first = await interrupt(p, 'judge', 'SIGTERM');
    expect(first.how).toBe(143);
    expect(first.said).toContain('Interrupted by SIGTERM');
    expect(first.exitMs).toBeLessThan(5000);
    expect(first.orphans).toBe(0);
    const resumed = await rerun(p, ['--retry-unknown']);
    expect(resumed.r.status, resumed.r.out.slice(-900)).toBe(0);
    expect(resumed.generated).toBe(1);
    expect(resumed.judged).toBe(1);
  });
});

describe('generate interrupted twice in a row', () => {
  it('then dispatches exactly one generation and one judge call', async () => {
    const p = u1Project('sig-twice', null);
    try {
      const fake = await startFakeProvider({ respond: () => true });
      // The second attempt needs --retry-unknown: a plain rerun of an interrupted brief is refused before any dispatch.
      for (const [signal, more] of [['SIGINT', []], ['SIGTERM', ['--retry-unknown']]] as const) {
        const child = spawn(process.execPath, [bin, 'generate', ...u1Args(p, [...more])], { cwd: p.dir, env: envOf(fake, p), stdio: 'ignore' });
        const exit = new Promise<string | number | null>((resolve) => child.on('exit', (code, sig) => resolve(sig ?? code)));
        const seen = fake.calls.length; // one provider for both runs: wait for THIS run's own first call
        const t0 = Date.now();
        while (fake.calls.length === seen && Date.now() - t0 < 60_000) await sleep(50);
        expect(fake.calls.length, 'the attempt never reached the provider').toBe(seen + 1);
        child.kill(signal);
        const how = await Promise.race([exit, sleep(10_000).then(() => null)]);
        if (how === null) child.kill('SIGKILL');
        expect(how).toBe(signal === 'SIGINT' ? 130 : 143);
        await sleep(300);
      }
      await fake.close();
      expect(fake.calls.length).toBe(2);
      expect(procsUnder(p.dir)).toBe(0);
      const resumed = await rerun(p, ['--retry-unknown']);
      expect(resumed.r.status, resumed.r.out.slice(-900)).toBe(0);
      expect(resumed.generated).toBe(1);
      expect(resumed.judged).toBe(1);
    } finally { u1Cleanup(p); }
  });
});
