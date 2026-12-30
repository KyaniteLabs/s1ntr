import { LLMClient } from '../llm/LLMClient.js';
import { PromptLibrary } from '../prompts/index.js';
import { generateEuclideanPattern, rotatePattern } from './EuclideanRhythm.js';
import { generateMarkovMelody, buildTransitionMatrix } from './MarkovChain.js';
import { noteToMidi, midiToNote, getScaleNotes, quantizeToScale, generateProgression, deriveParametricMusicPlan, SCALE_INTERVALS, NOTES, } from './TheoryEngine.js';
import { generateArpeggio, type ArpMode } from './Arpeggiator.js';
import { classifyRhyme, getRhymeScore } from './RhymeEngine.js';
import { countSyllables, countLineSyllables } from './SyllableCounter.js';
import { listTemplates, buildStructureFromTemplate } from './StructureTemplates.js';
import { Logger } from '../utils/Logger.js';
import { compileCreativeThesis, creativeThesisIdentity, creativeThesisPromptContext, type CreativeThesis } from '../creative-intelligence/CreativeIntelligence.js';
import { createDeterministicMusicArtifact, type DeterministicMusicArtifact, type MusicSoundEvidence } from './MusicSoundArtifact.js';
export const MusicTheory = {
  generateEuclideanPattern,
  rotatePattern,
  generateMarkovMelody,
  noteToMidi,
  midiToNote,
  getScaleNotes,
  quantizeToScale,
  generateProgression,
  SCALE_INTERVALS,
  NOTES,
  generateArpeggio,
  classifyRhyme,
  getRhymeScore,
  countSyllables,
  countLineSyllables,
  listTemplates,
  buildStructureFromTemplate,
} as const;
export type GenerateMusicPlatform = 'strudel' | 'p5-webaudio';
export interface GenerateMusicOptions {
  prompt: string;
  sourcePrompt?: string;
  bpm?: number;
  duration?: string;
  platform?: GenerateMusicPlatform;
  signal?: AbortSignal;
  llm?: LLMClient;
  creativeThesis?: CreativeThesis;
  deterministicArtifact?: boolean;
  allowTemplateFallback?: boolean;
  theoryBrief?: boolean;
}
export interface GenerateMusicResult {
  code: string;
  source: 'llm' | 'template' | 'deterministic';
  path?: string;
  artifact?: DeterministicMusicArtifact;
  evidence?: MusicSoundEvidence;
}
export function compileMusicCreativeThesis(prompt: string): CreativeThesis {
  const requested = compileCreativeThesis(prompt);
  if (requested.disposition !== 'supported') throw new Error('Music request is unsupported');
  return creativeThesisIdentity(requested).principleId.startsWith('music-')
    ? requested
    : compileCreativeThesis(prompt, { requestedPrinciples: ['music-timbre'] });
}
export async function generateMusic(options: GenerateMusicOptions): Promise<GenerateMusicResult> {
  const { prompt, bpm = 120, platform = 'strudel', signal, llm } = options;
  const p = (prompt || '').trim().toLowerCase();
  const sourcePrompt = options.sourcePrompt ?? prompt;
  if (typeof sourcePrompt !== 'string' || sourcePrompt.trim().length === 0) { throw new Error('Music request must be a non-empty creative brief'); }
  const requestedThesis = compileMusicCreativeThesis(sourcePrompt);
  const thesis = options.creativeThesis ?? requestedThesis;
  const requestedIdentity = creativeThesisIdentity(requestedThesis);
  const suppliedIdentity = creativeThesisIdentity(thesis);
  const compatible = options.sourcePrompt === undefined
    ? requestedIdentity.thesisId === suppliedIdentity.thesisId
    : requestedIdentity.principleId === suppliedIdentity.principleId;
  if (!compatible) { throw new Error('Music artifact thesis does not exactly match the requested music thesis'); }
  if (options.deterministicArtifact) {
    const artifact = createDeterministicMusicArtifact(thesis);
    return { code: artifact.code, source: 'deterministic', artifact, evidence: artifact.evidence };
  }
  let llmFailure: unknown = new Error('no provider is configured');
  if (LLMClient.isConfigured()) {
    try {
      const code = await generateMusicLLM(prompt, bpm, platform, signal, llm, thesis, options.theoryBrief === true);
      if (code) return { code, source: 'llm' };
      llmFailure = new Error('LLM returned no code');
    } catch (err) {
      llmFailure = err;
      Logger.error('generateMusic', 'LLM generation failed:', err);
    }
  }
  if (options.allowTemplateFallback !== true) {
    const detail = llmFailure instanceof Error ? llmFailure.message : String(llmFailure);
    throw new Error(`Music generation failed (${detail}); refusing the built-in pattern. Pass allowTemplateFallback to opt in.`);
  }
  Logger.info('generateMusic', `Using template fallback for platform: ${platform}`);
  if (platform === 'strudel') {
    const code = getStrudelCode(p, bpm);
    return { code, source: 'template' };
  }
  if (platform === 'p5-webaudio') {
    const code = getP5WebAudioCode(p, bpm);
    return { code, source: 'template' };
  }
  const code = getStrudelCode(p, bpm);
  return { code, source: 'template' };
}
async function generateMusicLLM(prompt: string, bpm: number, platform: GenerateMusicPlatform, signal?: AbortSignal, llm?: LLMClient, creativeThesis?: CreativeThesis, theoryBrief = false): Promise<string> {
  const client = llm ?? new LLMClient({ role: 'generator' });
  let systemPrompt: string;
  let userPrompt: string;
  if (platform === 'strudel') {
    const rendered = PromptLibrary.render('music.strudel', { bpm: String(bpm), prompt });
    systemPrompt = rendered.system;
    userPrompt = creativeThesis ? `${rendered.user}\n\n${creativeThesisPromptContext(creativeThesis)}` : rendered.user;
  } else {
    const rendered = PromptLibrary.render('music.p5-webaudio', { bpm: String(bpm), prompt });
    systemPrompt = rendered.system;
    userPrompt = creativeThesis ? `${rendered.user}\n\n${creativeThesisPromptContext(creativeThesis)}` : rendered.user;
  }
  if (theoryBrief) userPrompt = `${userPrompt}\n\n${buildMusicTheoryBrief(prompt.trim().toLowerCase(), bpm)}`;
  const response = await client.generate(systemPrompt, userPrompt, signal);
  if (!response.success || !response.code || response.code.trim().length === 0) { return ''; }
  return response.code.trim();
}
interface MusicalIntent { root: string; scale: string; steps: number; pulses: number; rotation: number; arpMode: ArpMode; }
function deriveMusicalIntent(prompt: string): MusicalIntent {
  const clean = prompt.trim().toLowerCase();
  if (
    clean.includes('ambient') || clean.includes('drone') || clean.includes('pad') || clean.includes('atmospheric')
  ) { return { root: 'A', scale: 'pentatonicMinor', steps: 8, pulses: 3, rotation: 0, arpMode: 'up' }; }
  if (clean.includes('dark') || clean.includes('minor') || clean.includes('sad')) { return { root: 'D', scale: 'minor', steps: 8, pulses: 5, rotation: 0, arpMode: 'down' }; }
  if (clean.includes('bright') || clean.includes('happy') || clean.includes('major')) { return { root: 'C', scale: 'major', steps: 8, pulses: 5, rotation: 0, arpMode: 'up' }; }
  if (clean.includes('blues') || clean.includes('jazz')) { return { root: 'E', scale: 'blues', steps: 16, pulses: 7, rotation: 0, arpMode: 'upDown' }; }
  if (clean.includes('beat') || clean.includes('drums') || clean.includes('percussion') || clean.includes('kick') || clean === 'beeps melody') {
    return { root: 'C', scale: 'pentatonicMajor', steps: 8, pulses: 3, rotation: 0, arpMode: 'up' };
  }
  const plan = deriveParametricMusicPlan(clean);
  return { root: plan.key, scale: plan.scale, steps: plan.euclidean.steps, pulses: plan.euclidean.pulses, rotation: plan.euclidean.rotation, arpMode: 'up' };
}
export function buildMusicTheoryBrief(prompt: string, bpm = 120): string {
  const intent = deriveMusicalIntent(prompt.toLowerCase());
  const scaleNotes = getScaleNotes(intent.root, intent.scale, 3, 4).slice(0, 8).map(midiToStrudelNote);
  const onsets = rotatePattern(generateEuclideanPattern(intent.steps, intent.pulses), intent.rotation);
  const minorish = ['minor', 'pentatonicMinor', 'blues'].includes(intent.scale);
  const chords = generateProgression(intent.root, minorish ? 'ii-V-I' : 'I-IV-V-I', 4)
    .map((c) => `${c.root} ${c.type}`).join(' | ');
  return [
    'Music theory plan (use it; do not invent a different key):',
    `- Key and scale: ${intent.root} ${intent.scale} at ${bpm} BPM`,
    `- Scale notes: ${scaleNotes.join(' ')}`,
    `- Rhythm: Euclidean E(${intent.pulses},${intent.steps}) = ${euclideanToStrudelMask(onsets, 'x')}`,
    `- Chords: ${chords}`,
  ].join('\n');
}
function midiToStrudelNote(midi: number): string {
  const { note, octave } = midiToNote(midi);
  return `${note.toLowerCase()}${octave}`;
}
function midiToFreq(midi: number): number { return Math.round(440 * Math.pow(2, (midi - 69) / 12) * 100) / 100; }
function euclideanToStrudelMask(pattern: number[], hit: string): string { return pattern.map((step) => (step === 1 ? hit : '~')).join(' '); }
function getStrudelCode(prompt: string, bpm: number): string {
  const bpmLine = `setcps(${bpm / 60})`;
  const intent = deriveMusicalIntent(prompt);
  const euclid = rotatePattern(generateEuclideanPattern(intent.steps, intent.pulses), intent.rotation,);
  const scaleNotes = getScaleNotes(intent.root, intent.scale, 3, 4);
  const palette = scaleNotes.slice(0, Math.min(scaleNotes.length, 8));
  const arp = generateArpeggio({ mode: intent.arpMode, octaveRange: 1, notesPerBeat: 4, baseNotes: palette }, intent.pulses, 0.25,);
  const melodyNotes = arp.map((n) => midiToStrudelNote(n.pitch)).join(' ');
  const isAmbient = prompt.includes('ambient') || prompt.includes('drone') || prompt.includes('pad') || prompt.includes('atmospheric');
  const isPercussion = prompt.includes('beat') || prompt.includes('drums') || prompt.includes('percussion') || prompt.includes('kick');
  const isGlitch = prompt.includes('glitch') || prompt.includes('glitchy') || prompt.includes('stutter') || prompt.includes('degrade');
  const isReactive = prompt.includes('reactive');
  if (isGlitch) {
    return `// Strudel - glitch (paste at strudel.repl.co)
// scale ${intent.root} ${intent.scale}, euclid E(${intent.pulses},${intent.steps})
${bpmLine}
note("[${melodyNotes}]").sound("sawtooth").stutter(4).degrade(0.3).lpf(800).gain(0.3)
`;
  }
  if (isReactive) {
    return `// Strudel - reactive (paste at strudel.repl.co)
// scale ${intent.root} ${intent.scale}, euclid E(${intent.pulses},${intent.steps})
${bpmLine}
stack(
  note("[${melodyNotes}]").sound("sawtooth").lpf(800).gain(0.3),
  s("${euclideanToStrudelMask(euclid, 'hh')}").gain(0.2)
).slow(2)
`;
  }
  if (isAmbient) {
    return `// Strudel - ambient (paste at strudel.repl.co)
// scale ${intent.root} ${intent.scale}, euclid E(${intent.pulses},${intent.steps})
${bpmLine}
stack(
  note("[${melodyNotes}]").sound("sine").slow(2),
  s("${euclideanToStrudelMask(euclid, 'bd')}").slow(4)
).slow(0.5)
`;
  }
  if (isPercussion) {
    return `// Strudel - drums (paste at strudel.repl.co)
// euclid E(${intent.pulses},${intent.steps})
${bpmLine}
s2("${euclideanToStrudelMask(euclid, 'bd')}, hh*8")
`;
  }
  return `// Strudel (paste at strudel.repl.co)
// scale ${intent.root} ${intent.scale}, euclid E(${intent.pulses},${intent.steps})
${bpmLine}
note("[${melodyNotes}]").sound("sawtooth").lpf(800).gain(0.3)
`;
}
function getP5WebAudioCode(prompt: string, bpm: number): string {
  const intent = deriveMusicalIntent(prompt);
  const scaleNotes = getScaleNotes(intent.root, intent.scale, 4, 5);
  const palette = scaleNotes.slice(0, Math.min(scaleNotes.length, 8));
  const freqs = palette.map(midiToFreq);
  const order = 1;
  const seed = palette.length >= order + 1 ? palette : [...palette, ...palette];
  const matrix = buildTransitionMatrix(seed, order);
  let counter = 0;
  const det = () => { const x = (Math.sin(counter++ * 12.9898) * 43758.5453) % 1; return x < 0 ? x + 1 : x; };
  const melodyMidi = generateMarkovMelody(seed, matrix, 8, order, det);
  const melodyIdx = melodyMidi.map((m) => Math.max(0, palette.indexOf(m)));
  const isBeeps = prompt.includes('beep') || prompt.includes('beeps') || prompt.includes('bleep') || prompt.includes('synth');
  if (isBeeps) {
    return `// p5 + Web Audio - beeps (run in p5 with user gesture to start sound)
// scale ${intent.root} ${intent.scale}
let ctx;
let gainNode;
const bpm = ${bpm};
const freqs = [${freqs.join(', ')}];
const melody = [${melodyIdx.join(', ')}];
let step = 0;

function setup() {
  createCanvas(400, 400);
  noLoop();
}

function draw() {
  background(20);
  textAlign(CENTER, CENTER);
  text('click to start beeps', width/2, height/2);
}

function mousePressed() {
  if (!ctx) {
    ctx = new (window.AudioContext || window.webkitAudioContext)();
    gainNode = ctx.createGain();
    gainNode.gain.value = 0.2;
    gainNode.connect(ctx.destination);
    loop();
  }
  const i = melody[step % melody.length];
  step++;
  const osc = ctx.createOscillator();
  osc.type = 'sine';
  osc.frequency.value = freqs[i];
  osc.connect(gainNode);
  osc.start(ctx.currentTime);
  osc.stop(ctx.currentTime + 0.15);
}
`;
  }
  return `// p5 + Web Audio - generative pattern (click to start)
// scale ${intent.root} ${intent.scale}
let ctx;
let gainNode;
const bpm = ${bpm};
const freqs = [${freqs.join(', ')}];
const melody = [${melodyIdx.join(', ')}];
let step = 0;

function setup() {
  createCanvas(400, 400);
}

function draw() {
  background(30);
  text('click to start', width/2, height/2);
}

function mousePressed() {
  if (!ctx) {
    ctx = new (window.AudioContext || window.webkitAudioContext)();
    gainNode = ctx.createGain();
    gainNode.gain.value = 0.15;
    gainNode.connect(ctx.destination);
  }
  const i = melody[step % melody.length];
  step = (step + 1) % melody.length;
  const osc = ctx.createOscillator();
  osc.type = 'sine';
  osc.frequency.value = freqs[i] + random(4);
  osc.connect(gainNode);
  osc.start(ctx.currentTime);
  osc.stop(ctx.currentTime + 0.2);
}
`;
}
