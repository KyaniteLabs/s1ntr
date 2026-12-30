import { existsSync, readFileSync, realpathSync, statSync } from 'node:fs';
import { join, resolve, sep } from 'node:path';
import { GeneratorHarnessTools } from './GeneratorHarnessTools.js';
const TEACHING_CACHE_MAX_ENTRIES = 64;
const teachingCache = new Map<string, string>();
function fileStamp(filePath: string): string | null {
  try {
    const st = statSync(filePath, { throwIfNoEntry: false });
    if (!st) return 'missing';
    return `${st.mtimeMs}:${st.size}`;
  } catch { return null; }
}
export const CANONICAL_DOMAIN_IDIOMS: Readonly<Record<string, readonly string[]>> = {
  p5: [
    'Use deterministic noiseSeed()/randomSeed() before generating flow fields, particle systems, or cellular automata.',
    'Bound particle arrays with explicit lifecycle decay and wrap/reset rules so frames stay responsive.',
    'Double-buffer cellular automata grids before mutating cells for the next step.',
    'Layer Macro silhouette, Meso structural rhythm, and Micro detail (grain, filaments, edge echoes, or SinterFlow.curl particles) rather than bare primitives.',
  ],
  canvas2d: [
    'Fill the primary composition across 15% to 80% of the canvas with strong foreground contrast against the background.',
    'Keep arc radii non-negative via Math.max(0, r) and render synchronously on load before any optional animation loop.',
  ],
  glsl: [
    'Declare WebGL1 precision mediump float and every uniform (u_resolution, u_time, u_mouse) explicitly.',
    'Keep shader compilation error-free with explicit canvas size and preserveDrawingBuffer enabled when capturing.',
    'Reuse #include <sinter/noise>, <sinter/warp>, <sinter/palette>, <sinter/sdf>, or <sinter/crt> chunks for richer layered SDF + domain-warped optics.',
  ],
  three: [
    'Use ACESFilmicToneMapping (exposure 1.0-1.25), key+rim+ambient fill lighting, and compose primary hero + secondary orbiting/architectural forms + floor detail.',
  ],
  kinetic: [
    'Ship a completely self-contained HTML page with zero external CDN requests and zero runtime console errors.',
    'Ensure primary typography renders visibly on frame one inside a centered safe margin, paired with secondary rules/stamps/staggered cadences.',
  ],
  svg: [
    'Use xmlns="http://www.w3.org/2000/svg" and an explicit positive viewBox with thick readable die-cut margins.',
    'Group background, structural mid-layer, hero focal mark, and fine micro-accents into named <g> layers.',
  ],
  cinema: [
    'Start with // BLUEPRINT / // PALETTE / // LAYERS / // ACTS, call SinterCinema.create({ width, height, fps, duration, seed, style: "custom", optics: {...}, palette, bpm }), define 3+ stage.act(...) beats with non-cut transitions, and call stage.score(...).',
    'Draw across s.layers.bg (s.draw.editorialGrid, contourLines, halftoneField), s.layers.mid (s.draw.fieldStreamlines, architecturalRelief, ornamentGuilloche, crossHatch), s.layers.fg (s.draw.vernierDial, cutoutPolygon, layeredPlate + ONE high-contrast swissTitle in a dedicated clear zone), and s.layers.hud (compact folio stamp only — reserve reticles and blueprintDimension strictly for oscilloscope/radar/CAD briefs).',
    'Never call Math.random() — always use state.rng and state.noise for bit-exact deterministic frame stepping.',
  ],
  html: [
    'Build a self-contained creative web artwork with CSS custom properties, layered SVG/Canvas/DOM depth, and smooth pointer or keyframe choreography.',
    'Never default to corporate SaaS landing pages, pricing tables, or admin dashboards.',
  ],
  dataviz: [
    'Use D3 scales, axes, legends, annotations, and eased enter transitions inside a responsive viewBox SVG backed by realistic structured data.',
    'Never use d3.random() or d3.seedrandom(); use d3.randomLcg(seed) or deterministic math.',
  ],
  nbe: [
    'Return one JSON object of nbe engine settings plus an optional pure-math fieldLaw "[dvx, dvy]" over (nx, ny, t, r, theta, dens, Math.*).',
    'Prefer high-contrast OKLab palette ramps and layouts like phyllotaxis, lissajous, dipole, lattice, or ring.',
  ],
  blender: [
    'Start with import bpy, build procedural geometry with bevel/subsurf/array modifiers, assign Principled BSDF materials, and light with key+fill+rim.',
    'Never call bpy.ops.render directly; frame the camera onto the subject.',
  ],
  strudel: [
    'Use plain ASCII only, set tempo with setcpm(bpm/4), and return ONE bare stack(...) expression with NO .out() and NO $: inside stack(...).',
  ],
  tone: [
    'Route all voices through new Tone.Limiter(-1).toDestination(), set Tone.Transport.bpm.value explicitly, and call .start(0) on every sequence before Tone.Transport.start().',
  ],
};
export function buildDomainTeaching(domain: string): string {
  const key = domain.toLowerCase();
  const cwd = process.cwd();
  const hintsPath = join(cwd, '.omx', 'atelier', 'lessons', 'hints.json');
  const trackerPath = join(cwd, '.omx', 'atelier', 'best-per-domain.json');
  const hintsStamp = fileStamp(hintsPath);
  const trackerStamp = fileStamp(trackerPath);
  const cacheKey = hintsStamp !== null && trackerStamp !== null
    ? `${key}\0${cwd}\0${hintsStamp}\0${trackerStamp}`
    : null;
  if (cacheKey !== null) {
    const cached = teachingCache.get(cacheKey);
    if (cached !== undefined) {
      teachingCache.delete(cacheKey);
      teachingCache.set(cacheKey, cached);
      return cached;
    }
  }
  const parts: string[] = [];
  const idioms = CANONICAL_DOMAIN_IDIOMS[key];
  if (idioms && idioms.length > 0) {
    parts.push(`Domain idioms:\n${idioms.map(h => `- ${h}`).join('\n')}`);
  }
  try {
    const tools = new GeneratorHarnessTools({ seededRandom: () => 0.42 });
    const ctx = tools.prepare(key);
    const allHints = typeof (tools as { allHardeningHintsForDomain?: (d: string) => string[] }).allHardeningHintsForDomain === 'function'
      ? (tools as { allHardeningHintsForDomain: (d: string) => string[] }).allHardeningHintsForDomain(key)
      : ctx.hardeningHints;
    if (allHints.length > 0) {
      parts.push(`Rules you MUST follow:\n${allHints.map(h => `- ${h}`).join('\n')}`);
    }
    if (ctx.skeletonHint) {
      parts.push(`Skeleton hint:\n${ctx.skeletonHint}`);
    }
    if (ctx.sampledApis.length > 0) {
      parts.push(`Domain APIs to use when relevant: ${ctx.sampledApis.join(', ')}`);
    }
  } catch (error) {
    console.warn(`[teaching] lesson reader failed for ${key}: ${error instanceof Error ? error.message : String(error)}`);
  }
  if (trackerStamp !== 'missing' && existsSync(trackerPath)) {
    try {
      const tracker = JSON.parse(readFileSync(trackerPath, 'utf8')) as Record<string, { dir?: string; mean?: number; scoreScale?: number }>;
      const best = tracker[key];
      if (best?.dir && best.mean && best.mean >= 2.5) {
        const cwdReal = realpathSync(cwd);
        const srcPath = resolve(cwd, best.dir, 'source.txt');
        if (existsSync(srcPath)) {
          const srcReal = realpathSync(srcPath);
          if (srcReal.startsWith(cwdReal + sep)) {
            const anchor = readFileSync(srcReal, 'utf8').slice(0, 3500);
            const scale = best.scoreScale === 5 || best.scoreScale === 10
              ? `/${best.scoreScale}` : ' (scale unrecorded)';
            parts.push(`EXEMPLAR (our best ${domain} work, recorded mean quality ${best.mean.toFixed(2)}${scale} — match or exceed its craft, do not copy it):\n${anchor}`);
          }
        }
      }
    } catch (error) {
      console.warn(`[teaching] exemplar tracker ${trackerPath} is invalid and was skipped: ${error instanceof Error ? error.message : String(error)}`);
    }
  }
  const result = parts.join('\n\n');
  if (cacheKey !== null) {
    if (teachingCache.has(cacheKey)) teachingCache.delete(cacheKey);
    teachingCache.set(cacheKey, result);
    if (teachingCache.size > TEACHING_CACHE_MAX_ENTRIES) {
      const oldest = teachingCache.keys().next().value;
      if (oldest !== undefined) teachingCache.delete(oldest);
    }
  }
  return result;
}
