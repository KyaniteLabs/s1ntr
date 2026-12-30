import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import { describe, expect, it } from 'vitest';
import { synthesizeParametricExemplar } from '../../../src/llm/ParametricExemplarSynthesizer.js';
import { generateExtendedProgression, toStrudelScaleName } from '../../../src/music/TheoryEngine.js';
import { analyzeCodeIntricacy } from '../../../src/core/IntricacyAnalysis.js';
import { CreativeEvaluator } from '../../../src/core/CreativeEvaluator.js';
import { analyzeLayout } from '../../../src/aesthetic/critics/LayoutCritic.js';
import { analyzeTypography } from '../../../src/aesthetic/critics/TypographyCritic.js';
import { analyzeColorHarmony } from '../../../src/aesthetic/critics/ColorHarmonyCritic.js';
import { analyzeSoundHarmony } from '../../../src/aesthetic/critics/SoundHarmonyCritic.js';
import { DEFAULT_DESIGN_CONSTRAINTS } from '../../../src/aesthetic/types.js';
import { detectUiAndVisualSlop } from '../../../src/aesthetic/antiSlopDetectors.js';
import { deriveBriefColorPalette } from '../../../src/aesthetic/ColorTheoryEngine.js';
import { deriveCinemaDirection } from '../../../src/generators/cinema/CinemaStyleCatalog.js';
import { createParametricMusicArtifact } from '../../../src/music/MusicSoundArtifact.js';
import { compileCreativeThesis } from '../../../src/creative-intelligence/CreativeIntelligence.js';
import { analyzePixelsForIntricacy, renderedIntricacyProblem } from '../../../src/render/RenderedIntricacy.js';
import { renderKilnStorefrontHtml } from '../../../src/kiln/storefrontHtml.js';
import { certifyStickerEdition } from '../../../src/kiln/StickerPrepress.js';
import { NbeGenerator } from '../../../src/generators/nbe/NbeGenerator.js';
import { GenericWrapper } from '../../../src/core/wrappers/GenericWrapper.js';
import { HAUTE_ATELIER_SYSTEMS } from '../../../src/config/HauteAtelierThemes.js';
import { GeneratorHarnessTools } from '../../../src/generators/GeneratorHarnessTools.js';

