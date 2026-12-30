export interface CacheOptions { enabled?: boolean; ttlMs?: number; maxEntries?: number; }
import { createHash } from 'node:crypto';
import { CACHE_TTL_MS, CACHE_MAX_ENTRIES } from '../constants/limits.js';
interface CacheEntry { value: string; timestamp: number; }
function hashKey(system: string | null | undefined, user: string | null | undefined, scope = ''): string { return createHash('sha256').update(JSON.stringify([system ?? '', user ?? '', scope])).digest('hex'); }
const DEFAULT_CACHE_OPTIONS: Required<CacheOptions> = { enabled: true, ttlMs: CACHE_TTL_MS, maxEntries: CACHE_MAX_ENTRIES, };
export class CacheManager {
  private cache = new Map<string, CacheEntry>();
  private options: Required<CacheOptions>;
  constructor(options?: CacheOptions) { this.options = { ...DEFAULT_CACHE_OPTIONS, ...options }; }
  get(system: string | null | undefined, user: string | null | undefined, scope = ''): string | null {
    if (!this.options.enabled || this.options.maxEntries <= 0) return null;
    if (system == null || user == null) return null;
    const key = hashKey(system, user, scope);
    const entry = this.cache.get(key);
    if (!entry) return null;
    if (Date.now() - entry.timestamp > this.options.ttlMs) {
      this.cache.delete(key);
      return null;
    }
    this.cache.delete(key);
    this.cache.set(key, entry);
    return entry.value;
  }
  set(system: string | null | undefined, user: string | null | undefined, value: string | null | undefined, scope = ''): void {
    if (!this.options.enabled) return;
    if (system == null || user == null || value == null) return;
    if (!this.options.enabled || this.options.maxEntries <= 0) return;
    const key = hashKey(system, user, scope);
    if (this.cache.has(key)) { this.cache.delete(key); } else if (this.cache.size >= this.options.maxEntries) {
      const oldest = this.cache.keys().next().value;
      if (oldest !== undefined) { this.cache.delete(oldest); }
    }
    this.cache.set(key, { value, timestamp: Date.now(), });
  }
  clear(): void { this.cache.clear(); }
  get size(): number { return this.cache.size; }
  get enabled(): boolean { return this.options.enabled; }
}
