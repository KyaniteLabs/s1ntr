/**
 * VendoredLibraries — the single index of locally-vendored capability
 * libraries (medium-lab batches 1-3, integration phase 1, #1000).
 *
 * Every wrapper draws library <script>/importmap tags from HERE so a new
 * library lands once and every domain can request it. The vendor/
 * manifest.json remains the integrity source of truth (sha256 per asset);
 * the OfflineVendored test cross-checks this index against the manifest so
 * the two cannot drift.
 *
 * Load types:
 *  - script: UMD/global build -> plain <script src="/vendor/...">, exposes a
 *    global (window.culori, window.rough, ...).
 *  - module: ESM build -> importmap entry so generator code can
 *    `import { ... } from "culori"` style-import by id.
 *  - wasm-companion: sidecar bytes fetched by their parent library; no tag.
 *
 * Unknown ids FAIL LOUD (throw) at wrap time — a typo'd library request must
 * never silently render a dead piece (guardrail doctrine).
 */
export type VendoredLibraryId =
  | 'd3' | 'culori' | 'd3-delaunay' | 'd3-contour' | 'perfect-freehand'
  | 'roughjs' | 'tonaljs' | 'matter-js' | 'paper' | 'fontkit'
  | 'd3-geo' | 'twgl' | 'rapier2d' | 'harfbuzz'
  // phase 2 (additive opt-ins; default three stays 0.160.0 for the byte-tie)
  | 'three-webgpu' | 'three-tsl' | 'three-gpu-pathtracer' | 'three-mesh-bvh' | 'xatlas-web'
  | 'holospot' | 'sinter-look' | 'sinter-flow' | 'sinter-music' | 'sinter-cinema'
  | 'thing';
