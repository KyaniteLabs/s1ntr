import { resolveMediumName } from './mediumNames.js';
export enum Domain {
  P5 = 'p5',
  GLSL = 'glsl',
  THREE = 'three',
  TONE = 'tone',
  HYDRA = 'hydra',
  UNKNOWN = 'unknown',
  GENERIC = 'generic',
  WEBGL = 'webgl',
  SHADER = 'shader',
  STRUDEL = 'strudel',
  ASCII = 'ascii',
  MUSIC = 'music',
  CODE = 'code',
  KINETIC = 'kinetic',
  SVG = 'svg',
  HTML = 'html',
  DATAVIZ = 'dataviz', // Self-contained HTML page that loads D3.js v7 and renders a data-driven visualization
  FREEFORM = 'freeform', // Freeform catch-all generator: self-contained HTML for ANY medium outside the 15 fixed mediums
  /** @deprecated Use Domain.FREEFORM */
  // eslint-disable-next-line @typescript-eslint/no-duplicate-enum-values -- deprecated alias for Domain.FREEFORM (#1734)
  CUSTOM = 'freeform',
  TEXTGEN = 'textgen',
  BLENDER = 'blender', // Blender bpy script rendered headless to a PNG still
  NBE = 'nbe', // Neural Bloom Engine: cascade neural-field HTML render
  DATAMOSH = 'datamosh', // Real codec-level MPEG-4 bitstream datamosh from a validated JSON plan
  CINEMA = 'cinema', // Pure-code deterministic multi-act video rendered via SinterCinema + headless stepping
  EMPTY = ''
}
export type DomainString = `${Domain}`;
export type EngineDomainString = DomainString | 'custom' | 'revideo' | 'hyperframes';
const VALID_DOMAINS: ReadonlySet<string> = new Set(Object.values(Domain));
export function isValidDomain(value: string): value is Domain { return VALID_DOMAINS.has(value); }
const DOMAIN_SYNONYMS: Record<string, Domain> = {
  webgl: Domain.WEBGL,
  fragment: Domain.GLSL,
  d3: Domain.DATAVIZ,
  meta: Domain.FREEFORM, // deprecated alias (see DEPRECATED_DOMAIN_ALIASES)
  custom: Domain.FREEFORM, // deprecated alias (see DEPRECATED_DOMAIN_ALIASES)
  revideo: Domain.FREEFORM, // legacy stored runs: removed art domain, loads as freeform
  hyperframes: Domain.FREEFORM, // legacy stored runs: removed art domain, loads as freeform
  bpy: Domain.BLENDER,
  mosh: Domain.DATAMOSH,
  'code-video': Domain.CINEMA,
  codevideo: Domain.CINEMA,
  code_video: Domain.CINEMA,
  'code-cinema': Domain.CINEMA,
  'retro-video': Domain.CINEMA,
};
export const DEPRECATED_DOMAIN_ALIASES: Readonly<Record<string, string>> = Object.freeze({
  meta: Domain.FREEFORM,
  custom: Domain.FREEFORM,
});
export const REMOVED_ART_DOMAIN_ALIASES: Readonly<Record<string, string>> = Object.freeze({
  revideo: Domain.FREEFORM,
  hyperframes: Domain.FREEFORM, // code-defined video timeline, KinoCut territory (Simon, 2026-11-19)
});
export function legacyDomainId(value: string): string {
  const from = String(value ?? '').toLowerCase().trim();
  return REMOVED_ART_DOMAIN_ALIASES[from] ?? canonicalDomainId(value);
}
export function canonicalDomainId(value: string, onDeprecated?: (from: string, to: string) => void): string {
  const from = String(value ?? '').toLowerCase().trim();
  const to = DEPRECATED_DOMAIN_ALIASES[from];
  if (!to) return resolveMediumName(value);
  onDeprecated?.(from, to);
  return to;
}
export function normalizeDomain(value: string | undefined | null): Domain {
  if (!value) return Domain.UNKNOWN;
  const lower = value.toLowerCase().trim();
  if (Object.hasOwn(DOMAIN_SYNONYMS, lower)) return DOMAIN_SYNONYMS[lower];
  const named = resolveMediumName(lower);
  if (named !== lower) return isValidDomain(named) ? (named as Domain) : Domain.UNKNOWN;
  return isValidDomain(lower) ? (lower as Domain) : Domain.UNKNOWN;
}
export function getDefaultDomain(): Domain { return Domain.UNKNOWN; }
export const WRAPPED_DOMAINS = [Domain.P5, Domain.THREE, Domain.TONE, Domain.HYDRA];
export const SHADER_DOMAINS = [Domain.GLSL, Domain.SHADER, Domain.WEBGL];
export const MUSIC_DOMAINS = [Domain.TONE, Domain.STRUDEL, Domain.HYDRA];
export const VIDEO_DOMAINS: Domain[] = [Domain.DATAMOSH, Domain.CINEMA];
