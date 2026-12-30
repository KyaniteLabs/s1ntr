import { hasThinkTags, pickCodeBlock, splitThinking } from '../../llm/ModelOutput.js';
import { scanJsCommentsAndStringsWithStatus } from '../validators/types.js';
export function stripFence(value: string, preserveWhitespace = false): string {
  const block = pickCodeBlock(value);
  if (preserveWhitespace) return block ? block.body : value;
  return (block ? block.body : value).trim();
}
export function stripProsePreamble(source: string, domain: string): string | null {
  const markers = domain === 'glsl' || domain === 'shader'
    ? [/precision\s+mediump|precision\s+highp|void\s+main\s*\(/]
    : [/function\s+setup\s*\(|function\s+draw\s*\(|createCanvas\s*\(|const\s+\w+\s*=|import\s+|THREE\.|osc\s*\(|Tone\.|new\s+AudioContext/];
  let index = -1;
  for (const marker of markers) {
    const match = marker.exec(source);
    if (match && (index === -1 || match.index < index)) index = match.index;
  }
  if (index <= 0) return null;
  const prefix = source.slice(0, index);
  if (!/\s/.test(prefix) || /[;{}]/.test(prefix)) return null;
  return source.slice(index);
}
export function stripRepairEnvelope(source: string): string {
  const reply = hasThinkTags(source) ? splitThinking(source).answer : source;
  const envelope = /^(?:[\t ]*\r?\n)*[\t ]*ROOT CAUSE:[\s\S]*?\r?\n[\t ]*CORRECTED CODE:[\t ]*(?:\r?\n)?/i.exec(reply);
  return envelope ? reply.slice(envelope[0].length) : source;
}
export function extractEmbeddedScript(source: string): string | null {
  if (!/<script[\s>]/i.test(source)) return null;
  const bodies = [...source.matchAll(/<script[^>]*>([\s\S]*?)<\/script>/gi)]
    .map(m => m[1].trim())
    .filter(b => b.length > 0)
    .sort((a, b) => b.length - a.length);
  return bodies[0] ?? null;
}
export function stripStrudelInventedTail(source: string): string {
  return source
    .replace(/\s*\.\s*start\s*\(\s*\)\s*;?\s*$/, '')
    .replace(/\s*\.\s*tempo\s*\([^)]*\)\s*;?\s*$/, '');
}
export interface CodeScan { text: string; terminated: boolean; }
export function scanCode(code: string): CodeScan {
  return scanJsCommentsAndStringsWithStatus(code, {
    blankStrings: true,
    preserveQuotes: true,
  });
}
export function stripCommentsAndStrings(code: string): string { return scanCode(code).text; }
export function isBalancedCode(code: string): boolean {
  const scan = scanCode(code);
  if (!scan.terminated) return false;
  const stripped = scan.text;
  const pairs: Record<string, string> = { ')': '(', ']': '[', '}': '{' };
  const stack: string[] = [];
  for (const char of stripped) {
    if (char === '(' || char === '[' || char === '{') stack.push(char);
    else if (char in pairs) {
      if (stack.pop() !== pairs[char]) return false;
    }
  }
  return stack.length === 0;
}
function looksLikeCodeStart(line: string): boolean {
  return /^(?:[A-Za-z_$][\w$]*\s*[.(=]|\$:|\/\/|\/\*|[)}\];]|#|precision\b|uniform\b|void\b|const\b|let\b|var\b|function\b|import\b|new\b|export\b)/.test(line.trim());
}
export function transliterateTypography(source: string): string {
  return source
    .replace(/[\u2014\u2013]/g, '-')
    .replace(/\u2192/g, '->')
    .replace(/\u2190/g, '<-')
    .replace(/[\u2018\u2019]/g, "'")
    .replace(/[\u201C\u201D]/g, '"')
    .replace(/\u2026/g, '...')
    .replace(/[\u00b7\u2022]/g, '-')
    .replace(/[\u2000-\u200f\u2028\u2029]/g, ' ');
}
function proseShapedLine(line: string): boolean {
  const t = line.trim();
  if (!t || t.startsWith('//')) return false;
  const words = t.split(/\s+/);
  return words.length >= 4 && !t.includes('(') && !t.includes('=>') && /[.!?:;]$/.test(t);
}
export function extractFinalStanza(source: string): string | null {
  const lines = source.split('\n');
  const hasProse = lines.some(line => proseShapedLine(line));
  if (!hasProse) {
    const whole = source.trim();
    return whole.length > 0 ? whole : null;
  }
  let end = lines.length - 1;
  while (end >= 0 && !lines[end].trim()) end--;
  if (end < 0) return null;
  let start = end;
  while (start >= 0) {
    const line = lines[start];
    if (!line.trim() || line.trim().startsWith('//')) { start--; continue; }
    if (proseShapedLine(line)) break;
    if (/[(){}[\]=;,$"'`]|=>|\.\w+|\$:/.test(line)) { start--; continue; }
    break;
  }
  start++;
  const stanza = lines.slice(start, end + 1).join('\n').trim();
  return stanza.length >= 80 ? stanza : null;
}
export function joinDanglingMethodChains(source: string): string {
  return source
    .replace(/\.\s*\n(\s*)([A-Za-z_$][\w$]*\s*\()/g, '.$2')
    .replace(/\.\s*$/m, '');
}
/** Deterministic strudel intake normalization: typography, prose isolation,
 *  dangling chains, invented tails. Unconditional and idempotent — on clean
 *  code every step is a no-op. This is the guardrail, not recovery: the
 *  generator's formatting quirks are absorbed before validation ever runs. */
export function normalizeStrudelSource(source: string): string {
  let out = transliterateTypography(source);
  const hasProse = out.split('\n').some(line => proseShapedLine(line));
  if (hasProse) {
    const stanza = extractFinalStanza(out);
    if (stanza !== null) out = stanza;
  }
  out = joinDanglingMethodChains(out);
  return stripStrudelInventedTail(out);
}
export function extractFinalCodeBlock(source: string): string | null {
  const lines = source.split('\n');
  for (let i = 0; i < lines.length; i++) {
    const first = lines[i].trim();
    if (!first || !looksLikeCodeStart(first)) continue;
    const suffix = lines.slice(i).join('\n').trim();
    if (suffix.length < 80) continue;
    if (!isBalancedCode(suffix)) continue;
    return suffix;
  }
  return null;
}
