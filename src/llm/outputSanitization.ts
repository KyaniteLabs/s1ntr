import { isCodeComplete as isCodeCompleteShared } from '../core/isCodeComplete.js';
import { pickCodeBlock, proseOutsideFences, splitThinking } from './ModelOutput.js';
function trimBlankEdges(text: string): string {
  return text.replace(/^(?:[ \t]*\r?\n)+/, '').trimEnd();
}
export function sanitizeOutputWithReasoning(content: string): { sanitized: { code: string; success: boolean; isComplete: boolean }; extractedReasoning: string; } {
  const reply = splitThinking(content);
  const tagReasoning = reply.thinking;
  let cleanCode = reply.answer;
  const block = pickCodeBlock(cleanCode);
  if (block) {
    const narrativeReasoning = proseOutsideFences(cleanCode) .split('\n') .filter(line => line.trim().length > 0) .join('\n');
    cleanCode = trimBlankEdges(block.body);
    const extractedReasoning = [tagReasoning, narrativeReasoning] .filter(Boolean) .join('\n\n');
    return { sanitized: { code: cleanCode, success: cleanCode.length > 0, isComplete: isCodeComplete(cleanCode) }, extractedReasoning, };
  }
  const lines = cleanCode.split('\n');
  const codeStartPatterns = [
    /^(let|const|var|function|class|if|for|while|import|export|return|precision|void|vec|uniform)\b/,
    /^<!DOCTYPE/i,
    /^<html/i,
    /^<script/i,
    /^\$/,
    /^osc\(|^src\(|^render\(/,
  ];
  let markedEnd = 0;
  let codeStartIndex = -1;
  for (let i = 0; i < lines.length; i++) {
    const trimmed = lines[i].trim();
    if (!trimmed) continue;
    if (codeStartPatterns.some(p => p.test(trimmed))) {
      codeStartIndex = i;
      break;
    }
    if (/^(Here|I'll|Let me|This (is|will|code|sketch|program|implementation)\b|The user)/i.test(trimmed)) {
      markedEnd = i + 1;
      continue;
    }
    if (/[(){}[\];=<>#]|^\/[/*]|^['"]use strict/.test(trimmed)) {
      codeStartIndex = i;
      break;
    }
  }
  if (codeStartIndex === -1) { codeStartIndex = markedEnd; } else {
    const unmarked = lines.slice(markedEnd, codeStartIndex).map(l => l.trim()).filter(Boolean);
    const shortProsePreamble = unmarked.length <= 2
      && unmarked.every(l => /^[A-Za-z][\w'’,-]*(\s+\S+){1,}/.test(l));
    if (!shortProsePreamble) codeStartIndex = markedEnd;
  }
  const narrativeLines = lines.slice(0, codeStartIndex).filter(l => l.trim().length > 0);
  const narrativeReasoning = narrativeLines.join('\n');
  cleanCode = trimBlankEdges(lines.slice(codeStartIndex).join('\n'));
  const extractedReasoning = [tagReasoning, narrativeReasoning] .filter(Boolean) .join('\n\n');
  return { sanitized: { code: cleanCode, success: cleanCode.length > 0, isComplete: isCodeComplete(cleanCode) }, extractedReasoning, };
}
export function sanitizeOutput(content: string): { code: string; success: boolean; isComplete: boolean } { return sanitizeOutputWithReasoning(content).sanitized; }
export function isCodeComplete(code: string): boolean { return isCodeCompleteShared(code); }
