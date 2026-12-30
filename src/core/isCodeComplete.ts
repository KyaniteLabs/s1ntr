import { answerCode } from '../llm/ModelOutput.js';
type CompletionFamily = 'brace' | 'glsl' | 'audio' | 'markup' | 'text' | 'python' | 'structural';
function classifyDomain(domain?: string): CompletionFamily {
  const d = String(domain ?? '').toLowerCase().trim();
  switch (d) {
    case 'p5':
    case 'three':
    case 'hydra':
    case 'revideo':
    case 'hyperframes':
      return 'brace';
    case 'glsl':
    case 'shader':
    case 'webgl':
    case 'fragment':
      return 'glsl';
    case 'tone':
    case 'strudel':
    case 'music':
      return 'audio';
    case 'svg':
    case 'html':
    case 'dataviz':
    case 'freeform':
    case 'custom':
    case 'meta':
    case 'nbe':
      return 'markup';
    case 'ascii':
    case 'textgen':
    case 'kinetic':
      return 'text';
    case 'blender':
      return 'python';
    default:
      return 'structural';
  }
}
function bracketsBalanced(code: string): boolean {
  const count = (ch: string): number =>
    (code.match(new RegExp(`\\${ch}`, 'g')) || []).length;
  return (count('{') === count('}') && count('(') === count(')') && count('[') === count(']'));
}
function endsMidDefinition(code: string): boolean {
  const tail = code.trimEnd().slice(-200);
  const endsMidFunction = /function\s+\w+\s*\([^)]*\)\s*\{[^}]*$/.test(tail);
  const endsMidClass = /class\s+\w+.*\{[^}]*$/.test(tail);
  return endsMidFunction || endsMidClass;
}
export function isCodeComplete(code: string, domain?: string): boolean {
  const trimmed = code.trim();
  if (trimmed.length === 0) return false;
  const family = classifyDomain(domain);
  switch (family) {
    case 'brace': {
      if (!bracketsBalanced(code) || endsMidDefinition(code)) return false;
      const hasEntryPoint =
        /\bsetup\s*\(/.test(code) ||
        /\bdraw\s*\(/.test(code) ||
        /\banimate\s*\(/.test(code) ||
        /requestAnimationFrame\s*\(/.test(code) ||
        /\.out\s*\(/.test(code);
      return hasEntryPoint;
    }
    case 'glsl': {
      if (!bracketsBalanced(code)) return false;
      return /\bvoid\s+main\s*\(/.test(code) || /\bmainImage\s*\(/.test(code);
    }
    case 'audio': {
      const parensBalanced =
        (code.match(/\(/g) || []).length === (code.match(/\)/g) || []).length;
      if (!parensBalanced) return false;
      const hasTerminal =
        /\.out\s*\(/.test(code) ||
        /\$:\s*/.test(code) ||
        /\.start\s*\(/.test(code) ||
        /\bplay\s*\(/.test(code);
      return hasTerminal;
    }
    case 'markup': {
      if (String(domain ?? '').toLowerCase().trim() === 'nbe') {
        const unfenced = answerCode(trimmed, ['json', 'jsonc', 'json5']).trim();
        if (unfenced.startsWith('{')) {
          if (!unfenced.endsWith('}')) return false;
          try {
            const parsed = JSON.parse(unfenced);
            return Boolean(parsed && typeof parsed === 'object' && !Array.isArray(parsed));
          } catch { return false; }
        }
      }
      const hasSvg = /<svg[\s>]/i.test(code) && /<\/svg>/i.test(code);
      const hasHtmlClose = /<\/(?:html|body|svg|div|g|canvas|path)>/i.test(code);
      const selfContainedSvg = /<svg[\s\S]*\/>/i.test(code);
      return hasSvg || hasHtmlClose || selfContainedSvg;
    }
    case 'python': {
      return bracketsBalanced(code) && /^\s*(?:import\s+bpy\b|from\s+bpy\b)/m.test(code);
    }
    case 'text': { return trimmed.length > 0; }
    case 'structural':
    default: { return bracketsBalanced(code) && !endsMidDefinition(code); }
  }
}
