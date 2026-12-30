import { deriveBriefColorPalette, inferBriefPolarity, rgbToOklch, parseHexColor, type PalettePolarity } from '../aesthetic/ColorTheoryEngine.js';
import type { HarmonyMode } from '../aesthetic/types.js';
import { ColorVocabularyEngine } from './ColorVocabularyEngine.js';
import { MotionVocabularyEngine } from './MotionVocabularyEngine.js';
import { MusicVocabularyEngine } from './MusicVocabularyEngine.js';
import { CinematicLanguageEngine } from './CinematicLanguageEngine.js';
import { CreativeWritingEngine } from './CreativeWritingEngine.js';
export type SpatialTopology =
  | 'radial-vortex'
  | 'stratified-horizon'
  | 'asymmetric-cantilever'
  | 'lattice-interference'
  | 'phyllotaxis-spiral'
  | 'archipelago-cluster'
  | 'axial-monolith';
export type TemporalArc =
  | 'quiet-build-apex-resolve'
  | 'immediate-hook-counterpoint'
  | 'meditative-tidal-breath'
  | 'staccato-polyrhythmic-drive';
export interface ParametricDesignVector {
  readonly seed: number;
  readonly domain: string;
  readonly polarity: PalettePolarity;
  readonly harmonyMode: HarmonyMode;
  readonly paletteHex: readonly string[];
  readonly primaryHueDeg: number;
  readonly accentHueDeg: number;
  readonly chromaTarget: number;
  readonly contrastTarget: number;
  readonly spatialTopology: SpatialTopology;
  readonly focalPoint: readonly [number, number];
  readonly symmetryOrder: number;
  readonly layerDepth: number;
  readonly tempoBpm: number;
  readonly harmonicMode: string;
  readonly progression: string;
  readonly euclideanSteps: number;
  readonly euclideanPulses: number;
  readonly motionPacing: 'slow' | 'steady' | 'snappy';
  readonly temporalArc: TemporalArc;
  readonly densityTarget: number;
  readonly promptHints: readonly string[];
}
const TOPOLOGIES: readonly SpatialTopology[] = [
  'radial-vortex',
  'stratified-horizon',
  'asymmetric-cantilever',
  'lattice-interference',
  'phyllotaxis-spiral',
  'archipelago-cluster',
  'axial-monolith',
];
const ARCS: readonly TemporalArc[] = [
  'quiet-build-apex-resolve',
  'immediate-hook-counterpoint',
  'meditative-tidal-breath',
  'staccato-polyrhythmic-drive',
];
const MODES: readonly string[] = [
  'dorian', 'lydian', 'minor', 'mixolydian', 'phrygian', 'major',
  'pentatonicMinor', 'harmonicMinor', 'lydianDominant', 'wholeTone', 'hirajoshi', 'melodicMinor',
];
const PROGRESSIONS: readonly string[] = [
  'I-V-vi-IV', 'ii-V-I', 'I-vi-IV-V', 'i-bVII-bVI-V', 'i-iv-VII-III', 'I-bVII-IV-I',
  'i-iv-V7-i', 'I-II-IV-I', 'i-bII-i-V', 'I-bIII-IV-I', 'i-sus4-bVII-iv',
];
const colorEngine = new ColorVocabularyEngine();
const motionEngine = new MotionVocabularyEngine();
const musicEngine = new MusicVocabularyEngine();
const cinemaEngine = new CinematicLanguageEngine();
const writingEngine = new CreativeWritingEngine();
function fnv1a(input: string): number {
  let h = 2166136261;
  for (let i = 0; i < input.length; i++) {
    h ^= input.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return h >>> 0;
}
function inferTopology(text: string, hash: number): SpatialTopology {
  if (/\b(?:vortex|swirl|orbit|whirl|spiral|cyclone)\b/i.test(text)) return 'radial-vortex';
  if (/\b(?:horizon|strata|layer|landscape|mountain|ocean|wave|dune)\b/i.test(text)) return 'stratified-horizon';
  if (/\b(?:grid|lattice|crystal|interference|matrix|geometric|blueprint)\b/i.test(text)) return 'lattice-interference';
  if (/\b(?:botanic|flora|seed|sunflower|fern|coral|organic|growth)\b/i.test(text)) return 'phyllotaxis-spiral';
  if (/\b(?:island|cluster|swarm|flock|constellation|galaxy|nebula)\b/i.test(text)) return 'archipelago-cluster';
  if (/\b(?:tower|monolith|cathedral|totem|pillar|portal|arch)\b/i.test(text)) return 'axial-monolith';
  if (/\b(?:poster|swiss|bauhaus|editorial|diagram|architect)\b/i.test(text)) return 'asymmetric-cantilever';
  return TOPOLOGIES[hash % TOPOLOGIES.length]!;
}
export function deriveParametricCreativeVector(brief: string, domain: string = 'p5'): ParametricDesignVector {
  const text = String(brief ?? '').trim();
  const normDomain = String(domain ?? 'p5').trim().toLowerCase() || 'p5';
  const seed = fnv1a(`${normDomain}\0${text}`);
  const polarity = inferBriefPolarity(text);
  const colorPrefs = colorEngine.inferPreferences(text);
  const motionPrefs = motionEngine.inferPreferences(text);
  const musicPrefs = musicEngine.inferPreferences(text);
  const cinemaPrefs = cinemaEngine.inferPreferences(text);
  const writingPrefs = writingEngine.inferPreferences(text);
  const palette = deriveBriefColorPalette(text, { polarity });
  const paletteHex = palette.colors.map(c => c.hex);
  const primaryOklch = rgbToOklch(parseHexColor(paletteHex[2] ?? paletteHex[0] ?? '#5588ff'));
  const accentOklch = rgbToOklch(parseHexColor(paletteHex[3] ?? paletteHex[1] ?? '#ff8855'));
  const bpmMatch = text.match(/\b(\d{2,3})\s*bpm\b/i);
  const baseBpm = bpmMatch
    ? Math.max(48, Math.min(200, Number(bpmMatch[1])))
    : motionPrefs.pacing === 'slow' || musicPrefs.tempo === 'slow'
      ? 68 + (seed % 20)
      : motionPrefs.pacing === 'snappy' || musicPrefs.tempo === 'fast'
        ? 122 + (seed % 34)
        : 92 + (seed % 24);
  const fx = 0.28 + (((seed >>> 4) % 100) / 100) * 0.44;
  const fy = 0.30 + (((seed >>> 11) % 100) / 100) * 0.40;
  const motionPacing = motionPrefs.pacing ?? (baseBpm < 86 ? 'slow' : baseBpm > 120 ? 'snappy' : 'steady');
  const temporalArc: TemporalArc = cinemaPrefs.structure === 'hook-first'
    ? 'immediate-hook-counterpoint'
    : cinemaPrefs.structure === 'atmospheric' || motionPacing === 'slow'
      ? 'meditative-tidal-breath'
      : musicPrefs.rhythm === 'polyrhythmic' || musicPrefs.rhythm === 'syncopated'
        ? 'staccato-polyrhythmic-drive'
        : ARCS[(seed >>> 7) % ARCS.length]!;
  const euclideanSteps = musicPrefs.rhythm === 'polyrhythmic' ? 12 : musicPrefs.rhythm === 'syncopated' ? 16 : 8;
  const euclideanPulses = euclideanSteps === 12 ? 5 + (seed % 3) : euclideanSteps === 16 ? 5 + (seed % 5) : 3 + (seed % 3);
  const chromaTarget = colorPrefs.saturation === 'muted' ? 0.08 : colorPrefs.saturation === 'vivid' ? 0.20 : 0.14;
  const contrastTarget = colorPrefs.contrast === 'low' ? 3.5 : colorPrefs.contrast === 'high' ? 7.0 : 5.2;
  const densityTarget = motionPrefs.density === 'calm' || musicPrefs.density === 'sparse'
    ? 0.34
    : motionPrefs.density === 'busy' || musicPrefs.density === 'dense'
      ? 0.78
      : Number((0.46 + ((seed >>> 17) % 26) / 100).toFixed(2));
  const promptHints = [
    ...colorEngine.buildPromptHints(colorPrefs),
    ...motionEngine.buildPromptHints(motionPrefs),
    ...musicEngine.buildPromptHints(musicPrefs),
    ...cinemaEngine.buildPromptHints(cinemaPrefs),
    ...writingEngine.buildPromptHints(writingPrefs),
  ];
  return {
    seed,
    domain: normDomain,
    polarity,
    harmonyMode: palette.harmonyMode,
    paletteHex,
    primaryHueDeg: Math.round(primaryOklch.h),
    accentHueDeg: Math.round(accentOklch.h),
    chromaTarget,
    contrastTarget,
    spatialTopology: inferTopology(text, seed >>> 3),
    focalPoint: [Number(fx.toFixed(2)), Number(fy.toFixed(2))],
    symmetryOrder: 1 + ((seed >>> 9) % 6),
    layerDepth: 3 + ((seed >>> 13) % 2),
    tempoBpm: baseBpm,
    harmonicMode: MODES[(seed >>> 15) % MODES.length]!,
    progression: PROGRESSIONS[(seed >>> 19) % PROGRESSIONS.length]!,
    euclideanSteps,
    euclideanPulses,
    motionPacing,
    temporalArc,
    densityTarget,
    promptHints,
  };
}
export function synthesizeBriefVocabularyGuidance(brief: string, domain: string = 'p5'): string {
  const v = deriveParametricCreativeVector(brief, domain);
  const lines = [
    `PARAMETRIC DESIGN VECTOR (seed=${v.seed}, domain=${v.domain}):`,
    `- Polarity & OKLCH palette (${v.harmonyMode}, ${v.polarity}, target contrast ${v.contrastTarget}:1, chroma ${v.chromaTarget}): ${v.paletteHex.join(', ')}.`,
    `- Spatial architecture: topology=${v.spatialTopology}, focal=[${v.focalPoint[0]}, ${v.focalPoint[1]}], depthLayers=${v.layerDepth}, density=${v.densityTarget}, symmetryOrder=${v.symmetryOrder}.`,
    `- Temporal & sonic plan: bpm=${v.tempoBpm}, arc=${v.temporalArc}, pacing=${v.motionPacing}, mode=${v.harmonicMode}, progression=${v.progression}, euclid=E(${v.euclideanPulses},${v.euclideanSteps}).`,
  ];
  if (v.promptHints.length > 0) {
    lines.push(`- Vocabulary cues: ${v.promptHints.join(' ')}`);
  }
  return lines.join('\n');
}
