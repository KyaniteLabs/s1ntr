import path from 'node:path';
import fs from 'node:fs/promises';
import { lstatSync, realpathSync } from 'node:fs';
import { extractJsAstFacts, stripJsCommentsSafe, } from '../../core/validators/types.js';
import { formatError } from '../../utils/errors.js';
import { PathTraversalError } from '../errors.js';
export interface ValidationResult { valid: boolean; errors: string[]; warnings: string[]; }
export interface PathValidationOptions { allowedPrefixes?: string[]; allowAbsolute?: boolean; }
export interface ContentValidationOptions { maxLines?: number; maxLineLength?: number; forbiddenPatterns?: RegExp[]; }
export function canonicalPath(target: string): string | null {
  let existing = path.resolve(target);
  const missing: string[] = [];
  for (;;) {
    try {
      return path.join(realpathSync(existing), ...missing);
    } catch {
      try {
        if (lstatSync(existing).isSymbolicLink()) return null;
      } catch {
        // Does not exist at all: keep walking up.
      }
      const parent = path.dirname(existing);
      if (parent === existing) return null;
      missing.unshift(path.basename(existing));
      existing = parent;
    }
  }
}
export function isWithin(target: string, root: string): boolean { return target === root || target.startsWith(root + path.sep); }
function normalizeDarwinSystemAlias(p: string): string {
  if (process.platform !== 'darwin') return p;
  if (p === '/var' || p.startsWith('/var/')) return `/private${p}`;
  if (p === '/tmp' || p.startsWith('/tmp/')) return `/private${p}`;
  return p;
}
export function isContained(resolved: string, roots: string[]): boolean {
  const real = canonicalPath(resolved);
  if (real === null) return false;
  const normalizedResolved = normalizeDarwinSystemAlias(resolved);
  if (!roots.some(root => isWithin(resolved, root) || isWithin(normalizedResolved, normalizeDarwinSystemAlias(root)))) { return false; }
  return roots.some(root => isWithin(real, canonicalPath(root) ?? root));
}
export class ValidationGuard {
  private getAllowedPrefixes(): string[] {
    const cwd = process.cwd();
    return [
      path.join(cwd, 'src'),
      path.join(cwd, 'test'),
      path.join(cwd, 'docs'),
      path.join(cwd, 'scripts'),
      path.join(cwd, 'harness-tasks'),
      path.join(cwd, '.omx'),
      path.join(cwd, 'output'),
      path.join(cwd, 'gallery'),
      path.join(cwd, 'tmp'),
      path.join(cwd, 'package.json'),
      path.join(cwd, 'package-lock.json'),
      path.join(cwd, 'pnpm-lock.yaml'),
    ];
  }
  /**
   * Validate file path is within allowed directories
   * SECURITY: Checks traversal BEFORE resolve, uses realpath for canonicalization.
   * Stays async so callers keep a rejected promise rather than a sync throw.
   */
  // eslint-disable-next-line @typescript-eslint/require-await -- public async contract
  async validatePath(filePath: string, options?: PathValidationOptions): Promise<ValidationResult> {
    const errors: string[] = [];
    const warnings: string[] = [];
    // SECURITY: Check traversal BEFORE resolve to prevent bypasses
    if (filePath.includes('..')) {
      throw new PathTraversalError(`Path '${filePath}' contains '..' which is not allowed`);
    }
    if (filePath.includes('~')) {
      throw new PathTraversalError(`Path '${filePath}' contains '~' which is not allowed`);
    }
    if (path.isAbsolute(filePath) && !options?.allowAbsolute) {
      warnings.push(`Path '${filePath}' is absolute - prefer relative paths`);
    }
    const resolved = path.resolve(filePath);
    // SECURITY: resolve symlinks, including on the parents of a file that does
    const prefixes = options?.allowedPrefixes || this.getAllowedPrefixes();
    const isAllowed = isContained(resolved, prefixes);
    if (!isAllowed) {
      throw new PathTraversalError(`Path '${filePath}' is outside allowed directories (${prefixes.join(', ')})`);
    }
    return { valid: errors.length === 0, errors, warnings, };
  }
  /**
   * Synchronous path validation (for backward compatibility)
   * SECURITY: Checks traversal BEFORE any path operations
   */
  validatePathSync(filePath: string, options?: PathValidationOptions): ValidationResult {
    const errors: string[] = [];
    const warnings: string[] = [];
    // SECURITY: Check traversal BEFORE resolve to prevent bypasses
    if (filePath.includes('..')) {
      errors.push(`Path '${filePath}' contains '..' which is not allowed`);
      return { valid: false, errors, warnings };
    }
    if (filePath.includes('~')) {
      errors.push(`Path '${filePath}' contains '~' which is not allowed`);
      return { valid: false, errors, warnings };
    }
    if (path.isAbsolute(filePath) && !options?.allowAbsolute) {
      warnings.push(`Path '${filePath}' is absolute - prefer relative paths`);
    }
    const resolved = path.resolve(filePath);
    const prefixes = options?.allowedPrefixes || this.getAllowedPrefixes();
    const isAllowed = isContained(resolved, prefixes);
    if (!isAllowed) {
      errors.push(`Path '${filePath}' is outside allowed directories (${prefixes.join(', ')})`);
    }
    return { valid: errors.length === 0, errors, warnings, };
  }
  /**
   * Validate file content meets constraints
   * SECURITY: Detects forbidden imports and requires
   */
  async validateContent(filePath: string, options?: ContentValidationOptions): Promise<ValidationResult> {
    const errors: string[] = [];
    const warnings: string[] = [];
    // SECURITY: Forbidden modules that could compromise security
    const FORBIDDEN_MODULES = ['fs', 'child_process', 'path', 'os', 'net', 'http', 'https', 'cluster', 'dgram', 'repl', 'vm'];
    const IMPORT_PATTERN = /(?:(?:import|export)\s+(?:(?![\s'"`;])[^'"`;]{0,240}?\bfrom\s+)?|require\s*\(\s*|import\s*\(\s*)['"`](?:node:)?([^'"`]+)['"`]/g;
    const opts = {
      maxLines: 1000,
      maxLineLength: 500,
      forbiddenPatterns: [
        /eval\s*\(/,  // No eval()
        /new\s+Function/,  // No new Function()
        /child_process/,  // No child_process
        /require\s*\(\s*['"]child_process/,  // No child_process require
      ],
      ...options,
    };
    try {
      const content = await fs.readFile(filePath, 'utf-8');
      const lines = content.split('\n');
      if (lines.length > opts.maxLines!) {
        errors.push(`File has ${lines.length} lines, max allowed is ${opts.maxLines}`);
      }
      lines.forEach((line, idx) => {
        if (line.length > opts.maxLineLength!) {
          warnings.push(`Line ${idx + 1} is ${line.length} chars, max recommended is ${opts.maxLineLength}`);
        }
      });
      const stripped = stripJsCommentsSafe(content);
      const facts = extractJsAstFacts(content);
      const forbiddenSurfaces = [content, stripped];
      opts.forbiddenPatterns!.forEach(pattern => {
        if (forbiddenSurfaces.some((s) => pattern.test(s))) {
          errors.push(`Forbidden pattern detected: ${pattern.source}`);
        }
      });
      if (facts.qualityErrors.some((m) => m.includes('eval()'))) {
        const msg = 'Forbidden pattern detected: eval\\s*\\(';
        if (!errors.includes(msg)) errors.push(msg);
      }
      if (facts.qualityErrors.some((m) => m.includes('Function()'))) {
        const msg = 'Forbidden pattern detected: new\\s+Function';
        if (!errors.includes(msg)) errors.push(msg);
      }
      // SECURITY: Check for forbidden imports/requires via Babel AST facts plus regex fallback.
      const discoveredModules = new Set<string>(facts.imports);
      const scanSurfaces = facts.parsedCleanly ? [stripped] : [stripped, content];
      for (const surface of scanSurfaces) {
        IMPORT_PATTERN.lastIndex = 0;
        let importMatch;
        while ((importMatch = IMPORT_PATTERN.exec(surface)) !== null) { discoveredModules.add(importMatch[1]); }
      }
      for (const rawModule of discoveredModules) {
        const importedModule = rawModule.replace(/^node:/i, '');
        if (FORBIDDEN_MODULES.some(m => importedModule === m || importedModule.startsWith(`${m}/`))) {
          errors.push(`Security: Import of '${importedModule}' is not allowed`);
        }
      }
      return { valid: errors.length === 0, errors, warnings, };
    } catch (error) { return { valid: false, errors: [formatError('Failed to read file', error)], warnings, }; }
  }
  validateChange(oldContent: string, newContent: string, maxLinesChanged: number = 50): ValidationResult {
    const errors: string[] = [];
    const warnings: string[] = [];
    const oldLines = oldContent.split('\n');
    const newLines = newContent.split('\n');
    const sizeDiff = Math.abs(newContent.length - oldContent.length);
    if (sizeDiff > 10000) {
      warnings.push(`Large size change: ${sizeDiff} bytes`);
    }
    const lineDiff = Math.abs(newLines.length - oldLines.length);
    if (lineDiff > maxLinesChanged) {
      errors.push(`Too many lines changed: ${lineDiff}, max allowed is ${maxLinesChanged}`);
    }
    const suspiciousPatterns = [
      { pattern: /DELETE\s+FROM|DROP\s+TABLE/i, message: 'Possible SQL injection' },
      { pattern: /rm\s+-rf/i, message: 'Dangerous shell command' },
      { pattern: /process\.exit\s*\(\s*0\s*\)/, message: 'Process termination' },
    ];
    suspiciousPatterns.forEach(({ pattern, message }) => {
      if (pattern.test(newContent)) {
        errors.push(`Suspicious pattern: ${message}`);
      }
    });
    return { valid: errors.length === 0, errors, warnings, };
  }
  isPathAllowed(filePath: string): boolean {
    // SECURITY: Check for prototype pollution attempts
    if (filePath === '__proto__' || filePath === 'constructor') { return false; }
    return isContained(path.resolve(filePath), this.getAllowedPrefixes());
  }
  /**
   * Validate object keys to prevent prototype pollution
   * SECURITY: Blocks __proto__, constructor, and prototype keys
   */
  validateObjectKeys(obj: Record<string, unknown>, path = ''): ValidationResult {
    const errors: string[] = [];
    const warnings: string[] = [];
    for (const key of Object.keys(obj)) {
      const fullPath = path ? `${path}.${key}` : key;
      // SECURITY: Block prototype pollution keys
      if (key === '__proto__' || key === 'constructor' || key === 'prototype') {
        errors.push(`Security: Prototype pollution attempt detected at '${fullPath}'`);
        continue;
      }
      const value = obj[key];
      if (value && typeof value === 'object' && !Array.isArray(value)) {
        const nested = this.validateObjectKeys(value as Record<string, unknown>, fullPath);
        errors.push(...nested.errors);
        warnings.push(...nested.warnings);
      }
    }
    return { valid: errors.length === 0, errors, warnings, };
  }
}
export const validationGuard = new ValidationGuard();
