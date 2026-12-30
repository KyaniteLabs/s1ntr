import { accessSync, constants, realpathSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
export const BLENDER_UNSANDBOXED_ENV = 'SINTER_BLENDER_UNSANDBOXED';
export interface SandboxSpec { command: string; args: string[]; cwd: string; env: Record<string, string>; readOnlyFiles?: readonly string[]; }
export interface SandboxDeps { which(command: string): string | null; realpath(p: string): string; hostEnv: Record<string, string | undefined>; }
export type SandboxKind = 'bwrap' | 'sandbox-exec' | 'none';
export type SandboxPlan = | { ok: true; sandbox: SandboxKind; command: string; args: string[]; warning?: string } | { ok: false; message: string };
const RO_SYSTEM_DIRS = ['/usr', '/lib', '/lib32', '/lib64', '/bin', '/sbin'];
export const BWRAP_STATUS_FD = 3;
export const TMPFS_BYTES = 256 * 1024 * 1024;
export const FSIZE_BYTES = 128 * 1024 * 1024;
export const ADDRESS_SPACE_BYTES = 16 * 1024 * 1024 * 1024;
function limitWrapper(deps: SandboxDeps): string[] {
  const prlimit = deps.which('prlimit');
  if (prlimit && RO_SYSTEM_DIRS.some((dir) => isUnder(deps.realpath(prlimit), dir))) {
    return [prlimit, `--fsize=${FSIZE_BYTES}`, `--as=${ADDRESS_SPACE_BYTES}`, '--'];
  }
  return ['/bin/sh', '-c', `ulimit -f ${FSIZE_BYTES / 1024 / 2}; ulimit -v ${ADDRESS_SPACE_BYTES / 1024}; exec "$@"`, 'sh'];
}
const RO_SYSTEM_FILES = ['/etc/fonts', '/etc/ld.so.cache', '/etc/localtime', '/etc/alternatives'];
function isUnder(child: string, parent: string): boolean {
  return child === parent || child.startsWith(parent.endsWith('/') ? parent : `${parent}/`);
}
function hostHomes(deps: SandboxDeps): string[] {
  let home = deps.hostEnv.HOME ?? '';
  if (!home) {
    try { home = os.homedir(); } catch { home = ''; }
  }
  return [...(home ? [deps.realpath(home)] : []), '/home', '/root', '/run', '/var/home', '/Users'];
}
function unavailable(detail: string): SandboxPlan {
  return {
    ok: false,
    message:
      `Blender sandbox unavailable: ${detail}. Model-written Python will not run on the host without an OS sandbox. `
      + 'Install bubblewrap (Linux: `sudo apt install bubblewrap`) or use a Linux container (macOS is not sandboxed yet); '
      + `setting ${BLENDER_UNSANDBOXED_ENV}=1 runs the script unsandboxed as host code execution (not recommended).`,
  };
}
export function buildSandboxedCommand(platform: NodeJS.Platform, spec: SandboxSpec, deps: SandboxDeps): SandboxPlan {
  const codec = spec.readOnlyFiles !== undefined;
  if (!codec && deps.hostEnv[BLENDER_UNSANDBOXED_ENV] === '1') {
    const resolvedCommand = deps.which(spec.command) ?? spec.command;
    return {
      ok: true,
      sandbox: 'none',
      command: resolvedCommand,
      args: spec.args,
      warning:
        `${BLENDER_UNSANDBOXED_ENV}=1: running the Blender script WITHOUT an OS sandbox. `
        + 'The model-written Python has the full privileges of this user (files, network, processes).',
    };
  }
  const outDir = deps.realpath(spec.env.SINTER_BLENDER_OUT ?? spec.cwd);
  if (platform === 'linux') {
    const bwrap = deps.which('bwrap');
    if (!bwrap) return unavailable('bwrap (bubblewrap) executable not found');
    const binary = deps.which(spec.command);
    if (!binary) return unavailable(`could not resolve the Blender binary "${spec.command}" for the sandbox`);
    const realBinary = deps.realpath(binary);
    const binaryDir = path.dirname(realBinary);
    const inputDir = path.dirname(deps.realpath(spec.env.SINTER_BLENDER_SCRIPT ?? spec.cwd));
    if (binaryDir === '/' || path.dirname(binaryDir) === '/home' || hostHomes(deps).some((home) => isUnder(home, binaryDir))) {
      return unavailable(`the Blender binary directory "${binaryDir}" is / or contains the home directory, so binding it would expose the home; install Blender somewhere else (for example /opt/blender)`);
    }
    const argv: string[] = ['--unshare-all', '--die-with-parent', '--new-session'];
    if (!codec) argv.push('--json-status-fd', String(BWRAP_STATUS_FD));
    argv.push('--size', String(TMPFS_BYTES), '--tmpfs', '/tmp', '--proc', '/proc', '--dev', '/dev');
    for (const dir of RO_SYSTEM_DIRS) argv.push('--ro-bind-try', dir, dir);
    for (const file of RO_SYSTEM_FILES) argv.push('--ro-bind-try', file, file);
    if (!RO_SYSTEM_DIRS.some((dir) => isUnder(binaryDir, dir))) argv.push('--ro-bind', binaryDir, binaryDir);
    if (spec.readOnlyFiles) {
      for (const file of new Set(spec.readOnlyFiles.map(deps.realpath))) { argv.push('--ro-bind', file, file); }
    } else { argv.push('--ro-bind', inputDir, inputDir); }
    argv.push('--bind', outDir, outDir);
    argv.push('--chdir', outDir, '--clearenv');
    for (const [key, value] of Object.entries(spec.env)) argv.push('--setenv', key, value);
    argv.push('--', ...limitWrapper(deps), realBinary, ...spec.args);
    return { ok: true, sandbox: 'bwrap', command: bwrap, args: argv };
  }
  if (platform === 'darwin') { return unavailable('macOS is not sandboxed yet (sandbox-exec cannot stop exec and mach-service escapes); use a Linux container'); }
  return unavailable(`no OS sandbox is implemented for platform ${platform}`);
}
export function hostSandboxDeps(): SandboxDeps {
  const which = (command: string): string | null => {
    const candidates = command.includes('/')
      ? [command]
      : (process.env.PATH ?? '/usr/local/bin:/usr/bin:/bin').split(':').filter(Boolean).map((dir) => path.join(dir, command));
    for (const candidate of candidates) {
      try {
        accessSync(candidate, constants.X_OK);
        return candidate;
      } catch {
        // try the next PATH entry
      }
    }
    return null;
  };
  const realpath = (p: string): string => { try { return realpathSync(p); } catch { return p; } };
  return { which, realpath, hostEnv: process.env };
}
