import { scanCode } from '../../core/recovery/SourceRecovery.js';
import { parseJsFast } from './types.js';
import type { Node } from '@babel/types';
import { STRUDEL_GLOBALS, STRUDEL_PATTERN_METHODS } from './strudelApi.generated.js';
import { SCALE_INTERVALS, getScaleNotes } from '../../music/TheoryEngine.js';
export interface StrudelValidationResult { valid: boolean; errors: string[]; theoryAssessment?: string[]; }
export function hasStrudelPattern(code: string): boolean {
  return /\$:\s*\S|\b(?:s|n|note|sound|stack|cat|fastcat|slowcat|seq|sequence|arrange|chord)\s*\(/.test(code);
}
const GLOBAL_NAMES = new Set(STRUDEL_GLOBALS);
const PATTERN_METHODS = new Set(STRUDEL_PATTERN_METHODS);
const METHOD_BY_LOWER = new Map(STRUDEL_PATTERN_METHODS.map((name) => [name.toLowerCase(), name]));
const STRIPPED_TAIL = new Set(['start', 'tempo', 'out']);
function children(node: Node): Node[] {
  const out: Node[] = [];
  for (const key of Object.keys(node) as (keyof typeof node)[]) {
    if (key === 'loc' || key === 'start' || key === 'end' || key === 'leadingComments' || key === 'trailingComments' || key === 'innerComments') continue;
    const child = node[key] as unknown;
    if (Array.isArray(child)) out.push(...child.filter((c): c is Node => !!c && typeof c === 'object' && 'type' in c));
    else if (child && typeof child === 'object' && 'type' in child) out.push(child as Node);
  }
  return out;
}
export function findUnknownPatternMethods(code: string): string[] {
  let program: Node;
  try {
    program = parseJsFast(code, { sourceType: 'script', allowReturnOutsideFunction: true, allowAwaitOutsideFunction: true, errorRecovery: true }).program;
  } catch { return []; }
  const declared = new Set<string>();
  const collect = (node: Node): void => {
    if (node.type === 'VariableDeclarator' && node.id.type === 'Identifier') declared.add(node.id.name);
    if ((node.type === 'FunctionDeclaration' || node.type === 'FunctionExpression' || node.type === 'ArrowFunctionExpression')) {
      if (node.type !== 'ArrowFunctionExpression' && node.id) declared.add(node.id.name);
      for (const param of node.params) if (param.type === 'Identifier') declared.add(param.name);
    }
    children(node).forEach(collect);
  };
  collect(program);
  const isPatternRoot = (node: Node): boolean => {
    if (node.type === 'TemplateLiteral') return true;
    if (node.type === 'StringLiteral') return (node.extra?.raw as string | undefined)?.startsWith('"') ?? false;
    if (node.type === 'Identifier') return GLOBAL_NAMES.has(node.name) && !declared.has(node.name);
    return node.type === 'CallExpression' && node.callee.type === 'Identifier' && GLOBAL_NAMES.has(node.callee.name) && !declared.has(node.callee.name);
  };
  const methodCall = (node: Node): { object: Node; name: string } | undefined => {
    if (node.type !== 'CallExpression' || node.callee.type !== 'MemberExpression' || node.callee.computed) return undefined;
    return node.callee.property.type === 'Identifier' ? { object: node.callee.object, name: node.callee.property.name } : undefined;
  };
  const rootOf = (node: Node): Node => {
    let current = node;
    for (let call = methodCall(current); call; call = methodCall(current)) current = call.object;
    return current;
  };
  const program_ = program as Node & { body: Node[] };
  const last = program_.body[program_.body.length - 1];
  const tail = last?.type === 'ExpressionStatement' ? last.expression : undefined;
  const unknown = new Set<string>();
  const visit = (node: Node): void => {
    const call = methodCall(node);
    if (call && !PATTERN_METHODS.has(call.name) && !(node === tail && STRIPPED_TAIL.has(call.name)) && call.name !== 'then' && call.name !== 'catch' && call.name !== 'finally' && isPatternRoot(rootOf(node))) { unknown.add(call.name); }
    children(node).forEach(visit);
  };
  visit(program);
  return [...unknown].map((name) => {
    const match = METHOD_BY_LOWER.get(name.toLowerCase());
    if (name === 'bpm') {
      return "Strudel pattern has no method '.bpm()'; it throws when the pattern is evaluated and the piece plays nothing. Set tempo in cycles per minute with '.cpm()': for 120 bpm in 4/4 write '.cpm(120/4)', and leave it out to keep the default";
    }
    return match
      ? `Strudel pattern has no method '.${name}()'; names are case-sensitive, use '.${match}()'`
      : `Strudel pattern has no method '.${name}()'; it throws when the pattern is evaluated and the piece plays nothing`;
  });
}
export class StrudelValidator {
  static validate(code: string): StrudelValidationResult {
    const errors: string[] = [];
    const trimmed = code.trim();
    if (!trimmed) {
      errors.push('Code is empty');
      return { valid: false, errors };
    }
    errors.push(...this.validateStructure(trimmed));
    errors.push(...this.validateQuality(trimmed));
    errors.push(...this.validateSemantics(trimmed));
    errors.push(...findUnknownPatternMethods(trimmed));
    const theory = this.theoryAssessment(trimmed);
    return { valid: errors.length === 0, errors, theoryAssessment: theory.length > 0 ? theory : undefined };
  }
  private static validateStructure(code: string): string[] {
    const errors: string[] = [];
    if (!hasStrudelPattern(code)) { errors.push('Strudel code must contain pattern functions: s(), note(), stack(), or sound()'); }
    const firstContentLine = code.split('\n').map(l => l.trim()).find(l => l.length > 0 && !l.startsWith('//'));
    if (firstContentLine) {
      const words = firstContentLine.split(/\s+/);
      const isCodeDecl = /^(?:const|let|var|function|setcps|setCps)\b/.test(firstContentLine);
      const proseShaped = !isCodeDecl && words.length >= 4 && !firstContentLine.includes('(') && /[.!;:]$/.test(firstContentLine);
      if (proseShaped) { errors.push('Strudel code starts with a prose sentence — emit raw pattern code only (recovery will extract the code block)'); }
    }
    return errors;
  }
  private static validateQuality(code: string): string[] {
    const errors: string[] = [];
    // eslint-disable-next-line no-control-regex
    if (/[^\x00-\x7F]/.test(code)) {
      errors.push('Strudel code contains non-ASCII characters (em-dashes, curly quotes, arrows — the transpiler rejects them even in comments; use ASCII only)');
    }
    return errors;
  }
  private static validateSemantics(code: string): string[] {
    const errors: string[] = [];
    const scan = scanCode(code);
    if (!scan.terminated) { errors.push('Strudel code has an unterminated string literal or comment (unbalanced quote)'); }
    const codeOnly = scan.text;
    const openParens = (codeOnly.match(/\(/g) || []).length;
    const closeParens = (codeOnly.match(/\)/g) || []).length;
    if (openParens !== closeParens) {
      errors.push(`Strudel code has unmatched parentheses: ${openParens} opening, ${closeParens} closing`);
    }
    const openBraces = (codeOnly.match(/\{/g) || []).length;
    const closeBraces = (codeOnly.match(/\}/g) || []).length;
    if (openBraces !== closeBraces) {
      errors.push(`Strudel code has unmatched braces: ${openBraces} opening, ${closeBraces} closing`);
    }
    const openBrackets = (codeOnly.match(/\[/g) || []).length;
    const closeBrackets = (codeOnly.match(/\]/g) || []).length;
    if (openBrackets !== closeBrackets) {
      errors.push(`Strudel code has unmatched brackets: ${openBrackets} opening, ${closeBrackets} closing`);
    }
    if (/\.\./.test(codeOnly)) { errors.push('Strudel code has malformed double-dot chain ".."'); }
    return errors;
  }
  static getMinSize(): number { return 1; }
  private static theoryAssessment(code: string): string[] {
    const assessments: string[] = [];
    const lower = code.toLowerCase();
    const scaleMatch = lower.match(/scale\s*\(?\s*['"]([a-g])\s*(major|minor|dorian|lydian|mixolydian|phrygian)/);
    if (scaleMatch) {
      const root = scaleMatch[1].toUpperCase();
      const type = scaleMatch[2];
      if (SCALE_INTERVALS[type]) {
        const notes = getScaleNotes(root, type, 4, 5);
        assessments.push(`Theory: ${root} ${type} scale detected — ${notes.length} notes, valid construction.`);
      }
    }
    const chordMatches = code.match(/\b([Ii]{1,3}|[Vv]{1,3}|[iv]{1,3})\b/g);
    if (chordMatches && chordMatches.length >= 3) {
      assessments.push(`Theory: Roman-numeral chord progression detected (${chordMatches.length} references) — theory-aware judging recommended.`);
    }
    const namedChords = code.match(/\b([A-G][#b]?(?:maj|min|m|dim|aug|sus[24]?|7|9|11|13|m7|M7|dim7|aug7)?)\b/g);
    if (namedChords && namedChords.length >= 2) {
      assessments.push(`Theory: ${namedChords.length} named chords detected (${namedChords.slice(0, 4).join(', ')}${namedChords.length > 4 ? '…' : ''}) — check harmonic coherence.`);
    }
    return assessments;
  }
}
