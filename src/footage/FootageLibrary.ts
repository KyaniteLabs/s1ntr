import { createHash } from 'node:crypto';
import { spawnSync } from 'node:child_process';
import { closeSync, constants, copyFileSync, existsSync, fstatSync, mkdirSync, openSync, readFileSync, readdirSync, readSync, rmSync, statSync } from 'node:fs';
import { writeValidatedJsonSync } from '../utils/safeJsonStore.js';
import os from 'node:os';
import path from 'node:path';
export const FOOTAGE_ROOT_ENV = 'SINTER_FOOTAGE_ROOT';
export const ALLOWED_LICENCES: readonly string[] = [ 'CC0-1.0', 'PD', 'CC-BY-1.0', 'CC-BY-2.0', 'CC-BY-2.5', 'CC-BY-3.0', 'CC-BY-4.0', 'CC-BY-SA-1.0', 'CC-BY-SA-2.0', 'CC-BY-SA-2.5', 'CC-BY-SA-3.0', 'CC-BY-SA-4.0', 'S1NTR-OWN', 'USER-SUPPLIED', ];
export class FootageError extends Error {}
export type FootageKind = 'own' | 'outside' | 'user';
export interface FootageManifest {
  id: string;
  file: string;
  kind: FootageKind;
  source: string;
  sourceUrl: string;
  downloadUrl?: string;
  title: string;
  author: string;
  licence: string;
  licenceUrl?: string;
  creditLine: string;
  sha256: string;
  bytes: number;
  retrievedAt: string;
  durationSec?: number;
  width?: number;
  height?: number;
}
export function checkLicence(id: string): { ok: true } | { ok: false; reason: string } {
  if (ALLOWED_LICENCES.includes(id)) return { ok: true };
  if (/(^|-)ND(-|$)/.test(id)) return { ok: false, reason: `licence "${id}" forbids derivatives and a glitch is a derivative work` };
  if (/(^|-)NC(-|$)/.test(id)) return { ok: false, reason: `licence "${id}" forbids commercial use and the launch is commercial` };
  return { ok: false, reason: `licence "${id}" is not on the whitelist (${ALLOWED_LICENCES.join(', ')})` };
}
const SAFE_NAME = /^[A-Za-z0-9][A-Za-z0-9._-]{0,127}$/;
const REQUIRED_TEXT = ['id', 'file', 'kind', 'source', 'sourceUrl', 'title', 'author', 'licence', 'creditLine', 'sha256', 'retrievedAt'] as const;
export function parseManifest(raw: unknown): FootageManifest {
  if (!raw || typeof raw !== 'object') throw new FootageError('manifest is not an object');
  const m = raw as Record<string, unknown>;
  for (const key of REQUIRED_TEXT) {
    if (typeof m[key] !== 'string' || !(m[key] as string).trim()) throw new FootageError(`manifest field "${key}" is missing`);
  }
  if (!SAFE_NAME.test(m.id as string) || !SAFE_NAME.test(m.file as string)) throw new FootageError('manifest id and file must be plain file names');
  if (!['own', 'outside', 'user'].includes(m.kind as string)) throw new FootageError(`manifest kind "${String(m.kind)}" is not own, outside or user`);
  if (!/^[0-9a-f]{64}$/.test(m.sha256 as string)) throw new FootageError('manifest sha256 must be 64 hex characters');
  const licence = checkLicence(m.licence as string);
  if (!licence.ok) throw new FootageError(licence.reason);
  if (typeof m.bytes !== 'number' || !(m.bytes >= 0)) throw new FootageError('manifest bytes must be a number');
  return m as unknown as FootageManifest;
}
export function creditLines(manifests: readonly FootageManifest[]): string[] { return [...new Set(manifests.map((m) => m.creditLine))]; }
export function defaultFootageRoot(env: Readonly<Record<string, string | undefined>> = process.env): string { return env[FOOTAGE_ROOT_ENV] || path.join(os.homedir(), '.sinter', 'footage'); }
function sha256File(file: string, checkBudget?: () => void): string {
  const fd = openSync(file, constants.O_RDONLY | constants.O_NONBLOCK);
  try {
    if (!fstatSync(fd).isFile()) throw new FootageError('footage must be a regular file');
    const hash = createHash('sha256');
    const buffer = Buffer.alloc(64 * 1024);
    for (;;) {
      checkBudget?.();
      const bytes = readSync(fd, buffer, 0, buffer.length, null);
      if (bytes === 0) return hash.digest('hex');
      hash.update(buffer.subarray(0, bytes));
    }
  } finally {
    closeSync(fd);
  }
}
function slug(name: string): string {
  return name.replace(/\.[^.]+$/, '').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 48) || 'clip';
}
export class FootageLibrary {
  constructor(readonly root: string = defaultFootageRoot()) {}
  private scan(): { clips: FootageManifest[]; problems: Array<{ file: string; error: string }> } {
    const clips: FootageManifest[] = [];
    const problems: Array<{ file: string; error: string }> = [];
    if (!existsSync(this.root)) return { clips, problems };
    for (const name of readdirSync(this.root).filter((n) => n.endsWith('.json')).sort()) {
      try {
        clips.push(parseManifest(JSON.parse(readFileSync(path.join(this.root, name), 'utf8'))));
      } catch (error) {
        const code = (error as NodeJS.ErrnoException | null)?.code;
        if (code === 'EACCES' || code === 'EPERM' || code === 'EISDIR') throw error;
        problems.push({ file: name, error: error instanceof Error ? error.message : String(error) });
      }
    }
    return { clips, problems };
  }
  list(): FootageManifest[] { return this.scan().clips; }
  problems(): Array<{ file: string; error: string }> { return this.scan().problems; }
  get(id: string, checkBudget?: () => void): { manifest: FootageManifest; path: string } {
    const manifest = this.list().find((m) => m.id === id);
    if (!manifest) throw new FootageError(`footage clip "${id}" is not in the library at ${this.root}`);
    const file = path.join(this.root, manifest.file);
    if (!existsSync(file)) throw new FootageError(`footage clip "${id}": file ${manifest.file} is missing`);
    if (sha256File(file, checkBudget) !== manifest.sha256) throw new FootageError(`footage clip "${id}": sha256 does not match its manifest (file changed or corrupt)`);
    return { manifest, path: file };
  }
  private add(src: string, build: (id: string, file: string, sha: string, bytes: number) => FootageManifest): FootageManifest {
    if (!existsSync(src) || !statSync(src).isFile()) throw new FootageError(`footage file not found: ${src}`);
    mkdirSync(this.root, { recursive: true });
    const ext = path.extname(src).toLowerCase();
    let id = slug(path.basename(src));
    for (let n = 2; existsSync(path.join(this.root, `${id}.json`)); n += 1) id = `${slug(path.basename(src))}-${n}`;
    const file = `${id}${ext}`;
    copyFileSync(src, path.join(this.root, file));
    const manifest = parseManifest(build(id, file, sha256File(path.join(this.root, file)), statSync(src).size));
    writeValidatedJsonSync(path.join(this.root, `${id}.json`), manifest, parseManifest, { indent: 2, trailingNewline: true });
    return manifest;
  }
  addUserClip(src: string, info: { author: string; creditLine: string; title?: string }): FootageManifest {
    if (!info.creditLine?.trim()) throw new FootageError('user footage needs a credit line');
    return this.add(src, (id, file, sha256, bytes) => ({
      id, file, kind: 'user', source: 'user', sourceUrl: `file:${path.basename(src)}`, title: info.title ?? path.basename(src),
      author: info.author || 'user', licence: 'USER-SUPPLIED', creditLine: info.creditLine, sha256, bytes,
      retrievedAt: new Date().toISOString().slice(0, 10),
    }));
  }
  addOwnClip(src: string, info: { pieceId: string; title?: string; creditLine?: string }): FootageManifest {
    return this.add(src, (id, file, sha256, bytes) => ({
      id, file, kind: 'own', source: 's1ntr', sourceUrl: `s1ntr:piece/${info.pieceId}`, title: info.title ?? info.pieceId,
      author: 'S1NTR', licence: 'S1NTR-OWN', creditLine: info.creditLine ?? `${info.title ?? info.pieceId}, made with S1NTR`,
      sha256, bytes, retrievedAt: new Date().toISOString().slice(0, 10),
    }));
  }
  promptContext(): string {
    return this.list().map((m) => `${m.id}: ${m.title.slice(0, 60)}${m.durationSec ? `, ${m.durationSec} s` : ''}`).join('\n');
  }
  ensureSeedClips(): FootageManifest[] {
    const existing = this.list();
    if (existing.length > 0) return existing;
    mkdirSync(this.root, { recursive: true });
    const tmpDir = path.join(this.root, '.seed-tmp');
    mkdirSync(tmpDir, { recursive: true });
    const seeds: ReadonlyArray<{ id: string; title: string; lavfi: string; fallbackLavfi?: string }> = [
      { id: 'mineral-strata', title: 'Mineral Strata Wave', lavfi: "color=c=0x101820:s=480x270:r=24,geq=lum='128+90*sin(X/28+T*2.2)*cos(Y/24-T*1.4)':cb='128+60*sin(Y/36+T)':cr='128+60*cos(X/32-T)'", fallbackLavfi: 'testsrc2=size=480x270:rate=24,hue=h=200:s=1.6' },
      { id: 'orbital-lattice', title: 'Orbital Lattice Motion', lavfi: 'mandelbrot=size=480x270:rate=24:maxiter=48', fallbackLavfi: 'testsrc2=size=480x270:rate=24' },
      { id: 'phase-runoff', title: 'Phase Runoff Bands', lavfi: "color=c=0x162433:s=480x270:r=24,geq=lum='128+95*sin(hypot(X-240,Y-135)/16-T*3.5)':cb='128+55*cos(X/40+T)':cr='128+70*sin(Y/26-T*1.8)'", fallbackLavfi: 'testsrc=size=480x270:rate=24,negate' },
    ];
    try {
      for (const seed of seeds) {
        const outFile = path.join(tmpDir, `${seed.id}.mp4`);
        const run = (expr: string) => spawnSync('ffmpeg', [ '-v', 'error', '-nostdin', '-y', '-f', 'lavfi', '-i', expr, '-t', '4', '-an', '-c:v', 'libx264', '-preset', 'ultrafast', '-pix_fmt', 'yuv420p', '-movflags', '+faststart', outFile, ], { timeout: 15_000, stdio: 'pipe' });
        let res = run(seed.lavfi);
        if (res.status !== 0 && seed.fallbackLavfi) res = run(seed.fallbackLavfi);
        if (res.status !== 0 || !existsSync(outFile)) continue;
        const finalFile = `${seed.id}.mp4`;
        const destPath = path.join(this.root, finalFile);
        copyFileSync(outFile, destPath);
        const manifest = parseManifest({
          id: seed.id,
          file: finalFile,
          kind: 'own',
          source: 's1ntr',
          sourceUrl: `s1ntr:seed/${seed.id}`,
          title: seed.title,
          author: 'S1NTR',
          licence: 'S1NTR-OWN',
          creditLine: `${seed.title}, synthesized locally by S1NTR`,
          sha256: sha256File(destPath),
          bytes: statSync(destPath).size,
          retrievedAt: new Date().toISOString().slice(0, 10),
          durationSec: 4,
          width: 480,
          height: 270,
        });
        writeValidatedJsonSync(path.join(this.root, `${seed.id}.json`), manifest, parseManifest, { indent: 2, trailingNewline: true });
      }
    } finally {
      rmSync(tmpDir, { recursive: true, force: true });
    }
    return this.list();
  }
}
