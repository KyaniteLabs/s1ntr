const TONE_SPECIFIER = String.raw`['"](?:tone(?:@[^'"]*)?|[^'"]*\/tone(?:\.min)?(?:\.js)?)['"]`;
function rewriteToneModuleBlock(script: string, preserveUrlModuleImports: boolean): string {
  const collapsed = script.replace(
    new RegExp(String.raw`^([ \t]*)import\s*\{([^{}]*?)\}\s*from\s*(['"][^'"]+['"])\s*;?[ \t]*$`, 'gim'),
    (_match, indent: string, bindings: string, specifier: string) =>
      `${indent}import { ${bindings.replace(/\s+/g, ' ').trim()} } from ${specifier};`,
  );
  const lines = collapsed.split('\n');
  const out: string[] = [];
  for (const line of lines) {
    if (preserveUrlModuleImports && /^\s*import\b.*\bfrom\s+['"](?:https?:\/\/|\/|\.\.?\/)/i.test(line)) {
      out.push(line);
      continue;
    }
    const defaultNamedMatch = line.match(
      new RegExp(String.raw`^(\s*)import\s+(Tone|[A-Za-z_$][\w$]*)\s*,\s*\{([^}]+)\}\s*from\s*${TONE_SPECIFIER}\s*;?\s*$`, 'i'),
    );
    if (defaultNamedMatch) {
      const indent = defaultNamedMatch[1];
      const defaultName = defaultNamedMatch[2];
      const bindings = defaultNamedMatch[3] .split(',') .map((part) => part.trim()) .filter(Boolean)
        .map((part) => part.replace(/\s+as\s+/i, ': '))
        .join(', ');
      out.push(defaultName === 'Tone'
        ? `${indent}const { ${bindings} } = Tone;`
        : `${indent}var ${defaultName} = Tone;\n${indent}const { ${bindings} } = Tone;`);
      continue;
    }
    const namedMatch = line.match(
      new RegExp(String.raw`^(\s*)import\s*\{([^}]+)\}\s*from\s*${TONE_SPECIFIER}\s*;?\s*$`, 'i'),
    );
    if (namedMatch) {
      const indent = namedMatch[1];
      const bindings = namedMatch[2] .split(',') .map((part) => part.trim()) .filter(Boolean)
        .map((part) => part.replace(/\s+as\s+/i, ': '))
        .join(', ');
      out.push(`${indent}const { ${bindings} } = Tone;`);
      continue;
    }
    if (
      new RegExp(
        String.raw`^\s*import\s+(?:\*\s+as\s+Tone|Tone)\s+from\s+${TONE_SPECIFIER}\s*;?\s*$`,
        'i',
      ).test(line)
      || new RegExp(String.raw`^\s*import\s+${TONE_SPECIFIER}\s*;?\s*$`, 'i').test(line)
    ) {
      out.push('/* Tone global */');
      continue;
    }
    if (
      new RegExp(
        String.raw`^\s*(?:const|let|var)\s+Tone\s*=\s*require\s*\(\s*${TONE_SPECIFIER}\s*\)\s*;?\s*$`,
        'i',
      ).test(line)
    ) {
      out.push('/* Tone global */');
      continue;
    }
    let updated = line.replace(/\b(?:const|let)\s+Tone\s*=\s*(?:window\.)?Tone\b/g, 'var _ToneRef = window.Tone');
    if (!preserveUrlModuleImports) {
      updated = updated
        .replace(/^(\s*)export\s+default\s+function\s*\(/, '$1function play(')
        .replace(/^(\s*)export\s+default\s+async\s+function\s*\(/, '$1async function play(')
        .replace(/^(\s*)export\s+(?:default\s+)?/, '$1');
    }
    out.push(updated);
  }
  return out.join('\n');
}
export function normalizeToneModuleSyntax(code: string): string {
  if (!/<script\b/i.test(code)) { return rewriteToneModuleBlock(code, false); }
  return code.replace(
    /(<script\b([^>]*)>)([\s\S]*?)(<\/script>)/gi,
    (_m, open: string, attrs: string, body: string, close: string) => {
      const isModule = /\btype\s*=\s*['"]module['"]/i.test(attrs);
      return `${open}${rewriteToneModuleBlock(body, isModule)}${close}`;
    },
  );
}
