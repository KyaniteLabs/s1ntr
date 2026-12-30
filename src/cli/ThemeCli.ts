import { loadConfig, resolveDefaultConfigPath, updateConfig } from '../config/ConfigLoader.js';
import {
  DEFAULT_HAUTE_ATELIER_SYSTEM,
  HAUTE_ATELIER_SYSTEMS,
  HAUTE_ATELIER_SYSTEM_LIST,
  buildHauteAtelierRootCss,
  normalizeHauteAtelierPolarityPref,
  normalizeHauteAtelierSystem,
  resolveHauteAtelierCliAnsi,
  resolveHauteAtelierPolarity,
} from '../config/HauteAtelierThemes.js';
export interface ThemeCliIO { out?: (line: string) => void; err?: (line: string) => void; configPath?: string; }
function readFlag(argv: string[], flag: string): string | undefined {
  const idx = argv.indexOf(flag);
  if (idx === -1) return undefined;
  return argv[idx + 1];
}
function stripFlags(argv: string[]): string[] {
  const out: string[] = [];
  for (let i = 0; i < argv.length; i += 1) {
    const tok = argv[i];
    if (tok === '--json') continue;
    if (tok === '--mode' || tok === '--system') {
      i += 1;
      continue;
    }
    if (tok.startsWith('--mode=') || tok.startsWith('--system=')) continue;
    out.push(tok);
  }
  return out;
}
function readInlineFlag(argv: string[], flag: string): string | undefined {
  const eq = argv.find((t) => t.startsWith(`${flag}=`));
  if (eq) return eq.slice(flag.length + 1);
  return readFlag(argv, flag);
}
export async function runThemeCommand(argv: string[], io: ThemeCliIO = {}): Promise<number> {
  const out = io.out ?? ((line: string) => console.log(line)); // eslint-disable-line no-console
  const err = io.err ?? ((line: string) => console.error(line)); // eslint-disable-line no-console
  const cfgPath = io.configPath ?? resolveDefaultConfigPath();
  const asJson = argv.includes('--json');
  const positionals = stripFlags(argv);
  const sub = (positionals[0] ?? 'status').toLowerCase();
  const ansi = resolveHauteAtelierCliAnsi({ isTTY: !io.out && Boolean(process.stdout.isTTY), });
  if (sub === 'list') {
    const rows = HAUTE_ATELIER_SYSTEM_LIST.map((s) => ({
      id: s.id,
      code: s.code,
      title: s.title,
      roleLabel: s.roleLabel,
      defaultPolarity: s.defaultPolarity,
      radiusPanelPx: s.radiusPanelPx,
      radiusControlPx: s.radiusControlPx,
      fonts: s.fontStackSummary,
    }));
    if (asJson) { out(JSON.stringify(rows, null, 2)); } else {
      for (const r of rows) {
        const line = `${r.code}  ${r.id.padEnd(16)}  ${r.title.padEnd(16)}  default:${r.defaultPolarity.padEnd(5)}  r=${r.radiusPanelPx}px  ${r.fonts}`;
        out(ansi.enabled ? `${ansi.swatch} ${ansi.accent(r.code)}  ${r.id.padEnd(16)}  ${ansi.bold(r.title.padEnd(16))}  ${ansi.muted(`default:${r.defaultPolarity.padEnd(5)}  r=${r.radiusPanelPx}px  ${r.fonts}`)}` : line);
      }
    }
    return 0;
  }
  const loaded = await loadConfig(cfgPath);
  const currentTheme = loaded.match((c) => c.theme, () => undefined);
  const activeSystem = normalizeHauteAtelierSystem(currentTheme?.system) ?? DEFAULT_HAUTE_ATELIER_SYSTEM;
  const activePref = normalizeHauteAtelierPolarityPref(currentTheme?.polarity) ?? 'auto';
  if (sub === 'status') {
    const spec = HAUTE_ATELIER_SYSTEMS[activeSystem];
    const resolvedPolarity = resolveHauteAtelierPolarity(activeSystem, activePref);
    const payload = { system: activeSystem, polarityPreference: activePref, resolvedPolarity, title: spec.title, roleLabel: spec.roleLabel, configPath: cfgPath, };
    if (asJson) { out(JSON.stringify(payload, null, 2)); } else if (ansi.enabled) {
      out(`${ansi.swatch} ${ansi.heading('Theme:')} ${ansi.bold(`${spec.code} ${spec.title}`)} (${activeSystem})`);
      out(`${ansi.action('Polarity:')} ${activePref} (resolved: ${resolvedPolarity})`);
      out(`${ansi.muted('Role:')} ${spec.roleLabel}`);
      out(`${ansi.muted('Config:')} ${cfgPath}`);
    } else {
      out(`Theme: ${spec.code} ${spec.title} (${activeSystem})`);
      out(`Polarity: ${activePref} (resolved: ${resolvedPolarity})`);
      out(`Role: ${spec.roleLabel}`);
      out(`Config: ${cfgPath}`);
    }
    return 0;
  }
  if (sub === 'set') {
    const rawSystem = positionals[1];
    const nextSystem = normalizeHauteAtelierSystem(rawSystem);
    if (!nextSystem) {
      err(`Invalid theme system "${rawSystem ?? ''}". Expected: dichroic-veil, oribe-cascade, or garnet-nocturne.`);
      return 1;
    }
    const rawMode = readInlineFlag(argv, '--mode');
    const nextPref = rawMode === undefined ? activePref : normalizeHauteAtelierPolarityPref(rawMode);
    if (!nextPref) {
      err(`Invalid polarity mode "${rawMode}". Expected: light, dark, or auto.`);
      return 1;
    }
    const result = await updateConfig({ theme: { system: nextSystem, polarity: nextPref } }, cfgPath);
    if (result.isErr()) {
      err(`Failed to save theme: ${result.error.message}`);
      return 1;
    }
    const spec = HAUTE_ATELIER_SYSTEMS[nextSystem];
    const resolvedPolarity = resolveHauteAtelierPolarity(nextSystem, nextPref);
    if (asJson) { out(JSON.stringify({ ok: true, system: nextSystem, polarityPreference: nextPref, resolvedPolarity, configPath: cfgPath }, null, 2)); } else {
      out(`Saved theme: ${spec.code} ${spec.title} (${nextSystem}) · mode=${nextPref} (resolved: ${resolvedPolarity})`);
    }
    return 0;
  }
  if (sub === 'mode') {
    const rawMode = positionals[1];
    const nextPref = normalizeHauteAtelierPolarityPref(rawMode);
    if (!nextPref) {
      err(`Invalid polarity mode "${rawMode ?? ''}". Expected: light, dark, or auto.`);
      return 1;
    }
    const result = await updateConfig({ theme: { system: activeSystem, polarity: nextPref } }, cfgPath);
    if (result.isErr()) {
      err(`Failed to save polarity mode: ${result.error.message}`);
      return 1;
    }
    const resolvedPolarity = resolveHauteAtelierPolarity(activeSystem, nextPref);
    if (asJson) { out(JSON.stringify({ ok: true, system: activeSystem, polarityPreference: nextPref, resolvedPolarity, configPath: cfgPath }, null, 2)); } else {
      out(`Saved polarity mode: ${nextPref} (resolved: ${resolvedPolarity}) for ${activeSystem}`);
    }
    return 0;
  }
  if (sub === 'css') {
    const rawSystem = readInlineFlag(argv, '--system');
    const system = rawSystem === undefined ? activeSystem : normalizeHauteAtelierSystem(rawSystem);
    if (!system) {
      err(`Invalid theme system "${rawSystem}". Expected: dichroic-veil, oribe-cascade, or garnet-nocturne.`);
      return 1;
    }
    const rawMode = readInlineFlag(argv, '--mode');
    const pref = rawMode === undefined ? activePref : normalizeHauteAtelierPolarityPref(rawMode);
    if (!pref) {
      err(`Invalid polarity mode "${rawMode}". Expected: light, dark, or auto.`);
      return 1;
    }
    const polarity = resolveHauteAtelierPolarity(system, pref);
    out(buildHauteAtelierRootCss(system, polarity));
    return 0;
  }
  err(`Unknown theme subcommand "${sub}". Usage: sinter theme <status|list|set|mode|css>`);
  return 1;
}
