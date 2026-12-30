export const DOMAIN_CHECKLISTS: Readonly<Record<string, readonly string[]>> = Object.freeze({
  p5: ['define BOTH setup() and draw()', 'reference p5 globals (createCanvas, background, ...) — no DOM-only code', 'close every brace and paren',],
  three: [ 'reference THREE.* or import from "three" (exactly ONE THREE import)', 'create scene, camera, renderer; call renderer.render', 'an animation loop (requestAnimationFrame or setAnimationLoop)', 'every light intensity <= 3.0 (key 0.8-2.0, ambient 0.25-0.6) with renderer.toneMapping = THREE.ACESFilmicToneMapping', 'scene background / clear color is a deep mid-tone (e.g. 0x2a3a4e or lighter), never near-black', ],
  glsl: ['one complete fragment shader with void main()', 'declare precision (mediump/highp float)', 'type every uniform (vec2/vec3/float/mat)', 'no setup()/draw() — this is raw GLSL',],
  strudel: ['use strudel patterns (s("..."), note(), stack(), bpm())', 'do NOT prefix with $: (that is hydra notation)',],
  hydra: ['use hydra sources (osc/src/noise/shape/solid/voronoi/gradient)', 'end the chain with .out()', 'no $: prefix',],
  tone: ['use the global Tone.* (already loaded) — no import statements', 'connect synths to destination', 'schedule with Tone.now()/transport, not setInterval',],
  html: ['balance every tag you open (the validator checks closing tags)', 'NO inline on*= handlers, NO javascript: URLs', 'no node:/fs/child_process imports — browser only',],
  dataviz: ['MUST load D3.js (script tag or import) — a dataviz piece without D3 fails validation', 'balance all tags; browser-only imports',],
  freeform: ['MUST include a render mount (the element your composition attaches to)', 'balance all tags',],
  custom: ['MUST include a render mount (the element your composition attaches to)', 'balance all tags',],
  hyperframes: ['window.__timelines structure with clip classes', 'gsap timeline/from/to calls',],
  svg: ['root element must be <svg>', 'well-formed XML',],
  kinetic: ['motion-driven animation (animate transforms over time)', 'an explicit loop or animation driver',],
  ascii: ['plain ASCII art block (no code execution expected)'],
  music: ['either strudel or hydra idioms (see those checklists)'],
  textgen: [ 'return RAW TEXT (the text itself is the artwork) — NOT an HTML document', 'at least 3 non-empty lines', 'substantial output — a receipt under the minimum size fails validation', 'vary the line lengths — fewer than 3 distinct lengths among non-empty lines is rejected as a non-generative receipt', ],
  blender: [ 'a raw Python script that imports bpy (no HTML, no markdown fences)', 'no network, subprocess, shell, os file access or exec/eval — those constructs are rejected before Blender runs', 'build objects, a light and a camera, and set bpy.context.scene.camera', 'never call bpy.ops.render or set the output path: the host renders one capped still', ],  revideo: [
    'one Revideo scene source file (TSX): export default makeScene2D("SceneName", function* (view) { ... }) — no HTML, no markdown fences',
    'import only from @revideo/2d and @revideo/core; @revideo/react, Remotion, React.FC, useCurrentFrame, p5 setup()/draw() are rejected',
    'nothing external: no fetch, no URL images or video, no staticFile, no Audio/Video nodes — the render is offline',
    'the scene must animate (yield* on node signals) and end: total length between 4 and 20 seconds',
  ],
  datamosh: [ 'one JSON datamosh plan naming footage clips from the library — every segment clip id must exist in the library', 'segments use codec operations (I-frame strip, P-frame hold/bloom/smear) — no raw HTML or JS program', ],
  cinema: [
    'raw executable JavaScript only — no HTML wrapper, no markdown fences, zero external URLs or CDNs',
    'call SinterCinema.create({ width, height, fps, duration, seed, style, optics, palette, bpm }) using continuous optics or an explicit era seed',
    'define at least 3 stage.act(id, start, end, { transition, optics? }, (ctx, s) => ...) scenes populating s.layers.bg, s.layers.mid, s.layers.fg, and s.layers.hud with composable operators (contourLines, fieldStreamlines, wireframeSolid, layeredPlate, kineticType, or s.draw.* helpers)',
    'deterministic math only: use s.rng.* and s.noise.* — never Math.random(), fetch, WebSocket, or XMLHttpRequest',
    'call stage.score({...}) for synchronized procedural WAV audio (supports euclid, fm, pluck, warm-pad, bell, sub, arcSwell)',
  ],
  nbe: [ 'one JSON object of nbe engine settings and nothing else — no HTML, no code, no markdown', 'palette is 3-6 hex colours darkest first, deliberately chosen for the brief; numeric fields stay inside the stated ranges', 'layout, emitters, fieldScale, flow and swirl are chosen so this brief looks different from a generic default', 'reason is one sentence saying why these settings fit the brief', ],
});
export const HOLOSPOT_THREE_CHECKLIST: readonly string[] = Object.freeze([
  'import * as THREE from "three" and { Holo } from "holospot" (exactly ONE THREE import); import only names holospot really exports (Holo, shotCamera, shotRotation, ...) — there is NO `studio` export',
  'create scene, camera, renderer and ONE `new Holo(renderer, { background })`; call holo.render(scene, camera) every frame (setAnimationLoop) and never renderer.render',
  'no three.js lights — they do nothing to holo objects; light with holo.setScene({"studio.preset": "studio"})',
  'background is set on the kit: new Holo(renderer, { background: "black" }) (black by default); no scene.background / setClearColor',
  'one hero object, put through holo.apply or holo.card, with slow continuous motion (rotation, sway or orbit) so the foil colour plays',
]);
const HOLOSPOT_REQUEST = /\bholospot\b/i;
export function validatorChecklistBlock(domain: string, request?: string): string {
  const holo = domain === 'three' && request !== undefined && HOLOSPOT_REQUEST.test(request);
  const rules = holo ? HOLOSPOT_THREE_CHECKLIST : DOMAIN_CHECKLISTS[domain === 'shader' ? 'glsl' : domain];
  if (!rules || rules.length === 0) return '';
  const lines = rules.map((rule, i) => `${i + 1}. ${rule}`).join('\n');
  return `REQUIRED BUILD RULES — a machine validator checks your code and ANY single failed rule rejects the whole piece:\n${lines}`;
}
export function buildRepairUserPrompt(
  originalUserPrompt: string, failedCode: string, errors: readonly string[],
): string {
  const checks = errors.map((e, i) => `${i + 1}. ${e}`).join('\n');
  return `${originalUserPrompt}

---
YOUR PREVIOUS CODE FAILED MACHINE VALIDATION. The exact failing checks:
${checks}

Your previous code (tail, for reference):
${failedCode.slice(-2500)}

Reply in EXACTLY this format:
ROOT CAUSE: one sentence per failing check above, naming the actual defect in your previous code.
CORRECTED CODE: the complete corrected code — same domain contract, every build rule satisfied, no prose before or after.`;
}
