/**
 * GitIntegration — High-level orchestrator for Git in RalphLoop
 *
 * Manages the "branch-per-run, commit-per-iteration" pattern:
 * - Creates a named branch for each RalphLoop run
 * - Commits generated code after each iteration
 * - Generates human-readable commit messages from template
 * - Restores the original branch when the run completes
 *
 * Usage:
 *   const git = new GitIntegration(config);
 *   await git.startRun('my-project');           // creates liminal/my-project-1234
 *   await git.commitIteration(ctx);              // commits iteration 1
 *   await git.commitIteration(ctx);              // commits iteration 2
 *   await git.endRun('quality achieved');        // commits final + restores branch
 */

import { randomUUID } from 'node:crypto';
import { Result, ok, err } from 'neverthrow';
import { GitService } from './GitService.js';
import { Logger } from '../utils/Logger.js';
import { GitError } from '../errors/GitError.js';
import { AsyncLock } from '../utils/AsyncLock.js';
import type { GitConfig, IterationCommitContext, CommitInfo } from './types.js';
import { DEFAULT_GIT_CONFIG } from './types.js';

export class GitIntegration {
  private git: GitService;
  private config: GitConfig;
  private originalBranch: string | null = null;
  private runBranch: string | null = null;
  private runStashMarker: string | null = null;
  private runStashHash: string | null = null;
  private lock = new AsyncLock();

  constructor(config: Partial<GitConfig>, baseDir?: string) {
    this.config = { ...DEFAULT_GIT_CONFIG, ...config };
    this.git = new GitService(baseDir);
  }

  /** Check if git integration is enabled */
  get isEnabled(): boolean {
    return this.config.enabled;
  }

  /** Get the current run branch name (null if not in a run) */
  get currentRunBranch(): string | null {
    return this.runBranch;
  }

  /**
   * Start a RalphLoop run:
   * 1. Stash any uncommitted changes (namespaced to session)
   * 2. Reuse existing session branch or create a new one
   */
  async startRun(name: string, sessionId?: string): Promise<Result<string, GitError>> {
    if (!this.config.enabled) return ok('');
    if (!this.config.branchPerRun) return ok('');
    return this.lock.acquire(async () => {

    // Ensure we're in a git repo
    const isRepo = await this.git.isRepo();
    if (!isRepo) {
      return err(new GitError('Not a git repo', { retryable: false }));
    }

    if (this.runBranch) return err(new GitError('A git run is already active', { retryable: false }));
    if (this.runStashMarker) {
      return err(new GitError(`Previous stash needs recovery: ${this.runStashHash ?? this.runStashMarker}`, { retryable: false }));
    }
    const statusResult = await this.git.status();
    if (statusResult.isErr()) {
      return err(new GitError('Failed to get status before stash', { cause: statusResult.error, retryable: true }));
    }
    const status = statusResult.value;
    // Detached HEAD cannot be restored by checking out a branch name.
    if (status.detached) return err(new GitError('Git run requires an attached branch', { retryable: false }));
    this.originalBranch = status.current ?? await this.git.currentBranch();

    const safeName = name.replace(/[^a-zA-Z0-9_-]/g, '-').slice(0, 40);
    const branchName = this.config.branchPrefix + (sessionId || `${safeName}-${Date.now()}`);
    try {
      if (!status.isClean()) {
        const marker = `sinter-run-${randomUUID()}`;
        const label = sessionId ? `agent:${sessionId}:stash before run` : 'sinter: auto-stash before run';
        this.runStashMarker = marker;
        await this.git.stash(`${marker} ${label} ${name}`, true);
        this.runStashHash = await this.resolveRunStash(marker);
        const afterStash = await this.git.status();
        if (afterStash.isErr() || !afterStash.value.isClean()) {
          throw new Error('Worktree not clean after protecting existing changes');
        }
      }
      if (sessionId && (await this.git.branchList()).includes(branchName)) {
        await this.git.checkout(branchName);
      } else {
        await this.git.branch(branchName);
      }
    } catch (cause) {
      try {
        await this.restoreRunStash();
      } catch (cleanup) {
        return err(new GitError(`Branch setup failed and the run stash could not be restored: ${this.runStashHash ?? this.runStashMarker}`, {
          cause: new AggregateError([cause, cleanup]), retryable: false,
        }));
      }
      return err(new GitError(`Failed to create branch: ${branchName}`, {
        cause: cause instanceof Error ? cause : undefined, retryable: false,
      }));
    }
    this.runBranch = branchName;

    Logger.info('GitIntegration', `Started run on branch: ${branchName}`);
    return ok(branchName);
    });
  }

