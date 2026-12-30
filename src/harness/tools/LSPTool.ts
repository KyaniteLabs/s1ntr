import { readFileSync } from 'fs';
import os from 'node:os';
import path from 'node:path';
import { Tool, type ToolResult } from './types.js';
import { isContained } from './ValidationGuard.js';
export interface LSPDiagnosticsParams { path: string; }
export interface LSPAutocompleteParams { path: string; line: number; character: number; }
export interface LSPDefinitionParams { path: string; line: number; character: number; }
export interface LSPDiagnostic {
  file: string;
  line: number;
  character: number;
  severity: 'error' | 'warning' | 'information' | 'hint';
  message: string;
  code?: string;
  source?: string;
}
export interface LSPDiagnosticsResult { diagnostics: LSPDiagnostic[]; errorCount: number; warningCount: number; }
export class LSPTool extends Tool {
  readonly name = 'lsp';
  readonly description = 'Language Server Protocol operations';
  // eslint-disable-next-line @typescript-eslint/require-await
  async execute(params: unknown): Promise<ToolResult> {
    const { operation, ...args } = params as { operation: string } & Record<string, unknown>;
    switch (operation) {
      case 'diagnostics':
        return this.getDiagnostics(args as unknown as LSPDiagnosticsParams);
      case 'autocomplete':
        return this.getAutocomplete(args as unknown as LSPAutocompleteParams);
      case 'definition':
        return this.getDefinition(args as unknown as LSPDefinitionParams);
      default:
        return { success: false, error: `Unknown LSP operation: ${operation}` };
    }
  }
  private isAllowedLspPath(filePath: string): boolean { return Boolean(filePath) && (this.validatePath(filePath) || isContained(path.resolve(filePath), [os.tmpdir()])); }
  private async getDiagnostics(params: LSPDiagnosticsParams): Promise<ToolResult<LSPDiagnosticsResult>> {
    try {
      if (!this.isAllowedLspPath(params.path)) {
        return { success: false, error: `Path '${params.path}' is outside allowed directories` };
      }
      if (params.path.startsWith('-')) {
        return { success: false, error: `Rejected unsafe path argument '${params.path}'` };
      }
      const { execFile } = await import('node:child_process');
      const { promisify } = await import('node:util');
      const execFileAsync = promisify(execFile);
      const { stdout } = await execFileAsync('npx', ['tsc', '--noEmit', '--pretty', 'false', '--project', 'tsconfig.json',], { timeout: 30000, cwd: process.cwd(), }).catch((err: { code?: number | string; exitCode?: number; stdout?: string }) => {
        const isTscExit = err && (
          err.exitCode === 2 || err.code === 2
          || (err.exitCode === undefined && err.code === undefined && typeof err.stdout === 'string' && /error TS\d+:/.test(err.stdout))
        );
        if (isTscExit) { return { stdout: err.stdout || '' }; }
        throw err;
      });
      const targetResolved = path.resolve(process.cwd(), params.path);
      const targetNormalized = path.normalize(params.path);
      const diagnostics: LSPDiagnostic[] = [];
      const lines = stdout.split('\n');
      for (const line of lines) {
        const match = line.match(/^(.*?)\((\d+),(\d+)\):\s+(error|warning)\s+(TS\d+):\s+(.*)$/);
        if (match) {
          const diagFile = match[1].trim();
          const diagResolved = path.resolve(process.cwd(), diagFile);
          if (diagResolved !== targetResolved && path.normalize(diagFile) !== targetNormalized) { continue; }
          diagnostics.push({
            file: diagFile,
            line: parseInt(match[2], 10),
            character: parseInt(match[3], 10),
            severity: match[4] as LSPDiagnostic['severity'],
            code: match[5],
            message: match[6].trim(),
            source: 'tsc',
          });
        } else {
          const globalMatch = line.match(/^\s*(?:message\s+)?(error|warning)\s+(TS\d+):\s+(.*)$/i);
          if (globalMatch) {
            diagnostics.push({
              file: 'tsconfig.json',
              line: 1,
              character: 1,
              severity: globalMatch[1].toLowerCase() as LSPDiagnostic['severity'],
              code: globalMatch[2],
              message: globalMatch[3].trim(),
              source: 'tsc',
            });
          }
        }
      }
      const errorCount = diagnostics.filter(d => d.severity === 'error').length;
      const warningCount = diagnostics.filter(d => d.severity === 'warning').length;
      return { success: errorCount === 0, data: { diagnostics: diagnostics.slice(0, 10), errorCount, warningCount, }, };
    } catch (error) { return { success: false, error: this.formatError(error) }; }
  }
  private getAutocomplete(params: LSPAutocompleteParams): ToolResult {
    try {
      if (!this.isAllowedLspPath(params.path)) {
        return { success: false, error: `Path '${params.path}' is outside allowed directories` };
      }
      const content = readFileSync(params.path, 'utf-8');
      const lines = content.split('\n');
      if (params.line < 0 || params.line >= lines.length) {
        return { success: false, error: `Line ${params.line} out of range` };
      }
      const line = lines[params.line];
      const prefix = line.slice(0, params.character);
      const partial = prefix.split(/\s+/).pop() || '';
      if (partial.length === 0) { return { success: true, data: { completions: [] } }; }
      const allWords = (content.match(/[a-zA-Z_][a-zA-Z0-9_]*/g) || []) as string[];
      const unique = [...new Set(allWords)];
      const matches = unique .filter(w => w.startsWith(partial) && w !== partial) .slice(0, 20) .map(w => ({ label: w, kind: 'identifier' }));
      return { success: true, data: { completions: matches } };
    } catch (error) { return { success: false, error: this.formatError(error) }; }
  }
  private getDefinition(params: LSPDefinitionParams): ToolResult {
    try {
      if (!this.isAllowedLspPath(params.path)) {
        return { success: false, error: `Path '${params.path}' is outside allowed directories` };
      }
      const content = readFileSync(params.path, 'utf-8');
      const lines = content.split('\n');
      if (params.line < 0 || params.line >= lines.length) {
        return { success: false, error: `Line ${params.line} out of range` };
      }
      const line = lines[params.line];
      const beforeCursor = line.slice(0, params.character);
      const identifier = beforeCursor.split(/[\s[\]{}();,.=:+@]/).pop() || '';
      if (!identifier || identifier.length < 2) { return { success: false, error: 'No identifier at cursor' }; }
      const escapedIdentifier = identifier.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
      const definitionPattern = new RegExp(
        `(?:export\\s+)?(?:const|let|var|function|async\\s+function)\\s+${escapedIdentifier}\\s*[=(]`,
        'g'
      );
      const results: { file: string; line: number; text: string }[] = [];
      let match;
      while ((match = definitionPattern.exec(content)) !== null) {
        const lineNum = content.slice(0, match.index).split('\n').length;
        const defLine = lines[lineNum - 1] || '';
        results.push({ file: params.path, line: lineNum, text: defLine.trim() });
      }
      if (results.length === 0) {
        return { success: false, error: `No definition found for '${identifier}'` };
      }
      return { success: true, data: { definitions: results } };
    } catch (error) { return { success: false, error: this.formatError(error) }; }
  }
}
export const lspTool = new LSPTool();