export interface VendoredLibraryEntry { readonly file: string; readonly load: 'script' | 'module' | 'module-prefix'; readonly global?: string; readonly npm?: string; }
import { THING_IMPORTMAP } from './thing-importmap.generated.js';
export const VENDORED_LIBRARIES: Readonly<Record<VendoredLibraryId, VendoredLibraryEntry>> = {
  d3:                { file: '/vendor/d3/7.9.0/d3.min.js',                 load: 'script', global: 'd3' },
  culori:            { file: '/vendor/culori/4.0.2/culori.min.js',              load: 'script', global: 'culori' },
  'd3-delaunay':     { file: '/vendor/d3-delaunay/6.0.4/d3-delaunay.min.js',    load: 'script', global: 'd3' },
  'd3-contour':      { file: '/vendor/d3-contour/4.0.2/d3-contour.min.js',      load: 'script', global: 'd3' },
  'perfect-freehand':{ file: '/vendor/perfect-freehand/1.2.3/index.mjs',        load: 'module' },
  'sinter-look':     { file: '/vendor/sinter-kits/1.0.0/sinter-look.js',        load: 'script', global: 'SinterLook' },
  'sinter-flow':     { file: '/vendor/sinter-kits/1.0.0/sinter-flow.js',        load: 'script', global: 'SinterFlow' },
  'sinter-music':    { file: '/vendor/sinter-kits/1.0.0/sinter-music.js',       load: 'script', global: 'SinterMusic' },
  'sinter-cinema':   { file: '/vendor/sinter-kits/1.0.0/sinter-cinema.js',      load: 'script', global: 'SinterCinema' },
  roughjs:           { file: '/vendor/roughjs/4.6.6/rough.js',                  load: 'script', global: 'rough' },
  tonaljs:           { file: '/vendor/tonaljs/4.10.0/index.mjs',                 load: 'module' },
  'matter-js':       { file: '/vendor/matter-js/0.20.0/matter.min.js',          load: 'script', global: 'Matter' },
  paper:             { file: '/vendor/paper/0.12.18/paper-core.min.js',         load: 'script', global: 'paper' },
  fontkit:           { file: '/vendor/fontkit/2.0.4/fontkit.min.js',               load: 'script', global: 'fontkit' },
  'd3-geo':          { file: '/vendor/d3-geo/3.1.1/d3-geo.min.js',              load: 'script', global: 'd3' },
  twgl:              { file: '/vendor/twgl/7.0.0/twgl-full.js',                 load: 'script', global: 'twgl', npm: 'twgl.js' },
  rapier2d:          { file: '/vendor/rapier2d/0.20.0/rapier.mjs',              load: 'module' },
  harfbuzz:          { file: '/vendor/harfbuzz/1.6.0/harfbuzz.js',              load: 'module' },
  'three-webgpu':    { file: '/vendor/three-webgpu/0.185.1/three.webgpu.min.js',  load: 'module' },
  'three-tsl':       { file: '/vendor/three-tsl/0.185.1/three.tsl.min.js',        load: 'module' },
  'three-gpu-pathtracer': { file: '/vendor/three-gpu-pathtracer/0.0.24/index.module.js', load: 'module' },
  'three-mesh-bvh':   { file: '/vendor/three-mesh-bvh/0.9.14/index.module.js',   load: 'module' },
  'xatlas-web':       { file: '/vendor/xatlas-web/0.1.0/xatlas-web.js',            load: 'module' },
  'holospot':         { file: '/vendor/holospot/0.1.0/dist/holo.js',                    load: 'module' },
  thing:              { file: '/vendor/thi.ng/',                                  load: 'module-prefix' },
};
const IMPORTMAP_REMAPS: Readonly<Partial<Record<VendoredLibraryId, Record<string, string>>>> = { 'three-webgpu': { three: '/vendor/three-webgpu/0.185.1/three.module.min.js', 'three/webgpu': '/vendor/three-webgpu/0.185.1/three.webgpu.min.js', 'three/tsl': '/vendor/three-tsl/0.185.1/three.tsl.min.js', }, 'three-tsl': { 'three/webgpu': '/vendor/three-webgpu/0.185.1/three.webgpu.min.js' }, holospot: { three: '/vendor/three-webgpu/0.185.1/three.module.min.js' }, };
export function assertVendoredLibraries(libs: readonly string[]): void {
  for (const id of libs) {
    if (!Object.hasOwn(VENDORED_LIBRARIES, id)) {
      throw new Error(
        `Unknown vendored library "${id}". Known: ${Object.keys(VENDORED_LIBRARIES).join(', ')}. ` +
        'Library requests that miss the index must fail at wrap time, not render silently.',
      );
    }
  }
}
export interface LibraryInclude { readonly scriptTags: string; readonly importmapEntries: Record<string, string>; readonly remappedKeys: readonly string[]; }
export const LIBRARY_CSP_GRANTS: Readonly<Partial<Record<VendoredLibraryId, Readonly<Record<string, readonly string[]>>>>> = { 'holospot': { 'connect-src': ["'self'"], 'worker-src': ['blob:', "'self'"] }, };
export interface CspDirective { name: string; readonly nameLower: string; readonly tokens: string[]; }
export interface CspPolicy {
  readonly leadingWhitespace: string;
  readonly hasTrailingSemicolon: boolean;
  appended: boolean;
  readonly directives: CspDirective[];
}
export function parseCspPolicies(csp: string): CspPolicy[] {
  return csp.split(',').map((rawPolicy, idx) => {
    const leadingWhitespace = idx === 0 ? (rawPolicy.match(/^\s*/)?.[0] ?? '') : '';
    const hasTrailingSemicolon = /;\s*$/.test(rawPolicy);
    const seen = new Set<string>();
    const directives: CspDirective[] = [];
    for (const part of rawPolicy.split(';')) {
      const trimmed = part.trim();
      if (!trimmed) continue;
      const pieces = trimmed.split(/\s+/).filter(Boolean);
      const name = pieces[0]!;
      const nameLower = name.toLowerCase();
      if (seen.has(nameLower)) continue;
      seen.add(nameLower);
      directives.push({ name, nameLower, tokens: pieces.slice(1) });
    }
    return { leadingWhitespace, hasTrailingSemicolon, appended: false, directives };
  });
}
export function serializeCspPolicies(policies: readonly CspPolicy[]): string {
  return policies
    .map((policy, idx) => {
      const body = policy.directives
        .map((d) => (d.tokens.length > 0 ? `${d.name} ${d.tokens.join(' ')}` : d.name))
        .join('; ');
      if (!body) return '';
      const suffix = policy.hasTrailingSemicolon || policy.appended ? ';' : '';
      const prefix = idx === 0 ? policy.leadingWhitespace : '';
      return `${prefix}${body}${suffix}`;
    })
    .join(', ');
}
export function mergeCspTokens(existing: readonly string[], additions: readonly string[]): string[] {
  const merged = existing.filter((t) => t && t.toLowerCase() !== "'none'");
  for (const tok of additions) {
    if (!merged.some((t) => t.toLowerCase() === tok.toLowerCase())) merged.push(tok);
  }
  return merged;
}
const CSP_FALLBACK_CHAINS: Readonly<Record<string, readonly string[]>> = {
  'connect-src': ['default-src'],
  'worker-src': ['child-src', 'script-src', 'default-src'],
};
export function widenCspForLibraries(csp: string, libs: readonly string[]): string {
  const policies = parseCspPolicies(csp);
  let mutated = false;
  for (const id of libs) {
    const grants = LIBRARY_CSP_GRANTS[id as VendoredLibraryId];
    if (!grants) continue;
    for (const policy of policies) {
      const { directives } = policy;
      for (const [directive, sources] of Object.entries(grants)) {
        const lower = directive.toLowerCase();
        const existing = directives.find((d) => d.nameLower === lower);
        if (!existing) {
          const chain = CSP_FALLBACK_CHAINS[lower] ?? ['default-src'];
          const fallback = chain
            .map((name) => directives.find((d) => d.nameLower === name))
            .find((d) => d !== undefined);
          if (!fallback) continue;
          const nextTokens = mergeCspTokens(fallback.tokens, sources);
          const alreadyAllowed = !fallback.tokens.some((t) => t.toLowerCase() === "'none'")
            && sources.every((s) => fallback.tokens.some((t) => t.toLowerCase() === s.toLowerCase()));
          if (alreadyAllowed) continue;
          directives.push({ name: directive, nameLower: lower, tokens: nextTokens });
          policy.appended = true;
          mutated = true;
          continue;
        }
        const nextTokens = mergeCspTokens(existing.tokens, sources);
        if (nextTokens.length !== existing.tokens.length || nextTokens.some((t, idx) => t !== existing.tokens[idx])) {
          existing.name = existing.nameLower;
          existing.tokens.splice(0, existing.tokens.length, ...nextTokens);
          mutated = true;
        }
      }
    }
  }
  const hasDuplicates = policies.some((policy, pIdx) => {
    const rawCount = (csp.split(',')[pIdx] ?? '').split(';').map((s) => s.trim()).filter(Boolean).length;
    return rawCount !== policy.directives.length;
  });
  return mutated || hasDuplicates ? serializeCspPolicies(policies) : csp;
}
export function libraryIncludes(libs: readonly string[]): LibraryInclude {
  assertVendoredLibraries(libs);
  const scriptTags = libs .map((id) => VENDORED_LIBRARIES[id as VendoredLibraryId]) .filter((e) => e.load === 'script')
    .map((e) => `<script src="${e.file}"></script>`)
    .join('\n    ');
  const importmapEntries: Record<string, string> = {};
  const remappedKeys = new Set<string>();
  for (const id of libs) {
    const e = VENDORED_LIBRARIES[id as VendoredLibraryId];
    if (e.load === 'module') importmapEntries[id] = e.file;
    if (e.load === 'module-prefix') Object.assign(importmapEntries, THING_IMPORTMAP);
    const remap = IMPORTMAP_REMAPS[id as VendoredLibraryId];
    if (remap) for (const [k, v] of Object.entries(remap)) { importmapEntries[k] = v; remappedKeys.add(k); }
  }
  return { scriptTags, importmapEntries, remappedKeys: [...remappedKeys] };
}
