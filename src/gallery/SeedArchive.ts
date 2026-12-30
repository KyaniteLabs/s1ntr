import fs from 'fs/promises';
import path from 'path';
import { randomBytes } from 'crypto';
import { assertSafeSegment } from '../utils/normalizePath.js';
import { writeValidatedJson } from '../utils/safeJsonStore.js';
export interface SeedMetadata { [key: string]: unknown; }
export interface SeedData extends SeedMetadata { seed: string; }
export class SeedArchive {
  private readonly archiveDir: string;
  constructor(archiveDir: string = 'seeds') { this.archiveDir = archiveDir; }
  generateSeed(): string {
    const bytes = randomBytes(16);
    const seed = bytes.toString('base64') .toLowerCase()
      .replace(/[^a-z0-9]/g, '-')
      .replace(/-+/g, '-')
      .replace(/^-|-$/g, '');
    return seed.substring(0, Math.min(seed.length, 32));
  }
  async saveSeed(seed: string, metadata: SeedMetadata): Promise<void> {
    if (!seed || typeof seed !== 'string' || seed.trim() === '') { throw new Error('Seed is required and must be a non-empty string'); }
    assertSafeSegment(seed, 'Seed');
    if (!metadata || typeof metadata !== 'object' || Array.isArray(metadata)) { throw new Error('Metadata is required and must be an object'); }
    const seedData: SeedData = { ...metadata, seed };
    try {
      await fs.mkdir(this.archiveDir, { recursive: true });
    } catch (error) {
      throw new Error(`Failed to create archive directory: ${error instanceof Error ? error.message : 'Unknown error'}`);
    }
    const filename = `${seed}.json`;
    const filepath = path.join(this.archiveDir, filename);
    const resolved = path.resolve(this.archiveDir);
    const resolvedFile = path.resolve(filepath);
    if (!resolvedFile.startsWith(resolved + path.sep) && resolvedFile !== resolved) { throw new Error('Seed path must be within archive directory'); }
    try {
      await writeValidatedJson(filepath, seedData, (raw) => {
        if (!raw || typeof raw !== 'object' || Array.isArray(raw) || !Object.hasOwn(raw, 'seed') || typeof Reflect.get(raw, 'seed') !== 'string') {
          throw new SyntaxError('invalid existing seed archive entry');
        }
        return raw;
      }, { indent: 2 });
    } catch (error) {
      throw new Error(`Failed to save seed: ${error instanceof Error ? error.message : 'Unknown error'}`, { cause: error });
    }
  }
  async loadSeed(seed: string): Promise<SeedData | null> {
    if (!seed || typeof seed !== 'string' || seed.trim() === '') { throw new Error('Seed is required and must be a non-empty string'); }
    assertSafeSegment(seed, 'Seed');
    const filename = `${seed}.json`;
    const filepath = path.join(this.archiveDir, filename);
    const resolved = path.resolve(this.archiveDir);
    const resolvedFile = path.resolve(filepath);
    if (!resolvedFile.startsWith(resolved + path.sep) && resolvedFile !== resolved) { throw new Error('Seed path must be within archive directory'); }
    let content: string;
    try {
      content = await fs.readFile(filepath, 'utf-8');
    } catch (readError) {
      if (readError && typeof readError === 'object' && 'code' in readError && readError.code === 'ENOENT') return null;
      throw readError;
    }
    let data: unknown;
    try { data = JSON.parse(content); }
    catch (cause) { throw new Error('Invalid seed archive JSON', { cause }); }
    if (!data || typeof data !== 'object' || Array.isArray(data) || !Object.hasOwn(data, 'seed') || Reflect.get(data, 'seed') !== seed) { throw new Error('Seed archive entry does not match requested seed'); }
    return data as SeedData;
  }
  async listSeeds(prefix = ''): Promise<SeedData[]> {
    let names: string[];
    try { names = await fs.readdir(this.archiveDir); } catch (error) {
      if (error && typeof error === 'object' && 'code' in error && error.code === 'ENOENT') return [];
      throw error;
    }
    const out: SeedData[] = [];
    for (const name of names.filter(n => n.startsWith(prefix) && n.endsWith('.json')).sort()) {
      try {
        const entry = await this.loadSeed(name.slice(0, -'.json'.length));
        if (entry) out.push(entry);
      } catch (err) {
        const msg = err instanceof Error ? err.message : '';
        if (msg === 'Invalid seed archive JSON' || msg === 'Seed archive entry does not match requested seed') continue;
        throw err;
      }
    }
    return out;
  }
}
