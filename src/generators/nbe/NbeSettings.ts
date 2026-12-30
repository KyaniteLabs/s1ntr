import { paletteStops, validateEngineSettings, type EngineChoice, type SettingsSpec, } from '../engine/EngineSettings.js';
import { deriveBriefColorPalette } from '../../aesthetic/ColorTheoryEngine.js';
import { NbeGenerator, validateNbeFieldLaw, type NbeCascadeLayer, type NbeGeneratorParams } from './NbeGenerator.js';
import { HTMLWrapper } from '../../utils/htmlWrapper.js';
export const NBE_EMITTER_LAYOUTS = ['center', 'scatter', 'ring', 'line', 'corners', 'lissajous', 'phyllotaxis', 'dipole', 'lattice'] as const;
export type NbeEmitterLayout = typeof NBE_EMITTER_LAYOUTS[number];
export const NBE_SETTINGS_SPEC = {
  palette: { kind: 'palette', min: 3, max: 6, default: ['#171b22', '#264b73', '#4c7c8a', '#d89b48', '#f3ede2'], about: 'Colour ramp applied to fluid density: first is the deep ground, middle stops stay clean and saturated (avoid muddy olive/grey midtones), and the last stop is a crisp luminous highlight for clear figure-ground value separation.' },
  layout: { kind: 'enum', values: NBE_EMITTER_LAYOUTS, default: 'dipole', about: 'Where light enters the fluid: one source, scattered sources, a ring, a line, or the four corners.' },
  emitters: { kind: 'number', min: 1, max: 8, integer: true, default: 3, about: 'How many sources of light.' },
  fieldScale: { kind: 'number', min: 0.4, max: 4, default: 1.2, about: 'Size of the currents: low = a few huge slow sweeps, high = many small eddies.' },
  fieldLayers: { kind: 'number', min: 2, max: 6, integer: true, default: 4, about: 'Octaves of detail in the currents.' },
  flow: { kind: 'number', min: 0.3, max: 3, default: 1, about: 'Strength of the currents: how far the light is carried each step.' },
  swirl: { kind: 'number', min: 0, max: 1, default: 0.4, about: 'How much the sources spin the fluid into vortices.' },
  speed: { kind: 'number', min: 0.2, max: 3, default: 1, about: 'How fast the currents themselves evolve over time.' },
  persistence: { kind: 'number', min: 0.95, max: 0.999, default: 0.985, about: 'How long light lingers: low fades quickly, high leaves long trails.' },
  glow: { kind: 'number', min: 0, max: 1, default: 0.6, about: 'Bloom: how strongly bright regions saturate and lift toward the top highlight (keep >= 0.45 for crisp, readable exposure unless the brief asks for stark darkness).' },
  seed: { kind: 'number', min: 0, max: 99999, integer: true, default: 1337, about: 'Seed for the starting noise and source placement.' },
} as const satisfies SettingsSpec;
export interface NbeSettings {
  palette: string[];
  layout: NbeEmitterLayout;
  emitters: number;
  fieldScale: number;
  fieldLayers: number;
  flow: number;
  swirl: number;
  speed: number;
  persistence: number;
  glow: number;
  seed: number;
  fieldLaw?: string;
}
export type NbeChoice = EngineChoice<NbeSettings>;
export function validateNbeSettings(raw: unknown): NbeChoice {
  const base = validateEngineSettings<NbeSettings>('nbe', NBE_SETTINGS_SPEC, raw);
  const rawLaw = raw && typeof raw === 'object' ? (raw as Record<string, unknown>).fieldLaw : undefined;
  if (typeof rawLaw === 'string' && rawLaw.trim()) {
    const check = validateNbeFieldLaw(rawLaw);
    if (check.valid) { return { ...base, settings: { ...base.settings, fieldLaw: check.normalized } }; }
  }
  return base;
}
function mulberry(seed: number): () => number {
  let s = seed | 0;
  return () => {
    s = (s + 0x6D2B79F5) | 0;
    let t = Math.imul(s ^ (s >>> 15), 1 | s);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
export function nbeEmitterPoints(s: Pick<NbeSettings, 'layout' | 'emitters' | 'seed'>): Array<[number, number]> {
  const rand = mulberry(s.seed ^ 0x9e3779b9);
  const n = s.layout === 'center' ? 1 : s.layout === 'corners' ? 4 : s.emitters;
  const pts: Array<[number, number]> = [];
  for (let i = 0; i < n; i++) {
    if (s.layout === 'center') pts.push([0.5, 0.5]);
    else if (s.layout === 'ring') { const a = (i / n) * Math.PI * 2 + rand() * 0.3; pts.push([0.5 + 0.3 * Math.cos(a), 0.5 + 0.3 * Math.sin(a)]); }
    else if (s.layout === 'line') pts.push([0.12 + 0.76 * (n === 1 ? 0.5 : i / (n - 1)), 0.5 + (rand() - 0.5) * 0.08]);
    else if (s.layout === 'corners') pts.push([i % 2 === 0 ? 0.18 : 0.82, i < 2 ? 0.22 : 0.78]);
    else if (s.layout === 'lissajous') { const u = (i / Math.max(1, n)) * Math.PI * 2 + rand() * 0.25; pts.push([0.5 + 0.34 * Math.sin(3 * u + 0.4), 0.5 + 0.32 * Math.sin(2 * u)]); }
    else if (s.layout === 'phyllotaxis') { const ga = 2.399963229728653; const rad = 0.08 + 0.32 * Math.sqrt((i + 0.5) / Math.max(1, n)); pts.push([0.5 + Math.cos(i * ga) * rad, 0.5 + Math.sin(i * ga) * rad]); }
    else if (s.layout === 'dipole') { const side = i % 2 === 0 ? -1 : 1; const off = Math.floor(i / 2) * 0.12 - 0.12; pts.push([0.5 + side * (0.24 + (rand() - 0.5) * 0.04), Math.max(0.15, Math.min(0.85, 0.5 + off))]); }
    else if (s.layout === 'lattice') { const cols = Math.ceil(Math.sqrt(n)); const rows = Math.ceil(n / cols); const c = i % cols; const r = Math.floor(i / cols); pts.push([cols === 1 ? 0.5 : 0.18 + (c / (cols - 1)) * 0.64, rows === 1 ? 0.5 : 0.2 + (r / (rows - 1)) * 0.6]); }
    else pts.push([0.12 + rand() * 0.76, 0.15 + rand() * 0.7]);
  }
  return pts;
}
export function nbeCascadeFromSettings(s: NbeSettings): NbeCascadeLayer[] {
  const rand = mulberry(s.seed);
  const layers: NbeCascadeLayer[] = [];
  for (let i = 0; i < s.fieldLayers; i++) {
    layers.push({
      freq: Math.round(s.fieldScale * (0.55 + i * 1.15) * 100) / 100,
      amp: Math.round(s.flow * 1.6 / (1 + i * 0.9) * 1000) / 1000,
      phaseX: Math.round(rand() * 6283) / 1000,
      phaseY: Math.round(rand() * 6283) / 1000,
      speed: Math.round(s.speed * (0.12 + i * 0.16) * 1000) / 1000,
    });
  }
  return layers;
}
export function nbeParamsFromSettings(s: NbeSettings): NbeGeneratorParams {
  const t = Math.min(1, Math.max(0, (s.persistence - 0.95) / (0.999 - 0.95)));
  const convergenceSteps = Math.round(240 + t * 200);
  return {
    weights: { weights: nbeCascadeFromSettings(s), palette: { id: 'custom', stops: paletteStops(s.palette) } },
    initialParams: { damping: s.persistence, seed: s.seed, inject: 0.42 },
    look: { emitters: nbeEmitterPoints(s), swirl: s.swirl, glow: s.glow, speed: s.speed },
    ...(s.fieldLaw ? { fieldLaw: s.fieldLaw } : {}),
    convergenceSteps,
  };
}
export const NBE_CHOICE_TAG = 'sinter-engine-choice';
export function renderNbeFromChoice(prompt: string, choice: NbeChoice): string {
  const html = new NbeGenerator().generate(prompt, { ...nbeParamsFromSettings(choice.settings), reason: choice.reason }).code;
  const record = JSON.stringify({ engine: choice.engine, settings: choice.settings, reason: choice.reason, clamped: choice.clamped, defaulted: choice.defaulted, }).replace(/</g, '\\u003c');
  return HTMLWrapper.injectIntoHead(html, `<script type="application/json" id="${NBE_CHOICE_TAG}">${record}</script>`, 'end');
}
export interface GlazeStoichiometryInput { sio2Al2o3: number; cte: number; knaoCao?: number; ironUmf?: number; }
export type GlazeFieldRegime = | 'crazing-crawl' | 'stull-crystal-ridge' | 'spinodal-phase-pool' | 'beer-lambert-strata';
export function deriveParametricNbeSettings(prompt: string): NbeSettings {
  const text = String(prompt ?? '').trim();
  let h = 2166136261;
  for (let i = 0; i < text.length; i++) { h ^= text.charCodeAt(i); h = Math.imul(h, 16777619); }
  const seed = (h >>> 0) % 100000;
  const pal = deriveBriefColorPalette(text).colors.map(c => c.hex);
  const artisanLayouts: readonly NbeEmitterLayout[] = ['lissajous', 'phyllotaxis', 'dipole', 'ring', 'lattice', 'scatter'];
  const layout = artisanLayouts[(seed >>> 3) % artisanLayouts.length]!;
  const emitters = 4 + ((seed >>> 5) % 4);
  const fieldScale = Number((0.85 + ((seed >>> 7) % 210) / 100).toFixed(2));
  const fieldLayers = 4 + ((seed >>> 9) % 3);
  const flow = Number((0.75 + ((seed >>> 11) % 160) / 100).toFixed(2));
  const swirl = Number((0.2 + ((seed >>> 13) % 75) / 100).toFixed(2));
  const speed = Number((0.6 + ((seed >>> 15) % 160) / 100).toFixed(2));
  const persistence = Number((0.974 + ((seed >>> 17) % 22) / 1000).toFixed(3));
  const glow = Number((0.52 + ((seed >>> 19) % 38) / 100).toFixed(2));
  const k1 = (1.1 + ((seed >>> 21) % 14) * 0.1).toFixed(2);
  const k2 = (4 + (seed % 7));
  const fieldLaw = `[Math.sin(ny * ${k2} + t * 0.45) * ${k1} - Math.cos(${k2 - 1} * theta) * 0.45, Math.cos(nx * ${k2} - t * 0.35) * ${k1}]`;
  return { palette: pal, layout, emitters, fieldScale, fieldLayers, flow, swirl, speed, persistence, glow, seed, fieldLaw };
}
export function glazeChemistryToNbeField(chem: GlazeStoichiometryInput): { persistence: number; swirl: number; glow: number; fieldScale: number; fieldLaw: string; regime: GlazeFieldRegime; } {
  const ratio = Math.max(1, Math.min(20, chem.sio2Al2o3));
  const cte = Math.max(3, Math.min(18, chem.cte));
  const flux = Math.max(0, Math.min(1, chem.knaoCao ?? 0.35));
  const iron = Math.max(0, Math.min(1, chem.ironUmf ?? 0.12));
  const persistence = Number(Math.max(0.955, Math.min(0.996, 0.968 + (ratio - 3) * 0.0024 - (cte - 6) * 0.0006)).toFixed(4));
  const swirl = Number(Math.max(0.15, Math.min(0.92, 0.22 + (ratio - 3) * 0.045 + flux * 0.14)).toFixed(3));
  const glow = Number(Math.max(0.48, Math.min(0.9, 0.56 + iron * 0.18 + Math.min(0.12, ratio * 0.01))).toFixed(3));
  const fieldScale = Number(Math.max(0.65, Math.min(3.2, 2.5 - ratio * 0.12 + (cte - 7) * 0.06)).toFixed(3));
  const freq = Math.round(6 + (14 - Math.min(12, ratio)) * 1.4 + cte * 0.3);
  const amp = Number((1.1 + flux * 0.8 + iron * 0.5).toFixed(2));
  if (chem.sio2Al2o3 < 4.2 || chem.cte >= 10.0) {
    return { regime: 'crazing-crawl', persistence, swirl, glow, fieldScale, fieldLaw: `[Math.sin(nx*${freq})*Math.cos(ny*${freq})*${amp}, -Math.cos(nx*${freq})*Math.sin(ny*${freq})*${amp}]`, };
  }
  if (chem.sio2Al2o3 <= 6.2) {
    const lobes = 4 + Math.round(flux * 4);
    return { regime: 'stull-crystal-ridge', persistence, swirl, glow, fieldScale, fieldLaw: `[Math.cos(${lobes}*theta + r*${freq} - t)*${amp}, Math.sin(${lobes}*theta + r*${freq} - t)*${amp}]`, };
  }
  if (chem.sio2Al2o3 >= 10.5) {
    const phase = Number((0.4 + iron * 0.6).toFixed(2));
    return { regime: 'spinodal-phase-pool', persistence, swirl, glow, fieldScale, fieldLaw: `[Math.sin(ny*6.28 + Math.cos(nx*6.28 + t*${phase}))*${amp}, -Math.sin(nx*6.28 + Math.sin(ny*6.28 - t*${phase}))*${amp}]`, };
  }
  return { regime: 'beer-lambert-strata', persistence, swirl, glow, fieldScale, fieldLaw: `[Math.sin(ny*${freq} + t*0.4)*${amp}, (0.35 + 0.65*Math.cos(nx*${Math.max(4, freq - 6)}))*${(amp * 0.8).toFixed(2)}]`, };
}
export function readEngineChoice(html: string): Record<string, unknown> | null {
  const m = html.match(new RegExp(`<script type="application/json" id="${NBE_CHOICE_TAG}">([\\s\\S]*?)</script>`));
  if (!m) return null;
  try { return JSON.parse(m[1]) as Record<string, unknown>; } catch { return null; }
}
