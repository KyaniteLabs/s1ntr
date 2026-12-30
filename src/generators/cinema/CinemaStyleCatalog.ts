import { deriveBriefColorPalette, inferBriefPolarity } from '../../aesthetic/ColorTheoryEngine.js';

export interface CinemaOpticsSpec {
  readonly barrel: number;
  readonly scanline: number;
  readonly grille: number;
  readonly chroma: number;
  readonly grain: number;
  readonly vignette: number;
  readonly bloom: number;
  readonly jitter: number;
  readonly trackingTear: number;
  readonly monochrome: number;
  readonly halftone: number;
  readonly contrast: number;
  readonly tint: readonly [number, number, number];
  readonly paper: number;
  readonly bayer: number;
  readonly scratches: number;
  readonly graticule: number;
  readonly cadenceFps: number;
  readonly persist: number;
  readonly bg: string;
}

export interface CinemaVoiceSpec {
  readonly type: string;
  readonly gain: number;
  readonly pattern?: readonly number[];
  readonly euclid?: readonly [number, number, number?];
  readonly modRatio?: number;
  readonly modIndex?: number;
  readonly decay?: number;
  readonly damp?: number;
  readonly octave?: number;
}

export interface CinemaScoreSpec {
  readonly bpm: number;
  readonly rootMidi: number;
  readonly scale: readonly number[];
  readonly progression: readonly number[];
  readonly arcSwell: number;
  readonly voices: readonly CinemaVoiceSpec[];
}

export interface CinemaDirection {
  readonly styleId: string;
  readonly label: string;
  readonly eraMatched: boolean;
  readonly era: string;
  readonly seed: number;
  readonly secondary?: CinemaStyleSpec;
  readonly polarity: 'light' | 'dark';
  readonly palette: readonly string[];
  readonly bpm: number;
  readonly optics: CinemaOpticsSpec;
  readonly score: CinemaScoreSpec;
  readonly choreography: string;
  readonly recommendedCalls: readonly string[];
}

export interface CinemaStyleSpec {
  readonly id: string;
  readonly label: string;
  readonly era: string;
  readonly keywords: readonly string[];
  readonly palette: readonly string[];
  readonly bpm: number;
  readonly choreography: string;
  readonly recommendedCalls: readonly string[];
  readonly scorePreset: string;
}

