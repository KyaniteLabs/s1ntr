import { execFileSync } from 'child_process';
import { existsSync } from 'node:fs';
import { Logger } from '../utils/Logger.js';
export interface TestFailure { testFile: string; failedCount: number; totalCount: number; failureMessages: string[]; sourceFile?: string; }
export interface DetectionResult { success: boolean; failures: TestFailure[]; failingFileCount: number; totalFailedTests: number; error?: string; rawOutput?: string; }
export interface DetectorConfig {
  testCommand?: string;
  timeout?: number;
  includeRawOutput?: boolean;
  testFilePattern?: RegExp;
  sourceMapper?: (testFile: string) => string | undefined;
}
export class TestFailureDetector {
  private _config: Required<DetectorConfig>;
  private static defaultSourceMapper(testFile: string): string | undefined {
    const patterns = [
      { testPattern: /^test\/unit\//, suffixPattern: /\.test\.(ts|js|tsx|jsx)$/ },
      { testPattern: /^test\/integration\//, suffixPattern: /\.test\.(ts|js|tsx|jsx)$/ },
      { testPattern: /^test\/e2e\//, suffixPattern: /\.test\.(ts|js|tsx|jsx)$/ },
      { testPattern: /^test\//, suffixPattern: /\.test\.(ts|js|tsx|jsx)$/ },
      { testPattern: /^(\.\/)?/, suffixPattern: /\.test\.(ts|js|tsx|jsx)$/ },
      { testPattern: /^(\.\/)?/, suffixPattern: /\.spec\.(ts|js|tsx|jsx)$/ },
    ];
    for (const { testPattern, suffixPattern } of patterns) {
      if (testPattern.test(testFile)) {
        const basePath = testFile.replace(testPattern, '').replace(suffixPattern, '');
        const candidates = [
          `src/${basePath}.ts`,
          `src/${basePath}.js`,
          `src/${basePath}.tsx`,
          `src/${basePath}.jsx`,
          `lib/${basePath}.js`,
          `lib/${basePath}.ts`,
          `${basePath}.ts`,
          `${basePath}.js`,
          `${basePath}.tsx`,
          `${basePath}.jsx`,
        ];
        return candidates.find((c) => this.fileExists(c));
      }
    }
    return undefined;
  }
  private static fileExists(filePath: string): boolean {
    try {
      return existsSync(filePath);
    } catch (err) {
      Logger.debug('TestFailureDetector', `existsSync failed for ${filePath}:`, err);
      return false;
    }
  }
  constructor(config: DetectorConfig = {}) {
    this._config = {
      testCommand: config.testCommand ?? 'pnpm test --run',
      timeout: config.timeout ?? 300_000,
      includeRawOutput: config.includeRawOutput ?? false,
      testFilePattern: config.testFilePattern ?? /\.(test|spec)\.(ts|js|tsx|jsx)$/,
      sourceMapper: config.sourceMapper ?? TestFailureDetector.defaultSourceMapper,
    };
  }
  private static readonly SAFE_COMMAND_METACHARS = /[;&|`$<>()\n\r\\]/;
  private static readonly ALLOWED_RUNNER_PREFIX = /^(?:pnpm|npm|npx|yarn|vitest|jest|mocha|node)(?:\s|$)/;
  private static readonly FAILURE_LINE_INDICATOR = /(?<![-/\\])\b(?:FAIL(?:ED|URE)?|ERR(?:OR)?|AssertionError|TypeError|ReferenceError|SyntaxError|Exception|Cannot find|thrown)\b(?![-/\\]|\.(?:test|spec)\.)|[✕×✖]/i;
  private static readonly PASS_LINE_PREFIX = /^\s*(?:PASS\b|✓|✔|SKIP(?:PED)?\b)/i;
  private static tokenizeCommand(command: string): string[] {
    const tokens: string[] = [];
    let current = '';
    let inQuote: '"' | "'" | null = null;
    let hasToken = false;
    for (let i = 0; i < command.length; i += 1) {
      const ch = command[i];
      if (inQuote !== null) {
        if (ch === inQuote) {
          inQuote = null;
        } else {
          current += ch;
        }
        continue;
      }
      if (ch === '"' || ch === "'") {
        inQuote = ch;
        hasToken = true;
        continue;
      }
      if (/\s/.test(ch)) {
        if (hasToken) {
          tokens.push(current);
          current = '';
          hasToken = false;
        }
        continue;
      }
      current += ch;
      hasToken = true;
    }
    if (inQuote !== null) return [];
    if (hasToken) tokens.push(current);
    return tokens;
  }
  detect(commandOverride?: string): DetectionResult {
    if (commandOverride !== undefined) {
      const trimmed = commandOverride.trim();
      if (!trimmed || TestFailureDetector.SAFE_COMMAND_METACHARS.test(trimmed) || !TestFailureDetector.ALLOWED_RUNNER_PREFIX.test(trimmed)) {
        return {
          success: false,
          failures: [],
          failingFileCount: 0,
          totalFailedTests: 0,
          error: `Invalid test command override: ${commandOverride}`,
        };
      }
      return this.runCommand(trimmed);
    }
    return this.runCommand(this._config.testCommand);
  }
  private runCommand(command: string): DetectionResult {
    Logger.info('TestFailureDetector', 'Running tests to detect failures...', { command, timeout: this._config.timeout, });
    const tokens = TestFailureDetector.tokenizeCommand(command);
    if (tokens.length === 0) {
      return { success: false, failures: [], failingFileCount: 0, totalFailedTests: 0, error: `Invalid empty test command: ${command}` };
    }
    const [bin, ...args] = tokens;
    try {
      const output = execFileSync(bin, args, {
        encoding: 'utf-8',
        timeout: this._config.timeout,
        stdio: ['pipe', 'pipe', 'pipe'],
        env: { ...process.env, CI: 'true', NO_COLOR: '1' },
        maxBuffer: 50 * 1024 * 1024, // 50MB buffer for large test output
      });
      Logger.info('TestFailureDetector', 'All tests passed - no failures detected');
      return { success: true, failures: [], failingFileCount: 0, totalFailedTests: 0, rawOutput: this._config.includeRawOutput ? output : undefined, };
    } catch (error) {
      const output = this.extractOutputFromError(error);
      if (!output) {
        const msg = error instanceof Error ? error.message : String(error);
        Logger.error('TestFailureDetector', `Failed to run tests: ${msg}`);
        return {
          success: false,
          failures: [],
          failingFileCount: 0,
          totalFailedTests: 0,
          error: `Test execution failed: ${msg}`,
        };
      }
      // eslint-disable-next-line no-control-regex
      const cleanOutput = output.replace(/\x1b\[[0-9;]*m/g, '');
      const failures = this.parseTestOutput(cleanOutput);
      if (failures.length === 0) {
        const msg = error instanceof Error ? error.message : String(error);
        Logger.error('TestFailureDetector', `Test command failed with no parsed failures: ${msg}`);
        return {
          success: false,
          failures: [],
          failingFileCount: 0,
          totalFailedTests: 0,
          error: `Test execution failed with unparseable output: ${msg}`,
          rawOutput: this._config.includeRawOutput ? output : undefined,
        };
      }
      Logger.info('TestFailureDetector', `Detected ${failures.length} failing test files`, { totalFailedTests: failures.reduce((sum, f) => sum + f.failedCount, 0), });
      return {
        success: true,
        failures,
        failingFileCount: failures.length,
        totalFailedTests: failures.reduce((sum, f) => sum + f.failedCount, 0),
        rawOutput: this._config.includeRawOutput ? output : undefined,
      };
    }
  }
  detectPattern(testPattern: string): DetectionResult {
    if (
      !/^[A-Za-z0-9_./*@-]+$/.test(testPattern)
      || testPattern.startsWith('-')
      || testPattern.startsWith('/')
      || testPattern.includes('..')
    ) {
      return {
        success: false,
        failures: [],
        failingFileCount: 0,
        totalFailedTests: 0,
        error: `Invalid test pattern: ${testPattern}`,
      };
    }
    return this.runCommand(`${this._config.testCommand} ${testPattern}`);
  }
  getSourceFiles(detectionResult: DetectionResult): string[] {
    const sourceFiles: string[] = [];
    for (const failure of detectionResult.failures) {
      if (failure.sourceFile) {
        sourceFiles.push(failure.sourceFile);
        continue;
      }
      const inferred = this._config.sourceMapper(failure.testFile);
      if (inferred) {
        failure.sourceFile = inferred;
        sourceFiles.push(inferred);
      }
    }
    return [...new Set(sourceFiles)];
  }
  private extractOutputFromError(error: unknown): string | undefined {
    if (typeof error === 'object' && error !== null) {
      const execError = error as { stdout?: string | Buffer; stderr?: string | Buffer };
      const stdout = this.bufferToString(execError.stdout);
      const stderr = this.bufferToString(execError.stderr);
      const combined = [stdout, stderr].filter(Boolean).join('\n');
      return combined || undefined;
    }
    return undefined;
  }
  private bufferToString(data: string | Buffer | undefined | null): string {
    if (!data) return '';
    if (Buffer.isBuffer(data)) return data.toString('utf-8');
    return String(data);
  }
  /**
   * Parse test output to extract failing test files.
   * Supports Vitest, Jest, and Mocha formats.
   */
  private parseTestOutput(output: string): TestFailure[] {
    const failures: TestFailure[] = [];
    const lines = output.split('\n');
    // Try Vitest format first: "❯ test/file.test.ts (5 tests | 2 failed)"
    const vitestPattern = /❯\s+(\S+)\s+\((\d+)\s+tests?\s*\|\s*(\d+)\s+failed[^)]*\)/;
    const failPattern = /(?:FAIL|✕)\s+(test\/\S+|\S+\.test\.\S+|\S+\.spec\.\S+)/;
    const testFailPattern = /[✕×]\s+(.+?)\s+\d+ms/;
    let currentFailure: TestFailure | null = null;
    for (const line of lines) {
      // Check for Vitest file summary line
      const vitestMatch = line.match(vitestPattern);
      if (vitestMatch) {
        if (currentFailure) { failures.push(currentFailure); }
        currentFailure = {
          testFile: vitestMatch[1],
          totalCount: parseInt(vitestMatch[2], 10),
          failedCount: parseInt(vitestMatch[3], 10),
          failureMessages: [],
          sourceFile: this._config.sourceMapper(vitestMatch[1]),
        };
        continue;
      }
      const failMatch = line.match(failPattern);
      if (failMatch && (!currentFailure || currentFailure.testFile !== failMatch[1])) {
        if (currentFailure) { failures.push(currentFailure); }
        currentFailure = { testFile: failMatch[1], totalCount: 0, failedCount: 0, failureMessages: [], sourceFile: this._config.sourceMapper(failMatch[1]), };
        continue;
      }
      if (currentFailure) {
        const testFailMatch = line.match(testFailPattern);
        if (testFailMatch) { currentFailure.failureMessages.push(testFailMatch[1].trim()); }
        if (line.includes('AssertionError') || line.includes('expect(') || line.includes('Error:')) { currentFailure.failureMessages.push(line.trim()); }
      }
    }
    if (currentFailure) { failures.push(currentFailure); }
    if (failures.length === 0) { return this.parseFallback(output); }
    return failures;
  }
  private parseFallback(output: string): TestFailure[] {
    const failures: TestFailure[] = [];
    const testFilePattern = /(test\/\S+\.test\.(ts|js|tsx|jsx)|src\/\S+\.test\.(ts|js|tsx|jsx))/g;
    const seen = new Set<string>();
    for (const line of output.split('\n')) {
      if (TestFailureDetector.PASS_LINE_PREFIX.test(line)) continue;
      if (!TestFailureDetector.FAILURE_LINE_INDICATOR.test(line)) continue;
      const matches = line.match(testFilePattern);
      if (!matches) continue;
      for (const testFile of matches) {
        if (seen.has(testFile)) continue;
        seen.add(testFile);
        failures.push({
          testFile,
          totalCount: 0,
          failedCount: 1, // Assume at least one failure on failure-bearing line
          failureMessages: [line.trim() || 'Test failure detected in output'],
          sourceFile: this._config.sourceMapper(testFile),
        });
      }
    }
    return failures;
  }
}
