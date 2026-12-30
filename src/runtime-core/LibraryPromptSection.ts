import { LIBRARY_CARDS } from '../creative-vocabulary/LibraryCards.js';
const CARD_SAMPLE_SIZE = 4;
const DOMAIN_PREFERRED_CARDS: Readonly<Record<string, readonly string[]>> = Object.freeze({
  p5: ['culori', 'roughjs', 'perfect-freehand', 'matter-js', 'd3-contour', 'thing', 'paper', 'twgl', 'sinter-flow', 'sinter-look'],
  three: ['three-webgpu', 'three-tsl', 'three-gpu-pathtracer', 'holospot', 'thing', 'culori', 'three-mesh-bvh', 'sinter-look'],
  shader: ['sinter-glsl'],
  glsl: ['sinter-glsl'],
  strudel: ['tonaljs', 'thing', 'sinter-music'],
  tone: ['tonaljs', 'sinter-music'],
  music: ['tonaljs', 'sinter-music'],
  hydra: ['culori', 'twgl', 'sinter-look'],
  html: ['d3-delaunay', 'd3-contour', 'd3-geo', 'culori', 'roughjs', 'sinter-flow', 'sinter-look', 'd3'],
  dataviz: ['d3-delaunay', 'd3-contour', 'd3-geo', 'culori'],
  svg: ['paper', 'roughjs', 'perfect-freehand', 'culori'],
  kinetic: ['matter-js', 'roughjs', 'perfect-freehand', 'rapier2d', 'sinter-flow', 'd3'],
  freeform: ['fontkit', 'harfbuzz', 'culori', 'paper', 'sinter-flow', 'sinter-look', 'd3'],
  meta: ['fontkit', 'harfbuzz', 'culori', 'paper', 'sinter-flow', 'sinter-look', 'd3'],
  custom: ['fontkit', 'harfbuzz', 'culori', 'paper', 'sinter-flow', 'sinter-look', 'd3'],
});
const CARD_CUES: Readonly<Record<string, RegExp>> = Object.freeze({
  paper: /\b(boolean|union|intersect|offset path|cut ?file|plotter|vector (shape|cut))/i,
  twgl: /\b(ping-?pong|gpgpu|framebuffer|feedback buffer|reaction[- ]diffusion|fluid sim)/i,
  thing: /\b(tessellat|subdivision|spline|convex hull|voronoi|delaunay|computational geometry|packing)/i,
  culori: /\b(palette|oklch|colou?r (ramp|scale|science)|gradient ramp|perceptual)/i,
  roughjs: /\b(sketch(y|ed)?|hand-?drawn|hachure|doodle)/i,
  d3: /\b(force[- ]directed|force layout|network graph|node[- ]link|treemap|hierarch|dendrogram|circle packing|sunburst)/i,
  'd3-contour': /\b(contour|isoline|topograph)/i,
  rapier2d: /\b(deterministic physics|replay|same seed|rigid ?bod)/i,
  'matter-js': /\b(physics|collision|gravity|stack(ing)?|falling|bounc)/i,
  'three-mesh-bvh': /\b(raycast|ray ?cast|bvh|picking|sculpt|paint(ing)? on|closest point|collision mesh)/i,
  'sinter-look': /\b(crt|scanline|phosphor|film grain|grain|vhs|retro|terminal|analog(ue)?|monitor|80s|cyberpunk|blade runner)/i,
  'sinter-flow': /\b(flow ?field|particles?|curl|perlin|noise field|swarm|wind|drift|streamline)/i,
  'sinter-music': /\b(euclid|polyrhythm|arpeggi|markov|song (form|structure)|verse|chorus|generative (rhythm|melody))/i,
});
const CUE_SLOTS = 2;
const NO_LIBRARY_DOMAINS: ReadonlySet<string> = new Set(['ascii', 'textgen', 'blender', 'nbe', 'cinema', 'datamosh']);
export function libraryPromptSection(rng: () => number = Math.random, domain?: string, brief?: string): string {
  const cards = LIBRARY_CARDS;
  if (!cards || cards.length === 0) return '';
  if (domain && NO_LIBRARY_DOMAINS.has(domain)) return '';
  const lookupDomain = domain === 'meta' || domain === 'custom' ? 'freeform' : domain;
  const preferredIds = lookupDomain ? DOMAIN_PREFERRED_CARDS[lookupDomain === 'shader' ? 'glsl' : lookupDomain] : undefined;
  const sampled: typeof cards[number][] = [];
  const used = new Set<string>();
  const cued = brief ? (preferredIds ?? []).filter((id) => CARD_CUES[id]?.test(brief)).slice(0, CUE_SLOTS) : [];
  const head = (preferredIds ?? []).filter((id) => !cued.includes(id));
  for (const id of [...cued, ...head].slice(0, CARD_SAMPLE_SIZE)) {
    const card = cards.find(c => c.id === id);
    if (card) { sampled.push(card); used.add(card.id); }
  }
  const rest = cards.filter(c => !used.has(c.id) && (!c.domains || (lookupDomain !== undefined && c.domains.includes(lookupDomain))))
    .filter(c => !(domain === 'glsl' || domain === 'shader') || c.domains !== undefined);
  while (sampled.length < Math.min(CARD_SAMPLE_SIZE, cards.length) && rest.length > 0) {
    const raw = rng();
    const frac = raw < 0 ? 0 : raw > 1 ? 0.999999 : raw;
    const i = Math.min(Math.floor(frac * rest.length), rest.length - 1);
    sampled.push(rest.splice(i, 1)[0]);
  }
  const lines = sampled.map(c => {
    const calls = c.highPayoffCalls.length > 0 ? `\n    calls: ${c.highPayoffCalls.join(' | ')}` : '';
    const rules = c.rules && c.rules.length > 0 ? `\n    rules: ${c.rules.join(' | ')}` : '';
    return `- ${c.id} (${c.access}): ${c.summary}${calls}${rules}`;
  }).join('\n');
  const autoLoadNote = domain === 'glsl' || domain === 'shader'
    ? ''
    : '; script globals SinterFlow, SinterLook, SinterMusic, culori, rough, Matter, paper, and twgl auto-load when called in code';
  return `\n\nOPTIONAL LIBRARY CAPABILITIES — you may use these (max 3 DISTINCT ids per piece, ONLY if they genuinely serve it; plain-canvas skills are always fine; 'thing' is ONE id covering every @thi.ng/ package${autoLoadNote}):\n${lines}\nIf you use any module library, END YOUR RESPONSE with this exact line AFTER the closing code fence (never inside code, never mid-prose):\nlibraries: id1, id2\nFor layered pieces: layers: p5[id1] strudel[id2]\n\nEXAMPLE — a p5 piece that builds a perceptual color ramp with culori ends its reply like this:\n\`\`\`\nlibraries: culori\n\`\`\``;
}
export { DOMAIN_PREFERRED_CARDS };