export const CINEMA_STYLE_CATALOG: readonly CinemaStyleSpec[] = Object.freeze([
  {
    id: 'crt-1984',
    label: '1984 CRT / Synthwave Telemetry',
    era: '1984',
    keywords: ['crt', '1984', 'synthwave', 'vaporwave', 'retro computer', 'terminal', 'cyber', 'arcade', 'phosphor'],
    palette: ['#0c1020', '#eef4ff', '#ff4fd8', '#33e6d6'],
    bpm: 112,
    choreography: 'Act 1 perspective grid & starfield reveal -> Act 2 wireframe/copper-bar kinetic system + telemetry callouts -> Act 3 focal emblem lockup with glitch transition and hold.',
    recommendedCalls: ['s.draw.perspectiveGrid', 's.draw.starfield3D', 's.draw.copperBars', 's.draw.reticle', 's.draw.swissTitle(..., { mode: "telemetry" })'],
    scorePreset: '{ bpm: 112, rootMidi: 45, scale: [0,2,3,5,7,10], progression: [0,5,3,4], voices: [{ type: "kick", pattern: [1,0,0,0], gain: 0.42 }, { type: "bass", pattern: [1,0,1,1,0,1,1,0], gain: 0.34 }, { type: "arp", pattern: [1,2,3,4,3,2,4,1], gain: 0.2 }, { type: "pad", gain: 0.18 }] }',
  },
  {
    id: 'vhs-broadcast',
    label: 'Late-Night VHS Broadcast',
    era: '1987',
    keywords: ['vhs', 'tape', 'tracking', 'broadcast', 'camcorder', 'home video', 'analog tv', 'glitch tv'],
    palette: ['#120e1c', '#f5f0e8', '#ff6b4a', '#4fd6c8'],
    bpm: 96,
    choreography: 'Act 1 color-bar/test-card boot with timecode HUD -> Act 2 drifting analog ribbons and layered silhouettes -> Act 3 station-ID title card with tracking tear and gentle hold.',
    recommendedCalls: ['s.draw.scanimateRibbon', 's.draw.halftoneField', 's.draw.reticle', 's.draw.swissTitle(..., { mode: "slit-scan" })'],
    scorePreset: '{ bpm: 96, rootMidi: 48, scale: [0,2,4,7,9], progression: [0,4,3,2], voices: [{ type: "tape-hum", gain: 0.22 }, { type: "pad", gain: 0.26 }, { type: "arp", pattern: [1,0,2,0,3,0,2,0], gain: 0.18 }, { type: "chimes", pattern: [1,0,0,0,3,0,0,0], gain: 0.14 }] }',
  },
  {
    id: 'saul-bass-1959',
    label: '1959 Saul Bass Cut-Paper Title Sequence',
    era: '1959',
    keywords: ['saul bass', 'cut paper', 'paper cutout', '1959', '1950s', 'mid-century', 'noir title', 'hitchcock', 'jazz title'],
    palette: ['#f2e4c9', '#191614', '#d9482b', '#e6a82e'],
    bpm: 126,
    choreography: 'Act 1 bold angular cut-paper blocks assemble on 12fps rhythm -> Act 2 interlocking silhouetted forms + misregistered ink plates dance to jazzy syncopation -> Act 3 monumental split-stagger title lockup.',
    recommendedCalls: ['s.draw.cutoutPolygon', 's.draw.crossHatch', 's.draw.halftoneField', 's.draw.swissTitle(..., { mode: "split-stagger" })'],
    scorePreset: '{ bpm: 126, rootMidi: 43, scale: [0,3,5,6,7,10], progression: [0,3,0,4], voices: [{ type: "bass", pattern: [1,0,2,1,0,3,2,0], gain: 0.36 }, { type: "snare", pattern: [0,0,1,0,0,1,0,1], gain: 0.22 }, { type: "hat", pattern: [1,0,1,1,1,0,1,0], gain: 0.18 }, { type: "chimes", pattern: [1,0,0,2,0,0,3,0], gain: 0.16 }] }',
  },
  {
    id: 'bauhaus-1926',
    label: '1926 Bauhaus / Constructivist Film',
    era: '1926',
    keywords: ['bauhaus', 'constructivist', '1926', '1920s', 'weimar', 'primary color', 'kandinsky', 'moholy'],
    palette: ['#f3ede0', '#181818', '#d63229', '#1d4ea0'],
    bpm: 108,
    choreography: 'Act 1 strict drafting grid and cardinal diagonals -> Act 2 counter-rotating primary geometric machines with exact spacing -> Act 3 balanced asymmetric poster composition with stamp title.',
    recommendedCalls: ['s.draw.bauhausGrid', 's.draw.crossHatch', 's.draw.cutoutPolygon', 's.draw.swissTitle(..., { mode: "stamp" })'],
    scorePreset: '{ bpm: 108, rootMidi: 50, scale: [0,2,4,5,7,9,11], progression: [0,3,4,0], voices: [{ type: "kick", pattern: [1,0,0,0], gain: 0.3 }, { type: "bass", pattern: [1,0,0,1], gain: 0.28 }, { type: "lead", pattern: [1,0,2,3,0,2,4,0], gain: 0.18 }] }',
  },
  {
    id: 'oscilloscope-1968',
    label: '1968 Vector Oscilloscope / Lab Instrument',
    era: '1968',
    keywords: ['oscilloscope', 'vector', 'lissajous', '1968', 'tektronix', 'radar', 'sonar', 'beam', 'green screen', 'lab'],
    palette: ['#06120c', '#38ff9c', '#e6fff3', '#ffb84d'],
    bpm: 100,
    choreography: 'Act 1 graticule calibration and sweeping reticle -> Act 2 evolving coupled Lissajous harmonics with phosphor persistence trails -> Act 3 orbital telemetry constellation and crisp readout.',
    recommendedCalls: ['s.draw.phosphorPath', 's.draw.lissajous', 's.draw.reticle', 's.draw.blueprintDimension', 's.draw.swissTitle(..., { mode: "telemetry" })'],
    scorePreset: '{ bpm: 100, rootMidi: 48, scale: [0,2,5,7,9], progression: [0,2,4,1], voices: [{ type: "tape-hum", gain: 0.2 }, { type: "pad", gain: 0.2 }, { type: "chimes", pattern: [1,0,3,0,2,0,4,0], gain: 0.18 }, { type: "arp", pattern: [1,3,2,4,1,2,3,5], gain: 0.16 }] }',
  },
  {
    id: 'scanimate-1976',
    label: '1976 Scanimate Analog Broadcast Graphics',
    era: '1976',
    keywords: ['scanimate', '1976', '1970s', 'tv bumper', 'ribbon', 'broadcast logo', 'disco title', 'analog video'],
    palette: ['#0e0818', '#fff4dc', '#ff5e3a', '#ffb830'],
    bpm: 118,
    choreography: 'Act 1 sweeping modulated broadcast ribbons -> Act 2 concentric warped typography and counter-phased wave rings -> Act 3 gleaming logo reveal over receding horizon stripes.',
    recommendedCalls: ['s.draw.scanimateRibbon', 's.draw.copperBars', 's.draw.ornamentGuilloche', 's.draw.swissTitle(..., { mode: "slit-scan" })'],
    scorePreset: '{ bpm: 118, rootMidi: 45, scale: [0,2,4,7,9], progression: [0,3,4,5], voices: [{ type: "kick", pattern: [1,0,0,0], gain: 0.36 }, { type: "bass", pattern: [1,1,0,1,1,0,1,0], gain: 0.3 }, { type: "pad", gain: 0.24 }, { type: "arp", pattern: [1,2,3,4,2,3,4,5], gain: 0.18 }] }',
  },
  {
    id: 'silent-16mm-1924',
    label: '1924 Silent 16mm Archival Film',
    era: '1924',
    keywords: ['16mm', 'silent film', '1924', '1920s film', 'archival', 'sepia', 'projector', 'intertitle', 'cinema noir', 'film grain'],
    palette: ['#181410', '#ede2cc', '#c9a66b', '#52463a'],
    bpm: 88,
    choreography: 'Act 1 iris-in architectural silhouette with film gate weave -> Act 2 layered guilloche/shadow-play movement at 18fps cadence -> Act 3 ornate silent-film intertitle card and iris-out.',
    recommendedCalls: ['s.draw.ornamentGuilloche', 's.draw.crossHatch', 's.draw.halftoneField', 's.draw.swissTitle(..., { mode: "mask-rise" })'],
    scorePreset: '{ bpm: 88, rootMidi: 50, scale: [0,2,3,5,7,8,10], progression: [0,3,4,0], voices: [{ type: "tape-hum", gain: 0.18 }, { type: "pad", gain: 0.24 }, { type: "chimes", pattern: [1,0,0,2,0,3,0,0], gain: 0.18 }] }',
  },
  {
    id: 'demoscene-1991',
    label: '1991 Amiga / Demoscene Cracktro',
    era: '1991',
    keywords: ['demoscene', 'amiga', '1991', '1990s', 'cracktro', 'copper', '8-bit', '16-bit', 'pixel', 'bayer', 'chiptune'],
    palette: ['#0b0e1e', '#e8f0ff', '#ff3c6f', '#3ef2c6'],
    bpm: 132,
    choreography: 'Act 1 warp starfield & copper raster bars -> Act 2 rotating geometric tunnel + mathematical sine ribbon -> Act 3 dithered crest emblem with crisp bottom ticker.',
    recommendedCalls: ['s.draw.copperBars', 's.draw.starfield3D', 's.draw.perspectiveGrid', 's.draw.ornamentGuilloche', 's.draw.swissTitle(..., { mode: "split-stagger" })'],
    scorePreset: '{ bpm: 132, rootMidi: 48, scale: [0,2,3,5,7,10], progression: [0,5,3,4], voices: [{ type: "kick", pattern: [1,0,1,0], gain: 0.36 }, { type: "bass", pattern: [1,0,1,1,0,1,0,1], gain: 0.3 }, { type: "arp", pattern: [1,2,3,4,5,4,3,2], gain: 0.24 }, { type: "hat", pattern: [0,1,0,1], gain: 0.16 }] }',
  },
  {
    id: 'blueprint-1964',
    label: '1964 Aerospace Cyanotype Blueprint',
    era: '1964',
    keywords: ['blueprint', 'cyanotype', 'technical drawing', 'engineering', 'schematic', 'patent', 'aerospace', 'apollo', '1964', 'cad'],
    palette: ['#0f2c59', '#eaf4ff', '#62c3ff', '#f6c445'],
    bpm: 94,
    choreography: 'Act 1 drafting grid and outer border frame with callouts -> Act 2 animated cross-section assembly with dimension lines & rotating reticle -> Act 3 stamped schematic plate.',
    recommendedCalls: ['s.draw.bauhausGrid', 's.draw.blueprintDimension', 's.draw.reticle', 's.draw.crossHatch', 's.draw.swissTitle(..., { mode: "telemetry" })'],
    scorePreset: '{ bpm: 94, rootMidi: 48, scale: [0,2,4,7,9], progression: [0,2,3,4], voices: [{ type: "pad", gain: 0.22 }, { type: "hat", pattern: [1,0,0,1,0,0,1,0], gain: 0.1 }, { type: "chimes", pattern: [1,0,0,0,2,0,0,0], gain: 0.16 }] }',
  },
  {
    id: 'risograph-zine',
    label: 'Risograph / Screenprint Zine Motion',
    era: '2018',
    keywords: ['risograph', 'riso', 'screenprint', 'halftone', 'zine', 'print', 'soy ink', 'poster', 'editorial'],
    palette: ['#f6f0e4', '#1d2b4f', '#f04e5e', '#f2b705'],
    bpm: 106,
    choreography: 'Act 1 halftone paper wash & registration marks -> Act 2 overprinted cutout geometric shapes stepping at 12fps -> Act 3 bold dual-drum title composition.',
    recommendedCalls: ['s.draw.halftoneField', 's.draw.cutoutPolygon', 's.draw.crossHatch', 's.draw.swissTitle(..., { mode: "mask-rise" })'],
    scorePreset: '{ bpm: 106, rootMidi: 47, scale: [0,2,4,7,9], progression: [0,3,2,4], voices: [{ type: "kick", pattern: [1,0,0,0], gain: 0.28 }, { type: "snare", pattern: [0,0,1,0], gain: 0.18 }, { type: "bass", pattern: [1,0,0,2,0,1,0,0], gain: 0.26 }, { type: "pad", gain: 0.2 }] }',
  },
  {
    id: 'cel-anime-1988',
    label: '1988 Hand-Painted Cel / Halation Opening',
    era: '1988',
    keywords: ['anime', 'cel', '1988', 'akira', 'city pop', 'mecha', 'halation', '80s animation'],
    palette: ['#16182c', '#fff3dc', '#ff4757', '#33c9dc'],
    bpm: 120,
    choreography: 'Act 1 atmospheric sky horizon & speed lines -> Act 2 dramatic silhouette sweep + glowing architectural parallax -> Act 3 bold halation title card.',
    recommendedCalls: ['s.draw.starfield3D', 's.draw.perspectiveGrid', 's.draw.scanimateRibbon', 's.draw.swissTitle(..., { mode: "stamp" })'],
    scorePreset: '{ bpm: 120, rootMidi: 45, scale: [0,2,3,5,7,8,10], progression: [0,3,5,4], voices: [{ type: "kick", pattern: [1,0,0,0], gain: 0.34 }, { type: "snare", pattern: [0,0,1,0], gain: 0.22 }, { type: "pad", gain: 0.24 }, { type: "arp", pattern: [1,3,5,3,2,4,3,1], gain: 0.2 }] }',
  },
  {
    id: 'swiss-kinetic',
    label: 'Swiss International Kinetic Typography',
    era: '2026',
    keywords: ['swiss', 'kinetic', 'explainer', 'launch', 'typography', 'motion graphics', 'editorial', 'minimal', 'modern', 'clean'],
    palette: ['#f4f2ec', '#141414', '#e03e2d', '#1c4ed8'],
    bpm: 114,
    choreography: 'Act 1 modular Swiss grid reveal with opening headline -> Act 2 geometric diagram/data interplay with crisp rules & micro-labels -> Act 3 decisive closing statement and balanced negative space.',
    recommendedCalls: ['s.draw.bauhausGrid', 's.draw.swissTitle', 's.draw.blueprintDimension', 's.draw.ornamentGuilloche'],
    scorePreset: '{ bpm: 114, rootMidi: 48, scale: [0,2,4,7,9], progression: [0,4,3,2], voices: [{ type: "kick", pattern: [1,0,0,0], gain: 0.28 }, { type: "hat", pattern: [0,1,0,1], gain: 0.14 }, { type: "bass", pattern: [1,0,0,1,0,1,0,0], gain: 0.26 }, { type: "chimes", pattern: [1,0,0,3,0,2,0,0], gain: 0.16 }] }',
  },
]);

