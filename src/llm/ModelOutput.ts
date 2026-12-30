/**
 * The one place S1NTR reads structure out of raw model text.
 *
 * Every other module asks this one for the answer, the code, or the JSON.
 * Hand-written fence or think regexes elsewhere are a lint error
 * (.eslintrc.cjs, no-restricted-syntax): each copy drifted on a different
 * edge (```tsx, CRLF, ~~~, an unclosed fence, an unclosed <think>) and scored
 * correct model answers as failures.
 */
export interface ModelReply { readonly thinking: string; readonly answer: string; readonly thinkClosed: boolean; }
export interface FencedBlock { readonly lang: string; readonly start: number; readonly end: number; readonly body: string; readonly closed: boolean; }
const THINK_TAG_SOURCE = String.raw`<(\/?)(?:think|thinking|thinkcontent|reasoning|analysis)\b[^<>]*>`;
const thinkTags = (): RegExp => new RegExp(THINK_TAG_SOURCE, 'gi');
export function splitThinking(raw: string): ModelReply {
  const thinking: string[] = [];
  let answer = '';
  let depth = 0;
  let cursor = 0;
  let openedAt = 0;
  let tagged = false;
  for (const tag of raw.matchAll(thinkTags())) {
    tagged = true;
    const at = tag.index ?? 0;
    const closing = tag[1] === '/';
    if (!closing) {
      if (depth === 0) {
        answer += raw.slice(cursor, at);
        openedAt = at + tag[0].length;
      }
      depth += 1;
    } else if (depth > 0) {
      depth -= 1;
      if (depth === 0) thinking.push(raw.slice(openedAt, at));
    } else {
      thinking.push(answer + raw.slice(cursor, at));
      answer = '';
    }
    cursor = at + tag[0].length;
  }
  if (depth > 0) {
    thinking.push(raw.slice(openedAt));
    return { thinking: joinThoughts(thinking), answer: dropLeadingBlankLines(answer), thinkClosed: false };
  }
  if (!tagged) return { thinking: '', answer: raw, thinkClosed: true };
  answer += raw.slice(cursor);
  return { thinking: joinThoughts(thinking), answer: dropLeadingBlankLines(answer), thinkClosed: true };
}
function joinThoughts(parts: readonly string[]): string { return parts.map((part) => part.trim()).filter(Boolean).join('\n\n'); }
export function hasThinkTags(text: string): boolean { return thinkTags().test(text); }
export function withoutThinkTags(text: string): string { return text.replace(thinkTags(), ''); }
const OPEN_FENCE = /^[ \t]*(`{3,}|~{3,})[ \t]*([^\r\n]*?)[ \t]*$/;
const CLOSE_FENCE = /^[ \t]*(`{3,}|~{3,})[ \t]*$/;
const ONE_LINE_FENCE = /^[ \t]*(`{3,})([^`]+)\1(?!`)/;
const LANG_WORD = /^[.{]*[a-z][\w.+#-]*\}*$/i;
export function fencedBlocks(text: string): FencedBlock[] {
  const lines = text.split(/\r?\n/);
  const blocks: FencedBlock[] = [];
  let i = 0;
  while (i < lines.length) {
    const oneLine = ONE_LINE_FENCE.exec(lines[i]);
    if (oneLine) {
      blocks.push({ lang: '', start: i, end: i + 1, body: oneLine[2], closed: true });
      i += 1;
      continue;
    }
    const open = OPEN_FENCE.exec(lines[i]);
    const word = open?.[2].split(/\s+/)[0] ?? '';
    if (!open || (open[1][0] === '`' ? open[2].includes('`') : !LANG_WORD.test(word))) {
      i += 1;
      continue;
    }
    const orphan = open[1] === '```' && open[2] === '' ? orphanClose(lines, blocks.at(-1)?.end ?? 0, i) : null;
    if (orphan) {
      blocks.push(orphan);
      i += 1;
      continue;
    }
    const start = i;
    const fence = open[1];
    const lang = word.replace(/^[.{]+|[}]+$/g, '').toLowerCase();
    const body: string[] = [];
    let closed = false;
    i += 1;
    while (i < lines.length) {
      const line = lines[i];
      const close = CLOSE_FENCE.exec(line);
      if (close && close[1][0] === fence[0] && close[1].length >= fence.length) {
        closed = true;
        i += 1;
        break;
      }
      if (fence[0] === '`' && line.trimEnd().endsWith(fence) && !line.trimEnd().slice(0, -fence.length).endsWith('`')) {
        body.push(line.trimEnd().slice(0, -fence.length));
        closed = true;
        i += 1;
        break;
      }
      body.push(line);
      i += 1;
    }
    if (!closed && lang === '' && (fence.length > 3 || body.every((line) => line.trim() === ''))) {
      i = start + 1;
      continue;
    }
    blocks.push({ lang, start, end: i, body: body.join('\n'), closed });
  }
  return blocks;
}
const CODE_LINE = /[;{})]\s*$|^\s*(?:#|\/\/)/;
function orphanClose(lines: readonly string[], from: number, at: number): FencedBlock | null {
  const run = lines.slice(from, at);
  const first = run.findIndex((line) => CODE_LINE.test(line));
  if (first < 0) return null;
  const body = run.slice(first);
  const filled = body.filter((line) => line.trim() !== '');
  const code = filled.filter((line) => CODE_LINE.test(line)).length;
  if (code < 2 || code * 2 < filled.length || !CODE_LINE.test(filled[filled.length - 1])) return null;
  const next = lines.slice(at + 1).find((line) => line.trim() !== '');
  if (next !== undefined && (CODE_LINE.test(next) || OPEN_FENCE.test(next))) return null;
  return { lang: '', start: from + first, end: at + 1, body: body.join('\n'), closed: true };
}
export function hasFence(text: string): boolean { return fencedBlocks(text).length > 0; }
export function proseOutsideFences(text: string): string {
  const lines = text.split(/\r?\n/);
  const kept: string[] = [];
  let cursor = 0;
  for (const block of fencedBlocks(text)) {
    kept.push(...lines.slice(cursor, block.start));
    cursor = block.end;
  }
  kept.push(...lines.slice(cursor));
  return kept.join('\n').trim();
}
export function pickCodeBlock(text: string, prefer: readonly string[] = []): FencedBlock | null {
  const blocks = fencedBlocks(text);
  const preferred = blocks.filter((block) => prefer.includes(block.lang));
  return longest(preferred.length > 0 ? preferred : blocks);
}
function longest(blocks: readonly FencedBlock[]): FencedBlock | null {
  let best: FencedBlock | null = null;
  for (const block of blocks) {
    if (!best || block.body.trim().length > best.body.trim().length) best = block;
  }
  return best;
}
export function htmlBlock(raw: string): { readonly body: string; readonly before: string } | null {
  const { answer } = splitThinking(raw);
  const blocks = fencedBlocks(answer);
  const tagged = blocks.filter((block) => block.lang === 'html' || block.lang === 'htm');
  const block = longest(tagged.length > 0 ? tagged : blocks.filter((candidate) => /^\s*</.test(candidate.body)));
  if (!block) return null;
  return { body: block.body.trim(), before: answer.split(/\r?\n/).slice(0, block.start).join('\n') };
}
export function answerCode(raw: string, prefer: readonly string[] = []): string {
  const { answer } = splitThinking(raw);
  const block = pickCodeBlock(answer, prefer);
  return tidy(block ? block.body : answer);
}
export function answerJson(raw: string): string {
  const { answer } = splitThinking(raw);
  const block = pickCodeBlock(answer, ['json', 'jsonc', 'json5']);
  const text = (block ? block.body : answer).trim();
  let start = text.startsWith('[') ? 0 : text.indexOf('{');
  if (start === -1) start = text.indexOf('[');
  if (start === -1) return text;
  return text.slice(start, jsonValueEnd(text, start));
}
function jsonValueEnd(text: string, start: number): number {
  let depth = 0;
  let inString = false;
  for (let i = start; i < text.length; i += 1) {
    const char = text[i];
    if (inString) {
      if (char === '\\') i += 1;
      else if (char === '"') inString = false;
    } else if (char === '"') inString = true;
    else if (char === '{' || char === '[') depth += 1;
    else if (char === '}' || char === ']') {
      depth -= 1;
      if (depth === 0) return i + 1;
    }
  }
  return text.length;
}
function dropLeadingBlankLines(text: string): string {
  return text.replace(/^(?:[ \t]*\r?\n)+/, '');
}
function tidy(text: string): string { return dropLeadingBlankLines(text).trimEnd(); }
const TRAILER_REGEX_PRECEDING_KEYWORDS = new Set(['return', 'throw', 'case', 'typeof', 'void', 'delete', 'in', 'of', 'instanceof', 'yield', 'await', 'else', 'do', 'default', 'debugger', 'break', 'continue',]);
const TRAILER_REGEX_PRECEDING_PUNCT = new Set(['(', ',', '=', ':', '[', '!', '&', '|', '?', '{', '}', ';', '+', '-', '*', '%', '<', '>', '~', '^',]);
const TRAILER_REGEX_PAREN_KEYWORDS = new Set(['if', 'while', 'for', 'with']);
function isInsideUnclosedJsStringOrTemplate(prefix: string): boolean {
  let scope = prefix;
  const fenceOpen = scope.lastIndexOf('```');
  if (fenceOpen !== -1) {
    const nl = scope.indexOf('\n', fenceOpen);
    if (nl !== -1) scope = scope.slice(nl + 1);
  }
  const lower = scope.toLowerCase();
  const lastScriptOpen = lower.lastIndexOf('<script');
  if (lastScriptOpen !== -1 && lastScriptOpen > lower.lastIndexOf('</script')) {
    const gt = scope.indexOf('>', lastScriptOpen);
    if (gt !== -1) scope = scope.slice(gt + 1);
  } else if (/^\s*<(?:!doctype|html|svg)\b/i.test(scope)) { return false; }
  let quote: "'" | '"' | '`' | null = null;
  let braceDepth = 0;
  let prevToken = '';
  const templateBraceDepth: number[] = [];
  const parenRegexStack: boolean[] = [];
  const canStartRegex = () =>
    prevToken === '' || prevToken === 'COND_PAREN_CLOSE' || TRAILER_REGEX_PRECEDING_PUNCT.has(prevToken)
    || TRAILER_REGEX_PRECEDING_KEYWORDS.has(prevToken);
  for (let i = 0; i < scope.length; i += 1) {
    const ch = scope[i];
    const next = scope[i + 1];
    if (quote) {
      if (ch === '\\') {
        i += next === '\r' && scope[i + 2] === '\n' ? 2 : 1;
        continue;
      }
      if (quote === '`' && ch === '$' && next === '{') {
        templateBraceDepth.push(braceDepth);
        braceDepth += 1;
        quote = null;
        prevToken = '{';
        i += 1;
        continue;
      }
      if (ch === quote) {
        quote = null;
        prevToken = 'STR';
        continue;
      }
      if ((quote === "'" || quote === '"') && (ch === '\n' || ch === '\r')) { quote = null; }
      continue;
    }
    if (ch === '/' && next === '/') {
      while (i < scope.length && scope[i] !== '\n' && scope[i] !== '\r' && scope[i] !== '\u2028' && scope[i] !== '\u2029') i += 1;
      continue;
    }
    if (ch === '/' && next === '*') {
      const close = scope.indexOf('*/', i + 2);
      if (close === -1) return false;
      i = close + 1;
      continue;
    }
    if (ch === '/' && canStartRegex()) {
      i += 1;
      let inClass = false;
      while (i < scope.length && scope[i] !== '\n' && scope[i] !== '\r') {
        const rc = scope[i];
        if (rc === '\\' && i + 1 < scope.length) {
          i += 2;
          continue;
        }
        if (rc === '[') inClass = true;
        else if (rc === ']') inClass = false;
        else if (rc === '/' && !inClass) break;
        i += 1;
      }
      prevToken = 'REGEX';
      continue;
    }
    if (ch === "'" || ch === '"' || ch === '`') {
      quote = ch;
      continue;
    }
    if (ch === '{') {
      braceDepth += 1;
      prevToken = '{';
      continue;
    }
    if (ch === '}') {
      if (braceDepth > 0) braceDepth -= 1;
      if (templateBraceDepth.length > 0 && templateBraceDepth[templateBraceDepth.length - 1] === braceDepth) {
        templateBraceDepth.pop();
        quote = '`';
        continue;
      }
      prevToken = '}';
      continue;
    }
    if (ch === '(') {
      parenRegexStack.push(TRAILER_REGEX_PAREN_KEYWORDS.has(prevToken));
      prevToken = '(';
      continue;
    }
    if (ch === ')') {
      const allowsRegex = parenRegexStack.pop() ?? false;
      prevToken = allowsRegex ? 'COND_PAREN_CLOSE' : ')';
      continue;
    }
    if (/[A-Za-z_$]/.test(ch)) {
      let end = i + 1;
      while (end < scope.length && /[A-Za-z0-9_$]/.test(scope[end])) end += 1;
      prevToken = scope.slice(i, end);
      i = end - 1;
      continue;
    }
    if (!/\s/.test(ch)) { prevToken = ch; }
  }
  return quote !== null || templateBraceDepth.length > 0;
}
export function stripModelImproveTrailer(text: string): string {
  const guardUnclosed = (match: string, offset: number, full: string): string => {
    const prefix = full.slice(0, offset);
    return isInsideUnclosedJsStringOrTemplate(prefix) ? match : '';
  };
  return text
    .replace(/(?:^|\r?\n)[ \t]*IMPROVE:[ \t]*[^\r\n]*?(?=\r?\n?[ \t]*(?:```|<\/svg\s*>|<\/html\s*>)[ \t]*$)/gi, guardUnclosed)
    .replace(/(?<=>)[ \t]*IMPROVE:[ \t]*[^\r\n<]*?(?=[ \t]*(?:<\/svg\s*>|<\/html\s*>)[ \t]*$)/gi, guardUnclosed)
    .replace(/(?:^|\r?\n)[ \t]*IMPROVE:[ \t]*[^\r\n]*[ \t]*\r?\n?$/i, guardUnclosed);
}
