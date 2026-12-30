import { useEffect, useState, useCallback } from 'react';
export type StudioThemeId = 'dichroic-veil' | 'oribe-cascade' | 'garnet-nocturne';
export type StudioPolarityPref = 'light' | 'dark' | 'auto';
export type StudioPolarity = 'light' | 'dark';
export interface StudioThemeOption {
  id: StudioThemeId;
  code: '01' | '02' | '03';
  shortLabel: string;
  title: string;
  roleLabel: string;
  defaultPolarity: StudioPolarity;
  radiusPanelPx: number;
  fonts: string;
  swatches: readonly [string, string, string];
}
export const STUDIO_THEME_OPTIONS: readonly StudioThemeOption[] = [
  {
    id: 'dichroic-veil',
    code: '01',
    shortLabel: 'Veil',
    title: 'Dichroic Veil',
    roleLabel: 'Optical shader atelier',
    defaultPolarity: 'light',
    radiusPanelPx: 8,
    fonts: 'Newsreader / Plus Jakarta Sans / IBM Plex Mono',
    swatches: ['#dce5e4', '#4b2d56', '#8fb4ad'],
  },
  {
    id: 'oribe-cascade',
    code: '02',
    shortLabel: 'Oribe',
    title: 'Oribe Cascade',
    roleLabel: 'Capillary flow patchbay',
    defaultPolarity: 'light',
    radiusPanelPx: 12,
    fonts: 'Bricolage Grotesque / Hanken Grotesk / Fira Code',
    swatches: ['#d2e6dc', '#0c3e96', '#6b3f2e'],
  },
  {
    id: 'garnet-nocturne',
    code: '03',
    shortLabel: 'Garnet',
    title: 'Garnet Nocturne',
    roleLabel: 'Nocturnal live deck',
    defaultPolarity: 'dark',
    radiusPanelPx: 4,
    fonts: 'Space Grotesk / Instrument Sans / JetBrains Mono',
    swatches: ['#110d10', '#962635', '#d8dfe8'],
  },
];
const LS_SYSTEM = 'sinter.theme.system';
const LS_POLARITY = 'sinter.theme.polarity';
const THEME_COLOR_MAP: Record<StudioThemeId, Record<StudioPolarity, string>> = { 'dichroic-veil': { light: '#dce5e4', dark: '#101418' }, 'oribe-cascade': { light: '#d2e6dc', dark: '#0a2019' }, 'garnet-nocturne': { light: '#ede4e5', dark: '#110d10' }, };
const ALIASES = new Map<string, StudioThemeId>([
  ['dichroic-veil', 'dichroic-veil'],
  ['01', 'dichroic-veil'],
  ['1', 'dichroic-veil'],
  ['veil', 'dichroic-veil'],
  ['oribe-cascade', 'oribe-cascade'],
  ['02', 'oribe-cascade'],
  ['2', 'oribe-cascade'],
  ['oribe', 'oribe-cascade'],
  ['garnet-nocturne', 'garnet-nocturne'],
  ['03', 'garnet-nocturne'],
  ['3', 'garnet-nocturne'],
  ['garnet', 'garnet-nocturne'],
]);
export function parseStudioThemeId(raw: unknown): StudioThemeId | null {
  if (typeof raw !== 'string') return null;
  return ALIASES.get(raw.trim().toLowerCase()) ?? null;
}
export function parseStudioPolarityPref(raw: unknown): StudioPolarityPref | null {
  if (typeof raw !== 'string') return null;
  const key = raw.trim().toLowerCase();
  if (key === 'light' || key === 'dark' || key === 'auto') return key;
  return null;
}
function getSystemDefaultPolarity(system: StudioThemeId): StudioPolarity { return STUDIO_THEME_OPTIONS.find((t) => t.id === system)?.defaultPolarity ?? 'light'; }
function readOsDark(): boolean | null {
  try {
    if (typeof window !== 'undefined' && typeof window.matchMedia === 'function') { return window.matchMedia('(prefers-color-scheme: dark)').matches; }
  } catch {
    // ignore media query errors
  }
  return null;
}
export function resolveStudioPolarity(system: StudioThemeId, pref: StudioPolarityPref): StudioPolarity {
  if (pref === 'light' || pref === 'dark') return pref;
  const osDark = readOsDark();
  if (osDark === true) return 'dark';
  if (osDark === false) return getSystemDefaultPolarity(system);
  return getSystemDefaultPolarity(system);
}
function readInitialState(): { system: StudioThemeId; polarityPref: StudioPolarityPref; hasLocalOverride: boolean } {
  let urlSystem: StudioThemeId | null = null;
  let urlPolarity: StudioPolarityPref | null = null;
  try {
    const params = new URLSearchParams(window.location.search);
    urlSystem = parseStudioThemeId(params.get('theme'));
    urlPolarity = parseStudioPolarityPref(params.get('mode'));
  } catch {
    // ignore URL parse issues
  }
  let storedSystem: StudioThemeId | null = null;
  let storedPolarity: StudioPolarityPref | null = null;
  try {
    storedSystem = parseStudioThemeId(window.localStorage.getItem(LS_SYSTEM));
    storedPolarity = parseStudioPolarityPref(window.localStorage.getItem(LS_POLARITY));
  } catch {
    // storage may be unavailable
  }
  const system = urlSystem ?? storedSystem ?? 'dichroic-veil';
  const polarityPref = urlPolarity ?? storedPolarity ?? 'auto';
  return { system, polarityPref, hasLocalOverride: Boolean(urlSystem || urlPolarity || storedSystem || storedPolarity), };
}
export function applyStudioThemeToDom(system: StudioThemeId, polarityPref: StudioPolarityPref): StudioPolarity {
  const resolved = resolveStudioPolarity(system, polarityPref);
  const root = document.documentElement;
  root.dataset.sinterTheme = system;
  root.dataset.sinterMode = resolved;
  root.style.colorScheme = resolved;
  const meta = document.querySelector('meta[name="theme-color"]');
  if (meta) { meta.setAttribute('content', THEME_COLOR_MAP[system][resolved]); }
  return resolved;
}
function persistLocal(system: StudioThemeId, polarityPref: StudioPolarityPref): void {
  try {
    window.localStorage.setItem(LS_SYSTEM, system);
    window.localStorage.setItem(LS_POLARITY, polarityPref);
  } catch {
    // ignore storage quota/privacy failures
  }
}
export interface UseStudioThemeResult {
  system: StudioThemeId;
  polarityPref: StudioPolarityPref;
  resolvedPolarity: StudioPolarity;
  setSystem: (next: StudioThemeId) => void;
  setPolarityPref: (next: StudioPolarityPref) => void;
  togglePolarity: () => void;
}
function configEndpoint(apiBase: string): string {
  const clean = apiBase.replace(/\/+$/, '');
  if (!clean) return '/api/config';
  return clean.endsWith('/api') ? `${clean}/config` : `${clean}/api/config`;
}
export function useStudioTheme(apiBase = ''): UseStudioThemeResult {
  const [initial] = useState(readInitialState);
  const [system, setSystemState] = useState<StudioThemeId>(initial.system);
  const [polarityPref, setPolarityPrefState] = useState<StudioPolarityPref>(initial.polarityPref);
  const [resolvedPolarity, setResolvedPolarity] = useState<StudioPolarity>(() => resolveStudioPolarity(initial.system, initial.polarityPref),);
  useEffect(() => { setResolvedPolarity(applyStudioThemeToDom(system, polarityPref)); }, [system, polarityPref]);
  useEffect(() => {
    if (polarityPref !== 'auto' || typeof window === 'undefined' || typeof window.matchMedia !== 'function') { return; }
    const mq = window.matchMedia('(prefers-color-scheme: dark)');
    const onChange = () => setResolvedPolarity(applyStudioThemeToDom(system, 'auto'));
    mq.addEventListener?.('change', onChange);
    return () => mq.removeEventListener?.('change', onChange);
  }, [system, polarityPref]);
  useEffect(() => {
    if (initial.hasLocalOverride || !apiBase) return;
    let alive = true;
    fetch(configEndpoint(apiBase)) .then((res) => (res.ok ? res.json() : null))
      .then((data) => {
        if (!alive || !data || typeof data !== 'object' || !data.theme) return;
        const srvSystem = parseStudioThemeId(data.theme.system);
        const srvPolarity = parseStudioPolarityPref(data.theme.polarity);
        if (srvSystem) setSystemState(srvSystem);
        if (srvPolarity) setPolarityPrefState(srvPolarity);
      })
      .catch(() => {
        // Offline Studio keeps authored defaults cleanly.
      });
    return () => { alive = false; };
  }, [apiBase, initial.hasLocalOverride]);
  const syncServer = useCallback(
    (nextSystem: StudioThemeId, nextPolarity: StudioPolarityPref) => {
      if (!apiBase) return;
      void fetch(configEndpoint(apiBase), { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ theme: { system: nextSystem, polarity: nextPolarity } }), }).catch(() => {
        // Best-effort persistence when backend is running.
      });
    },
    [apiBase],
  );
  const setSystem = useCallback((next: StudioThemeId) => { setSystemState(next); persistLocal(next, polarityPref); syncServer(next, polarityPref); }, [polarityPref, syncServer],);
  const setPolarityPref = useCallback((next: StudioPolarityPref) => { setPolarityPrefState(next); persistLocal(system, next); syncServer(system, next); }, [system, syncServer],);
  const togglePolarity = useCallback(() => { const next: StudioPolarityPref = resolvedPolarity === 'dark' ? 'light' : 'dark'; setPolarityPref(next); }, [resolvedPolarity, setPolarityPref]);
  return { system, polarityPref, resolvedPolarity, setSystem, setPolarityPref, togglePolarity };
}
