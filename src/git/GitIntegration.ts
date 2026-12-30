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
  private stashedBeforeRun = false;
  private lock = new AsyncLock();
  constructor(config: Partial<GitConfig>) {
    this.config = { ...DEFAULT_GIT_CONFIG, ...config };
    this.git = new GitService();
  }
  get isEnabled(): boolean { return this.config.enabled; }
  get currentRunBranch(): string | null { return this.runBranch; }
  async startRun(name: string, sessionId?: string): Promise<Result<string, GitError>> {
    if (!this.config.enabled) return ok('');
    if (!this.config.branchPerRun) return ok('');
    return this.lock.acquire(async () => {
    const isRepo = await this.git.isRepo();
    if (!isRepo) { return err(new GitError('Not a git repo', { retryable: false })); }
    this.originalBranch = await this.git.currentBranch();
    const statusResult = await this.git.status();
    if (statusResult.isErr()) { return err(new GitError('Failed to get status before stash', { cause: statusResult.error, retryable: true })); }
    const status = statusResult.value;
    if (!status.isClean()) {
      const stashMsg = sessionId
        ? `agent:${sessionId}:stash before run ${name}`
        : `sinter: auto-stash before run ${name}`;
      await this.git.stash(stashMsg);
      this.stashedBeforeRun = true;
      Logger.info('GitIntegration', 'Stashed uncommitted changes before run');
    }
    let branchName: string;
    if (sessionId) {
      branchName = `${this.config.branchPrefix}${sessionId}`;
      const existingBranches = await this.git.branchList();
      if (existingBranches.includes(branchName)) {
        await this.git.checkout(branchName);
        Logger.info('GitIntegration', `Reused existing session branch: ${branchName}`);
      } else {
        try {
          await this.git.branch(branchName);
          Logger.info('GitIntegration', `Created session branch: ${branchName}`);
        } catch (e) {
          return err(new GitError(`Failed to create branch: ${branchName}`, { cause: e instanceof Error ? e : undefined, retryable: false }));
        }
      }
    } else {
      const timestamp = Date.now();
      const safeName = name.replace(/[^a-zA-Z0-9_-]/g, '-').slice(0, 40);
      branchName = `${this.config.branchPrefix}${safeName}-${timestamp}`;
      try {
        await this.git.branch(branchName);
      } catch (e) {
        return err(new GitError(`Failed to create branch: ${branchName}`, { cause: e instanceof Error ? e : undefined, retryable: false }));
      }
    }
    this.runBranch = branchName;
    Logger.info('GitIntegration', `Started run on branch: ${branchName}`);
    return ok(branchName);
    });
  }
  async commitIteration(ctx: IterationCommitContext): Promise<Result<CommitInfo, GitError>> {
    if (!this.config.enabled || !this.config.autoCommit) { return err(new GitError('Git integration disabled', { retryable: false })); }
    return this.lock.acquire(async () => {
    const isRepo = await this.git.isRepo();
    if (!isRepo) { return err(new GitError('Not a git repo', { retryable: false })); }
    try {
      const fs = await import('node:fs/promises');
      const path = await import('node:path');
      const dir = path.dirname(ctx.filePath);
      await fs.mkdir(dir, { recursive: true });
      await fs.writeFile(ctx.filePath, ctx.code, 'utf-8');
    } catch (e) {
      return err(new GitError(`Failed to write file: ${ctx.filePath}`, { cause: e instanceof Error ? e : undefined, retryable: true }));
    }
    let commit: CommitInfo;
    try {
      await this.git.add([ctx.filePath]);
      const message = this.formatCommitMessage(ctx);
      commit = await this.git.commit(message);
    } catch (e) {
      return err(new GitError(`Failed to commit iteration ${ctx.iteration}`, { cause: e instanceof Error ? e : undefined, retryable: false }));
    }
    Logger.info('GitIntegration', `Committed iteration ${ctx.iteration} (${commit.hash.slice(0, 7)})`);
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
  async endRun(reason: string, sessionId?: string): Promise<void> {
    if (!this.config.enabled || !this.runBranch) return;
    return this.lock.acquire(async () => {
    try {
      const statusResult = await this.git.status();
      if (statusResult.isErr()) {
        Logger.warn('GitIntegration', `Failed to get status at end of run: ${statusResult.error.message}`);
      } else if (!statusResult.value.isClean()) {
        await this.git.addAllAndCommit(`sinter: run complete — ${reason}`);
        Logger.info('GitIntegration', 'Committed final changes before restoring branch');
      }
      if (this.originalBranch) {
        await this.git.checkout(this.originalBranch);
        Logger.info('GitIntegration', `Restored branch: ${this.originalBranch}`);
      }
      if (this.stashedBeforeRun) {
        try {
          await this.git.stashPop();
          Logger.info('GitIntegration', 'Restored stashed changes');
        } catch (stashPopError) {
          Logger.warn(
            'GitIntegration',
            `Failed to restore run stash: ${stashPopError instanceof Error ? stashPopError.message : String(stashPopError)}`,
          );
        }
      }
      if (sessionId) {
        try {
          const allStashes = await this.git.stashListFull();
          for (const stash of allStashes) {
            if (stash.message?.includes(`agent:${sessionId}:`)) {
              await this.git.stashDrop(stash.hash);
              Logger.info('GitIntegration', `Cleaned up session stash: ${stash.hash}`);
            }
          }
        } catch {
          // Stash cleanup failures are non-fatal
        }
      }
      Logger.info('GitIntegration', `Run ended: ${reason}`);
    } catch (error) {
      Logger.error('GitIntegration', `Failed to end run: ${error instanceof Error ? error.message : error}`);
    } finally {
      this.runBranch = null;
      this.originalBranch = null;
      this.stashedBeforeRun = false;
    }
    });
  }
  private formatCommitMessage(ctx: IterationCommitContext): string {
    const truncatedPrompt = ctx.prompt.length > 60 ? ctx.prompt.slice(0, 57) + '...' : ctx.prompt;
    return this.config.commitMessageTemplate .replace('{prompt}', truncatedPrompt) .replace('{n}', String(ctx.iteration)) .replace('{score}', ctx.score.toFixed(2))
      .replace('{model}', ctx.model ?? 'unknown');
  }
}
