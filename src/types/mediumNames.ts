export const MEDIUM_LABELS: Readonly<Record<string, string>> = Object.freeze({
  p5: 'p5.js sketch',
  three: 'three.js scene',
  shader: 'shader',
  glsl: 'shader',
  webgl: 'shader',
  fragment: 'shader',
  hydra: 'hydra feedback synth',
  svg: 'SVG drawing',
  html: 'webpage',
  webpage: 'webpage',
  dataviz: 'data visualization',
  kinetic: 'kinetic type and CSS motion',
  ascii: 'ASCII art',
  textgen: 'concrete poetry',
  strudel: 'strudel live-coded music',
  tone: 'Tone.js sound piece',
  blender: 'Blender render',
  nbe: 'fluid light simulation',
  datamosh: 'codec datamosh',
  mosh: 'codec datamosh',
  cinema: 'code cinema',
  'code-cinema': 'code cinema',
  'code-video': 'code cinema',
  codevideo: 'code cinema',
  freeform: 'freeform',
  custom: 'freeform',
  meta: 'freeform',
});
export const MEDIUM_NAME_ALIASES: Readonly<Record<string, string>> = Object.freeze({ webpage: 'html', 'concrete-poetry': 'textgen', concretepoetry: 'textgen', concrete_poetry: 'textgen', poetry: 'textgen', concrete: 'textgen', fluid: 'nbe', mosh: 'datamosh', 'code-cinema': 'cinema', 'code-video': 'cinema', codevideo: 'cinema', code_video: 'cinema', 'retro-video': 'cinema', invented: 'freeform', custom: 'freeform', meta: 'freeform', });
export function resolveMediumName(value: string): string {
  const key = String(value ?? '').toLowerCase().trim();
  return MEDIUM_NAME_ALIASES[key] ?? value;
}
export function mediumLabel(value: string): string {
  const raw = String(value ?? '');
  const key = raw.toLowerCase().trim();
  return MEDIUM_LABELS[key] ?? MEDIUM_LABELS[resolveMediumName(key)] ?? raw;
}
export const PUBLIC_MEDIUMS: readonly string[] = Object.freeze(['p5', 'three', 'shader', 'hydra', 'svg', 'html', 'dataviz', 'kinetic', 'ascii', 'textgen', 'strudel', 'tone', 'blender', 'nbe', 'datamosh', 'cinema', 'freeform',]);
export const EXCLUDED_MEDIUMS: Readonly<Record<string, string>> = Object.freeze({ glsl: 'same medium as shader (alias)', webgl: 'same medium as shader (alias)', fragment: 'same medium as shader (alias)', custom: 'old name of freeform medium (alias)', meta: 'old name of freeform medium (alias)', revideo: 'removed medium', hyperframes: 'removed medium', unknown: 'internal routing value', generic: 'internal routing value', music: 'internal routing value (group of strudel/tone)', code: 'internal routing value', });
const NUMBER_WORDS = ['zero', 'one', 'two', 'three', 'four', 'five', 'six', 'seven', 'eight', 'nine', 'ten', 'eleven', 'twelve', 'thirteen', 'fourteen', 'fifteen', 'sixteen', 'seventeen', 'eighteen', 'nineteen', 'twenty'];
export function mediumCountWord(): string { return NUMBER_WORDS[PUBLIC_MEDIUMS.length] ?? String(PUBLIC_MEDIUMS.length); }
export const RESULT_STATE_LABELS: Readonly<Record<string, string>> = Object.freeze({ scoreDegraded: 'unscored', renderDegraded: 'partial', });
export function entropyQualityLabel(value: string): string { return value === 'degraded' ? 'limited' : value; }
export const RUN_LABELS = Object.freeze({ attempts: 'Attempts', receipt: 'Signed receipt', detectedMedium: 'Detected medium', forcedMedium: 'Medium (forced via --domain)', });
export const TAGLINE = 'S1NTR: a tool for coding art.';
