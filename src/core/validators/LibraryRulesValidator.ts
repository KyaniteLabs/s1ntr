import { inferLibrariesFromCode, scanImportSpecifiers } from './ImportSpecifiers.js';
import { blankJsCommentsAndStrings, extractInlineJsScriptBodies, isHtmlDocumentOrFragment, scanJsCommentsAndStrings, walkMarkup } from './types.js';
import { VENDORED_LIBRARIES } from '../wrappers/VendoredLibraries.js';
export interface LibraryRulesResult { valid: boolean; errors: string[]; warnings: readonly string[]; }
export const MAX_PHYSICS_CREATION_SITES = 128;
export const VENDORED_LIBRARY_EXPORTS: Readonly<Record<string, readonly string[]>> = Object.freeze({ holospot: [ 'ENGINE_COMMIT', 'Holo', 'HoloObject', 'LOOK_IDS', 'MATERIAL_IDS', 'MATERIAL_PARAMS', 'SCENE_PARAMS', 'STUDIO_PRESETS', 'VERSION', 'lookInfo', 'resolveSettings', 'shotCamera', 'shotRotation', ], });
const EXPORT_HINTS: Readonly<Record<string, string>> = Object.freeze({ holospot: 'light with holo.setScene({"studio.preset": "studio"}) — there is no `studio` export', });
const NON_PAGE_DOMAINS: ReadonlySet<string> = new Set(['revideo', 'blender']);
export const HOLOSPOT_APPLY_OPTIONS: readonly string[] = Object.freeze(['material', 'sizeMm', 'settings', 'look', 'mapping', 'doubleSided', 'structureScale', 'scene',]);
export const HOLOSPOT_CARD_OPTIONS: readonly string[] = Object.freeze(['material', 'widthMm', 'heightMm', 'size', 'settings', 'look', 'scene',]);
const HOLO_OPTION_HINTS: Readonly<Record<string, Readonly<Record<string, string>>>> = Object.freeze({ card: { sizeMm: 'holo.card ignores it (that leaves a sub-pixel mesh); use widthMm/heightMm in mm (default 63 x 88) or size for the longer side in scene units', }, apply: { size: 'holo.apply sizes by sizeMm, the real size of the largest side in mm', widthMm: 'widthMm/heightMm belong to holo.card; holo.apply takes sizeMm', heightMm: 'widthMm/heightMm belong to holo.card; holo.apply takes sizeMm', }, });
const NAMED_IMPORT = /\bimport\s+(?:[\w$]+\s*,\s*)?\{([^}]*)\}\s*from\s*(['"])([^'"]+)\2/g;
const USES_CULORI = /\bculori\b/;
const USES_RAPIER = /\bRAPIER\b|\brapier2d\b|\/vendor\/rapier2d\//;
const USES_MATTER = /\bMatter\b|\bmatter-js\b|\/vendor\/matter-js\//;
const USES_HOLOSPOT = /\bholospot\b|\/vendor\/holospot\//;
const HEX_LERP_HELPER = /\b(?:lerpHex|hexLerp|mixHex|hexMix|blendHex|hexBlend|lerpColorHex|hexToRgbLerp)\s*\(/;
const P5_LERP_COLOR = /\blerpColor\s*\(/;
const NON_PERCEPTUAL_CALL = /\b(?:interpolate|mix)\s*\(/g;
const NON_PERCEPTUAL_SPACE_LITERAL = /^(['"`])(?:rgb|srgb|hsl|hsv|hex)\1$/i;
const NON_PERCEPTUAL_NAMED = /\binterpolate(?:Rgb|RGB|Srgb|Hsl|HSV|Hsv|Hex)\s*\(/;
function callHasNonPerceptualSpaceArg(blankedJs: string, uncommentedAligned: string, argsStart: number): boolean {
  let depth = 1;
  let segStart = argsStart;
  for (let i = argsStart; i < blankedJs.length; i += 1) {
    const ch = blankedJs[i]!;
    if (ch === '(' || ch === '[' || ch === '{') {
      depth += 1;
    } else if (ch === ')' || ch === ']' || ch === '}') {
      depth -= 1;
      if (depth === 0) {
        const arg = uncommentedAligned.slice(segStart, i).trim();
        return NON_PERCEPTUAL_SPACE_LITERAL.test(arg);
      }
    } else if (ch === ',' && depth === 1) {
      const arg = uncommentedAligned.slice(segStart, i).trim();
      if (NON_PERCEPTUAL_SPACE_LITERAL.test(arg)) return true;
      segStart = i + 1;
    }
  }
  return false;
}
const DYNAMIC_TIMESTEP = /\.timestep\s*=\s*[^;\n]*(?:\bdt\b|\bdelta\w*\b|\belapsed\w*\b|\b\w*elapsed\w*\b|\b(?:frameDelta|deltaTime|timeDelta|stepDelta|simDelta)\b|performance\.now|Date\.now|\bclock\b|getTime\b)/i;
const RAPIER_CREATION_SITE = /\bRigidBodyDesc\s*\.\s*(?:dynamic|fixed|kinematicPositionBased|kinematicVelocityBased)\s*\(/g;
const MATTER_CREATION_SITE = /\b(?:Matter\.)?Bodies\s*\.\s*\w+\s*\(|\b(?:Matter\.)?Body\s*\.\s*create\s*\(/g;
const HOLO_INSTANCE = /\b([A-Za-z_$][\w$]*)\s*=\s*new\s+Holo\s*\(/g;
const CANONICAL_HOLO_NAME = 'holo';
const WEBGL_RENDERER_INSTANCE = /\b([A-Za-z_$][\w$]*)\s*=\s*new\s+(?:[\w$]+\s*\.\s*)?WebGLRenderer\s*\(/g;
const CANONICAL_RENDERER_NAME = 'renderer';
const IRIDESCENCE_SETTING = /\biridescence\w*\s*[:=]/i;
function collectNames(pattern: RegExp, surface: string): string[] {
  const names: string[] = [];
  const re = new RegExp(pattern.source, pattern.flags);
  for (const match of surface.matchAll(re)) names.push(match[1]);
  return names;
}
const VENDOR_PATH_REF = /(['"`])\s*\/vendor\/(?:culori|rapier2d|matter-js|holospot)\/[^'"`\s)]+\.(?:m?js|cjs|wasm)(?:[?#][^'"`\s)]*)?\s*\1/g;
function extractLibrarySurfaces(code: string): { uncommentedAligned: string; blankedJs: string; scriptSrcs: string[]; vendorPaths: string[] } {
  if (isHtmlDocumentOrFragment(code)) {
    const jsOnly = extractInlineJsScriptBodies(code).map((s) => s.body).join('\n');
    const uncommentedAligned = scanJsCommentsAndStrings(jsOnly, { blankStrings: false });
    const scriptSrcs: string[] = [];
    for (const tag of walkMarkup(code).tags) {
      if (tag.name !== 'script') continue;
      const src = tag.attributes.find((a) => a.name === 'src')?.value;
      if (src) scriptSrcs.push(src);
    }
    return {
      uncommentedAligned,
      blankedJs: blankJsCommentsAndStrings(jsOnly),
      scriptSrcs,
      vendorPaths: uncommentedAligned.match(VENDOR_PATH_REF) ?? [],
    };
  }
  const uncommentedAligned = scanJsCommentsAndStrings(code, { blankStrings: false });
  return {
    uncommentedAligned,
    blankedJs: blankJsCommentsAndStrings(code),
    scriptSrcs: [],
    vendorPaths: uncommentedAligned.match(VENDOR_PATH_REF) ?? [],
  };
}
export class LibraryRulesValidator {
  static detectLibraries(code: string): string[] {
    const { blankedJs, scriptSrcs, vendorPaths } = extractLibrarySurfaces(code);
    const detectionSurface = [blankedJs, ...scanImportSpecifiers(code), ...scriptSrcs, ...vendorPaths].join('\n');
    const found: string[] = [];
    if (USES_CULORI.test(detectionSurface)) found.push('culori');
    if (USES_RAPIER.test(detectionSurface)) found.push('rapier2d');
    if (USES_MATTER.test(detectionSurface)) found.push('matter-js');
    if (USES_HOLOSPOT.test(detectionSurface)) found.push('holospot');
    return found;
  }
  static validate(code: string, domain?: string): LibraryRulesResult {
    const errors: string[] = [];
    const warnings: string[] = [];
    const { uncommentedAligned, blankedJs, scriptSrcs, vendorPaths } = extractLibrarySurfaces(code);
    const importSpecs = scanImportSpecifiers(code);
    const detectionSurface = [blankedJs, ...importSpecs, ...scriptSrcs, ...vendorPaths].join('\n');
    if (USES_CULORI.test(detectionSurface)) { errors.push(...LibraryRulesValidator.validateCulori(blankedJs, uncommentedAligned)); }
    if (USES_RAPIER.test(detectionSurface)) {
      errors.push(...LibraryRulesValidator.validateRapier(blankedJs));
      errors.push(...LibraryRulesValidator.validatePhysicsBudget(blankedJs, [RAPIER_CREATION_SITE], 'rapier2d'));
    }
    if (USES_MATTER.test(detectionSurface)) { errors.push(...LibraryRulesValidator.validatePhysicsBudget(blankedJs, [MATTER_CREATION_SITE], 'matter-js')); }
    if (USES_HOLOSPOT.test(detectionSurface)) {
      const holo = LibraryRulesValidator.validateHolospot(blankedJs);
      errors.push(...holo.errors);
      warnings.push(...holo.warnings);
      errors.push(...LibraryRulesValidator.validateHolospotOptions(uncommentedAligned, blankedJs));
    }
    errors.push(...LibraryRulesValidator.validateNamedImports(uncommentedAligned, blankedJs));
    if (!domain || !NON_PAGE_DOMAINS.has(domain)) errors.push(...LibraryRulesValidator.validateImportSpecifiers(code, importSpecs));
    return { valid: errors.length === 0, errors, warnings };
  }
  private static validateNamedImports(uncommentedAligned: string, blankedJs: string): string[] {
    const errors: string[] = [];
    for (const match of uncommentedAligned.matchAll(NAMED_IMPORT)) {
      const idx = match.index ?? 0;
      if (/^\s*$/.test(blankedJs.slice(idx, idx + 6))) continue;
      const lib = match[3];
      const real = VENDORED_LIBRARY_EXPORTS[lib];
      if (!real) continue;
      const bad = match[1].split(',')
        .map(part => part.trim().split(/\s+as\s+/)[0].trim())
        .filter(name => name.length > 0 && !real.includes(name));
      for (const name of bad) {
        errors.push(`Library rule (${lib}): \`${name}\` is not exported by "${lib}" — the page throws at module load. Real exports: ${real.join(', ')}. ${EXPORT_HINTS[lib] ?? ''}`.trim());
      }
    }
    return errors;
  }
  private static validateImportSpecifiers(code: string, importSpecs: readonly string[]): string[] {
    const importable = Object.keys(VENDORED_LIBRARIES).join(', ');
    return inferLibrariesFromCode(code, importSpecs).unknown.map(spec =>
      `Library rule (imports): "${spec}" is not importable — no vendored library provides that specifier, so the page fails to resolve it and renders blank. Importable libraries: ${importable}; "three" is always available. Remove the import or use one of these.`);
  }
  private static validateHolospotOptions(uncommentedAligned: string, blankedJs: string): string[] {
    const holoNames = new Set(collectNames(HOLO_INSTANCE, blankedJs));
    holoNames.add(CANONICAL_HOLO_NAME);
    const errors: string[] = [];
    const specs: ReadonlyArray<{ method: 'apply' | 'card'; arg: number; allowed: readonly string[] }> = [{ method: 'apply', arg: 1, allowed: HOLOSPOT_APPLY_OPTIONS }, { method: 'card', arg: 0, allowed: HOLOSPOT_CARD_OPTIONS },];
    for (const name of holoNames) {
      for (const { method, arg, allowed } of specs) {
        const call = new RegExp(`\\b${name}\\s*\\.\\s*${method}\\s*\\(`, 'g');
        for (const m of blankedJs.matchAll(call)) {
          const keys = objectLiteralKeys(uncommentedAligned, m.index + m[0].length, arg);
          for (const key of keys) {
            if (allowed.includes(key)) continue;
            const hint = HOLO_OPTION_HINTS[method][key];
            errors.push(`Library rule (holospot): \`${key}\` is not an option of holo.${method}(...)${hint ? ` — ${hint}` : ''}. holo.${method} options: ${allowed.join(', ')}.`);
          }
        }
      }
    }
    return [...new Set(errors)];
  }
  private static validateCulori(blankedJs: string, uncommentedAligned: string): string[] {
    const errors: string[] = [];
    if (HEX_LERP_HELPER.test(blankedJs)) {
      errors.push('Library rule (culori): hand-rolled hex lerp detected — build ramps in OKLCH, never hex lerp (use culori.interpolate(oklch(a), oklch(b)) or mix(a, b, "oklch"))');
    }
    if (P5_LERP_COLOR.test(blankedJs)) {
      errors.push('Library rule (culori): p5 lerpColor interpolates in RGB space — use culori perceptual interpolation (oklch) for color ramps instead');
    }
    let nonPerceptual = NON_PERCEPTUAL_NAMED.test(blankedJs);
    if (!nonPerceptual) {
      for (const m of blankedJs.matchAll(new RegExp(NON_PERCEPTUAL_CALL.source, NON_PERCEPTUAL_CALL.flags))) {
        const argsStart = (m.index ?? 0) + m[0].length;
        if (callHasNonPerceptualSpaceArg(blankedJs, uncommentedAligned, argsStart)) {
          nonPerceptual = true;
          break;
        }
      }
    }
    if (nonPerceptual) {
      errors.push('Library rule (culori): interpolation through a non-perceptual space (rgb/srgb/hsl/hsv/hex) — route ramps through oklch/oklab/lab/lch');
    }
    return errors;
  }
  private static validateRapier(surface: string): string[] {
    if (DYNAMIC_TIMESTEP.test(surface)) {
      return ['Library rule (rapier2d): dynamic world.timestep breaks deterministic replays — use a fixed timestep (e.g. world.timestep = 1/60) and decouple frame rate with an accumulator'];
    }
    return [];
  }
  private static validateHolospot(surface: string): { errors: string[]; warnings: string[] } {
    const errors: string[] = [];
    const warnings: string[] = [];
    const holoNames = new Set(collectNames(HOLO_INSTANCE, surface));
    holoNames.add(CANONICAL_HOLO_NAME);
    const calls = (name: string, method: string): boolean =>
      new RegExp(`\\b${name}\\s*\\.\\s*${method}\\s*\\(`).test(surface);
    const appliesFoil = [...holoNames].some(n => calls(n, 'apply') || calls(n, 'card'));
    if (!appliesFoil) {
      errors.push('Library rule (holospot): the kit is imported but holo.apply(...) / holo.card(...) is never called — no object gets a foil; apply to the hero mesh, e.g. holo.apply(mesh, { material: "nebula", sizeMm: 120 })');
    }
    // (v8: 3 of 4 pieces off-centre or cropped; the one with shotCamera framed).
    const shotNames = ['shotCamera', ...[...surface.matchAll(/\bshotCamera\s+as\s+([A-Za-z_$][\w$]*)/g)].map(m => m[1])];
    const framesWithKit =
      /\.\s*shotCamera\s*\(/.test(surface) ||
      shotNames.some(n => new RegExp(`(?<![\\w$.])${n.replace(/\$/g, '\\$')}\\s*\\(`).test(surface));
    const FRAME_RECIPE = 'const obj = holo.apply(heroMesh, {...}); await obj.ready; shotCamera(camera, obj, { aspect: innerWidth / innerHeight })';
    const CARD_RECIPE = 'const cardMesh = holo.card({...}); scene.add(cardMesh); const obj = holo.get(cardMesh); await obj.ready; shotCamera(camera, obj, { aspect: innerWidth / innerHeight })';
    if (appliesFoil && !framesWithKit) {
      errors.push(`Library rule (holospot): the hero is framed by hand — import { shotCamera } from "holospot" and frame with the kit (and again on resize): ${FRAME_RECIPE}`);
    }
    if (appliesFoil && framesWithKit) {
      const holoAlt = [...holoNames].map(n => n.replace(/\$/g, '\\$')).join('|');
      const holoObjects = new Set([...surface.matchAll(
        new RegExp(`(?:\\b(?:const|let|var)\\s+)?([A-Za-z_$][\\w$]*)\\s*=\\s*(?:await\\s+)?(?:${holoAlt})\\s*\\.\\s*(?:apply|get)\\s*\\(`, 'g'),
      )].map(m => m[1]));
      const callee = `(?:\\.\\s*shotCamera|(?<![\\w$.])(?:${shotNames.map(n => n.replace(/\$/g, '\\$')).join('|')}))`;
      const framed = [...surface.matchAll(new RegExp(`${callee}\\s*\\(\\s*[^,()]+,\\s*([A-Za-z_$][\\w$.]*)`, 'g'))].map(m => m[1]);
      const ready = (n: string): boolean =>
        new RegExp(`(?:await\\s+${n.replace(/\$/g, '\\$')}\\s*\\.\\s*ready\\b|\\b${n.replace(/\$/g, '\\$')}\\s*\\.\\s*ready\\s*\\.\\s*then\\s*\\()`).test(surface);
      const cardMeshes = new Set([...surface.matchAll(
        new RegExp(`(?:\\b(?:const|let|var)\\s+)?([A-Za-z_$][\\w$]*)\\s*=\\s*(?:${holoAlt})\\s*\\.\\s*card\\s*\\(`, 'g'),
      )].map(m => m[1]));
      const bad = framed.filter(n => !holoObjects.has(n) || !ready(n));
      if (bad.length > 0) {
        const fix = cardMeshes.has(bad[0]) ? CARD_RECIPE : FRAME_RECIPE;
        errors.push(`Library rule (holospot): shotCamera(camera, ${bad[0]}) frames before the kit is ready — pass the object holo.apply/holo.get returns (holo.card returns the mesh) after awaiting its ready promise: ${fix}`);
      }
    }
    const rendererNames = new Set(collectNames(WEBGL_RENDERER_INSTANCE, surface));
    rendererNames.add(CANONICAL_RENDERER_NAME);
    const holoRenders = [...holoNames].some(n => calls(n, 'render'));
    const rendererRenders = [...rendererNames].some(n => calls(n, 'render'));
    if (holoRenders && rendererRenders) {
      errors.push('Library rule (holospot): holo.render(scene, camera) and renderer.render(...) are both called — holo.render replaces renderer.render for the frame; drop the renderer.render call');
    }
    if (IRIDESCENCE_SETTING.test(surface)) {
      warnings.push('Library rule (holospot): MeshPhysicalMaterial iridescence cannot reproduce a holographic foil — use holo.apply/holo.card materials for holo objects');
    }
    return { errors, warnings };
  }
  private static validatePhysicsBudget(
    surface: string, sitePatterns: RegExp[], engine: string,
  ): string[] {
    let sites = 0;
    for (const pattern of sitePatterns) {
      const re = new RegExp(pattern.source, pattern.flags);
      sites += (surface.match(re) || []).length;
    }
    if (sites > MAX_PHYSICS_CREATION_SITES) {
      return [`Library rule (${engine}): ${sites} body-creation call sites exceed the physics budget of ${MAX_PHYSICS_CREATION_SITES} — spawn bodies in a bounded loop instead of unrolled statements`];
    }
    return [];
  }
}
function objectLiteralKeys(surface: string, start: number, argIndex: number): string[] {
  let i = start;
  let arg = 0;
  let depth = 0;
  while (i < surface.length && arg < argIndex) {
    const ch = surface[i];
    if (ch === '\'' || ch === '"' || ch === '`') { i = skipString(surface, i); continue; }
    if (ch === '(' || ch === '[' || ch === '{') depth++;
    else if (ch === ')' || ch === ']' || ch === '}') { if (depth === 0) return []; depth--; }
    else if (ch === ',' && depth === 0) arg++;
    i++;
  }
  while (i < surface.length && /\s/.test(surface[i])) i++;
  if (surface[i] !== '{') return [];
  i++;
  const keys: string[] = [];
  let entry = '';
  depth = 0;
  const flush = () => {
    const text = entry.trim();
    entry = '';
    if (!text || text.startsWith('...')) return;
    const k = /^(?:(['"])([^'"]+)\1|([A-Za-z_$][\w$]*))\s*(?::|\(|$)/.exec(text);
    if (k) keys.push(k[2] ?? k[3]);
  };
  while (i < surface.length) {
    const ch = surface[i];
    if (ch === '\'' || ch === '"' || ch === '`') {
      const end = skipString(surface, i);
      entry += surface.slice(i, end);
      i = end;
      continue;
    }
    if (ch === '(' || ch === '[' || ch === '{') depth++;
    else if (ch === ')' || ch === ']' || ch === '}') {
      if (depth === 0) { flush(); break; }
      depth--;
    } else if (ch === ',' && depth === 0) { flush(); i++; continue; }
    entry += ch;
    i++;
  }
  return keys;
}
function skipString(src: string, start: number): number {
  const quote = src[start];
  let i = start + 1;
  while (i < src.length) {
    if (src[i] === '\\') { i += 2; continue; }
    if (src[i] === quote) return i + 1;
    i++;
  }
  return src.length;
}
