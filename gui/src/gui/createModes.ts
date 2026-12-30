export type CreateModeId =
  | 'auto'
  | 'p5'
  | 'three'
  | 'glsl'
  | 'hydra'
  | 'svg'
  | 'html'
  | 'dataviz'
  | 'kinetic'
  | 'ascii'
  | 'textgen'
  | 'strudel'
  | 'tone'
  | 'nbe'
  | 'datamosh'
  | 'blender'
  | 'freeform'
  | 'custom'
  | 'hyperframes'
  | 'text'
  | 'revideo'
  | 'organism';
export type WorkbenchExecutionMode = 'draft' | 'prove';
export type CreateModeKind = 'auto' | 'visual' | 'audio' | 'audiovisual';
export interface CreateModeOption { id: CreateModeId; label: string; stageLabel: string; promptHint?: string; blurb?: string; kind?: CreateModeKind; }
export const CREATE_MODE_OPTIONS: CreateModeOption[] = [
  { id: 'auto', label: 'Auto (Layered)', stageLabel: 'Layered planner routing', kind: 'auto', blurb: 'Sinter decides whether one medium or stacked layers best fit your idea.' },
  { id: 'p5', label: 'p5.js sketch', stageLabel: 'p5.js sketch', promptHint: 'Create a p5.js generative sketch.', kind: 'visual', blurb: '2D generative canvas for particles, flow fields, and organic motion.' },
  { id: 'three', label: 'Three.js scene', stageLabel: 'Three.js scene', promptHint: 'Create a Three.js 3D scene.', kind: 'visual', blurb: 'Real-time 3D sculpture, lighting, depth, and orbiting cameras.' },
  { id: 'glsl', label: 'GLSL shader', stageLabel: 'GLSL fragment shader', promptHint: 'Create a GLSL fragment shader.', kind: 'visual', blurb: 'Every pixel computed live on the GPU for optics, caustics, and fields.' },
  { id: 'hydra', label: 'Hydra visual', stageLabel: 'Hydra video synth', promptHint: 'Create a Hydra video synth sketch.', kind: 'visual', blurb: 'Live video synth for feedback loops, kaleidoscopes, and analog warp.' },
  { id: 'svg', label: 'SVG vector', stageLabel: 'SVG vector asset', promptHint: 'Create a raw SVG vector asset.', kind: 'visual', blurb: 'Crisp scalable vector art and die-cut prepress emblems.' },
  { id: 'html', label: 'Web art (HTML)', stageLabel: 'Creative web artwork', promptHint: 'Create a creative HTML/CSS net.art piece for beauty, exploration, and wonder (not a landing page or dashboard).', kind: 'visual', blurb: 'Open-web sculptures, CSS optical chambers, and poetic hypertext worlds.' },
  { id: 'dataviz', label: 'DataViz (D3)', stageLabel: 'Data visualization', promptHint: 'Create a D3.js data visualization HTML artifact.', kind: 'visual', blurb: 'Harmonic charts, geological strata diagrams, and data-driven drawings.' },
  { id: 'kinetic', label: 'Kinetic type', stageLabel: 'CSS kinetic typography', promptHint: 'Create CSS kinetic typography as a complete animated HTML artifact.', kind: 'visual', blurb: 'Choreographed typography where letters move and breathe.' },
  { id: 'ascii', label: 'ASCII art', stageLabel: 'ASCII art', promptHint: 'Create ASCII art.', kind: 'visual', blurb: 'Monospace glyph compositions built from character density.' },
  { id: 'textgen', label: 'Concrete poetry', stageLabel: 'Concrete poetry', promptHint: 'Create concrete poetry word art.', kind: 'visual', blurb: 'Spatial poetry where line breaks and rhythm form the image.' },
  { id: 'strudel', label: 'Strudel music', stageLabel: 'Strudel music pattern', promptHint: 'Create a Strudel live-coding music pattern.', kind: 'audio', blurb: 'Live-coded cyclic rhythms and harmonic patterns.' },
  { id: 'tone', label: 'Tone.js audio', stageLabel: 'Tone.js audio', promptHint: 'Create a Tone.js Web Audio sketch.', kind: 'audio', blurb: 'Browser synthesis, drones, resonators, and sequences.' },
  { id: 'nbe', label: 'Fluid light (NBE)', stageLabel: 'Fluid light simulation', promptHint: 'Create an NBE fluid light simulation with a custom fieldLaw equation.', kind: 'visual', blurb: 'Advected light fields driven by LLM-authored vector equations and OKLab ramps.' },
  { id: 'datamosh', label: 'Codec datamosh', stageLabel: 'Codec datamosh', promptHint: 'Target creative domain: datamosh. Design a codec datamosh plan with I-frame stripping and P-frame holds.', kind: 'visual', blurb: 'Real MPEG-4 bitstream glitch edits over licence-checked video clips.' },
  { id: 'blender', label: 'Blender render', stageLabel: 'Blender 3D still', promptHint: 'Target creative domain: blender. Create a headless Blender bpy script.', kind: 'visual', blurb: 'Headless Python bpy sculptures rendered to still frames.' },
  { id: 'freeform', label: 'Freeform', stageLabel: 'Freeform medium', promptHint: 'Target creative domain: freeform. Build a self-contained HTML piece in any medium you choose.', kind: 'visual', blurb: 'Open-ended medium for forms outside the 15 fixed engines.' },
  { id: 'organism', label: 'Organism (Strudel + Hydra)', stageLabel: 'Strudel + Hydra organism', kind: 'audiovisual', blurb: 'Strudel and Hydra coupled so sound and visuals react together.' },
];
export function createModeKindLabel(kind?: CreateModeKind): string {
  switch (kind) {
    case 'audio': return 'Sound';
    case 'audiovisual': return 'Sound + visuals';
    case 'auto': return 'Layered smart pick';
    default: return 'Visual';
  }
}
export function getCreateModeOption(mode: string): CreateModeOption {
  const normalized = mode === 'custom' || mode === 'meta' || mode === 'invented' ? 'freeform' : mode;
  return CREATE_MODE_OPTIONS.find((option) => option.id === normalized) ?? CREATE_MODE_OPTIONS[0];
}
export function detectPromptCreateMode(prompt: string): CreateModeId | null {
  const lower = prompt.toLowerCase();
  if (/\bdatamosh(?:ing|ed)?\b|\bcodec\s+glitch\b|\bp[-\s]?frame\s+(?:bloom|smear|repeat|hold)\b/.test(lower)) return 'datamosh';
  if (/\bhydra\b|\bvideo synth\b/.test(lower)) return 'hydra';
  if (/\bblender\b|\bbpy\b/.test(lower)) return 'blender';
  if (/\bnbe\b|\bneural\s+bloom\b|\bfluid\s+light\b/.test(lower)) return 'nbe';
  if (/\btone(?:\.js)?\b|\bweb audio\b|\bsynth\b/.test(lower)) return 'tone';
  if (/\bstrudel\b|\blive coding\b/.test(lower)) return 'strudel';
  if (/\bthree(?:\.js)?\b|\b3d\b|\bwebgl scene\b/.test(lower)) return 'three';
  if (/\bglsl\b|\bfragment shader\b|\bshader\b/.test(lower)) return 'glsl';
  if (/\bd3(?:\.js)?\b|\bdataviz\b|\bdata\s+visuali[sz]ation\b/.test(lower)) return 'dataviz';
  if (/\bkinetic\b|\bkinetic typography\b|\bmoving typography\b|\banimated text\b/.test(lower)) return 'kinetic';
  if (/\bconcrete\s+poetry\b|\bword\s+art\b/.test(lower)) return 'textgen';
  if (/\bnet\.?art\b|\bweb\s+art\b|\bwebpage\b|\bhtml\b|\bcss\b/.test(lower)) return 'html';
  if (/\bsvg\b|\bvector\b/.test(lower)) return 'svg';
  if (/\bp5(?:\.js)?\b|\bcreative coding sketch\b/.test(lower)) return 'p5';
  if (/\bascii\b/.test(lower)) return 'ascii';
  return null;
}
export function buildWorkbenchPrompt(mode: CreateModeId, prompt: string): string {
  const trimmed = prompt.trim();
  const promptMode = detectPromptCreateMode(trimmed);
  const option = getCreateModeOption(promptMode ?? mode);
  if (!trimmed || !option.promptHint) return trimmed;
  return `${option.promptHint}\n\nUser prompt: ${trimmed}`;
}
export function usesOrganismApi(mode: CreateModeId): boolean { return mode === 'organism'; }
export function requiresBridgeSession(mode: CreateModeId): boolean { return !usesOrganismApi(mode); }
export function buildWorkbenchRunOptions(executionMode: WorkbenchExecutionMode, maxIterations: number) { return buildWorkbenchRunOptionsForMode(executionMode, maxIterations, 'auto'); }
function normalizeDraftTimeout(timeoutMinutes: number | undefined, fallbackMinutes: number): number {
  const parsed = Number(timeoutMinutes);
  if (!Number.isFinite(parsed)) return fallbackMinutes;
  return Math.min(30, Math.max(1, Math.round(parsed)));
}
export function buildWorkbenchRunOptionsForMode(
  executionMode: WorkbenchExecutionMode, maxIterations: number, mode: CreateModeId, configuredTimeoutMinutes?: number, minQualityScore?: number,
) {
  const slowerDraftModes: CreateModeId[] = ['hydra', 'strudel', 'tone', 'revideo', 'hyperframes'];
  const gate = typeof minQualityScore === 'number' ? { minQualityScore } : {};
  if (executionMode === 'draft') {
    const fallbackTimeoutMinutes = slowerDraftModes.includes(mode) ? 3 : 1;
    return { executionMode: 'draft' as const, maxIterations, candidateCount: 3, timeoutMinutes: normalizeDraftTimeout(configuredTimeoutMinutes, fallbackTimeoutMinutes), ...gate, };
  }
  return { executionMode: 'prove' as const, maxIterations, candidateCount: 3, timeoutMinutes: 3, ...gate, };
}