export function matchCinemaStyles(prompt: string): { primary: CinemaStyleSpec; secondary?: CinemaStyleSpec } {
  const lower = String(prompt ?? '').toLowerCase();
  const scored = CINEMA_STYLE_CATALOG.map((style) => {
    let score = 0;
    for (const kw of style.keywords) {
      if (lower.includes(kw)) score += kw.length > 5 ? 3 : 2;
    }
    if (lower.includes(style.id) || lower.includes(style.era)) score += 4;
    return { style, score };
  }).sort((a, b) => b.score - a.score);

  if (scored[0] && scored[0].score > 0) {
    const secondary = scored[1] && scored[1].score >= 2 ? scored[1].style : undefined;
    return { primary: scored[0].style, ...(secondary ? { secondary } : {}) };
  }
  return { primary: CINEMA_STYLE_CATALOG[CINEMA_STYLE_CATALOG.length - 1]! };
}

export function getCinemaStyle(id: string): CinemaStyleSpec | undefined {
  return CINEMA_STYLE_CATALOG.find((s) => s.id === id);
}

function fnv1a(text: string): number {
  let h = 2166136261;
  for (let i = 0; i < text.length; i++) { h ^= text.charCodeAt(i); h = Math.imul(h, 16777619); }
  return h >>> 0;
}

