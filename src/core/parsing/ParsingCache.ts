import * as crypto from 'node:crypto';
import * as fs from 'node:fs/promises';
import * as path from 'path';
import type { LIRToken } from '../lir/types.js';
import { Logger } from '../../utils/Logger.js';
import { isEnoent } from '../../utils/errors.js';
import { readValidatedJson, writeValidatedJson } from '../../utils/safeJsonStore.js';
interface CacheEntry { hash: string; token: LIRToken; }
function parseCacheEntry(raw: unknown): CacheEntry {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) throw new SyntaxError('cache entry must be a JSON object');
  const entry = raw as Partial<CacheEntry>;
  if (typeof entry.hash !== 'string' || !entry.hash.trim() || !entry.token || typeof entry.token !== 'object' || Array.isArray(entry.token)) {
    throw new SyntaxError('invalid cache entry fields');
  }
  return entry as CacheEntry;
}
export class ParsingCache {
  private readonly cacheDir: string;
  private memoryCache: Map<string, CacheEntry>;
  private filePathToHash: Map<string, string>;
  private initialized = false;
  constructor(cacheDir: string) {
    this.cacheDir = cacheDir;
    this.memoryCache = new Map();
    this.filePathToHash = new Map();
  }
  private async initialize(): Promise<void> {
    if (this.initialized) return;
    await fs.mkdir(this.cacheDir, { recursive: true });
    const files = await fs.readdir(this.cacheDir);
    const cacheFiles = files.filter((f) => f.endsWith('.json'));
    for (const file of cacheFiles) {
      const filePath = path.join(this.cacheDir, file);
      const entry = await readValidatedJson<CacheEntry | null>(filePath, parseCacheEntry, () => null, { tag: 'ParsingCache' });
      if (entry) this.memoryCache.set(entry.hash, entry);
    }
    this.initialized = true;
  }
  private async computeFileHash(filePath: string): Promise<string | null> {
    try {
      const content = await fs.readFile(filePath, 'utf-8');
      return crypto.createHash('sha256').update(content).digest('hex');
    } catch { return null; }
  }
  private getCacheFilePath(hash: string): string {
    return path.join(this.cacheDir, `${hash}.json`);
  }
  async get(filePath: string): Promise<LIRToken | null> {
    if (!this.initialized) { await this.initialize(); }
    const currentHash = await this.computeFileHash(filePath);
    if (currentHash === null) { return null; }
    const entry = this.memoryCache.get(currentHash);
    if (entry) { return entry.token; }
    const cacheFilePath = this.getCacheFilePath(currentHash);
    const parsedEntry = await readValidatedJson<CacheEntry | null>(cacheFilePath, parseCacheEntry, () => null, { tag: 'ParsingCache' });
    if (parsedEntry && parsedEntry.hash === currentHash) {
      this.memoryCache.set(currentHash, parsedEntry);
      return parsedEntry.token;
    }
    return null;
  }
  async set(filePath: string, token: LIRToken): Promise<void> {
    try {
      if (!this.initialized) { await this.initialize(); }
      await fs.mkdir(this.cacheDir, { recursive: true });
      const hash = await this.computeFileHash(filePath);
      if (hash === null) {
        throw new Error(`Cannot compute hash for file: ${filePath}`);
      }
      const entry: CacheEntry = { hash, token };
      const cacheFilePath = this.getCacheFilePath(hash);
      await writeValidatedJson(cacheFilePath, entry, parseCacheEntry, { indent: 2 });
      this.memoryCache.set(hash, entry);
      this.filePathToHash.set(filePath, hash);
    } catch (error) {
      const message = error instanceof Error ? error.message : 'Unknown error';
      throw new Error(`Cache write failed: ${message}`, { cause: error });
    }
  }
  async clear(): Promise<void> {
    this.memoryCache.clear();
    this.filePathToHash.clear();
    this.initialized = false;
    try {
      const files = await fs.readdir(this.cacheDir);
      const cacheFiles = files.filter((f) => f.endsWith('.json'));
      await Promise.all(
        cacheFiles.map((file) =>
          fs.unlink(path.join(this.cacheDir, file)).catch((err) => {
            if (!isEnoent(err)) Logger.debug('ParsingCache', `Failed to delete cache file ${file}:`, err);
          })
        )
      );
    } catch (error) {
      if (!isEnoent(error)) Logger.warn('ParsingCache', 'Failed to clear cache directory:', error);
    }
  }
}
