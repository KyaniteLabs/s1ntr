/**
 * GitService — Core git operations wrapper using simple-git
 *
 * Provides a clean API over git operations:
 * - Repo init and status
 * - Add, commit, log, diff
 * - Branch create/list/delete/checkout
 * - Stash push/pop/list
 *
 * All operations are async and return Sinter-native types
 * (CommitInfo, BranchInfo, DiffResult) rather than raw simple-git responses.
 */

import simpleGit, { type SimpleGit, type StatusResult as GitStatusResult } from 'simple-git';
import { Result, ok, err } from 'neverthrow';
import { GitError } from '../errors/GitError.js';
import { Logger } from '../utils/Logger.js';
import type { CommitInfo, BranchInfo, DiffResult, DiffFile, LogOptions } from './types.js';

export class GitService {
  private git: SimpleGit;
  private baseDir: string;

  constructor(baseDir?: string) {
    this.baseDir = baseDir ?? process.cwd();
    this.git = simpleGit(this.baseDir);
  }

  // ── Repo operations ────────────────────────────────

  /** Initialize a new git repo */
  async init(): Promise<void> {
    const isRepo = await this.isRepo();
    if (isRepo) {
      Logger.debug('GitService', 'Already a git repo, skipping init');
      return;
    }
    await this.git.init();
    Logger.info('GitService', `Initialized git repo in ${this.baseDir}`);
  }

  /** Check if current directory is a git repo */
  async isRepo(): Promise<boolean> {
    try {
      return await this.git.checkIsRepo();
    } catch {
      return false;
    }
  }

  /** Get working tree status */
  async status(): Promise<Result<GitStatusResult, GitError>> {
    try {
      return ok(await this.git.status());
    } catch (e) {
      return err(new GitError('status failed', { cause: e instanceof Error ? e : undefined, retryable: true }));
    }
  }

  // ── Commit operations ──────────────────────────────

  /** Stage files for commit */
  async add(files: string[]): Promise<void> {
    await this.git.add(files);
  }

  /** Stage all changes */
  async addAll(): Promise<void> {
    await this.git.add('-A');
  }

  /** Create a commit */
  async commit(message: string): Promise<CommitInfo> {
    const result = await this.git.commit(message);
    return {
      hash: result.commit,
      date: new Date().toISOString(),
      message,
      author: result.author?.name ?? 'sinter',
    };
  }

  /** Stage all and commit in one step */
  async addAllAndCommit(message: string): Promise<CommitInfo> {
    await this.addAll();
    return this.commit(message);
  }

  // ── Log operations ─────────────────────────────────

  /** Get commit log */
  async log(options?: LogOptions): Promise<CommitInfo[]> {
    const logArgs: string[] = [];
    if (options?.maxCount) {
      logArgs.push(`--max-count=${options.maxCount}`);
    }
    if (options?.branch) {
      logArgs.push(options.branch);
    }
    if (options?.file) {
      logArgs.push('--', options.file);
    }

    const result = await this.git.log(logArgs);
    return result.all.map((entry) => ({
      hash: entry.hash,
      date: entry.date,
      message: entry.message,
      author: entry.author_name ?? 'unknown',
    }));
  }

  /** Get the most recent commit */
  async getLastCommit(): Promise<CommitInfo | null> {
    const commits = await this.log({ maxCount: 1 });
    return commits[0] ?? null;
  }

  /** Get total commit count */
  async getCommitCount(): Promise<number> {
    const result = await this.git.log();
    return result.total;
  }

  // ── Branch operations ──────────────────────────────

  /** Create a new branch */
  async branch(name: string): Promise<BranchInfo> {
    await this.git.checkoutBranch(name, 'HEAD');
    Logger.info('GitService', `Created and checked out branch: ${name}`);
    return {
      name,
      current: true,
      commit: (await this.getLastCommit())?.hash ?? '',
    };
  }

  /** Checkout an existing branch */
  async checkout(branch: string): Promise<void> {
    await this.git.checkout(branch);
    Logger.info('GitService', `Checked out branch: ${branch}`);
  }

  /** Get the current branch name */
  async currentBranch(): Promise<string> {
    const result = await this.status();
    return result.match(
      (s) => s.current ?? 'main',
      () => 'main',
    );
  }

