/**
 * Hygiene Layer - Code Style Guardrail
 * 
 * Enforces consistent code formatting and style.
 */
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { GuardrailRule, ExecutionContext, GuardrailResult, RemediationResult, GuardrailTier, } from '../core/types.js';
const execFileAsync = promisify(execFile);
const CODE_EXTS = ['.js', '.ts', '.jsx', '.tsx'];
const isCodeFile = (file: string): boolean => CODE_EXTS.some((ext) => file.endsWith(ext));
/**
 * Guardrail: Code Style Enforcement
 * Runs eslint and prettier to ensure code style consistency
 */
export class CodeStyleGuardrail implements GuardrailRule {
  id = 'guardrail-code-style';
  description = 'Enforces consistent code formatting and style';
  tier = GuardrailTier.ADVISORY;
  category = 'hygiene' as const;
  async evaluate(context: ExecutionContext): Promise<GuardrailResult> {
    const { changedFiles } = context;
    if (!changedFiles || changedFiles.length === 0) { return { passed: true, guardrailId: this.id, message: 'No files to check', }; }
    const codeFiles = changedFiles.filter(isCodeFile);
    if (codeFiles.length === 0) { return { passed: true, guardrailId: this.id, message: 'No code files to check', }; }
    const issues: string[] = [];
    // Check with ESLint
    try {
      await execFileAsync('npx', ['--no-install', 'eslint', '--max-warnings=0', '--', ...codeFiles], { timeout: 30000 });
    } catch (error) {
      const errorMsg = `${error instanceof Error ? error.message : String(error)}\n${(error as { stdout?: string; stderr?: string }).stdout ?? ''}`;
      if (errorMsg.includes('error')) {
        issues.push(`ESLint errors found: ${errorMsg.substring(0, 200)}`);
      }
    }
    // Check with Prettier
    try {
      await execFileAsync('npx', ['--no-install', 'prettier', '--check', '--', ...codeFiles], { timeout: 30000 });
    } catch (error) {
      const e = error as { stdout?: string; stderr?: string };
      const errorMsg = `${error instanceof Error ? error.message : String(error)}\n${e.stdout ?? ''}\n${e.stderr ?? ''}`;
      if (errorMsg.includes('differ') || errorMsg.includes('Forgot to run Prettier')) {
        issues.push('Prettier formatting issues found');
      }
    }
    if (issues.length > 0) {
      return {
        passed: false,
        guardrailId: this.id,
        severity: 'warning',
        message: `Code style issues found in ${codeFiles.length} files`,
        details: { issues, files: codeFiles },
        suggestion: 'Run lint:fix and format to auto-fix issues',
      };
    }
    return {
      passed: true,
      guardrailId: this.id,
      message: `Code style passed for ${codeFiles.length} files`,
    };
  }
  async remediate(context: ExecutionContext, _violation: GuardrailResult): Promise<RemediationResult> {
    const { changedFiles } = context;
    const codeFiles = changedFiles?.filter(isCodeFile) || [];
    if (codeFiles.length === 0) { return { success: true, action: 'no_files', message: 'No code files to fix', }; }
    try {
      // Auto-fix with ESLint
      await execFileAsync('npx', ['--no-install', 'eslint', '--fix', '--', ...codeFiles], { timeout: 30000 });
      // Auto-fix with Prettier
      await execFileAsync('npx', ['--no-install', 'prettier', '--write', '--', ...codeFiles], { timeout: 30000 });
      return {
        success: true,
        action: 'auto_fix',
        message: `Auto-fixed code style for ${codeFiles.length} files`,
      };
    } catch (error) {
      return {
        success: false,
        action: 'fix_failed',
        message: `Auto-fix failed: ${error instanceof Error ? error.message : String(error)}`,
      };
    }
  }
}
