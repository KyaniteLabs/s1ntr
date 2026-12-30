import { blankJsCommentsAndStrings, decodeHtmlMarkupEntities, extractInlineJsScriptBodies, findDangerousMarkup, isAlreadyWrapped, isHtmlDocumentOrFragment, normalizeUrlForSchemeCheck, parseJsFast, walkMarkup, type DomainValidationResult } from './types.js';
import { HTMLValidator } from './HTMLValidator.js';
import { stripLeadingMetaDescriptor } from './MetaDescriptor.js';

const REMOTE_SCHEME_RE = /^(?:https?:|[\\/]{2})/i;
const FETCH_URL_RE = /\b(?:fetch|XMLHttpRequest|WebSocket|EventSource|sendBeacon)\s*\(/i;
const CINEMA_MIN_SIZE = 120;
const REMOTE_URL_ATTRS = new Set(['src', 'href', 'data', 'poster', 'background', 'xlink:href', 'formaction', 'action', 'cite', 'codebase', 'manifest', 'longdesc', 'code']);
const CSS_VALUE_ATTRS = new Set(['style', 'fill', 'stroke', 'filter', 'clip-path', 'mask', 'marker', 'marker-start', 'marker-mid', 'marker-end', 'cursor']);
const SMIL_TAGS = new Set(['animate', 'set', 'animatemotion', 'animatetransform']);
const META_REFRESH_REMOTE_RE = /(?:^|[;,\s]|url\s*=\s*)['"]?\s*(?:https?:|[\\/]{2})/i;
const META_LINK_REMOTE_RE = /<\s*(?:https?:|[\\/]{2})/i;

function decodeCssEscapeAt(css: string, slashIdx: number): { text: string; next: number } {
  const nxt = css[slashIdx + 1];
  if (nxt === undefined) return { text: '\\', next: slashIdx + 1 };
  if (nxt === '\r' && css[slashIdx + 2] === '\n') return { text: '', next: slashIdx + 3 };
  if (nxt === '\n' || nxt === '\r' || nxt === '\f') return { text: '', next: slashIdx + 2 };
  if (/[0-9a-fA-F]/.test(nxt)) {
    let end = slashIdx + 1;
    while (end < css.length && end < slashIdx + 7 && /[0-9a-fA-F]/.test(css[end]!)) end += 1;
    const code = Number.parseInt(css.slice(slashIdx + 1, end), 16);
    if (end < css.length) {
      if (css[end] === '\r' && css[end + 1] === '\n') end += 2;
      else if (css[end] === ' ' || css[end] === '\t' || css[end] === '\n' || css[end] === '\r' || css[end] === '\f') end += 1;
    }
    const text = !Number.isFinite(code) || code <= 0 || code > 0x10ffff ? '' : String.fromCodePoint(code);
    return { text, next: end };
  }
  return { text: nxt, next: slashIdx + 2 };
}

const MAX_CSS_DATA_DEPTH = 4;

function stripWhatwgC0AndSpace(raw: string): string {
  const cleaned = raw.replace(/[\t\r\n]+/g, '');
  let start = 0;
  while (start < cleaned.length && cleaned.charCodeAt(start) <= 0x20) start += 1;
  let end = cleaned.length;
  while (end > start && cleaned.charCodeAt(end - 1) <= 0x20) end -= 1;
  return cleaned.slice(start, end);
}

function percentDecodeToBytes(input: string): Uint8Array {
  const bytes: number[] = [];
  for (let i = 0; i < input.length; i += 1) {
    if (input[i] === '%' && i + 2 < input.length && /^[0-9a-fA-F]{2}$/.test(input.slice(i + 1, i + 3))) {
      bytes.push(Number.parseInt(input.slice(i + 1, i + 3), 16));
      i += 2;
      continue;
    }
    const encoded = Buffer.from(input[i]!, 'utf8');
    for (const b of encoded) bytes.push(b);
  }
  return Uint8Array.from(bytes);
}

function decodeDataCssUrl(normalizedUrl: string): { css: string | null; invalid: boolean } {
  if (!/^data:\s*text\/css\b/i.test(normalizedUrl)) return { css: null, invalid: false };
  const comma = normalizedUrl.indexOf(',');
  if (comma === -1) return { css: null, invalid: true };
  const meta = normalizedUrl.slice(5, comma);
  const payload = normalizedUrl.slice(comma + 1);
  const params = meta.split(';').slice(1).map((p) => p.trim()).filter(Boolean);
  const isBase64 = params.some((p) => p.toLowerCase() === 'base64');
  const charsetParam = params.find((p) => /^charset\s*=/i.test(p));
  const charset = charsetParam
    ? charsetParam.replace(/^charset\s*=/i, '').trim().replace(/^(['"])(.*)\1$/, '$2') || 'utf-8'
    : 'utf-8';
  let decoder: TextDecoder;
  try {
    decoder = new TextDecoder(charset);
  } catch {
    return { css: null, invalid: true };
  }
  try {
    const rawBytes = percentDecodeToBytes(payload);
    if (isBase64) {
      const b64 = Buffer.from(rawBytes).toString('utf8').replace(/\s+/g, '');
      const decoded = Buffer.from(b64, 'base64');
      return { css: decoder.decode(decoded), invalid: false };
    }
    return { css: decoder.decode(rawBytes), invalid: false };
  } catch {
    return { css: null, invalid: true };
  }
}

function normalizeCssUrlCandidate(raw: string): string {
  let out = '';
  let i = 0;
  while (i < raw.length) {
    if (raw[i] === '\\') {
      const esc = decodeCssEscapeAt(raw, i);
      out += esc.text;
      i = esc.next;
    } else {
      out += raw[i]!;
      i += 1;
    }
  }
  return stripWhatwgC0AndSpace(out.replace(/\f+/g, ''));
}

function readCssString(css: string, start: number): { value: string; next: number } {
  const quote = css[start]!;
  let i = start + 1;
  let value = '';
  while (i < css.length) {
    const ch = css[i]!;
    if (ch === '\\') {
      const esc = decodeCssEscapeAt(css, i);
      value += esc.text;
      i = esc.next;
      continue;
    }
    if (ch === quote) return { value, next: i + 1 };
    if (ch === '\n' || ch === '\r' || ch === '\f') return { value, next: i };
    value += ch;
    i += 1;
  }
  return { value, next: i };
}

function isRemoteOrNestedCssUrl(candidate: string, depth: number): boolean {
  if (REMOTE_SCHEME_RE.test(candidate)) return true;
  const nested = decodeDataCssUrl(candidate);
  if (nested.invalid) return true;
  if (nested.css !== null) return hasRemoteCssRef(nested.css, depth + 1);
  return false;
}

function scanCssForRemoteUrls(css: string, depth = 0): boolean {
  if (depth > MAX_CSS_DATA_DEPTH) return true;
  let i = 0;
  let expectImportTarget = false;
  const imageSetDepths: number[] = [];
  let parenDepth = 0;
  const inImageSet = () => imageSetDepths.length > 0 && parenDepth >= imageSetDepths[imageSetDepths.length - 1]!;
  const skipWsAndComments = (): void => {
    while (i < css.length) {
      const ch = css[i]!;
      if (ch === ' ' || ch === '\t' || ch === '\r' || ch === '\n' || ch === '\f') {
        i += 1;
      } else if (ch === '/' && css[i + 1] === '*') {
        const end = css.indexOf('*/', i + 2);
        i = end === -1 ? css.length : end + 2;
      } else {
        break;
      }
    }
  };
  const readIdent = (): string => {
    let ident = '';
    while (i < css.length) {
      const ch = css[i]!;
      if (ch === '\\') {
        const esc = decodeCssEscapeAt(css, i);
        ident += esc.text;
        i = esc.next;
      } else if (/[A-Za-z0-9_-]/.test(ch)) {
        ident += ch;
        i += 1;
      } else {
        break;
      }
    }
    return ident;
  };
  const readParenUrl = (): boolean => {
    skipWsAndComments();
    if (i >= css.length) return false;
    if (css[i] === '"' || css[i] === "'") {
      const s = readCssString(css, i);
      i = s.next;
      if (isRemoteOrNestedCssUrl(normalizeCssUrlCandidate(s.value), depth)) return true;
      return false;
    }
    let raw = '';
    while (i < css.length && css[i] !== ')') {
      if (css[i] === '\\') {
        const esc = decodeCssEscapeAt(css, i);
        raw += esc.text;
        i = esc.next;
      } else if (css[i] === '/' && css[i + 1] === '*') {
        const end = css.indexOf('*/', i + 2);
        i = end === -1 ? css.length : end + 2;
      } else {
        raw += css[i]!;
        i += 1;
      }
    }
    return isRemoteOrNestedCssUrl(normalizeCssUrlCandidate(raw), depth);
  };

  while (i < css.length) {
    skipWsAndComments();
    if (i >= css.length) break;
    const ch = css[i]!;
    if (ch === '"' || ch === "'") {
      const s = readCssString(css, i);
      i = s.next;
      if ((expectImportTarget || inImageSet()) && isRemoteOrNestedCssUrl(normalizeCssUrlCandidate(s.value), depth)) {
        return true;
      }
      expectImportTarget = false;
      continue;
    }
    if (ch === '@' || (ch === '\\' && decodeCssEscapeAt(css, i).text === '@')) {
      i = ch === '@' ? i + 1 : decodeCssEscapeAt(css, i).next;
      const atName = readIdent().toLowerCase();
      expectImportTarget = atName === 'import';
      continue;
    }
    if (ch === '(') {
      parenDepth += 1;
      i += 1;
      continue;
    }
    if (ch === ')') {
      while (imageSetDepths.length > 0 && parenDepth <= imageSetDepths[imageSetDepths.length - 1]!) {
        imageSetDepths.pop();
      }
      parenDepth = Math.max(0, parenDepth - 1);
      i += 1;
      continue;
    }
    if (ch === ';') {
      if (!inImageSet()) expectImportTarget = false;
      i += 1;
      continue;
    }
    if (/[A-Za-z0-9_\\-]/.test(ch)) {
      const ident = readIdent().toLowerCase();
      if (!ident) {
        i += 1;
        continue;
      }
      if (css[i] === '(') {
        if (ident === 'url' || ident === 'src') {
          i += 1;
          parenDepth += 1;
          expectImportTarget = false;
          if (readParenUrl()) return true;
          continue;
        }
        if (ident === 'image-set' || ident === '-webkit-image-set') {
          i += 1;
          parenDepth += 1;
          expectImportTarget = false;
          imageSetDepths.push(parenDepth);
          continue;
        }
      }
      expectImportTarget = false;
      continue;
    }
    i += 1;
  }
  return false;
}

function hasRemoteCssRef(rawCss: string, depth = 0): boolean {
  if (depth > MAX_CSS_DATA_DEPTH) return true;
  if (scanCssForRemoteUrls(rawCss, depth)) return true;
  const decoded = decodeHtmlMarkupEntities(rawCss.replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, '$1'), false).text;
  return decoded !== rawCss && scanCssForRemoteUrls(decoded, depth);
}

function importmapHasRemoteUrl(rawBody: string): boolean {
  const visit = (node: unknown): boolean => {
    if (typeof node === 'string') {
      const norm = normalizeUrlForSchemeCheck(node);
      return REMOTE_SCHEME_RE.test(norm) || /^data:/i.test(norm);
    }
    if (!node || typeof node !== 'object') return false;
    for (const val of Object.values(node as Record<string, unknown>)) {
      if (visit(val)) return true;
    }
    return false;
  };
  try {
    return visit(JSON.parse(rawBody));
  } catch {
    return /(?:https?:|[\\/]{2}|data:)/i.test(decodeHtmlMarkupEntities(rawBody, false).text);
  }
}

function hasRemoteMarkupRef(html: string, depth = 0): boolean {
  if (depth > 4) return true;
  const walk = walkMarkup(html);
  for (const script of walk.scripts) {
    const typeRaw = script.attributes.find((a) => a.name === 'type')?.value ?? '';
    const type = decodeHtmlMarkupEntities(typeRaw).text.trim().toLowerCase();
    if (type === 'importmap' && importmapHasRemoteUrl(script.body)) return true;
  }
  for (const tag of walk.tags) {
    if (tag.name === 'meta') {
      const equiv = decodeHtmlMarkupEntities(tag.attributes.find((a) => a.name === 'http-equiv')?.value ?? '').text.trim().toLowerCase();
      if (equiv === 'refresh' || equiv === 'link') {
        const rawContent = decodeHtmlMarkupEntities(tag.attributes.find((a) => a.name === 'content')?.value ?? '').text;
        if (equiv === 'refresh') {
          const urlMatch = /(?:^|[;,\s])url\s*=\s*(.+)$/i.exec(rawContent);
          const candidate = urlMatch
            ? urlMatch[1]!.trim().replace(/^(['"])([\s\S]*)\1$/, '$2')
            : (rawContent.includes(';') ? rawContent.slice(rawContent.indexOf(';') + 1) : rawContent);
          if (REMOTE_SCHEME_RE.test(normalizeUrlForSchemeCheck(candidate)) || META_REFRESH_REMOTE_RE.test(normalizeUrlForSchemeCheck(rawContent))) {
            return true;
          }
        } else if (META_LINK_REMOTE_RE.test(normalizeUrlForSchemeCheck(rawContent))) {
          return true;
        }
      }
    }
    for (const attr of tag.attributes) {
      if (REMOTE_URL_ATTRS.has(attr.name) && isRemoteOrNestedCssUrl(normalizeUrlForSchemeCheck(attr.value), depth)) {
        return true;
      }
      if (attr.name === 'ping' || attr.name === 'archive') {
        const decoded = decodeHtmlMarkupEntities(attr.value).text;
        for (const tok of decoded.split(/[\s,]+/)) {
          if (tok && REMOTE_SCHEME_RE.test(normalizeUrlForSchemeCheck(tok))) return true;
        }
      }
      if (attr.name === 'srcset' || attr.name === 'imagesrcset') {
        const decoded = decodeHtmlMarkupEntities(attr.value).text;
        for (const candidate of decoded.split(',')) {
          const urlPart = candidate.trim().split(/\s+/)[0] ?? '';
          if (urlPart && isRemoteOrNestedCssUrl(normalizeUrlForSchemeCheck(urlPart), depth)) return true;
        }
      }
      if (CSS_VALUE_ATTRS.has(attr.name) && hasRemoteCssRef(decodeHtmlMarkupEntities(attr.value).text, depth)) {
        return true;
      }
      if (tag.name === 'iframe' && attr.name === 'srcdoc') {
        if (hasRemoteMarkupRef(decodeHtmlMarkupEntities(attr.value).text, depth + 1)) return true;
      }
    }
    if (SMIL_TAGS.has(tag.name)) {
      for (const attr of tag.attributes) {
        if (attr.name !== 'to' && attr.name !== 'from' && attr.name !== 'by' && attr.name !== 'values') continue;
        const decoded = decodeHtmlMarkupEntities(attr.value).text;
        if (hasRemoteCssRef(decoded, depth)) return true;
        const segments = attr.name === 'values' ? decoded.split(';') : [decoded];
        for (const seg of segments) {
          if (isRemoteOrNestedCssUrl(normalizeUrlForSchemeCheck(seg), depth)) return true;
        }
      }
    }
    if (tag.name === 'style' && hasRemoteCssRef(tag.textContent ?? '', depth)) {
      return true;
    }
  }
  return false;
}

function countActCallsWithMinArgsFallback(blankedJs: string, minArgs = 4): number {
  let count = 0;
  for (const m of blankedJs.matchAll(/\.act\s*\(/g)) {
    const start = (m.index ?? 0) + m[0].length;
    let depth = 1;
    let commas = 0;
    let hasArgToken = false;
    for (let i = start; i < blankedJs.length; i += 1) {
      const ch = blankedJs[i]!;
      if (ch === '(' || ch === '[' || ch === '{') {
        depth += 1;
        hasArgToken = true;
      } else if (ch === ')' || ch === ']' || ch === '}') {
        depth -= 1;
        if (depth === 0) break;
      } else if (ch === ',' && depth === 1) {
        commas += 1;
      } else if (!/\s/.test(ch) && depth === 1) {
        hasArgToken = true;
      }
    }
    if (hasArgToken && commas + 1 >= minArgs) count += 1;
  }
  return count;
}

function readStaticImportString(node: Record<string, unknown> | undefined): string | null {
  if (!node) return null;
  if (node.type === 'StringLiteral' && typeof node.value === 'string') return node.value;
  if (node.type === 'TemplateLiteral' && Array.isArray(node.expressions) && node.expressions.length === 0) {
    const quasi = (node.quasis as Array<{ value?: { cooked?: string | null } }> | undefined)?.[0];
    return typeof quasi?.value?.cooked === 'string' ? quasi.value.cooked : null;
  }
  if (node.type === 'BinaryExpression' && node.operator === '+') {
    const l = readStaticImportString(node.left as Record<string, unknown> | undefined);
    const r = readStaticImportString(node.right as Record<string, unknown> | undefined);
    return l !== null && r !== null ? l + r : null;
  }
  return null;
}

function inspectCinemaAst(program: unknown): { actCount: number; hasRemoteModule: boolean } {
  let actCount = 0;
  let hasRemoteModule = false;
  const checkSpec = (src: unknown, isDynamic: boolean): void => {
    const spec = readStaticImportString(src as Record<string, unknown> | undefined);
    if (spec === null) {
      if (isDynamic) hasRemoteModule = true;
      return;
    }
    const norm = normalizeUrlForSchemeCheck(spec);
    if (REMOTE_SCHEME_RE.test(norm) || /^data:/i.test(norm)) hasRemoteModule = true;
  };
  const stack: unknown[] = [program];
  while (stack.length > 0) {
    const raw = stack.pop();
    if (!raw || typeof raw !== 'object') continue;
    const node = raw as Record<string, unknown>;
    if (node.type === 'ImportDeclaration' || node.type === 'ExportNamedDeclaration' || node.type === 'ExportAllDeclaration') {
      checkSpec(node.source, false);
    } else if (node.type === 'ImportExpression') {
      checkSpec(node.source, true);
    }
    if ((node.type === 'CallExpression' || node.type === 'OptionalCallExpression') && Array.isArray(node.arguments)) {
      const callee = node.callee as Record<string, unknown> | undefined;
      if (callee?.type === 'Import') checkSpec(node.arguments[0], true);
      if (node.arguments.length >= 4 && callee && (callee.type === 'MemberExpression' || callee.type === 'OptionalMemberExpression')) {
        const prop = callee.property as Record<string, unknown> | undefined;
        const isActProp = (!callee.computed && prop?.type === 'Identifier' && prop.name === 'act')
          || (callee.computed === true && prop?.type === 'StringLiteral' && prop.value === 'act');
        if (isActProp) actCount += 1;
      }
    }
    for (const key of Object.keys(node)) {
      if (key === 'loc' || key === 'start' || key === 'end' || key.endsWith('Comments')) continue;
      const val = node[key];
      if (Array.isArray(val)) {
        for (const item of val) {
          if (item && typeof item === 'object') stack.push(item);
        }
      } else if (val && typeof val === 'object' && 'type' in val) {
        stack.push(val);
      }
    }
  }
  return { actCount, hasRemoteModule };
}

export class CinemaValidator {
  static getMinSize(): number {
    return CINEMA_MIN_SIZE;
  }

  static validate(code: string): DomainValidationResult {
    const errors: string[] = [];
    const trimmed = (code ?? '').trim();
    if (!trimmed) {
      return { valid: false, errors: ['cinema code is empty'] };
    }
    const wrapped = isAlreadyWrapped(trimmed);
    const hasHtmlSurface = wrapped || isHtmlDocumentOrFragment(trimmed);
    const inlineScripts: Array<{ body: string; sourceType: 'script' | 'module' }> = [];
    if (hasHtmlSurface) {
      if (wrapped) {
        errors.push(...HTMLValidator.validate(stripLeadingMetaDescriptor(trimmed)).errors);
      } else {
        errors.push(...findDangerousMarkup(trimmed));
      }
      if (hasRemoteMarkupRef(trimmed)) {
        errors.push('cinema artifact must be offline/zero-CDN — remove external https:// src/href tags and use window.SinterCinema');
      }
      for (const s of extractInlineJsScriptBodies(trimmed)) {
        if (s.body.trim()) inlineScripts.push({ body: s.body, sourceType: s.sourceType });
      }
      if (inlineScripts.length === 0) {
        errors.push('cinema HTML document has no inline <script> defining the scenes');
      }
    } else {
      inlineScripts.push({ body: trimmed, sourceType: 'script' });
    }

    const joinedJs = inlineScripts.map((s) => s.body).join('\n');
    const scannedJs = blankJsCommentsAndStrings(joinedJs);
    let actCountAst = 0;
    let hasRemoteModule = false;
    let astComplete = true;
    for (const script of inlineScripts) {
      try {
        const ast = parseJsFast(script.body, { sourceType: script.sourceType });
        const inspected = inspectCinemaAst(ast.program);
        actCountAst += inspected.actCount;
        if (inspected.hasRemoteModule) hasRemoteModule = true;
      } catch (err) {
        astComplete = false;
        errors.push(`cinema syntax error: ${err instanceof Error ? err.message : String(err)}`);
      }
    }

    if (hasRemoteModule || (!astComplete && /\bimport\s*\(\s*['"`]\s*(?:https?:|[\\/]{2}|data:)/i.test(joinedJs))) {
      errors.push('cinema artifact must not load remote, data:, or dynamic import() modules');
    }

    if (FETCH_URL_RE.test(scannedJs)) {
      errors.push('cinema artifact must not issue runtime network requests (fetch/XHR/WebSocket/EventSource)');
    }

    const hasCinemaApi = /\bSinterCinema\s*\.\s*create\s*\(/.test(scannedJs);
    const hasCustomStepper = /\b(?:window|globalThis|self)\s*\.\s*__sinterStep\s*=/.test(scannedJs);
    if (!hasCinemaApi && !hasCustomStepper) {
      errors.push('cinema code must call SinterCinema.create(...) or define window.__sinterStep');
    }

    if (hasCinemaApi) {
      const actCount = astComplete ? actCountAst : countActCallsWithMinArgsFallback(scannedJs, 4);
      if (actCount < 2) {
        errors.push(`cinema piece must define at least 2 acts via stage.act(...) (found ${actCount})`);
      }
      if (/\bMath\.random\s*\(\s*\)/.test(scannedJs)) {
        errors.push('cinema piece must use deterministic state.rng / SinterCinema.rng(seed) instead of Math.random()');
      }
    }

    return { valid: errors.length === 0, errors };
  }
}
