import { stripComments } from './stripComments.js';
import { blankJsCommentsAndStrings, extractInlineJsScriptBodies, isHtmlDocumentOrFragment, parseJsFast, walkMarkup } from './types.js';
import { VENDORED_LIBRARIES, type VendoredLibraryId } from '../wrappers/VendoredLibraries.js';
const STATIC_IMPORT = /\bimport\s+(?:(?![\s'"();])[^'"();]{0,240}?\bfrom\s*)?(['"])([^'"\n]+)\1/g;
const REEXPORT = /\bexport\s+(?![\s'"();])[^'"();]{0,240}?\bfrom\s*(['"])([^'"\n]+)\1/g;
const DYNAMIC_IMPORT = /\bimport\s*\(\s*(['"])([^'"\n]+)\1\s*\)/g;
function importMapKeys(code: string): string[] {
  if (!isHtmlDocumentOrFragment(code)) return [];
  const keys: string[] = [];
  for (const script of walkMarkup(code).scripts) {
    const typeAttr = script.attributes.find((a) => a.name === 'type')?.value.trim().toLowerCase();
    if (typeAttr !== 'importmap') continue;
    try {
      const parsed = JSON.parse(script.body) as { imports?: Record<string, unknown> };
      keys.push(...Object.keys(parsed.imports ?? {}));
    } catch {
      for (const m of script.body.matchAll(/"([^"]+)"\s*:/g)) {
        if (m[1] !== 'imports' && m[1] !== 'scopes') keys.push(m[1]);
      }
    }
  }
  return keys;
}
function extractEsmImportSpecifiersAst(block: string): string[] | null {
  let ast: ReturnType<typeof parseJsFast>;
  try {
    ast = parseJsFast(block, {
      sourceType: 'unambiguous',
      allowImportExportEverywhere: true,
      allowReturnOutsideFunction: true,
      allowAwaitOutsideFunction: true,
      errorRecovery: true,
    });
  } catch {
    return null;
  }
  const found: string[] = [];
  const stack: unknown[] = [ast.program];
  while (stack.length > 0) {
    const raw = stack.pop();
    if (!raw || typeof raw !== 'object') continue;
    const node = raw as Record<string, unknown>;
    const t = node.type;
    if (t === 'ImportDeclaration' || t === 'ExportNamedDeclaration' || t === 'ExportAllDeclaration' || t === 'ImportExpression') {
      const src = node.source as Record<string, unknown> | undefined;
      if (src?.type === 'StringLiteral' && typeof src.value === 'string') found.push(src.value);
    } else if (t === 'CallExpression' || t === 'OptionalCallExpression') {
      const callee = node.callee as Record<string, unknown> | undefined;
      const args = Array.isArray(node.arguments) ? node.arguments : [];
      const first = args[0] as Record<string, unknown> | undefined;
      if (callee?.type === 'Import' && first?.type === 'StringLiteral' && typeof first.value === 'string') {
        found.push(first.value);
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
  return found;
}
export function scanImportSpecifiers(code: string): string[] {
  const found = new Set<string>();
  for (const key of importMapKeys(code)) found.add(key);
  const jsBlocks = isHtmlDocumentOrFragment(code) ? extractInlineJsScriptBodies(code).map((s) => s.body) : [code];
  for (const block of jsBlocks) {
    const astSpecs = extractEsmImportSpecifiersAst(block);
    if (astSpecs !== null) {
      for (const s of astSpecs) found.add(s);
      continue;
    }
    const surface = stripComments(block);
    const blanked = blankJsCommentsAndStrings(block);
    for (const re of [STATIC_IMPORT, REEXPORT, DYNAMIC_IMPORT]) {
      for (const m of surface.matchAll(new RegExp(re.source, re.flags))) {
        const idx = m.index ?? 0;
        if (/^\s*$/.test(blanked.slice(idx, idx + 6))) continue;
        found.add(m[2]);
      }
    }
  }
  return [...found];
}
const THREE_SUBPATH_LIBRARY: Readonly<Record<string, VendoredLibraryId>> = { 'three/webgpu': 'three-webgpu', 'three/tsl': 'three-tsl', };
export function libraryForSpecifier(specifier: string): VendoredLibraryId | null | undefined {
  if (/^(?:\.{0,2}\/|[a-z][a-z0-9+.-]*:)/i.test(specifier)) return null;
  if (specifier === 'three' || specifier.startsWith('three/')) { return THREE_SUBPATH_LIBRARY[specifier] ?? null; }
  if (specifier.startsWith('@thi.ng/')) return 'thing';
  if (Object.hasOwn(VENDORED_LIBRARIES, specifier)) return specifier as VendoredLibraryId;
  for (const [id, entry] of Object.entries(VENDORED_LIBRARIES)) {
    if (entry.npm === specifier) return id as VendoredLibraryId;
  }
  return undefined;
}
export interface InferredLibraries { readonly libraries: string[]; readonly unknown: string[]; }
export function inferLibrariesFromCode(code: string, precomputedSpecifiers?: readonly string[]): InferredLibraries {
  const mapped = new Set(importMapKeys(code));
  const libraries: string[] = [];
  const unknown: string[] = [];
  for (const specifier of precomputedSpecifiers ?? scanImportSpecifiers(code)) {
    const lib = libraryForSpecifier(specifier);
    if (lib === null) continue;
    if (lib === undefined) {
      if (!mapped.has(specifier)) unknown.push(specifier);
      continue;
    }
    if (!libraries.includes(lib)) libraries.push(lib);
  }
  return { libraries, unknown };
}
