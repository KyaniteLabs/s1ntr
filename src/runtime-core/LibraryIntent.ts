import { assertVendoredLibraries, VENDORED_LIBRARIES } from '../core/wrappers/VendoredLibraries.js';
import { fencedBlocks } from '../llm/ModelOutput.js';
import { inferLibrariesFromCode } from '../core/validators/ImportSpecifiers.js';
import { extractBlankedJsSurface } from '../core/validators/types.js';
export const MAX_LIBRARIES_PER_PIECE = 3;
const SCRIPT_GLOBAL_PATTERNS: ReadonlyArray<readonly [string, RegExp]> = [
  ['sinter-flow', /\bSinterFlow\s*\./],
  ['sinter-look', /\bSinterLook\s*\./],
  ['sinter-music', /\bSinterMusic\s*\./],
  ['culori', /\bculori\s*\./],
  ['roughjs', /\brough\s*\.\s*(?:canvas|svg|generator)\b/],
  ['matter-js', /\bMatter\s*\.\s*(?:Engine|World|Bodies|Composite|Body|Events)\b/],
  ['paper', /\bpaper\s*\.\s*(?:setup|Path|Group|Point|project)\b/],
  ['twgl', /\btwgl\s*\.\s*create/],
  ['fontkit', /\bfontkit\s*\.\s*create\b/],
];
function executableJsSurface(code: string): string {
  return extractBlankedJsSurface(String(code ?? ''));
}
export function inferScriptGlobalsFromCode(code: string): string[] {
  const surface = executableJsSurface(code);
  const found: string[] = [];
  for (const [id, re] of SCRIPT_GLOBAL_PATTERNS) {
    if (re.test(surface) && Object.hasOwn(VENDORED_LIBRARIES, id)) found.push(id);
  }
  return found;
}
export interface ParsedLibraryIntent { readonly libraries: string[]; readonly layers: ReadonlyArray<{ domain: string; libraries: string[] }>; readonly ignored?: string[]; }
const TRAILING_CHARS = 200;
const BUILTIN_KIT_IDS: ReadonlySet<string> = new Set(['sinter-glsl']);
const BARE_RE = /^\s*libraries?\s*:\s*([a-z0-9-]+(?:\s*[,;]\s*[a-z0-9-]+)*)\s*$/im;
const LAYERS_RE = /^\s*layers?\s*:\s*(.+)$/im;
const LAYER_SPEC_RE = /([a-z0-9]+)\[([^\]]*)\]/gi;
function trailingBlock(text: string): string {
  if (fencedBlocks(text).at(-1)?.closed === false) return '';
  return text.slice(-TRAILING_CHARS);
}
export function parseLibraryIntent(responseText: string): ParsedLibraryIntent {
  const libraries = new Set<string>();
  const layers: Array<{ domain: string; libraries: string[] }> = [];
  const zone = trailingBlock(responseText);
  if (!zone) return { libraries: [], layers: [] };
  if (zone && /libraries?\s*:/i.test(zone) && !BARE_RE.test(zone) && !LAYERS_RE.test(zone)) {
    // eslint-disable-next-line no-console -- intentional diagnosable-miss warning
    console.warn('[LibraryIntent] declaration-shaped text visible in tail but unparseable (possible 200-char clip):', zone.slice(-80));
  }
  const bare = BARE_RE.exec(zone);
  if (bare) {
    for (const id of bare[1].split(/[,;]\s*/)) {
      const trimmed = id.trim().toLowerCase();
      if (trimmed && trimmed !== 'none' && !BUILTIN_KIT_IDS.has(trimmed)) libraries.add(trimmed);
    }
  }
  const layered = LAYERS_RE.exec(zone);
  if (layered) {
    for (const m of layered[1].matchAll(LAYER_SPEC_RE)) {
      const domain = m[1].toLowerCase();
      const layerLibs = m[2].split(/[,;]\s*/).map((s: string) => s.trim().toLowerCase()).filter((s: string) => s !== '' && s !== 'none');
      layers.push({ domain, libraries: layerLibs });
      for (const id of layerLibs) if (!BUILTIN_KIT_IDS.has(id)) libraries.add(id);
    }
  }
  const ignored = [...libraries].filter((id) => !Object.hasOwn(VENDORED_LIBRARIES, id));
  for (const id of ignored) libraries.delete(id);
  if (ignored.length > 0) {
    // eslint-disable-next-line no-console -- intentional diagnosable-drop warning
    console.warn(`[LibraryIntent] ignored declared libraries not in the vendored index: ${ignored.join(', ')}`);
  }
  const list = [...libraries];
  assertVendoredLibraries(list);
  if (list.length > MAX_LIBRARIES_PER_PIECE) {
    throw new Error(
      `Library budget exceeded: ${list.length} requested (${list.join(', ')}), max ${MAX_LIBRARIES_PER_PIECE} per piece. ` +
      'Trim to the libraries this piece genuinely needs.',
    );
  }
  return { libraries: list, layers: layers.map((l) => ({ ...l, libraries: l.libraries.filter((id) => Object.hasOwn(VENDORED_LIBRARIES, id)) })), ...(ignored.length > 0 ? { ignored } : {}) };
}
export function resolveLibraryIntent(responseText: string, code: string): ParsedLibraryIntent {
  const declared = parseLibraryIntent(responseText);
  const libraries = [...declared.libraries];
  for (const id of inferLibrariesFromCode(code).libraries) {
    if (!libraries.includes(id)) libraries.push(id);
  }
  if (libraries.length > MAX_LIBRARIES_PER_PIECE) {
    throw new Error(
      `Library budget exceeded: ${libraries.length} requested (${libraries.join(', ')}), max ${MAX_LIBRARIES_PER_PIECE} per piece. ` +
      'Trim to the libraries this piece genuinely needs.',
    );
  }
  for (const id of inferScriptGlobalsFromCode(code)) {
    if (!libraries.includes(id)) libraries.push(id);
  }
  if (libraries.length > MAX_LIBRARIES_PER_PIECE) {
    throw new Error(
      `Library budget exceeded: ${libraries.length} requested (${libraries.join(', ')}), max ${MAX_LIBRARIES_PER_PIECE} per piece. ` +
      'Trim to the libraries this piece genuinely needs.',
    );
  }
  return { libraries, layers: declared.layers, ...(declared.ignored ? { ignored: declared.ignored } : {}) };
}
export function eraStampPayload(intent: ParsedLibraryIntent, primaryDomain: string): { domains: string[]; libraries: string[]; } {
  const domains = [primaryDomain];
  for (const layer of intent.layers) {
    if (layer.domain !== primaryDomain && !domains.includes(layer.domain)) domains.push(layer.domain);
  }
  return { domains, libraries: intent.libraries };
}
