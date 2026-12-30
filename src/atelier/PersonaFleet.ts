import { existsSync, mkdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { withFileLockSync } from '../utils/fileLock.js';
import { readValidatedJsonSync, writeValidatedJsonSync } from '../utils/safeJsonStore.js';
import { Logger } from '../utils/Logger.js';
function isPersona(raw: unknown): raw is Persona {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return false;
  const p = raw as Partial<Persona>;
  return typeof p.id === 'string' && typeof p.cognitiveStyle === 'string';
}
function parsePersona(raw: unknown): Persona {
  if (!isPersona(raw)) throw new SyntaxError('invalid persona object');
  return raw;
}
function parsePersonaArray(raw: unknown): Persona[] {
  if (!Array.isArray(raw) || !raw.every(isPersona)) throw new SyntaxError('invalid persona registry');
  return raw;
}
import { hostname } from 'node:os';
export interface PersonaStyle { exploration: number; density: number; temporalFocus: number; paletteSpread: number; structuralRigor: number; connectiveBias: number; }
export interface Persona {
  id: string;
  name: string;
  cognitiveStyle: string;
  styleVector: PersonaStyle;
  systemPromptBias: string;
  machineHint: string;
  createdAt: string;
  calibrationScore?: number;
}
const PERSONAS_DIR = (cwd: string) => join(cwd, '.omx', 'atelier', 'personas');
const DEFAULT_PERSONAS: Persona[] = [
  {
    id: 'perceiver',
    name: 'The Perceiver',
    cognitiveStyle: 'Bottom-up pattern recognition. Generates from raw sensory evidence before theory. Sees what is actually there, not what is expected.',
    styleVector: { exploration: 0.3, density: 0.5, temporalFocus: 0.8, paletteSpread: 0.7, structuralRigor: 0.3, connectiveBias: 0.6 },
    systemPromptBias: '',
    machineHint: '',
    createdAt: new Date().toISOString(),
  },
  {
    id: 'deep-diver',
    name: 'The Deep-Diver',
    cognitiveStyle: 'Monotropic hyperfocus. One interest tunnel per session, exhausted to full depth before surfacing. Precision and completeness over breadth.',
    styleVector: { exploration: 0.1, density: 0.9, temporalFocus: 0.3, paletteSpread: 0.4, structuralRigor: 0.9, connectiveBias: 0.2 },
    systemPromptBias: '',
    machineHint: '',
    createdAt: new Date().toISOString(),
  },
  {
    id: 'diverger',
    name: 'The Diverger',
    cognitiveStyle: 'Associative option multiplication. Generates from cross-domain sparks and unexpected combinations. Novelty is the primary drive.',
    styleVector: { exploration: 0.9, density: 0.4, temporalFocus: 0.5, paletteSpread: 0.9, structuralRigor: 0.2, connectiveBias: 0.9 },
    systemPromptBias: '',
    machineHint: '',
    createdAt: new Date().toISOString(),
  },
  {
    id: 'synthesist',
    name: 'The Synthesist',
    cognitiveStyle: 'Connection-first generation. Starts from the thread graph and generates in the neighborhoods where domains overlap. Layered composition.',
    styleVector: { exploration: 0.5, density: 0.6, temporalFocus: 0.6, paletteSpread: 0.5, structuralRigor: 0.5, connectiveBias: 1.0 },
    systemPromptBias: '',
    machineHint: '',
    createdAt: new Date().toISOString(),
  },
  {
    id: 'adversary',
    name: 'The Adversary',
    cognitiveStyle: 'Contrarian by design. Generates against the current frontier — what the fleet is NOT making. Pressure-tests the space by filling gaps.',
    styleVector: { exploration: 0.8, density: 0.3, temporalFocus: 0.4, paletteSpread: 0.3, structuralRigor: 0.7, connectiveBias: 0.4 },
    systemPromptBias: '',
    machineHint: '',
    createdAt: new Date().toISOString(),
  },
];
export function buildPersonaPromptBias(persona: Persona): string {
  const s = persona.styleVector;
  const traits: string[] = [];
  if (s.exploration > 0.6) traits.push('Prioritize novel structures and unexplored combinations over proven patterns.');
  else if (s.exploration < 0.3) traits.push('Exhaust the current approach to maximum depth before varying.');
  if (s.density > 0.7) traits.push('Layer multiple simultaneous systems — density is the medium.');
  else if (s.density < 0.3) traits.push('Strip to the essential minimum — negative space is the medium.');
  if (s.temporalFocus > 0.6) traits.push('Motion and rhythm drive the composition — time is visible.');
  else if (s.temporalFocus < 0.3) traits.push('Stillness and weight — the composition holds its breath.');
  if (s.paletteSpread > 0.7) traits.push('Full spectral range — color is load-bearing.');
  else if (s.paletteSpread < 0.4) traits.push('Restrained palette — tonality over hue.');
  if (s.structuralRigor > 0.7) traits.push('Geometric precision — mathematics made visible.');
  else if (s.structuralRigor < 0.3) traits.push('Organic flow — forms emerge, they are not constructed.');
  if (s.connectiveBias > 0.7) traits.push('Inherit structures from other domains — cross-pollinate deliberately.');
  else if (s.connectiveBias < 0.3) traits.push('Develop this domain\'s unique voice in isolation.');
  return [
    `You carry the cognitive style: ${persona.cognitiveStyle}`,
    traits.join(' '),
  ].join('\n');
}
export function getMachinePersona(cwd: string): Persona | null {
  const dir = PERSONAS_DIR(cwd);
  const file = join(dir, 'active-persona.json');
  mkdirSync(dir, { recursive: true });
  return withFileLockSync(`${file}.lock`, () => {
    const existing = readValidatedJsonSync<Persona | null>(file, parsePersona, () => null, { tag: 'PersonaFleet', holdsLock: true });
    if (existing) return existing;
    const host = hostname();
    let base = DEFAULT_PERSONAS.find(p => p.id === process.env.SINTER_PERSONA);
    if (!base) {
      const hash = [...host].reduce((a, c) => a + c.charCodeAt(0), 0);
      base = DEFAULT_PERSONAS[hash % DEFAULT_PERSONAS.length];
    }
    const persona: Persona = { ...base, systemPromptBias: buildPersonaPromptBias(base) };
    writeValidatedJsonSync(file, persona, parsePersona, { holdsLock: true, indent: 2 });
    return persona;
  });
}
export function listPersonas(cwd: string): Persona[] {
  const dir = PERSONAS_DIR(cwd);
  const registry = join(dir, 'registry.json');
  mkdirSync(dir, { recursive: true });
  return withFileLockSync(`${registry}.lock`, () => {
    const existing = readValidatedJsonSync<Persona[] | null>(registry, parsePersonaArray, () => null, { tag: 'PersonaFleet', holdsLock: true });
    if (existing) return existing;
    const derived = DEFAULT_PERSONAS.map(p => ({ ...p, systemPromptBias: buildPersonaPromptBias(p) }));
    writeValidatedJsonSync(registry, derived, parsePersonaArray, { holdsLock: true, indent: 2 });
    return derived;
  });
}
export function checkCalibrationGate(cwd: string): { passed: boolean; r: number; observations: number } {
  const calPath = join(PERSONAS_DIR(cwd), 'calibration.jsonl');
  if (!existsSync(calPath)) return { passed: false, r: 0, observations: 0 };
  const lines = readFileSync(calPath, 'utf8').trim().split('\n').filter(Boolean);
  const entries: Array<{ D: number; A: number; R: number; N: number; domain: string; personaId: string }> = [];
  for (const line of lines) {
    try {
      const parsed = JSON.parse(line) as { D?: unknown; A?: unknown; R?: unknown; N?: unknown; domain?: unknown; personaId?: unknown };
      if (
        typeof parsed.D === 'number' && typeof parsed.A === 'number' && typeof parsed.R === 'number' && typeof parsed.N === 'number'
        && typeof parsed.domain === 'string' && typeof parsed.personaId === 'string'
      ) { entries.push({ D: parsed.D, A: parsed.A, R: parsed.R, N: parsed.N, domain: parsed.domain, personaId: parsed.personaId }); }
    } catch (err) {
      Logger.warn('PersonaFleet', `Skipping invalid calibration.jsonl line: ${err instanceof Error ? err.message : String(err)}`);
    }
  }
  const observations = entries.length;
  if (observations < 5) return { passed: false, r: 0, observations };
  const personas = new Set(entries.map((e) => e.personaId));
  const domains = new Set(entries.map((e) => e.domain));
  if (personas.size < 2 || domains.size < 2) { return { passed: false, r: 0, observations }; }
  const styleByPersona = new Map(DEFAULT_PERSONAS.map((p) => [p.id, p.styleVector]));
  const domainAffinity = (style: PersonaStyle | undefined, domain: string): number => {
    if (!style) return 0;
    const d = domain.toLowerCase();
    if (/^(?:p5|hydra|glsl|shader|kinetic|strudel|tone)$/.test(d)) return style.temporalFocus;
    if (/^(?:svg|three|blender|dataviz|nbe)$/.test(d)) return style.structuralRigor;
    return style.exploration;
  };
  const xs: number[] = entries.map((e) => domainAffinity(styleByPersona.get(e.personaId), e.domain));
  const ys: number[] = entries.map((e) => (e.D + e.A + e.R + e.N) / 4);
  const meanX = xs.reduce((a, b) => a + b, 0) / xs.length;
  const meanY = ys.reduce((a, b) => a + b, 0) / ys.length;
  let num = 0;
  let denX = 0;
  let denY = 0;
  for (let i = 0; i < xs.length; i += 1) {
    const dx = xs[i] - meanX;
    const dy = ys[i] - meanY;
    num += dx * dy;
    denX += dx * dx;
    denY += dy * dy;
  }
  const denom = Math.sqrt(denX * denY);
  const r = denom > 0 ? num / denom : 0;
  return { passed: r > 0.3, r: Number(r.toFixed(3)), observations };
}
