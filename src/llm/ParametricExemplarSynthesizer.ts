import { deriveBriefColorPalette, parseHexColor } from '../aesthetic/ColorTheoryEngine.js';
import { deriveParametricCreativeVector } from '../creative-vocabulary/ParametricDesignSpace.js';
import { deriveParametricNbeSettings } from '../generators/nbe/NbeSettings.js';
import { deriveParametricMusicPlan, toStrudelScaleName } from '../music/TheoryEngine.js';

function hexToTuple(hex: string): string {
  const { r, g, b } = parseHexColor(hex);
  return `(${(r / 255).toFixed(3)}, ${(g / 255).toFixed(3)}, ${(b / 255).toFixed(3)}, 1.0)`;
}

function hexToUnitVec3(hex: string): string {
  const { r, g, b } = parseHexColor(hex);
  return `vec3(${(r / 255).toFixed(3)}, ${(g / 255).toFixed(3)}, ${(b / 255).toFixed(3)})`;
}

function hexTo0x(hex: string): string {
  return `0x${hex.replace('#', '').slice(0, 6).toLowerCase()}`;
}

function deriveTitleTokens(brief: string): { display: string; labels: string[] } {
  const words = String(brief ?? '')
    .replace(/[^a-zA-Z0-9\s]/g, ' ')
    .split(/\s+/)
    .filter(w => w.length >= 4 && !/^(make|create|build|with|that|this|from|into|some|very|like|your|about|style|video|piece|chart|code|page)$/.test(w.toLowerCase()));
  const chosenDisplay = words.find(w => w.length >= 4 && w.length <= 10)
    ?? words.find(w => w.length >= 4 && w.length <= 14)
    ?? 'STRATA';
  const display = chosenDisplay.toUpperCase();
  const rawLabels: string[] = [];
  for (let i = 0; i < 5; i++) {
    const raw = words[i] ?? ['Cantilever', 'Plinth', 'Aperture', 'Ridge', 'Datum'][i]!;
    rawLabels.push(raw.charAt(0).toUpperCase() + raw.slice(1).toLowerCase());
  }
  const unique = [...new Set(rawLabels)];
  const pad = ['Section', 'Datum', 'Flange', 'Strata', 'Plinth'];
  for (const fallback of pad) {
    if (unique.length >= 5) break;
    if (!unique.includes(fallback)) unique.push(fallback);
  }
  return { display, labels: unique.slice(0, 5) };
}

function briefWantsInstrumentHud(text: string): boolean {
  return /\b(oscilloscope|radar|sonar|blueprint|cyanotype|telemetry|hud|cad|schematic|instrument)\b/i.test(text);
}