const ERA_OPTICS_SEEDS: Readonly<Record<string, Partial<CinemaOpticsSpec>>> = Object.freeze({
  'crt-1984': { barrel: 0.09, scanline: 0.24, grille: 0.16, chroma: 0.0022, grain: 0.055, vignette: 0.55, bloom: 0.34, contrast: 1.12, tint: [0.96, 1.0, 1.05] },
  'vhs-broadcast': { barrel: 0.03, scanline: 0.15, grille: 0.05, chroma: 0.0055, grain: 0.085, vignette: 0.42, bloom: 0.26, jitter: 0.0045, trackingTear: 1.0, contrast: 1.06, tint: [1.03, 0.99, 0.96] },
  'saul-bass-1959': { cadenceFps: 12, chroma: 0.0018, grain: 0.075, vignette: 0.28, bloom: 0.05, jitter: 0.0012, contrast: 1.18, tint: [1.05, 0.99, 0.90], paper: 0.16 },
  'bauhaus-1926': { chroma: 0.0007, grain: 0.05, vignette: 0.20, bloom: 0.02, contrast: 1.12, tint: [1.03, 1.0, 0.94], paper: 0.14 },
  'oscilloscope-1968': { persist: 0.72, barrel: 0.08, scanline: 0.10, grille: 0.04, chroma: 0.0015, grain: 0.045, vignette: 0.62, bloom: 0.50, jitter: 0.0006, contrast: 1.24, tint: [0.85, 1.12, 0.94], graticule: 0.26 },
  'scanimate-1976': { persist: 0.18, barrel: 0.045, scanline: 0.18, grille: 0.08, chroma: 0.0042, grain: 0.06, vignette: 0.40, bloom: 0.42, jitter: 0.0032, contrast: 1.16, tint: [1.04, 0.96, 1.06] },
  'silent-16mm-1924': { cadenceFps: 18, barrel: 0.02, chroma: 0.0, grain: 0.11, vignette: 0.72, bloom: 0.14, jitter: 0.0035, monochrome: 1.0, contrast: 1.28, tint: [1.08, 0.96, 0.78], paper: 0.12, scratches: 0.45 },
  'demoscene-1991': { barrel: 0.03, scanline: 0.22, grille: 0.10, chroma: 0.0014, grain: 0.02, vignette: 0.34, bloom: 0.22, contrast: 1.14, tint: [0.98, 1.0, 1.04], bayer: 0.22 },
  'blueprint-1964': { chroma: 0.0008, grain: 0.05, vignette: 0.32, bloom: 0.14, contrast: 1.10, tint: [0.88, 0.98, 1.12], paper: 0.15, graticule: 0.16 },
  'risograph-zine': { cadenceFps: 12, chroma: 0.0026, grain: 0.085, vignette: 0.18, bloom: 0.02, jitter: 0.0008, contrast: 1.12, tint: [1.04, 1.0, 0.93], paper: 0.18, bayer: 0.08, halftone: 0.18 },
  'cel-anime-1988': { cadenceFps: 12, chroma: 0.0014, grain: 0.045, vignette: 0.30, bloom: 0.32, contrast: 1.15, tint: [1.01, 0.99, 1.04], paper: 0.04 },
  'swiss-kinetic': { chroma: 0.0008, grain: 0.025, vignette: 0.14, bloom: 0.04, contrast: 1.06, tint: [1.0, 1.0, 1.0], paper: 0.05 },
});

