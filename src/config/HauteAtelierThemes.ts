import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
export type HauteAtelierSystemId = 'dichroic-veil' | 'oribe-cascade' | 'garnet-nocturne';
export type HauteAtelierPolarity = 'light' | 'dark';
export type HauteAtelierPolarityPref = 'light' | 'dark' | 'auto';
export interface HauteAtelierThemeConfig { system: HauteAtelierSystemId; polarity: HauteAtelierPolarityPref; }
export interface HauteAtelierStateTokens {
  bgVoid: string;
  bgShell: string;
  bgDeep: string;
  surface1: string;
  surface2: string;
  surface3: string;
  slab1: string;
  slab2: string;
  slab3: string;
  slabSunken: string;
  text: string;
  muted: string;
  dim: string;
  kyanite: string;
  kyaniteHi: string;
  kyaniteDeep: string;
  kyaniteDim: string;
  ember: string;
  emberHi: string;
  emberDeep: string;
  emberDim: string;
  emberInk: string;
  kyaniteInk: string;
  line: string;
  lineStrong: string;
  piping: string;
  rabbetShadow: string;
  weaveBg: string;
  collarBottomAccent: string;
  scopeBg: string;
  scopeInk: string;
  scopeAccent: string;
  scopeHueStart: number;
  scopeHueSpan: number;
}
export interface HauteAtelierSystemSpec {
  id: HauteAtelierSystemId;
  code: '01' | '02' | '03';
  shortLabel: string;
  title: string;
  roleLabel: string;
  defaultPolarity: HauteAtelierPolarity;
  radiusPanelPx: number;
  radiusControlPx: number;
  lightAngleDeg: number;
  fontDisplay: string;
  fontBody: string;
  fontMono: string;
  fontStackSummary: string;
  modes: Record<HauteAtelierPolarity, HauteAtelierStateTokens>;
}
export const DEFAULT_HAUTE_ATELIER_SYSTEM: HauteAtelierSystemId = 'dichroic-veil';
export const GRAIN_SVG_URI =
  "url(\"data:image/svg+xml,%3Csvg xmlns='http%3A%2F%2Fwww.w3.org%2F2000%2Fsvg' width='128' height='128'%3E%3Cfilter id='n'%3E%3CfeTurbulence type='fractalNoise' baseFrequency='0.86' numOctaves='2' stitchTiles='stitch'/%3E%3C/filter%3E%3Crect width='128' height='128' filter='url(%23n)' opacity='0.045'/%3E%3C/svg%3E\")";
const ORGANZA_SVG_LIGHT =
  "url(\"data:image/svg+xml,%3Csvg xmlns='http%3A%2F%2Fwww.w3.org%2F2000%2Fsvg' width='12' height='12'%3E%3Cpath d='M0 12L12 0M-3 3L3-3M9 15L15 9' stroke='%234b2d56' stroke-width='0.5' stroke-opacity='0.075'/%3E%3Cpath d='M0 0L12 12M9-3L15 3M-3 9L3 15' stroke='%234b807a' stroke-width='0.45' stroke-opacity='0.065'/%3E%3C/svg%3E\")";
const ORGANZA_SVG_DARK =
  "url(\"data:image/svg+xml,%3Csvg xmlns='http%3A%2F%2Fwww.w3.org%2F2000%2Fsvg' width='12' height='12'%3E%3Cpath d='M0 12L12 0M-3 3L3-3M9 15L15 9' stroke='%23e5c88f' stroke-width='0.5' stroke-opacity='0.075'/%3E%3Cpath d='M0 0L12 12M9-3L15 3M-3 9L3 15' stroke='%238fd2c8' stroke-width='0.45' stroke-opacity='0.065'/%3E%3C/svg%3E\")";
const CRAZING_SVG_LIGHT =
  "url(\"data:image/svg+xml,%3Csvg xmlns='http%3A%2F%2Fwww.w3.org%2F2000%2Fsvg' width='56' height='56' fill='none'%3E%3Cpath d='M0 14L18 10L34 20L56 14M18 10L22 0M34 20L30 40L56 44M30 40L10 38L0 44M10 38L18 10M30 40L28 56M48 0L34 20M10 38L6 56M44 42L48 56' stroke='%2316523d' stroke-width='0.55' stroke-opacity='0.115'/%3E%3C/svg%3E\")";
const CRAZING_SVG_DARK =
  "url(\"data:image/svg+xml,%3Csvg xmlns='http%3A%2F%2Fwww.w3.org%2F2000%2Fsvg' width='56' height='56' fill='none'%3E%3Cpath d='M0 14L18 10L34 20L56 14M18 10L22 0M34 20L30 40L56 44M30 40L10 38L0 44M10 38L18 10M30 40L28 56M48 0L34 20M10 38L6 56M44 42L48 56' stroke='%239ee6c8' stroke-width='0.55' stroke-opacity='0.095'/%3E%3C/svg%3E\")";
const GUILLOCHE_SVG_DARK =
  "url(\"data:image/svg+xml,%3Csvg xmlns='http%3A%2F%2Fwww.w3.org%2F2000%2Fsvg' width='20' height='10' fill='none'%3E%3Cpath d='M0 5Q5 0 10 5T20 5' stroke='%23ffffff' stroke-width='0.55' stroke-opacity='0.095'/%3E%3Cpath d='M0 5Q5 10 10 5T20 5' stroke='%23000000' stroke-width='0.55' stroke-opacity='0.22'/%3E%3C/svg%3E\")";
const GUILLOCHE_SVG_LIGHT =
  "url(\"data:image/svg+xml,%3Csvg xmlns='http%3A%2F%2Fwww.w3.org%2F2000%2Fsvg' width='20' height='10' fill='none'%3E%3Cpath d='M0 5Q5 0 10 5T20 5' stroke='%234b2d36' stroke-width='0.5' stroke-opacity='0.085'/%3E%3Cpath d='M0 5Q5 10 10 5T20 5' stroke='%23ffffff' stroke-width='0.5' stroke-opacity='0.28'/%3E%3C/svg%3E\")";
