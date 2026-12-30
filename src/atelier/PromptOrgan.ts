import { libraryPromptSection } from '../runtime-core/LibraryPromptSection.js';
import { readFileSync, existsSync, mkdirSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { withFileLockSync } from '../utils/fileLock.js';
import { readValidatedJsonSync, writeValidatedJsonSync } from '../utils/safeJsonStore.js';
import { Logger } from '../utils/Logger.js';
const isMissingFile = (err: unknown): boolean => (err as NodeJS.ErrnoException | null)?.code === 'ENOENT';
function parsePromptOrganState(raw: unknown): PromptOrganState {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) throw new SyntaxError('invalid prompt organ state');
  const s = raw as Partial<PromptOrganState>;
  if (!Array.isArray(s.history) || !s.featureScores || typeof s.featureScores !== 'object' || Array.isArray(s.featureScores)) {
    throw new SyntaxError('invalid prompt organ state fields');
  }
  if (s.turnCount !== undefined && (typeof s.turnCount !== 'number' || !Number.isInteger(s.turnCount) || s.turnCount < 0)) {
    throw new SyntaxError('invalid prompt organ turnCount');
  }
  for (const item of s.history) {
    if (!item || typeof item !== 'object' || Array.isArray(item)) throw new SyntaxError('invalid prompt organ history entry');
    const p = item as Partial<GeneratedPrompt>;
    if (typeof p.text !== 'string' || typeof p.domain !== 'string' || typeof p.source !== 'string') {
      throw new SyntaxError('invalid prompt organ history fields');
    }
  }
  for (const v of Object.values(s.featureScores as Record<string, unknown>)) {
    if (!v || typeof v !== 'object' || Array.isArray(v)) throw new SyntaxError('invalid prompt organ featureScore');
    const fs = v as { total?: unknown; count?: unknown };
    if (typeof fs.total !== 'number' || !Number.isFinite(fs.total) || typeof fs.count !== 'number' || !Number.isFinite(fs.count) || fs.count < 0 || (fs.count === 0 && fs.total !== 0)) {
      throw new SyntaxError('invalid prompt organ featureScore stats');
    }
  }
  return s as PromptOrganState;
}
function parseConductorState(raw: unknown): { enabled?: boolean; subBaselineStreak?: number } {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) throw new SyntaxError('invalid conductor state');
  const s = raw as { enabled?: unknown; subBaselineStreak?: unknown };
  if (s.enabled !== undefined && typeof s.enabled !== 'boolean') throw new SyntaxError('invalid conductor.enabled');
  if (s.subBaselineStreak !== undefined && (typeof s.subBaselineStreak !== 'number' || !Number.isFinite(s.subBaselineStreak))) {
    throw new SyntaxError('invalid conductor.subBaselineStreak');
  }
  return s as { enabled?: boolean; subBaselineStreak?: number };
}
function parseConductorCount(raw: unknown): { wave?: string; used?: number } {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) throw new SyntaxError('invalid conductor count');
  const s = raw as { wave?: unknown; used?: unknown };
  if (s.wave !== undefined && typeof s.wave !== 'string') throw new SyntaxError('invalid conductor count wave');
  if (s.used !== undefined && (typeof s.used !== 'number' || !Number.isFinite(s.used))) throw new SyntaxError('invalid conductor count used');
  return s as { wave?: string; used?: number };
}
import { loadOrCreate as loadRecipeBook, librariesFor, usablePriorPairs } from './RecipeBook.js';
import { injectSeedMotifs } from './CompostPromptMemory.js';
const STRUCTURAL_INTENTS: Record<string, string[]> = {
  p5: [
    'hand-ruled topographic ridge plates offset like risograph color separations',
    'concentric ripple interference interrupted by a rigid cantilevered breakwater',
    'drafted mechanical escapement arcs ticking at staggered prime intervals',
    'phyllotactic seed-head packing scored with fine ink contour bands',
    'a single unbroken plotter pen path tracing an architectural section',
    'layered parallax depth — stone lintel, ruled mid-field, paper grain ground',
    'letterforms cleaved into stepped structural louvers across a diagonal datum',
    'a bilateral botanical plate where one side fractures under shear',
  ],
  three: [
    'stepped cantilevered concrete pavilion under low raking late-afternoon sun',
    'interlocking brass escapement gears turning inside a cutaway plinth',
    'columnar basalt terraces rising out of calm shallow slate water',
    'a tracking camera moving past brutalist acoustic baffle fins',
    'suspended ceramic test tiles hanging on fine tension wires with soft shadows',
    'a single slanting skylight beam carving dust-free planes through a gallery hall',
    'folded origami sheet steel panels locking along a ridge beam',
  ],
  glsl: [
    'anisotropic brushed pewter grooves catching a slow raking specular slit',
    'stepped limestone quarry terraces at crisp morning shadow angles',
    'single tungsten filament glowing inside ribbed borosilicate glass',
    'thin-film soap-bubble shear lines breaking across dark slate glass',
    'sharp caustic ribbons projected across submerged travertine tiles',
    'refractive prism edge splitting daylight onto unbleached cotton rag paper',
    'stratified basalt cooling fissures illuminated by low oblique rim light',
  ],
  hydra: [
    'masked ink-plate registration shifts separating cobalt and burnt sienna',
    'hard-edged stepped louver wipes revealing two contrasting textures',
    'one geometric slit source pushed through offset feedback echoes',
    'sharp thresholded wave bands gliding beneath a crisp architectural stencil',
    'asymmetric tiled shutters opening and snapping shut on a dry pulse',
    'interlaced scan-gate tearing held briefly before snapping clean',
  ],
  strudel: [
    'syncopated rim-shot pocket anchored by abrupt full-bar rests',
    'dry call-and-response pluck phrases trading notes across odd 5/4 bars',
    'unaccompanied alto melody rising over sparse bass fifths with wide silence',
    'two woodwind-like lines entering in staggered canon then landing in unison',
    'field-style resonant knocks and bowed partials spaced by long pauses',
    'walking acoustic bass groove punctuated by dry muted chord stabs',
    'three independent modal voices locking together every fourth bar',
    'a ritardando pendulum figure stretching and tightening against a fixed click',
  ],
  tone: [
    'dry kalimba-like plucks answered by short filtered wooden knocks',
    'stepped analog sequencer phrase opening a resonant lowpass only on bar four',
    'muted brass fifths swelling briefly and cutting straight to silence',
    'sustained bowed fundamental shifting overtone balance slowly with zero wash',
    'prepared piano felted strikes with tight slapback echo and clean decay',
    'sparse contrabass ostinato trading space with glass harmonic flecks',
  ],
  kinetic: [
    'a single oversized numeral locking into a Swiss ruled margin grid',
    'editorial headline fragments sliding from sharp horizontal clip masks',
    'a three-line colophon appearing phrase by phrase with decisive holds',
    'architectural letterforms acting as pillars casting diagonal shadow rules',
  ],
  ascii: [
    'cross-section of tidal lock gates rendered in strict box-drawing weights',
    'clockwork escapement elevation shaded by character density ramps',
    'seismograph drum needle trace scrolling inside a ruled paper border',
  ],
  dataviz: [
    'small-multiples temperature anomaly strips aligned to a zero-datum line',
    'direct-labeled seismic arrival timeline plotted across six offset tracks',
    'annotated rank-slope comparison chart highlighting two structural outliers',
  ],
  svg: [
    'edge-to-edge Swiss exhibition poster built from stepped asymmetric planes',
    'unbroken plotter contour elevation of a terraced harbor breakwater',
    'interlocking Islamic girih lattice with crisp hairline offset registration',
  ],
};
const MOODS = [ 'meditative and still', 'urgent and driving', 'nostalgic and warm', 'cold and crystalline', 'playful and bouncing', 'dark and foreboding', 'triumphant and soaring', 'intimate and whispered', 'vast and lonely', 'electric and nervous', 'underwater and dreamlike', 'autumnal and melancholic', ];
const TECHNIQUES = [
  'with extreme layering — at least 5 simultaneous systems',
  'with brutal minimalism — nothing extra, nothing wasted',
  'with gradual acceleration — starting impossibly slow, building to overwhelming',
  'with strategic silence — the pauses ARE the composition',
  'with a single repeating motif that transforms each cycle',
  'with competing rhythms that periodically align',
  'with a color palette that shifts through the entire spectrum over time',
  'with symmetry that breaks at exactly the right moment',
  'with extreme contrast — pitch black against pure white, silence against noise',
  'with mechanical precision that becomes organic through repetition',
];
const CROSS_POLLINATION_TEMPLATES = [ 'Take the structural logic of {sourceStructure} and express it in {targetDomain} — the same form, different medium', 'What would {sourceDomain} sound/look like if it had the emotional temperature of {mood}?', 'Create a piece that could be a Glass Bead Game thread between {domainA} and {domainB} — embody their shared structure', ];
const CONSTRAINTS = [ 'using only one color family', 'in exactly 64 beats/measures/units', 'that starts and ends in the same place but is transformed by the journey', 'where every element is necessary — remove anything and it collapses', 'that could loop forever without becoming boring', 'where the most important thing happens in the negative space', 'that feels handmade despite being algorithmic', ];
export interface GeneratedPrompt {
  text: string;
  domain: string;
  source: 'combinatorial' | 'frontier' | 'cross-pollination' | 'constraint' | 'conductor';
  components: { intent?: string; mood?: string; technique?: string; constraint?: string };
  createdAt: string;
  scoreOutcome?: number;
}
export interface PromptOrganState { history: GeneratedPrompt[]; turnCount?: number; featureScores: Record<string, { total: number; count: number }>; }
const STATE_PATH = (cwd: string) => join(cwd, '.omx', 'atelier', 'prompts', 'organ-state.json');
export function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a |= 0; a = (a + 0x6D2B79F5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
export class PromptOrgan {
  private state: PromptOrganState;
  private rng: () => number;
  constructor(private cwd: string, seed?: number) {
    this.rng = mulberry32(seed ?? Date.now());
    this.state = readValidatedJsonSync(
      STATE_PATH(cwd),
      parsePromptOrganState,
      () => ({ history: [], featureScores: {}, turnCount: 0 }),
      { tag: 'PromptOrgan' },
    );
  }
  private pick<T>(arr: T[]): T { return arr[Math.floor(this.rng() * arr.length)]; }
  private pickWeighted<T>(arr: T[], weightFn: (item: T) => number): T {
    const weights = arr.map(weightFn);
    const total = weights.reduce((a, b) => a + b, 0);
    let r = this.rng() * total;
    for (let i = 0; i < arr.length; i++) {
      r -= weights[i];
      if (r <= 0) return arr[i];
    }
    return arr[arr.length - 1];
  }
  combinatorial(domain?: string): GeneratedPrompt {
    const domains = Object.keys(STRUCTURAL_INTENTS);
    const d = domain ?? this.pick(domains);
    const intents = STRUCTURAL_INTENTS[d] ?? STRUCTURAL_INTENTS.p5;
    const intent = this.pickWeighted(intents, i => {
      const key = `intent:${i.slice(0, 30)}`;
      const s = this.state.featureScores[key];
      return s && s.count > 0 ? 1 + (s.total / s.count) : 1;
    });
    const mood = this.pick(MOODS);
    const technique = this.rng() > 0.5 ? this.pick(TECHNIQUES) : undefined;
    const constraint = this.rng() > 0.7 ? this.pick(CONSTRAINTS) : undefined;
    const parts = [`${d} piece: ${intent}`, mood];
    if (technique) parts.push(technique);
    if (constraint) parts.push(constraint);
    return {
      text: `A ${parts.join(', ')}`,
      domain: d,
      source: 'combinatorial',
      components: { intent, mood, technique, constraint },
      createdAt: new Date().toISOString(),
    };
  }
  frontier(): GeneratedPrompt | null {
    try {
      const frontierPath = join(this.cwd, '.omx', 'atelier', 'game', 'frontier.json');
      if (!existsSync(frontierPath)) return null;
      const frontier = JSON.parse(readFileSync(frontierPath, 'utf8')) as Array<{ domainA: string; domainB: string; minQuality: number; }>;
      if (frontier.length === 0) return null;
      const target = this.pick(frontier);
      return {
        text: `A ${target.domainA} piece that could structurally thread with ${target.domainB}: create something whose internal logic mirrors cross-domain patterns — the kind of work a Glass Bead Game would connect across these two worlds`,
        domain: this.rng() > 0.5 ? target.domainA : target.domainB,
        source: 'frontier',
        components: {},
        createdAt: new Date().toISOString(),
      };
    } catch { return null; }
  }
  crossPollination(): GeneratedPrompt {
    const domains = Object.keys(STRUCTURAL_INTENTS);
    const sourceDomain = this.pick(domains);
    const targetDomain = this.pick(domains.filter(d => d !== sourceDomain));
    const sourceIntents = STRUCTURAL_INTENTS[sourceDomain] ?? [];
    const sourceStructure = this.pick(sourceIntents);
    const template = this.pick(CROSS_POLLINATION_TEMPLATES);
    const text = template .replace('{sourceStructure}', sourceStructure) .replace('{sourceDomain}', sourceDomain) .replace('{targetDomain}', targetDomain) .replace('{domainA}', sourceDomain)
      .replace('{domainB}', targetDomain)
      .replace('{mood}', this.pick(MOODS));
    return { text, domain: targetDomain, source: 'cross-pollination', components: {}, createdAt: new Date().toISOString(), };
  }
private libraryCapabilitySuffix(): string {
    if (this.rng() > 0.35) return '';
    return libraryPromptSection(this.rng);
  }
  private gamePath(name: string): string { return join(this.cwd, '.omx', 'atelier', 'game', name); }
  private conductorLaneOpen(): boolean {
    if (process.env.SINTER_CONDUCTOR_OFF === '1') return false;
    try {
      const state = parseConductorState(JSON.parse(readFileSync(this.gamePath('conductor.state'), 'utf8')));
      if (state.enabled === false) return false;
    } catch (err) {
      if (!isMissingFile(err)) {
        Logger.warn('PromptOrgan', 'conductor.state unreadable/corrupt (failing closed, lane disabled):', err);
        return false;
      }
    }
    try {
      const today = new Date().toISOString().slice(0, 10);
      const count = readValidatedJsonSync<{ wave?: string; used?: number }>(
        this.gamePath('conductor-count.json'),
        parseConductorCount,
        () => ({}),
        { tag: 'PromptOrgan' },
      );
      if (count.wave === today && (count.used ?? 0) >= 2) return false;
    } catch (err) {
      if (!isMissingFile(err)) {
        Logger.warn('PromptOrgan', 'conductor-count.json unreadable (failing closed, lane disabled):', err);
        return false;
      }
    }
    return true;
  }
  private noteConductorTurn(): void {
    const countPath = this.gamePath('conductor-count.json');
    const today = new Date().toISOString().slice(0, 10);
    mkdirSync(dirname(countPath), { recursive: true });
    withFileLockSync(`${countPath}.lock`, () => {
      const count = readValidatedJsonSync<{ wave?: string; used?: number }>(countPath, parseConductorCount, () => ({}), { tag: 'PromptOrgan', holdsLock: true });
      const used = count.wave === today ? (count.used ?? 0) : 0;
      writeValidatedJsonSync(countPath, { wave: today, used: used + 1 }, parseConductorCount, { holdsLock: true, indent: 1 });
    });
  }
  private combinationCandidate(): { primary: string; secondary: string } | null {
    try {
      const frontierPath = this.gamePath('combination-frontier.json');
      if (existsSync(frontierPath)) {
        const entries = JSON.parse(readFileSync(frontierPath, 'utf8')) as Array<{ primary?: string; secondary?: string; domainA?: string; domainB?: string; }>;
        const pairs = entries .map(e => ({ primary: e.primary ?? e.domainA ?? '', secondary: e.secondary ?? e.domainB ?? '' })) .filter(p => p.primary && p.secondary && p.primary !== p.secondary)
          .filter(p => !(['strudel', 'tone', 'audio'].includes(p.primary) && ['strudel', 'tone', 'audio'].includes(p.secondary)));
        if (pairs.length > 0) return this.pick(pairs);
      }
    } catch (err) { Logger.warn('PromptOrgan', 'combination-frontier.json unreadable (falling back to priors):', err); }
    const priors = usablePriorPairs();
    if (priors.length === 0) return null;
    const [primary, secondary] = this.pick(priors);
    return { primary, secondary };
  }
  private conductorPrompt(): GeneratedPrompt | null {
    const pair = this.combinationCandidate();
    if (!pair) return null;
    const { primary, secondary } = pair;
    const libs = librariesFor(loadRecipeBook(this.cwd), primary, secondary).slice(0, 3);
    const primaryLibs = libs.slice(0, Math.ceil(libs.length / 2));
    const secondaryLibs = libs.slice(primaryLibs.length);
    const bracket = (ids: string[]) => ids.length > 0 ? `[${ids.join(',')}]` : '[]';
    const declaration = `layers: ${primary}${bracket(primaryLibs)} ${secondary}${bracket(secondaryLibs)}`;
    const text = `A layered combination artwork: ${primary} as the primary layer carrying the composition, `
      + `with ${secondary} woven in as a secondary layer that serves it — the layers must feel like ONE work, not two stapled together`
      + `\n\nEnd your response with this exact line after the closing code fence:\n${declaration}`;
    const createdAt = new Date().toISOString();
    try {
      writeValidatedJsonSync(
        this.gamePath('conductor-last.json'),
        { ...pair, ts: createdAt },
        (raw) => {
          if (!raw || typeof raw !== 'object' || Array.isArray(raw)) throw new SyntaxError('invalid conductor-last');
          return raw;
        },
        { indent: 1 },
      );
    } catch (err) { Logger.warn('PromptOrgan', 'conductor plan record write failed (adherence check will not run; prompt still ships):', err); }
    this.noteConductorTurn();
    return { text, domain: primary, source: 'conductor', components: {}, createdAt, };
  }
  next(): GeneratedPrompt {
    const turn = this.state.turnCount ?? this.state.history.length;
    this.state.turnCount = turn + 1;
    if (this.conductorLaneOpen() && this.rng() < 0.25) {
      const combination = this.conductorPrompt();
      if (combination) {
        combination.text += this.libraryCapabilitySuffix();
        combination.text = injectSeedMotifs(combination.text, this.cwd, turn);
        return combination;
      }
    }
    const roll = this.rng();
    let p: GeneratedPrompt;
    if (roll < 0.3) {
      const f = this.frontier();
      if (f) p = f;
      else p = this.combinatorial();
    } else if (roll < 0.45) { p = this.crossPollination(); } else { p = this.combinatorial(); }
    p.text += this.libraryCapabilitySuffix();
    p.text = injectSeedMotifs(p.text, this.cwd, turn);
    return p;
  }
  recordOutcome(prompt: GeneratedPrompt, score: number): void {
    if (typeof score !== 'number' || !Number.isFinite(score)) {
      throw new RangeError(`PromptOrgan.recordOutcome requires a finite score, got ${String(score)}`);
    }
    const prevState: PromptOrganState = {
      history: [...this.state.history],
      turnCount: this.state.turnCount,
      featureScores: Object.fromEntries(Object.entries(this.state.featureScores).map(([k, v]) => [k, { ...v }])),
    };
    let ok = false;
    try {
      const stateFile = STATE_PATH(this.cwd);
      mkdirSync(dirname(stateFile), { recursive: true });
      withFileLockSync(`${stateFile}.lock`, () => {
        const disk = readValidatedJsonSync(
          stateFile,
          parsePromptOrganState,
          () => ({ history: [], featureScores: {}, turnCount: 0 }),
          { tag: 'PromptOrgan', holdsLock: true },
        );
        prompt.scoreOutcome = score;
        const merged: PromptOrganState = {
          history: [...disk.history, prompt],
          turnCount: Math.max(disk.turnCount ?? 0, this.state.turnCount ?? 0),
          featureScores: Object.fromEntries(Object.entries(disk.featureScores).map(([k, v]) => [k, { ...v }])),
        };
        for (const [key, value] of Object.entries(prompt.components ?? {})) {
          if (!value) continue;
          const k = `${key}:${String(value).slice(0, 30)}`;
          if (!merged.featureScores[k]) merged.featureScores[k] = { total: 0, count: 0 };
          merged.featureScores[k].total += score;
          merged.featureScores[k].count += 1;
        }
        writeValidatedJsonSync(stateFile, merged, parsePromptOrganState, { holdsLock: true, indent: 1 });
        this.state = merged;
        ok = true;
      });
    } finally {
      if (!ok) this.state = prevState;
    }
  }
  save(): void {
    writeValidatedJsonSync(STATE_PATH(this.cwd), this.state, parsePromptOrganState, { indent: 1 });
  }
  stats(): { totalPrompts: number; bySource: Record<string, number>; topFeatures: Array<{ feature: string; avgScore: number }> } {
    const bySource: Record<string, number> = {};
    for (const p of this.state.history) { bySource[p.source] = (bySource[p.source] ?? 0) + 1; }
    const topFeatures = Object.entries(this.state.featureScores) .filter(([, v]) => v.count >= 2) .map(([k, v]) => ({ feature: k, avgScore: v.total / v.count })) .sort((a, b) => b.avgScore - a.avgScore)
      .slice(0, 10);
    return { totalPrompts: this.state.history.length, bySource, topFeatures };
  }
}
