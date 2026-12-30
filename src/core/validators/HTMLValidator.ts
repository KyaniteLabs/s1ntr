/**
 * HTMLValidator - HTML document validation logic
 *
 * Validates HTML structure including proper document structure,
 * required tags, and security considerations.
 */
import { d3BundlesLoaded, nearestD3Exports, unknownD3Members } from './d3Api.js';
import { VALIDATOR_CACHE_MAX_BYTES, VALIDATOR_RESULT_CACHE_MAX_ENTRIES, extractInlineJsScriptBodies, extractJsAstFacts, findDangerousMarkup, normalizeUrlForSchemeCheck, parseJsFast, stripJsCommentsSafe, stripLeadingHtmlComments, stripToMarkup, validatorCacheKey, validatorLruGet, validatorLruSet, walkMarkup, } from './types.js';
export interface HTMLValidationResult { valid: boolean; errors: string[]; }
const DANGEROUS_JS_PATTERNS: ReadonlyArray<{ pattern: RegExp; msg: string }> = [
  { pattern: /\beval\s*(?:\?\.\s*)?[(`]/i, msg: 'Dangerous eval() detected' },
  { pattern: /\b(?:new\s+)?Function\s*(?:\?\.\s*)?[(`]/, msg: 'Dangerous new Function() detected' },
  { pattern: /document\s*(?:(?:\?\.)?\s*\.\s*(?:write|writeln)|(?:\?\.)?\s*\[\s*['"`](?:write|writeln)['"`]\s*\])\s*(?:\?\.\s*)?[(`]/i, msg: 'document.write() is discouraged' },
  { pattern: /innerHTML\s*(?:\|\||&&|\?\?|\+)?=(?!=)\s*(?:[A-Za-z_$(]|`[^`]*\$\{)/i, msg: 'innerHTML assigned a dynamic value - sanitize or build with textContent/createElement' },
  { pattern: /outerHTML\s*(?:\|\||&&|\?\?|\+)?=(?!=)\s*(?:[A-Za-z_$(]|`[^`]*\$\{)/i, msg: 'outerHTML assigned a dynamic value - sanitize or build with textContent/createElement' },
  { pattern: /(?:\.\s*insertAdjacentHTML|\[\s*['"`]insertAdjacentHTML['"`]\s*\])\s*(?:\?\.\s*)?\(\s*['"`][^'"`]+['"`]\s*,\s*(?:[A-Za-z_$(]|`[^`]*\$\{)/i, msg: 'insertAdjacentHTML called with a dynamic value - sanitize or build with textContent/createElement' },
];
function countTagBalance(code: string, tag: string): { open: number; close: number } {
  const walk = walkMarkup(code);
  let open = 0;
  for (const t of walk.tags) {
    if (t.name !== tag) continue;
    if ((t.foreign || tag === 'svg') && t.selfClosing) continue;
    open += 1;
  }
  let close = 0;
  for (const c of walk.closingTags) {
    if (c.name === tag) close += 1;
  }
  return { open, close };
}
export class HTMLValidator {
  private static readonly validationCache = new Map<string, HTMLValidationResult>();
  static validate(code: string): HTMLValidationResult {
    const canCache = code.length <= VALIDATOR_CACHE_MAX_BYTES;
    const cacheKey = canCache ? validatorCacheKey(code) : null;
    if (cacheKey !== null) {
      const cached = validatorLruGet(this.validationCache, cacheKey);
      if (cached !== undefined) return { valid: cached.valid, errors: [...cached.errors] };
    }
    const errors: string[] = [];
    const trimmed = code.trim();
    if (!trimmed) {
      const emptyRes: HTMLValidationResult = { valid: false, errors: ['Code is empty'] };
      if (cacheKey !== null) validatorLruSet(this.validationCache, cacheKey, { valid: false, errors: ['Code is empty'] }, VALIDATOR_RESULT_CACHE_MAX_ENTRIES);
      return emptyRes;
    }
    errors.push(...this.validateStructure(trimmed));
    errors.push(...this.validateSecurity(trimmed));
    errors.push(...this.validateSemantics(trimmed));
    const result: HTMLValidationResult = { valid: errors.length === 0, errors };
    if (cacheKey !== null) { validatorLruSet(this.validationCache, cacheKey, { valid: result.valid, errors: [...result.errors] }, VALIDATOR_RESULT_CACHE_MAX_ENTRIES); }
    return result;
  }
  private static validateStructure(code: string): string[] {
    const errors: string[] = [];
    const markup = stripToMarkup(code);
    if (!/^<!doctype\b/i.test(stripLeadingHtmlComments(code))) { errors.push('HTML document must start with <!DOCTYPE html>'); }
    if (!/<html[^<>]*>/i.test(markup)) errors.push('HTML document must contain <html> tag');
    if (!/<\/html>/i.test(markup)) errors.push('HTML document must have closing </html> tag');
    if (!/<head[^<>]*>/i.test(markup)) errors.push('HTML document should contain <head> tag');
    if (!/<body[^<>]*>/i.test(markup)) errors.push('HTML document should contain <body> tag');
    const scriptBal = countTagBalance(code, 'script');
    if (scriptBal.open !== scriptBal.close) {
      errors.push(`HTML document has mismatched <script> tags: ${Math.max(0, scriptBal.open - scriptBal.close)} unclosed, ${Math.max(0, scriptBal.close - scriptBal.open)} stray closing`);
    }
    for (const tag of ['html', 'head', 'body', 'canvas', 'svg']) {
      const { open, close } = countTagBalance(code, tag);
      if (open !== close) {
        errors.push(`HTML document has mismatched <${tag}> tags: ${open} opening, ${close} closing`);
      }
    }
    return [...new Set(errors)];
  }
  static validateSecurity(code: string): string[] {
    const errors: string[] = [];
    const markupOnly = stripToMarkup(code);
    const scripts = extractInlineJsScriptBodies(code);
    for (const { body, sourceType } of scripts) {
      const facts = extractJsAstFacts(body);
      for (const msg of facts.qualityErrors) {
        errors.push(`HTML Security: ${msg}`);
      }
      if (facts.imports.some((spec) => /^data:/i.test(normalizeUrlForSchemeCheck(spec)))) {
        errors.push('HTML Security: data: module imports are not allowed');
      }
      try {
        const ast = parseJsFast(body, { sourceType });
        const stack: unknown[] = [ast.program];
        while (stack.length > 0) {
          const raw = stack.pop();
          if (!raw || typeof raw !== 'object') continue;
          const node = raw as Record<string, unknown>;
          if (node.type === 'ImportExpression' || (node.type === 'CallExpression' && (node.callee as Record<string, unknown> | undefined)?.type === 'Import')) {
            const arg = (node.type === 'ImportExpression' ? node.source : (node.arguments as unknown[] | undefined)?.[0]) as Record<string, unknown> | undefined;
            if (!arg || arg.type !== 'StringLiteral' || /^data:/i.test(normalizeUrlForSchemeCheck(String(arg.value ?? '')))) {
              errors.push('HTML Security: dynamic or data: import() is not allowed');
              break;
            }
          }
          for (const key of Object.keys(node)) {
            if (key === 'loc' || key === 'start' || key === 'end' || key.endsWith('Comments')) continue;
            const val = node[key];
            if (Array.isArray(val)) {
              for (const item of val) { if (item && typeof item === 'object') stack.push(item); }
            } else if (val && typeof val === 'object' && 'type' in val) {
              stack.push(val);
            }
          }
        }
      } catch {
        if (/\b(?:import|export)\b[\s\S]*?['"`]\s*data:/i.test(stripJsCommentsSafe(body))) {
          errors.push('HTML Security: data: module imports are not allowed');
        }
      }
      const stripped = stripJsCommentsSafe(body);
      if (!facts.parsedCleanly) {
        for (const { pattern, msg } of DANGEROUS_JS_PATTERNS) {
          if (pattern.test(stripped)) errors.push(`HTML Security: ${msg}`);
        }
      }
      if (/javascript:/i.test(stripped)) { errors.push('HTML Security: javascript: URLs are not allowed'); }
    }
    if (/<[^<>]*[\s/"']on[a-z]+\s*=/i.test(markupOnly)) { errors.push('HTML Security: Event handler attributes (on*) are not allowed'); }
    if (/javascript:/i.test(markupOnly)) { errors.push('HTML Security: javascript: URLs are not allowed'); }
    for (const msg of findDangerousMarkup(code)) errors.push(`HTML Security: ${msg}`);
    return [...new Set(errors)];
  }
  private static validateSemantics(code: string): string[] {
    const errors: string[] = [];
    const walk = walkMarkup(code);
    const hasTitle = walk.tags.some((t) => t.name === 'title' && (t.textContent ?? '').trim().length > 0);
    const hasCharset = walk.tags.some((t) => (
      t.name === 'meta'
      && (
        t.attributes.some((a) => a.name === 'charset' && a.value.trim().length > 0)
        || (
          t.attributes.some((a) => a.name === 'http-equiv' && a.value.trim().toLowerCase() === 'content-type')
          && t.attributes.some((a) => a.name === 'content' && /charset=/i.test(a.value))
        )
      )
    ));
    if (!hasTitle) { errors.push('HTML document should have a <title> in <head>'); }
    if (!hasCharset) { errors.push('HTML document should specify charset meta tag'); }
    const d3Bundles = d3BundlesLoaded(code);
    for (const { body, sourceType } of extractInlineJsScriptBodies(code)) {
      if (!body.trim()) continue;
      try {
        parseJsFast(body, { sourceType, allowReturnOutsideFunction: false });
      } catch (error) {
        const msg = error instanceof Error ? error.message : String(error);
        errors.push(`HTML Syntax: Invalid JavaScript inside <script> tag: ${msg}`);
      }
      if (d3Bundles.length > 0 && /\bd3\b/.test(body)) {
        for (const name of unknownD3Members(body, d3Bundles, sourceType)) {
          const near = nearestD3Exports(name, d3Bundles);
          errors.push(`HTML d3: d3.${name} does not exist in the d3 this page loads (it is undefined at runtime)${near.length ? `; real names nearby: ${near.map((n) => `d3.${n}`).join(', ')}` : ''}`);
        }
      }
    }
    return [...new Set(errors)];
  }
  static getMinSize(): number { return 200; }
}