export const HAUTE_ATELIER_SYSTEMS: Readonly<Record<HauteAtelierSystemId, HauteAtelierSystemSpec>> = {
  'dichroic-veil': {
    id: 'dichroic-veil',
    code: '01',
    shortLabel: 'Veil',
    title: 'Dichroic Veil',
    roleLabel: 'Optical shader atelier',
    defaultPolarity: 'light',
    radiusPanelPx: 8,
    radiusControlPx: 6,
    lightAngleDeg: 132,
    fontDisplay: "'Newsreader', 'Iowan Old Style', Georgia, serif",
    fontBody: "'Plus Jakarta Sans', ui-sans-serif, system-ui, -apple-system, sans-serif",
    fontMono: "'IBM Plex Mono', 'JetBrains Mono', ui-monospace, monospace",
    fontStackSummary: 'Newsreader / Plus Jakarta Sans / IBM Plex Mono',
    modes: {
      light: {
        bgVoid: '#dce5e4',
        bgShell: '#e6eded',
        bgDeep: '#cfd9d9',
        surface1: '#e3e9ec',
        surface2: '#ebe4ef',
        surface3: '#e2d9e8',
        slab1: 'linear-gradient(180deg, #ecf1f2, #dfe7e8)',
        slab2: 'linear-gradient(180deg, #f0eaf4, #e3dae9)',
        slab3: 'linear-gradient(180deg, #efe9f3, #dfd5e6)',
        slabSunken: 'linear-gradient(180deg, #cfd9d9, #d8e2e2)',
        text: '#17121b',
        muted: '#33283c',
        dim: '#4c3e57',
        kyanite: '#4b2d56',
        kyaniteHi: '#633d72',
        kyaniteDeep: '#351e3e',
        kyaniteDim: 'rgb(75 45 86 / 0.14)',
        ember: '#5f4326',
        emberHi: '#7a5835',
        emberDeep: '#46301a',
        emberDim: 'rgb(95 67 38 / 0.14)',
        emberInk: '#faf6f2',
        kyaniteInk: '#faf6f2',
        line: 'rgba(75, 45, 86, 0.20)',
        lineStrong: 'rgba(75, 45, 86, 0.36)',
        piping: 'linear-gradient(132deg, rgb(143 180 173 / 0.60) 0%, rgb(117 136 184 / 0.48) 38%, rgb(198 164 206 / 0.52) 72%, rgb(164 138 98 / 0.50) 100%)',
        rabbetShadow: 'inset 0 1px 0 rgb(255 255 255 / 0.78), inset 0 0 0 1px rgb(255 255 255 / 0.36), 0 0 0 1px rgb(75 45 86 / 0.14), 0 12px 28px rgb(48 28 58 / 0.14)',
        weaveBg: ORGANZA_SVG_LIGHT,
        collarBottomAccent: 'rgba(75, 45, 86, 0.28)',
        scopeBg: '#e8efef',
        scopeInk: '#17121b',
        scopeAccent: '#4b2d56',
        scopeHueStart: 174,
        scopeHueSpan: 112,
      },
      dark: {
        bgVoid: '#101418',
        bgShell: '#14191f',
        bgDeep: '#0b0e12',
        surface1: '#181e25',
        surface2: '#1e262f',
        surface3: '#252f3a',
        slab1: 'linear-gradient(180deg, #1b222a, #13181e)',
        slab2: 'linear-gradient(180deg, #212a34, #171e25)',
        slab3: 'linear-gradient(180deg, #27323e, #1c242d)',
        slabSunken: 'linear-gradient(180deg, #0b0e12, #101418)',
        text: '#f1f5f7',
        muted: '#cdd8de',
        dim: '#a9bac3',
        kyanite: '#8fd2c8',
        kyaniteHi: '#b2e4dc',
        kyaniteDeep: '#4b807a',
        kyaniteDim: 'rgb(143 210 200 / 0.16)',
        ember: '#e5c88f',
        emberHi: '#f0dab0',
        emberDeep: '#8f7239',
        emberDim: 'rgb(229 200 143 / 0.16)',
        emberInk: '#16140e',
        kyaniteInk: '#101418',
        line: 'rgba(182, 206, 212, 0.18)',
        lineStrong: 'rgba(229, 200, 143, 0.34)',
        piping: 'linear-gradient(132deg, rgb(143 210 200 / 0.44) 0%, rgb(156 176 236 / 0.28) 40%, rgb(229 200 143 / 0.44) 74%, rgb(143 180 173 / 0.36) 100%)',
        rabbetShadow: 'inset 0 1px 0 rgb(210 228 232 / 0.22), inset 0 0 0 1px rgb(12 16 20 / 0.50), 0 0 0 1px rgb(182 206 212 / 0.20), 0 16px 36px rgb(4 8 12 / 0.56)',
        weaveBg: ORGANZA_SVG_DARK,
        collarBottomAccent: 'rgba(229, 200, 143, 0.28)',
        scopeBg: '#101418',
        scopeInk: '#f1f5f7',
        scopeAccent: '#e5c88f',
        scopeHueStart: 174,
        scopeHueSpan: 118,
      },
    },
  },
  'oribe-cascade': {
    id: 'oribe-cascade',
    code: '02',
    shortLabel: 'Oribe',
    title: 'Oribe Cascade',
    roleLabel: 'Capillary flow patchbay',
    defaultPolarity: 'light',
    radiusPanelPx: 12,
    radiusControlPx: 8,
    lightAngleDeg: 158,
    fontDisplay: "'Bricolage Grotesque', 'Space Grotesk', ui-sans-serif, system-ui, sans-serif",
    fontBody: "'Hanken Grotesk', ui-sans-serif, system-ui, -apple-system, sans-serif",
    fontMono: "'Fira Code', 'JetBrains Mono', ui-monospace, monospace",
    fontStackSummary: 'Bricolage Grotesque / Hanken Grotesk / Fira Code',
    modes: {
      light: {
        bgVoid: '#d2e6dc',
        bgShell: '#dceddf',
        bgDeep: '#c4dcd0',
        surface1: '#dceee5',
        surface2: '#d3e9de',
        surface3: '#c9e2d6',
        slab1: 'linear-gradient(180deg, #e4f3ec, #d4e8de)',
        slab2: 'linear-gradient(180deg, #def0e7, #cde4d9)',
        slab3: 'linear-gradient(180deg, #e2f2ea, #c6dfd3)',
        slabSunken: 'linear-gradient(180deg, #c4dcd0, #cde3d8)',
        text: '#0c2018',
        muted: '#1c4032',
        dim: '#285040',
        kyanite: '#0c3e96',
        kyaniteHi: '#1962cc',
        kyaniteDeep: '#082b6b',
        kyaniteDim: 'rgb(12 62 150 / 0.14)',
        ember: '#247052',
        emberHi: '#2a7a5a',
        emberDeep: '#18523b',
        emberDim: 'rgb(36 112 82 / 0.14)',
        emberInk: '#f4fbf8',
        kyaniteInk: '#f4fbf8',
        line: 'rgba(107, 63, 46, 0.24)',
        lineStrong: 'rgba(107, 63, 46, 0.42)',
        piping: 'linear-gradient(180deg, rgb(36 112 82 / 0.46) 0%, rgb(25 98 204 / 0.40) 52%, rgb(107 63 46 / 0.72) 100%)',
        rabbetShadow: 'inset 0 1px 0 rgb(255 255 255 / 0.68), inset 0 -3px 0 rgb(107 63 46 / 0.26), 0 0 0 1px rgb(107 63 46 / 0.22), 0 12px 28px rgb(20 52 38 / 0.16)',
        weaveBg: CRAZING_SVG_LIGHT,
        collarBottomAccent: '#6b3f2e',
        scopeBg: '#d8ece2',
        scopeInk: '#0c2018',
        scopeAccent: '#0c3e96',
        scopeHueStart: 150,
        scopeHueSpan: 72,
      },
      dark: {
        bgVoid: '#0a2019',
        bgShell: '#0e2820',
        bgDeep: '#061611',
        surface1: '#123027',
        surface2: '#16392e',
        surface3: '#1c4336',
        slab1: 'linear-gradient(180deg, #15362c, #0d261e)',
        slab2: 'linear-gradient(180deg, #1a3f33, #112d24)',
        slab3: 'linear-gradient(180deg, #1f483b, #15342a)',
        slabSunken: 'linear-gradient(180deg, #061611, #0a1e18)',
        text: '#effaf5',
        muted: '#d4ede2',
        dim: '#afd6c6',
        kyanite: '#86c8ff',
        kyaniteHi: '#addbff',
        kyaniteDeep: '#2a72b5',
        kyaniteDim: 'rgb(134 200 255 / 0.16)',
        ember: '#54c99a',
        emberHi: '#7edbb4',
        emberDeep: '#247052',
        emberDim: 'rgb(84 201 154 / 0.16)',
        emberInk: '#071c15',
        kyaniteInk: '#071c15',
        line: 'rgba(142, 88, 66, 0.30)',
        lineStrong: 'rgba(168, 232, 204, 0.36)',
        piping: 'linear-gradient(180deg, rgb(84 201 154 / 0.38) 0%, rgb(126 196 255 / 0.34) 52%, rgb(142 88 66 / 0.68) 100%)',
        rabbetShadow: 'inset 0 1px 0 rgb(168 232 204 / 0.22), inset 0 -3px 0 rgb(142 88 66 / 0.42), 0 0 0 1px rgb(142 88 66 / 0.30), 0 16px 36px rgb(4 14 10 / 0.58)',
        weaveBg: CRAZING_SVG_DARK,
        collarBottomAccent: '#8e5842',
        scopeBg: '#0a2019',
        scopeInk: '#effaf5',
        scopeAccent: '#54c99a',
        scopeHueStart: 148,
        scopeHueSpan: 76,
      },
    },
  },
  'garnet-nocturne': {
    id: 'garnet-nocturne',
    code: '03',
    shortLabel: 'Garnet',
    title: 'Garnet Nocturne',
    roleLabel: 'Nocturnal live deck',
    defaultPolarity: 'dark',
    radiusPanelPx: 4,
    radiusControlPx: 3,
    lightAngleDeg: 124,
    fontDisplay: "'Space Grotesk', ui-sans-serif, system-ui, sans-serif",
    fontBody: "'Instrument Sans', ui-sans-serif, system-ui, -apple-system, sans-serif",
    fontMono: "'JetBrains Mono', ui-monospace, monospace",
    fontStackSummary: 'Space Grotesk / Instrument Sans / JetBrains Mono',
    modes: {
      dark: {
        bgVoid: '#110d10',
        bgShell: '#171216',
        bgDeep: '#0b080a',
        surface1: '#1e171c',
        surface2: '#261e24',
        surface3: '#30262d',
        slab1: 'linear-gradient(180deg, #221a20, #161115)',
        slab2: 'linear-gradient(180deg, #2a2128, #1c161a)',
        slab3: 'linear-gradient(180deg, #342931, #241c22)',
        slabSunken: 'linear-gradient(180deg, #0b080a, #110d10)',
        text: '#f6eff0',
        muted: '#decdd1',
        dim: '#bfa9af',
        kyanite: '#d8dfe8',
        kyaniteHi: '#eef2f7',
        kyaniteDeep: '#7a828e',
        kyaniteDim: 'rgb(216 223 232 / 0.14)',
        ember: '#f2b0b7',
        emberHi: '#f8cad0',
        emberDeep: '#962635',
        emberDim: 'rgb(242 176 183 / 0.16)',
        emberInk: '#1c1014',
        kyaniteInk: '#1c1014',
        line: 'rgba(203, 184, 157, 0.20)',
        lineStrong: 'rgba(242, 176, 183, 0.38)',
        piping: 'linear-gradient(124deg, rgb(242 176 183 / 0.38) 0%, rgb(203 184 157 / 0.30) 48%, rgb(92 84 93 / 0.56) 100%)',
        rabbetShadow: 'inset 0 1px 0 rgb(255 245 245 / 0.22), inset 0 0 0 1px rgb(16 12 15 / 0.54), 0 0 0 1px rgb(203 184 157 / 0.24), 0 16px 38px rgb(8 5 7 / 0.62)',
        weaveBg: GUILLOCHE_SVG_DARK,
        collarBottomAccent: '#cbb89d',
        scopeBg: '#110d10',
        scopeInk: '#f6eff0',
        scopeAccent: '#f2b0b7',
        scopeHueStart: 350,
        scopeHueSpan: 34,
      },
      light: {
        bgVoid: '#ede4e5',
        bgShell: '#f3ecec',
        bgDeep: '#e2d6d8',
        surface1: '#f0e7e8',
        surface2: '#eae0e2',
        surface3: '#e3d7da',
        slab1: 'linear-gradient(180deg, #f6efef, #eae0e2)',
        slab2: 'linear-gradient(180deg, #f2e9ea, #e4d8db)',
        slab3: 'linear-gradient(180deg, #f5eded, #dfd2d5)',
        slabSunken: 'linear-gradient(180deg, #e2d6d8, #eadfe0)',
        text: '#1c1215',
        muted: '#493137',
        dim: '#5e434a',
        kyanite: '#3b424d',
        kyaniteHi: '#232830',
        kyaniteDeep: '#565e6b',
        kyaniteDim: 'rgb(59 66 77 / 0.14)',
        ember: '#82202e',
        emberHi: '#962635',
        emberDeep: '#5c1620',
        emberDim: 'rgb(130 32 46 / 0.14)',
        emberInk: '#fbf5f6',
        kyaniteInk: '#fbf5f6',
        line: 'rgba(115, 101, 89, 0.24)',
        lineStrong: 'rgba(130, 32, 46, 0.40)',
        piping: 'linear-gradient(124deg, rgb(130 32 46 / 0.40) 0%, rgb(115 101 89 / 0.34) 46%, rgb(62 56 62 / 0.48) 100%)',
        rabbetShadow: 'inset 0 1px 0 rgb(255 248 248 / 0.78), inset 0 0 0 1px rgb(115 101 89 / 0.20), 0 0 0 1px rgb(130 32 46 / 0.18), 0 12px 26px rgb(42 20 26 / 0.14)',
        weaveBg: GUILLOCHE_SVG_LIGHT,
        collarBottomAccent: '#82202e',
        scopeBg: '#f0e7e8',
        scopeInk: '#1c1215',
        scopeAccent: '#82202e',
        scopeHueStart: 350,
        scopeHueSpan: 28,
      },
    },
  },
};
export const HAUTE_ATELIER_SYSTEM_LIST: readonly HauteAtelierSystemSpec[] = [HAUTE_ATELIER_SYSTEMS['dichroic-veil'], HAUTE_ATELIER_SYSTEMS['oribe-cascade'], HAUTE_ATELIER_SYSTEMS['garnet-nocturne'],];
const SYSTEM_ALIASES = new Map<string, HauteAtelierSystemId>([ ['dichroic-veil', 'dichroic-veil'], ['01', 'dichroic-veil'], ['1', 'dichroic-veil'], ['veil', 'dichroic-veil'], ['oribe-cascade', 'oribe-cascade'], ['02', 'oribe-cascade'], ['2', 'oribe-cascade'], ['oribe', 'oribe-cascade'], ['garnet-nocturne', 'garnet-nocturne'], ['03', 'garnet-nocturne'], ['3', 'garnet-nocturne'], ['garnet', 'garnet-nocturne'], ]);
export function normalizeHauteAtelierSystem(input: unknown): HauteAtelierSystemId | null {
  if (typeof input !== 'string') return null;
  const key = input.trim().toLowerCase();
  return SYSTEM_ALIASES.get(key) ?? null;
}
export function normalizeHauteAtelierPolarityPref(input: unknown): HauteAtelierPolarityPref | null {
  if (typeof input !== 'string') return null;
  const key = input.trim().toLowerCase();
  if (key === 'light' || key === 'dark' || key === 'auto') return key;
  return null;
}
export function resolveHauteAtelierPolarity(
  system: HauteAtelierSystemId, pref: HauteAtelierPolarityPref | undefined, osDark?: boolean,
): HauteAtelierPolarity {
  if (pref === 'light' || pref === 'dark') return pref;
  if (pref === 'auto' && typeof osDark === 'boolean') return osDark ? 'dark' : 'light';
  return HAUTE_ATELIER_SYSTEMS[system].defaultPolarity;
}
function readPersistedThemeFromConfig(homeDir?: string): { system?: unknown; polarity?: unknown } | null {
  const explicitCfg = process.env.SINTER_CONFIG_PATH || process.env.LIMINAL_CONFIG_PATH;
  const baseHome = homeDir || process.env.HOME || process.env.USERPROFILE || os.homedir();
  const cfgPath = explicitCfg || path.join(baseHome, '.sinter', 'config.json');
  try {
    const raw = fs.readFileSync(cfgPath, 'utf-8');
    const parsed = JSON.parse(raw) as { theme?: { system?: unknown; polarity?: unknown } };
    if (parsed && typeof parsed === 'object' && parsed.theme && typeof parsed.theme === 'object') { return parsed.theme; }
  } catch {
    // Missing or unreadable config falls back to authored defaults.
  }
  return null;
}
export function resolveActiveHauteAtelierTheme(
  overrides?: { system?: HauteAtelierSystemId; polarity?: HauteAtelierPolarity }, homeDir?: string,
): { system: HauteAtelierSystemId; polarity: HauteAtelierPolarity; spec: HauteAtelierSystemSpec; tokens: HauteAtelierStateTokens } {
  const persisted = readPersistedThemeFromConfig(homeDir);
  const system =
    normalizeHauteAtelierSystem(overrides?.system) ?? normalizeHauteAtelierSystem(process.env.SINTER_THEME) ??
    normalizeHauteAtelierSystem(persisted?.system) ??
    DEFAULT_HAUTE_ATELIER_SYSTEM;
  const polarityPref =
    normalizeHauteAtelierPolarityPref(overrides?.polarity) ?? normalizeHauteAtelierPolarityPref(process.env.SINTER_THEME_MODE) ??
    normalizeHauteAtelierPolarityPref(persisted?.polarity) ??
    'auto';
  const polarity = resolveHauteAtelierPolarity(system, polarityPref);
  const spec = HAUTE_ATELIER_SYSTEMS[system];
  return { system, polarity, spec, tokens: spec.modes[polarity] };
}
export function buildHauteAtelierRootCss(system: HauteAtelierSystemId, polarity: HauteAtelierPolarity): string {
  const spec = HAUTE_ATELIER_SYSTEMS[system];
  const t = spec.modes[polarity];
  return `:root, [data-sinter-theme="${system}"][data-sinter-mode="${polarity}"] {
  color-scheme: ${polarity};
  --sinter-bg-void: ${t.bgVoid};
  --sinter-bg-shell: ${t.bgShell};
  --sinter-bg-deep: ${t.bgDeep};
  --sinter-surface-1: ${t.surface1};
  --sinter-surface-2: ${t.surface2};
  --sinter-surface-3: ${t.surface3};
  --sinter-slab-1: ${t.slab1};
  --sinter-slab-2: ${t.slab2};
  --sinter-slab-3: ${t.slab3};
  --sinter-slab-sunken: ${t.slabSunken};
  --sinter-line: ${t.line};
  --sinter-line-strong: ${t.lineStrong};
  --sinter-text: ${t.text};
  --sinter-muted: ${t.muted};
  --sinter-dim: ${t.dim};
  --sinter-kyanite: ${t.kyanite};
  --sinter-kyanite-hi: ${t.kyaniteHi};
  --sinter-kyanite-deep: ${t.kyaniteDeep};
  --sinter-kyanite-dim: ${t.kyaniteDim};
  --sinter-kyanite-ink: ${t.kyaniteInk};
  --sinter-ember: ${t.ember};
  --sinter-ember-hi: ${t.emberHi};
  --sinter-ember-deep: ${t.emberDeep};
  --sinter-ember-dim: ${t.emberDim};
  --sinter-ember-ink: ${t.emberInk};
  --sinter-radius: ${spec.radiusPanelPx}px;
  --sinter-radius-sm: ${spec.radiusControlPx}px;
  --sinter-light-angle: ${spec.lightAngleDeg}deg;
  --sinter-piping: ${t.piping};
  --sinter-rabbet-shadow: ${t.rabbetShadow};
  --sinter-weave: ${t.weaveBg};
  --sinter-collar-accent: ${t.collarBottomAccent};
  --font-display: ${spec.fontDisplay};
  --font-body: ${spec.fontBody};
  --font-mono: ${spec.fontMono};
}`;
}
export function buildHauteAtelierWrapperStyleBlock(system: HauteAtelierSystemId, polarity: HauteAtelierPolarity): string {
  const spec = HAUTE_ATELIER_SYSTEMS[system];
  const t = spec.modes[polarity];
  return `<style data-sinter-haute-atelier="${system}:${polarity}">
  :root {
    color-scheme: ${polarity};
    --ha-bg: ${t.bgVoid};
    --ha-shell: ${t.bgShell};
    --ha-deep: ${t.bgDeep};
    --ha-surface-1: ${t.surface1};
    --ha-surface-2: ${t.surface2};
    --ha-slab-1: ${t.slab1};
    --ha-slab-2: ${t.slab2};
    --ha-line: ${t.line};
    --ha-line-strong: ${t.lineStrong};
    --ha-text: ${t.text};
    --ha-muted: ${t.muted};
    --ha-dim: ${t.dim};
    --ha-accent: ${t.kyanite};
    --ha-accent-hi: ${t.kyaniteHi};
    --ha-accent-ink: ${t.kyaniteInk};
    --ha-action: ${t.ember};
    --ha-action-hi: ${t.emberHi};
    --ha-action-deep: ${t.emberDeep};
    --ha-action-ink: ${t.emberInk};
    --ha-radius: ${spec.radiusPanelPx}px;
    --ha-radius-sm: ${spec.radiusControlPx}px;
    --ha-rabbet: ${t.rabbetShadow};
    --ha-weave: ${t.weaveBg};
    --ha-grain: ${GRAIN_SVG_URI};
    --ha-collar: ${t.collarBottomAccent};
    --ha-font-display: ${spec.fontDisplay};
    --ha-font-body: ${spec.fontBody};
    --ha-font-mono: ${spec.fontMono};
    --ha-scope-bg: ${t.scopeBg};
    --ha-scope-ink: ${t.scopeInk};
    --ha-scope-accent: ${t.scopeAccent};
    --ha-scope-hue: ${t.scopeHueStart};
    --ha-scope-span: ${t.scopeHueSpan};
  }
  .ha-collar {
    background: var(--ha-slab-1);
    border: 1px solid var(--ha-line-strong);
    border-radius: var(--ha-radius);
    box-shadow: var(--ha-rabbet);
  }
  .ha-btn {
    border-radius: var(--ha-radius-sm);
    font-family: var(--ha-font-body);
    font-weight: 600;
    cursor: pointer;
  }
  .ha-weave-layer {
    background-image: var(--ha-weave), var(--ha-grain);
    background-repeat: repeat;
  }
  @media (prefers-reduced-motion: reduce) {
    *, *::before, *::after { animation: none !important; transition: none !important; }
  }
  @media (forced-colors: active) {
    .ha-collar { background: Canvas; color: CanvasText; border-color: CanvasText; box-shadow: none; }
    .ha-weave-layer { background-image: none; }
  }
</style>`;
}
function tokenDeclarations(spec: HauteAtelierSystemSpec, t: HauteAtelierStateTokens): string {
  return `  color-scheme: ${t === spec.modes.light ? 'light' : 'dark'};
  --sinter-bg-void: ${t.bgVoid};
  --sinter-bg-shell: ${t.bgShell};
  --sinter-bg-deep: ${t.bgDeep};
  --sinter-surface-1: ${t.surface1};
  --sinter-surface-2: ${t.surface2};
  --sinter-surface-3: ${t.surface3};
  --sinter-slab-1: ${t.slab1};
  --sinter-slab-2: ${t.slab2};
  --sinter-slab-3: ${t.slab3};
  --sinter-slab-sunken: ${t.slabSunken};
  --sinter-line: ${t.line};
  --sinter-line-strong: ${t.lineStrong};
  --sinter-text: ${t.text};
  --sinter-muted: ${t.muted};
  --sinter-dim: ${t.dim};
  --sinter-kyanite: ${t.kyanite};
  --sinter-kyanite-hi: ${t.kyaniteHi};
  --sinter-kyanite-deep: ${t.kyaniteDeep};
  --sinter-kyanite-dim: ${t.kyaniteDim};
  --sinter-kyanite-ink: ${t.kyaniteInk};
  --sinter-ember: ${t.ember};
  --sinter-ember-hi: ${t.emberHi};
  --sinter-ember-deep: ${t.emberDeep};
  --sinter-ember-dim: ${t.emberDim};
  --sinter-ember-ink: ${t.emberInk};
  --sinter-radius: ${spec.radiusPanelPx}px;
  --sinter-radius-sm: ${spec.radiusControlPx}px;
  --sinter-light-angle: ${spec.lightAngleDeg}deg;
  --sinter-piping: ${t.piping};
  --sinter-rabbet-shadow: ${t.rabbetShadow};
  --sinter-weave: ${t.weaveBg};
  --sinter-collar-accent: ${t.collarBottomAccent};
  --font-display: ${spec.fontDisplay};
  --font-body: ${spec.fontBody};
  --font-mono: ${spec.fontMono};
  --ha-bg: ${t.bgVoid};
  --ha-shell: ${t.bgShell};
  --ha-deep: ${t.bgDeep};
  --ha-surface-1: ${t.surface1};
  --ha-surface-2: ${t.surface2};
  --ha-slab-1: ${t.slab1};
  --ha-slab-2: ${t.slab2};
  --ha-line: ${t.line};
  --ha-line-strong: ${t.lineStrong};
  --ha-text: ${t.text};
  --ha-muted: ${t.muted};
  --ha-dim: ${t.dim};
  --ha-accent: ${t.kyanite};
  --ha-accent-hi: ${t.kyaniteHi};
  --ha-accent-ink: ${t.kyaniteInk};
  --ha-action: ${t.ember};
  --ha-action-hi: ${t.emberHi};
  --ha-action-deep: ${t.emberDeep};
  --ha-action-ink: ${t.emberInk};
  --ha-radius: ${spec.radiusPanelPx}px;
  --ha-radius-sm: ${spec.radiusControlPx}px;
  --ha-rabbet: ${t.rabbetShadow};
  --ha-weave: ${t.weaveBg};
  --ha-grain: ${GRAIN_SVG_URI};
  --ha-collar: ${t.collarBottomAccent};
  --ha-font-display: ${spec.fontDisplay};
  --ha-font-body: ${spec.fontBody};
  --ha-font-mono: ${spec.fontMono};
  --ha-scope-bg: ${t.scopeBg};
  --ha-scope-ink: ${t.scopeInk};
  --ha-scope-accent: ${t.scopeAccent};
  --ha-scope-hue: ${t.scopeHueStart};
  --ha-scope-span: ${t.scopeHueSpan};`;
}
export function buildHauteAtelierAllStatesCss(
  defaultSystem?: HauteAtelierSystemId, defaultPolarity?: HauteAtelierPolarity,
): string {
  const active = resolveActiveHauteAtelierTheme({ system: defaultSystem, polarity: defaultPolarity });
  const defSys = defaultSystem ?? active.system;
  const defPol = defaultPolarity ?? active.polarity;
  const defSpec = HAUTE_ATELIER_SYSTEMS[defSys];
  const stateBlocks: string[] = [];
  for (const spec of HAUTE_ATELIER_SYSTEM_LIST) {
    for (const mode of ['light', 'dark'] as const) {
      stateBlocks.push(
        `[data-sinter-theme="${spec.id}"][data-sinter-mode="${mode}"] {\n${tokenDeclarations(spec, spec.modes[mode])}\n}`,
      );
    }
  }
  return `:root {\n${tokenDeclarations(defSpec, defSpec.modes[defPol])}\n}
@media (prefers-color-scheme: dark) {
  :root:not([data-sinter-mode]) {\n${tokenDeclarations(defSpec, defSpec.modes.dark)}\n  }
}
${stateBlocks.join('\n')}
.ha-collar {
  background: var(--ha-slab-1);
  border: 1px solid var(--ha-line-strong);
  border-bottom: 2px solid var(--ha-collar);
  border-radius: var(--ha-radius);
  box-shadow: var(--ha-rabbet);
}
.ha-btn {
  border-radius: var(--ha-radius-sm);
  font-family: var(--ha-font-body);
  font-weight: 600;
  cursor: pointer;
}
.ha-weave-layer {
  background-image: var(--ha-weave), var(--ha-grain);
  background-repeat: repeat;
}
.ha-switcher {
  display: inline-flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 4px;
  padding: 3px;
  border-radius: var(--sinter-radius);
  background: var(--sinter-slab-sunken);
  border: 1px solid var(--sinter-line);
}
.ha-switcher__pill {
  appearance: none;
  border: 1px solid transparent;
  border-radius: var(--sinter-radius-sm);
  background: transparent;
  color: var(--sinter-muted);
  font-family: var(--font-mono);
  font-size: 11px;
  font-weight: 600;
  line-height: 1;
  padding: 6px 9px;
  min-height: 28px;
  white-space: nowrap;
  cursor: pointer;
}
.ha-switcher--compact .ha-switcher__pill {
  padding: 5px 7px;
  font-size: 10px;
}
.ha-switcher__pill:hover {
  color: var(--sinter-text);
  border-color: var(--sinter-line-strong);
}
.ha-switcher__pill:focus-visible {
  outline: 2px solid var(--sinter-kyanite);
  outline-offset: 1px;
}
.ha-switcher__pill[aria-pressed="true"] {
  background: var(--sinter-kyanite);
  color: var(--sinter-kyanite-ink);
  border-color: var(--sinter-kyanite);
}
.ha-switcher__mode {
  margin-inline-start: 2px;
  border-color: var(--sinter-line-strong);
  background: var(--sinter-slab-1);
  color: var(--sinter-text);
}
@media (prefers-reduced-motion: reduce) {
  *, *::before, *::after { animation: none !important; transition: none !important; }
}
@media (forced-colors: active) {
  .ha-collar, .ha-switcher, .ha-switcher__pill { background: Canvas; color: CanvasText; border-color: CanvasText; box-shadow: none; }
  .ha-switcher__pill[aria-pressed="true"] { background: Highlight; color: HighlightText; border-color: Highlight; }
  .ha-weave-layer { background-image: none; }
}`;
}
export function buildHauteAtelierBootScript(
  defaultSystem?: HauteAtelierSystemId, defaultPolarity?: HauteAtelierPolarity,
): string {
  const active = resolveActiveHauteAtelierTheme({ system: defaultSystem, polarity: defaultPolarity });
  const defSys = defaultSystem ?? active.system;
  const defPol = defaultPolarity ?? active.polarity;
  return `<script data-sinter-ha-boot="v11">(function(){
var KEY='sinter.hauteAtelier.v11';
var SYS=['dichroic-veil','oribe-cascade','garnet-nocturne'];
var DEF_SYS=${JSON.stringify(defSys)},DEF_POL=${JSON.stringify(defPol)};
var DEF_MODE={'dichroic-veil':'light','oribe-cascade':'light','garnet-nocturne':'dark'};
function normSys(v){return SYS.indexOf(v)!==-1?v:null;}
function normMode(v){return v==='light'||v==='dark'?v:null;}
function readStored(){try{var raw=localStorage.getItem(KEY);if(!raw)return null;var o=JSON.parse(raw);return o&&typeof o==='object'?o:null;}catch(e){return null;}}
function save(sys,mode){try{localStorage.setItem(KEY,JSON.stringify({system:sys,polarity:mode}));}catch (err) { console.debug('[sinter] best-effort step failed (src/config/HauteAtelierThemes.ts):', err); }}
function resolveInit(){
  var qSys=null,qMode=null;
  try{var p=new URLSearchParams(location.search);qSys=normSys((p.get('theme')||'').toLowerCase());qMode=normMode((p.get('mode')||'').toLowerCase());}catch (err) { console.debug('[sinter] best-effort step failed (src/config/HauteAtelierThemes.ts):', err); }
  var s=readStored();
  var sSys=s?normSys(s.system):null;
  var sMode=s?normMode(s.polarity):null;
  var sys=qSys||sSys||DEF_SYS;
  var mode=qMode||sMode;
  if(!mode){
    if(sSys&&!sMode){mode=DEF_MODE[sys]||DEF_POL;}
    else{mode=DEF_POL;}
  }
  return {sys:sys,mode:mode};
}
function apply(sys,mode){
  var el=document.documentElement;
  el.dataset.sinterTheme=sys;
  el.dataset.sinterMode=mode;
  syncUi(sys,mode);
}
function syncUi(sys,mode){
  if(!document.querySelectorAll)return;
  var btns=document.querySelectorAll('[data-ha-set-theme]');
  for(var i=0;i<btns.length;i++){btns[i].setAttribute('aria-pressed',btns[i].getAttribute('data-ha-set-theme')===sys?'true':'false');}
  var toggles=document.querySelectorAll('[data-ha-toggle-mode]');
  for(var j=0;j<toggles.length;j++){
    var next=mode==='dark'?'light':'dark';
    toggles[j].textContent=mode==='dark'?'Dark':'Light';
    toggles[j].setAttribute('aria-pressed',mode==='dark'?'true':'false');
    toggles[j].setAttribute('aria-label','Switch to '+next+' mode');
    toggles[j].setAttribute('title','Switch to '+next+' mode');
  }
}
function wire(){
  var cur=resolveInit();
  apply(cur.sys,cur.mode);
  document.addEventListener('click',function(ev){
    var t=ev.target&&ev.target.closest?ev.target.closest('[data-ha-set-theme],[data-ha-toggle-mode]'):null;
    if(!t)return;
    var el=document.documentElement;
    var sys=normSys(el.dataset.sinterTheme)||DEF_SYS;
    var mode=normMode(el.dataset.sinterMode)||DEF_POL;
    if(t.hasAttribute('data-ha-set-theme')){
      var nextSys=normSys(t.getAttribute('data-ha-set-theme'));
      if(nextSys){sys=nextSys;apply(sys,mode);save(sys,mode);}
    }else if(t.hasAttribute('data-ha-toggle-mode')){
      mode=mode==='dark'?'light':'dark';
      apply(sys,mode);save(sys,mode);
    }
  });
}
var init=resolveInit();
document.documentElement.dataset.sinterTheme=init.sys;
document.documentElement.dataset.sinterMode=init.mode;
if(document.readyState==='loading'){document.addEventListener('DOMContentLoaded',wire);}else{wire();}
})();</script>`;
}
export function buildHauteAtelierSwitcherHtml(compact = false): string {
  const cls = compact ? 'ha-switcher ha-switcher--compact' : 'ha-switcher';
  return `<div class="${cls}" role="group" aria-label="Haute Atelier theme">`
    + `<button type="button" class="ha-switcher__pill" data-ha-set-theme="dichroic-veil" aria-pressed="true">01 Veil</button>`
    + `<button type="button" class="ha-switcher__pill" data-ha-set-theme="oribe-cascade" aria-pressed="false">02 Oribe</button>`
    + `<button type="button" class="ha-switcher__pill" data-ha-set-theme="garnet-nocturne" aria-pressed="false">03 Garnet</button>`
    + `<button type="button" class="ha-switcher__pill ha-switcher__mode" data-ha-toggle-mode aria-pressed="false" aria-label="Switch polarity">Light</button>`
    + `</div>`;
}
export function buildHauteAtelierBlindSafeStyle(
  system?: HauteAtelierSystemId, polarity?: HauteAtelierPolarity,
): string {
  const active = resolveActiveHauteAtelierTheme({ system, polarity });
  const spec = active.spec;
  const t = active.tokens;
  const modeToken = active.polarity;
  return `<style data-sinter-atelier="${spec.code}">`
    + `:root{color-scheme:${modeToken};`
    + `--ha-bg:${t.bgVoid};--ha-slab:${t.slab1};--ha-surface:${t.surface2};`
    + `--ha-ink:${t.text};--ha-muted:${t.muted};--ha-accent:${t.kyanite};`
    + `--ha-action:${t.ember};--ha-line:${t.lineStrong};--ha-collar:${t.collarBottomAccent};`
    + `--ha-radius:${spec.radiusPanelPx}px;--ha-radius-ctl:${spec.radiusControlPx}px;`
    + `--ha-rabbet:${t.rabbetShadow};--ha-font-display:${spec.fontDisplay};`
    + `--ha-font-body:${spec.fontBody};--ha-font-mono:${spec.fontMono}}`
    + `*{box-sizing:border-box}`
    + `body{margin:0;padding:24px;background:var(--ha-bg);color:var(--ha-ink);font:15px/1.5 var(--ha-font-body)}`
    + `h1,h2{font-family:var(--ha-font-display);letter-spacing:-0.015em;margin:0 0 10px}`
    + `main{display:grid;grid-template-columns:repeat(auto-fit,minmax(320px,1fr));gap:20px}`
    + `article,figure{margin:0;background:var(--ha-slab);border:1px solid var(--ha-line);border-bottom:2px solid var(--ha-collar);border-radius:var(--ha-radius);box-shadow:var(--ha-rabbet);padding:16px}`
    + `iframe{width:100%;height:260px;border:0;border-radius:var(--ha-radius-ctl);background:var(--ha-surface)}`
    + `audio{width:100%;margin-top:8px}`
    + `code{font-family:var(--ha-font-mono);overflow-wrap:anywhere}`
    + `.failures,.missing,.failure{color:var(--ha-action);font-weight:600}`
    + `.evidence{margin:6px 0;border-left:2px solid var(--ha-accent);padding-left:8px;color:var(--ha-muted)}`
    + `.temporal{border-color:${t.kyanite}}.interaction{border-color:${t.kyaniteHi}}`
    + `.runtime{border-color:${t.ember}}.accessibility{border-color:${t.emberHi}}`
    + `@media (prefers-reduced-motion:reduce){*,*::before,*::after{animation-duration:0.001ms!important;transition-duration:0.001ms!important}}`
    + `@media (forced-colors:active){article,figure{background:Canvas;color:CanvasText;border-color:CanvasText;box-shadow:0 0 transparent}}`
    + `</style>`;
}
export interface HauteAtelierCliAnsi {
  enabled: boolean;
  system: HauteAtelierSystemId;
  polarity: HauteAtelierPolarity;
  title: string;
  swatch: string;
  accent: (text: string) => string;
  action: (text: string) => string;
  muted: (text: string) => string;
  bold: (text: string) => string;
  heading: (text: string) => string;
}
function hexToAnsiFg(hex: string): string {
  const clean = hex.trim().replace(/^#/, '');
  const full = clean.length === 3 ? clean.split('').map((c) => c + c).join('') : clean;
  if (!/^[0-9a-fA-F]{6}$/.test(full)) return '';
  const r = Number.parseInt(full.slice(0, 2), 16);
  const g = Number.parseInt(full.slice(2, 4), 16);
  const b = Number.parseInt(full.slice(4, 6), 16);
  return `\x1b[38;2;${r};${g};${b}m`;
}
export function resolveHauteAtelierCliAnsi(options?: { isTTY?: boolean; env?: NodeJS.ProcessEnv; homeDir?: string; }): HauteAtelierCliAnsi {
  const env = options?.env ?? process.env;
  const isTTY = options?.isTTY ?? Boolean(process.stdout.isTTY);
  const forceColor = env.FORCE_COLOR;
  const enabled = forceColor === '0'
    ? false
    : (typeof forceColor === 'string' && forceColor !== '') || (isTTY && !Object.prototype.hasOwnProperty.call(env, 'NO_COLOR') && env.TERM !== 'dumb');
  const active = resolveActiveHauteAtelierTheme(undefined, options?.homeDir);
  const t = active.tokens;
  const wrap = (prefix: string, suffix: string) => (text: string): string =>
    enabled && prefix ? `${prefix}${text}${suffix}` : text;
  const accentFg = hexToAnsiFg(t.kyanite);
  const actionFg = hexToAnsiFg(t.ember);
  const mutedFg = hexToAnsiFg(t.muted);
  return {
    enabled,
    system: active.system,
    polarity: active.polarity,
    title: active.spec.title,
    swatch: enabled ? `${accentFg}■\x1b[39m` : '',
    accent: wrap(accentFg, '\x1b[39m'),
    action: wrap(actionFg, '\x1b[39m'),
    muted: wrap(mutedFg, '\x1b[39m'),
    bold: wrap('\x1b[1m', '\x1b[22m'),
    heading: wrap(`\x1b[1m${accentFg}`, '\x1b[39m\x1b[22m'),
  };
}
