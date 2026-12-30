export interface MetaDomainDescriptor { name: string; runtime: string; libraries: string[]; renderTarget: string; notes: string; }
const DESCRIPTOR_OPEN = '<!--SINTER-META-DESCRIPTOR';
const DESCRIPTOR_CLOSE = '-->';
export function parseMetaDescriptor(html: string): MetaDomainDescriptor | null {
  const open = html.indexOf(DESCRIPTOR_OPEN);
  if (open === -1) return null;
  const close = html.indexOf(DESCRIPTOR_CLOSE, open + DESCRIPTOR_OPEN.length);
  if (close === -1) return null;
  let parsed: unknown;
  try {
    parsed = JSON.parse(html.slice(open + DESCRIPTOR_OPEN.length, close).trim());
  } catch { return null; }
  if (!parsed || typeof parsed !== 'object') return null;
  const obj = parsed as Record<string, unknown>;
  const text = (v: unknown): string => (typeof v === 'string' ? v.trim() : '');
  const name = text(obj.name);
  const runtime = text(obj.runtime);
  const renderTarget = text(obj.renderTarget);
  const libraries = Array.isArray(obj.libraries) ? obj.libraries.filter((l): l is string => typeof l === 'string').map((l) => l.trim()).filter(Boolean) : [];
  if (!name || !runtime || !renderTarget) return null;
  return { name, runtime, libraries, renderTarget, notes: text(obj.notes) };
}
export const META_DESCRIPTOR_CONTRACT =
  `Begin the document with one single-line comment, exactly: ${DESCRIPTOR_OPEN} `
  + '{"name":"<short-kebab-slug>","runtime":"<canvas|svg|webgl|audio|dom|...>","libraries":["<library names, or empty>"],'
  + '"renderTarget":"<#mount-id or canvas/svg>","notes":"<one line: the technique>"}-->'
  + ' then <!DOCTYPE html> and the page.';