export function synthesizeParametricExemplar(domain: string, brief: string = ''): string {
  const d = String(domain ?? '').trim().toLowerCase();
  const text = String(brief ?? '').trim() || `parametric ${d || 'composition'}`;
  const vec = deriveParametricCreativeVector(text, d);
  const pal = deriveBriefColorPalette(text, { polarity: vec.polarity }).colors.map(c => c.hex);
  const [bg, fg, mid, acc, hi] = [pal[0] ?? '#eceae4', pal[1] ?? '#171b22', pal[2] ?? '#2e5c78', pal[3] ?? '#c44528', pal[4] ?? '#e0a958'];
  const { display, labels } = deriveTitleTokens(text);
  const music = deriveParametricMusicPlan(text);
  const focalX = Number((vec.focalPoint[0] < 0.5 ? 0.34 : 0.66).toFixed(2));
  const focalY = Number((vec.focalPoint[1] < 0.5 ? 0.42 : 0.58).toFixed(2));

  if (d === 'p5') {
    const count = 136 + (vec.seed % 48);
    return `// BLUEPRINT: Asymmetric ${vec.spatialTopology} horological & strata composition (seed ${vec.seed}, ${vec.polarity})
// PALETTE: bg ${bg}, ink ${fg}, mid ${mid}, accent ${acc}, highlight ${hi}
// LAYERS: bg ruled grid & stepped strata | mid architectural colonnade & hatch relief | fg calibrated vernier dial & cantilever beam | micro registration ticks & drifting stipple
// MOTION: primary ${(vec.tempoBpm / 240).toFixed(2)} Hz sweep + counter-rotating vernier + eased shimmer
let grains = [];
function setup() {
  createCanvas(windowWidth, windowHeight);
  randomSeed(${vec.seed});
  noiseSeed(${vec.seed});
  for (let i = 0; i < ${count}; i++) grains.push({ x: random(), y: random(0.08, 0.92), r: random(1.8, 4.4), sp: random(0.003, 0.015), ph: random(TWO_PI) });
}
function draw() {
  const t = millis() / 1000, fx = width * ${focalX}, fy = height * ${focalY}, S = min(width, height);
  background('${bg}');
  // bg modular hairline grid & corner registration marks
  stroke('${fg}'); strokeWeight(0.6);
  for (let c = 1; c < 12; c++) { const gx = (width * c) / 12; stroke('${fg}22'); line(gx, 32, gx, height - 32); }
  for (let r = 1; r < 6; r++) { const gy = (height * r) / 6; stroke('${fg}1c'); line(32, gy, width - 32, gy); }
  // mid stepped topographic strata with contour ink edges
  for (let layer = 0; layer < 5; layer++) {
    noStroke(); fill(lerpColor(color('${mid}'), color('${bg}'), 0.22 + layer * 0.14));
    beginShape(); vertex(0, height);
    for (let x = 0; x <= width; x += 20) {
      const bias = 0.50 + 0.17 * (x / width);
      const lift = noise(x * 0.0036 + layer * 4.1, t * 0.022 * (layer + 1)) * S * 0.19;
      vertex(x, height * (bias + layer * 0.048) - lift);
    }
    vertex(width, height); endShape(CLOSE);
    noFill(); stroke('${fg}38'); strokeWeight(0.9);
    beginShape();
    for (let x = 0; x <= width; x += 24) {
      const bias = 0.50 + 0.17 * (x / width);
      const lift = noise(x * 0.0036 + layer * 4.1, t * 0.022 * (layer + 1)) * S * 0.19;
      vertex(x, height * (bias + layer * 0.048) - lift);
    }
    endShape();
  }
  // mid calibrated vernier dial ring
  push();
  translate(fx, fy);
  noFill(); stroke('${fg}99'); strokeWeight(1.2);
  circle(0, 0, S * 0.56); stroke('${fg}44'); circle(0, 0, S * 0.44); circle(0, 0, S * 0.30);
  rotate(t * 0.08);
  for (let i = 0; i < 72; i++) {
    const a = (i / 72) * TWO_PI, r0 = i % 6 === 0 ? S * 0.24 : S * 0.262, r1 = S * 0.28;
    stroke(i % 12 === 0 ? '${acc}' : '${fg}'); strokeWeight(i % 6 === 0 ? 1.4 : 0.7);
    line(cos(a) * r0, sin(a) * r0, cos(a) * r1, sin(a) * r1);
  }
  // fg architectural colonnade & diagonal hatch plinth
  rotate(-t * 0.08);
  fill('${fg}'); noStroke(); rect(-S * 0.20, -S * 0.24, S * 0.18, S * 0.38);
  stroke('${hi}aa'); strokeWeight(1.0);
  for (let h = -S * 0.22; h < S * 0.12; h += 10) line(-S * 0.19, h, -S * 0.03, h + 14);
  noStroke(); fill('${acc}'); rect(-S * 0.06, -S * 0.11, S * 0.38, S * 0.075 + sin(t * 0.65) * 4);
  fill('${hi}'); rect(S * 0.04, S * 0.01, S * 0.22, S * 0.022);
  for (let b = 0; b < 6; b++) { fill('${bg}'); rect(-S * 0.17 + b * S * 0.024, -S * 0.20, S * 0.010, S * 0.18); }
  pop();
  // micro grain & datum ticks
  noStroke();
  for (const g of grains) {
    const gx = ((g.x + t * g.sp) % 1) * width, gy = g.y * height + sin(t * 0.9 + g.ph) * 5;
    fill(g.r > 3.3 ? '${acc}' : '${fg}');
    circle(gx, gy, g.r * (0.65 + 0.35 * sin(t + g.ph)));
  }
}`;
  }

  if (d === 'cinema') {
    const wantsHud = briefWantsInstrumentHud(text);
    const optics = {
      bg,
      barrel: wantsHud ? 0.035 : 0,
      grain: Number((0.026 + ((vec.seed >>> 3) % 5) * 0.006).toFixed(3)),
      vignette: Number((0.14 + ((vec.seed >>> 6) % 4) * 0.03).toFixed(2)),
      bloom: Number((0.12 + ((vec.seed >>> 9) % 4) * 0.03).toFixed(2)),
      graticule: wantsHud ? 0.18 : 0,
    };
    const rootMidi = 42 + (vec.seed % 10);
    const act1Hud = wantsHud
      ? `s.draw.reticle(s.layers.hud, 1110, 128, 38, { rings: 2, ticks: 12, angle: s.t * 0.35, color: s.rgba(s.palette[1], 0.65), label: 'CH-01' });`
      : `s.draw.swissTitle(s.layers.hud, '01 / ESTABLISH', 88, 66, { size: 14, color: s.palette[0], bgColor: s.palette[1], align: 'left', tracking: 2.2, progress: 1, mode: 'stamp' });`;
    const act2Hud = wantsHud
      ? `s.draw.blueprintDimension(s.layers.hud, 280, 626, 980, 626, '${music.bpm} BPM / ${music.scale.toUpperCase()}', { color: s.palette[1], offset: 16 });`
      : `s.draw.swissTitle(s.layers.hud, '02 / DETAIL', 88, 66, { size: 14, color: s.palette[0], bgColor: s.palette[1], align: 'left', tracking: 2.2, progress: 1, mode: 'stamp' });`;
    const act3Hud = `s.draw.swissTitle(s.layers.hud, '${music.bpm} BPM · ${music.scale.toUpperCase()}', 88, 650, { size: 14, color: s.palette[0], bgColor: s.palette[1], align: 'left', tracking: 2, progress: 1, mode: 'stamp' });`;
    return `// BLUEPRINT: 3-act wide->insert->lockup artisan ${vec.spatialTopology} monograph film (seed ${vec.seed})
// PALETTE: ${pal.join(', ')}
// LAYERS: bg editorialGrid, contours & halftone wash | mid streamlines, architecturalRelief joinery & guilloche | fg calibrated vernierDial, relief plates & high-contrast swissTitle | hud crisp folio stamp
// ACTS: establish (0-3.4s wide architectural plate) -> insert (3.4-6.8s watchmaker vernier detail) -> lockup (6.8-10s monograph resting plate)
const stage = SinterCinema.create({ width: 1280, height: 720, fps: 30, duration: 10, seed: ${vec.seed}, style: 'custom', optics: ${JSON.stringify(optics)}, palette: ${JSON.stringify(pal)}, bpm: ${music.bpm} });
stage.act('establish', 0, 3.4, { transition: 'cut' }, (ctx, s) => {
  s.cam.begin(ctx, { zoom: 1 + s.ease.outExpo(s.p) * 0.04, x: -12 + s.ease.inOutCubic(s.p) * 14 }, s.t);
  s.draw.editorialGrid(s.layers.bg, { cols: 12, rows: 6, marginX: 64, marginY: 48, color: s.palette[1], alpha: 0.16 });
  s.draw.contourLines(s.layers.bg, (u, v) => Math.sin(u * 9 + s.t * 0.24) * 0.55 + Math.cos(v * 7 - 0.3) * 0.35 + (v - 0.5) * 0.8, { levels: 12, color: s.rgba(s.palette[2], 0.36), cols: 56, rows: 32 });
  s.draw.halftoneField(s.layers.bg, 760, 72, 456, 360, (u, v) => Math.max(0, 0.85 - Math.hypot(u - 0.5, v - 0.5) * 1.45), { step: 14, color: s.rgba(s.palette[2], 0.22) });
  s.draw.fieldStreamlines(s.layers.mid, (u, v) => [Math.cos(v * 5 + s.t * 0.14) * 0.9, Math.sin(u * 4 - s.t * 0.12) * 0.42], { count: 36, steps: 26, color: s.rgba(s.palette[2], 0.34), lineWidth: 1.1 });
  s.draw.architecturalRelief(s.layers.mid, 128, 176, 384, 342, { steps: 4, fill: s.palette[2], bevelColor: s.palette[4], stroke: s.palette[1], shadowOffset: [12, 14], hatchSpacing: 10, hatchHeight: 150 });
  s.draw.architecturalRelief(s.layers.mid, 882, 134, 272, 146, { steps: 3, fill: s.palette[4], bevelColor: s.palette[0], stroke: s.palette[1], shadowOffset: [8, 10], hatchSpacing: 11, hatchHeight: 56, hatchPosition: 'top' });
  s.draw.ornamentGuilloche(s.layers.mid, 686, 346, 178, 62, 74, 10, { color: s.rgba(s.palette[3], 0.52), width: 1.1, progress: Math.min(1, s.p * 1.6) });
  s.draw.vernierDial(s.layers.fg, 686, 346, 198, { rings: 3, majorTicks: 12, minorTicks: 72, angle: s.t * 0.08, needleAngle: -Math.PI * 0.42 + s.ease.inOutCubic(s.p) * 1.1, color: s.palette[1], accentColor: s.palette[3] });
  s.draw.cutoutPolygon(s.layers.fg, [[192, 232], [352, 232], [326, 466], [174, 466]], { fill: s.palette[0], shadowOffset: [5, 6], shadowColor: s.rgba(s.palette[1], 0.24) });
  s.draw.crossHatch(s.layers.fg, 192, 248, 124, 120, { spacing: 7, angle: Math.PI / 4, color: s.rgba(s.palette[1], 0.34), lineWidth: 0.9 });
  s.draw.swissTitle(s.layers.fg, '${display}', 92, 600, { size: 78, color: s.palette[1], accentColor: s.palette[3], subColor: s.palette[1], align: 'left', progress: s.p, mode: 'mask-rise', sub: '${labels[1]} · ${labels[2]}' });
  s.cam.end(ctx);
  ${act1Hud}
});
stage.act('insert', 3.4, 6.8, { transition: 'wipe', transitionDuration: 0.32 }, (ctx, s) => {
  s.cam.begin(ctx, { zoom: 1.14 + s.ease.outQuart(s.p) * 0.06, x: -72, y: 12 }, s.t);
  s.draw.editorialGrid(s.layers.bg, { cols: 16, rows: 9, marginX: 52, marginY: 44, color: s.palette[1], alpha: 0.14 });
  s.draw.fieldStreamlines(s.layers.bg, (u, v) => [Math.cos(v * 6 + s.t * 0.2), Math.sin(u * 7 - s.t * 0.18) * 0.72], { count: 60, steps: 30, color: s.rgba(s.palette[2], 0.44), lineWidth: 1.35 });
  s.draw.contourLines(s.layers.bg, (u, v) => Math.sin(Math.hypot(u - 0.56, v - 0.48) * 18 - s.t * 0.6), { levels: 10, color: s.rgba(s.palette[3], 0.26), cols: 56, rows: 32 });
  s.draw.architecturalRelief(s.layers.mid, 250, 118, 520, 444, { steps: 5, fill: s.palette[3], bevelColor: s.palette[4], stroke: s.palette[1], shadowOffset: [14, 14], hatchSpacing: 8, hatchHeight: 164 });
  s.draw.ornamentGuilloche(s.layers.mid, 680, 340, 212, 58, 92, 12, { color: s.rgba(s.palette[0], 0.55), width: 1.25, progress: 1 });
  s.draw.vernierDial(s.layers.fg, 680, 340, 236, { rings: 4, majorTicks: 16, minorTicks: 96, angle: -s.t * 0.11, needleAngle: -Math.PI * 0.15 + s.ease.outExpo(s.p) * 1.4, color: s.palette[1], accentColor: s.palette[4] });
  s.draw.cutoutPolygon(s.layers.fg, [[304, 178], [468, 178], [448, 502], [304, 502]], { fill: s.palette[1], shadowOffset: [6, 7], shadowColor: s.rgba(s.palette[0], 0.2) });
  s.draw.crossHatch(s.layers.fg, 322, 206, 112, 224, { spacing: 8, angle: -Math.PI / 5, color: s.rgba(s.palette[4], 0.45), lineWidth: 1.0 });
  s.cam.end(ctx);
  s.draw.swissTitle(s.layers.hud, '${labels[2].toUpperCase()}', 88, 636, { size: 24, color: s.palette[1], accentColor: s.palette[3], subColor: s.palette[1], align: 'left', progress: s.p, mode: 'mask-rise', sub: '${labels[0]} · ${labels[3]}' });
  ${act2Hud}
});
stage.act('lockup', 6.8, 10, { transition: 'cut' }, (ctx, s) => {
  s.draw.editorialGrid(s.layers.bg, { cols: 12, rows: 6, marginX: 64, marginY: 48, color: s.palette[1], alpha: 0.16 });
  s.draw.contourLines(s.layers.bg, (u, v) => Math.cos(u * 7 + 0.4) * Math.sin(v * 6) + (u - 0.5) * 0.35, { levels: 10, color: s.rgba(s.palette[2], 0.28), cols: 48, rows: 28 });
  s.draw.fieldStreamlines(s.layers.bg, (u, v) => [Math.sin(v * 4 + 0.8), Math.cos(u * 5) * 0.42], { count: 28, steps: 22, color: s.rgba(s.palette[2], 0.22), lineWidth: 1.0 });
  s.draw.architecturalRelief(s.layers.mid, 88, 212, 718, 268, { steps: 3, fill: s.palette[0], bevelColor: s.palette[3], stroke: s.palette[1], shadowOffset: [10, 12], hatchSpacing: 12, hatchHeight: 54 });
  s.draw.layeredPlate(s.layers.mid, (c) => { c.rect(88, 126, 336, 48); }, { fill: s.palette[2], stroke: s.palette[1], shadowOffset: [4, 5], inkOffset: [3, -3], inkColor: s.palette[4] });
  s.draw.cutoutPolygon(s.layers.fg, [[856, 98], [1188, 98], [1124, 608], [818, 608]], { fill: s.palette[3], shadowOffset: [0, 0] });
  s.draw.vernierDial(s.layers.fg, 1004, 344, 126, { rings: 3, majorTicks: 12, minorTicks: 72, angle: s.t * 0.05, needleAngle: -Math.PI * 0.32, color: s.palette[0], accentColor: s.palette[1], labels: true });
  s.draw.ornamentGuilloche(s.layers.fg, 1004, 344, 92, 34, 42, 8, { color: s.rgba(s.palette[1], 0.62), width: 1.0, progress: 1 });
  s.draw.swissTitle(s.layers.fg, '${display}', 124, 348, { size: 84, color: s.palette[1], accentColor: s.palette[3], subColor: s.palette[1], align: 'left', progress: s.p, mode: 'mask-rise', sub: '${labels[0]} — ${labels[3]}' });
  ${act3Hud}
});
stage.score({ bpm: ${music.bpm}, rootMidi: ${rootMidi}, scale: ${JSON.stringify(music.scale)}, arcSwell: true, voices: [{ type: 'warm-pad', pattern: [1, 0, 0, 0, 0, 0, 1, 0], gain: 0.18 }, { type: 'pluck', euclid: [${music.euclidean.steps}, ${music.euclidean.pulses}, ${music.euclidean.rotation}], gain: 0.2 }, { type: 'bell', pattern: [0, 0, 1, 0, 0, 0, 0, 1], gain: 0.12 }, { type: 'sub', pattern: [1, 0, 0, 0, 0, 0, 0, 0], gain: 0.22 }] });`;
  }

  if (d === 'shader' || d === 'glsl') {
    const speed = (0.1 + (vec.seed % 11) * 0.012).toFixed(3);
    const freq = (2.8 + vec.symmetryOrder * 0.45).toFixed(1);
    return `precision mediump float;
uniform vec2 u_resolution;
uniform float u_time;
uniform vec2 u_mouse;
// Palette: ${pal.join(', ')} (tempo ${music.bpm} BPM)
float sdBox(vec2 p, vec2 b) { vec2 d = abs(p) - b; return length(max(d, 0.0)) + min(max(d.x, d.y), 0.0); }
float hash(vec2 p) { p = fract(p * vec2(123.34, 456.21)); p += dot(p, p + 45.32); return fract(p.x * p.y); }
float noise(vec2 p) {
  vec2 i = floor(p), f = fract(p);
  f = f * f * (3.0 - 2.0 * f);
  return mix(mix(hash(i), hash(i + vec2(1.0, 0.0)), f.x), mix(hash(i + vec2(0.0, 1.0)), hash(i + vec2(1.0, 1.0)), f.x), f.y);
}
float fbm(vec2 p) {
  float v = 0.0, a = 0.52;
  for (int i = 0; i < 4; i++) { v += a * (1.0 - abs(noise(p) * 2.0 - 1.0)); p = p * 2.07 + vec2(11.3, 5.7); a *= 0.48; }
  return v;
}
void main() {
  vec2 p = (gl_FragCoord.xy - 0.5 * u_resolution) / u_resolution.y;
  float t = u_time * ${speed};
  vec2 q = vec2(fbm(p * 2.1 + vec2(t, -0.4 * t)), fbm(p * 2.1 + vec2(-1.7, 3.2 - t * 0.3)));
  float ridgeField = fbm(p * ${freq} + q * 1.15);
  float contourLines = abs(fract(ridgeField * 10.0) - 0.5);
  float contourInk = 1.0 - smoothstep(0.03, 0.09, contourLines);
  vec2 off = p - vec2(-0.18, -0.02);
  float monolith = sdBox(off, vec2(0.22, 0.38)) - 0.012;
  float bevel = smoothstep(0.0, 0.035, -monolith) * (1.0 - smoothstep(0.035, 0.06, -monolith));
  float dialDist = length(p - vec2(0.18, 0.02));
  float ring = 1.0 - smoothstep(0.004, 0.009, abs(dialDist - 0.28));
  float ang = atan(p.y - 0.02, p.x - 0.18);
  float ticks = (1.0 - smoothstep(0.02, 0.08, abs(sin(ang * 18.0)))) * step(0.245, dialDist) * step(dialDist, 0.285);
  float beam = sdBox(p - vec2(0.12, 0.12 + 0.03 * sin(t * 2.0)), vec2(0.42, 0.065));
  float grain = (hash(gl_FragCoord.xy + fract(t) * 19.0) - 0.5) * 0.028;
  vec3 bgCol = ${hexToUnitVec3(bg)};
  vec3 midCol = ${hexToUnitVec3(mid)};
  vec3 accCol = ${hexToUnitVec3(acc)};
  vec3 fgCol = ${hexToUnitVec3(fg)};
  vec3 hiCol = ${hexToUnitVec3(hi)};
  vec3 col = mix(bgCol, midCol, smoothstep(0.28, 0.90, ridgeField) * 0.58);
  col = mix(col, fgCol, contourInk * 0.36);
  float shadow = smoothstep(0.0, 0.12, sdBox(off - vec2(0.03, -0.03), vec2(0.22, 0.38)));
  col = mix(col * 0.78, col, shadow);
  col = mix(col, fgCol, 1.0 - smoothstep(-0.003, 0.004, monolith));
  col = mix(col, hiCol, bevel * 0.65);
  col = mix(col, accCol, (1.0 - smoothstep(-0.003, 0.004, beam)));
  col = mix(col, fgCol, max(ring, ticks) * 0.88);
  col = max(col + grain, bgCol * 0.16 + vec3(0.04));
  col = col / (1.0 + col * 0.24);
  col = pow(clamp(col, 0.0, 1.0), vec3(1.0 / 2.2));
  gl_FragColor = vec4(col, 1.0);
}`;
  }

  if (d === 'three') {
    const slabH = (1.6 + (vec.seed % 6) * 0.18).toFixed(2);
    const beamSpan = (2.8 + (vec.seed % 5) * 0.22).toFixed(2);
    return `// Parametric Three.js colonnade & cantilevered pavilion (${vec.spatialTopology}, palette ${pal.join(', ')})
const scene = new THREE.Scene();
scene.background = new THREE.Color(${hexTo0x(bg)});
scene.fog = new THREE.Fog(${hexTo0x(bg)}, 11, 28);
const camera = new THREE.PerspectiveCamera(40, window.innerWidth / window.innerHeight, 0.1, 100);
camera.position.set(5.2, 3.0, 6.2);
camera.lookAt(-0.15, 1.05, 0);
const renderer = new THREE.WebGLRenderer({ antialias: true });
renderer.setSize(window.innerWidth, window.innerHeight);
renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
renderer.shadowMap.enabled = true;
renderer.shadowMap.type = THREE.PCFSoftShadowMap;
renderer.toneMapping = THREE.ACESFilmicToneMapping;
renderer.toneMappingExposure = 1.08;
document.body.appendChild(renderer.domElement);
scene.add(new THREE.HemisphereLight(${hexTo0x(hi)}, ${hexTo0x(mid)}, 0.58));
const key = new THREE.DirectionalLight(0xfff5e4, 1.85);
key.position.set(6.0, 8.2, 4.2); key.castShadow = true; key.shadow.mapSize.set(1024, 1024);
scene.add(key);
const rim = new THREE.DirectionalLight(${hexTo0x(mid)}, 0.78);
rim.position.set(-5.4, 3.0, -4.8); scene.add(rim);
const ground = new THREE.Mesh(new THREE.PlaneGeometry(48, 48), new THREE.MeshStandardMaterial({ color: ${hexTo0x(bg)}, roughness: 0.94, metalness: 0.02 }));
ground.rotation.x = -Math.PI / 2; ground.receiveShadow = true; scene.add(ground);
const stoneMat = new THREE.MeshStandardMaterial({ color: ${hexTo0x(fg)}, roughness: 0.74, metalness: 0.08 });
const midMat = new THREE.MeshStandardMaterial({ color: ${hexTo0x(mid)}, roughness: 0.82, metalness: 0.05 });
const accMat = new THREE.MeshStandardMaterial({ color: ${hexTo0x(acc)}, roughness: 0.44, metalness: 0.16 });
const metalMat = new THREE.MeshStandardMaterial({ color: ${hexTo0x(hi)}, roughness: 0.34, metalness: 0.62 });
const pavilion = new THREE.Group();
// Stepped plinth terrace
for (let s = 0; s < 3; s++) {
  const step = new THREE.Mesh(new THREE.BoxGeometry(5.0 - s * 0.45, 0.14, 3.2 - s * 0.28), midMat);
  step.position.set(-0.2, 0.07 + s * 0.14, 0); step.castShadow = true; step.receiveShadow = true; pavilion.add(step);
}
const baseY = 0.42;
const monolith = new THREE.Mesh(new THREE.BoxGeometry(1.05, ${slabH}, 1.55), stoneMat);
monolith.position.set(-1.35, baseY + ${slabH} / 2, -0.15); monolith.castShadow = true; monolith.receiveShadow = true; pavilion.add(monolith);
// Vertical skylight louver fins
for (let i = 0; i < 7; i++) {
  const fin = new THREE.Mesh(new THREE.BoxGeometry(0.08, ${slabH} * 0.82, 0.36), stoneMat);
  fin.position.set(-0.45 + i * 0.36, baseY + ${slabH} * 0.41, -0.78); fin.castShadow = true; fin.receiveShadow = true; pavilion.add(fin);
}
const cantilever = new THREE.Mesh(new THREE.BoxGeometry(${beamSpan}, 0.28, 1.05), accMat);
cantilever.position.set(0.32, baseY + ${slabH} - 0.14, 0.12); cantilever.castShadow = true; cantilever.receiveShadow = true; pavilion.add(cantilever);
// Structural metallic tie-rods & brass columns
for (let c = 0; c < 3; c++) {
  const rod = new THREE.Mesh(new THREE.CylinderGeometry(0.055, 0.068, ${slabH} - 0.28, 24), metalMat);
  rod.position.set(0.65 + c * 0.48, baseY + (${slabH} - 0.28) / 2, 0.42); rod.castShadow = true; pavilion.add(rod);
}
const oculus = new THREE.Mesh(new THREE.TorusGeometry(0.46, 0.04, 16, 48), metalMat);
oculus.rotation.x = Math.PI / 2; oculus.position.set(0.55, baseY + ${slabH} + 0.02, 0.12); pavilion.add(oculus);
scene.add(pavilion);
const clock = new THREE.Clock();
function animate() {
  requestAnimationFrame(animate);
  const t = clock.getElapsedTime();
  camera.position.x = 5.2 + Math.sin(t * 0.22) * 0.9;
  camera.position.z = 6.2 + Math.cos(t * 0.18) * 0.6;
  camera.lookAt(-0.15, 1.1, 0);
  cantilever.position.y = baseY + ${slabH} - 0.14 + Math.sin(t * 0.55) * 0.025;
  oculus.rotation.z = t * 0.18;
  renderer.render(scene, camera);
}
animate();`;
  }

  if (d === 'svg') {
    const splitX = Math.round(1280 * focalX);
    const dialCx = focalX < 0.5 ? 920 : 340;
    const ticks: string[] = [];
    for (let i = 0; i < 72; i++) {
      const a = (i / 72) * Math.PI * 2;
      const r0 = i % 6 === 0 ? 156 : 168;
      const r1 = 180;
      const x1 = (dialCx + Math.cos(a) * r0).toFixed(1);
      const y1 = (310 + Math.sin(a) * r0).toFixed(1);
      const x2 = (dialCx + Math.cos(a) * r1).toFixed(1);
      const y2 = (310 + Math.sin(a) * r1).toFixed(1);
      ticks.push(`<line x1="${x1}" y1="${y1}" x2="${x2}" y2="${y2}" stroke="${i % 12 === 0 ? acc : fg}" stroke-width="${i % 6 === 0 ? 1.8 : 0.9}"/>`);
    }
    const louvers: string[] = [];
    for (let i = 0; i < 9; i++) {
      louvers.push(`<rect x="${84 + i * 28}" y="158" width="12" height="248" fill="${bg}" fill-opacity="0.9"/>`);
    }
    const barY = Math.round(720 * (focalY - 0.08));
    return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 1280 720">
  <defs>
    <!-- PALETTE: ${pal.join(', ')} -->
    <linearGradient id="planeShade" x1="0" y1="0" x2="1" y2="1"><stop offset="0%" stop-color="${bg}"/><stop offset="100%" stop-color="${mid}" stop-opacity="0.22"/></linearGradient>
    <pattern id="diagHatch" width="10" height="10" patternUnits="userSpaceOnUse" patternTransform="rotate(45)"><line x1="0" y1="0" x2="0" y2="10" stroke="${fg}" stroke-opacity="0.28" stroke-width="1.2"/></pattern>
  </defs>
  <g id="macro">
    <rect x="0" y="0" width="1280" height="720" fill="url(#planeShade)"/>
    <rect x="${splitX - 230}" y="0" width="230" height="720" fill="${mid}" fill-opacity="0.20"/>
    <rect x="64" y="132" width="320" height="310" fill="${fg}"/>
    <rect x="64" y="132" width="320" height="310" fill="url(#diagHatch)" opacity="0.45"/>
    ${louvers.join('')}
    <rect x="84" y="${barY}" width="${Math.min(720, splitX + 180)}" height="62" fill="${acc}"/>
    <rect x="84" y="${barY + 62}" width="${Math.min(720, splitX + 180)}" height="8" fill="${hi}"/>
  </g>
  <g id="meso">
    <g stroke="${fg}" stroke-opacity="0.22" stroke-width="0.9">
      <line x1="64" y1="54" x2="1216" y2="54"/><line x1="64" y1="556" x2="1216" y2="556"/>
      <line x1="${splitX}" y1="0" x2="${splitX}" y2="720"/><line x1="64" y1="472" x2="1216" y2="472"/>
      <line x1="64" y1="54" x2="64" y2="690"/><line x1="1216" y1="54" x2="1216" y2="690"/>
    </g>
    <circle cx="${dialCx}" cy="310" r="180" fill="none" stroke="${fg}" stroke-width="1.6"/>
    <circle cx="${dialCx}" cy="310" r="142" fill="none" stroke="${mid}" stroke-width="1.2" stroke-dasharray="4 4"/>
    <circle cx="${dialCx}" cy="310" r="96" fill="${mid}" fill-opacity="0.16" stroke="${fg}" stroke-width="1.1"/>
    ${ticks.join('')}
    <line x1="${dialCx - 120}" y1="310" x2="${dialCx + 120}" y2="310" stroke="${fg}" stroke-opacity="0.55" stroke-width="0.9"/>
    <line x1="${dialCx}" y1="190" x2="${dialCx}" y2="430" stroke="${fg}" stroke-opacity="0.55" stroke-width="0.9"/>
    <line x1="${dialCx}" y1="310" x2="${dialCx + 114}" y2="218" stroke="${acc}" stroke-width="2.4"/>
    <circle cx="${dialCx}" cy="310" r="6" fill="${acc}"/>
  </g>
  <g id="micro" fill="${fg}" font-family="'Bricolage Grotesque', ui-sans-serif, sans-serif">
    <text x="64" y="632" font-size="62" font-weight="800" letter-spacing="-1.5">${display}</text>
    <text x="64" y="668" font-size="13.5" font-family="'IBM Plex Mono', ui-monospace, monospace" opacity="0.88">${labels[0].toUpperCase()} / ${labels[1].toUpperCase()} · ${labels[2].toUpperCase()} · ${music.bpm} BPM</text>
    <text x="1216" y="668" text-anchor="end" font-size="13" font-family="'IBM Plex Mono', ui-monospace, monospace" opacity="0.82">PLATE 01 · SEED ${vec.seed}</text>
  </g>
</svg>`;
  }

  if (d === 'hydra') {
    const r = parseHexColor(acc);
    const r2 = parseHexColor(mid);
    const r3 = parseHexColor(hi);
    return `noise(${4 + (vec.seed % 5)}, 0.05)
  .scale(1.6, 1.15)
  .thresh(0.46, 0.06)
  .color(${(r2.r / 255).toFixed(2)}, ${(r2.g / 255).toFixed(2)}, ${(r2.b / 255).toFixed(2)})
  .layer(
    shape(4, 0.42, 0.01)
      .scrollX(0.18)
      .rotate(0.08, 0.04)
      .color(${(r.r / 255).toFixed(2)}, ${(r.g / 255).toFixed(2)}, ${(r.b / 255).toFixed(2)})
      .mask(voronoi(${5 + vec.symmetryOrder}, 0.12).thresh(0.42, 0.04))
  )
  .add(noise(14, 0.02).thresh(0.72, 0.05).color(${(r3.r / 255).toFixed(2)}, ${(r3.g / 255).toFixed(2)}, ${(r3.b / 255).toFixed(2)}), 0.25)
  .saturate(1.22)
  .contrast(1.38)
  .out(o0)
render(o0);`;
  }

  if (d === 'kinetic') {
    const maxRem = display.length > 10 ? 4.4 : display.length >= 7 ? 5.6 : 8.2;
    const vw = display.length > 10 ? 5.2 : display.length >= 7 ? 6.6 : 9.8;
    const chars = display.split('').map((ch, i) => `<span style="animation-delay:${(i * 0.065).toFixed(3)}s">${ch}</span>`).join('');
    const meterBars = Array.from({ length: 12 }, (_, i) => `<span style="height:${24 + ((i * 29 + vec.seed) % 68)}%;animation-delay:${(i * 0.05).toFixed(2)}s"></span>`).join('');
    return `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8">
  <title>${display}</title>
  <style>
    * { box-sizing: border-box; margin: 0; padding: 0; }
    html, body { width: 100%; height: 100%; overflow: hidden; background: ${bg}; color: ${fg}; font-family: 'Bricolage Grotesque', ui-sans-serif, system-ui, sans-serif; }
    .sheet { width: 100vw; height: 100vh; padding: 5vh 5vw; display: grid; grid-template-columns: 1.55fr 1fr; grid-template-rows: auto 1fr auto; gap: 3vh 4vw; background-image: linear-gradient(to right, ${fg}12 1px, transparent 1px), linear-gradient(to bottom, ${fg}10 1px, transparent 1px); background-size: 8.333% 100%, 100% 16.666%; }
    .index { grid-column: 1 / -1; display: flex; justify-content: space-between; font: 600 12.5px/1 'IBM Plex Mono', ui-monospace, monospace; letter-spacing: 0.14em; text-transform: uppercase; border-bottom: 1.5px solid ${fg}; padding-bottom: 12px; }
    .stage-left { grid-column: 1; display: grid; align-content: end; gap: 18px; }
    .folio { font: 600 clamp(2.4rem, 5vw, 4.2rem)/0.9 'IBM Plex Mono', ui-monospace, monospace; color: ${mid}; opacity: 0.48; letter-spacing: -0.05em; }
    .headline { white-space: nowrap; font-size: clamp(2.6rem, ${vw}vw, ${maxRem}rem); font-weight: 800; line-height: 0.92; letter-spacing: -0.04em; overflow: hidden; }
    .headline span { display: inline-block; animation: plate-in 4.2s cubic-bezier(0.22, 1, 0.36, 1) both; }
    .headline span:nth-child(2n) { color: ${acc}; }
    .column { grid-column: 2; align-self: stretch; display: grid; align-content: space-between; gap: 18px; border-left: 1.5px solid ${fg}; padding-left: 24px; }
    .rotor { width: 100%; max-width: 240px; aspect-ratio: 1; justify-self: start; }
    .rotor .dial { transform-origin: 90px 90px; animation: vernier-turn 16s linear both; }
    .meters { display: flex; align-items: flex-end; gap: 5px; height: 74px; border-bottom: 1px solid ${fg}; padding-bottom: 4px; }
    .meters span { flex: 1; background: ${mid}; transform-origin: bottom center; animation: rise-bar 1.8s cubic-bezier(0.16, 1, 0.3, 1) both; }
    .meters span:nth-child(3n) { background: ${acc}; }
    .note { font: 400 14.5px/1.45 'Plus Jakarta Sans', ui-sans-serif, sans-serif; max-width: 30ch; }
    .foot { grid-column: 1 / -1; display: flex; justify-content: space-between; font: 600 12px/1 'IBM Plex Mono', ui-monospace, monospace; border-top: 1.5px solid ${fg}; padding-top: 10px; opacity: 0.88; }
    @keyframes plate-in { 0% { opacity: 0; clip-path: inset(100% 0 0 0); transform: translate3d(0, 26%, 0); } 28%, 100% { opacity: 1; clip-path: inset(0 0 0 0); transform: translate3d(0, 0, 0); } }
    @keyframes rise-bar { 0% { transform: scaleY(0.1); } 100% { transform: scaleY(1); } }
    @keyframes vernier-turn { 0% { transform: rotate(-22deg); } 100% { transform: rotate(18deg); } }
  </style>
</head>
<body>
  <main class="sheet">
    <header class="index"><span>${labels[0]} / ${labels[1]}</span><span>PLATE 01 · ${music.bpm} BPM</span></header>
    <section class="stage-left">
      <div class="folio">${String(vec.seed % 99).padStart(2, '0')}</div>
      <h1 class="headline">${chars}</h1>
    </section>
    <aside class="column">
      <svg class="rotor" viewBox="0 0 180 180" aria-hidden="true">
        <circle cx="90" cy="90" r="78" fill="none" stroke="${fg}" stroke-width="1.4"/>
        <circle cx="90" cy="90" r="56" fill="none" stroke="${mid}" stroke-dasharray="3 3" stroke-width="1"/>
        <g class="dial">
          <line x1="90" y1="12" x2="90" y2="30" stroke="${acc}" stroke-width="2.2"/>
          <line x1="90" y1="150" x2="90" y2="168" stroke="${fg}" stroke-width="1.4"/>
          <line x1="12" y1="90" x2="30" y2="90" stroke="${fg}" stroke-width="1.4"/>
          <line x1="150" y1="90" x2="168" y2="90" stroke="${fg}" stroke-width="1.4"/>
          <line x1="90" y1="90" x2="142" y2="46" stroke="${acc}" stroke-width="2"/>
          <circle cx="90" cy="90" r="4" fill="${acc}"/>
        </g>
      </svg>
      <div class="meters">${meterBars}</div>
      <p class="note">${labels[2]} aligned on a 12-column Swiss datum. ${labels[3]} enters with clipped vertical motion and rests cleanly inside the safe margin.</p>
    </aside>
    <footer class="foot"><span>${vec.spatialTopology}</span><span>SEED ${vec.seed}</span></footer>
  </main>
</body>
</html>`;
  }

  if (d === 'dataviz') {
    const rows = labels.map((lbl, i) => {
      const val = 148 - i * 21 + ((vec.seed >>> i) % 15);
      const spread = 8 + ((vec.seed >>> (i + 3)) % 11);
      const spark = Array.from({ length: 6 }, (_, k) => Math.max(12, Math.round(val * (0.68 + 0.06 * k + (((vec.seed + i * 7 + k * 13) % 9) - 4) * 0.03))));
      return { label: lbl, value: val, lo: Math.max(0, val - spread), hi: val + spread, delta: val - 96, spark };
    });
    const targetVal = 96;
    return `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8">
  <title>${display} metrics</title>
  <script src="/vendor/d3/7.9.0/d3.min.js"></script>
  <style>
    * { box-sizing: border-box; }
    body { margin: 0; padding: 34px 44px; background: ${bg}; color: ${fg}; font-family: 'Plus Jakarta Sans', ui-sans-serif, system-ui, sans-serif; }
    h1 { margin: 0 0 6px; font-family: 'Bricolage Grotesque', ui-sans-serif, sans-serif; font-size: 32px; letter-spacing: -0.02em; }
    p.lead { margin: 0 0 22px; color: ${fg}; opacity: 0.78; font-size: 13.5px; }
    svg { display: block; width: 100%; max-width: 980px; height: auto; }
  </style>
</head>
<body>
  <h1>${display} comparative load</h1>
  <p class="lead">Peak load (${acc}), above REF ${targetVal} (${hi}), below threshold (${mid}), with 90% CI whiskers &amp; 6-period sparklines &mdash; Seed ${vec.seed}.</p>
  <div id="chart"></div>
  <script>
    const data = ${JSON.stringify(rows)};
    const colorFor = (d, i) => i === 0 ? '${acc}' : (d.value >= ${targetVal} ? '${hi}' : '${mid}');
    const margin = { top: 34, right: 196, bottom: 44, left: 132 };
    const W = 940, H = 380, iw = W - margin.left - margin.right, ih = H - margin.top - margin.bottom;
    const maxV = Math.max(176, d3.max(data, d => d.hi) * 1.06);
    const x = d3.scaleLinear().domain([0, maxV]).range([0, iw]);
    const y = d3.scaleBand().domain(data.map(d => d.label)).range([0, ih]).padding(0.36);
    const svg = d3.select('#chart').append('svg').attr('viewBox', '0 0 ' + W + ' ' + H);
    const g = svg.append('g').attr('transform', 'translate(' + margin.left + ',' + margin.top + ')');
    g.append('g').selectAll('line.grid').data(x.ticks(5)).join('line').attr('x1', d => x(d)).attr('x2', d => x(d)).attr('y1', 0).attr('y2', ih).attr('stroke', '${fg}').attr('stroke-opacity', 0.12);
    g.append('rect').attr('x', x(${targetVal} - 8)).attr('width', x(${targetVal} + 8) - x(${targetVal} - 8)).attr('y', 0).attr('height', ih).attr('fill', '${mid}').attr('fill-opacity', 0.08);
    g.append('line').attr('x1', x(${targetVal})).attr('x2', x(${targetVal})).attr('y1', -10).attr('y2', ih + 4).attr('stroke', '${fg}').attr('stroke-dasharray', '4 4').attr('stroke-opacity', 0.65);
    g.append('text').attr('x', x(${targetVal})).attr('y', -15).attr('text-anchor', 'middle').attr('fill', '${fg}').attr('font-size', 11).attr('font-family', 'ui-monospace, monospace').text('REF ${targetVal}');
    g.append('text').attr('x', iw + 54).attr('y', -15).attr('fill', '${fg}').attr('font-size', 10.5).attr('font-family', 'ui-monospace, monospace').attr('opacity', 0.72).text('DELTA');
    g.append('text').attr('x', iw + 112).attr('y', -15).attr('fill', '${fg}').attr('font-size', 10.5).attr('font-family', 'ui-monospace, monospace').attr('opacity', 0.72).text('6-PERIOD');
    g.selectAll('rect.bar').data(data).join('rect').attr('class', 'bar').attr('y', d => y(d.label)).attr('height', y.bandwidth()).attr('x', 0).attr('width', d => x(d.value)).attr('fill', (d, i) => colorFor(d, i));
    g.selectAll('line.ci').data(data).join('line').attr('class', 'ci').attr('x1', d => x(d.lo)).attr('x2', d => x(d.hi)).attr('y1', d => y(d.label) + y.bandwidth() / 2).attr('y2', d => y(d.label) + y.bandwidth() / 2).attr('stroke', '${fg}').attr('stroke-width', 1.6);
    g.selectAll('circle.pt').data(data).join('circle').attr('cx', d => x(d.value)).attr('cy', d => y(d.label) + y.bandwidth() / 2).attr('r', 3.2).attr('fill', '${bg}').attr('stroke', '${fg}').attr('stroke-width', 1.4);
    g.selectAll('text.val').data(data).join('text').attr('class', 'val').attr('x', d => x(d.hi) + 8).attr('y', d => y(d.label) + y.bandwidth() / 2 + 4).attr('fill', '${fg}').attr('font-size', 12).attr('font-family', 'ui-monospace, monospace').text(d => d.value);
    g.selectAll('text.delta').data(data).join('text').attr('class', 'delta').attr('x', iw + 54).attr('y', d => y(d.label) + y.bandwidth() / 2 + 4).attr('fill', d => d.delta >= 0 ? '${acc}' : '${mid}').attr('font-size', 12).attr('font-weight', 700).attr('font-family', 'ui-monospace, monospace').text(d => (d.delta >= 0 ? '+' : '') + d.delta);
    data.forEach((d, idx) => {
      const sx = d3.scaleLinear().domain([0, d.spark.length - 1]).range([iw + 112, iw + 186]);
      const sy = d3.scaleLinear().domain([0, maxV]).range([y(d.label) + y.bandwidth() - 2, y(d.label) + 2]);
      const line = d3.line().x((_, i) => sx(i)).y(v => sy(v));
      g.append('path').datum(d.spark).attr('fill', 'none').attr('stroke', colorFor(d, idx)).attr('stroke-width', 1.8).attr('d', line);
      g.append('circle').attr('cx', sx(d.spark.length - 1)).attr('cy', sy(d.spark[d.spark.length - 1])).attr('r', 2.4).attr('fill', colorFor(d, idx));
    });
    g.append('g').call(d3.axisLeft(y).tickSize(0).tickPadding(14)).call(a => a.select('.domain').attr('stroke', '${fg}').attr('stroke-opacity', 0.45));
    g.append('g').attr('transform', 'translate(0,' + ih + ')').call(d3.axisBottom(x).ticks(5)).call(a => a.select('.domain').attr('stroke', '${fg}').attr('stroke-opacity', 0.45));
  </script>
</body>
</html>`;
  }

  if (d === 'strudel') {
    const bassNotes = music.chords.slice(0, 4).map(c => c.root.toLowerCase() + '2');
    const melNotes = music.chords.slice(0, 4).map(c => c.root.toLowerCase() + '4');
    const chordStr = `${bassNotes[0]} ~ ${bassNotes[1]} ${bassNotes[2]} ~ ${bassNotes[3] ?? bassNotes[0]} ~ ~`;
    const melStr = `~ ${melNotes[0]} ~ ${melNotes[2] ?? melNotes[0]} ${melNotes[1] ?? melNotes[0]} ~ ${melNotes[3] ?? melNotes[0]} ~`;
    return `setcpm(${music.cpm})
stack(
  s("bd(${music.euclidean.pulses},${music.euclidean.steps}) ~").gain(0.72).every(4, x => x.mask("1 0 1 1")),
  s("~ rim ~ [hh ~]").gain(0.28).room(0.16),
  note("${chordStr}").scale("${music.key}:${toStrudelScaleName(music.scale)}").s("triangle").lpf(sine.range(480, 1280).slow(4)).slow(2).gain(0.34).room(0.22),
  note("${melStr}").scale("${music.key}:${toStrudelScaleName(music.scale)}").s("sine").delay(0.25).delaytime(0.375).gain(0.22).room(0.26)
)`;
  }

  if (d === 'tone') {
    const notes = music.chords.map(c => `${c.root}4`);
    const bass = music.chords.map(c => `${c.root}2`);
    return `<!DOCTYPE html>
<html lang="en">
<head><meta charset="utf-8"><title>${display}</title><script src="/vendor/tone/14.8.49/Tone.js"></script></head>
<body style="background:${bg};color:${fg};font-family:'IBM Plex Mono',ui-monospace,monospace;padding:48px;margin:0">
<button id="play" style="padding:12px 22px;background:${acc};color:${bg};border:1px solid ${fg};font-weight:700;cursor:pointer">Play ${display}</button>
<script>
const limiter = new Tone.Limiter(-1).toDestination();
const filter = new Tone.Filter(1350, 'lowpass').connect(limiter);
const verb = new Tone.Reverb({ decay: 2.2, wet: 0.22 }).connect(filter);
const pad = new Tone.PolySynth(Tone.Synth, { oscillator: { type: 'triangle' }, envelope: { attack: 0.28, decay: 0.4, sustain: 0.32, release: 1.5 } }).connect(verb);
const pluck = new Tone.MonoSynth({ oscillator: { type: 'sine' }, envelope: { attack: 0.01, decay: 0.22, sustain: 0.06, release: 0.35 } }).connect(filter);
const sub = new Tone.MonoSynth({ oscillator: { type: 'triangle' }, envelope: { attack: 0.02, decay: 0.25, sustain: 0.4, release: 0.4 } }).connect(limiter);
Tone.Transport.bpm.value = ${music.bpm};
const motif = ${JSON.stringify([notes[0], null, notes[1] ?? notes[0], notes[2] ?? notes[0], null, notes[3] ?? notes[0], null, null])};
const bassLine = ${JSON.stringify([bass[0], null, null, bass[1] ?? bass[0], null, bass[2] ?? bass[0], null, null])};
const seq = new Tone.Sequence((time, note) => { if (note) pluck.triggerAttackRelease(note, '8n', time, 0.55); }, motif, '8n');
const bassSeq = new Tone.Sequence((time, note) => { if (note) sub.triggerAttackRelease(note, '4n', time, 0.38); }, bassLine, '8n');
const chords = new Tone.Sequence((time, note) => { if (note) pad.triggerAttackRelease([note], '2n', time, 0.32); }, [motif[0], null, motif[2], null], '2n');
seq.start(0); bassSeq.start(0); chords.start(0);
document.getElementById('play').addEventListener('click', async () => { await Tone.start(); Tone.Transport.start(); });
</script></body></html>`;
  }

  if (d === 'html') {
    return `<!DOCTYPE html>
<html lang="en">
<head><meta charset="utf-8"><title>${display}</title>
<style>
  :root { --bg: ${bg}; --fg: ${fg}; --mid: ${mid}; --acc: ${acc}; --hi: ${hi}; }
  * { box-sizing: border-box; margin: 0; padding: 0; }
  body { min-height: 100vh; background: var(--bg); color: var(--fg); font-family: 'Plus Jakarta Sans', ui-sans-serif, system-ui, sans-serif; display: grid; grid-template-columns: 1.55fr 1fr; background-image: linear-gradient(to right, ${fg}10 1px, transparent 1px), linear-gradient(to bottom, ${fg}0d 1px, transparent 1px); background-size: 8.333% 100%, 100% 16.666%; }
  .lead { padding: 6vh 5vw; display: flex; flex-direction: column; justify-content: space-between; border-right: 1px solid var(--fg); }
  .meta { display: flex; justify-content: space-between; font: 600 12px/1 'IBM Plex Mono', ui-monospace, monospace; letter-spacing: 0.12em; text-transform: uppercase; border-bottom: 1px solid var(--fg); padding-bottom: 10px; }
  h1 { font-family: 'Bricolage Grotesque', ui-sans-serif, sans-serif; font-size: clamp(3rem, 7vw, 5.8rem); line-height: 0.92; letter-spacing: -0.04em; }
  .spec { padding: 6vh 4vw; display: grid; align-content: space-between; gap: 18px; font: 500 12.5px/1.5 'IBM Plex Mono', ui-monospace, monospace; }
  .gauge { width: 100%; max-width: 240px; }
  .bar { height: 10px; background: var(--acc); width: 72%; }
  .coords { border-top: 1px solid var(--fg); padding-top: 10px; }
</style></head>
<body>
  <main class="lead">
    <div class="meta"><span>${labels[0]} / ${vec.spatialTopology}</span><span>${music.bpm} BPM</span></div>
    <h1>${display}</h1>
    <p>${labels[1]} &middot; ${labels[2]} architectural plate with calibrated cursor vernier.</p>
  </main>
  <aside class="spec">
    <svg class="gauge" viewBox="0 0 180 180" aria-hidden="true"><circle cx="90" cy="90" r="76" fill="none" stroke="${fg}" stroke-width="1.4"/><circle cx="90" cy="90" r="52" fill="none" stroke="${mid}" stroke-dasharray="3 3"/><line id="needle" x1="90" y1="90" x2="146" y2="54" stroke="${acc}" stroke-width="2.2"/><circle cx="90" cy="90" r="4" fill="${acc}"/></svg>
    <div><div class="bar"></div><p class="coords" id="readout">AZIMUTH 034.0&deg; &middot; SEED ${vec.seed}</p></div>
  </aside>
  <script>
    const needle = document.getElementById('needle');
    const readout = document.getElementById('readout');
    document.addEventListener('pointermove', (e) => {
      const deg = ((e.clientX / Math.max(1, innerWidth)) * 360) | 0;
      const rad = (deg * Math.PI) / 180;
      needle.setAttribute('x2', (90 + Math.cos(rad) * 66).toFixed(1));
      needle.setAttribute('y2', (90 + Math.sin(rad) * 66).toFixed(1));
      readout.textContent = 'AZIMUTH ' + String(deg).padStart(3, '0') + '.0° · SEED ${vec.seed}';
    });
  </script>
</body></html>`;
  }

  if (d === 'freeform' || d === 'custom') {
    return `<!DOCTYPE html>
<html lang="en">
<head><meta charset="utf-8"><title>${display}</title>
<style>html,body{margin:0;height:100%;overflow:hidden;background:${bg};}canvas{display:block;width:100vw;height:100vh;}</style>
</head>
<body><canvas id="stage"></canvas>
<script>
const canvas = document.getElementById('stage');
const ctx = canvas.getContext('2d');
let s = ${vec.seed >>> 0 || 1337};
const rand = () => { s = (s + 0x6d2b79f5) >>> 0; let t = Math.imul(s ^ (s >>> 15), 1 | s); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
const bars = Array.from({ length: 24 }, (_, i) => ({ x: 0.06 + i * 0.036, h: 0.18 + rand() * 0.44, ph: rand() * Math.PI * 2 }));
function resize() { canvas.width = Math.max(1, innerWidth); canvas.height = Math.max(1, innerHeight); }
addEventListener('resize', resize); resize();
function draw(ms) {
  const t = ms * 0.001, w = canvas.width, h = canvas.height, S = Math.min(w, h);
  ctx.fillStyle = '${bg}'; ctx.fillRect(0, 0, w, h);
  ctx.strokeStyle = '${fg}1e'; ctx.lineWidth = 1;
  for (let c = 1; c < 12; c++) { const gx = (w * c) / 12; ctx.beginPath(); ctx.moveTo(gx, 28); ctx.lineTo(gx, h - 28); ctx.stroke(); }
  for (let r = 1; r < 6; r++) { const gy = (h * r) / 6; ctx.beginPath(); ctx.moveTo(28, gy); ctx.lineTo(w - 28, gy); ctx.stroke(); }
  const cx = w * ${focalX}, cy = h * ${focalY};
  ctx.save(); ctx.translate(cx, cy); ctx.strokeStyle = '${fg}88'; ctx.lineWidth = 1.4;
  ctx.beginPath(); ctx.arc(0, 0, S * 0.28, 0, Math.PI * 2); ctx.stroke();
  ctx.rotate(t * 0.12);
  for (let i = 0; i < 60; i++) { const a = (i / 60) * Math.PI * 2; ctx.beginPath(); ctx.moveTo(Math.cos(a) * S * (i % 5 === 0 ? 0.24 : 0.26), Math.sin(a) * S * (i % 5 === 0 ? 0.24 : 0.26)); ctx.lineTo(Math.cos(a) * S * 0.28, Math.sin(a) * S * 0.28); ctx.stroke(); }
  ctx.restore();
  for (const b of bars) {
    const bh = h * b.h * (0.85 + 0.15 * Math.sin(t * 0.9 + b.ph));
    ctx.fillStyle = b.x > 0.62 ? '${acc}' : '${mid}';
    ctx.fillRect(b.x * w, h * 0.80 - bh, Math.max(2, w * 0.011), bh);
  }
  ctx.fillStyle = '${fg}'; ctx.font = '800 ' + Math.max(24, Math.round(h * 0.075)) + 'px "Bricolage Grotesque", ui-sans-serif, sans-serif'; ctx.textAlign = 'left'; ctx.fillText('${display}', w * 0.06, h * 0.92);
  requestAnimationFrame(draw);
}
requestAnimationFrame(draw);
</script></body></html>`;
  }

  if (d === 'ascii') {
    const bpmTag = `[${music.bpm} BPM]`;
    const headerInner = `  ${display}`.padEnd(42 - bpmTag.length - 2, ' ') + `${bpmTag}  `;
    const subCandidate = `${labels[0]} / ${labels[1]}`;
    const subText = subCandidate.length <= 25 ? subCandidate : (labels[0].length <= 25 ? labels[0] : 'DATUM');
    const sub = subText.padEnd(25, ' ');
    const topoShort = vec.spatialTopology.length <= 10
      ? vec.spatialTopology
      : (vec.spatialTopology.split('-').find((w) => w.length >= 3 && w.length <= 10) ?? 'strata');
    return [
      '┌──────────────────────────────────────────┐',
      `│${headerInner}│`,
      '├───────────────────────────┬──────────────┤',
      '│  ▓▓▓▓▓▓▓▓▓▓░░░░░░░░░░░░   │  DATUM 01    │',
      '│  ▓▓▓▓▓▓▓▓▓▓▓▓▓▓░░░░░░░░   │  ──────────  │',
      `│  ${sub}│  ${topoShort.padEnd(10, ' ')}  │`,
      '│  ████████████░░░░░░░░░░   │  SEED  ' + String(vec.seed % 9999).padStart(4, '0') + '  │',
      '└───────────────────────────┴──────────────┘',
    ].join('\n');
  }

  if (d === 'textgen') {
    return [
      `${display} (${vec.spatialTopology})`,
      `  ${labels[0]} meets the ruled edge at ${music.bpm} BPM`,
      `    ${labels[1]} holds a silence between bars`,
      `  ${labels[2]} folds back under low slant light`,
      `${labels[3]} — ${vec.polarity} study`,
    ].join('\n');
  }

  if (d === 'blender') {
    const count = 4 + (vec.seed % 4);
    const stepH = (0.38 + (vec.seed % 4) * 0.1).toFixed(2);
    return `import bpy
import math

bpy.ops.wm.read_factory_settings(use_empty=True)
scene = bpy.context.scene
scene.render.engine = 'CYCLES'
scene.cycles.samples = 24
scene.render.resolution_x = 640
scene.render.resolution_y = 360

world = bpy.data.worlds.new('SinterWorld')
scene.world = world
world.use_nodes = True
bg_node = world.node_tree.nodes.get('Background')
if bg_node:
    bg_node.inputs[0].default_value = ${hexToTuple(bg)}
    bg_node.inputs[1].default_value = 0.55

bpy.ops.mesh.primitive_plane_add(size=20.0, location=(0.0, 0.0, 0.0))
floor = bpy.context.active_object
floor_mat = bpy.data.materials.new('FloorMat')
floor_mat.use_nodes = True
f_bsdf = floor_mat.node_tree.nodes.get('Principled BSDF')
if f_bsdf:
    f_bsdf.inputs['Base Color'].default_value = ${hexToTuple(mid)}
    f_bsdf.inputs['Roughness'].default_value = 0.90
floor.data.materials.append(floor_mat)

accent_mat = bpy.data.materials.new('AccentMat')
accent_mat.use_nodes = True
a_bsdf = accent_mat.node_tree.nodes.get('Principled BSDF')
if a_bsdf:
    a_bsdf.inputs['Base Color'].default_value = ${hexToTuple(acc)}
    a_bsdf.inputs['Roughness'].default_value = 0.42
    a_bsdf.inputs['Metallic'].default_value = 0.18

stone_mat = bpy.data.materials.new('StoneMat')
stone_mat.use_nodes = True
s_bsdf = stone_mat.node_tree.nodes.get('Principled BSDF')
if s_bsdf:
    s_bsdf.inputs['Base Color'].default_value = ${hexToTuple(fg)}
    s_bsdf.inputs['Roughness'].default_value = 0.78

for i in range(${count}):
    h = 0.7 + i * ${stepH}
    bpy.ops.mesh.primitive_cube_add(size=1.0, location=(-1.6 + i * 0.72, i * 0.22 - 0.3, h / 2.0))
    slab = bpy.context.active_object
    slab.scale = (0.58, 1.3 - i * 0.12, h)
    bev = slab.modifiers.new('Bevel', 'BEVEL')
    bev.width = 0.03
    bev.segments = 3
    slab.data.materials.append(accent_mat if i == ${count - 2} else stone_mat)

bpy.ops.mesh.primitive_cylinder_add(vertices=28, radius=0.14, depth=2.6, location=(1.55, -0.4, 1.3))
pin = bpy.context.active_object
pin.data.materials.append(accent_mat)

for name, loc, color, energy in [
    ('Key', (5.2, -4.0, 6.0), ${hexToTuple(hi)}, 360.0),
    ('Rim', (-4.8, 3.6, 3.8), ${hexToTuple(acc)}, 180.0),
    ('Fill', (-1.2, -5.5, 2.4), ${hexToTuple(bg)}, 75.0),
]:
    bpy.ops.object.light_add(type='AREA', location=loc)
    light = bpy.context.active_object
    light.name = name
    light.data.energy = energy
    light.data.color = color[:3]

bpy.ops.object.camera_add(location=(4.8, -5.4, 2.9), rotation=(math.radians(70.0), 0.0, math.radians(40.0)))
scene.camera = bpy.context.active_object
`;
  }

  if (d === 'nbe') {
    const settings = deriveParametricNbeSettings(text);
    return JSON.stringify({
      ...settings,
      reason: `Parametric ${vec.spatialTopology} fluid glaze for ${display.toLowerCase()} (${vec.polarity} polarity)`,
    }, null, 2);
  }

  if (d === 'datamosh') {
    const clips = ['mineral-strata', 'orbital-lattice', 'phase-runoff'] as const;
    const c0 = clips[vec.seed % clips.length]!;
    const c1 = clips[(vec.seed + 1) % clips.length]!;
    return JSON.stringify({
      segments: [
        { clip: c0, start: 0, duration: 3.5 },
        { clip: c1, start: 0.4, duration: 3.5 },
      ],
      gop: 8 + (vec.seed % 16),
      fps: 24,
      width: 480,
      strip: 'all',
      holds: [{ at: 12 + (vec.seed % 10), repeat: 6 + (vec.seed % 8) }],
      post: {
        saturation: Number((1.05 + (vec.seed % 8) * 0.08).toFixed(2)),
        hue: ((vec.seed % 36) - 18) * 2,
        contrast: Number((1.04 + ((vec.seed >>> 4) % 6) * 0.05).toFixed(2)),
      },
    }, null, 2);
  }

  if (d === 'music') {
    const roots = ['c2', 'd2', 'eb2', 'f2', 'g2', 'a2'] as const;
    const root = roots[vec.seed % roots.length]!;
    const cpm = 18 + (vec.seed % 12);
    const pulses = 3 + (vec.seed % 3);
    const steps = 8 + ((vec.seed >>> 3) % 3) * 2;
    return `// Phrased Strudel + masked Hydra session for ${display.toLowerCase()} (${vec.polarity} polarity)
setcpm(${cpm})
$: s("bd(${pulses},${steps}) ~").gain(0.45).lpf(${280 + (vec.seed % 5) * 70}).every(4, x => x.mask("1 0 1 0"))
$: note("<${root} ~ ${root.replace('2', '3')} ~ ${root}>").s("triangle").slow(2).room(0.22).gain(0.30)
// Companion Hydra visual field (masked planes, no rainbow kaleidoscope)
noise(3.5, 0.04).thresh(0.48, 0.05).color(0.18, 0.36, 0.52).layer(shape(4, 0.36, 0.01).scrollX(0.14).color(0.84, 0.34, 0.22)).contrast(1.3).out(o0)
`;
  }

  return '// Code here';
}
