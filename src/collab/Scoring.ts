import { Domain } from '../types/domains.js';
export function quickScore(output: string, domain: Domain): number {
  let score = 0.5;
  const length = output.length;
  if (length >= 100 && length <= 3000) { score += 0.15; } else if (length < 50) { score -= 0.3; }
  if (domain === 'ascii') {
    if (/[/\\|()\-=+*<>@#%]/.test(output)) score += 0.15;
    if (output.split('\n').length >= 3) score += 0.1;
    const uniqueChars = new Set(output).size;
    if (uniqueChars >= 10) score += 0.1;
  } else if (domain === 'music') {
    if (/X:|T:|M:|K:|L:/i.test(output)) score += 0.2;
    const markers = ['X:', 'T:', 'M:', 'K:', 'L:', 'V:', '|', ':|', '[', ']', '"'];
    const markerCount = markers.filter(m => output.includes(m)).length;
    score += Math.min(0.25, markerCount * 0.03);
    if (/[CDEFGAB]/i.test(output)) score += 0.1;
    const noteCount = (output.match(/[CDEFGAB]/gi) || []).length;
    if (noteCount >= 10) score += 0.1;
  } else if (domain === Domain.CODE || domain === Domain.P5 || domain === Domain.GLSL || domain === Domain.THREE) {
    const collabKeywords = ['def ', 'class', 'function', 'return', 'import', 'var', 'let', 'const'];
    const deepKeywords = ['def ', 'class ', 'function', 'import ', 'from ', 'const ', 'let ', 'var '];
    const allCodeKeywords = [...new Set([...collabKeywords, ...deepKeywords])];
    if (allCodeKeywords.some(kw => output.includes(kw))) score += 0.15;
    const logicKeywords = ['if ', 'for ', 'while ', 'return '];
    if (logicKeywords.some(kw => output.includes(kw))) score += 0.1;
    if (output.split('\n').length >= 5) score += 0.1;
  }
  return Math.max(0, Math.min(1, score));
}
