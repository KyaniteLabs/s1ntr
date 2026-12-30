import { NOTATION_REGISTRY, expandNotation, compressToNotation, type NotationToken, } from './CreativeNotation.js';
const PROMPT_PATTERNS: ReadonlyMap<string, string> = new Map([
  ['~less-more', 'Less is more: every element must earn its place'],
  ['~nature-curves', 'Nature never draws a straight line'],
  ['~math-language', 'Mathematics is the language of nature'],
  ['~physics-reaction', 'Every action should have an appropriate reaction'],
  ['~music-color', 'Music has color, shape, and motion'],
  ['~clean-code', 'Write clean, readable code with clear structure'],
  ['~balance-art', 'Balance artistic expression with technical precision'],
  ['~visual-impact', 'Prioritize visual impact over code complexity'],
  ['~philosophy', 'Philosophy:'],
  ['~techniques', 'Code approach:'],
  ['~influences', 'Influences:'],
]);
export class NotationTranslator {
  encode(text: string): string { return compressToNotation(text); }
  decode(notation: string): string { return expandNotation(notation); }
  encodePrompt(systemPrompt: string): string {
    const lines = systemPrompt.split('\n');
    const out: string[] = [];
    for (const raw of lines) {
      const trimmed = raw.trim();
      if (trimmed === '') {
        if (out[out.length - 1] !== '') out.push('');
        continue;
      }
      const content = trimmed.startsWith('- ') ? trimmed.slice(2) : trimmed;
      let matched = false;
      for (const [token, pattern] of PROMPT_PATTERNS) {
        if (content === pattern || content.startsWith(pattern)) {
          out.push(token);
          matched = true;
          break;
        }
      }
      if (matched) continue;
      out.push(compressToNotation(content));
    }
    return out.join('\n');
  }
  decodePrompt(notation: string): string {
    return notation .split('\n') .map(line => { for (const [token, expansion] of PROMPT_PATTERNS) { if (line === token) return expansion; } return expandNotation(line); }) .join('\n');
  }
  get registry(): ReadonlyMap<string, NotationToken> { return NOTATION_REGISTRY; }
  get promptPatterns(): ReadonlyMap<string, string> { return PROMPT_PATTERNS; }
}
