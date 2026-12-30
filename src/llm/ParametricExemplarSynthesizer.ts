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
    const count = 96 + (vec.seed % 48);
    return `// BLUEPRINT: Asymmetric ${vec.spatialTopology} composition (seed ${vec.seed}, ${vec.polarity})
// PALETTE: bg ${bg}, ink ${fg}, mid ${mid}, accent ${acc}, highlight ${hi}
// LAYERS: bg matte paper wash | mid stepped strata & ruled datum | fg asymmetric cantilever mass | micro registration hairlines
// MOTION: primary ${(vec.tempoBpm / 240).toFixed(2)} Hz sweep + counter-weighted rule drift + eased shimmer
let grains = [];
function setup() {
  createCanvas(windowWidth, windowHeight);
  randomSeed(${vec.seed});
  noiseSeed(${vec.seed});
  for (let i = 0; i < ${count}; i++) grains.push({ x: random(), y: random(0.1, 0.9), r: random(1.8, 4.2), sp: random(0.004, 0.018), ph: random(TWO_PI) });
}
function draw() {
  const t = millis() / 1000, fx = width * ${focalX}, fy = height * ${focalY}, S = min(width, height);
  background('${bg}');
  // mid strata curves anchored left-to-right with asymmetric compression
  noStroke();
  for (let layer = 0; layer < 4; layer++) {
    fill(lerpColor(color('${mid}'), color('${bg}'), 0.25 + layer * 0.16));
    beginShape(); vertex(0, height);
    for (let x = 0; x <= width; x += 24) {
      const bias = 0.52 + 0.18 * (x / width);
      const lift = noise(x * 0.0035 + layer * 4.1, t * 0.025 * (layer + 1)) * S * 0.18;
      vertex(x, height * (bias + layer * 0.055) - lift);
    }
    vertex(width, height); endShape(CLOSE);
  }
  // fg cantilevered planar mass and datum hairlines
  push();
  translate(fx, fy);
  stroke('${fg}'); strokeWeight(1.2);
  for (let i = -3; i <= 5; i++) {
    const yy = i * S * 0.055 + sin(t * 0.6 + i * 0.5) * 4;
    line(-S * 0.28, yy, S * 0.18, yy);
  }
  noStroke();
  fill('${fg}'); rect(-S * 0.18, -S * 0.24, S * 0.22, S * 0.36);
  fill('${acc}'); rect(-S * 0.04, -S * 0.12, S * 0.34, S * 0.09 + sin(t * 0.7) * 5);
  fill('${hi}'); rect(S * 0.02, S * 0.02, S * 0.16, S * 0.03);
  pop();
  noStroke();
  for (const g of grains) {
    const gx = ((g.x + t * g.sp) % 1) * width, gy = g.y * height + sin(t * 0.9 + g.ph) * 6;
    fill(g.r > 3.1 ? '${acc}' : '${fg}');
    circle(gx, gy, g.r * (0.65 + 0.35 * sin(t + g.ph)));
  }
}`;
  }

  if (d === 'cinema') {
    const wantsHud = briefWantsInstrumentHud(text);
    const optics = {
      bg,
      barrel: wantsHud ? 0.035 : 0,
      grain: Number((0.028 + ((vec.seed >>> 3) % 5) * 0.008).toFixed(3)),
      vignette: Number((0.18 + ((vec.seed >>> 6) % 4) * 0.04).toFixed(2)),
      bloom: Number((0.14 + ((vec.seed >>> 9) % 4) * 0.04).toFixed(2)),
      graticule: wantsHud ? 0.18 : 0,
    };
    const rootMidi = 42 + (vec.seed % 10);
    const act1Hud = wantsHud
      ? `s.draw.reticle(s.layers.hud, 1110, 128, 38, { rings: 2, ticks: 12, angle: s.t * 0.35, color: s.rgba(s.palette[1], 0.65), label: 'CH-01' });`
      : `s.draw.swissTitle(s.layers.hud, '01 / ESTABLISH', 88, 64, { size: 15, color: s.palette[0], bgColor: s.palette[1], align: 'left', tracking: 2.2, progress: 1, mode: 'stamp' });`;
    const act2Hud = wantsHud
      ? `s.draw.blueprintDimension(s.layers.hud, 280, 626, 980, 626, '${music.bpm} BPM / ${music.scale.toUpperCase()}', { color: s.palette[1], offset: 16 });`
      : `s.draw.swissTitle(s.layers.hud, '02 / DETAIL', 88, 64, { size: 15, color: s.palette[0], bgColor: s.palette[1], align: 'left', tracking: 2.2, progress: 1, mode: 'stamp' });`;
    const act3Hud = `s.draw.swissTitle(s.layers.hud, '${music.bpm} BPM · ${music.scale.toUpperCase()}', 88, 648, { size: 14, color: s.palette[0], bgColor: s.palette[1], align: 'left', tracking: 2, progress: 1, mode: 'stamp' });`;
    return `// BLUEPRINT: 3-act wide->insert->lockup ${vec.spatialTopology} film (seed ${vec.seed})
// PALETTE: ${pal.join(', ')}
// LAYERS: bg field contours | mid streamlines & architectural plates | fg cutout focal relief & typography | hud editorial chapter line
// ACTS: establish (0-3.4s wide) -> insert (3.4-6.8s close-up cut-on-action) -> lockup (6.8-10s resting plate)
const stage = SinterCinema.create({ width: 1280, height: 720, fps: 30, duration: 10, seed: ${vec.seed}, style: 'custom', optics: ${JSON.stringify(optics)}, palette: ${JSON.stringify(pal)}, bpm: ${music.bpm} });
stage.act('establish', 0, 3.4, { transition: 'cut' }, (ctx, s) => {
  s.cam.begin(ctx, { zoom: 1 + s.ease.outExpo(s.p) * 0.04, x: -16 + s.ease.inOutCubic(s.p) * 18 }, s.t);
  s.draw.contourLines(s.layers.bg, (u, v) => Math.sin(u * 8 + s.t * 0.25) * 0.5 + (v - 0.5) * 0.9, { levels: 8, color: s.rgba(s.palette[2], 0.34), cols: 48, rows: 28 });
  s.draw.fieldStreamlines(s.layers.bg, (u, v) => [Math.cos(v * 5 + s.t * 0.14) * 0.85, Math.sin(u * 4 - s.t * 0.12) * 0.35], { count: 22, steps: 20, color: s.rgba(s.palette[2], 0.18), lineWidth: 1.0 });
  s.draw.layeredPlate(s.layers.mid, (c) => { c.rect(140, 210, 420, 320); }, { fill: s.palette[2], stroke: s.palette[1], shadowOffset: [10, 12], inkOffset: [-5, 4], inkColor: s.palette[3] });
  s.draw.layeredPlate(s.layers.mid, (c) => { c.rect(860, 148, 280, 120); }, { fill: s.palette[4], stroke: s.palette[1], shadowOffset: [6, 8], inkOffset: [3, -3], inkColor: s.palette[2] });
  s.draw.cutoutPolygon(s.layers.fg, [[480, 170], [920, 220], [870, 520], [450, 480]], { fill: s.palette[1], shadowOffset: [8, 10], shadowColor: s.rgba(s.palette[3], 0.28) });
  s.draw.cutoutPolygon(s.layers.fg, [[190, 240], [340, 240], [312, 468], [174, 468]], { fill: s.palette[0], shadowOffset: [4, 5], shadowColor: s.rgba(s.palette[1], 0.22) });
  s.draw.swissTitle(s.layers.fg, '${display}', 92, 598, { size: 78, color: s.palette[1], accentColor: s.palette[3], align: 'left', progress: s.p, mode: 'mask-rise', sub: '${labels[1]} · ${labels[2]}' });
  s.cam.end(ctx);
  ${act1Hud}
});
stage.act('insert', 3.4, 6.8, { transition: 'wipe', transitionDuration: 0.32 }, (ctx, s) => {
  s.cam.begin(ctx, { zoom: 1.18 + s.ease.outQuart(s.p) * 0.08, x: -120, y: 20 }, s.t);
  s.draw.fieldStreamlines(s.layers.bg, (u, v) => [Math.cos(v * 6 + s.t * 0.22), Math.sin(u * 7 - s.t * 0.18) * 0.7], { count: 44, steps: 26, color: s.rgba(s.palette[2], 0.42), lineWidth: 1.4 });
  s.draw.layeredPlate(s.layers.mid, (c) => { c.rect(310, 130, 520, 420); }, { fill: s.palette[3], stroke: s.palette[1], shadowOffset: [12, 12], inkOffset: [-4, 4], inkColor: s.palette[4] });
  s.draw.cutoutPolygon(s.layers.fg, [[580, 180], [980, 140], [1020, 460], [640, 500]], { fill: s.palette[4], shadowOffset: [6, 8], shadowColor: s.rgba(s.palette[1], 0.25) });
  s.draw.cutoutPolygon(s.layers.fg, [[356, 200], [520, 200], [500, 492], [356, 492]], { fill: s.palette[1], shadowOffset: [5, 6], shadowColor: s.rgba(s.palette[0], 0.18) });
  s.cam.end(ctx);
  s.draw.swissTitle(s.layers.hud, '${labels[2].toUpperCase()}', 88, 636, { size: 22, color: s.palette[1], accentColor: s.palette[3], align: 'left', progress: s.p, mode: 'mask-rise', sub: '${labels[0]} · ${labels[3]}' });
  ${act2Hud}
});
stage.act('lockup', 6.8, 10, { transition: 'cut' }, (ctx, s) => {
  s.draw.contourLines(s.layers.bg, (u, v) => Math.cos(u * 6 + 0.4) * Math.sin(v * 5), { levels: 6, color: s.rgba(s.palette[2], 0.22), cols: 40, rows: 24 });
  s.draw.fieldStreamlines(s.layers.bg, (u, v) => [Math.sin(v * 4 + 0.8), Math.cos(u * 5) * 0.4], { count: 18, steps: 18, color: s.rgba(s.palette[2], 0.16), lineWidth: 1.0 });
  s.draw.layeredPlate(s.layers.mid, (c) => { c.rect(88, 224, 720, 250); }, { fill: s.palette[0], stroke: s.palette[1], shadowOffset: [8, 10], inkOffset: [4, -4], inkColor: s.palette[3] });
  s.draw.layeredPlate(s.layers.mid, (c) => { c.rect(88, 136, 310, 42); }, { fill: s.palette[2], stroke: s.palette[1], shadowOffset: [4, 5], inkOffset: [0, 0], inkColor: s.palette[1] });
  s.draw.cutoutPolygon(s.layers.fg, [[860, 110], [1180, 110], [1120, 590], [820, 590]], { fill: s.palette[3], shadowOffset: [0, 0] });
  s.draw.cutoutPolygon(s.layers.fg, [[924, 174], [1090, 174], [1054, 420], [906, 420]], { fill: s.palette[1], shadowOffset: [6, 7], shadowColor: s.rgba(s.palette[0], 0.25) });
  s.draw.swissTitle(s.layers.fg, '${display}', 124, 348, { size: 84, color: s.palette[1], accentColor: s.palette[3], align: 'left', progress: s.p, mode: 'mask-rise', sub: '${labels[0]} — ${labels[3]}' });
  ${act3Hud}
});
stage.score({ bpm: ${music.bpm}, rootMidi: ${rootMidi}, scale: ${JSON.stringify(music.scale)}, arcSwell: true, voices: [{ type: 'warm-pad', pattern: [1, 0, 0, 0, 0, 0, 1, 0], gain: 0.2 }, { type: 'pluck', euclid: [${music.euclidean.steps}, ${music.euclidean.pulses}, ${music.euclidean.rotation}], gain: 0.22 }, { type: 'sub', pattern: [1, 0, 0, 0, 0, 0, 0, 0], gain: 0.24 }] });`;
  }

  if (d === 'shader' || d === 'glsl') {
    const speed = (0.1 + (vec.seed % 11) * 0.012).toFixed(3);
    const freq = (2.2 + vec.symmetryOrder * 0.45).toFixed(1);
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
float ridge(vec2 p) {
  float v = 0.0, a = 0.52;
  for (int i = 0; i < 4; i++) { v += a * (1.0 - abs(noise(p) * 2.0 - 1.0)); p = p * 2.08 + vec2(11.3, 5.7); a *= 0.48; }
  return v;
}
void main() {
  vec2 p = (gl_FragCoord.xy - 0.5 * u_resolution) / u_resolution.y;
  float t = u_time * ${speed};
  vec2 off = p - vec2(-0.18, -0.04);
  float rField = ridge(p * ${freq} + vec2(t, -t * 0.4));
  float monolith = sdBox(off, vec2(0.24, 0.44)) - 0.015;
  float beam = sdBox(p - vec2(0.16, 0.14 + 0.04 * sin(t * 2.0)), vec2(0.46, 0.075));
  float grain = (hash(gl_FragCoord.xy + fract(t) * 19.0) - 0.5) * 0.03;
  vec3 bgCol = ${hexToUnitVec3(bg)};
  vec3 midCol = ${hexToUnitVec3(mid)};
  vec3 accCol = ${hexToUnitVec3(acc)};
  vec3 fgCol = ${hexToUnitVec3(fg)};
  vec3 col = mix(bgCol, midCol, smoothstep(0.32, 0.88, rField) * 0.55);
  float shadow = smoothstep(0.0, 0.14, sdBox(off - vec2(0.035, -0.035), vec2(0.24, 0.44)));
  col = mix(col * 0.82, col, shadow);
  col = mix(col, fgCol, 1.0 - smoothstep(-0.004, 0.005, monolith));
  col = mix(col, accCol, 1.0 - smoothstep(-0.004, 0.005, beam));
  col = max(col + grain, bgCol * 0.18 + vec3(0.04));
  col = col / (1.0 + col * 0.25);
  col = pow(clamp(col, 0.0, 1.0), vec3(1.0 / 2.2));
  gl_FragColor = vec4(col, 1.0);
}`;
  }

  if (d === 'three') {
    const slabH = (1.6 + (vec.seed % 6) * 0.18).toFixed(2);
    const beamSpan = (2.6 + (vec.seed % 5) * 0.22).toFixed(2);
    return `// Parametric Three.js cantilevered architectural pavilion (${vec.spatialTopology}, palette ${pal.join(', ')})
const scene = new THREE.Scene();
scene.background = new THREE.Color(${hexTo0x(bg)});
const camera = new THREE.PerspectiveCamera(42, window.innerWidth / window.innerHeight, 0.1, 100);
camera.position.set(4.6, 2.8, 5.4);
camera.lookAt(-0.35, 1.05, 0);
const renderer = new THREE.WebGLRenderer({ antialias: true });
renderer.setSize(window.innerWidth, window.innerHeight);
renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
renderer.shadowMap.enabled = true;
renderer.shadowMap.type = THREE.PCFSoftShadowMap;
renderer.toneMapping = THREE.ACESFilmicToneMapping;
renderer.toneMappingExposure = 1.08;
document.body.appendChild(renderer.domElement);
scene.add(new THREE.HemisphereLight(${hexTo0x(hi)}, ${hexTo0x(mid)}, 0.55));
const key = new THREE.DirectionalLight(0xfff6e8, 1.75);
key.position.set(5.5, 7.5, 3.8);
key.castShadow = true;
key.shadow.mapSize.set(1024, 1024);
scene.add(key);
const rim = new THREE.DirectionalLight(${hexTo0x(mid)}, 0.72);
rim.position.set(-5.0, 2.6, -4.5);
scene.add(rim);
const ground = new THREE.Mesh(new THREE.PlaneGeometry(44, 44), new THREE.MeshStandardMaterial({ color: ${hexTo0x(bg)}, roughness: 0.94, metalness: 0.02 }));
ground.rotation.x = -Math.PI / 2;
ground.receiveShadow = true;
scene.add(ground);
const pavilion = new THREE.Group();
const plinth = new THREE.Mesh(new THREE.BoxGeometry(4.2, 0.24, 2.6), new THREE.MeshStandardMaterial({ color: ${hexTo0x(mid)}, roughness: 0.86 }));
plinth.position.set(-0.35, 0.12, 0);
plinth.castShadow = true; plinth.receiveShadow = true;
pavilion.add(plinth);
const monolith = new THREE.Mesh(new THREE.BoxGeometry(0.95, ${slabH}, 1.4), new THREE.MeshStandardMaterial({ color: ${hexTo0x(fg)}, roughness: 0.72, metalness: 0.08 }));
monolith.position.set(-1.15, ${slabH} / 2 + 0.24, -0.15);
monolith.castShadow = true; monolith.receiveShadow = true;
pavilion.add(monolith);
const cantilever = new THREE.Mesh(new THREE.BoxGeometry(${beamSpan}, 0.28, 0.92), new THREE.MeshStandardMaterial({ color: ${hexTo0x(acc)}, roughness: 0.48, metalness: 0.14 }));
cantilever.position.set(0.32, ${slabH} - 0.18, 0.2);
cantilever.castShadow = true; cantilever.receiveShadow = true;
pavilion.add(cantilever);
const column = new THREE.Mesh(new THREE.CylinderGeometry(0.09, 0.11, ${slabH} - 0.3, 24), new THREE.MeshStandardMaterial({ color: ${hexTo0x(hi)}, roughness: 0.38, metalness: 0.42 }));
column.position.set(1.22, (${slabH} - 0.3) / 2 + 0.24, 0.2);
column.castShadow = true;
pavilion.add(column);
scene.add(pavilion);
const clock = new THREE.Clock();
function animate() {
  requestAnimationFrame(animate);
  const t = clock.getElapsedTime();
  camera.position.x = 4.6 + Math.sin(t * 0.24) * 0.9;
  camera.position.z = 5.4 + Math.cos(t * 0.19) * 0.5;
  camera.lookAt(-0.25, 1.05, 0);
  cantilever.position.y = ${slabH} - 0.18 + Math.sin(t * 0.55) * 0.03;
  renderer.render(scene, camera);
}
animate();`;
  }

  if (d === 'svg') {
    const splitX = Math.round(1280 * focalX);
    const barY = Math.round(720 * (focalY - 0.10));
    return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 1280 720">
  <defs>
    <!-- PALETTE: ${pal.join(', ')} -->
    <linearGradient id="planeShade" x1="0" y1="0" x2="1" y2="1"><stop offset="0%" stop-color="${bg}"/><stop offset="100%" stop-color="${mid}" stop-opacity="0.28"/></linearGradient>
  </defs>
  <g id="macro">
    <rect x="0" y="0" width="1280" height="720" fill="url(#planeShade)"/>
    <rect x="${splitX - 240}" y="0" width="240" height="720" fill="${mid}" fill-opacity="0.24"/>
    <rect x="${splitX}" y="112" width="${1280 - splitX}" height="348" fill="${fg}"/>
    <rect x="84" y="${barY}" width="${Math.min(760, splitX + 220)}" height="78" fill="${acc}"/>
  </g>
  <g id="meso" stroke="${fg}" stroke-opacity="0.24" stroke-width="1">
    <line x1="84" y1="58" x2="1196" y2="58"/>
    <line x1="84" y1="568" x2="1196" y2="568"/>
    <line x1="${splitX}" y1="0" x2="${splitX}" y2="720"/>
    <rect x="84" y="424" width="260" height="12" fill="${hi}" stroke="none"/>
  </g>
  <g id="micro" fill="${fg}" font-family="'Bricolage Grotesque', ui-sans-serif, sans-serif">
    <text x="84" y="638" font-size="64" font-weight="800" letter-spacing="-1.5">${display}</text>
    <text x="84" y="674" font-size="14" font-family="'IBM Plex Mono', ui-monospace, monospace" opacity="0.78">${labels[0].toUpperCase()} / ${labels[1].toUpperCase()} · ${labels[2].toUpperCase()}</text>
    <text x="1196" y="674" text-anchor="end" font-size="13" font-family="'IBM Plex Mono', ui-monospace, monospace" opacity="0.7">SEED ${vec.seed}</text>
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
    return `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8">
  <title>${display}</title>
  <style>
    * { box-sizing: border-box; margin: 0; padding: 0; }
    html, body { width: 100%; height: 100%; overflow: hidden; background: ${bg}; color: ${fg}; font-family: 'Bricolage Grotesque', ui-sans-serif, system-ui, sans-serif; }
    .sheet { width: 100vw; height: 100vh; padding: 6vh 6vw; display: grid; grid-template-columns: 1.65fr 1fr; grid-template-rows: auto 1fr auto; gap: 3vh 4vw; }
    .index { grid-column: 1 / -1; display: flex; justify-content: space-between; font: 500 13px/1 'IBM Plex Mono', ui-monospace, monospace; letter-spacing: 0.14em; text-transform: uppercase; border-bottom: 1px solid ${fg}; padding-bottom: 14px; }
    .headline { grid-column: 1; align-self: end; white-space: nowrap; font-size: clamp(2.6rem, ${vw}vw, ${maxRem}rem); font-weight: 800; line-height: 0.92; letter-spacing: -0.04em; overflow: hidden; }
    .headline span { display: inline-block; animation: plate-in 4.2s cubic-bezier(0.22, 1, 0.36, 1) both; }
    .headline span:nth-child(2n) { color: ${acc}; }
    .column { grid-column: 2; align-self: start; display: grid; gap: 16px; border-left: 2px solid ${fg}; padding-left: 24px; }
    .rule { height: 18px; background: ${mid}; transform-origin: left center; animation: wipe-rule 3.6s cubic-bezier(0.16, 1, 0.3, 1) both; }
    .note { font: 400 16px/1.45 'Plus Jakarta Sans', ui-sans-serif, sans-serif; max-width: 28ch; }
    .foot { grid-column: 1 / -1; display: flex; justify-content: space-between; font: 500 12px/1 'IBM Plex Mono', ui-monospace, monospace; border-top: 1px solid ${fg}; padding-top: 12px; opacity: 0.8; }
    @keyframes plate-in { 0% { opacity: 0; clip-path: inset(100% 0 0 0); transform: translate3d(0, 26%, 0); } 28%, 100% { opacity: 1; clip-path: inset(0 0 0 0); transform: translate3d(0, 0, 0); } }
    @keyframes wipe-rule { 0% { transform: scaleX(0); } 35%, 100% { transform: scaleX(1); } }
  </style>
</head>
<body>
  <main class="sheet">
    <header class="index"><span>${labels[0]} / ${labels[1]}</span><span>${music.bpm} BPM</span></header>
    <h1 class="headline">${chars}</h1>
    <aside class="column"><div class="rule"></div><p class="note">${labels[2]} aligned on a stepped datum. ${labels[3]} enters with clipped vertical motion and holds.</p></aside>
    <footer class="foot"><span>${vec.spatialTopology}</span><span>SEED ${vec.seed}</span></footer>
  </main>
</body>
</html>`;
  }

  if (d === 'dataviz') {
    const rows = labels.map((lbl, i) => [lbl, 148 - i * 21 + ((vec.seed >>> i) % 15)]);
    const targetVal = 96;
    return `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8">
  <title>${display} metrics</title>
  <script src="/vendor/d3/7.9.0/d3.min.js"></script>
  <style>
    * { box-sizing: border-box; }
    body { margin: 0; padding: 36px 44px; background: ${bg}; color: ${fg}; font-family: 'Plus Jakarta Sans', ui-sans-serif, system-ui, sans-serif; }
    h1 { margin: 0 0 6px; font-family: 'Bricolage Grotesque', ui-sans-serif, sans-serif; font-size: 32px; letter-spacing: -0.02em; }
    p.lead { margin: 0 0 28px; color: ${mid}; font-size: 14px; }
    svg { display: block; width: 100%; max-width: 960px; height: auto; }
  </style>
</head>
<body>
  <h1>${display} comparative load</h1>
  <p class="lead">Peak load (${acc}), above REF ${targetVal} (${hi}), below threshold (${mid}) — Seed ${vec.seed}.</p>
  <div id="chart"></div>
  <script>
    const data = ${JSON.stringify(rows)};
    const colorFor = (d, i) => i === 0 ? '${acc}' : (d[1] >= ${targetVal} ? '${hi}' : '${mid}');
    const margin = { top: 28, right: 76, bottom: 42, left: 140 };
    const W = 900, H = 360, iw = W - margin.left - margin.right, ih = H - margin.top - margin.bottom;
    const x = d3.scaleLinear().domain([0, Math.max(160, d3.max(data, d => d[1]) * 1.08)]).range([0, iw]);
    const y = d3.scaleBand().domain(data.map(d => d[0])).range([0, ih]).padding(0.32);
    const svg = d3.select('#chart').append('svg').attr('viewBox', '0 0 ' + W + ' ' + H);
    const g = svg.append('g').attr('transform', 'translate(' + margin.left + ',' + margin.top + ')');
    g.append('line').attr('x1', x(${targetVal})).attr('x2', x(${targetVal})).attr('y1', -8).attr('y2', ih + 4).attr('stroke', '${fg}').attr('stroke-dasharray', '4 4').attr('stroke-opacity', 0.55);
    g.append('text').attr('x', x(${targetVal})).attr('y', -12).attr('text-anchor', 'middle').attr('fill', '${fg}').attr('font-size', 11).text('REF ${targetVal}');
    g.selectAll('rect').data(data).join('rect').attr('y', d => y(d[0])).attr('height', y.bandwidth()).attr('x', 0).attr('width', d => x(d[1])).attr('fill', (d, i) => colorFor(d, i));
    g.selectAll('text.val').data(data).join('text').attr('class', 'val').attr('x', d => x(d[1]) + 10).attr('y', d => y(d[0]) + y.bandwidth() / 2 + 5).attr('fill', '${fg}').attr('font-size', 13).attr('font-family', 'ui-monospace, monospace').text(d => d[1]);
    g.append('g').call(d3.axisLeft(y).tickSize(0).tickPadding(14)).call(a => a.select('.domain').attr('stroke', '${fg}').attr('stroke-opacity', 0.4));
    g.append('g').attr('transform', 'translate(0,' + ih + ')').call(d3.axisBottom(x).ticks(5)).call(a => a.select('.domain').attr('stroke', '${fg}').attr('stroke-opacity', 0.4));
  </script>
</body>
</html>`;
  }

  if (d === 'strudel') {
    const bassNotes = music.chords.slice(0, 4).map(c => c.root.toLowerCase() + '2');
    const chordStr = `${bassNotes[0]} ~ ${bassNotes[1]} ${bassNotes[2]} ~ ${bassNotes[3] ?? bassNotes[0]} ~ ~`;
    return `setcpm(${music.cpm})
stack(
  s("bd(${music.euclidean.pulses},${music.euclidean.steps}) ~").gain(0.72).every(4, x => x.mask("1 0 1 1")),
  s("~ rim ~ ~").gain(0.32).room(0.14),
  note("${chordStr}").scale("${music.key}:${toStrudelScaleName(music.scale)}").s("triangle").lpf(880).slow(2).gain(0.34).room(0.22)
)`;
  }

  if (d === 'tone') {
    const notes = music.chords.map(c => `${c.root}4`);
    return `<!DOCTYPE html>
<html lang="en">
<head><meta charset="utf-8"><title>${display}</title><script src="/vendor/tone/14.8.49/Tone.js"></script></head>
<body style="background:${bg};color:${fg};font-family:'IBM Plex Mono',ui-monospace,monospace;padding:48px;margin:0">
<button id="play" style="padding:12px 22px;background:${acc};color:${bg};border:1px solid ${fg};font-weight:700;cursor:pointer">Play ${display}</button>
<script>
const limiter = new Tone.Limiter(-1).toDestination();
const filter = new Tone.Filter(1200, 'lowpass').connect(limiter);
const verb = new Tone.Reverb({ decay: 2.4, wet: 0.22 }).connect(filter);
const pad = new Tone.PolySynth(Tone.Synth, { oscillator: { type: 'triangle' }, envelope: { attack: 0.25, decay: 0.4, sustain: 0.35, release: 1.4 } }).connect(verb);
const pluck = new Tone.MonoSynth({ oscillator: { type: 'sine' }, envelope: { attack: 0.01, decay: 0.2, sustain: 0.05, release: 0.35 } }).connect(filter);
Tone.Transport.bpm.value = ${music.bpm};
const motif = ${JSON.stringify([notes[0], null, notes[1] ?? notes[0], notes[2] ?? notes[0], null, notes[3] ?? notes[0], null, null])};
const seq = new Tone.Sequence((time, note) => { if (note) pluck.triggerAttackRelease(note, '8n', time); }, motif, '8n');
const chords = new Tone.Sequence((time, note) => { if (note) pad.triggerAttackRelease([note], '2n', time, 0.4); }, [motif[0], null, motif[2], null], '2n');
seq.start(0); chords.start(0);
document.getElementById('play').addEventListener('click', async () => { await Tone.start(); Tone.Transport.start(); });
</script></body></html>`;
  }

  if (d === 'html') {
    return `<!DOCTYPE html>
<html lang="en">
<head><meta charset="utf-8"><title>${display}</title>
<style>
  :root { --bg: ${bg}; --fg: ${fg}; --mid: ${mid}; --acc: ${acc}; }
  * { box-sizing: border-box; margin: 0; padding: 0; }
  body { min-height: 100vh; background: var(--bg); color: var(--fg); font-family: 'Plus Jakarta Sans', ui-sans-serif, system-ui, sans-serif; display: grid; grid-template-columns: 1.5fr 1fr; }
  .lead { padding: 7vh 5vw; display: flex; flex-direction: column; justify-content: space-between; border-right: 1px solid var(--fg); }
  h1 { font-family: 'Bricolage Grotesque', ui-sans-serif, sans-serif; font-size: clamp(3rem, 7vw, 6rem); line-height: 0.94; letter-spacing: -0.04em; }
  .spec { padding: 7vh 4vw; display: grid; align-content: end; gap: 12px; font: 500 13px/1.5 'IBM Plex Mono', ui-monospace, monospace; }
  .bar { height: 14px; background: var(--acc); width: 72%; }
</style></head>
<body><main class="lead"><span>${labels[0]} / ${vec.spatialTopology}</span><h1>${display}</h1></main><aside class="spec"><div class="bar"></div><p>${labels[1]} · ${labels[2]}</p><p>SEED ${vec.seed}</p></aside></body></html>`;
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
const bars = Array.from({ length: 18 }, (_, i) => ({ x: 0.08 + i * 0.048, h: 0.22 + rand() * 0.44, ph: rand() * Math.PI * 2 }));
function resize() { canvas.width = Math.max(1, innerWidth); canvas.height = Math.max(1, innerHeight); }
addEventListener('resize', resize); resize();
function draw(ms) {
  const t = ms * 0.001, w = canvas.width, h = canvas.height;
  ctx.fillStyle = '${bg}'; ctx.fillRect(0, 0, w, h);
  ctx.fillStyle = '${mid}'; ctx.fillRect(w * ${focalX} - w * 0.22, h * 0.14, w * 0.34, h * 0.56);
  for (const b of bars) {
    const bh = h * b.h * (0.85 + 0.15 * Math.sin(t * 0.9 + b.ph));
    ctx.fillStyle = b.x > 0.62 ? '${acc}' : '${fg}';
    ctx.fillRect(b.x * w, h * 0.82 - bh, Math.max(2, w * 0.012), bh);
  }
  ctx.fillStyle = '${fg}'; ctx.font = '800 ' + Math.max(24, Math.round(h * 0.08)) + 'px "Bricolage Grotesque", ui-sans-serif, sans-serif'; ctx.textAlign = 'left'; ctx.fillText('${display}', w * 0.08, h * 0.92);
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
