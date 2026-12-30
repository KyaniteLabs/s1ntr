export type CreativeDomain = 'visual' | 'audio' | 'code' | 'music' | 'shader' | '3d';
export interface CrossoverMapping {
  source: CreativeDomain;
  target: CreativeDomain;
  techniqueMap: Record<string, string>;
  decisionMap: Record<string, (value: number | string) => string | number>;
}
export interface CrossoverResult {
  sourceDomain: CreativeDomain;
  targetDomain: CreativeDomain;
  transferredTechniques: string[];
  adaptedDecisions: Record<string, string | number>;
  creativityLevel: number;
}
export const DOMAIN_MAPPINGS: Record<string, CrossoverMapping> = {
  'music→visual': {
    source: 'music',
    target: 'visual',
    techniqueMap: { tempo: 'animation_speed', key: 'color_palette', volume: 'opacity', rhythm: 'pattern_repeat', },
    decisionMap: {
      bpm: (v: number | string) =>
        typeof v === 'number' ? Math.round((v / 160) * 100) / 100 : v,
      scale: (v: number | string) =>
        typeof v === 'string' ? v.replace('major', 'warm').replace('minor', 'cool') : v,
      velocity: (v: number | string) =>
        typeof v === 'number' ? Math.round(Math.max(0, Math.min(1, v / 127)) * 100) / 100 : v,
    },
  },
  'visual→music': {
    source: 'visual',
    target: 'music',
    techniqueMap: { animation_speed: 'tempo', color_palette: 'key', opacity: 'volume', pattern_repeat: 'rhythm', },
    decisionMap: {
      animation_speed: (v: number | string) =>
        typeof v === 'number' ? Math.round(v * 160) : v,
      palette_tone: (v: number | string) =>
        typeof v === 'string' ? v.replace('warm', 'major').replace('cool', 'minor') : v,
    },
  },
  'visual→code': {
    source: 'visual',
    target: 'code',
    techniqueMap: { color: 'variable_naming', layout: 'code_structure', complexity: 'cyclomatic_complexity', },
    decisionMap: {
      hue: (v: number | string) =>
        typeof v === 'number' ? v < 180 ? 'descriptive' : 'concise' : v,
      grid_density: (v: number | string) =>
        typeof v === 'number' ? v > 0.5 ? 'modular' : 'flat' : v,
      layer_count: (v: number | string) =>
        typeof v === 'number' ? Math.max(1, Math.round(v)) : v,
    },
  },
  'code→visual': {
    source: 'code',
    target: 'visual',
    techniqueMap: { variable_naming: 'color', code_structure: 'layout', cyclomatic_complexity: 'complexity', },
    decisionMap: {
      naming_style: (v: number | string) =>
        typeof v === 'string' ? v === 'descriptive' ? 30 : 210 : v,
      structure_type: (v: number | string) =>
        typeof v === 'string' ? v === 'modular' ? 0.8 : 0.2 : v,
    },
  },
  'code→music': {
    source: 'code',
    target: 'music',
    techniqueMap: { function_count: 'voice_count', nesting: 'harmony_layers', loc: 'duration', },
    decisionMap: {
      functions: (v: number | string) =>
        typeof v === 'number' ? Math.max(1, Math.min(8, Math.round(v / 5))) : v,
      depth: (v: number | string) =>
        typeof v === 'number' ? Math.max(1, Math.min(6, Math.round(v))) : v,
      lines: (v: number | string) =>
        typeof v === 'number' ? Math.round((v / 200) * 120) : v,
    },
  },
  'music→code': {
    source: 'music',
    target: 'code',
    techniqueMap: { voice_count: 'function_count', harmony_layers: 'nesting', duration: 'loc', },
    decisionMap: {
      voices: (v: number | string) =>
        typeof v === 'number' ? v * 5 : v,
      layers: (v: number | string) =>
        typeof v === 'number' ? Math.max(1, Math.round(v)) : v,
      seconds: (v: number | string) =>
        typeof v === 'number' ? Math.round((v / 120) * 200) : v,
    },
  },
};
function mappingKey(source: CreativeDomain, target: CreativeDomain): string {
  return `${source}→${target}`;
}
function computeCreativity(
  mapping: CrossoverMapping | undefined, decisionCount: number, creativityHint?: number,
): number {
  if (creativityHint !== undefined) { return Math.max(0, Math.min(1, creativityHint)); }
  const decisionScore = Math.min(decisionCount / 4, 1);
  const distanceBonus = mapping ? 0 : 0.3;
  return Math.round(Math.min(1, 0.4 + decisionScore * 0.4 + distanceBonus) * 100) / 100;
}
export function crossoverReasoning(
  source: CreativeDomain, target: CreativeDomain, technique: string, decisions: Record<string, string | number>, creativity?: number,
): CrossoverResult {
  const key = mappingKey(source, target);
  const mapping = DOMAIN_MAPPINGS[key];
  let transferredTechniques: string[];
  if (mapping && Object.hasOwn(mapping.techniqueMap, technique)) { transferredTechniques = [mapping.techniqueMap[technique]]; } else {
    transferredTechniques = [`${technique}_as_${target}`];
  }
  const adaptedDecisions: Record<string, string | number> = {};
  for (const [dKey, dValue] of Object.entries(decisions)) {
    if (mapping && Object.hasOwn(mapping.decisionMap, dKey)) { adaptedDecisions[dKey] = mapping.decisionMap[dKey](dValue); } else { adaptedDecisions[dKey] = dValue; }
  }
  return {
    sourceDomain: source,
    targetDomain: target,
    transferredTechniques,
    adaptedDecisions,
    creativityLevel: computeCreativity(mapping, Object.keys(adaptedDecisions).length, creativity),
  };
}
export function combineReasoning(
  sources: Array<{ domain: CreativeDomain; technique: string; weight: number }>,
): { hybridTechnique: string; domains: CreativeDomain[] } {
  if (sources.length === 0) { return { hybridTechnique: '', domains: [] }; }
  const sorted = [...sources].sort((a, b) => b.weight - a.weight);
  const hybridTechnique = sorted.map((s) => s.technique).join('-');
  const domains = sorted.map((s) => s.domain);
  return { hybridTechnique, domains };
}