const NEUTRAL_OPTICS: CinemaOpticsSpec = Object.freeze({
  barrel: 0, scanline: 0, grille: 0, chroma: 0.0008, grain: 0.024, vignette: 0.16,
  bloom: 0.12, jitter: 0, trackingTear: 0, monochrome: 0, halftone: 0, contrast: 1.06,
  tint: [1, 1, 1] as const, paper: 0, bayer: 0, scratches: 0, graticule: 0,
  cadenceFps: 0, persist: 0, bg: '#f4f2ec',
});

const SCALES: ReadonlyArray<{ name: string; intervals: readonly number[]; prog: readonly number[] }> = Object.freeze([
  { name: 'lydian', intervals: [0, 2, 4, 6, 7, 9, 11], prog: [0, 1, 4, 0] },
  { name: 'dorian', intervals: [0, 2, 3, 5, 7, 9, 10], prog: [0, 3, 5, 4] },
  { name: 'pentatonic', intervals: [0, 2, 4, 7, 9], prog: [0, 2, 3, 1] },
  { name: 'harmonic-minor', intervals: [0, 2, 3, 5, 7, 8, 11], prog: [0, 3, 4, 0] },
  { name: 'mixolydian', intervals: [0, 2, 4, 5, 7, 9, 10], prog: [0, 5, 3, 4] },
]);

