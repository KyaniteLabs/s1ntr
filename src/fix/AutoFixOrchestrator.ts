import path from 'path';
import { LLMClient } from '../llm/LLMClient.js';
import { Logger } from '../utils/Logger.js';
import { FixRequest, FixResult, FileChange } from './types.js';
import { createLLMModeAgent, LLMTask } from '../harness/agent/index.js';
import { Status } from '../types/status.js';
import { readFileTool, restoreBackupTool } from '../harness/tools/index.js';
import { TestFailureDetector } from './TestFailureDetector.js';
import { execSync } from 'child_process';
export class AutoFixOrchestrator {
  private _llmClient: LLMClient;
  constructor(llmClient: LLMClient) { this._llmClient = llmClient; }
  async executeFix(request: FixRequest): Promise<FixResult> {
    const taskId = this.generateTaskId();
    Logger.info('AutoFixOrchestrator', `Starting fix task ${taskId}`, { type: request.type, target: request.target, dryRun: request.dryRun, confirmLevel: request.confirmLevel, });
    if (request.dryRun) { return this.executeDryRun(request, taskId); }
    try {
      switch (request.type) {
        case 'file-error':
          return await this.executeFileErrorFix(request, taskId);
        case 'test-failures':
          return await this.executeTestFailureFix(request, taskId);
        case 'natural-language':
          return await this.executeNaturalLanguageFix(request, taskId);
        default:
          return {
            success: false,
            taskId,
            changes: [],
            buildPassed: false,
            testsPassed: false,
            rolledBack: false,
            error: `Unsupported fix type: ${request.type}`,
          };
      }
    } catch (error) {
      const errorMessage = error instanceof Error ? error.message : String(error);
      Logger.error('AutoFixOrchestrator', `Fix execution failed: ${errorMessage}`);
      return { success: false, taskId, changes: [], buildPassed: false, testsPassed: false, rolledBack: false, error: errorMessage, };
    }
  }
  private async executeDryRun(request: FixRequest, taskId: string): Promise<FixResult> {
    const base = { taskId, changes: [], buildPassed: false, testsPassed: false, rolledBack: false, };
    if (request.type === 'file-error') {
      if (!request.target) { return { ...base, success: false, error: 'No target file specified for file-error fix' }; }
      const readResult = await readFileTool.execute({ path: request.target, limit: 1 });
      if (!readResult.success) {
        return { ...base, success: false, error: `Dry run could not read ${request.target}: ${readResult.error}` };
      }
      return {
        ...base,
        success: true,
        error: `Dry run mode - no changes applied. Would analyze ${request.target} and propose a file-error fix; build/tests were not run.`,
      };
    }
    if (request.type === 'test-failures') {
      return { ...base, success: true, error: 'Dry run mode - no changes applied. Would detect failing tests and propose a fix; build/tests were not run.', };
    }
    if (request.type === 'natural-language') {
      return { ...base, success: true, error: 'Dry run mode - no changes applied. Would create an LLMModeAgent task from the request; build/tests were not run.', };
    }
    return { ...base, success: false, error: `Unsupported fix type: ${request.type}` };
  }
  private async executeFileErrorFix(request: FixRequest, taskId: string): Promise<FixResult> {
    if (!request.target) {
      return { success: false, taskId, changes: [], buildPassed: false, testsPassed: false, rolledBack: false, error: 'No target file specified for file-error fix', };
    }
    const readResult = await readFileTool.execute({ path: request.target });
    if (!readResult.success) {
      return {
        success: false,
        taskId,
        changes: [],
        buildPassed: false,
        testsPassed: false,
        rolledBack: false,
        error: `Failed to read file ${request.target}: ${readResult.error}`,
      };
    }
    const fileContent = readResult.data?.content || '';
    const agent = createLLMModeAgent(this._llmClient);
    const autoApprove = request.confirmLevel === 'auto' || request.confirmLevel === 'never';
    const task: LLMTask = {
      id: taskId,
      title: `Fix error in ${path.basename(request.target)}`,
      description: this.buildFileErrorDescription(request, fileContent),
      fileHint: request.target,
      maxSteps: 15,
      approved: autoApprove,
    };
    Logger.info('AutoFixOrchestrator', `Executing LLMModeAgent task: ${task.title}`, { autoApprove, confirmLevel: request.confirmLevel, });
    const session = await agent.executeTask(task);
    const changes: FileChange[] = [];
    if (session.backups.length > 0) { changes.push({ path: request.target, backupPath: session.backups[0], }); }
    let buildPassed = false;
    let testsPassed = false;
    let rolledBack = session.status === Status.ROLLED_BACK;
    if (session.status === Status.SUCCESS) {
      buildPassed = this.verifyBuild();
      testsPassed = buildPassed ? this.verifyTests() : false;
      if (!buildPassed) {
        Logger.warn('AutoFixOrchestrator', `Build failed after fix — rolling back backups and reporting failure`);
      } else if (!testsPassed) {
        Logger.warn('AutoFixOrchestrator', `Tests failed after fix — rolling back backups and reporting failure`);
      }
      if ((!buildPassed || !testsPassed) && session.backups.length > 0) { rolledBack = await this.rollbackBackups(session.backups); }
    }
    const verified = session.status === Status.SUCCESS && buildPassed && testsPassed;
    const result: FixResult = {
      success: verified,
      taskId,
      changes,
      buildPassed,
      testsPassed,
      rolledBack,
      error: this.getSessionError(session.status, session.stepCount)
        ?? (!buildPassed ? 'Fix applied but build verification failed' : !testsPassed ? 'Fix applied but test verification failed' : undefined),
    };
    Logger.info('AutoFixOrchestrator', `Fix task ${taskId} completed`, { success: result.success, status: session.status, steps: session.stepCount, buildPassed, testsPassed, rolledBack, });
    return result;
  }
  private async executeTestFailureFix(request: FixRequest, taskId: string): Promise<FixResult> {
    if (request.target) { return this.executeFileErrorFix(request, taskId); }
    const detector = new TestFailureDetector();
    const detection = detector.detect();
    if (!detection.success) {
      return {
        success: false,
        taskId,
        changes: [],
        buildPassed: false,
        testsPassed: false,
        rolledBack: false,
        error: `Test failure detection failed: ${detection.error ?? 'unknown error'}`,
      };
    }
    if (detection.failures.length === 0) {
      Logger.info('AutoFixOrchestrator', 'TestFailureDetector found no failing tests');
      return { success: true, taskId, changes: [], buildPassed: true, testsPassed: true, rolledBack: false, error: undefined, };
    }
    const failureSummary = detection.failures
      .map((f) => `${f.testFile} (${f.failedCount} failed)`)
      .join(', ');
    Logger.info(
      'AutoFixOrchestrator',
      `TestFailureDetector found ${detection.failingFileCount} failing test file(s)`,
      { totalFailedTests: detection.totalFailedTests, failures: failureSummary },
    );
    const sourceFiles = detector.getSourceFiles(detection);
    if (sourceFiles.length === 0) {
      return {
        success: false,
        taskId,
        changes: [],
        buildPassed: false,
        testsPassed: false,
        rolledBack: false,
        error:
          `Detected ${detection.totalFailedTests} failing test(s) in ${failureSummary}, ` +
          `but could not map any failing test to a source file`,
      };
    }
    return this.executeFileErrorFix(
      {
        ...request,
        target: sourceFiles[0],
        errorDescription:
          request.errorDescription ??
          `Failing tests detected: ${failureSummary}. Fix the source so these tests pass.`,
      },
      taskId,
    );
  }
  private async executeNaturalLanguageFix(request: FixRequest, taskId: string): Promise<FixResult> {
    const agent = createLLMModeAgent(this._llmClient);
    const autoApprove = request.confirmLevel === 'auto' || request.confirmLevel === 'never';
    const task: LLMTask = {
      id: taskId,
      title: request.target || 'Natural language fix request',
      description: request.errorDescription || 'No description provided',
      fileHint: request.target,
      maxSteps: 15,
      approved: autoApprove,
    };
    Logger.info('AutoFixOrchestrator', `Executing LLMModeAgent task: ${task.title}`, { autoApprove, confirmLevel: request.confirmLevel, });
    const session = await agent.executeTask(task);
    const changes: FileChange[] = [];
    if (session.backups.length > 0) { changes.push({ path: request.target || 'unknown', backupPath: session.backups[0], }); }
    let buildPassed = false;
    let testsPassed = false;
    let rolledBack = session.status === Status.ROLLED_BACK;
    if (session.status === Status.SUCCESS) {
      buildPassed = this.verifyBuild();
      testsPassed = buildPassed ? this.verifyTests() : false;
      if ((!buildPassed || !testsPassed) && session.backups.length > 0) { rolledBack = await this.rollbackBackups(session.backups); }
    }
    const verified = session.status === Status.SUCCESS && buildPassed && testsPassed;
    const result: FixResult = {
      success: verified,
      taskId,
      changes,
      buildPassed,
      testsPassed,
      rolledBack,
      error: this.getSessionError(session.status, session.stepCount)
        ?? (!buildPassed ? 'Fix applied but build verification failed' : !testsPassed ? 'Fix applied but test verification failed' : undefined),
    };
    Logger.info('AutoFixOrchestrator', `Fix task ${taskId} completed`, { success: result.success, status: session.status, steps: session.stepCount, buildPassed, testsPassed, rolledBack, });
    return result;
  }
  private async rollbackBackups(backups: readonly string[]): Promise<boolean> {
    if (backups.length === 0 || typeof restoreBackupTool?.execute !== 'function') { return false; }
    let allRestored = true;
    for (const backupPath of [...backups].reverse()) {
      try {
        const res = await restoreBackupTool.execute({ backupPath });
        if (!res?.success) {
          allRestored = false;
          Logger.warn('AutoFixOrchestrator', `Failed to restore backup ${backupPath}: ${res?.error ?? 'unknown error'}`);
        }
      } catch (error) {
        allRestored = false;
        Logger.warn(
          'AutoFixOrchestrator',
          `Error restoring backup ${backupPath}: ${error instanceof Error ? error.message : String(error)}`,
        );
      }
    }
    return allRestored;
  }
  private buildFileErrorDescription(request: FixRequest, fileContent: string): string {
    const parts: string[] = [];
    if (request.errorDescription) {
      parts.push(`Error to fix: ${request.errorDescription}`);
    }
    parts.push(`\nFile: ${request.target}`);
    parts.push(`\nFile content:\n\`\`\`\n${fileContent}\n\`\`\``);
    parts.push(`\nPlease fix the error in this file. Run build to verify the fix.`);
    return parts.join('\n');
  }
  private getSessionError(status: Status, stepCount: number): string | undefined {
    switch (status) {
      case Status.SUCCESS:
        return undefined;
      case Status.FAILED:
        return `Fix failed after ${stepCount} steps`;
      case Status.ROLLED_BACK:
        return `Fix failed after ${stepCount} steps and changes were rolled back`;
      default:
        return `Unexpected session status: ${status}`;
    }
  }
  verifyBuild(): boolean {
    try {
      Logger.debug('AutoFixOrchestrator', 'Running build verification...');
      execSync('pnpm build', { stdio: 'pipe', timeout: 120_000 });
      Logger.info('AutoFixOrchestrator', 'Build verification passed');
      return true;
    } catch (err) {
      const msg = err instanceof Error ? err.message.split('\n')[0] : String(err);
      Logger.warn('AutoFixOrchestrator', `Build verification failed: ${msg}`);
      return false;
    }
  }
  verifyTests(): boolean {
    try {
      Logger.debug('AutoFixOrchestrator', 'Running test verification...');
      execSync('pnpm test --run', { stdio: 'pipe', timeout: 180_000 });
      Logger.info('AutoFixOrchestrator', 'Test verification passed');
      return true;
    } catch (err) {
      const msg = err instanceof Error ? err.message.split('\n')[0] : String(err);
      Logger.warn('AutoFixOrchestrator', `Test verification failed: ${msg}`);
      return false;
    }
  }
  private generateTaskId(): string {
    const timestamp = Date.now();
    const random = Math.random().toString(36).substring(2, 8);
    return `fix-${timestamp}-${random}`;
  }
}