export const MEDIUM_SCHEMA = 'sinter.medium' as const;
export const MEDIUM_FILENAME = 'medium.json';
export type MediumDecisionSource = | 'forced' | 'prompt-cue' | 'planner' | 'default';
export interface MediumDecision { readonly source: MediumDecisionSource; readonly reason: string; }
export interface MediumLayerSummary { readonly id: string; readonly domain: string; readonly role: string; readonly why?: string; }
export interface MediumRecord {
  readonly schema: typeof MEDIUM_SCHEMA;
  readonly schemaVersion: '1.0';
  readonly made_with: string;
  readonly medium_line: string;
  readonly domain: string;
  readonly kind: 'single' | 'layered';
  readonly decision: MediumDecision;
  readonly libraries: readonly string[];
  readonly renderTarget: string;
  readonly descriptor?: MetaDomainDescriptor;
  readonly layers?: readonly MediumLayerSummary[];
}
const DOMAIN_LABEL: Record<string, string> = { p5: 'p5.js sketch', three: 'three.js scene', glsl: 'GLSL shader', shader: 'GLSL shader', hydra: 'hydra feedback synth', svg: 'SVG drawing', html: 'HTML/CSS page', dataviz: 'D3 data visualization', kinetic: 'kinetic typography', ascii: 'ASCII render', textgen: 'generated text', strudel: 'strudel live-coded music', tone: 'Tone.js sound piece', music: 'generated music', blender: 'Blender render', nbe: 'neural-field fluid render', cinema: 'code-cinema video', freeform: 'freeform medium', custom: 'freeform medium', };
const LIBRARY_PROBES: ReadonlyArray<readonly [string, RegExp]> = [
  ['SinterCinema', /\bSinterCinema\.|\/vendor\/sinter-kits\/1\.0\.0\/sinter-cinema\.js\b/],
  ['p5.js', /\bp5(?:\.min)?\.js\b|\/vendor\/p5\/|new\s+p5\s*\(|function\s+setup\s*\(/],
  ['three.js', /\bTHREE\.|from\s+['"]three['"]|\/vendor\/three\//],
  ['Tone.js', /\bTone\.(?:Transport|Synth|start|Oscillator|Player)|\/vendor\/tone\//],
  ['hydra', /\bhydra-synth\b|\/vendor\/hydra\/|\bnew\s+Hydra\s*\(/],
  ['strudel', /@strudel|\/vendor\/strudel\/|\bstrudel\b/],
  ['d3', /\bd3\.(?:select|scale|svg|geo|forceSimulation)|\/vendor\/d3\//],
  ['gsap', /\bgsap\.(?:to|from|timeline)|\/vendor\/gsap\//],
  ['WebGL/GLSL', /gl_FragColor|fragColor|getContext\(\s*['"]webgl2?['"]/],
];
export function detectLibraries(source: string): string[] {
  const found: string[] = [];
  for (const [name, pattern] of LIBRARY_PROBES) if (pattern.test(source)) found.push(name);
  return found;
}
function detectRenderTarget(domain: string, source: string): string {
  if (/<canvas\b|createCanvas\(|getContext\(|\bSinterCinema\.create\s*\(/.test(source)) return 'canvas';
  if (/<svg\b/i.test(source)) return 'svg';
  if (domain === 'tone' || domain === 'strudel' || domain === 'music') return 'audio';
  if (domain === 'blender') return 'png still';
  return 'dom';
}
function sentence(value: string): string {
  const trimmed = value.trim().replace(/\s+/g, ' ');
  return /[.!?]$/.test(trimmed) ? trimmed : `${trimmed}.`;
}
export interface DescribeMediumInput {
  readonly domain: string;
  readonly source: string;
  readonly decision: MediumDecision;
  readonly layers?: readonly MediumLayerSummary[];
  readonly libraries?: readonly string[];
  readonly renderTarget?: string;
}
export function describeMedium(input: DescribeMediumInput): MediumRecord {
  const domain = input.domain.toLowerCase();
  const hybrid = (input.layers?.length ?? 0) > 1;
  const isFreeform = domain === 'freeform' || domain === 'custom' || domain === 'meta';
  const descriptor = isFreeform ? parseMetaDescriptor(input.source) ?? undefined : undefined;
  const libraries = input.libraries
    ? [...input.libraries]
    : descriptor && descriptor.libraries.length > 0 ? [...descriptor.libraries] : detectLibraries(input.source);
  const renderTarget = input.renderTarget ?? (descriptor?.renderTarget || detectRenderTarget(domain, input.source));
  let build: string;
  if (hybrid) {
    const parts = input.layers!.map((layer) => `${layer.domain} ${layer.role}`);
    build = `layered piece of ${parts.join(' + ')}`;
  } else if (descriptor) {
    build = `freeform medium "${descriptor.name}" (${descriptor.runtime})`;
  } else if (isFreeform) { build = 'freeform medium (no descriptor was embedded in the artifact)'; } else {
    build = DOMAIN_LABEL[domain] ?? `${domain} piece`;
  }
  const via = libraries.length > 0 ? `, using ${libraries.join(', ')}` : '';
  const note = descriptor?.notes ? ` Technique: ${sentence(descriptor.notes)}` : '';
  const medium_line = `S1NTR built a ${build}${via}, rendering to ${renderTarget}. `
    + `Why: ${sentence(input.decision.reason)}${note}`;
  return Object.freeze({
    schema: MEDIUM_SCHEMA,
    schemaVersion: '1.0' as const,
    made_with: medium_line,
    medium_line,
    domain,
    kind: hybrid ? 'layered' as const : 'single' as const,
    decision: input.decision,
    libraries,
    renderTarget,
    ...(descriptor ? { descriptor } : {}),
    ...(input.layers ? { layers: input.layers } : {}),
  });
}
export function decideGenerateMedium(input: { readonly domain: string; readonly forced: boolean; readonly detected: string | undefined; }): MediumDecision {
  if (input.forced) {
    return { source: 'forced', reason: `the operator asked for ${input.domain} with --domain` };
  }
  if (input.detected) {
    return { source: 'prompt-cue', reason: `the prompt's wording pointed to ${input.detected}` };
  }
  return {
    source: 'default',
    reason: `the prompt named no medium and no planner was asked, so S1NTR fell back to ${input.domain}`
      + ' (set SINTER_LAYERED=1 to let S1NTR choose the medium and layers)',
  };
}
export function readMediumRecord(raw: unknown): { made_with: string; kind: 'single' | 'layered' } {
  const r = (raw ?? {}) as { made_with?: unknown; medium_line?: unknown; kind?: unknown };
  const text = typeof r.made_with === 'string' ? r.made_with : typeof r.medium_line === 'string' ? r.medium_line : '';
  if (!text) throw new Error('medium.json has neither made_with nor medium_line');
  return { made_with: text, kind: r.kind === 'layered' || r.kind === 'hybrid' ? 'layered' : 'single' };
}