  /** List all branches */
  async listBranches(): Promise<BranchInfo[]> {
    const result = await this.git.branch();
    return result.all.map((name) => ({
      name,
      current: name === result.current,
      commit: '', // Filled on demand via log
    }));
  }

  /** List all local branch names (for checking existence) */
  async branchList(): Promise<string[]> {
    const result = await this.git.branch();
    return result.all;
  }

  /** Delete a branch */
  async deleteBranch(name: string, force = false): Promise<void> {
    const flag = force ? '-D' : '-d';
    await this.git.branch([flag, name]);
    Logger.info('GitService', `Deleted branch: ${name}`);
  }

  // ── Diff operations ────────────────────────────────

  /** Get diff between two refs (defaults to working tree vs HEAD) */
  async diff(from?: string, to?: string): Promise<DiffResult> {
    const args: string[] = ['--numstat', '-z'];
    if (from && to) {
      args.push(`${from}..${to}`);
    } else if (from) {
      args.push(from);
    }

    const result = await this.git.diff(args);
    return this.parseDiffOutput(result, from ?? 'HEAD', to ?? 'working');
  }

  // ── Stash operations ───────────────────────────────

  /** Stash current changes */
  async stash(message?: string, includeUntracked = false): Promise<void> {
    const args = ['push', ...(includeUntracked ? ['--include-untracked'] : []), ...(message ? ['-m', message] : [])];
    await this.git.stash(args);
    Logger.info('GitService', 'Stashed changes');
  }

  /** Restore the named stash, or the most recent stash for interactive callers. */
  async stashPop(ref?: string): Promise<void> {
    await this.git.stash(ref ? ['pop', ref] : ['pop']);
    Logger.info('GitService', 'Popped stash');
  }

  /** Restore the exact stash commit and index without changing the stash reflog. */
  async stashApply(hash: string): Promise<void> {
    if (!/^(?:[a-f0-9]{40}|[a-f0-9]{64})$/.test(hash)) throw new Error('A full stash object ID is required');
    await this.git.stash(['apply', '--index', hash]);
  }

  /** List all stashes with full hash + message */
  async stashListFull(): Promise<Array<{ hash: string; message?: string }>> {
    const result = await this.git.stashList();
    return result.all.map((entry) => ({ hash: entry.hash, message: entry.message }));
  }

  /** Drop a specific stash by hash */
  async stashDrop(stashRef: string): Promise<void> {
    await this.git.stash(['drop', stashRef]);
    Logger.info('GitService', `Dropped stash: ${stashRef}`);
  }

  /** List all stashes */
  async stashList(): Promise<string[]> {
    const result = await this.git.stashList();
    return result.all.map((entry) => entry.message ?? entry.hash);
  }

  // ── Push/Pull ──────────────────────────────────────

  /** Push current branch to remote */
  async push(remote = 'origin', branch?: string): Promise<void> {
    const branchName = branch ?? await this.currentBranch();
    await this.git.push(remote, branchName);
    Logger.info('GitService', `Pushed to ${remote}/${branchName}`);
  }

  // ── Internal helpers ───────────────────────────────

  /** The visual --stat histogram scales its +/- marks and abbreviates names.
   * --numstat -z reports exact counts and preserves arbitrary path characters. */
  private parseDiffOutput(raw: string, from: string, to: string): DiffResult {
    const files: DiffFile[] = [];
    const records = raw.split('\0');
    let insertions = 0;
    let deletions = 0;
    for (let i = 0; i < records.length - 1; i++) {
      const match = /^(\d+|-)\t(\d+|-)\t([\s\S]*)$/.exec(records[i]);
      if (!match || (match[1] === '-') !== (match[2] === '-')) throw new Error('Invalid Git numstat record');
      const binary = match[1] === '-';
      const added = binary ? 0 : Number(match[1]);
      const removed = binary ? 0 : Number(match[2]);
      let path = match[3];
      if (!path) {
        // Renames and copies have two separate path fields after an empty one.
        if (!records[i + 1] || !records[i + 2]) throw new Error('Incomplete Git numstat rename');
        i += 2;
        path = records[i];
      }
      files.push({ path, insertions: added, deletions: removed, binary });
      insertions += added;
      deletions += removed;
    }
    if (records.at(-1) !== '') throw new Error('Incomplete Git numstat output');
    return { from, to, filesChanged: files.length, insertions, deletions, files };
  }
}
