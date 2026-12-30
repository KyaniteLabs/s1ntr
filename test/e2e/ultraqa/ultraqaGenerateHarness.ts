/**
 * Shared setup for the UltraQA adversarial `sinter generate` tests: a throwaway project directory (a git repo, so the
 * worktree can be dirtied), an isolated HOME and state root, and the real binary pointed at a fake provider.
 */
import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fakeProviderEnv, runSinterAsync, type FakeProvider } from '../../helpers/fakeProviderServer.js';

export interface U1Project {
  readonly dir: string;
  readonly home: string;
  readonly state: string;
  /** CLI env; `provider: false` removes every trace of the fake provider (no key, no base URL). */
  env(extra?: Record<string, string | undefined>, provider?: boolean): NodeJS.ProcessEnv;
  out(name?: string): string;
}

const BRIEF = 'a slow orbit of colored light';

export function u1Project(name: string, fake: Pick<FakeProvider, 'baseUrl'> | null): U1Project {
  const dir = mkdtempSync(path.join(tmpdir(), `u1-${name}-`));
  const home = path.join(dir, 'home'); const state = path.join(dir, 'state');
  mkdirSync(home, { recursive: true }); mkdirSync(state, { recursive: true });
  mkdirSync(path.join(dir, 'src')); writeFileSync(path.join(dir, 'src', 'main.js'), 'console.log("unrelated");\n');
  const git = (...a: string[]) => spawnSync('git', ['-C', dir, ...a], { env: { ...process.env, GIT_CONFIG_NOSYSTEM: '1', HOME: home } });
  git('init', '-q'); git('add', '-A');
  git('-c', 'user.name=u1', '-c', 'user.email=u1@localhost', 'commit', '-qm', 'base');
  return {
    dir, home, state,
    env(extra = {}, provider = true) {
      const env = fake ? fakeProviderEnv(fake, { home, stateRoot: state, projectRoot: dir })
        : fakeProviderEnv({ baseUrl: 'http://127.0.0.1:9/v1' }, { home, stateRoot: state, projectRoot: dir });
      if (!provider) for (const k of Object.keys(env)) if (/^LIMINAL_LLM_|^SINTER_LLM_/.test(k)) delete env[k];
      for (const [k, v] of Object.entries(extra)) { if (v === undefined) delete env[k]; else env[k] = v; }
      return env;
    },
    out: (n = 'out') => path.join(dir, n),
  };
}

export function u1Run(p: U1Project, args: string[], extra: Record<string, string | undefined> = {}, provider = true, timeoutMs = 240_000) {
  return runSinterAsync(['generate', ...args], p.env(extra, provider), p.dir, timeoutMs);
}

/** `-o out --domain html <brief>`: the plain happy-path invocation every hostile scenario perturbs. */
export const U1_BRIEF = BRIEF;
export const u1Args = (p: U1Project, more: string[] = [], brief = BRIEF): string[] => ['-o', p.out(), '--domain', 'html', ...more, brief];

/** path -> base64 bytes of every regular file under `root` (skipping .git): to prove a run left unrelated files alone. */
export function u1TreeHashes(root: string): Record<string, string> {
  const out: Record<string, string> = {};
  const walk = (d: string) => { for (const e of readdirSync(d, { withFileTypes: true })) {
    const f = path.join(d, e.name);
    if (e.isDirectory()) { if (e.name !== '.git') walk(f); } else if (e.isFile()) out[path.relative(root, f)] = readFileSync(f).toString('base64');
  } };
  walk(root); return out;
}

export function u1Files(root: string): string[] {
  if (!statSync(root, { throwIfNoEntry: false })) return [];
  return readdirSync(root, { recursive: true, withFileTypes: true }).filter((e) => e.isFile()).map((e) => String(e.parentPath.slice(root.length + 1)) + '/' + e.name).sort();
}

export function u1Cleanup(p: U1Project): void { rmSync(p.dir, { recursive: true, force: true }); }