function deriveParametricScore(prompt: string, seedBpm: number | undefined, hash: number): CinemaScoreSpec {
  const lower = prompt.toLowerCase();
  const fast = /\b(fast|kinetic|energetic|pulse|driving|arcade|demoscene|action|urgent|race|staccato)\b/.test(lower);
  const calm = /\b(calm|slow|ambient|serene|quiet|gallery|daylight|meditative|still|drift|architectural|glass|mist)\b/.test(lower);
  const bpm = seedBpm ?? Math.max(76, Math.min(138, (calm ? 82 : fast ? 120 : 98) + (hash % 17)));
  const scalePick = /\b(glass|light|daylight|prism|crystal|wonder|horizon|sky|luminous)\b/.test(lower)
    ? SCALES[0]
    : /\b(noir|shadow|tense|mystery|eclipse|abyss|gothic)\b/.test(lower)
      ? SCALES[3]
      : /\b(warm|analog|tape|drift|jazz|vhs|crt)\b/.test(lower)
        ? SCALES[1]
        : SCALES[hash % SCALES.length]!;
  const rootMidi = 43 + (hash % 10);
  const wantsFm = /\b(fm|glass|crystal|crystalline|digital|metallic|prism|caustic|refract|bell)\b/.test(lower);
  const wantsPluck = /\b(pluck|string|harp|guitar|acoustic|organic|contour|architectural|tactile)\b/.test(lower);
  const wantsPerc = fast || /\b(drum|beat|groove|pulse|percuss|jazz|syncop|demoscene|arcade)\b/.test(lower);
  const voices: CinemaVoiceSpec[] = [
    { type: 'warm-pad', gain: 0.2 },
    { type: 'sub', euclid: [8, 2, 0], gain: calm ? 0.18 : 0.26 },
  ];
  if (wantsFm) voices.push({ type: 'fm', euclid: [16, 5 + (hash % 3), hash % 4], modRatio: 1.5 + (hash % 3) * 0.5, modIndex: 2.0, gain: 0.22 });
  if (wantsPluck) voices.push({ type: 'pluck', euclid: [12, 5 + (hash % 3), (hash >>> 2) % 3], decay: 0.95, damp: 0.992, gain: 0.24 });
  if (!wantsFm && !wantsPluck) {
    voices.push({ type: hash % 2 === 0 ? 'fm' : 'pluck', euclid: [16, 5, hash % 4], modRatio: 2.0, modIndex: 1.8, decay: 0.9, damp: 0.99, gain: 0.2 });
    voices.push({ type: 'bell', euclid: [16, 3, (hash >>> 3) % 5], gain: 0.14 });
  }
  if (wantsPerc) {
    voices.push({ type: 'kick', euclid: [8, fast ? 3 : 2, 0], gain: 0.34 });
    voices.push({ type: 'hat', euclid: [16, 7 + (hash % 4), 1], gain: 0.14 });
  }
  return {
    bpm,
    rootMidi,
    scale: scalePick.intervals,
    progression: scalePick.prog,
    arcSwell: calm ? 0.42 : 0.3,
    voices,
  };
}

