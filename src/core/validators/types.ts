import { parse as parseBabel, type ParserOptions } from '@babel/parser';
import type { EngineDomainString } from '../../types/domains.js';
import { hasThinkTags, fencedBlocks, splitThinking } from '../../llm/ModelOutput.js';
export interface ValidationResult { valid: boolean; cleanedCode: string; errors: string[]; theoryAssessment?: readonly string[]; repairs?: readonly string[]; }
export interface DomainValidationResult { valid: boolean; errors: string[]; }
export type Domain = Extract<EngineDomainString, 'p5' | 'shader' | 'glsl' | 'three' | 'revideo' | 'hyperframes' | 'music' | 'hydra' | 'strudel' | 'tone' | 'svg' | 'kinetic' | 'html' | 'dataviz' | 'cinema' | 'freeform' | 'custom' | 'ascii' | 'textgen' | 'blender' | 'nbe' | 'unknown'>;
export const REASONING_PATTERNS: RegExp[] = [
  /^(The user wants?|I'll create|I need to|Based on|Let me|Here's a|Here is a|Key elements|Creating a|Generating a|I'm going to|I will|I've created|I have created)/i,
  /^As an AI/i, /^(Note:|Disclaimer:|Important:)/i, /^(Sure!?|Below is|This will|This creates?|This generates?)/i,
  /^(This code|The code|This sketch|This shader|This scene|This composition)/i,
  /^\d+\.\s+\S/i, /^-\s+[A-Za-z]/, /^(\*\*|__).*?(\*\*|__)\s*[:-]/, /^#{1,3}\s/,
  /^I'll\s+(use|make|add|create|ensure|include|apply|build|implement|draw|generate)/i,
  /^I need to/i, /^We need\b/i, /^Let's\b/i,
];
export const CODE_START_PATTERNS: RegExp[] = [
  /^(let|const|var|function|class|if|for|while|switch|try|return|import|export|async|await|throw|new)\b/,
  /^(precision|void|vec[234]|float|int|bool|uniform|attribute|varying|in\s+|out\s+)\b/,
  /^<!DOCTYPE\s/i, /^<html/i, /^<head/i, /^<body/i, /^<svg\b/i, /^<script/i, /^<style/i, /^<canvas/i, /^<div/i,
  /^\$/, /^\{/, /^\[/, /^\(/, /^['"`]/, /^\/\//, /^\/\*/,
];
export function stripContamination(code: string, preserveWhitespace = false): string {
  const cleaned = splitThinking(code).answer;
  return preserveWhitespace ? cleaned : cleaned.trim();
}
const TEXT_OUTPUT_DOMAINS = new Set<string>(['ascii', 'textgen']);
export function stripReasoningText(code: string, domain?: string): string {
  if (domain !== undefined && TEXT_OUTPUT_DOMAINS.has(domain)) return code.replace(/^\s*\n/, '').trimEnd();
  const lines = code.split(/\r?\n/);
  const kept: string[] = [];
  let foundCodeStart = false;
  let cursor = 0;
  const keepLine = (line: string): void => {
    if (foundCodeStart) { kept.push(line); return; }
    const trimmed = line.trim();
    if (!trimmed) return;
    if (trimmed.length > 20_000) { foundCodeStart = true; kept.push(line); return; }
    if (REASONING_PATTERNS.some((p) => p.test(trimmed))) return;
    if (/^-\s+[A-Z]/.test(trimmed) && !/^-\s+(\d|--?)/.test(trimmed)) return;
    if (CODE_START_PATTERNS.some((p) => p.test(trimmed)) || /^[\w$]+\s*[=([{:]/.test(trimmed) || /[;{}]/.test(trimmed) || /\w+\(.*\)/.test(trimmed)) {
      foundCodeStart = true;
      kept.push(line);
    }
  };
  for (const block of fencedBlocks(code)) {
    lines.slice(cursor, block.start).forEach(keepLine);
    kept.push(block.body);
    foundCodeStart = true;
    cursor = block.end;
  }
  lines.slice(cursor).forEach(keepLine);
  return kept.join('\n').trim();
}
export function stripLeadingHtmlComments(code: string): string {
  let cursor = 0;
  const len = code.length;
  while (cursor < len) {
    while (cursor < len && /\s/.test(code[cursor]!)) cursor += 1;
    if (!code.startsWith('<!--', cursor)) break;
    const end = commentEnd(code, cursor);
    if (end >= len) return '';
    cursor = end;
  }
  return code.slice(cursor);
}
const HTML_FRAGMENT_START_RE = /^(?:<!doctype\b|<(?:html|head|body|title|meta|link|style|script|svg|canvas|div|span|p|a|main|section|article|header|footer|nav|aside|figure|figcaption|h[1-6]|pre|code|table|form|button|img|video|audio|iframe|template|noscript)\b)/i;
export function isAlreadyWrapped(code: string): boolean {
  return /^(?:<!doctype\b|<html\b)/i.test(stripLeadingHtmlComments(code));
}
export function isHtmlDocumentOrFragment(code: string): boolean {
  const afterComments = stripLeadingHtmlComments(code);
  if (!afterComments) return false;
  return HTML_FRAGMENT_START_RE.test(afterComments)
    || (/<(?:script|html|head|body)\b/i.test(afterComments) && /^<[a-z][a-z0-9-]*[\s/>]/i.test(afterComments));
}
export function extractBlankedJsSurface(code: string): string {
  if (isHtmlDocumentOrFragment(code)) {
    return extractInlineJsScriptBodies(code).map((s) => blankJsCommentsAndStrings(s.body)).join('\n');
  }
  return blankJsCommentsAndStrings(code);
}
export function stripTrailingHtmlComments(code: string): string {
  const opaque = walkMarkup(code).opaque;
  let cursor = code.length;
  for (;;) {
    while (cursor > 0 && /\s/.test(code[cursor - 1]!)) cursor -= 1;
    let matched = false;
    for (let k = opaque.length - 1; k >= 0; k -= 1) {
      const [s, e] = opaque[k]!;
      if (e === cursor && code.startsWith('<!--', s)) {
        cursor = s;
        matched = true;
        break;
      }
      if (e < cursor) break;
    }
    if (!matched) break;
  }
  return code.slice(0, cursor);
}
export function injectIntoHtmlHead(html: string, snippet: string, position: 'start' | 'end' = 'start'): string {
  const walk = walkMarkup(html);
  const headOpen = walk.tags.find((t) => t.name === 'head');
  if (headOpen) {
    if (position === 'start') {
      return `${html.slice(0, headOpen.end)}${snippet}${html.slice(headOpen.end)}`;
    }
    const lower = html.toLowerCase();
    const firstBody = walk.tags.find((t) => t.name === 'body' && t.start >= headOpen.end);
    const searchLimit = firstBody ? firstBody.start : html.length;
    const isProtected = (pos: number): boolean => (
      walk.opaque.some(([s, e]) => pos >= s && pos < e)
      || walk.tags.some((t) => pos >= t.start && pos < t.end)
    );
    let cursor = headOpen.end;
    while (cursor < searchLimit) {
      const at = lower.indexOf('</head', cursor);
      if (at === -1 || at >= searchLimit) break;
      const after = lower[at + 6];
      if (!isProtected(at) && (after === '>' || after === ' ' || after === '\t' || after === '\n' || after === '\r' || after === '\f' || after === '/')) {
        const headInner = html.slice(headOpen.end, at);
        if (!headInner.includes('\n')) {
          return `${html.slice(0, at)}${snippet}${html.slice(at)}`;
        }
        const lineStart = html.lastIndexOf('\n', at - 1) + 1;
        if (/^[ \t]*$/.test(html.slice(lineStart, at))) {
          return `${html.slice(0, lineStart)}    ${snippet}\n${html.slice(lineStart)}`;
        }
        return `${html.slice(0, at)}\n    ${snippet}\n${html.slice(at)}`;
      }
      cursor = at + 6;
    }
    return `${html.slice(0, headOpen.end)}${snippet}${html.slice(headOpen.end)}`;
  }
  const htmlTag = walk.tags.find((t) => t.name === 'html');
  if (htmlTag) {
    return `${html.slice(0, htmlTag.end)}<head>${snippet}</head>${html.slice(htmlTag.end)}`;
  }
  const afterComments = stripLeadingHtmlComments(html);
  const leadingOffset = html.length - afterComments.length;
  const doctypeMatch = /^<!doctype\b[^>]*>/i.exec(afterComments);
  if (doctypeMatch) {
    const insertAt = leadingOffset + doctypeMatch[0].length;
    return `${html.slice(0, insertAt)}<head>${snippet}</head>${html.slice(insertAt)}`;
  }
  const bodyTag = walk.tags.find((t) => t.name === 'body');
  if (bodyTag) {
    return `${html.slice(0, bodyTag.start)}<head>${snippet}</head>${html.slice(bodyTag.start)}`;
  }
  return `<head>${snippet}</head>${html}`;
}
export function detectContamination(code: string): string[] { return hasThinkTags(code) ? ['LLM contamination detected: <think> or <thinking> tags found in output'] : []; }
const MAX_JS_PARSE_BYTES = 524_288;
const MAX_ATTACH_COMMENTS = 2_000;
const AST_CACHE_MAX_ENTRIES = 4;
const MAX_AST_CACHE_BYTES = MAX_JS_PARSE_BYTES;
const MAX_TRANSIENT_SCAN_CACHE_BYTES = 4 * 1024 * 1024;
const BLANK_JS_CACHE_MAX_ENTRIES = 8;
const JS_AST_FACTS_CACHE_MAX_ENTRIES = 8;
const MARKUP_WALK_CACHE_MAX_ENTRIES = 4;
const STRIP_MARKUP_CACHE_MAX_ENTRIES = 4;
export const VALIDATOR_CACHE_MAX_BYTES = 256 * 1024;
export const VALIDATOR_RESULT_CACHE_MAX_BYTES = 512 * 1024;
export const VALIDATOR_RESULT_CACHE_MAX_ENTRIES = 16;
function mixHash32(h: number): number {
  h ^= h >>> 16;
  h = Math.imul(h, 0x7feb352d);
  h ^= h >>> 15;
  h = Math.imul(h, 0x846ca68b);
  h ^= h >>> 16;
  return h >>> 0;
}
export function validatorCacheKey(code: string, prefix = ''): string {
  if (code.length <= 512) return `${prefix}\0raw:${code.length}:${code}`;
  let h0 = 0x811c9dc5;
  let h1 = 0x9e3779b9;
  let h2 = 0x85ebca6b;
  let h3 = 0xc2b2ae35;
  for (let i = 0; i < code.length; i += 1) {
    const ch = code.charCodeAt(i);
    h0 = Math.imul(h0 ^ ch, 0x01000193);
    h1 = Math.imul(h1 ^ (ch + i), 0x85ebca6b);
    h2 = Math.imul(h2 ^ (ch ^ (i >>> 1)), 0xc2b2ae35);
    h3 = Math.imul(h3 ^ (ch * 31 + (i & 255)), 0x27d4eb2f);
  }
  return `${prefix}\0h128:${code.length}:${mixHash32(h0).toString(16).padStart(8, '0')}${mixHash32(h1).toString(16).padStart(8, '0')}${mixHash32(h2).toString(16).padStart(8, '0')}${mixHash32(h3).toString(16).padStart(8, '0')}`;
}
export function validatorLruGet<K, V>(cache: Map<K, V>, key: K): V | undefined {
  const value = cache.get(key);
  if (value === undefined && !cache.has(key)) return undefined;
  cache.delete(key);
  cache.set(key, value as V);
  return value;
}
export function validatorLruSet<K, V>(cache: Map<K, V>, key: K, value: V, maxEntries: number): void {
  if (cache.has(key)) cache.delete(key);
  cache.set(key, value);
  if (cache.size > maxEntries) {
    const oldest = cache.keys().next().value;
    if (oldest !== undefined) cache.delete(oldest);
  }
}
export function hasFunctionOption(options: unknown): boolean {
  if (!options || typeof options !== 'object') return false;
  for (const val of Object.values(options as Record<string, unknown>)) {
    if (typeof val === 'function') return true;
  }
  return false;
}
function buildParseOptionsKey(options?: ParserOptions): string | null {
  if (!options) return '';
  const keys = Object.keys(options).sort();
  let out = '';
  for (let i = 0; i < keys.length; i += 1) {
    const key = keys[i];
    const val = (options as Record<string, unknown>)[key];
    if (val === undefined) continue;
    if (typeof val === 'function') return null;
    if (Array.isArray(val)) {
      out += `${key}=${JSON.stringify(val)};`;
    } else if (typeof val === 'object' && val !== null) { return null; } else {
      out += `${key}=${String(val)};`;
    }
  }
  return out;
}
const parseJsFastCache = new Map<string, ReturnType<typeof parseBabel>>();
const blankJsCache = new Map<string, string>();
const stripJsCommentsCache = new Map<string, string>();
let lastStripCommentsSrc = '';
let lastStripCommentsOut = '';
const jsAstFactsCache = new Map<string, JsAstFacts>();
const markupWalkCache = new Map<string, MarkupWalk>();
const stripToMarkupCache = new Map<string, string>();
let transientCacheDepth = 0;
export function beginTransientValidatorCache(): void {
  transientCacheDepth += 1;
}
export function endTransientValidatorCache(): void {
  transientCacheDepth = Math.max(0, transientCacheDepth - 1);
  if (transientCacheDepth === 0) clearTransientAstCaches();
}
export function clearTransientAstCaches(): void {
  parseJsFastCache.clear();
  markupWalkCache.clear();
  stripToMarkupCache.clear();
  blankJsCache.clear();
  stripJsCommentsCache.clear();
  lastStripCommentsSrc = '';
  lastStripCommentsOut = '';
  jsAstFactsCache.clear();
}
function countCommentMarkers(source: string): number {
  let count = 0;
  for (let idx = source.indexOf('/'); idx !== -1; idx = source.indexOf('/', idx + 1)) {
    const next = source[idx + 1];
    if (next === '*' || next === '/') {
      count += 1;
      if (count > MAX_ATTACH_COMMENTS) return count;
      idx += 1;
    }
  }
  return count;
}
export function parseJsFast(source: string, options?: ParserOptions): ReturnType<typeof parseBabel> {
  if (source.length > MAX_JS_PARSE_BYTES) {
    throw new Error(`JS source exceeds parse limit (${source.length} > ${MAX_JS_PARSE_BYTES} bytes)`);
  }
  const overCommentLimit = countCommentMarkers(source) > MAX_ATTACH_COMMENTS;
  const attachComment = options?.attachComment !== undefined
    ? options.attachComment
    : !overCommentLimit;
  const resolvedOpts: ParserOptions = { ...options, attachComment };
  const canCache = transientCacheDepth > 0 && source.length <= MAX_AST_CACHE_BYTES;
  const optKey = canCache ? buildParseOptionsKey(resolvedOpts) : null;
  const cacheKey = optKey !== null ? validatorCacheKey(source, optKey) : null;
  if (cacheKey !== null) {
    const cached = validatorLruGet(parseJsFastCache, cacheKey);
    if (cached !== undefined) return cached;
  }
  const parseInput = !attachComment && overCommentLimit
    ? stripJsCommentsSafe(source)
    : source;
  const ast = parseBabel(parseInput, resolvedOpts);
  if (cacheKey !== null) { validatorLruSet(parseJsFastCache, cacheKey, ast, AST_CACHE_MAX_ENTRIES); }
  return ast;
}
export interface JsScanOptions {
  blankStrings: boolean;
  allowSingleLineHtmlOpenComment?: boolean;
  preserveUnterminatedBlockComment?: boolean;
  preserveQuotes?: boolean;
}
const REGEX_PRECEDING_KEYWORDS = new Set(['return', 'throw', 'case', 'delete', 'void', 'typeof', 'await', 'in', 'instanceof', 'new', 'else', 'do', 'export', 'default']);
const STMT_PAREN_KEYWORDS = new Set(['if', 'while', 'for', 'with']);
const BLOCK_HEAD_PAREN_KEYWORDS = new Set(['switch', 'catch']);
const BLOCK_FOLLOW_KEYWORDS = new Set(['else', 'do', 'try', 'finally', 'catch', 'static']);
const MODIFIER_KEYWORDS = new Set(['async', 'export', 'default', 'declare', 'abstract', 'static', 'public', 'private', 'protected', 'readonly', 'override']);
const MODULE_STMT_KEYWORDS = new Set(['import', 'export']);
const ID_START_NON_ASCII_RE = /[\p{ID_Start}]/u;
const ID_CONT_NON_ASCII_RE = /[\p{ID_Continue}$\u200C\u200D]/u;
function isJsIdStart(source: string, idx: number): number {
  const code = source.charCodeAt(idx);
  if ((code >= 65 && code <= 90) || (code >= 97 && code <= 122) || code === 95 || code === 36) return 1;
  if (code < 0x80) return 0;
  const cp = source.codePointAt(idx);
  if (cp === undefined) return 0;
  const ch = String.fromCodePoint(cp);
  return ID_START_NON_ASCII_RE.test(ch) ? ch.length : 0;
}
function isJsIdContinue(source: string, idx: number): number {
  const code = source.charCodeAt(idx);
  if ((code >= 65 && code <= 90) || (code >= 97 && code <= 122) || (code >= 48 && code <= 57) || code === 95 || code === 36) return 1;
  if (code < 0x80) return 0;
  const cp = source.codePointAt(idx);
  if (cp === undefined) return 0;
  const ch = String.fromCodePoint(cp);
  return ID_CONT_NON_ASCII_RE.test(ch) ? ch.length : 0;
}
function tryScanJsWithBabel(source: string, options: JsScanOptions): { text: string; terminated: boolean } | null {
  if (
    source.length === 0
    || source.length > MAX_JS_PARSE_BYTES
    || countCommentMarkers(source) > MAX_ATTACH_COMMENTS
    || isHtmlDocumentOrFragment(source)
    || source.trimStart().startsWith('<?xml')
  ) {
    return null;
  }
  const allowHtmlOpen = options.allowSingleLineHtmlOpenComment ?? true;
  const parseOpts = (plugins: ParserOptions['plugins']): ParserOptions => ({
    sourceType: allowHtmlOpen ? 'script' : 'unambiguous',
    allowReturnOutsideFunction: true,
    allowAwaitOutsideFunction: true,
    allowImportExportEverywhere: true,
    allowSuperOutsideMethod: true,
    allowNewTargetOutsideFunction: true,
    tokens: true,
    attachComment: false,
    plugins,
  });
  let ast: ReturnType<typeof parseBabel>;
  try {
    ast = parseBabel(source, parseOpts(['typescript', 'decorators-legacy']));
  } catch {
    if (!source.includes('<')) return null;
    try {
      ast = parseBabel(source, parseOpts(['jsx', 'typescript', 'decorators-legacy']));
    } catch {
      return null;
    }
  }
  const spans: Array<{ start: number; end: number; kind: 'comment' | 'string' | 'backtick' | 'rawtext' | 'regexp' }> = [];
  for (const c of ast.comments ?? []) {
    if (typeof c.start === 'number' && typeof c.end === 'number' && c.end > c.start) {
      spans.push({ start: c.start, end: c.end, kind: 'comment' });
    }
  }
  if (options.blankStrings) {
    const tokens = (ast as unknown as { tokens?: Array<{ type?: { label?: string }; start?: number; end?: number }> }).tokens ?? [];
    for (const t of tokens) {
      const label = t.type?.label;
      if (!label || typeof t.start !== 'number' || typeof t.end !== 'number' || t.end <= t.start) continue;
      if (label === 'string') spans.push({ start: t.start, end: t.end, kind: 'string' });
      else if (label === '`') spans.push({ start: t.start, end: t.end, kind: 'backtick' });
      else if (label === 'template' || label === 'jsxText') spans.push({ start: t.start, end: t.end, kind: 'rawtext' });
      else if (label === 'regexp') spans.push({ start: t.start, end: t.end, kind: 'regexp' });
    }
  }
  if (spans.length === 0) return { text: source, terminated: true };
  spans.sort((a, b) => a.start - b.start || a.end - b.end);
  const out: string[] = [];
  let cursor = 0;
  const pushBlank = (start: number, end: number): void => {
    let segStart = start;
    for (let k = start; k < end; k += 1) {
      const ch = source[k]!;
      if (ch === '\n' || ch === '\r') {
        if (k > segStart) out.push(' '.repeat(k - segStart));
        out.push(ch);
        segStart = k + 1;
      }
    }
    if (end > segStart) out.push(' '.repeat(end - segStart));
  };
  for (const sp of spans) {
    if (sp.start < cursor) continue;
    if (sp.start > cursor) out.push(source.slice(cursor, sp.start));
    if (sp.kind === 'string' && options.preserveQuotes && sp.end - sp.start >= 2) {
      out.push(source[sp.start]!);
      if (sp.end - 1 > sp.start + 1) pushBlank(sp.start + 1, sp.end - 1);
      out.push(source[sp.end - 1]!);
    } else if (sp.kind === 'backtick' && options.preserveQuotes) {
      out.push('`');
    } else {
      pushBlank(sp.start, sp.end);
    }
    cursor = sp.end;
  }
  if (cursor < source.length) out.push(source.slice(cursor));
  return { text: out.join(''), terminated: true };
}
export function scanJsCommentsAndStringsWithStatus(source: string, options: JsScanOptions): { text: string; terminated: boolean } {
  const normalized: JsScanOptions = {
    ...options,
    allowSingleLineHtmlOpenComment: options.allowSingleLineHtmlOpenComment ?? true,
  };
  const babelResult = tryScanJsWithBabel(source, normalized);
  if (babelResult !== null) return babelResult;
  return scanJsCommentsAndStringsFallback(source, normalized);
}
const isJsLineTerminator = (ch: string | undefined): boolean => (
  ch === '\n' || ch === '\r' || ch === '\u2028' || ch === '\u2029'
);
export function scanJsCommentsAndStringsFallback(source: string, options: JsScanOptions): { text: string; terminated: boolean } {
  const {
    blankStrings,
    allowSingleLineHtmlOpenComment = true,
    preserveUnterminatedBlockComment = false,
    preserveQuotes = false,
  } = options;
  const len = source.length;
  const out: string[] = [];
  type OuterDeclState = {
    pendingFnOrClass: 'decl' | 'expr' | null;
    pendingDeclHead: boolean;
    pendingInterfaceDecl: boolean;
    pendingFnIsGenerator: boolean;
    pendingMethodFromParen: boolean;
    pendingBlockKeyword: boolean;
    justClosedParen: boolean;
    inClassHeritage: boolean;
    inClassImplements: boolean;
    inTypeAssertion: boolean;
    inTypeAlias: boolean;
    pendingTypeAlias: boolean;
    inAmbientDecl: boolean;
    inModuleStmt: boolean;
    angleDepth: number;
  };
  const braceStack: Array<{
    kind: 'block' | 'fn-expr' | 'obj' | 'type-obj' | 'template' | 'jsx-tag-expr' | 'jsx-child-expr' | 'meta-obj';
    isFn: boolean;
    isGen: boolean;
    isClassBody: boolean;
    outer?: OuterDeclState;
  }> = [];
  const parenStack: Array<{
    kind: 'stmt' | 'for-stmt' | 'block-head' | 'expr';
    fnKind: 'decl' | 'expr' | null;
    fnIsGen: boolean;
    isClassHead: boolean;
    isMethod: boolean;
    sawSemi: boolean;
    sawTopEq: boolean;
    prevCanPrecedeForOf: boolean;
    braceDepth: number;
    bracketDepth: number;
    heritage: boolean;
    implementsClause: boolean;
    inDecorator: boolean;
    inTypeAssertion: boolean;
    inModuleStmt: boolean;
  }> = [];
  const jsxStack: Array<{ phase: 'open-tag' | 'children' | 'close-tag'; selfClosing: boolean; braceDepth: number; tagAngleDepth: number }> = [];
  let i = 0;
  let canRegex = true;
  let stmtStart = true;
  let canStartDecl = true;
  let canAsiStartStmt = true;
  let pendingBlockKeyword = false;
  let pendingArrowFn = false;
  let pendingDeclHead = false;
  let pendingFnOrClass: 'decl' | 'expr' | null = null;
  let pendingClassBody = false;
  let pendingInterfaceDecl = false;
  let pendingFnIsGenerator = false;
  let pendingMethodAfterStar = false;
  let pendingMethodAfterStarBracketDepth = -1;
  let pendingMethodFromParen = false;
  let inClassHeritage = false;
  let inClassImplements = false;
  let prevWasStmtConst = false;
  let pendingTypeAlias = false;
  let inTypeAlias = false;
  let inTypeAssertion = false;
  let pendingReturnTypeObj = false;
  let inExprArrow = false;
  let exprArrowBraceDepth = -1;
  let exprArrowParenDepth = -1;
  let exprArrowBracketDepth = -1;
  let inAmbientDecl = false;
  let ambientBraceDepth = -1;
  let inDecorator = false;
  let inModuleStmt = false;
  let expectModuleSpecifier = false;
  let bracketDepth = 0;
  let angleDepth = 0;
  let ternaryDepth = 0;
  let justClosedParen = false;
  let prevIsDot = false;
  let prevIsHash = false;
  let prevWord = '';
  let prevAsiStmtEndKeyword = false;
  let prevBreakOrContinue = false;
  let forAwaitStage: number = 0;
  let lineHasOnlyTrivia = true;
  let sawNewlineSinceToken = true;
  let prevNonSpaceChar = '';
  let terminated = true;
  const isInsideGeneratorFn = (): boolean => {
    if (inExprArrow) return false;
    for (let k = braceStack.length - 1; k >= 0; k -= 1) {
      if (braceStack[k]!.isFn) return braceStack[k]!.isGen;
    }
    return false;
  };
  const inMethodContainer = (): boolean => {
    const top = braceStack[braceStack.length - 1];
    return Boolean(top && (top.kind === 'obj' || top.isClassBody));
  };
  const snapshotOuter = (): OuterDeclState => ({
    pendingFnOrClass,
    pendingDeclHead,
    pendingInterfaceDecl,
    pendingFnIsGenerator,
    pendingMethodFromParen,
    pendingBlockKeyword,
    justClosedParen,
    inClassHeritage,
    inClassImplements,
    inTypeAssertion,
    inTypeAlias,
    pendingTypeAlias,
    inAmbientDecl,
    inModuleStmt,
    angleDepth,
  });
  const restoreOuter = (o: OuterDeclState): void => {
    pendingFnOrClass = o.pendingFnOrClass;
    pendingDeclHead = o.pendingDeclHead;
    pendingInterfaceDecl = o.pendingInterfaceDecl;
    pendingFnIsGenerator = o.pendingFnIsGenerator;
    pendingMethodFromParen = o.pendingMethodFromParen;
    pendingBlockKeyword = o.pendingBlockKeyword;
    justClosedParen = o.justClosedParen;
    inClassHeritage = o.inClassHeritage;
    inClassImplements = o.inClassImplements;
    inTypeAssertion = o.inTypeAssertion;
    inTypeAlias = o.inTypeAlias;
    pendingTypeAlias = o.pendingTypeAlias;
    inAmbientDecl = o.inAmbientDecl;
    inModuleStmt = o.inModuleStmt;
    angleDepth = o.angleDepth;
  };
  const skipJsLineComment = (pos: number): number => {
    let k = pos + 2;
    while (k < len && !isJsLineTerminator(source[k])) k += 1;
    return k;
  };
  const skipJsBlockComment = (pos: number): number => {
    const end = source.indexOf('*/', pos + 2);
    return end === -1 ? len : end + 2;
  };
  const skipJsQuotedString = (pos: number): number => {
    const q = source[pos]!;
    let k = pos + 1;
    while (k < len) {
      if (source[k] === '\\' && k + 1 < len) {
        k += source[k + 1] === '\r' && source[k + 2] === '\n' ? 3 : 2;
        continue;
      }
      if (source[k] === q) return k + 1;
      if (source[k] === '\n' || source[k] === '\r') return k;
      k += 1;
    }
    return len;
  };
  const skipJsxAttrString = (pos: number): number => {
    const q = source[pos]!;
    const close = source.indexOf(q, pos + 1);
    return close === -1 ? len : close + 1;
  };
  const skipJsxOpenAndChildren = (pos: number): number => {
    const c1 = source[pos + 1];
    let tagName = '';
    let k = pos + 1;
    if (c1 === '>') {
      k += 1;
    } else if (c1 && /[A-Za-z_$]/.test(c1)) {
      while (k < len && /[A-Za-z0-9_$.:-]/.test(source[k]!)) k += 1;
      tagName = source.slice(pos + 1, k);
      let ta = 0;
      const bd = 0;
      while (k < len) {
        const c = source[k]!;
        if (c === '"' || c === "'") { k = skipJsxAttrString(k); continue; }
        if (c === '/' && source[k + 1] === '/') { k = skipJsLineComment(k); continue; }
        if (c === '/' && source[k + 1] === '*') { k = skipJsBlockComment(k); continue; }
        if (c === '{') { k = skipBalancedJsxBrace(k); continue; }
        if (c === '<' && bd === 0) { ta += 1; k += 1; continue; }
        if (c === '>' && bd === 0) {
          if (ta > 0) { ta -= 1; k += 1; continue; }
          let back = k - 1;
          while (back > pos && /\s/.test(source[back]!)) back -= 1;
          if (source[back] === '/') return k + 1;
          k += 1;
          break;
        }
        k += 1;
      }
    } else {
      return pos + 1;
    }
    const stack: string[] = [tagName];
    while (k < len && stack.length > 0) {
      const c = source[k]!;
      if (c === '{') { k = skipBalancedJsxBrace(k); continue; }
      if (c === '<') {
        if (source[k + 1] === '/') {
          let j = k + 2;
          while (j < len && /[A-Za-z0-9_$.:-]/.test(source[j]!)) j += 1;
          const closeName = source.slice(k + 2, j);
          const gt = source.indexOf('>', j);
          k = gt === -1 ? len : gt + 1;
          if (stack[stack.length - 1] === closeName) stack.pop();
          continue;
        }
        if (source[k + 1] === '>') {
          stack.push('');
          k += 2;
          continue;
        }
        if (/[A-Za-z_$]/.test(source[k + 1] ?? '')) {
          let j = k + 1;
          while (j < len && /[A-Za-z0-9_$.:-]/.test(source[j]!)) j += 1;
          const subName = source.slice(k + 1, j);
          let ta = 0;
          let selfClose = false;
          while (j < len) {
            const sc = source[j]!;
            if (sc === '"' || sc === "'") { j = skipJsxAttrString(j); continue; }
            if (sc === '/' && source[j + 1] === '/') { j = skipJsLineComment(j); continue; }
            if (sc === '/' && source[j + 1] === '*') { j = skipJsBlockComment(j); continue; }
            if (sc === '{') { j = skipBalancedJsxBrace(j); continue; }
            if (sc === '<') { ta += 1; j += 1; continue; }
            if (sc === '>') {
              if (ta > 0) { ta -= 1; j += 1; continue; }
              let back = j - 1;
              while (back > k && /\s/.test(source[back]!)) back -= 1;
              selfClose = source[back] === '/';
              j += 1;
              break;
            }
            j += 1;
          }
          if (!selfClose) stack.push(subName);
          k = j;
          continue;
        }
      }
      k += 1;
    }
    return k;
  };
  const skipBalancedJsxTemplate = (pos: number): number => {
    let k = pos + 1;
    while (k < len) {
      const c = source[k]!;
      if (c === '\\' && k + 1 < len) { k += 2; continue; }
      if (c === '`') return k + 1;
      if (c === '$' && source[k + 1] === '{') {
        k = skipBalancedJsxBrace(k + 1);
        continue;
      }
      k += 1;
    }
    return len;
  };
  const skipBalancedJsxBrace = (pos: number): number => {
    let k = pos + 1;
    let depth = 1;
    let expectJsx = true;
    while (k < len && depth > 0) {
      const c = source[k]!;
      if (/\s/.test(c)) { k += 1; continue; }
      if (c === '/' && source[k + 1] === '/') { k = skipJsLineComment(k); continue; }
      if (c === '/' && source[k + 1] === '*') { k = skipJsBlockComment(k); continue; }
      if (c === '"' || c === "'") { k = skipJsQuotedString(k); expectJsx = false; continue; }
      if (c === '`') { k = skipBalancedJsxTemplate(k); expectJsx = false; continue; }
      if (c === '{') { depth += 1; expectJsx = true; k += 1; continue; }
      if (c === '}') { depth -= 1; expectJsx = false; k += 1; continue; }
      if (c === '<' && expectJsx && (source[k + 1] === '>' || /[A-Za-z_$]/.test(source[k + 1] ?? ''))) {
        k = skipJsxOpenAndChildren(k);
        expectJsx = false;
        continue;
      }
      expectJsx = '([,;:?=&|^~+-%!{}'.includes(c);
      k += 1;
    }
    return k;
  };
  const isGenericArrowAfterClose = (posAfterGt: number): boolean => {
    let k = posAfterGt;
    while (k < len && /\s/.test(source[k]!)) k += 1;
    if (source[k] !== '(') return false;
    let pDepth = 1;
    k += 1;
    while (k < len && pDepth > 0) {
      const c = source[k]!;
      if (c === '"' || c === "'") { k = skipJsQuotedString(k); continue; }
      if (c === '`') { k = skipBalancedJsxTemplate(k); continue; }
      if (c === '/' && source[k + 1] === '/') { k = skipJsLineComment(k); continue; }
      if (c === '/' && source[k + 1] === '*') { k = skipJsBlockComment(k); continue; }
      if (c === '(') pDepth += 1;
      else if (c === ')') pDepth -= 1;
      k += 1;
    }
    if (pDepth !== 0) return false;
    while (k < len && /\s/.test(source[k]!)) k += 1;
    return source[k] === ':' || (source[k] === '=' && source[k + 1] === '>');
  };
  const looksLikeJsxOpenTag = (pos: number): boolean => {
    const c1 = source[pos + 1];
    if (c1 === '>') return true;
    if (!c1 || !/[A-Za-z_$]/.test(c1)) return false;
    let k = pos + 1;
    while (k < len && /[A-Za-z0-9_$.:-]/.test(source[k]!)) k += 1;
    const tagName = source.slice(pos + 1, k);
    let tAngleDepth = 0;
    let sawAttr = false;
    let sawTypeArgs = false;
    while (k < len) {
      const c = source[k]!;
      if (/\s/.test(c)) { k += 1; continue; }
      if (c === '"' || c === "'") { sawAttr = true; k = skipJsxAttrString(k); continue; }
      if (c === '/' && source[k + 1] === '/') { k = skipJsLineComment(k); continue; }
      if (c === '/' && source[k + 1] === '*') { k = skipJsBlockComment(k); continue; }
      if (c === '{') { sawAttr = true; k = skipBalancedJsxBrace(k); continue; }
      if (c === '<') { sawTypeArgs = true; tAngleDepth += 1; k += 1; continue; }
      if (c === '>' && tAngleDepth > 0) { tAngleDepth -= 1; k += 1; continue; }
      if (c === '=' && source[k + 1] === '>' && tAngleDepth === 0) return false;
      if (c === '/' && source[k + 1] === '>' && tAngleDepth === 0) return true;
      if (c === '>' && tAngleDepth === 0) {
        if (!sawAttr && !sawTypeArgs && isGenericArrowAfterClose(k + 1)) return false;
        const closeNeedle = `</${tagName}`;
        let scan = k + 1;
        while (scan < len) {
          const chAt = source[scan]!;
          if (chAt === '/' && source[scan + 1] === '/') { scan = skipJsLineComment(scan); continue; }
          if (chAt === '/' && source[scan + 1] === '*') { scan = skipJsBlockComment(scan); continue; }
          if (chAt === '{') { scan = skipBalancedJsxBrace(scan); continue; }
          if ((chAt === '"' || chAt === "'") && !sawAttr && !sawTypeArgs) {
            const prevNonWs = scan > 0 ? source.slice(0, scan).trimEnd().slice(-1) : '';
            if (prevNonWs === '=' || prevNonWs === '(' || prevNonWs === ',' || prevNonWs === ':' || prevNonWs === '[') {
              scan = skipJsQuotedString(scan);
              continue;
            }
          }
          if (source.startsWith(closeNeedle, scan)) {
            const after = source[scan + closeNeedle.length];
            if (after === '>' || (after !== undefined && /\s/.test(after))) return true;
          }
          scan += 1;
        }
        return false;
      }
      if (tAngleDepth === 0 && c === ';') return false;
      if (tAngleDepth === 0 && /[A-Za-z_$.:]/.test(c)) sawAttr = true;
      k += 1;
    }
    return false;
  };
  const resetAfterExpr = (preserveModuleDecl = false): void => {
    canRegex = false;
    stmtStart = false;
    canStartDecl = false;
    canAsiStartStmt = true;
    pendingBlockKeyword = false;
    pendingArrowFn = false;
    if (!preserveModuleDecl) {
      pendingDeclHead = false;
      pendingFnOrClass = null;
      pendingClassBody = false;
      pendingInterfaceDecl = false;
    }
    pendingFnIsGenerator = false;
    pendingMethodAfterStar = false;
    pendingMethodAfterStarBracketDepth = -1;
    pendingMethodFromParen = false;
    inClassHeritage = false;
    inClassImplements = false;
    prevWasStmtConst = false;
    pendingTypeAlias = false;
    inTypeAssertion = false;
    inDecorator = false;
    expectModuleSpecifier = false;
    angleDepth = 0;
    justClosedParen = false;
    prevIsDot = false;
    prevIsHash = false;
    prevWord = '';
    const keepAsiTypeEnd = inTypeAlias || (inAmbientDecl && braceStack.length === ambientBraceDepth);
    prevAsiStmtEndKeyword = keepAsiTypeEnd;
    prevBreakOrContinue = false;
    forAwaitStage = 0;
    lineHasOnlyTrivia = false;
    sawNewlineSinceToken = false;
    const topP = parenStack[parenStack.length - 1];
    if (topP?.kind === 'for-stmt' && braceStack.length === topP.braceDepth && bracketDepth === topP.bracketDepth) {
      topP.prevCanPrecedeForOf = true;
    }
  };
  const pushBlank = (start: number, end: number): void => {
    let segStart = start;
    for (let k = start; k < end; k += 1) {
      const ch = source[k]!;
      if (ch === '\n' || ch === '\r') {
        if (k > segStart) out.push(' '.repeat(k - segStart));
        out.push(ch);
        segStart = k + 1;
      }
    }
    if (end > segStart) out.push(' '.repeat(end - segStart));
  };
  const scanTemplateText = (): void => {
    const start = i;
    while (i < len) {
      const ch = source[i]!;
      if (ch === '\\' && i + 1 < len) { i += 2; continue; }
      if (ch === '`') {
        i += 1;
        if (blankStrings) {
          if (preserveQuotes && i - 1 >= start) {
            pushBlank(start, i - 1);
            out.push('`');
          } else {
            pushBlank(start, i);
          }
        } else {
          out.push(source.slice(start, i));
        }
        resetAfterExpr();
        prevNonSpaceChar = 's';
        return;
      }
      if (ch === '$' && source[i + 1] === '{') {
        if (blankStrings) {
          pushBlank(start, i);
        } else {
          out.push(source.slice(start, i));
        }
        out.push('${');
        i += 2;
        braceStack.push({ kind: 'template', isFn: false, isGen: false, isClassBody: false });
        canRegex = true;
        stmtStart = true;
        canStartDecl = true;
        canAsiStartStmt = false;
        pendingBlockKeyword = false;
        pendingDeclHead = false;
        pendingFnOrClass = null;
        pendingFnIsGenerator = false;
        pendingMethodAfterStar = false;
        inClassHeritage = false;
        inClassImplements = false;
        prevWasStmtConst = false;
        pendingTypeAlias = false;
        inTypeAlias = false;
        inTypeAssertion = false;
        inDecorator = false;
        inModuleStmt = false;
        expectModuleSpecifier = false;
        angleDepth = 0;
        justClosedParen = false;
        prevIsDot = false;
        prevIsHash = false;
        prevWord = '';
        prevAsiStmtEndKeyword = false;
        prevBreakOrContinue = false;
        forAwaitStage = 0;
        lineHasOnlyTrivia = false;
        sawNewlineSinceToken = false;
        prevNonSpaceChar = '{';
        return;
      }
      i += 1;
    }
    terminated = false;
    if (blankStrings) {
      pushBlank(start, i);
    } else {
      out.push(source.slice(start, i));
    }
    resetAfterExpr();
    prevNonSpaceChar = 's';
  };
  while (i < len) {
    const ch = source[i]!;
    const next = source[i + 1];
    const activeJsx = jsxStack.length > 0 && braceStack.length === jsxStack[jsxStack.length - 1]!.braceDepth
      ? jsxStack[jsxStack.length - 1]!
      : null;
    if (activeJsx) {
      if (activeJsx.phase === 'children') {
        if (ch === '{') {
          out.push('{');
          i += 1;
          braceStack.push({ kind: 'jsx-child-expr', isFn: false, isGen: false, isClassBody: false });
          canRegex = true;
          stmtStart = false;
          canStartDecl = false;
          canAsiStartStmt = false;
          pendingBlockKeyword = false;
          pendingDeclHead = false;
          pendingFnOrClass = null;
          prevIsDot = false;
          prevIsHash = false;
          prevWord = '';
          prevNonSpaceChar = '{';
          continue;
        }
        if (ch === '<') {
          if (next === '/') {
            out.push('</');
            i += 2;
            activeJsx.phase = 'close-tag';
            continue;
          }
          if (next === '>') {
            out.push('<>');
            i += 2;
            jsxStack.push({ phase: 'children', selfClosing: false, braceDepth: braceStack.length, tagAngleDepth: 0 });
            continue;
          }
          out.push('<');
          i += 1;
          jsxStack.push({ phase: 'open-tag', selfClosing: false, braceDepth: braceStack.length, tagAngleDepth: 0 });
          continue;
        }
        const textStart = i;
        while (i < len && source[i] !== '<' && source[i] !== '{') i += 1;
        if (blankStrings) pushBlank(textStart, i);
        else out.push(source.slice(textStart, i));
        continue;
      }
      if (activeJsx.phase === 'open-tag' && (ch === '"' || ch === "'")) {
        const quote = ch;
        const start = i;
        const close = source.indexOf(quote, i + 1);
        const closed = close !== -1;
        i = closed ? close + 1 : len;
        if (!closed) terminated = false;
        if (blankStrings) {
          if (preserveQuotes) {
            out.push(quote);
            if (closed && i - 1 > start + 1) pushBlank(start + 1, i - 1);
            else if (!closed && i > start + 1) pushBlank(start + 1, i);
            if (closed) out.push(quote);
          } else pushBlank(start, i);
        } else {
          out.push(source.slice(start, i));
        }
        continue;
      }
      if (activeJsx.phase === 'open-tag' && ch === '{') {
        out.push('{');
        i += 1;
        braceStack.push({ kind: 'jsx-tag-expr', isFn: false, isGen: false, isClassBody: false });
        canRegex = true;
        stmtStart = false;
        canStartDecl = false;
        canAsiStartStmt = false;
        prevIsDot = false;
        prevIsHash = false;
        prevWord = '';
        prevNonSpaceChar = '{';
        continue;
      }
      if (ch === '/' && next === '*') {
        const start = i;
        i += 2;
        while (i < len && !(source[i] === '*' && source[i + 1] === '/')) i += 1;
        if (i < len) { i += 2; pushBlank(start, i); }
        else { terminated = false; if (preserveUnterminatedBlockComment) out.push(source.slice(start)); else pushBlank(start, len); i = len; }
        continue;
      }
      if (ch === '/' && next === '/') {
        const start = i;
        i += 2;
        while (i < len && !isJsLineTerminator(source[i])) i += 1;
        pushBlank(start, i);
        continue;
      }
      if (activeJsx.phase === 'open-tag' && ch === '<') {
        activeJsx.tagAngleDepth += 1;
        out.push('<');
        i += 1;
        continue;
      }
      if (activeJsx.phase === 'open-tag' && activeJsx.tagAngleDepth === 0 && ch === '/' && next === '>') {
        out.push('/>');
        i += 2;
        jsxStack.pop();
        if (jsxStack.length === 0 || braceStack.length !== jsxStack[jsxStack.length - 1]!.braceDepth) {
          resetAfterExpr();
          prevNonSpaceChar = '>';
        }
        continue;
      }
      if (ch === '>') {
        out.push('>');
        i += 1;
        if (activeJsx.phase === 'open-tag') {
          if (activeJsx.tagAngleDepth > 0) {
            activeJsx.tagAngleDepth -= 1;
          } else {
            activeJsx.phase = 'children';
          }
        } else {
          jsxStack.pop();
          if (jsxStack.length === 0 || braceStack.length !== jsxStack[jsxStack.length - 1]!.braceDepth) {
            resetAfterExpr();
            prevNonSpaceChar = '>';
          }
        }
        continue;
      }
      out.push(ch);
      i += 1;
      continue;
    }
    if (ch === '/' && next === '/') {
      const start = i;
      i += 2;
      while (i < len && !isJsLineTerminator(source[i])) i += 1;
      pushBlank(start, i);
      continue;
    }
    if (ch === '/' && next === '*') {
      const start = i;
      i += 2;
      while (i < len && !(source[i] === '*' && source[i + 1] === '/')) i += 1;
      const hasNewline = /[\r\n\u2028\u2029]/.test(source.slice(start + 2, i));
      if (i < len) {
        i += 2;
        pushBlank(start, i);
      } else {
        terminated = false;
        if (preserveUnterminatedBlockComment) {
          out.push(source.slice(start));
        } else {
          pushBlank(start, len);
        }
        i = len;
      }
      if (hasNewline) {
        lineHasOnlyTrivia = true;
        sawNewlineSinceToken = true;
        if (prevAsiStmtEndKeyword) {
          canRegex = true;
          stmtStart = true;
          canStartDecl = true;
          canAsiStartStmt = true;
          prevAsiStmtEndKeyword = false;
          prevBreakOrContinue = false;
        }
      }
      continue;
    }
    if (allowSingleLineHtmlOpenComment && ch === '<' && source.startsWith('<!--', i)) {
      const start = i;
      i += 4;
      while (i < len && !isJsLineTerminator(source[i])) i += 1;
      pushBlank(start, i);
      continue;
    }
    if (allowSingleLineHtmlOpenComment && lineHasOnlyTrivia && ch === '-' && source.startsWith('-->', i)) {
      const start = i;
      i += 3;
      while (i < len && !isJsLineTerminator(source[i])) i += 1;
      pushBlank(start, i);
      continue;
    }
    if (ch === "'" || ch === '"') {
      const quote = ch;
      const start = i;
      let closed = false;
      i += 1;
      while (i < len) {
        const c = source[i]!;
        if (c === '\\' && i + 1 < len) {
          i += source[i + 1] === '\r' && source[i + 2] === '\n' ? 3 : 2;
          continue;
        }
        if (c === quote) { i += 1; closed = true; break; }
        if (c === '\n' || c === '\r') break;
        i += 1;
      }
      if (!closed) terminated = false;
      if (blankStrings) {
        if (preserveQuotes) {
          out.push(quote);
          if (closed && i - 1 > start + 1) pushBlank(start + 1, i - 1);
          else if (!closed && i > start + 1) pushBlank(start + 1, i);
          if (closed) out.push(quote);
        } else {
          pushBlank(start, i);
        }
      } else {
        out.push(source.slice(start, i));
      }
      const wasModuleSpec = expectModuleSpecifier;
      const preserveModuleDecl = pendingDeclHead && pendingFnOrClass === 'decl' && !inModuleStmt;
      resetAfterExpr(preserveModuleDecl);
      if (wasModuleSpec) {
        prevAsiStmtEndKeyword = true;
      }
      prevNonSpaceChar = 's';
      continue;
    }
    if (ch === '`') {
      if (!blankStrings || preserveQuotes) out.push('`');
      i += 1;
      if (blankStrings && !preserveQuotes) {
        out.push(' ');
      }
      lineHasOnlyTrivia = false;
      sawNewlineSinceToken = false;
      prevNonSpaceChar = '`';
      scanTemplateText();
      continue;
    }
    if (ch === '<' && canRegex && !source.startsWith('<!--', i) && looksLikeJsxOpenTag(i)) {
      if (next === '>') {
        out.push('<>');
        i += 2;
        jsxStack.push({ phase: 'children', selfClosing: false, braceDepth: braceStack.length, tagAngleDepth: 0 });
      } else {
        out.push('<');
        i += 1;
        jsxStack.push({ phase: 'open-tag', selfClosing: false, braceDepth: braceStack.length, tagAngleDepth: 0 });
      }
      continue;
    }
    if (ch === '/' && canRegex) {
      const start = i;
      i += 1;
      let inClass = false;
      let closed = false;
      while (i < len) {
        const c = source[i]!;
        if (c === '\\' && i + 1 < len && !isJsLineTerminator(source[i + 1])) {
          i += 2;
          continue;
        }
        if (isJsLineTerminator(c)) break;
        if (c === '[') { inClass = true; i += 1; continue; }
        if (c === ']') { inClass = false; i += 1; continue; }
        if (c === '/' && !inClass) {
          i += 1;
          while (i < len && /[a-zA-Z]/.test(source[i]!)) i += 1;
          closed = true;
          break;
        }
        i += 1;
      }
      if (closed) {
        if (blankStrings) pushBlank(start, i);
        else out.push(source.slice(start, i));
        resetAfterExpr();
        prevNonSpaceChar = 's';
        continue;
      }
      out.push('/');
      i = start + 1;
      canRegex = true;
      stmtStart = false;
      canStartDecl = false;
      canAsiStartStmt = false;
      pendingBlockKeyword = false;
      pendingDeclHead = false;
      pendingFnOrClass = null;
      inClassHeritage = false;
      inClassImplements = false;
      prevWasStmtConst = false;
      justClosedParen = false;
      prevIsDot = false;
      prevIsHash = false;
      prevWord = '';
      prevAsiStmtEndKeyword = false;
      prevBreakOrContinue = false;
      forAwaitStage = 0;
      lineHasOnlyTrivia = false;
      sawNewlineSinceToken = false;
      prevNonSpaceChar = '/';
      continue;
    }
    if (ch === '.' && next === '.' && source[i + 2] === '.') {
      out.push('...');
      i += 3;
      canRegex = true;
      stmtStart = false;
      canStartDecl = false;
      canAsiStartStmt = false;
      prevIsDot = false;
      prevIsHash = false;
      prevWord = '';
      prevAsiStmtEndKeyword = false;
      prevBreakOrContinue = false;
      lineHasOnlyTrivia = false;
      sawNewlineSinceToken = false;
      prevNonSpaceChar = '.';
      continue;
    }
    if ((ch === '+' && next === '+') || (ch === '-' && next === '-')) {
      out.push(ch, next);
      i += 2;
      resetAfterExpr();
      prevNonSpaceChar = ch;
      continue;
    }
    if (ch === '=' && next === '>') {
      out.push('=>');
      i += 2;
      canRegex = true;
      stmtStart = false;
      canStartDecl = false;
      canAsiStartStmt = false;
      pendingBlockKeyword = true;
      pendingArrowFn = true;
      inExprArrow = true;
      exprArrowBraceDepth = braceStack.length;
      exprArrowParenDepth = parenStack.length;
      exprArrowBracketDepth = bracketDepth;
      pendingReturnTypeObj = false;
      pendingDeclHead = false;
      pendingFnOrClass = null;
      pendingClassBody = false;
      pendingInterfaceDecl = false;
      pendingFnIsGenerator = false;
      pendingMethodAfterStar = false;
      pendingMethodAfterStarBracketDepth = -1;
      pendingMethodFromParen = false;
      inClassHeritage = false;
      inClassImplements = false;
      prevWasStmtConst = false;
      angleDepth = 0;
      justClosedParen = false;
      prevIsDot = false;
      prevIsHash = false;
      prevWord = '';
      prevAsiStmtEndKeyword = false;
      prevBreakOrContinue = false;
      forAwaitStage = 0;
      lineHasOnlyTrivia = false;
      sawNewlineSinceToken = false;
      prevNonSpaceChar = '>';
      continue;
    }
    if (ch === '(') {
      let kind: 'stmt' | 'for-stmt' | 'block-head' | 'expr' = 'expr';
      const isMethodParen = !prevIsDot && inMethodContainer() && (
        pendingMethodAfterStar
        || pendingMethodFromParen
        || prevNonSpaceChar === ']'
        || (prevWord !== '' && !STMT_PAREN_KEYWORDS.has(prevWord) && !BLOCK_HEAD_PAREN_KEYWORDS.has(prevWord) && !REGEX_PRECEDING_KEYWORDS.has(prevWord) && prevWord !== 'yield' && prevWord !== 'function' && prevWord !== 'class')
      );
      if ((!prevIsDot && !prevIsHash && prevWord === 'for') || forAwaitStage === 2) {
        kind = 'for-stmt';
      } else if (!prevIsDot && !prevIsHash && STMT_PAREN_KEYWORDS.has(prevWord)) {
        kind = 'stmt';
      } else if (!prevIsDot && !prevIsHash && (BLOCK_HEAD_PAREN_KEYWORDS.has(prevWord) || pendingDeclHead || pendingMethodAfterStar || isMethodParen)) {
        kind = 'block-head';
      }
      const savedFnKind = (pendingDeclHead || inClassHeritage) ? pendingFnOrClass : null;
      const savedFnIsGen = (pendingDeclHead || pendingMethodAfterStar) ? pendingFnIsGenerator : false;
      parenStack.push({
        kind,
        fnKind: savedFnKind,
        fnIsGen: savedFnIsGen,
        isClassHead: pendingClassBody,
        isMethod: isMethodParen || pendingMethodAfterStar,
        sawSemi: false,
        sawTopEq: false,
        prevCanPrecedeForOf: false,
        braceDepth: braceStack.length,
        bracketDepth,
        heritage: inClassHeritage,
        implementsClause: inClassImplements,
        inDecorator,
        inTypeAssertion,
        inModuleStmt,
      });
      pendingDeclHead = false;
      pendingFnOrClass = null;
      pendingClassBody = false;
      pendingFnIsGenerator = false;
      pendingMethodAfterStar = false;
      pendingMethodAfterStarBracketDepth = -1;
      pendingMethodFromParen = false;
      inClassHeritage = false;
      inClassImplements = false;
      prevWasStmtConst = false;
      inDecorator = false;
      inTypeAssertion = false;
      inModuleStmt = false;
      angleDepth = 0;
      justClosedParen = false;
      pendingArrowFn = false;
      out.push(ch);
      i += 1;
      canRegex = true;
      stmtStart = false;
      canStartDecl = false;
      canAsiStartStmt = false;
      pendingBlockKeyword = false;
      prevIsDot = false;
      prevIsHash = false;
      prevWord = '';
      prevAsiStmtEndKeyword = false;
      prevBreakOrContinue = false;
      forAwaitStage = 0;
      lineHasOnlyTrivia = false;
      sawNewlineSinceToken = false;
      prevNonSpaceChar = '(';
      continue;
    }
    if (ch === ')') {
      const popped = parenStack.pop() ?? {
        kind: 'expr' as const, fnKind: null, fnIsGen: false, isClassHead: false, isMethod: false, sawSemi: false, sawTopEq: false,
        prevCanPrecedeForOf: false, braceDepth: 0, bracketDepth: 0, heritage: false,
        implementsClause: false, inDecorator: false, inTypeAssertion: false, inModuleStmt: false,
      };
      if (inExprArrow && parenStack.length < exprArrowParenDepth) {
        inExprArrow = false;
      }
      out.push(ch);
      i += 1;
      if (popped.kind === 'stmt' || popped.kind === 'for-stmt') {
        canRegex = true;
        stmtStart = true;
        canStartDecl = true;
        canAsiStartStmt = false;
        pendingBlockKeyword = true;
        pendingFnOrClass = null;
        pendingFnIsGenerator = false;
        pendingMethodFromParen = false;
        inClassHeritage = false;
        inClassImplements = false;
        justClosedParen = false;
      } else if (popped.kind === 'block-head') {
        canRegex = false;
        stmtStart = false;
        canStartDecl = false;
        canAsiStartStmt = true;
        pendingBlockKeyword = true;
        pendingFnOrClass = popped.fnKind;
        pendingFnIsGenerator = popped.fnIsGen;
        pendingClassBody = popped.isClassHead;
        pendingMethodFromParen = popped.isMethod;
        inClassHeritage = popped.heritage;
        inClassImplements = popped.implementsClause;
        justClosedParen = true;
      } else {
        canRegex = false;
        stmtStart = false;
        canStartDecl = popped.inDecorator;
        canAsiStartStmt = true;
        pendingBlockKeyword = false;
        pendingFnOrClass = popped.fnKind;
        pendingFnIsGenerator = popped.fnIsGen;
        pendingClassBody = popped.isClassHead;
        pendingMethodFromParen = false;
        inClassHeritage = popped.heritage;
        inClassImplements = popped.implementsClause;
        inDecorator = popped.inDecorator;
        inTypeAssertion = popped.inTypeAssertion;
        inModuleStmt = popped.inModuleStmt;
        justClosedParen = true;
        const topP = parenStack[parenStack.length - 1];
        if (topP?.kind === 'for-stmt' && braceStack.length === topP.braceDepth && bracketDepth === topP.bracketDepth) {
          topP.prevCanPrecedeForOf = true;
        }
      }
      prevWasStmtConst = false;
      prevIsDot = false;
      prevIsHash = false;
      prevWord = '';
      prevAsiStmtEndKeyword = false;
      prevBreakOrContinue = false;
      forAwaitStage = 0;
      lineHasOnlyTrivia = false;
      sawNewlineSinceToken = false;
      prevNonSpaceChar = ')';
      continue;
    }
    if (ch === '{') {
      let kind: 'block' | 'fn-expr' | 'obj' | 'type-obj' | 'meta-obj' = 'obj';
      let isFn = false;
      let isGen = false;
      let isClassBody = false;
      let outer: OuterDeclState | undefined;
      if (pendingReturnTypeObj) {
        outer = snapshotOuter();
        kind = 'type-obj';
        pendingReturnTypeObj = false;
      } else if (angleDepth > 0 || (inTypeAssertion && parenStack.length === 0)) {
        outer = snapshotOuter();
        kind = 'type-obj';
      } else if (inModuleStmt && parenStack.length === 0 && (prevWord === 'with' || prevWord === 'assert')) {
        outer = snapshotOuter();
        kind = 'meta-obj';
      } else if (inModuleStmt && pendingTypeAlias && parenStack.length === 0) {
        kind = 'meta-obj';
      } else if (inTypeAlias && parenStack.length === 0 && angleDepth === 0) {
        kind = 'type-obj';
      } else if (pendingArrowFn) {
        kind = 'block';
        isFn = true;
        isGen = false;
        inExprArrow = false;
      } else if (pendingMethodFromParen) {
        kind = 'block';
        isFn = true;
        isGen = pendingFnIsGenerator;
      } else if (pendingFnOrClass === 'expr') {
        kind = 'fn-expr';
        isFn = !pendingClassBody;
        isGen = pendingFnIsGenerator;
        isClassBody = pendingClassBody;
      } else if (pendingFnOrClass === 'decl' || pendingBlockKeyword || pendingDeclHead || stmtStart || justClosedParen || prevWord === 'export') {
        kind = 'block';
        if (pendingFnOrClass === 'decl' || pendingFnIsGenerator) {
          isFn = !pendingClassBody;
          isGen = pendingFnIsGenerator;
          isClassBody = pendingClassBody;
        }
      }
      braceStack.push({ kind, isFn, isGen, isClassBody, outer });
      out.push(ch);
      i += 1;
      canRegex = true;
      stmtStart = kind !== 'obj' && kind !== 'type-obj' && kind !== 'meta-obj';
      canStartDecl = stmtStart;
      canAsiStartStmt = stmtStart;
      pendingBlockKeyword = false;
      pendingArrowFn = false;
      pendingDeclHead = false;
      pendingFnOrClass = null;
      pendingClassBody = false;
      pendingInterfaceDecl = false;
      pendingFnIsGenerator = false;
      pendingMethodAfterStar = false;
      pendingMethodAfterStarBracketDepth = -1;
      pendingMethodFromParen = false;
      inClassHeritage = false;
      inClassImplements = false;
      prevWasStmtConst = false;
      pendingTypeAlias = false;
      inDecorator = false;
      angleDepth = 0;
      justClosedParen = false;
      prevIsDot = false;
      prevIsHash = false;
      prevWord = '';
      prevAsiStmtEndKeyword = false;
      prevBreakOrContinue = false;
      forAwaitStage = 0;
      lineHasOnlyTrivia = false;
      sawNewlineSinceToken = false;
      prevNonSpaceChar = '{';
      continue;
    }
    if (ch === '}') {
      const frame = braceStack.pop();
      const kind = frame?.kind;
      if (inExprArrow && braceStack.length < exprArrowBraceDepth) {
        inExprArrow = false;
      }
      out.push(ch);
      i += 1;
      if (kind === 'template') {
        lineHasOnlyTrivia = false;
        sawNewlineSinceToken = false;
        prevNonSpaceChar = '}';
        scanTemplateText();
        continue;
      }
      if (kind === 'jsx-tag-expr' || kind === 'jsx-child-expr') {
        lineHasOnlyTrivia = false;
        sawNewlineSinceToken = false;
        prevNonSpaceChar = '}';
        continue;
      }
      if (frame?.outer) {
        restoreOuter(frame.outer);
        if (kind === 'meta-obj') {
          inModuleStmt = false;
          expectModuleSpecifier = false;
          canRegex = false;
          stmtStart = false;
          canStartDecl = true;
          canAsiStartStmt = true;
          prevAsiStmtEndKeyword = true;
        } else {
          canRegex = false;
          stmtStart = false;
          canStartDecl = false;
          canAsiStartStmt = true;
          prevAsiStmtEndKeyword = inTypeAssertion;
        }
      } else if (kind === 'meta-obj') {
        canRegex = false;
        stmtStart = false;
        canStartDecl = true;
        canAsiStartStmt = true;
        prevAsiStmtEndKeyword = true;
        inModuleStmt = false;
      } else if (kind === 'type-obj') {
        canRegex = false;
        stmtStart = false;
        canStartDecl = true;
        canAsiStartStmt = true;
        prevAsiStmtEndKeyword = true;
      } else if (kind === 'block') {
        canRegex = true;
        stmtStart = true;
        canStartDecl = true;
        canAsiStartStmt = true;
        prevAsiStmtEndKeyword = false;
      } else {
        canRegex = false;
        stmtStart = false;
        canStartDecl = false;
        canAsiStartStmt = true;
        prevAsiStmtEndKeyword = false;
      }
      const topP = parenStack[parenStack.length - 1];
      if (topP?.kind === 'for-stmt' && braceStack.length === topP.braceDepth && bracketDepth === topP.bracketDepth) {
        topP.prevCanPrecedeForOf = true;
      }
      if (!frame?.outer) {
        pendingBlockKeyword = false;
        pendingDeclHead = false;
        pendingFnOrClass = null;
        pendingClassBody = false;
        pendingInterfaceDecl = false;
        inClassHeritage = false;
        inClassImplements = false;
        angleDepth = 0;
        pendingFnIsGenerator = false;
        pendingMethodAfterStar = false;
        pendingMethodAfterStarBracketDepth = -1;
        pendingMethodFromParen = false;
        justClosedParen = false;
      } else if (kind !== 'type-obj') {
        pendingBlockKeyword = false;
        pendingFnIsGenerator = false;
        pendingMethodAfterStar = false;
        pendingMethodAfterStarBracketDepth = -1;
        pendingMethodFromParen = false;
        justClosedParen = false;
      } else {
        pendingBlockKeyword = true;
        pendingMethodAfterStar = false;
        pendingMethodAfterStarBracketDepth = -1;
      }
      pendingArrowFn = false;
      prevWasStmtConst = false;
      inDecorator = false;
      prevIsDot = false;
      prevIsHash = false;
      prevWord = '';
      prevBreakOrContinue = false;
      forAwaitStage = 0;
      lineHasOnlyTrivia = false;
      sawNewlineSinceToken = false;
      prevNonSpaceChar = '}';
      continue;
    }
    const idStartLen = isJsIdStart(source, i);
    const isDigitStart = ch >= '0' && ch <= '9';
    if (idStartLen > 0 || isDigitStart) {
      const wordStart = i;
      const firstStep = idStartLen > 0 ? idStartLen : 1;
      out.push(source.slice(i, i + firstStep));
      i += firstStep;
      while (i < len) {
        const contLen = isJsIdContinue(source, i);
        if (contLen === 0) break;
        out.push(source.slice(i, i + contLen));
        i += contLen;
      }
      const word = source.slice(wordStart, i);
      const isKeyword = !prevIsDot && !prevIsHash && !isDigitStart;
      const wasStmtOrLineStart = stmtStart || (sawNewlineSinceToken && canAsiStartStmt);
      const wasDeclStart = wasStmtOrLineStart || canStartDecl;
      const wasBreakOrContLabel = prevBreakOrContinue && !sawNewlineSinceToken && !isDigitStart;
      const wasAsConst = isKeyword && word === 'const' && prevWord === 'as' && inTypeAssertion;
      if (isKeyword && (word === 'function' || word === 'class')) {
        pendingFnOrClass = wasDeclStart ? 'decl' : 'expr';
        pendingClassBody = word === 'class';
        pendingInterfaceDecl = false;
        pendingDeclHead = true;
        pendingFnIsGenerator = false;
        inClassHeritage = false;
        inClassImplements = false;
        inDecorator = false;
        pendingArrowFn = false;
      } else if (isKeyword && (word === 'interface' || word === 'namespace' || word === 'module' || word === 'global') && wasDeclStart) {
        pendingFnOrClass = 'decl';
        pendingClassBody = false;
        pendingInterfaceDecl = word === 'interface';
        pendingDeclHead = true;
        pendingFnIsGenerator = false;
        inClassHeritage = false;
        inClassImplements = false;
        pendingArrowFn = false;
      } else if (isKeyword && word === 'declare' && wasDeclStart) {
        inAmbientDecl = true;
        ambientBraceDepth = braceStack.length;
      } else if (isKeyword && word === 'enum' && (wasDeclStart || prevWasStmtConst)) {
        pendingFnOrClass = 'decl';
        pendingClassBody = false;
        pendingInterfaceDecl = false;
        pendingDeclHead = true;
        pendingFnIsGenerator = false;
        inClassHeritage = false;
        inClassImplements = false;
      } else if (isKeyword && word === 'type' && wasDeclStart) {
        pendingTypeAlias = true;
      } else if (pendingTypeAlias && isKeyword) {
        pendingTypeAlias = false;
        inTypeAlias = true;
      } else if (isKeyword && (word === 'as' || word === 'satisfies') && !sawNewlineSinceToken && !wasStmtOrLineStart) {
        inTypeAssertion = true;
      } else if (wasAsConst) {
        inTypeAssertion = false;
      } else if (isKeyword && word === 'extends' && angleDepth === 0 && pendingFnOrClass !== null) {
        inClassHeritage = true;
        if (pendingInterfaceDecl) inClassImplements = true;
      } else if (isKeyword && word === 'implements' && angleDepth === 0 && pendingFnOrClass !== null) {
        inClassHeritage = true;
        inClassImplements = true;
      } else if (isKeyword && BLOCK_FOLLOW_KEYWORDS.has(word)) {
        pendingBlockKeyword = true;
        pendingFnOrClass = null;
        pendingClassBody = false;
        pendingInterfaceDecl = false;
        inClassHeritage = false;
        inClassImplements = false;
      } else if (pendingFnOrClass === null && !inDecorator) {
        if (word !== 'extends' && word !== 'implements' && (!isKeyword || !MODIFIER_KEYWORDS.has(word))) pendingBlockKeyword = false;
      }
      if (!isKeyword || word !== 'extends') pendingArrowFn = false;
      if (isKeyword && MODULE_STMT_KEYWORDS.has(word) && wasStmtOrLineStart) {
        inModuleStmt = true;
        if (word === 'import') expectModuleSpecifier = true;
      } else if (isKeyword && word === 'from' && inModuleStmt) {
        expectModuleSpecifier = true;
      } else if (!inModuleStmt) {
        expectModuleSpecifier = false;
      }
      prevWasStmtConst = isKeyword && word === 'const' && wasDeclStart && !wasAsConst;
      const nextForAwaitStage: 0 | 1 | 2 = isKeyword && word === 'for'
        ? 1
        : (isKeyword && word === 'await' && forAwaitStage === 1 ? 2 : 0);
      forAwaitStage = nextForAwaitStage;
      const topParen = parenStack[parenStack.length - 1];
      const isForOf = isKeyword
        && word === 'of'
        && topParen?.kind === 'for-stmt'
        && braceStack.length === topParen.braceDepth
        && bracketDepth === topParen.bracketDepth
        && !topParen.sawSemi
        && !topParen.sawTopEq
        && topParen.prevCanPrecedeForOf;
      if (topParen?.kind === 'for-stmt' && braceStack.length === topParen.braceDepth && bracketDepth === topParen.bracketDepth) {
        topParen.prevCanPrecedeForOf = !(isKeyword && (word === 'var' || word === 'let' || word === 'const' || word === 'await' || word === 'async' || word === 'in' || isForOf));
      }
      canRegex = isKeyword && (
        REGEX_PRECEDING_KEYWORDS.has(word)
        || (word === 'yield' && isInsideGeneratorFn())
        || isForOf
      );
      if (word === 'export' && isKeyword) {
        stmtStart = false;
        canStartDecl = true;
      } else if (word === 'default' && isKeyword) {
        stmtStart = false;
        canStartDecl = true;
      } else {
        stmtStart = isKeyword && (word === 'else' || word === 'do' || (MODIFIER_KEYWORDS.has(word) && wasDeclStart));
        canStartDecl = stmtStart || inDecorator || wasAsConst || (isKeyword && word === 'abstract' && wasDeclStart);
      }
      prevBreakOrContinue = isKeyword && (word === 'break' || word === 'continue');
      const isAmbientOrTypeAtomEnd = (inTypeAlias || (inAmbientDecl && braceStack.length === ambientBraceDepth))
        && parenStack.length === 0 && angleDepth === 0 && !pendingTypeAlias && !pendingDeclHead;
      prevAsiStmtEndKeyword = (isKeyword && (word === 'break' || word === 'continue' || word === 'debugger'))
        || wasBreakOrContLabel
        || isAmbientOrTypeAtomEnd;
      canAsiStartStmt = wasAsConst || !(isKeyword && (
        REGEX_PRECEDING_KEYWORDS.has(word)
        || (word === 'yield' && isInsideGeneratorFn())
        || word === 'extends'
        || word === 'implements'
        || word === 'else'
        || word === 'do'
        || word === 'const'
        || word === 'let'
        || word === 'var'
        || word === 'of'
      ));
      prevWord = isKeyword ? word : '';
      justClosedParen = false;
      prevIsDot = false;
      prevIsHash = false;
      lineHasOnlyTrivia = false;
      sawNewlineSinceToken = false;
      prevNonSpaceChar = 'w';
      continue;
    }
    out.push(ch);
    if (isJsLineTerminator(ch)) {
      lineHasOnlyTrivia = true;
      sawNewlineSinceToken = true;
      if (prevAsiStmtEndKeyword) {
        canRegex = true;
        stmtStart = true;
        canStartDecl = true;
        canAsiStartStmt = true;
        prevAsiStmtEndKeyword = false;
        prevBreakOrContinue = false;
        inTypeAlias = false;
        inAmbientDecl = false;
        ambientBraceDepth = -1;
      }
    } else if (!/\s/.test(ch)) {
      const hadNewlineSinceToken = sawNewlineSinceToken;
      lineHasOnlyTrivia = false;
      sawNewlineSinceToken = false;
      justClosedParen = false;
      pendingArrowFn = false;
      forAwaitStage = 0;
      prevWasStmtConst = false;
      prevAsiStmtEndKeyword = false;
      prevBreakOrContinue = false;
      if (ch === '#') {
        canRegex = false;
        stmtStart = false;
        canStartDecl = false;
        canAsiStartStmt = false;
        prevIsHash = true;
        prevIsDot = false;
        prevWord = '';
        prevNonSpaceChar = '#';
        i += 1;
        continue;
      }
      if (ch === '@') {
        inDecorator = true;
        canRegex = false;
        stmtStart = false;
        canStartDecl = true;
        canAsiStartStmt = false;
        prevIsDot = false;
        prevIsHash = false;
        prevWord = '';
        prevNonSpaceChar = '@';
        i += 1;
        continue;
      }
      if (ch === ';') {
        if (inExprArrow && braceStack.length === exprArrowBraceDepth && parenStack.length === exprArrowParenDepth && bracketDepth === exprArrowBracketDepth) {
          inExprArrow = false;
        }
        pendingReturnTypeObj = false;
        canRegex = true;
        stmtStart = true;
        canStartDecl = true;
        canAsiStartStmt = true;
        pendingBlockKeyword = false;
        pendingDeclHead = false;
        pendingFnOrClass = null;
        pendingClassBody = false;
        pendingInterfaceDecl = false;
        pendingFnIsGenerator = false;
        pendingMethodAfterStar = false;
        pendingMethodAfterStarBracketDepth = -1;
        pendingMethodFromParen = false;
        inClassHeritage = false;
        inClassImplements = false;
        pendingTypeAlias = false;
        inTypeAlias = false;
        inTypeAssertion = false;
        inAmbientDecl = false;
        ambientBraceDepth = -1;
        inDecorator = false;
        inModuleStmt = false;
        expectModuleSpecifier = false;
        angleDepth = 0;
        ternaryDepth = 0;
        const topP = parenStack[parenStack.length - 1];
        if (topP) {
          topP.sawSemi = true;
          topP.prevCanPrecedeForOf = false;
        }
      } else if (ch === '[') {
        bracketDepth += 1;
        if (pendingMethodAfterStar && pendingMethodAfterStarBracketDepth === -1) {
          pendingMethodAfterStarBracketDepth = bracketDepth;
        }
        canRegex = true;
        stmtStart = false;
        canStartDecl = false;
        canAsiStartStmt = false;
        pendingBlockKeyword = false;
      } else if (ch === ']') {
        const closingMethodBracket = pendingMethodAfterStar && bracketDepth === pendingMethodAfterStarBracketDepth;
        bracketDepth = Math.max(0, bracketDepth - 1);
        if (inExprArrow && bracketDepth < exprArrowBracketDepth) {
          inExprArrow = false;
        }
        if (closingMethodBracket) pendingMethodAfterStarBracketDepth = -1;
        canRegex = false;
        stmtStart = false;
        canStartDecl = false;
        canAsiStartStmt = true;
        pendingBlockKeyword = false;
        if (angleDepth === 0 && parenStack.length > 0 && !inClassHeritage) pendingFnOrClass = null;
        const topP = parenStack[parenStack.length - 1];
        if (topP?.kind === 'for-stmt' && braceStack.length === topP.braceDepth && bracketDepth === topP.bracketDepth) {
          topP.prevCanPrecedeForOf = true;
        }
      } else if (ch === '.') {
        canRegex = false;
        stmtStart = false;
        canStartDecl = inDecorator;
        canAsiStartStmt = false;
        pendingBlockKeyword = false;
        if (pendingDeclHead && angleDepth === 0 && !inClassHeritage) pendingFnOrClass = null;
        expectModuleSpecifier = false;
        prevIsDot = true;
        prevIsHash = false;
        prevWord = '';
        prevNonSpaceChar = '.';
        i += 1;
        continue;
      } else if (ch === '<') {
        if (angleDepth > 0 || pendingDeclHead || pendingFnOrClass !== null || inTypeAssertion) {
          angleDepth += 1;
        } else {
          pendingBlockKeyword = false;
          pendingDeclHead = false;
        }
        canRegex = true;
        stmtStart = false;
        canStartDecl = false;
        canAsiStartStmt = false;
      } else if (ch === '>') {
        if (angleDepth > 0) {
          angleDepth -= 1;
          if (angleDepth === 0 && inTypeAssertion) inTypeAssertion = false;
          canRegex = false;
          stmtStart = false;
          canStartDecl = false;
          canAsiStartStmt = true;
        } else {
          canRegex = true;
          stmtStart = false;
          canStartDecl = false;
          canAsiStartStmt = false;
          pendingBlockKeyword = false;
          pendingDeclHead = false;
        }
      } else if (ch === ':') {
        const topBrace = braceStack[braceStack.length - 1]?.kind;
        const inTernary = angleDepth === 0 && ternaryDepth > 0;
        if (inTernary) ternaryDepth -= 1;
        const isFnReturnTypeColon = angleDepth === 0 && !inTernary && parenStack.length === 0
          && (pendingFnIsGenerator || pendingMethodFromParen || (pendingFnOrClass !== null && justClosedParen));
        if (isFnReturnTypeColon) pendingReturnTypeObj = true;
        canRegex = true;
        stmtStart = angleDepth === 0 && !inTernary && (topBrace === undefined || topBrace === 'block');
        canStartDecl = stmtStart;
        canAsiStartStmt = false;
        pendingBlockKeyword = false;
        pendingTypeAlias = false;
        if (angleDepth === 0 && !isFnReturnTypeColon && (pendingFnOrClass === null || parenStack.length > 0)) pendingFnOrClass = null;
      } else if (ch === '*') {
        if (pendingDeclHead) {
          pendingFnIsGenerator = true;
          canRegex = true;
          canAsiStartStmt = false;
        } else if (
          (prevNonSpaceChar === '{' || prevNonSpaceChar === '}' || prevNonSpaceChar === ',' || prevNonSpaceChar === ';' || MODIFIER_KEYWORDS.has(prevWord))
          && braceStack.length > 0
        ) {
          pendingFnIsGenerator = true;
          pendingMethodAfterStar = true;
          canRegex = true;
          canAsiStartStmt = false;
        } else {
          canRegex = true;
          stmtStart = false;
          canStartDecl = false;
          canAsiStartStmt = false;
        }
      } else if (ch === '!') {
        if (next !== '=' && !canRegex && !hadNewlineSinceToken) {
          canRegex = false;
          stmtStart = false;
          canStartDecl = false;
          canAsiStartStmt = true;
        } else {
          canRegex = true;
          stmtStart = false;
          canStartDecl = false;
          canAsiStartStmt = false;
          pendingBlockKeyword = false;
          pendingDeclHead = false;
        }
      } else if ('[,?=&|^~+-%'.includes(ch)) {
        if (ch === ',' && inExprArrow && braceStack.length === exprArrowBraceDepth && parenStack.length === exprArrowParenDepth && bracketDepth === exprArrowBracketDepth) {
          inExprArrow = false;
        }
        if (ch === '=' && next !== '=' && next !== '>') {
          pendingReturnTypeObj = false;
        }
        if (ch === '?' && angleDepth === 0 && next !== '.' && next !== '?') {
          ternaryDepth += 1;
        }
        if (ch === '=' && next !== '=' && next !== '>' && prevNonSpaceChar !== '=' && prevNonSpaceChar !== '!' && prevNonSpaceChar !== '<' && prevNonSpaceChar !== '>') {
          const topP = parenStack[parenStack.length - 1];
          if (topP?.kind === 'for-stmt' && braceStack.length === topP.braceDepth && bracketDepth === topP.bracketDepth) {
            topP.sawTopEq = true;
          }
          pendingTypeAlias = false;
        }
        canRegex = true;
        stmtStart = false;
        canStartDecl = false;
        canAsiStartStmt = false;
        if (angleDepth === 0) {
          pendingBlockKeyword = false;
          pendingDeclHead = false;
          if ((ch === '=' || ch === ',') && parenStack.length === 0 && pendingFnOrClass === null) {
            pendingFnOrClass = null;
          } else if (ch === '=' && parenStack.length > 0) {
            pendingFnOrClass = null;
          } else if (ch === ',' && parenStack.length === 0 && !inClassImplements) {
            pendingFnOrClass = null;
            inClassHeritage = false;
          }
        }
      } else {
        canRegex = true;
        stmtStart = false;
        canStartDecl = false;
        canAsiStartStmt = false;
      }
      prevIsDot = false;
      prevIsHash = false;
      prevWord = '';
      prevNonSpaceChar = ch;
    }
    i += 1;
  }
  return { text: out.join(''), terminated };
}
export function scanJsCommentsAndStrings(source: string, options: JsScanOptions): string {
  return scanJsCommentsAndStringsWithStatus(source, options).text;
}
export function stripJsCommentsSafe(source: string): string {
  if (source.length <= MAX_JS_PARSE_BYTES && source === lastStripCommentsSrc) {
    return lastStripCommentsOut;
  }
  const canTransientCache = transientCacheDepth > 0 && source.length <= MAX_TRANSIENT_SCAN_CACHE_BYTES;
  const cacheKey = canTransientCache ? validatorCacheKey(source) : null;
  if (cacheKey !== null) {
    const cached = validatorLruGet(stripJsCommentsCache, cacheKey);
    if (cached !== undefined) return cached;
  }
  let result: string;
  if (source.length > MAX_JS_PARSE_BYTES || countCommentMarkers(source) > MAX_ATTACH_COMMENTS) {
    result = scanJsCommentsAndStrings(source, { blankStrings: false, preserveUnterminatedBlockComment: true });
  } else {
    try {
      const ast = parseBabel(source, { sourceType: 'unambiguous', allowReturnOutsideFunction: true, errorRecovery: true, attachComment: true, plugins: ['jsx', 'typescript'], });
      const comments = ast.comments ?? [];
      if (comments.length === 0) {
        result = source;
      } else {
        const chars = source.split('');
        for (const c of comments) {
          if (typeof c.start !== 'number' || typeof c.end !== 'number') continue;
          if (c.type === 'CommentBlock' && !source.slice(c.start, c.end).endsWith('*/')) continue;
          for (let i = c.start; i < c.end && i < chars.length; i += 1) {
            if (chars[i] !== '\n' && chars[i] !== '\r') chars[i] = ' ';
          }
        }
        result = chars.join('');
      }
    } catch {
      result = scanJsCommentsAndStrings(source, { blankStrings: false, preserveUnterminatedBlockComment: true });
    }
  }
  if (cacheKey !== null) validatorLruSet(stripJsCommentsCache, cacheKey, result, BLANK_JS_CACHE_MAX_ENTRIES);
  if (source.length <= MAX_JS_PARSE_BYTES) {
    lastStripCommentsSrc = source;
    lastStripCommentsOut = result;
  }
  return result;
}
export function blankJsCommentsAndStrings(source: string): string {
  const maxBytes = transientCacheDepth > 0 ? MAX_TRANSIENT_SCAN_CACHE_BYTES : VALIDATOR_CACHE_MAX_BYTES;
  const canCache = source.length <= maxBytes;
  const cacheKey = canCache ? validatorCacheKey(source) : null;
  if (cacheKey !== null) {
    const cached = validatorLruGet(blankJsCache, cacheKey);
    if (cached !== undefined) return cached;
  }
  const result = scanJsCommentsAndStrings(source, { blankStrings: true });
  if (cacheKey !== null) { validatorLruSet(blankJsCache, cacheKey, result, BLANK_JS_CACHE_MAX_ENTRIES); }
  return result;
}
export function stringLiteralSpans(source: string, quotes: string = "'\"`"): Array<[number, number]> {
  const spans: Array<[number, number]> = [];
  let i = 0;
  while (i < source.length) {
    if (!quotes.includes(source[i])) { i += 1; continue; }
    const quote = source[i];
    let end = i + 1;
    while (end < source.length && source[end] !== quote) end += source[end] === '\\' ? 2 : 1;
    if (end >= source.length) { i += 1; continue; }
    spans.push([i, end + 1]);
    i = end + 1;
  }
  return spans;
}
export interface JsAstFacts { parsedCleanly: boolean; imports: string[]; qualityErrors: string[]; }
function readStaticString(node: Record<string, unknown> | null | undefined): string | null {
  if (!node || typeof node !== 'object') return null;
  if (node.type === 'StringLiteral' && typeof node.value === 'string') return node.value;
  if (node.type === 'TemplateLiteral' && Array.isArray(node.expressions) && node.expressions.length === 0) {
    const quasi = (node.quasis as Array<{ value?: { cooked?: string | null } }> | undefined)?.[0];
    return typeof quasi?.value?.cooked === 'string' ? quasi.value.cooked : null;
  }
  if (node.type === 'BinaryExpression' && node.operator === '+') {
    const l = readStaticString(node.left as Record<string, unknown>);
    const r = readStaticString(node.right as Record<string, unknown>);
    return l !== null && r !== null ? l + r : null;
  }
  return null;
}
function readMemberProp(node: Record<string, unknown>): string | null {
  if (node.type !== 'MemberExpression' && node.type !== 'OptionalMemberExpression') return null;
  const prop = node.property as Record<string, unknown> | undefined;
  if (!prop) return null;
  return !node.computed && prop.type === 'Identifier' && typeof prop.name === 'string' ? prop.name : node.computed ? readStaticString(prop) : null;
}
const GLOBAL_OBJ_NAMES = new Set(['window', 'self', 'globalThis']);
function isGlobalObjectNode(node: Record<string, unknown> | undefined): boolean {
  return Boolean(node && node.type === 'Identifier' && typeof node.name === 'string' && GLOBAL_OBJ_NAMES.has(node.name));
}
function isDocumentObjectNode(node: Record<string, unknown> | undefined): boolean {
  if (!node) return false;
  if (node.type === 'Identifier' && node.name === 'document') return true;
  if (node.type === 'MemberExpression' || node.type === 'OptionalMemberExpression') {
    return isGlobalObjectNode(node.object as Record<string, unknown> | undefined) && readMemberProp(node) === 'document';
  }
  return false;
}
function unwrapCallee(node: Record<string, unknown> | undefined): Record<string, unknown> | undefined {
  let cur = node;
  while (cur) {
    if (cur.type === 'SequenceExpression' && Array.isArray(cur.expressions) && cur.expressions.length > 0) {
      cur = cur.expressions[cur.expressions.length - 1] as Record<string, unknown>;
      continue;
    }
    if (cur.type === 'ParenthesizedExpression' || cur.type === 'TSAsExpression' || cur.type === 'TSNonNullExpression') {
      cur = cur.expression as Record<string, unknown> | undefined;
      continue;
    }
    break;
  }
  return cur;
}
export function extractJsAstFacts(source: string): JsAstFacts {
  if (source.length > MAX_JS_PARSE_BYTES) return { parsedCleanly: false, imports: [], qualityErrors: [] };
  const canCache = source.length <= VALIDATOR_CACHE_MAX_BYTES;
  const cacheKey = canCache ? validatorCacheKey(source) : null;
  if (cacheKey !== null) {
    const cached = validatorLruGet(jsAstFactsCache, cacheKey);
    if (cached !== undefined) { return { parsedCleanly: cached.parsedCleanly, imports: [...cached.imports], qualityErrors: [...cached.qualityErrors], }; }
  }
  let ast: ReturnType<typeof parseBabel>;
  try {
    ast = parseBabel(source, { sourceType: 'unambiguous', allowReturnOutsideFunction: true, errorRecovery: true, attachComment: false, plugins: ['jsx', 'typescript'], });
  } catch { return { parsedCleanly: false, imports: [], qualityErrors: [] }; }
  const imports = new Set<string>();
  const qualityErrors = new Set<string>();
  const addSpec = (n: unknown) => { const s = readStaticString(n as Record<string, unknown>); if (s) imports.add(s); };
  const stack: unknown[] = [ast.program];
  while (stack.length > 0) {
    const raw = stack.pop();
    if (!raw || typeof raw !== 'object') continue;
    const node = raw as Record<string, unknown>;
    const t = node.type;
    if (t === 'ImportDeclaration' || t === 'ExportNamedDeclaration' || t === 'ExportAllDeclaration' || t === 'ImportExpression') { addSpec(node.source); } else if (t === 'CallExpression' || t === 'OptionalCallExpression') {
      const rawCallee = node.callee as Record<string, unknown> | undefined;
      const callee = unwrapCallee(rawCallee);
      const args = Array.isArray(node.arguments) ? node.arguments : [];
      if (rawCallee?.type === 'Import') addSpec(args[0]);
      else if (callee?.type === 'Identifier') {
        if (callee.name === 'require') addSpec(args[0]);
        else if (callee.name === 'eval') qualityErrors.add('Dangerous eval() detected');
        else if (callee.name === 'Function') qualityErrors.add('Dangerous new Function() detected');
      } else if (callee) {
        const prop = readMemberProp(callee);
        const obj = callee.object as Record<string, unknown> | undefined;
        if (isGlobalObjectNode(obj) && prop === 'eval') { qualityErrors.add('Dangerous eval() detected'); }
        else if (isGlobalObjectNode(obj) && prop === 'Function') { qualityErrors.add('Dangerous new Function() detected'); }
        else if (isDocumentObjectNode(obj) && (prop === 'write' || prop === 'writeln')) { qualityErrors.add('document.write() is discouraged'); }
        else if (prop === 'insertAdjacentHTML' && args.length >= 2 && readStaticString(args[1] as Record<string, unknown>) === null) { qualityErrors.add('insertAdjacentHTML called with a dynamic value - sanitize or build with textContent/createElement'); }
      }
    } else if (t === 'NewExpression') {
      const newCallee = unwrapCallee(node.callee as Record<string, unknown> | undefined);
      if (newCallee?.type === 'Identifier' && newCallee.name === 'Function') {
        qualityErrors.add('Dangerous new Function() detected');
      } else if (newCallee) {
        const prop = readMemberProp(newCallee);
        const obj = newCallee.object as Record<string, unknown> | undefined;
        if (isGlobalObjectNode(obj) && prop === 'Function') { qualityErrors.add('Dangerous new Function() detected'); }
      }
    } else if (t === 'AssignmentExpression' && node.left && typeof node.left === 'object') {
      const left = node.left as Record<string, unknown>;
      const prop = readMemberProp(left);
      const op = typeof node.operator === 'string' ? node.operator : '=';
      if ((prop === 'innerHTML' || prop === 'outerHTML') && readStaticString(node.right as Record<string, unknown>) === null) {
        if (left.computed === true) {
          qualityErrors.add(`${prop} (bracket form) assigned a dynamic value - sanitize or build with textContent/createElement`);
        } else if (op === '+=' || op === '||=' || op === '&&=' || op === '??=') {
          qualityErrors.add(`${prop} appended a dynamic value - sanitize or build with textContent/createElement`);
        } else if ((node.right as Record<string, unknown>).type === 'TemplateLiteral') {
          qualityErrors.add(`${prop} assigned an interpolated template - sanitize or build with textContent/createElement`);
        } else {
          qualityErrors.add(`${prop} assigned a dynamic value - sanitize or build with textContent/createElement`);
        }
      }
    }
    for (const key of Object.keys(node)) {
      if (key === 'loc' || key === 'start' || key === 'end' || key.endsWith('Comments')) continue;
      const val = node[key];
      if (Array.isArray(val)) for (const item of val) { if (item && typeof item === 'object') stack.push(item); }
      else if (val && typeof val === 'object' && 'type' in val) stack.push(val);
    }
  }
  const facts: JsAstFacts = { parsedCleanly: (ast.errors?.length ?? 0) === 0, imports: [...imports], qualityErrors: [...qualityErrors] };
  if (cacheKey !== null) {
    validatorLruSet(jsAstFactsCache, cacheKey, facts, JS_AST_FACTS_CACHE_MAX_ENTRIES);
    return { parsedCleanly: facts.parsedCleanly, imports: [...facts.imports], qualityErrors: [...facts.qualityErrors], };
  }
  return facts;
}
const JS_SCRIPT_MIME_TYPES = new Set(['', 'text/javascript', 'application/javascript', 'application/x-javascript', 'text/ecmascript', 'application/ecmascript', 'text/jscript', 'text/livescript', 'text/x-javascript', 'text/x-ecmascript']);
export interface InlineJsScript { body: string; sourceType: 'script' | 'module'; }
type ScriptKind = InlineJsScript['sourceType'] | 'data';
const HTML_SPACE = '\t\n\f\r ';
const isHtmlSpace = (ch: string | undefined): boolean => ch !== undefined && HTML_SPACE.includes(ch);
const endsName = (ch: string | undefined): boolean => isHtmlSpace(ch) || ch === '/' || ch === '>';
export interface HtmlAttribute { name: string; value: string; }
export interface HtmlAttributeSpan extends HtmlAttribute { attrStart: number; attrEnd: number; valueStart: number; valueEnd: number; quote: '"' | "'" | ''; }
export function readHtmlAttributeSpans(html: string, from: number): { attributes: HtmlAttributeSpan[]; allAttributes: HtmlAttributeSpan[]; end: number; selfClosing: boolean } | null {
  const attributes: HtmlAttributeSpan[] = [];
  const allAttributes: HtmlAttributeSpan[] = [];
  const names = new Set<string>();
  let i = from;
  while (i < html.length) {
    let sawSlash = false;
    while (i < html.length && (isHtmlSpace(html[i]) || html[i] === '/')) {
      sawSlash = html[i] === '/';
      i += 1;
    }
    if (i >= html.length) return null;
    if (html[i] === '>') return { attributes, allAttributes, end: i, selfClosing: sawSlash };
    const attrStart = i;
    const nameStart = i;
    if (html[i] === '=') i += 1;
    while (i < html.length && !endsName(html[i]) && html[i] !== '=') i += 1;
    const name = html.slice(nameStart, i).toLowerCase();
    let value = '';
    let valueStart = i;
    let valueEnd = i;
    let quote: '"' | "'" | '' = '';
    let next = i;
    while (next < html.length && isHtmlSpace(html[next])) next += 1;
    if (next >= html.length) return null;
    if (html[next] === '=') {
      next += 1;
      while (next < html.length && isHtmlSpace(html[next])) next += 1;
      if (next >= html.length) return null;
      if (html[next] === '"' || html[next] === "'") {
        quote = html[next] as '"' | "'";
        const close = html.indexOf(quote, next + 1);
        if (close === -1) return null;
        valueStart = next + 1;
        valueEnd = close;
        value = html.slice(valueStart, valueEnd);
        next = close + 1;
      } else {
        valueStart = next;
        while (next < html.length && !isHtmlSpace(html[next]) && html[next] !== '>') next += 1;
        valueEnd = next;
        value = html.slice(valueStart, valueEnd);
      }
    }
    const attrEnd = next;
    const span: HtmlAttributeSpan = { name, value, attrStart, attrEnd, valueStart, valueEnd, quote };
    allAttributes.push(span);
    if (!names.has(name)) {
      names.add(name);
      attributes.push(span);
    }
    i = next;
  }
  return null;
}
export function readHtmlAttributes(html: string, from: number): { attributes: HtmlAttribute[]; end: number; selfClosing: boolean } | null {
  const res = readHtmlAttributeSpans(html, from);
  if (res === null) return null;
  return {
    attributes: res.attributes.map(({ name, value }) => ({ name, value })),
    end: res.end,
    selfClosing: res.selfClosing,
  };
}
const HTML5_ASCII_NAMED_REFERENCES: ReadonlyMap<string, string> = new Map([
  ['AMP', '&'], ['DiacriticalGrave', '`'], ['GT', '>'], ['Hat', '^'], ['LT', '<'],
  ['NewLine', '\n'], ['QUOT', '"'], ['Tab', '\t'], ['UnderBar', '_'], ['VerticalLine', '|'],
  ['amp', '&'], ['apos', "'"], ['ast', '*'], ['bne', '=\u20e5'], ['bsol', '\\'],
  ['colon', ':'], ['comma', ','], ['commat', '@'], ['dollar', '$'], ['equals', '='],
  ['excl', '!'], ['fjlig', 'fj'], ['grave', '`'], ['gt', '>'], ['lbrace', '{'],
  ['lbrack', '['], ['lcub', '{'], ['lowbar', '_'], ['lpar', '('], ['lsqb', '['],
  ['lt', '<'], ['midast', '*'], ['num', '#'], ['nvgt', '>\u20d2'], ['nvlt', '<\u20d2'],
  ['percnt', '%'], ['period', '.'], ['plus', '+'], ['quest', '?'], ['quot', '"'],
  ['rbrace', '}'], ['rbrack', ']'], ['rcub', '}'], ['rpar', ')'], ['rsqb', ']'],
  ['semi', ';'], ['sol', '/'], ['verbar', '|'], ['vert', '|'],
]);
const LEGACY_NO_SEMI_ASCII_ENTITIES: readonly string[] = ['QUOT', 'quot', 'AMP', 'amp', 'GT', 'gt', 'LT', 'lt'];
function decodeEntitiesWithMap(value: string, map: ReadonlyMap<string, string>, inAttribute = true): { text: string; understood: boolean } {
  let understood = true;
  const text = value.replace(/&(#[xX][0-9a-fA-F]+;?|#[0-9]+;?|[a-zA-Z][a-zA-Z0-9]*;?)/g, (whole, body: string, offset: number) => {
    if (body[0] === '#') {
      const hex = body[1] === 'x' || body[1] === 'X';
      const code = Number.parseInt(body.slice(hex ? 2 : 1).replace(/;$/, ''), hex ? 16 : 10);
      if (code === 0 || code > 0x10ffff || (code >= 0xd800 && code <= 0xdfff)) return '\ufffd';
      return String.fromCodePoint(code);
    }
    if (body.endsWith(';')) {
      const named = map.get(body.slice(0, -1));
      if (named !== undefined) return named;
      understood = false;
      return whole;
    }
    for (const legacy of LEGACY_NO_SEMI_ASCII_ENTITIES) {
      if (body.startsWith(legacy)) {
        const rest = body.slice(legacy.length);
        const nextCh = rest.length > 0 ? rest[0] : value[offset + whole.length];
        if (inAttribute && nextCh !== undefined && /[0-9A-Za-z=]/.test(nextCh)) {
          understood = false;
          return whole;
        }
        return `${map.get(legacy)!}${rest}`;
      }
    }
    understood = false;
    return whole;
  });
  return { text, understood };
}
export function decodeCharacterReferences(value: string): { text: string; understood: boolean } { return decodeEntitiesWithMap(value, HTML5_ASCII_NAMED_REFERENCES, true); }
export function decodeHtmlMarkupEntities(value: string, inAttribute = true): { text: string; understood: boolean } { return decodeEntitiesWithMap(value, HTML5_ASCII_NAMED_REFERENCES, inAttribute); }
export function normalizeUrlForSchemeCheck(raw: string): string {
  const decoded = decodeHtmlMarkupEntities(raw).text;
  let stripped = '';
  for (let i = 0; i < decoded.length; i += 1) {
    const ch = decoded[i];
    if (ch !== '\t' && ch !== '\n' && ch !== '\r') stripped += ch;
  }
  let start = 0;
  while (start < stripped.length && stripped.charCodeAt(start) <= 0x20) start += 1;
  return stripped.slice(start);
}
export function classifyInlineJsScriptBlock(attributes: readonly HtmlAttribute[]): ScriptKind {
  const first = (name: string) => attributes.find((a) => a.name === name)?.value;
  if (first('src') !== undefined) return 'data';
  const type = first('type');
  if (type === undefined || type === '') return 'script';
  const { text, understood } = decodeCharacterReferences(type);
  if (!understood) return 'script';
  const mimeType = text.toLowerCase().split(';')[0].replace(/[\t\n\f\r ]+/g, '');
  if (mimeType === 'module') return 'module';
  return JS_SCRIPT_MIME_TYPES.has(mimeType) ? 'script' : 'data';
}
export function inlineScriptEnd(html: string, from: number): number {
  const lower = html.toLowerCase();
  let escaped = false;
  let doubleEscaped = false;
  let i = from;
  for (;;) {
    const bracket = html.indexOf('<', i);
    const dash = html.indexOf('--', i);
    const at = bracket === -1 ? dash : dash === -1 ? bracket : Math.min(bracket, dash);
    if (at === -1) return -1;
    if (at === bracket) {
      if (html.startsWith('<!--', at)) {
        if (!doubleEscaped) escaped = true;
        i = at + 2;
      } else if (escaped && !doubleEscaped && lower.startsWith('<script', at) && endsName(html[at + 7])) {
        doubleEscaped = true;
        i = at + 7;
      } else if (lower.startsWith('</script', at) && endsName(html[at + 8])) {
        if (!doubleEscaped) return at;
        doubleEscaped = false;
        i = at + 8;
      } else { i = at + 1; }
      continue;
    }
    if (html.startsWith('-->', at)) { escaped = false; doubleEscaped = false; i = at + 3; }
    else { i = at + 1; }
  }
}
const RAW_TEXT_ELEMENTS: ReadonlySet<string> = new Set(['style', 'textarea', 'title', 'xmp', 'iframe', 'noembed', 'noframes']);
const FOREIGN_BREAKOUT_TAGS: ReadonlySet<string> = new Set([
  'b', 'big', 'blockquote', 'body', 'br', 'center', 'code', 'dd', 'div', 'dl', 'dt', 'em',
  'embed', 'h1', 'h2', 'h3', 'h4', 'h5', 'h6', 'head', 'hr', 'i', 'img', 'li', 'listing',
  'menu', 'meta', 'nobr', 'ol', 'p', 'pre', 'ruby', 's', 'small', 'span', 'strong', 'strike',
  'sub', 'sup', 'table', 'tt', 'u', 'ul', 'var',
]);
const SVG_HTML_INTEGRATION_TAGS: ReadonlySet<string> = new Set(['foreignobject', 'desc', 'title']);
const MATH_TEXT_INTEGRATION_TAGS: ReadonlySet<string> = new Set(['mi', 'mo', 'mn', 'ms', 'mtext']);
const EXECUTABLE_DATA_TAGS: ReadonlySet<string> = new Set(['script', 'iframe', 'object', 'embed']);
const SMIL_ELEMENTS: ReadonlySet<string> = new Set(['animate', 'set', 'animatemotion', 'animatetransform']);
const MAX_SRCDOC_DEPTH = 4;
const HTML_VOID_ELEMENTS: ReadonlySet<string> = new Set([
  'area', 'base', 'basefont', 'bgsound', 'br', 'col', 'embed', 'frame', 'hr',
  'img', 'input', 'keygen', 'link', 'meta', 'param', 'source', 'track', 'wbr',
]);
const HTML_SCOPE_BOUNDARIES: ReadonlySet<string> = new Set([
  'applet', 'caption', 'html', 'table', 'td', 'th', 'marquee', 'object', 'template',
]);
const HTML_P_CLOSING_BLOCKS: ReadonlySet<string> = new Set([
  'address', 'article', 'aside', 'blockquote', 'center', 'details', 'dialog', 'dir',
  'div', 'dl', 'fieldset', 'figcaption', 'figure', 'footer', 'form', 'h1', 'h2', 'h3',
  'h4', 'h5', 'h6', 'header', 'hgroup', 'hr', 'main', 'menu', 'nav', 'ol', 'p', 'pre',
  'search', 'section', 'summary', 'table', 'ul',
]);
const HTML_HEADING_TAGS: ReadonlySet<string> = new Set(['h1', 'h2', 'h3', 'h4', 'h5', 'h6']);
function isHtmlIntegrationPoint(parentNs: 'svg' | 'math' | 'html-ip' | undefined, name: string, attributes: readonly HtmlAttribute[]): boolean {
  if (parentNs === 'svg') return SVG_HTML_INTEGRATION_TAGS.has(name);
  if (parentNs === 'math') {
    if (MATH_TEXT_INTEGRATION_TAGS.has(name)) return true;
    if (name === 'annotation-xml') {
      const rawEncoding = attributes.find((a) => a.name === 'encoding')?.value ?? '';
      const encoding = decodeHtmlMarkupEntities(rawEncoding).text.trim().toLowerCase();
      return encoding === 'text/html' || encoding === 'application/xhtml+xml';
    }
  }
  return false;
}
function popHtmlElementInIp(htmlStack: string[], tagName: string): void {
  const wantHeading = HTML_HEADING_TAGS.has(tagName);
  for (let k = htmlStack.length - 1; k >= 0; k -= 1) {
    const open = htmlStack[k]!;
    if (open === tagName || (wantHeading && HTML_HEADING_TAGS.has(open))) {
      htmlStack.length = k;
      return;
    }
    if (HTML_SCOPE_BOUNDARIES.has(open)) return;
  }
}
function pushHtmlElementInIp(htmlStack: string[], tagName: string): void {
  if (HTML_P_CLOSING_BLOCKS.has(tagName)) popHtmlElementInIp(htmlStack, 'p');
  if (tagName === 'li') {
    for (let k = htmlStack.length - 1; k >= 0; k -= 1) {
      if (htmlStack[k] === 'li') { htmlStack.length = k; break; }
      if (HTML_SCOPE_BOUNDARIES.has(htmlStack[k]!)) break;
    }
  } else if (tagName === 'dd' || tagName === 'dt') {
    const top = htmlStack[htmlStack.length - 1];
    if (top === 'dd' || top === 'dt') htmlStack.pop();
  } else if (tagName === 'option' || tagName === 'optgroup') {
    if (htmlStack[htmlStack.length - 1] === 'option') htmlStack.pop();
    if (tagName === 'optgroup' && htmlStack[htmlStack.length - 1] === 'optgroup') htmlStack.pop();
  } else if (tagName === 'td' || tagName === 'th' || tagName === 'tr') {
    const top = htmlStack[htmlStack.length - 1];
    if (top === 'td' || top === 'th') htmlStack.pop();
    if (tagName === 'tr' && htmlStack[htmlStack.length - 1] === 'tr') htmlStack.pop();
  }
  if (!HTML_VOID_ELEMENTS.has(tagName)) htmlStack.push(tagName);
}
function commentEnd(html: string, from: number): number {
  const start = from + 4;
  if (html[start] === '>') return start + 1;
  if (html.startsWith('->', start)) return start + 2;
  for (let at = html.indexOf('--', start); at !== -1; at = html.indexOf('--', at + 1)) {
    if (html.startsWith('-->', at)) return at + 3;
    if (html.startsWith('--!>', at)) return at + 4;
  }
  return html.length;
}
function rawTextEnd(html: string, lower: string, name: string, from: number): number {
  const closeTag = `</${name}`;
  for (let at = lower.indexOf(closeTag, from); at !== -1; at = lower.indexOf(closeTag, at + 1)) {
    if (endsName(html[at + closeTag.length])) return at;
  }
  return -1;
}
function isForeignBreakout(name: string, attributes: readonly HtmlAttribute[]): boolean {
  if (FOREIGN_BREAKOUT_TAGS.has(name)) return true;
  if (name === 'font') return attributes.some((a) => a.name === 'color' || a.name === 'face' || a.name === 'size');
  return false;
}
export interface MarkupTag { name: string; attributes: HtmlAttribute[]; start: number; end: number; selfClosing?: boolean; foreign?: boolean; textContent?: string; }
export interface MarkupClosingTag { name: string; start: number; end: number; foreign: boolean; }
export interface MarkupScript { attributes: HtmlAttribute[]; body: string; bodyStart: number; bodyEnd: number; kind: ScriptKind; foreign: boolean; }
export interface MarkupWalk { tags: MarkupTag[]; closingTags: MarkupClosingTag[]; scripts: MarkupScript[]; opaque: Array<[number, number]>; }
export function walkMarkup(html: string): MarkupWalk {
  const canCache = html.length <= VALIDATOR_CACHE_MAX_BYTES;
  const cacheKey = canCache ? validatorCacheKey(html) : null;
  if (cacheKey !== null) {
    const cached = validatorLruGet(markupWalkCache, cacheKey);
    if (cached !== undefined) return cached;
  }
  const lower = html.toLowerCase();
  const walk: MarkupWalk = { tags: [], closingTags: [], scripts: [], opaque: [] };
  const foreignStack: Array<{ kind: 'svg' | 'math' | 'html-ip'; tag: string; htmlStack: string[] }> = [];
  const openForeignCollectors: Array<{ kind: 'script' | 'style'; tag: MarkupTag; attributes: HtmlAttribute[]; bodyStart: number; stackDepth: number; parts: string[] }> = [];
  const finalizeCollector = (c: (typeof openForeignCollectors)[number], bodyEnd: number): void => {
    const text = c.parts.join('');
    if (c.kind === 'script') {
      walk.scripts.push({
        attributes: c.attributes,
        body: text,
        bodyStart: c.bodyStart,
        bodyEnd,
        kind: classifyInlineJsScriptBlock(c.attributes),
        foreign: true,
      });
    } else {
      c.tag.textContent = text;
    }
  };
  const flushForeignCollectorsBelow = (bodyEnd: number): void => {
    while (openForeignCollectors.length > 0 && openForeignCollectors[openForeignCollectors.length - 1]!.stackDepth > foreignStack.length) {
      finalizeCollector(openForeignCollectors.pop()!, bodyEnd);
    }
  };
  const pushForeignPlainText = (from: number, to: number): void => {
    if (to <= from || openForeignCollectors.length === 0) return;
    const decoded = decodeHtmlMarkupEntities(html.slice(from, to), false).text;
    let hasScript = false;
    for (const c of openForeignCollectors) {
      c.parts.push(decoded);
      if (c.kind === 'script') hasScript = true;
    }
    if (hasScript) walk.opaque.push([from, to]);
  };
  let i = 0;
  while (i < html.length) {
    const lt = html.indexOf('<', i);
    if (lt === -1) {
      pushForeignPlainText(i, html.length);
      break;
    }
    pushForeignPlainText(i, lt);
    if (html.startsWith('<!--', lt)) {
      i = commentEnd(html, lt);
      walk.opaque.push([lt, i]);
      continue;
    }
    const top = foreignStack[foreignStack.length - 1]?.kind;
    if ((top === 'svg' || top === 'math') && html.startsWith('<![CDATA[', lt)) {
      const cdataEnd = html.indexOf(']]>', lt + 9);
      const rawCdata = html.slice(lt + 9, cdataEnd === -1 ? html.length : cdataEnd);
      for (const c of openForeignCollectors) c.parts.push(rawCdata);
      i = cdataEnd === -1 ? html.length : cdataEnd + 3;
      walk.opaque.push([lt, i]);
      continue;
    }
    if (html[lt + 1] === '!' || html[lt + 1] === '?') {
      const gt = html.indexOf('>', lt + 2);
      const end = gt === -1 ? html.length : gt + 1;
      walk.opaque.push([lt, end]);
      i = end;
      continue;
    }
    if (html[lt + 1] === '/' && !/[a-z]/i.test(html[lt + 2] ?? '')) {
      const gt = html.indexOf('>', lt + 2);
      const end = gt === -1 ? html.length : gt + 1;
      walk.opaque.push([lt, end]);
      i = end;
      continue;
    }
    let cursor = lt + 1;
    const closing = html[cursor] === '/';
    if (closing) cursor += 1;
    if (!/[a-z]/i.test(html[cursor] ?? '')) {
      pushForeignPlainText(lt, lt + 1);
      i = lt + 1;
      continue;
    }
    const nameStart = cursor;
    while (cursor < html.length && !endsName(html[cursor])) cursor += 1;
    const name = lower.slice(nameStart, cursor);
    if (closing) {
      const head = readHtmlAttributes(html, cursor);
      if (head === null) break;
      const curTop = foreignStack[foreignStack.length - 1];
      const inDirectForeignNow = curTop?.kind === 'svg' || curTop?.kind === 'math';
      walk.closingTags.push({ name, start: lt, end: head.end + 1, foreign: inDirectForeignNow });
      if ((name === 'script' || name === 'style') && openForeignCollectors.length > 0 && openForeignCollectors[openForeignCollectors.length - 1]!.kind === name) {
        finalizeCollector(openForeignCollectors.pop()!, lt);
      }
      if (name === 'svg' || name === 'math') {
        for (let k = foreignStack.length - 1; k >= 0; k -= 1) {
          if (foreignStack[k]!.kind === 'html-ip') break;
          if (foreignStack[k]!.kind === name) { foreignStack.length = k; break; }
        }
        flushForeignCollectorsBelow(lt);
      } else if (curTop?.kind === 'html-ip') {
        if (curTop.htmlStack.length === 0 && curTop.tag === name) {
          foreignStack.pop();
          flushForeignCollectorsBelow(lt);
        } else if (curTop.htmlStack.length > 0) {
          popHtmlElementInIp(curTop.htmlStack, name);
        }
      }
      i = head.end + 1;
      continue;
    }
    const head = readHtmlAttributes(html, cursor);
    if (head === null) break;
    const curTop = foreignStack[foreignStack.length - 1]?.kind;
    const inDirectForeign = curTop === 'svg' || curTop === 'math';
    if (inDirectForeign && isForeignBreakout(name, head.attributes)) {
      while (foreignStack.length > 0 && (foreignStack[foreignStack.length - 1]!.kind === 'svg' || foreignStack[foreignStack.length - 1]!.kind === 'math')) {
        foreignStack.pop();
      }
      flushForeignCollectorsBelow(lt);
    }
    const postTop = foreignStack[foreignStack.length - 1]?.kind;
    const inForeignNow = postTop === 'svg' || postTop === 'math';
    const tagObj: MarkupTag = {
      name,
      attributes: head.attributes,
      start: lt,
      end: head.end + 1,
      selfClosing: head.selfClosing,
      foreign: inForeignNow,
    };
    walk.tags.push(tagObj);
    i = head.end + 1;
    const curIpFrame = foreignStack[foreignStack.length - 1];
    if (name === 'svg' || name === 'math') {
      if (!head.selfClosing) {
        foreignStack.push({ kind: name, tag: name, htmlStack: [] });
      }
    } else if (!head.selfClosing && isHtmlIntegrationPoint(postTop, name, head.attributes)) {
      foreignStack.push({ kind: 'html-ip', tag: name, htmlStack: [] });
    } else if (curIpFrame?.kind === 'html-ip' && name !== 'script' && name !== 'plaintext') {
      pushHtmlElementInIp(curIpFrame.htmlStack, name);
    }
    if (name === 'script') {
      if (inForeignNow) {
        if (head.selfClosing) continue;
        openForeignCollectors.push({
          kind: 'script',
          tag: tagObj,
          attributes: head.attributes,
          bodyStart: i,
          stackDepth: foreignStack.length,
          parts: [],
        });
        continue;
      }
      const close = inlineScriptEnd(html, i);
      const bodyEnd = close === -1 ? html.length : close;
      const body = html.slice(i, bodyEnd);
      walk.scripts.push({ attributes: head.attributes, body, bodyStart: i, bodyEnd, kind: classifyInlineJsScriptBlock(head.attributes), foreign: false });
      i = bodyEnd;
      walk.opaque.push([head.end + 1, i]);
      continue;
    }
    if (inForeignNow && name === 'style') {
      if (head.selfClosing) {
        tagObj.textContent = '';
        continue;
      }
      openForeignCollectors.push({
        kind: 'style',
        tag: tagObj,
        attributes: head.attributes,
        bodyStart: i,
        stackDepth: foreignStack.length,
        parts: [],
      });
      continue;
    }
    if (name === 'plaintext' && foreignStack.length === 0) { walk.opaque.push([i, html.length]); break; }
    if (!inForeignNow && RAW_TEXT_ELEMENTS.has(name)) {
      const close = rawTextEnd(html, lower, name, i);
      const bodyEnd = close === -1 ? html.length : close;
      tagObj.textContent = html.slice(head.end + 1, bodyEnd);
      i = bodyEnd;
      walk.opaque.push([head.end + 1, i]);
    }
  }
  while (openForeignCollectors.length > 0) {
    finalizeCollector(openForeignCollectors.pop()!, html.length);
  }
  for (const tag of walk.tags) {
    for (const attr of tag.attributes) Object.freeze(attr);
    Object.freeze(tag.attributes);
    Object.freeze(tag);
  }
  for (const cTag of walk.closingTags) Object.freeze(cTag);
  for (const script of walk.scripts) {
    for (const attr of script.attributes) Object.freeze(attr);
    Object.freeze(script.attributes);
    Object.freeze(script);
  }
  for (const range of walk.opaque) Object.freeze(range);
  Object.freeze(walk.tags);
  Object.freeze(walk.closingTags);
  Object.freeze(walk.scripts);
  Object.freeze(walk.opaque);
  Object.freeze(walk);
  if (cacheKey !== null) validatorLruSet(markupWalkCache, cacheKey, walk, MARKUP_WALK_CACHE_MAX_ENTRIES);
  return walk;
}
export function extractInlineJsScriptBodies(html: string, depth = 0): InlineJsScript[] {
  const out: InlineJsScript[] = [];
  const walk = walkMarkup(html);
  for (const { body, kind } of walk.scripts) {
    if (kind !== 'data') out.push({ body, sourceType: kind });
  }
  if (depth < MAX_SRCDOC_DEPTH) {
    for (const tag of walk.tags) {
      if (tag.name !== 'iframe') continue;
      const srcdoc = tag.attributes.find((a) => a.name === 'srcdoc')?.value;
      if (srcdoc === undefined) continue;
      const decoded = decodeHtmlMarkupEntities(srcdoc).text;
      out.push(...extractInlineJsScriptBodies(decoded, depth + 1));
    }
  }
  return out;
}
export function stripToMarkup(html: string): string {
  const canCache = html.length <= VALIDATOR_CACHE_MAX_BYTES;
  const cacheKey = canCache ? validatorCacheKey(html) : null;
  if (cacheKey !== null) {
    const cached = validatorLruGet(stripToMarkupCache, cacheKey);
    if (cached !== undefined) return cached;
  }
  const parts: string[] = [];
  let copied = 0;
  for (const [start, end] of walkMarkup(html).opaque) {
    parts.push(html.slice(copied, start), ' ');
    copied = end;
  }
  parts.push(html.slice(copied));
  const result = parts.join('');
  if (cacheKey !== null) validatorLruSet(stripToMarkupCache, cacheKey, result, STRIP_MARKUP_CACHE_MAX_ENTRIES);
  return result;
}
function isDangerousDataUrl(tagName: string, normalizedUrl: string): boolean {
  if (!/^data:/i.test(normalizedUrl)) return false;
  if (tagName === 'script') return true;
  return !/^data:(?:image\/(?!svg\+xml\b)[a-z0-9.+-]+|audio\/[a-z0-9.+-]+|video\/[a-z0-9.+-]+)(?:[;,]|$)/i.test(normalizedUrl);
}
export function findDangerousMarkup(html: string, depth = 0): string[] {
  const errors = new Set<string>();
  for (const { name: tagName, attributes } of walkMarkup(html).tags) {
    for (const { name, value } of attributes) {
      if (/^on[a-z]+$/.test(name)) errors.add('Event handler attributes (on*) are not allowed');
      const url = normalizeUrlForSchemeCheck(value);
      if (/^javascript:/i.test(url)) errors.add('javascript: URLs are not allowed');
      if (EXECUTABLE_DATA_TAGS.has(tagName) && (name === 'src' || name === 'data' || name === 'href' || name === 'xlink:href') && isDangerousDataUrl(tagName, url)) { errors.add('Executable data: URLs are not allowed'); }
      if (tagName === 'iframe' && name === 'srcdoc') {
        if (depth >= MAX_SRCDOC_DEPTH) { errors.add('Nested iframe srcdoc exceeds maximum validation depth'); } else {
          const decoded = decodeHtmlMarkupEntities(value).text;
          for (const err of findDangerousMarkup(decoded, depth + 1)) errors.add(err);
        }
      }
    }
    if (SMIL_ELEMENTS.has(tagName)) {
      const targetAttrRaw = attributes.find((a) => a.name === 'attributename')?.value ?? '';
      const targetAttr = normalizeUrlForSchemeCheck(targetAttrRaw).trim().toLowerCase();
      if (/^on[a-z]+$/.test(targetAttr)) errors.add('Event handler attributes (on*) are not allowed');
      if (targetAttr === 'srcdoc') errors.add('Dangerous SMIL srcdoc animation is not allowed');
      for (const attr of attributes) {
        if (attr.name !== 'to' && attr.name !== 'from' && attr.name !== 'by' && attr.name !== 'values') continue;
        const decodedAttrValue = decodeHtmlMarkupEntities(attr.value).text;
        const segments = attr.name === 'values' ? decodedAttrValue.split(';') : [decodedAttrValue];
        for (const seg of segments) {
          const candidate = normalizeUrlForSchemeCheck(seg);
          if (/^javascript:/i.test(candidate)) errors.add('javascript: URLs are not allowed');
          if ((targetAttr === 'src' || targetAttr === 'data' || targetAttr === 'href' || targetAttr === 'xlink:href') && /^data:/i.test(candidate)) { errors.add('Executable data: URLs are not allowed'); }
        }
      }
    }
    if (tagName === 'meta') {
      const httpEquiv = decodeHtmlMarkupEntities(attributes.find((a) => a.name === 'http-equiv')?.value ?? '').text.trim().toLowerCase();
      if (httpEquiv === 'refresh') {
        const content = decodeHtmlMarkupEntities(attributes.find((a) => a.name === 'content')?.value ?? '').text;
        const match = /(?:^|[;,\s])url\s*=\s*(.+)$/i.exec(content);
        if (match) {
          const rawTarget = match[1].trim().replace(/^(['"])(.*)\1$/, '$2');
          const target = normalizeUrlForSchemeCheck(rawTarget);
          if (/^javascript:/i.test(target) || /^data:/i.test(target)) { errors.add('javascript: or data: URLs are not allowed in meta refresh'); }
        }
      }
    }
  }
  return [...errors];
}
