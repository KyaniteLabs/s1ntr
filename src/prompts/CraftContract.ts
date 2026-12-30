export const CRAFT_CONTRACT = `<craft_contract>
This work must reach exhibition grade, not merely run. Hard requirements:
- COMPOSITION: one dominant focal point or a deliberately structured field — never uniform scatter. Use asymmetry, grouping, or leading lines to direct the eye, and keep the primary subject completely in frame with level, intentional margins (no accidental edge clipping).
- DEPTH: at least two distinct spatial layers (foreground/background) expressed through scale, overlap, blur, or clear figure-ground value separation.
- THREE-SCALE INTRICACY (MACRO / MESO / MICRO): (1) Macro dominant silhouette & value anchor, (2) Meso rhythmic subdivisions, counter-forms, or structural ribs, and (3) Micro craftsmanship (surface grain, fine ticks/callouts, filaments, rim highlights, or layered edge articulation) — never a bare primitive on a flat ground.
- LIGHT & VALUE: crisp, balanced exposure with a designed value structure — deep dark anchors, legible midtones, and clean reserved highlights. Contrast is a tool, not an accident; avoid both underexposed dark gloom and uniform brightness. Avoid reflexive pure-black #000 / #000000 backgrounds unless the prompt asks for night, space, or noir.
- PALETTE: at most 3 related hues plus 1 accent, with a clear dominance hierarchy and clean color contrast (never average opposing hues into muddy grey or olive). Name the palette in a comment before using it.
- MOTION (if animated): multi-rate phased, eased movement with rhythm and rest (primary sweep + secondary counterpoint + micro cadence) — no constant-velocity drift, no uniform global pulsing.
- NEGATIVE SPACE: leave deliberate emptiness; crowding every region reads as noise.
- FINISH: one refinement detail a viewer discovers late (a texture, a secondary motion, an echo of the focal form) so surfaces and edges feel complete.
The bar: a curator would hang this. Competent-but-flat or underexposed murk is a failure.
</craft_contract>`;
export const CRAFT_CONTRACT_COMPACT = `<craft_contract>
Exhibition grade required:
- One focal point, complete in-frame composition (no edge clipping or uniform scatter).
- Two depth layers with clear figure-ground value separation.
- Three spatial scales: Macro silhouette + Meso secondary structure + Micro grain/ticks/rim detail (never a bare shape on a flat ground).
- Crisp, balanced exposure: dark anchors, legible midtones, clean highlights (no dark gloom, muddy blends, or #000 unless night/space/noir).
- Max 3 clean hues + 1 accent; multi-rate eased motion.
</craft_contract>`;
export const SVG_CRAFT_CONTRACT = `<craft_contract domain="svg">
Exhibition-grade SVG, delivered as a raw <svg>...</svg> document only.
- ROOT: output must start with <svg and end with </svg>. No markdown fences, no prose, no HTML wrappers, no text outside the root element.
- MULTI-SCALE VECTOR CRAFT: organize background, meso structural ribs/subdivisions, focal silhouette, and micro accents into named <g> layers with deliberate defs gradients/filters. On poster, illustration, and generative-art briefs (unless transparent background is requested), fill 100% of the viewBox edge-to-edge with an intentional ground plane — never float a small centered rounded card inside wasted gray margins. Keep text in clear dedicated zones with zero shape/pivot-dot intersection. Close the </svg> tag cleanly; if a complex detail threatens token truncation, trim repetitions before dropping the root closing tag.
- COMPOSITION: one dominant focal point or a deliberately structured field; use asymmetry, grouping, or leading lines, with the complete subject cleanly inside the viewBox and balanced margins.
- DEPTH: at least two distinct spatial layers (foreground/background) via scale, overlap, or clear figure-ground value separation.
- VALUE PLAN: ground / primary / accent with roles; the mark reads in silhouette at 16 px and in 1 colour.
- PALETTE: at most 3 related hues plus 1 accent with clean color separation (never muddy low-contrast fills). Put any palette note in an XML comment inside <defs>.
- MOTION (if animated): eased, purposeful movement with rhythm and rest.
- NEGATIVE SPACE: leave deliberate emptiness.
- FINISH: one small refinement a viewer notices on second look.
The bar: a curator would hang this. A complete simple SVG beats an unfinished detailed one.
</craft_contract>`;
export const SVG_CRAFT_CONTRACT_COMPACT = `<craft_contract domain="svg">
Raw <svg>...</svg> document only — no fences, no prose, no text outside the root.
Keep it compact (8-14 visible elements) and always close </svg>.
Exhibition grade:
- One focal point, complete in-frame viewBox composition.
- Two depth layers with clear figure-ground value separation.
- Crisp exposure: dark anchors, legible midtones, clean highlights (no muddy fills).
- Max 3 clean hues + 1 accent; palette note (if any) inside <defs>.
- If animated: eased motion.
</craft_contract>`;
export const HYDRA_CRAFT_CONTRACT = `<craft_contract domain="hydra">
Exhibition-grade Hydra live-coding patch, delivered as a raw executable Hydra chain.
- ROOT FORMAT: output ONLY raw Hydra code. No markdown fences, no prose, no comments explaining the code, no JSON, no "Here is..." preambles. End every rendered chain with .out(o0) and a trailing render(o0); so the headless preview shows a full-frame image. The visual MUST fill the entire output frame — no letterboxing, no upper-left-only paint, no majority-black empty field (BEAUTY-LETTERBOX class). Prefer full-screen geometry (e.g. noise/osc covering canvas) before subtle motifs.
- NEVER use Math.* — the validator's substring check rejects any code containing .sin(, .cos(, .tan(, .sqrt(, .abs(, .pow(, .saturation(, .feedback(, .kaleidoscope(, .colorShift(, .post(, .screen(, or .output(, and that includes Math.sin(, Math.cos(, Math.tan(, Math.abs(, Math.sqrt(, Math.pow( inside arrow functions. Don't reach for math at all — Hydra is time-driven through its own transform args.
- NEVER chain source or math methods: no .sin(, .cos(, .tan(, .sqrt(, .abs(, .pow(, .osc(, .noise(, .shape(, .voronoi(, .gradient(, or .solid( as a chained method (use .add(osc(...)), .blend(noise(...)), .modulate(osc(...)) or a fresh top-level chain instead).
- ARGUMENT TYPES: only .add, .sub, .layer, .blend, .mult, .diff, .mask and the .modulate* family take a source, and only as argument 1; never call them empty or with just a number (.add(), .blend(0.5)). Every other argument takes a number, an array, or () => ... — never a source: .kaleid(shape(4)), .rotate(noise(2)), .color(osc(1)) compile to broken GLSL and render black.
- SOURCES: start every chain with a top-level source call — osc(freq, sync, offset), noise(scale, offset), shape(sides, radius, smoothing), voronoi(scale, smoothness, seed), gradient(speed), or solid(r, g, b).
- TIME / ANIMATION: use Hydra's built-in animation args instead of math — .rotate(angle, speed), .scrollX(speed), .scrollY(speed), or a dynamic speed-style numeric in .scale/.rotate. Pass time only as a numeric value inside osc()/noise() rate args, never wrapped in Math.*.
- COMBINING & ANTI-MUD CAMO: combine at least two generated visual sources per patch, and NEVER average opposing hues into olive/grey-brown mud camo via stacked .blend(..., 0.5) or chained sub-1.0 .mult()/.color() multipliers. Prefer crisp spatial color separation using .mask(shape(...)), .layer(...), .thresh(...), .diff(src), or deliberate .add(src, 0.25-0.4) / .modulate(src, 0.15-0.4) / harmonizing .blend(src, 0.25-0.45). A single-source patch will be rejected as blank in headless proof.
- CONTRAST & EXPOSURE: include .color(r, g, b) or .colorama(...) with strong primary/secondary channel separation (e.g. dominant channel 0.85-1.0 paired with low opposing channels 0.05-0.25, avoiding muddy near-equal olive/grey channels like 0.4, 0.45, 0.35). Pair with .saturate(1.2-1.6), .contrast(1.3-1.7), and a controlled .brightness(0.05-0.25) lift — hydra brightness() is ADDITIVE (rgb + amount), so above ~0.5 washes the frame to fog, while unlifted stacked dark multipliers crush into dark murk. The frame MUST span deep dark anchors, clean saturated midtones, AND luminous highlights — never olive/grey mud camo, never dim dark gloom, never milky white.
- NO CAMERA / SCREEN: do not use s0.initCam(), s0.initScreen(), src(s0), or any camera/screen/video/image input — the headless preview cannot grant those permissions and will render blank.
- CHAIN BREADTH: aim for 8+ chained operations and 150+ characters of substance per patch, combining 2-3 sources with .color()/.colorama(), .modulate(), .rotate(), .scale(), .kaleid(), .repeat(), .layer(), .mask(), .add(), or .diff() using deliberate numeric parameters.
- COMPOSITION: one dominant focal element (kaleidoscope, masked/layered motif, or modulated form) kept cleanly inside the frame with deliberate asymmetry and clear figure-ground value separation — not a uniform flat camo texture.
- DEPTH: at least two spatial layers — a base source and one clearly separated masked/layered/modulated focal layer on top, expressed through scale, opacity, or strong value separation.
- LIGHT & VALUE: crisp exposure and designed contrast — deep dark anchors paired with clean saturated midtones and reserved bright highlights. Avoid both underexposed gloom and uniform brightness.
- PALETTE: at most 3 clean related hues plus 1 crisp accent, expressed numerically in .color() and .colorama(). Aim for an intentional high-contrast palette (warm, cool, duotone, jewel, crisp editorial) — never muddy olive/grey camo or default neon soup.
- MOTION: eased/purposeful movement — use Hydra's rate args (.rotate(0, 0.1), .scrollX(0.05), osc(4, 0.05, 1.0)) for rhythm and rest, not constant-velocity drift.
- FINISH: one refinement detail (a kaleid() focal count, a .pixelate() block, a .thresh() cut, a second modulated source, or a .posterize() step) a viewer notices on second look.
The bar: a curator would hang this. A crisp, clean-color, high-contrast Hydra chain beats muddy camo or a one-liner that the validator rejects.
</craft_contract>`;
export const HYDRA_CRAFT_CONTRACT_COMPACT = `<craft_contract domain="hydra">
Raw Hydra chain only — no fences, no prose, no Math.* calls, no .sin(/.cos(/.tan(/.sqrt(/.abs(/.pow( anywhere (validator substring check rejects them, including inside Math.sin(time)). No camera/screen input. End with .out(o0) and render(o0);.
Use Hydra's time args: .rotate(angle, speed), .scrollX(speed), .scrollY(speed), osc(freq, sync, offset).
Combine 2+ sources cleanly — AVOID MUD CAMO: never average opposing layers into olive/grey-brown mud with stacked .blend(..., 0.5) or sub-1 .mult() multipliers; separate crisp color zones with .layer(), .mask(), .thresh(), .add(..., 0.25-0.4), or .modulate(..., 0.15-0.4). Use distinct .color(r, g, b) channels, .saturate(1.2-1.6), .contrast(1.3-1.7), and controlled .brightness(0.05-0.25) (brightness is additive) for crisp exposure, clean hues, and clear figure-ground value separation.
Exhibition grade: one focal element cleanly in frame, two depth layers, designed contrast, 3 clean hues + 1 accent, eased motion via rate args.
</craft_contract>`;
export const THREE_CRAFT_CONTRACT = `<craft_contract domain="three">
Exhibition-grade Three.js scene as raw executable scene JavaScript only (no HTML shell, no markdown, no imports — the gallery wrapper supplies THREE).
- RENDERER: WebGLRenderer with antialias; setSize to the full viewport; setPixelRatio(Math.min(devicePixelRatio, 2)); append renderer.domElement.
- TONE MAPPING & EXPOSURE (required with MeshStandard/Physical): renderer.toneMapping = THREE.ACESFilmicToneMapping; renderer.toneMappingExposure = 1.0-1.25 for crisp, readable midtones and highlights (never underexposed dark gloom, never blown white).
- LIGHTS: AmbientLight intensity 0.25-0.6 (numeric, never Math.PI), maintaining an ambient/hemisphere fill-light floor (>= 0.12 linear before gamma) so shadowed forms never crush to near-black. Key DirectionalLight or PointLight intensity 0.8-2.0. Fill/rim ≤ 1.0 to carve clear figure-ground silhouette separation. Never intensity ≥ 3.0 — it clips subjects to pure white.
- BACKGROUND: well-balanced mid-tone or clean high-key/slate scene.background or setClearColor (e.g. crisp studio slate/indigo 0x2e3850-0x556070 or warm parchment when appropriate) that separates clearly from the hero silhouette — never near-white blowout, and avoid reflexive pure-black #000 / #000000 backgrounds unless the prompt asks for night, space, or noir.
- FLOOR: if a ground plane is present, use a cleanly lit dark/mid MeshStandardMaterial (e.g. 0x1a2430-0x3a4a5a) with value separation from the subject — never a pure-white full-frame floor.
- MATERIALS: MeshStandardMaterial or MeshPhysicalMaterial on the hero with clean mid-tone/bright saturated color and intentional roughness/metalness. Not every material near-black or muddy grey.
- CAMERA & FRAMING: keep the entire primary subject completely in frame with level, intentional framing and breathing room (never clipped at viewport edges); animate with manual sin/cos, not OrbitControls.
- MOTION: requestAnimationFrame loop that is actually invoked; eased purposeful rotation/orbit.
- COMPOSITION: one focal form, two depth layers, deliberate negative space, one late-discovered refinement.
The bar: a curator would hang this. A crisp, cleanly lit, well-framed form beats underexposed murk or a blown-white plane.
</craft_contract>`;
export const THREE_CRAFT_CONTRACT_COMPACT = `<craft_contract domain="three">
Raw Three.js scene JS only — no HTML, fences, imports, or OrbitControls.
Required: ACESFilmicToneMapping + toneMappingExposure 1.0-1.25 (crisp exposure, no dark gloom); Ambient 0.25-0.6; key light 0.8-2.0 + subtle rim for figure-ground separation; never Math.PI ambient or intensity ≥ 3; balanced backdrop; dark/mid floor; full subject completely in frame with level framing.
Exhibition grade: one focal form, two depth layers, clean color contrast (no dark murk or blown white), eased motion.
</craft_contract>`;
export const P5_CRAFT_CONTRACT = `<craft_contract domain="p5">
Exhibition-grade p5.js sketch as raw executable JavaScript only (function setup/draw, no HTML shell, no markdown, no prose).
- CANVAS & FRAMING: createCanvas fills the full viewport intent (use width/height or a large fixed size). Compose across the whole frame with the primary subject completely inside balanced margins — never letterbox into one corner or accidentally clip focal forms at canvas edges.
- COMPOSITION: one intentional focal structure (cluster, spiral, field with density gradient, or clear figure/ground). Asymmetry preferred over uniform scatter.
- DENSITY: element count and size must fill the subject. For particle/point fields use ≥120 elements, size range with upper bound ≥12px, and distribute them so readable mass occupies a substantial share of the canvas — not 20 tiny dots lost in black.
- EXPOSURE & LUMINOSITY: default to crisp, well-exposed lighting (high-key paper/light grounds or deliberately lit mid-tone grounds when the brief does not ask for night). Avoid reflexive pure-black #000 / #000000 backgrounds unless the prompt asks for night, space, or noir. If background is near-black/deep navy, subjects must be bright and high-alpha (RGB alpha floor ~140–255, or HSB brightness ≥70 with alpha ≥70). Add soft glow/halos (larger low-alpha ellipse under each bright core, blendMode(ADD), or drawingContext.shadowBlur). Dim-on-near-black low-alpha points are a failure.
- CONTRAST: bidirectional figure-ground value separation — light ground needs dark/deeply-saturated subjects; dark ground needs crisp luminous subjects. Never low-contrast mid-tones or muddy grey-olive blends on a similar-value ground.
- DEPTH: at least two layers (e.g. soft atmospheric ellipses + foreground cores, or small far particles + large near ones with higher alpha).
- THREE-SCALE INTRICACY: pair the Macro hero silhouette with Meso repeating structure (rings, ribs, flow streamlines, or subdivided geometry) AND Micro craftsmanship (fine tick marks, bright cores, grain/specks, or offset echo lines) so the piece reads richly on close inspection.
- MOTION: multi-rate eased, purposeful animation in draw() — primary arc + secondary counter-drift + micro shimmer with damping, not constant-velocity drift alone.
- PALETTE: at most 3 clean related hues + 1 accent; name the palette in a comment.
- FINISH: one late-discovered refinement (bright core, trail, secondary motion).
The bar: a curator would hang this. Crisp, well-exposed full-canvas work beats sparse dim points on black.
</craft_contract>`;
export const P5_CRAFT_CONTRACT_COMPACT = `<craft_contract domain="p5">
Raw p5.js setup/draw only — no HTML, fences, or prose.
Full-canvas, complete in-frame composition (no edge clipping or empty letterboxing); particle fields ≥120 elements with size upper ≥12px; crisp exposure with clear figure-ground value separation (avoid dark/muddy defaults; on dark grounds use high-alpha luminous subjects + soft glow halos, never dim low-alpha dots); one clear focal structure; eased motion.
</craft_contract>`;
export const TONE_CRAFT_CONTRACT = `<craft_contract domain="tone">
Exhibition-grade Tone.js musical piece, delivered as a complete single-file HTML document only (no markdown fences, no prose).
- HEADROOM & ROUTING: route all voices through a master new Tone.Limiter(-1).toDestination() (or Gain <= 0.7 -> Limiter(-1) -> toDestination()) so polyphonic chords never clip.
- TRANSPORT & TEMPO: set Tone.Transport.bpm.value explicitly to match the brief's tempo and mood; call .start(0) on every Tone.Part, Tone.Sequence, Tone.Loop, or Tone.Pattern before Tone.Transport.start().
- MUSICAL FORM & CONTRAST: compose at least two distinct layers (e.g. harmonic bed/bass + melodic motif or rhythmic articulation) with real pitch/chord movement and dynamic phrasing — never a static single-note drone unless the brief explicitly demands one.
- TIMBRE & SPACE: shape voices with envelopes, filters, or effects (Reverb, FeedbackDelay, Chorus, Filter) balanced cleanly so dry attack and wet tail stay legible.
- INTERACTION & FINISH: include a clean visible start/stop control wired via addEventListener('click', ...) that awaits Tone.start() and begins audible playback immediately.
The bar: a listener would replay this. A purposeful, evolving, cleanly mixed patch beats a clipping drone.
</craft_contract>`;
export const TONE_CRAFT_CONTRACT_COMPACT = `<craft_contract domain="tone">
Complete single-file Tone.js HTML only — no fences or prose.
Required: <!DOCTYPE html> ... </html>, Tone.js script in <head>, visible start button wired with addEventListener awaiting Tone.start(), explicit Tone.Transport.bpm.value, master new Tone.Limiter(-1).toDestination(), .start(0) on every Part/Sequence/Loop/Pattern before Tone.Transport.start(), and an evolving multi-note/chord pattern (not a static single-note drone).
</craft_contract>`;
export const STRUDEL_CRAFT_CONTRACT = `<craft_contract domain="strudel">
Exhibition-grade Strudel live-coding music pattern, delivered as raw executable Strudel code only (no markdown fences, no prose, no HTML).
- ASCII ONLY: use plain ASCII characters everywhere (even in comments) — typographic dashes, arrows, or curly quotes break the Strudel transpiler.
- TEMPO: set tempo with native setcpm(bpm/4) (cycles per minute, e.g. setcpm(30) for 120 BPM in 4/4) — never call bpm() or .bpm().
- OUTPUT SHAPE: return a bare stack(...) or single pattern expression with NO trailing .out() (which silences playback).
- MUSICAL CRAFT: match the brief's instrumentation and mood (do not force generic drums onto solo/ambient prompts). Combine rhythmic structure, harmonic movement, and timbral shaping (.gain(), .lpf()/.cutoff(), .room(), .delay(), .pan(), .every()/.sometimes()) with clear dynamic balance and rest (~).
- VALID METHODS ONLY: Strudel method names are case-sensitive (use .delaytime(), .lpf(), .hpf(), .gain(), .room(), .s(), .note(), .scale()).
The bar: a live-coder would perform this. Musical contrast, pocket, and phrasing beat generic noise.
</craft_contract>`;
export const GLSL_CRAFT_CONTRACT = `<craft_contract domain="shader">
Exhibition-grade fragment shader. Raw GLSL only.
- UV: aspect-correct uv from u_resolution; keep the primary form inside a 0.8 radius of center.
- FORM: one primary form and one secondary form. Name the palette (3-4 stops) in a comment and sample it from a palette() function.
- TIME: animate with u_time * speed and state the tempo in that comment. The host sets only u_time, u_resolution, and u_mouse.
- LIGHTING: for raymarching/SDF and 3D shading, keep an ambient/hemisphere fill-light floor (>= 0.12 linear before gamma) so shadowed surfaces never crush to near-black. Avoid reflexive pure-black #000 / #000000 backgrounds unless the prompt asks for night, space, or noir.
- FINISH: tonemap and apply linear-to-sRGB gamma encoding last (pow(clamp(col, 0.0, 1.0), vec3(1.0 / 2.2))). Do not multiply the finished color by a vignette that crushes it.
</craft_contract>`;
export const GLSL_CRAFT_CONTRACT_COMPACT = `<craft_contract domain="shader">
Raw GLSL only. Aspect-correct uv, one primary form inside 0.8 radius, palette() with 3 stops named in a comment, u_time * speed, ambient/hemisphere fill-light floor >= 0.12 linear, no reflexive #000 unless night/space/noir, tonemap and linear-to-sRGB gamma last: pow(clamp(col, 0.0, 1.0), vec3(1.0 / 2.2)).
</craft_contract>`;
export const STRUDEL_CRAFT_CONTRACT_COMPACT = `<craft_contract domain="strudel">
Raw ASCII-only Strudel pattern code only — no fences, no prose, no HTML.
Use setcpm(bpm/4) (never bpm()/.bpm()), bare stack(...) with NO .out(), case-sensitive Strudel methods (.gain(), .cutoff(), .room(), .delay()), rests (~), and harmonic/rhythmic movement matching the brief.
</craft_contract>`;
export const CINEMA_CRAFT_CONTRACT = `<craft_contract domain="cinema">
Exhibition-grade pure-code deterministic film using window.SinterCinema (raw JS only — zero CDNs, no markdown, no HTML wrapper).
- BLUEPRINT FIRST: open with // BLUEPRINT, // PALETTE (OKLCH/hex 5-role ramp), // LAYERS (bg/mid/fg/hud), and // ACTS comments.
- CONTINUOUS OPTICS (NOT LOCKED TO RETRO PRESETS): pass \`style: "custom", optics: { ... }\` (or modulate per act via \`stage.act(..., { optics: {...} }, ...)\` or \`stage.optics({...})\`) with barrel, scanline, grille, chroma, grain, vignette, bloom, jitter, trackingTear, monochrome, halftone, paper, bayer, scratches, graticule, cadenceFps, persist.
- MULTI-ACT SHOT GRAMMAR: author 3+ distinct stage.act(id, start, end, { transition, optics? }, (ctx, s) => ...) acts with shot-scale contrast: Act 1 wide establishing -> Act 2 close-up/insert cut-on-action -> Act 3 clean resting typographic lockup over an uncluttered safe plate.
- FOUR DEPTH LAYERS & NO UNREQUESTED HUD WALLPAPER: populate s.layers.bg (editorialGrid, contourLines, halftoneField), s.layers.mid (Meso fieldStreamlines, architecturalRelief stepped joinery, crossHatch, ornamentGuilloche), s.layers.fg (Macro vernierDial calibrated rings, cutoutPolygon relief, wireframeSolid/project3D when requested, kineticType/swissTitle), and s.layers.hud (crisp editorial captions or clean folio ticks; reserve reticles, corner viewfinder brackets, and blueprintDimension strictly for oscilloscope/radar/blueprint/CAD briefs). Frames with >65% flat unarticulated fill fail pixel intricacy.
- DETERMINISTIC MOTION & PARAMETRIC AUDIO: use s.rng/s.noise/s.paletteTools (never Math.random()), combine camera motion (s.cam.begin/end) with eased multi-rate action, and attach stage.score({ bpm, rootMidi, scale, progression, arcSwell, voices }) using fm/pluck/warm-pad/bell/sub/kick/snare/hat/bass/arp/pad with euclid: [steps, pulses, rot] patterns.
</craft_contract>`;
export const CINEMA_CRAFT_CONTRACT_COMPACT = `<craft_contract domain="cinema">
Raw JS using window.SinterCinema only — no HTML, fences, CDNs, or Math.random().
Start with // BLUEPRINT, call SinterCinema.create({ ..., style: "custom", optics: {...}, palette: [...] }), author 3+ stage.act(...) acts with transitions and optional per-act optics, draw rich multi-scale layers across s.layers.bg/mid/fg/hud using editorialGrid, vernierDial, architecturalRelief, contourLines, fieldStreamlines, halftoneField, ornamentGuilloche, crossHatch, and kineticType/swissTitle (never flat 2-rectangle placeholders), use s.rng/s.noise/s.paletteTools, and attach parametric stage.score({...}) (euclid, fm, pluck, warm-pad, bell).
</craft_contract>`;