describe('Helium P0-P2 anti-slop regressions', () => {
  it('P0 #1: ParametricExemplarSynthesizer removes slop clichés and dead-domain branches', () => {
    const active = ['p5', 'cinema', 'shader', 'three', 'svg', 'hydra', 'kinetic', 'dataviz', 'strudel', 'tone', 'html', 'freeform', 'blender', 'music'] as const;
    for (const domain of active) {
      const ex = synthesizeParametricExemplar(domain, 'botanical daylight pavilion 108 bpm');
      expect(ex, domain).not.toMatch(/TorusKnotGeometry|primitive_torus_add|OctahedronGeometry|Georgia,\s*serif|animation:\s*breathe|ease-in-out infinite/);
      expect(ex, domain).not.toMatch(/\bosc\s*\([^)]*\)\.kaleid\s*\(/);
      if (domain === 'cinema') {
        expect(ex).not.toMatch(/s\.draw\.reticle|s\.draw\.blueprintDimension|wireframeSolid\s*\(/);
      }
    }
    expect(synthesizeParametricExemplar('revideo', 'test')).toBe('// Code here');
    expect(synthesizeParametricExemplar('hyperframes', 'test')).toBe('// Code here');
  });

  it('P0 #2: TheoryEngine derives accurate modal and borrowed chords', () => {
    expect(generateExtendedProgression('A', 'i-bVII-bVI-V').map(c => `${c.root}:${c.type}`)).toEqual([
      'A:minor', 'G:major', 'F:major', 'E:major',
    ]);
    expect(generateExtendedProgression('C', 'I-bVII-IV-I').map(c => `${c.root}:${c.type}`)).toEqual([
      'C:major', 'A#:major', 'F:major', 'C:major',
    ]);
    expect(generateExtendedProgression('D', 'i-iv-V7-i').map(c => `${c.root}:${c.type}`)).toEqual([
      'D:minor', 'G:minor', 'A:dominant7', 'D:minor',
    ]);
  });

  it('P0 #3: IntricacyAnalysis, CreativeEvaluator, LayoutCritic, and TypographyCritic block Goodharted slop', () => {
    const commentStub = `
      // BLUEPRINT: layered observatory
      // LAYERS: bg | mid | fg | hud
      // background foreground midground
      function setup() { createCanvas(400, 400); }
      function draw() { background(0); for (let i = 0; i < 9; i++) {} }
    `;
    const intr = analyzeCodeIntricacy(commentStub, 'p5');
    expect(intr.passed).toBe(false);
    expect(intr.score).toBeLessThan(0.45);

    const saasSlop = `<!DOCTYPE html><html><head><style>
      body { font-family: Inter, sans-serif; background: linear-gradient(135deg, #6366f1, #8b5cf6); }
      .cta { border-radius: 9999px; }
    </style></head><body><section class="hero"><button class="cta">Start</button></section></body></html>`;
    expect(CreativeEvaluator.assess(saasSlop, { domain: 'html' }).score).toBeLessThan(0.65);

    const emptyCinema = `const s = SinterCinema.create({ style: 'custom', optics: {} });
      stage.act('a',0,3,{},()=>{}); stage.act('b',3,6,{},()=>{}); stage.act('c',6,9,{},()=>{});
      stage.score({ bpm: 110 });`;
    expect(CreativeEvaluator.assess(emptyCinema, { domain: 'cinema' }).score).toBeLessThan(0.55);

    // Dead-center gets no bonus; right-edge clipped high-contrast stroke triggers edge-clipping & text-edge-clipped.
    const centered = analyzeLayout('createCanvas(400,400); rect(width/2,height/2,40,40);', DEFAULT_DESIGN_CONSTRAINTS);
    expect(centered.score).toBe(0.5);
    const w = 240, h = 240, clipped = new Uint8Array(w * h * 4);
    for (let y = 0; y < h; y++) {
      for (let x = 0; x < w; x++) {
        const edgeBand = x >= w - 4 && (Math.floor(y / 6) % 2 === 0);
        const v = edgeBand ? 245 : 22;
        const i = (y * w + x) * 4;
        clipped[i] = clipped[i + 1] = clipped[i + 2] = v;
        clipped[i + 3] = 255;
      }
    }
    const layoutClip = analyzeLayout('', DEFAULT_DESIGN_CONSTRAINTS, { frames: [{ width: w, height: h, rgba: clipped }] });
    expect(layoutClip.violations.some(v => v.rule === 'edge-clipping')).toBe(true);
    const typoClip = analyzeTypography('text("PIMRS", 200, 120);', DEFAULT_DESIGN_CONSTRAINTS, { frames: [{ width: w, height: h, rgba: clipped }] });
    expect(typoClip.violations.some(v => v.rule === 'text-edge-clipped')).toBe(true);

    // Single isolated white/black pixel cannot mask unreadable low-contrast tiles across the rest of the frame.
    const lowFrame = new Uint8Array(w * h * 4);
    for (let y = 0; y < h; y++) {
      for (let x = 0; x < w; x++) {
        const lowStroke = ((x % 12 < 2) || (y % 12 < 2)) ? 140 : 120;
        const i = (y * w + x) * 4;
        lowFrame[i] = lowFrame[i + 1] = lowFrame[i + 2] = lowStroke;
        lowFrame[i + 3] = 255;
      }
    }
    lowFrame[0] = lowFrame[1] = lowFrame[2] = 255;
    lowFrame[4] = lowFrame[5] = lowFrame[6] = 0;
    const typoLow = analyzeTypography('<text font-size="14">FAINT</text>', DEFAULT_DESIGN_CONSTRAINTS, { frames: [{ width: w, height: h, rgba: lowFrame }] });
    expect(typoLow.violations.some(v => v.rule === 'low-text-contrast')).toBe(true);
    expect(typoLow.score).toBeLessThan(0.55);
  });

  it('P0 #4 & #5 + P1 #7: vendor manifest parity, OKLCH derivePhosphor, and non-HUD cinema direction', () => {
    const manifest = JSON.parse(readFileSync('vendor/manifest.json', 'utf8')) as { assets: Array<{ file: string; sha256: string; bytes: number }> };
    for (const rel of ['sinter-kits/1.0.0/sinter-cinema.js', 'sinter-kits/1.0.0/sinter-look.js']) {
      const entry = manifest.assets.find(a => a.file === rel);
      const buf = readFileSync(path.join('vendor', rel));
      expect(entry?.sha256, rel).toBe(createHash('sha256').update(buf).digest('hex'));
      expect(entry?.bytes, rel).toBe(buf.length);
    }
    const lookSrc = readFileSync('vendor/sinter-kits/1.0.0/sinter-look.js', 'utf8');
    const sandbox: Record<string, unknown> = { globalThis: {} };
    sandbox.window = sandbox;
    vm.runInNewContext(lookSrc, sandbox);
    const look = (sandbox.SinterLook as { derivePhosphor: (s: string | number) => { body: string; core: string } });
    expect(look.derivePhosphor(68).body).toMatch(/^#[0-9a-f]{6}$/);
    expect(look.derivePhosphor('studio').body).not.toBe('#b29cff');

    const cinemaSrc = readFileSync('vendor/sinter-kits/1.0.0/sinter-cinema.js', 'utf8');
    expect(cinemaSrc).not.toContain('"Helvetica Neue", Arial, sans-serif');
    expect(cinemaSrc).not.toContain('mod(idx * 13.0 + float(x * 3 + y * 5), 16.0)');

    const dirA = deriveCinemaDirection('botanical morning paper shadows');
    const dirB = deriveCinemaDirection('stormy slate harbor rain');
    expect(dirA.seed).not.toBe(42);
    expect(dirA.seed).not.toBe(dirB.seed);
    expect(dirA.recommendedCalls.includes('s.draw.reticle')).toBe(false);
    expect(dirA.recommendedCalls.includes('s.draw.wireframeSolid')).toBe(false);
  });

  it('P1 #6, #8, #9, #10 & P2 #11-#13: shared anti-slop detection, 22050Hz music, OKLCH neon flag, Revideo contact sheet, stoneware storefront, and blur detector', () => {
    const oldStorefront = 'body { font-family: Georgia, serif; background: radial-gradient(circle, #f3ede2, #a83b1c); } .gate-pill { border-radius: 999px; }';
    expect(detectUiAndVisualSlop(oldStorefront).length).toBeGreaterThanOrEqual(2);

    const edition = certifyStickerEdition({
      sku: 'K1LN-T', slug: 't', title: 'Test', titleEs: 'Test', medium: 'svg', prompt: 'crest',
      sourceCode: '<svg/>', previewSvg: '<svg viewBox="0 0 100 100"><rect width="40" height="40"/></svg>',
      seedIds: [], originModel: 'local', physics: { width: 1024, height: 1024, dpi: 300, activeRatio: 0.4, borderInkRatio: 0, bleedMm: 3.175 },
    });
    const newStorefront = renderKilnStorefrontHtml([edition], { printAssetsReady: false, canonicalOrigin: 'https://k1ln.dev' });
    expect(detectUiAndVisualSlop(newStorefront)).toEqual([]);

    const thesis = compileCreativeThesis('Music with a strong rhythmic pulse.');
    const pm = createParametricMusicArtifact(thesis, 'lydian glass bells 118 bpm');
    expect(pm.evidence.observed.sampleRate).toBe(22050);
    expect(pm.evidence.unmeasuredDimensions).toEqual([]);
    expect(pm.evidence.observedDimensions).toContain('harmony');
    expect(pm.evidence.observedDimensions).toContain('timbre');

    const reverbSlop = analyzeSoundHarmony('setcpm(30); note("c4 e4 g4").room(0.85)', DEFAULT_DESIGN_CONSTRAINTS);
    expect(reverbSlop.score).toBeLessThan(0.55);
    expect(reverbSlop.violations.some(v => v.rule === 'reverb-mask-wash')).toBe(true);
    expect(reverbSlop.violations.some(v => v.rule === 'unphrased-zero-rest-loop')).toBe(true);

    const duskPal = deriveBriefColorPalette('late afternoon dusk stone wall');
    const irisPal = deriveBriefColorPalette('plum iris orchid garden');
    expect(duskPal.colors[2]?.hex).not.toBe(irisPal.colors[2]?.hex);

    const neon = analyzeColorHarmony('fill("#ff00ff"); stroke("#00ffff");', DEFAULT_DESIGN_CONSTRAINTS);
    expect(neon.violations.some(v => v.rule === 'neon-cliche')).toBe(true);

    const revideoHtml = GenericWrapper.wrap('import { makeScene } from "@revideo/core"; export default makeScene("x", function* () {});', { domain: 'revideo' });
    expect(revideoHtml).not.toContain('class="orb"');
    expect(revideoHtml).toContain('CONTACT SHEET');

    expect(HAUTE_ATELIER_SYSTEMS['dichroic-veil'].modes.dark.ember).toBe('#e5c88f');

    // Blurry Gaussian gradient field (256x256) gets damped below 0.52 and triggers sharpness warning.
    const bw = 256, bh = 256, blurRgba = new Uint8Array(bw * bh * 4);
    for (let y = 0; y < bh; y++) {
      for (let x = 0; x < bw; x++) {
        const d = Math.hypot(x - 128, y - 128) / 128;
        const v = Math.round(255 * Math.max(0, Math.min(1, 0.5 + 0.5 * Math.cos(Math.min(1, d) * Math.PI))));
        const i = (y * bw + x) * 4;
        blurRgba[i] = v;
        blurRgba[i + 1] = Math.round(v * 0.65);
        blurRgba[i + 2] = Math.round(v * 0.2);
        blurRgba[i + 3] = 255;
      }
    }
    const blurMeasure = analyzePixelsForIntricacy({ width: bw, height: bh, data: blurRgba });
    expect(blurMeasure.intricacyScore).toBeLessThan(0.52);
    expect(renderedIntricacyProblem('nbe', blurMeasure)).toContain('blurred gradients');
  });

  it('Visual proof fixes: untruncated titles, 16:9 SVG, nowrap kinetic, semantic dataviz, stamp contrast + sub, and MacCormack floor clamp', () => {
    const kineticEx = synthesizeParametricExemplar('kinetic', 'architectural swiss exhibition poster daylight');
    expect(kineticEx).not.toContain('ARCHITECTU');
    expect(kineticEx).toContain('white-space: nowrap;');
    expect(kineticEx).not.toContain('border-top: 4px solid');

    const svgEx = synthesizeParametricExemplar('svg', 'mineral stratified observatory poster');
    expect(svgEx).toContain('viewBox="0 0 1280 720"');
    expect(svgEx).not.toContain('OBSERVATOR ');
    expect(svgEx).toContain('OBSERVATORY');

    const datavizEx = synthesizeParametricExemplar('dataviz', 'seasonal coastal tide station comparison');
    expect(datavizEx).toContain('const colorFor =');
    expect(datavizEx).toContain('above REF 96');

    const cinemaEx = synthesizeParametricExemplar('cinema', 'glass observatory sunlit stone horizon');
    expect(cinemaEx).toContain('bgColor: s.palette[1]');
    expect(cinemaEx).not.toContain('Observator ');
    expect(cinemaEx).toContain('Observatory');

    const nbeHtml = new NbeGenerator().generate('cobalt ceramic glaze drifting ridge currents').code;
    expect(nbeHtml).toContain('var bx = Math.max(0, Math.min(W - 1.001, x2 - vx));');
    expect(nbeHtml).not.toContain('Math.round(x2 - vx)');

    const cinemaSrc = readFileSync('vendor/sinter-kits/1.0.0/sinter-cinema.js', 'utf8');
    expect(cinemaSrc).toContain('var plateCol = opts.bgColor || accent;');
    expect(cinemaSrc).toContain('if (opts.sub) {');
  });

  it('Wave 9 regressions: cutoutPolygon 3-arg, dark optics.bg, Strudel scale names, look NaN guard, music 22050hz clock/rests, script comment stripping, and SaaS slop clamp', () => {
    const cinemaEx = synthesizeParametricExemplar('cinema', 'nocturne obsidian storm 92 bpm');
    expect(cinemaEx).toContain('"bg":"#');
    expect(cinemaEx).not.toMatch(/cutoutPolygon\([^)]+,\s*s\.palette\[\d+\]/);

    expect(toStrudelScaleName('harmonicMinor')).toBe('harmonic:minor');
    expect(toStrudelScaleName('melodicMinor')).toBe('melodic:minor');
    expect(toStrudelScaleName('pentatonicMajor')).toBe('major:pentatonic');
    expect(toStrudelScaleName('pentatonicMinor')).toBe('minor:pentatonic');
    expect(toStrudelScaleName('lydianDominant')).toBe('lydian:dominant');
    expect(toStrudelScaleName('wholeTone')).toBe('whole:tone');
    expect(toStrudelScaleName('hirajoshi')).toBe('hirajoshi');
    expect(synthesizeParametricExemplar('strudel', 'impressionist whole tone wash 90 bpm')).toContain(':whole:tone');

    const lookSrc = readFileSync('vendor/sinter-kits/1.0.0/sinter-look.js', 'utf8');
    const sb: Record<string, unknown> = { globalThis: {} };
    sb.window = sb;
    vm.runInNewContext(lookSrc, sb);
    const lk = sb.SinterLook as { derivePhosphor: (s: string | number) => { body: string; core: string } };
    expect(lk.derivePhosphor(NaN).body).toMatch(/^#[0-9a-f]{6}$/);
    expect(lk.derivePhosphor(Infinity).body).toMatch(/^#[0-9a-f]{6}$/);

    const manifest = JSON.parse(readFileSync('vendor/manifest.json', 'utf8')) as { assets: Array<{ file: string; sha256: string; bytes: number }> };
    const mEntry = manifest.assets.find(a => a.file === 'sinter-kits/1.0.0/sinter-music.js');
    const mBuf = readFileSync('vendor/sinter-kits/1.0.0/sinter-music.js');
    expect(mEntry?.sha256).toBe(createHash('sha256').update(mBuf).digest('hex'));
    expect(mEntry?.bytes).toBe(mBuf.length);

    const thesis = compileCreativeThesis('Music with a strong rhythmic pulse.');
    const pm60 = createParametricMusicArtifact(thesis, 'slow ambient pulse 60 bpm');
    expect(pm60.evidence.provenance.audioClockId).toBe('sample-clock:22050hz/mono/pcm16');
    expect(pm60.code).toContain('data-audio-clock-id="sample-clock:22050hz/mono/pcm16"');
    expect(pm60.evidence.observed.restRatio).toBeGreaterThanOrEqual(0.1);

    const htmlCommented = `<!DOCTYPE html><html><head><style>body{margin:0}</style></head><body><script>\n// layers.bg layers.mid layers.fg s.draw.contourLines()\n// requestAnimationFrame(draw) #111 #222 #333 #444 #555\n</script></body></html>`;
    const htmlIntr = analyzeCodeIntricacy(htmlCommented, 'html');
    expect(htmlIntr.lineCount).toBe(2);
    expect(htmlIntr.layerSignals).toBe(0);
    expect(htmlIntr.colorSignals).toBe(0);
    expect(htmlIntr.passed).toBe(false);

    const cinemaCommented = `const s = SinterCinema.create({});\n/* stage.act('a',0,1,{},()=>{}); stage.act('b',1,2,{},()=>{}); stage.act('c',2,3,{},()=>{});\nstage.score({}); s.layers.bg; s.draw.contourLines(); s.draw.fieldStreamlines(); s.draw.layeredPlate(); s.cam.begin(); */`;
    expect(CreativeEvaluator.assess(cinemaCommented, { domain: 'cinema' }).passed).toBe(false);

    const richSaasSlop = `<!DOCTYPE html><html><head><title>S</title><style>
      :root { --bg: #0f172a; }
      body { font-family: 'Inter', sans-serif; display: grid; grid-template-columns: 1fr 1fr; background: linear-gradient(135deg, #6366f1, #8b5cf6); animation: fade 1s ease-in-out infinite; }
      .cta { border-radius: 9999px; filter: blur(0px); transition: transform 0.2s; }
      @keyframes fade { from { opacity: 0.9; } to { opacity: 1; } }
      @media (max-width: 700px) { body { display: flex; } }
    </style></head><body><main><section class="hero"><button class="cta">Get Started</button><svg><filter id="f"><feTurbulence/></filter></svg><canvas></canvas></section></main><script>const c=document.querySelector('canvas');const g=c.getContext('2d');addEventListener('click',()=>{});requestAnimationFrame(()=>{});</script></body></html>`;
    const slopEval = CreativeEvaluator.assess(richSaasSlop, { domain: 'html' });
    expect(slopEval.passed).toBe(false);
    expect(slopEval.score).toBeLessThan(0.7);

    const kineticEx = synthesizeParametricExemplar('kinetic', 'monument exhibition poster daylight');
    expect(kineticEx).toContain('5.6rem');
    const htmlEx = synthesizeParametricExemplar('html', 'mineral tectonic plinth daylight');
    expect(htmlEx).not.toContain('border-top: 4px solid var(--fg)');
    const p5Ex = synthesizeParametricExemplar('p5', 'sunlit desert canyon strata');
    expect(analyzeTypography(p5Ex, DEFAULT_DESIGN_CONSTRAINTS, { frames: [{ width: 240, height: 240, rgba: new Uint8Array(240 * 240 * 4) }] }).applicable).toBe(false);

    const asciiBotanical = synthesizeParametricExemplar('ascii', 'sunflower fern organic growth 88 bpm');
    expect(asciiBotanical).not.toContain('phyllotaxi');
    expect(asciiBotanical).toContain('spiral');
    for (const line of asciiBotanical.split('\n')) expect(line.length).toBe(44);

    const asciiCluster = synthesizeParametricExemplar('ascii', 'island constellation nebula swarm 128 bpm');
    expect(asciiCluster).not.toContain('archipelag');
    expect(asciiCluster).toContain('cluster');
    for (const line of asciiCluster.split('\n')) expect(line.length).toBe(44);

    const htmlVocab = new Set<string>();
    for (let s = 0; s < 30; s += 1) {
      let step = s;
      const tools = new GeneratorHarnessTools({ seededRandom: () => ((step++ * 7) % 31) / 31 });
      for (const api of tools.prepare('html').sampledApis) htmlVocab.add(api);
    }
    expect(htmlVocab.has('PointerEvent')).toBe(true);
    expect(htmlVocab.has('requestAnimationFrame')).toBe(false);
  });

  it('Weak-model cinema operator hardening: 6-arg ornamentGuilloche and UV stepLen fieldStreamlines render finite geometry without NaN', () => {
    const cinemaSrc = readFileSync('vendor/sinter-kits/1.0.0/sinter-cinema.js', 'utf8');
    const ops: string[] = [];
    const vals: number[] = [];
    const fakeCtx = {
      canvas: { width: 1280, height: 720 },
      save() {}, restore() {}, beginPath() {}, closePath() {}, stroke() { ops.push('stroke'); }, fill() {},
      moveTo(x: number, y: number) { vals.push(x, y); },
      lineTo(x: number, y: number) { vals.push(x, y); },
      strokeStyle: '', fillStyle: '', lineWidth: 1, lineCap: 'round', globalAlpha: 1,
    };
    const sandbox: Record<string, unknown> = { globalThis: {}, console };
    sandbox.window = sandbox;
    vm.runInNewContext(cinemaSrc, sandbox);
    const draw = (sandbox.SinterCinema as { draw: Record<string, (...a: unknown[]) => void> }).draw;
    draw.ornamentGuilloche(fakeCtx, 640, 360, 180, 6, { color: '#008586', alpha: 0.25, lineWidth: 1.2, amplitude: 22 });
    expect(ops.length).toBeGreaterThanOrEqual(1);
    expect(vals.length).toBeGreaterThan(200);
    expect(vals.every(Number.isFinite)).toBe(true);

    const beforeLen = vals.length;
    draw.fieldStreamlines(fakeCtx, (_u: number, _v: number) => [1, 0], { count: 8, steps: 10, stepLen: 0.014, alpha: 0.2 });
    const xs = vals.slice(beforeLen).filter((_, idx) => idx % 2 === 0);
    const spanX = Math.max(...xs) - Math.min(...xs);
    expect(spanX).toBeGreaterThan(30); // scaled UV 0.014 * 720 = 10.08px/step (~90px arc), never 0.1px dots

    // 3-arg halftoneField + scalar shadowOffset layeredPlate (caught from live glm-4.5-air dogfooding)
    const arcCalls: number[] = [];
    const htCtx = { ...fakeCtx, rect() {}, clip() {}, arc(x: number, y: number, r: number) { arcCalls.push(x, y, r); }, translate() {} };
    draw.halftoneField(htCtx, () => 0.8, { cols: 20, color: '#69a8f4', alpha: 0.2, maxR: 5 });
    expect(arcCalls.length).toBeGreaterThan(30);
    const trCalls: number[][] = [];
    draw.layeredPlate({ ...htCtx, translate(x: number, y: number) { trCalls.push([x, y]); } }, () => {}, { shadowOffset: 10, inkOffset: 4, inkColor: '#111', fill: '#fff' });
    expect(trCalls).toEqual([[10, 10], [4, 4]]);

    // 4-trap cinema hardening (fractional ease.stagger, no unrequested #e03e2d underline on small text, 2D pixel mesh wireframeSolid)
    const cinemaApi = sandbox.SinterCinema as {
      ease: { stagger: (p: number, index: number, count: number, overlap?: number) => number };
      draw: Record<string, (...a: unknown[]) => unknown>;
    };
    expect(cinemaApi.ease.stagger(0.8, 0.6, 1, 0.3)).toBeCloseTo(0.5, 5);
    expect(cinemaApi.ease.stagger(0.5, 0, 4, 0.5)).toBe(1);
    expect(cinemaApi.ease.stagger(0.2, 3, 4, 0.5)).toBe(0);

    const fillRectStyles: string[] = [];
    const titleCtx = {
      ...htCtx,
      font: '', textBaseline: '', textAlign: '',
      measureText: (s: string) => ({ width: s.length * 8 }),
      fillText() {},
      fillRect() { fillRectStyles.push(this.fillStyle); },
    };
    cinemaApi.draw.swissTitle(titleCtx, 'Act III — Colophon', 90, 660, { size: 14, color: '#0b1c17', mode: 'mask-rise', progress: 0.7 });
    expect(fillRectStyles).toEqual([]);

    const stampCtx = { ...titleCtx, scale() {}, rotate() {} };
    cinemaApi.draw.swissTitle(stampCtx, 'STAMP', 200, 200, { size: 32, color: '#141414', mode: 'stamp', progress: 1 });
    expect(fillRectStyles).toEqual(['#c44528']);

    const gearMesh = {
      vertices: Array.from({ length: 8 }, (_, k) => {
        const a = (k / 8) * Math.PI * 2;
        return [560 + Math.cos(a) * 40, 340 + Math.sin(a) * 40];
      }),
      edges: Array.from({ length: 8 }, (_, k) => [k, (k + 1) % 8]),
    };
    const proj = cinemaApi.draw.wireframeSolid(htCtx, gearMesh, { rx: 0.2, ry: 0.4, rz: 0, cx: 0, cy: 0, scale: 1, fov: 900, dist: 5 }, { stroke: '#0b1c17' }) as Array<{ x: number; y: number; z: number }>;
    expect(proj.length).toBe(8);
    expect(proj.every((p) => Number.isFinite(p.x) && Number.isFinite(p.y) && Number.isFinite(p.z))).toBe(true);
    expect(proj.every((p) => p.x > 480 && p.x < 640 && p.y > 260 && p.y < 420 && Math.abs(p.z) <= 1.05)).toBe(true);
  });
});
