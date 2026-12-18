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
  private lock = new AsyncLock();

  constructor(config: Partial<GitConfig>) {
    this.config = { ...DEFAULT_GIT_CONFIG, ...config };
    this.git = new GitService();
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
    const statusResult = await this.git.status();
    if (statusResult.isErr()) {
      return err(new GitError('Failed to get status before stash', { cause: statusResult.error, retryable: true }));
    }
    const status = statusResult.value;
    // Save current branch to restore later
    this.originalBranch = status.current ?? await this.git.currentBranch();

    const safeName = name.replace(/[^a-zA-Z0-9_-]/g, '-').slice(0, 40);
    const branchName = this.config.branchPrefix + (sessionId || `${safeName}-${Date.now()}`);
    try {
      if (!status.isClean()) {
        const marker = `sinter-run-${randomUUID()}`;
        const label = sessionId ? `agent:${sessionId}:stash before run` : 'sinter: auto-stash before run';
        await this.git.stash(`${marker} ${label} ${name}`);
        this.runStashMarker = marker;
        if (!(await this.git.stashListFull()).some(entry => entry.message?.includes(marker))) {
          throw new Error('No stash was created for this run');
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
        return err(new GitError(`Branch setup failed and the run stash could not be restored: ${branchName}`, {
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

  /** A new stash can arrive during a run. Only pop the uniquely marked one.
   * Never delete leftovers from an earlier run, even in the same session. */
  private async restoreRunStash(): Promise<void> {
    const marker = this.runStashMarker;
    if (!marker) return;
    this.runStashMarker = null;
    const index = (await this.git.stashListFull()).findIndex(entry => entry.message?.includes(marker));
    if (index === -1) throw new Error(`Run stash ${marker} missing, leaving other stashes untouched`);
    await this.git.stashPop(`stash@{${index}}`);
  }

  /** Commit pending changes, restore the original branch and restore this run’s stash. */
  async endRun(reason: string, _sessionId?: string): Promise<void> {
    if (!this.config.enabled || !this.runBranch) return;

    return this.lock.acquire(async () => {
    try {
      // Commit any remaining changes only if dirty
      const statusResult = await this.git.status();
      if (statusResult.isErr()) {
        Logger.warn('GitIntegration', `Failed to get status at end of run: ${statusResult.error.message}`);
      } else if (!statusResult.value.isClean()) {
        await this.git.addAllAndCommit(`sinter: run complete — ${reason}`);
        Logger.info('GitIntegration', 'Committed final changes before restoring branch');
      }

      // Restore original branch
      if (this.originalBranch) {
        await this.git.checkout(this.originalBranch);
        Logger.info('GitIntegration', `Restored branch: ${this.originalBranch}`);
      }

      await this.restoreRunStash();
      Logger.info('GitIntegration', `Run ended: ${reason}`);
    } catch (error) {
      Logger.error('GitIntegration', `Failed to end run: ${error instanceof Error ? error.message : error}`);
    } finally {
      this.runBranch = null;
      this.originalBranch = null;
      this.runStashMarker = null;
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
