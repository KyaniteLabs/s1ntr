import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, readdirSync, statSync } from 'node:fs';
import { join, dirname } from 'node:path';
import type { EventStore } from './EventStore.js';
import { isEnoent } from '../utils/errors.js';
import { writeFileAtomicSync } from '../utils/atomicWrite.js';
import { quarantineCorruptFileSync, withFileLockSync } from '../utils/fileLock.js';
import { Logger } from '../utils/Logger.js';
const OBJECT_FILE_RE = /^[a-f0-9]{62}$/i;
export interface StoredAsset { hash: string; filename: string; type: string; size: number; isNew: boolean; storedPath: string; }
function writeObjectAtomic(storedPath: string, content: Buffer): void {
  const dir = dirname(storedPath);
  if (!existsSync(dir)) { mkdirSync(dir, { recursive: true }); }
  writeFileAtomicSync(storedPath, content);
}
function inspectExistingObject(storedPath: string, hash: string, expectedSize?: number): 'valid' | 'missing' | 'corrupt' {
  let existing: Buffer;
  try {
    existing = readFileSync(storedPath);
  } catch (err) {
    if (isEnoent(err)) return 'missing';
    throw err;
  }
  if (expectedSize !== undefined && existing.length !== expectedSize) return 'corrupt';
  return hashContent(existing).toLowerCase() === hash.toLowerCase() ? 'valid' : 'corrupt';
}
function quarantineCorruptObject(storedPath: string): void {
  try {
    const qPath = quarantineCorruptFileSync(storedPath, '-');
    Logger.warn('AssetStore', `Quarantined corrupted asset blob ${storedPath} to ${qPath}`);
  } catch (err) {
    if (!isEnoent(err)) throw err;
  }
}
export class AssetStore {
  private readonly objectsDir: string;
  private readonly eventStore: EventStore;
  constructor(eventStore: EventStore) {
    this.eventStore = eventStore;
    this.objectsDir = eventStore.getObjectsDir();
    if (!existsSync(this.objectsDir)) { mkdirSync(this.objectsDir, { recursive: true }); }
  }
  storeFile(filePath: string): StoredAsset {
    const content = readFileSync(filePath);
    const hash = hashContent(content);
    const filename = filePath.split('/').pop() ?? 'unknown';
    const type = inferType(filename);
    const size = content.length;
    const storedPath = this.objectPath(hash);
    const state = inspectExistingObject(storedPath, hash, size);
    if (state === 'valid') {
      this.registerInDb(hash, filename, type, size);
      return { hash, filename, type, size, isNew: false, storedPath };
    }
    mkdirSync(dirname(storedPath), { recursive: true });
    const isNew = withFileLockSync(`${storedPath}.lock`, () => {
      const lockedState = inspectExistingObject(storedPath, hash, size);
      if (lockedState === 'valid') return false;
      if (lockedState === 'corrupt') quarantineCorruptObject(storedPath);
      writeObjectAtomic(storedPath, content);
      return true;
    });
    this.registerInDb(hash, filename, type, size);
    return { hash, filename, type, size, isNew, storedPath };
  }
  storeContent(content: Buffer | string, filename: string, type: string): StoredAsset {
    const buf = typeof content === 'string' ? Buffer.from(content, 'utf-8') : content;
    const hash = hashContent(buf);
    const size = buf.length;
    const storedPath = this.objectPath(hash);
    const state = inspectExistingObject(storedPath, hash, size);
    if (state === 'valid') {
      this.registerInDb(hash, filename, type, size);
      return { hash, filename, type, size, isNew: false, storedPath };
    }
    mkdirSync(dirname(storedPath), { recursive: true });
    const isNew = withFileLockSync(`${storedPath}.lock`, () => {
      const lockedState = inspectExistingObject(storedPath, hash, size);
      if (lockedState === 'valid') return false;
      if (lockedState === 'corrupt') quarantineCorruptObject(storedPath);
      writeObjectAtomic(storedPath, buf);
      return true;
    });
    this.registerInDb(hash, filename, type, size);
    return { hash, filename, type, size, isNew, storedPath };
  }
  has(hash: string): boolean {
    if (!/^[a-f0-9]{64}$/i.test(hash)) return false;
    return inspectExistingObject(this.objectPath(hash), hash) === 'valid';
  }
  getContent(hash: string): Buffer | null {
    if (!/^[a-f0-9]{64}$/i.test(hash)) return null;
    const path = this.objectPath(hash);
    let buf: Buffer;
    try {
      buf = readFileSync(path);
    } catch (err) {
      if (isEnoent(err)) return null;
      throw err;
    }
    if (hashContent(buf).toLowerCase() !== hash.toLowerCase()) return null;
    return buf;
  }
  getContentAsString(hash: string): string | null {
    const buf = this.getContent(hash);
    return buf ? buf.toString('utf-8') : null;
  }
  exportTo(hash: string, destinationPath: string): boolean {
    const buf = this.getContent(hash);
    if (!buf) return false;
    writeObjectAtomic(destinationPath, buf);
    return true;
  }
  getPath(hash: string): string { return this.objectPath(hash); }
  getTotalSize(): number { return this.walkDir(this.objectsDir); }
  count(): number { return this.countDir(this.objectsDir); }
  private objectPath(hash: string): string {
    if (!/^[a-f0-9]{64}$/i.test(hash)) {
      throw new Error(`Invalid asset hash: expected 64 hex chars, got "${hash.slice(0, 32)}"`);
    }
    return join(this.objectsDir, hash.slice(0, 2), hash.slice(2));
  }
  private registerInDb(hash: string, filename: string, type: string, size: number): void { this.eventStore.registerAsset({ hash, filename, type, size }); }
  private walkDir(dir: string): number {
    if (!existsSync(dir)) return 0;
    let total = 0;
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
      const fullPath = join(dir, entry.name);
      if (entry.isDirectory()) {
        total += this.walkDir(fullPath);
      } else if (entry.isFile() && OBJECT_FILE_RE.test(entry.name)) {
        try {
          total += statSync(fullPath).size;
        } catch (err) {
          if (!isEnoent(err)) throw err;
        }
      }
    }
    return total;
  }
  private countDir(dir: string): number {
    if (!existsSync(dir)) return 0;
    let count = 0;
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
      const fullPath = join(dir, entry.name);
      if (entry.isDirectory()) {
        count += this.countDir(fullPath);
      } else if (entry.isFile() && OBJECT_FILE_RE.test(entry.name)) {
        count++;
      }
    }
    return count;
  }
}
function hashContent(content: Buffer): string { return createHash('sha256').update(content).digest('hex'); }
function inferType(filename: string): string {
  const ext = filename.split('.').pop()?.toLowerCase() ?? '';
  const mimeMap: Record<string, string> = { js: 'text/javascript', ts: 'text/typescript', json: 'application/json', md: 'text/markdown', txt: 'text/plain', html: 'text/html', css: 'text/css', py: 'text/x-python', glsl: 'x-shader/x-fragment', vert: 'x-shader/x-vertex', frag: 'x-shader/x-fragment', png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', gif: 'image/gif', svg: 'image/svg+xml', webp: 'image/webp', mp3: 'audio/mpeg', wav: 'audio/wav', ogg: 'audio/ogg', mp4: 'video/mp4', webm: 'video/webm', pdf: 'application/pdf', zip: 'application/zip', };
  return mimeMap[ext] ?? `application/x-${ext}`;
}