  /**
   * Commit a single RalphLoop iteration.
   * Writes the code to filePath, stages it, and commits.
   */
  async commitIteration(ctx: IterationCommitContext): Promise<Result<CommitInfo, GitError>> {
    if (!this.config.enabled || !this.config.autoCommit) {
      return err(new GitError('Git integration disabled', { retryable: false }));
    }
    return this.lock.acquire(async () => {

    const isRepo = await this.git.isRepo();
    if (!isRepo) {
      return err(new GitError('Not a git repo', { retryable: false }));
    }

    // Write code to file
    try {
      const fs = await import('node:fs/promises');
      const path = await import('node:path');
      const dir = path.dirname(ctx.filePath);
      await fs.mkdir(dir, { recursive: true });
      await fs.writeFile(ctx.filePath, ctx.code, 'utf-8');
    } catch (e) {
      return err(new GitError(`Failed to write file: ${ctx.filePath}`, { cause: e instanceof Error ? e : undefined, retryable: true }));
    }

    // Stage and commit
    let commit: CommitInfo;
    try {
      await this.git.add([ctx.filePath]);
      const message = this.formatCommitMessage(ctx);
      commit = await this.git.commit(message);
    } catch (e) {
      return err(new GitError(`Failed to commit iteration ${ctx.iteration}`, { cause: e instanceof Error ? e : undefined, retryable: false }));
    }

    Logger.info('GitIntegration', `Committed iteration ${ctx.iteration} (${commit.hash.slice(0, 7)})`);
    // Auto-push if configured — failure is an error, not a warning
    // (unpushed commits on a cleaned-up worktree = lost work per CLAUDE.md)
    if (this.config.autoPush) {
      try {
        await this.git.push();
      } catch (pushErr) {
        Logger.error('GitIntegration', `Auto-push failed for commit ${commit.hash.slice(0, 7)}: ${pushErr instanceof Error ? pushErr.message : pushErr}`);
        return err(new GitError(
          `Auto-push failed (commit ${commit.hash.slice(0, 7)} saved locally but NOT pushed)`,
          { cause: pushErr instanceof Error ? pushErr : undefined, retryable: true },
        ));
      }
    }

    return ok(commit);
    });
  }

  private async resolveRunStash(marker: string): Promise<string> {
    const prefix = `${marker} `;
    const matches = (await this.git.stashListFull()).filter(({ message }) => {
      if (!message) return false;
      const description = message.indexOf(': ');
      return message.startsWith(prefix) || (description >= 0 && message.slice(description + 2).startsWith(prefix));
    });
    if (matches.length !== 1 || !/^(?:[a-f0-9]{40}|[a-f0-9]{64})$/.test(matches[0].hash)) {
      throw new Error(`Cannot identify run stash ${marker}; other stashes left untouched`);
    }
    return matches[0].hash;
  }

  /** Preserve the recovery entry: no safe conditional drop exists for a stash ordinal. */
  private async restoreRunStash(): Promise<void> {
    if (!this.runStashMarker) return;
    const hash = this.runStashHash ?? await this.resolveRunStash(this.runStashMarker);
    this.runStashHash = hash;
    await this.git.stashApply(hash);
    Logger.info('GitIntegration', `Restored saved changes; recovery copy retained as ${hash}`);
    this.runStashMarker = null;
    this.runStashHash = null;
  }

  /** Commit pending changes, restore the original branch and restore this run’s stash. */
  async endRun(reason: string, _sessionId?: string): Promise<Result<void, GitError>> {
    if (!this.config.enabled || !this.runBranch) return ok(undefined);

    return this.lock.acquire(async () => {
      try {
        const status = await this.git.status();
        if (status.isErr()) throw status.error;
        if (!status.value.isClean()) await this.git.addAllAndCommit(`sinter: run complete — ${reason}`);
        if (this.originalBranch) await this.git.checkout(this.originalBranch);
        await this.restoreRunStash();
        Logger.info('GitIntegration', `Run ended: ${reason}`);
        return ok(undefined);
      } catch (cause) {
        const receipt = this.runStashHash ?? this.runStashMarker;
        const message = `Git cleanup failed: ${cause instanceof Error ? cause.message : String(cause)}`
          + (receipt ? `; recovery stash retained: ${receipt}` : '');
        Logger.error('GitIntegration', message);
        return err(new GitError(message, { cause: cause instanceof Error ? cause : undefined, retryable: false }));
      } finally {
        // No auto-retry: a failed apply can leave a partially restored index.
        this.runBranch = null;
        this.originalBranch = null;
      }
    });
  }

  /** Format a commit message from the template and iteration context */
  private formatCommitMessage(ctx: IterationCommitContext): string {
    const truncatedPrompt = ctx.prompt.length > 60
      ? ctx.prompt.slice(0, 57) + '...'
      : ctx.prompt;

    return this.config.commitMessageTemplate
      .replace('{prompt}', truncatedPrompt)
      .replace('{n}', String(ctx.iteration))
      .replace('{score}', ctx.score.toFixed(2))
      .replace('{model}', ctx.model ?? 'unknown');
  }
}
