import { execFileSync } from 'node:child_process';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { afterEach, expect, it, vi } from 'vitest';
import { GitIntegration } from '../../src/git/GitIntegration.js';
import { GitService } from '../../src/git/GitService.js';

afterEach(() => vi.restoreAllMocks());

it('restores only this run’s indexed and untracked changes even if another stash arrives during cleanup', async () => {
  const cwd = await fs.mkdtemp(path.join(os.tmpdir(), 'sinter-real-git-'));
  const git = (...args: string[]) => execFileSync('git', args, { cwd, encoding: 'utf-8' }).trim();
  const write = (name: string, contents: string) => fs.writeFile(path.join(cwd, name), contents);
  try {
    git('init', '-b', 'main');
    git('config', 'user.name', 'Sinter Fixture');
    git('config', 'user.email', 'fixture@example.test');
    git('config', 'commit.gpgsign', 'false');
    await write('mine.txt', 'baseline');
    await write('other.txt', 'baseline');
    git('add', '.');
    git('commit', '-m', 'baseline');
    await write('mine.txt', 'index content');
    git('add', 'mine.txt');
    await write('mine.txt', 'working content');
    await write('scratch.txt', 'untracked content');

    const integration = new GitIntegration({ enabled: true, branchPerRun: true }, cwd);
    expect((await integration.startRun('example')).isOk()).toBe(true);
    expect(git('status', '--porcelain')).toBe('');
    const mine = git('rev-parse', 'refs/stash');
    let other: string | undefined;
    const apply = GitService.prototype.stashApply;
    vi.spyOn(GitService.prototype, 'stashApply').mockImplementationOnce(async function (this: GitService, hash) {
      await write('other.txt', 'new unrelated work');
      git('stash', 'push', '-m', 'new unrelated stash');
      other = git('rev-parse', 'refs/stash');
      await apply.call(this, hash);
    });
    expect((await integration.endRun('complete')).isOk()).toBe(true);
    expect(other).toBeDefined();
    expect(git('branch', '--show-current')).toBe('main');
    expect(git('show', ':mine.txt')).toBe('index content');
    expect(await fs.readFile(path.join(cwd, 'mine.txt'), 'utf8')).toBe('working content');
    expect(await fs.readFile(path.join(cwd, 'scratch.txt'), 'utf8')).toBe('untracked content');
    expect(await fs.readFile(path.join(cwd, 'other.txt'), 'utf8')).toBe('baseline');
    expect(git('stash', 'list', '--format=%H').split('\n')).toEqual([other, mine]);
  } finally {
    await fs.rm(cwd, { recursive: true, force: true });
  }
});
