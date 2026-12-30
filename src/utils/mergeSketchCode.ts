export function mergeSketchCode(codeA: string, codeB: string): string {
  const extractFunction = (code: string, name: string): string | null => {
    const funcMatch = code.match(new RegExp(`function\\s+${name}\\s*\\([^)]*\\)\\s*\\{`, 's'));
    if (!funcMatch) return null;
    const startIdx = funcMatch.index!;
    let braceCount = 0;
    let endIdx = startIdx;
    for (let i = startIdx; i < code.length; i++) {
      if (code[i] === '{') braceCount++;
      else if (code[i] === '}') {
        braceCount--;
        if (braceCount === 0) { endIdx = i + 1; break; }
      }
    }
    return code.substring(startIdx, endIdx);
  };
  const extractArrowFunction = (code: string, name: string): string | null => {
    const arrowMatch = code.match(new RegExp(`const\\s+${name}\\s*=\\s*\\([^)]*\\)\\s*=>\\s*\\{`, 's'));
    if (!arrowMatch) return null;
    const startIdx = arrowMatch.index!;
    let braceCount = 0;
    let endIdx = startIdx;
    for (let i = startIdx; i < code.length; i++) {
      if (code[i] === '{') braceCount++;
      else if (code[i] === '}') {
        braceCount--;
        if (braceCount === 0) { endIdx = i + 1; break; }
      }
    }
    return code.substring(startIdx, endIdx);
  };
  const setupA = extractFunction(codeA, 'setup') || extractArrowFunction(codeA, 'setup');
  const drawB = extractFunction(codeB, 'draw') || extractArrowFunction(codeB, 'draw');
  if (setupA && drawB) {
    const firstFuncIdx = codeA.search(/function\s+\w+\s*\(/);
    const globals = firstFuncIdx > 0 ? codeA.substring(0, firstFuncIdx).trim() : '';
    const helperFuncs = codeB
      .replace(/function\s+(setup|draw)\s*\([^)]*\)\s*\{[^}]*\}/gs, '')
      .replace(/const\s+(setup|draw)\s*=\s*\([^)]*\)\s*=>\s*\{[^}]*\};?/gs, '')
      .trim();
    const parts = [
      '// Merged sketch (setup from A, draw from B)',
    ];
    if (globals) parts.push(globals);
    parts.push(setupA);
    if (helperFuncs) parts.push(helperFuncs);
    parts.push(drawB);
    return parts.join('\n\n');
  }
  return `// merge (fallback to codeB)\n${codeB}`;
}
