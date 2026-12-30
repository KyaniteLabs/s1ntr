import { deriveCinemaDirection, type CinemaDirection, type CinemaStyleSpec } from './CinemaStyleCatalog.js';

export interface CinemaPromptOptions {
  readonly duration?: number;
  readonly fps?: number;
  readonly width?: number;
  readonly height?: number;
  readonly style?: string;
}

export function buildCinemaDirectionCard(
  direction: CinemaDirection,
  opts: CinemaPromptOptions = {},
): string {
  const duration = opts.duration ?? 10;
  const fps = opts.fps ?? 30;
  const width = opts.width ?? 1280;
  const height = opts.height ?? 720;
  const compactOptics = Object.fromEntries(
    Object.entries(direction.optics).filter(([k, v]) => k === 'bg' || k === 'grain' || k === 'bloom' || k === 'vignette' || k === 'chroma' || (typeof v === 'number' && v !== 0 && v !== 1)),
  );
  return [
    'You are authoring a pure-code deterministic video using window.SinterCinema (already loaded before your script; zero external CDNs, NO HTML wrapper needed — output raw executable JavaScript only).',
    '',
    `DIRECTION: ${direction.styleId} (${direction.label})${direction.secondary ? ` blended with ${direction.secondary.id}` : ''} | polarity: ${direction.polarity}`,
    `SUGGESTED 5-ROLE OKLCH PALETTE (ground, primaryInk, secondaryForm, heroAccent, highlight): ${JSON.stringify(direction.palette)}`,
    `SUGGESTED CONTINUOUS OPTICS (modulate freely globally or per act): ${JSON.stringify(compactOptics)}`,
    `SUGGESTED CHOREOGRAPHY: ${direction.choreography}`,
    `RECOMMENDED OPERATORS: ${direction.recommendedCalls.join(', ')}`,
    '',
    'EXACT SinterCinema API (use these exact names — never invent APIs):',
    `const stage = SinterCinema.create({ width: ${width}, height: ${height}, fps: ${fps}, duration: ${duration}, seed: ${direction.seed}, style: '${direction.styleId}', optics: ${JSON.stringify(compactOptics)}, palette: ${JSON.stringify(direction.palette)}, bpm: ${direction.bpm} });`,
    'stage.optics({ bloom, grain, vignette, chroma, barrel, scanline, grille, jitter, trackingTear, monochrome, halftone, paper, bayer, scratches, graticule, cadenceFps, persist, tint: [r,g,b] });',
    'stage.act(id, startSec, endSec, { transition: "cut"|"iris"|"wipe"|"slit-scan"|"flash"|"whip-pan"|"dissolve", transitionDuration: 0.45, optics: { ... } }, (ctx, s) => { ... });',
    '  state `s` provides: { t, dt, frame, fps, duration, localT, p (0..1), actId, actIndex, beat, bar, beatPhase, width, height, palette, paletteTools, style, optics, rng, noise, ease, rgba, lerp, clamp, layers: { bg, mid, fg, hud }, cam, draw }',
    '  paletteTools: s.paletteTools.oklch(l, c, h) -> hex, s.paletteTools.ramp(a, b, steps) -> hex[], s.paletteTools.contrast(a, b) -> ratio',
    '  cam: s.cam.begin(ctx, { x, y, zoom, rotate, shake, gateWeave }, s.t); ... s.cam.end(ctx);',
    '  ease: linear, inQuad, outQuad, inOutCubic, outQuart, outExpo, inOutExpo, outBack, spring(p, k, d), stepped(p, steps), stagger(p, i, count, overlap), envelope(t, start, a, h, r)',
    '  noise: s.noise.fbm(x, y, oct), s.noise.ridge(x, y, oct), s.noise.curl(x, y, t), s.noise.n2(x, y)',
    '  rng: s.rng.rand(), s.rng.range(a, b), s.rng.int(a, b), s.rng.pick(arr)  (NEVER call Math.random()!)',
    '  composable general operators (pass ctx or s.layers.bg / mid / fg / hud as first arg):',
    '    - s.draw.contourLines(ctx, (u, v) => scalar, { cols, rows, levels: number | number[], colors, lineWidth, alpha })',
    '    - s.draw.fieldStreamlines(ctx, null | ((u, v, t) => [vx, vy]), { count, steps, stepLen, scale, t, seed, colors, lineWidth, alpha })',
    '    - s.draw.project3D([[x,y,z],...], { rx, ry, rz, cx, cy, fov, dist, scale }) -> [{ x, y, z, scale }]',
    '    - s.draw.wireframeSolid(ctx, "octahedron"|"icosahedron"|"torus"|"lattice"|"helix"|{vertices,edges,faces}, { rx, ry, rz, cx, cy, scale: 0.8..1.6 (unit mesh radius ~1; ≈ fov/dist px), fov, dist }, { faceFill, faceAlpha, stroke, lineWidth, vertexColor, nodeRadius })',
    '    - s.draw.layeredPlate(ctx, (c) => { /* path */ }, { shadowOffset, shadowColor, inkOffset, inkColor, fill, rimColor, lineWidth })',
    '    - s.draw.kineticType(ctx, text, x, y, { size, color, accentColor, align, progress, tracking, waveAmp, waveSpeed, t, mode: "mask-rise"|"split-stagger"|"slit-scan"|"stamp"|"telemetry"|"rule-callout" })',
    '    - s.draw.editorialGrid(ctx, { cols, rows, marginX, marginY, color, alpha, registration, ticks })',
    '    - s.draw.vernierDial(ctx, cx, cy, r, { rings, majorTicks, minorTicks, angle, needleAngle, color, accentColor, labels })',
    '    - s.draw.architecturalRelief(ctx, x, y, w, h, { steps, fill, bevelColor, stroke, shadowOffset, hatchSpacing, hatchHeight })',
    '    - s.draw.ornamentGuilloche(ctx, cx, cy, R, r, d, turns, { color, lineWidth, alpha, progress })',
    '  additional stylized draw helpers:',
    '    - s.draw.cutoutPolygon, phosphorPath, lissajous, bauhausGrid, swissTitle, blueprintDimension, crossHatch, reticle, halftoneField, scanimateRibbon, copperBars, starfield3D, perspectiveGrid',
    `stage.score(${JSON.stringify(direction.score)});`,
    '  voice types: "fm" (modRatio, modIndex), "pluck" (decay, damp), "warm-pad" (cutoff), "bell", "sub", "kick", "snare", "hat", "bass", "arp", "pad", "lead", "chimes", "tape-hum". Any voice accepts euclid: [steps, pulses, rot] or pattern: [...].',
    '',
    'MANDATORY CRAFTSMANSHIP STRUCTURE (elite, intricate — never a bare primitive):',
    '1. Start with a 4-line blueprint comment: // BLUEPRINT / // PALETTE / // LAYERS (bg, mid, fg, hud) / // ACTS (3+ named beats).',
    `2. Author EXACTLY 3 or 4 distinct acts spanning 0 to ${duration}s with real shot grammar: Act 1 wide establishing field -> Act 2 close-up/insert cut-on-action with shifted camera scale -> Act 3 clean resting typographic lockup over an uncluttered safe plate.`,
    '3. In EVERY act, populate ALL 4 depth layers: s.layers.bg (editorialGrid/contours/halftone), s.layers.mid (streamlines, architecturalRelief, hatching, guilloche), s.layers.fg (vernierDial/cutout/plate composition + eased typography with clear margin safety), and s.layers.hud (editorial chapter stamp on non-instrument briefs; reserve reticles, corner viewfinder brackets, and blueprintDimension strictly for oscilloscope/radar/blueprint/CAD briefs).',
    '3b. TYPOGRAPHY SAFE-ZONE: draw at most ONE primary swissTitle/kineticType display lockup (plus optional sub) per act, anchored left/bottom-left in an uncluttered zone — NEVER stack two separate large titles near canvas center.',
    '4. Use multi-rate eased motion: slow camera drift + beat-synced secondary pulse + staggered hero typography + fine micro-oscillation.',
    '5. Keep crisp exposure and figure-ground contrast (>= 4.5:1 between bg and primary ink) — respect the brief polarity (high-key daylight or deep nocturne).',
    '6. Include parametric stage.score(...) with Euclidean patterns and arcSwell for synchronized procedural audio.',
    '7. Output ONLY raw executable JavaScript. No markdown fences, no HTML wrapper, no prose.',
  ].join('\n');
}

export function buildCinemaApiCard(
  style: CinemaStyleSpec,
  secondary: CinemaStyleSpec | undefined,
  opts: CinemaPromptOptions = {},
): string {
  const dir = deriveCinemaDirection(`${style.id} ${style.label} ${secondary?.id ?? ''}`, { style: style.id });
  return buildCinemaDirectionCard(secondary ? { ...dir, secondary } : dir, opts);
}

export function buildCinemaPromptCard(prompt: string, opts: CinemaPromptOptions = {}): string {
  const direction = deriveCinemaDirection(prompt, { style: opts.style });
  return buildCinemaDirectionCard(direction, opts);
}