export function deriveCinemaDirection(prompt: string, opts: { style?: string } = {}): CinemaDirection {
  const combined = opts.style ? `${opts.style} ${prompt}` : String(prompt ?? '');
  const lower = combined.toLowerCase();
  const hash = fnv1a(lower);
  const scored = CINEMA_STYLE_CATALOG.map((style) => {
    let score = 0;
    for (const kw of style.keywords) {
      if (lower.includes(kw)) score += kw.length > 5 ? 3 : 2;
    }
    if (lower.includes(style.id) || lower.includes(style.era)) score += 4;
    return { style, score };
  }).sort((a, b) => b.score - a.score);

  const eraMatched = Boolean(opts.style && opts.style !== 'custom') || Boolean(scored[0] && scored[0].score > 0);
  const matched = eraMatched ? scored[0]!.style : undefined;
  const secondary = eraMatched && scored[1] && scored[1].score >= 2 ? scored[1].style : undefined;

  const polarity = inferBriefPolarity(prompt);
  const derivedPalette = deriveBriefColorPalette(prompt, { polarity }).colors.map((c) => c.hex);
  const palette = matched ? [...matched.palette, derivedPalette[4] ?? derivedPalette[2]!] : derivedPalette;

  const baseOptics: CinemaOpticsSpec = matched
    ? { ...NEUTRAL_OPTICS, ...(ERA_OPTICS_SEEDS[matched.id] ?? {}), bg: palette[0]! }
    : {
      ...NEUTRAL_OPTICS,
      bloom: /\b(caustic|glass|light|refract|luminous|glow|prism|halo)\b/.test(lower) ? 0.28 : 0.1,
      chroma: /\b(refract|prism|chromatic|aberration|dispersion|lens|caustic)\b/.test(lower) ? 0.0024 : 0.0007,
      paper: /\b(paper|print|archival|editorial|linen|ink|sketch)\b/.test(lower) ? 0.12 : 0,
      grain: /\b(clean|crisp|glass|digital|vector)\b/.test(lower) ? 0.018 : 0.036,
      vignette: polarity === 'light' ? 0.12 : 0.34,
      halftone: /\b(halftone|screenprint|zine|dot)\b/.test(lower) ? 0.2 : 0,
      monochrome: /\b(monochrome|black[- ]and[- ]white|silver|grayscale)\b/.test(lower) ? 0.9 : 0,
      graticule: /\b(grid|instrument|lab|scientific|topograph|survey|telemetry)\b/.test(lower) ? 0.1 : 0,
      persist: /\b(trail|persistence|echo|long exposure|phosphor)\b/.test(lower) ? 0.35 : 0,
      bg: palette[0]!,
    };

  const wantsTechnicalHud = /\b(oscilloscope|radar|sonar|blueprint|cyanotype|telemetry|hud|cad|schematic|instrument)\b/.test(lower);
  const score = deriveParametricScore(prompt, matched?.bpm, hash);

  return {
    styleId: matched ? matched.id : 'custom',
    label: matched ? matched.label : 'Custom Brief-Derived Code Cinema',
    eraMatched,
    era: matched ? matched.era : 'custom',
    seed: (hash % 89999) + 1000,
    ...(secondary ? { secondary } : {}),
    polarity,
    palette,
    bpm: score.bpm,
    optics: baseOptics,
    score,
    choreography: matched
      ? matched.choreography
      : 'Act 1 wide establishing plate & atmospheric field -> Act 2 close-up/insert cut-on-action with shifted camera scale & modulated per-act optics -> Act 3 clean resting typographic lockup over uncluttered negative space.',
    recommendedCalls: matched
      ? [...matched.recommendedCalls, 's.draw.contourLines', 's.draw.layeredPlate', 's.draw.kineticType']
      : wantsTechnicalHud
        ? ['s.draw.contourLines', 's.draw.fieldStreamlines', 's.draw.reticle', 's.draw.blueprintDimension', 's.draw.layeredPlate', 's.draw.swissTitle']
        : ['s.draw.editorialGrid', 's.draw.contourLines', 's.draw.fieldStreamlines', 's.draw.architecturalRelief', 's.draw.vernierDial', 's.draw.swissTitle'],
  };
}
