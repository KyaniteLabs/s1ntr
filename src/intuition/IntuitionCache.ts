import type { IntuitionAssessment } from './IntuitionStrategy.js';
import { Logger } from '../utils/Logger.js';
export interface CacheEntry { key: string; domain: string; assessment: IntuitionAssessment; embedding?: number[]; createdAt: number; lastAccessedAt: number; hitCount: number; }
export interface IntuitionCacheConfig { maxSize?: number; ttlMs?: number; storeEmbeddings?: boolean; }
export interface CacheStats { size: number; maxSize: number; hits: number; misses: number; evictions: number; hitRate: number; }
export interface SerializedCache { version: number; entries: CacheEntry[]; config: IntuitionCacheConfig; updatedAt: string; }
const DEFAULT_CONFIG: Required<IntuitionCacheConfig> = {
  maxSize: 500,
  ttlMs: 3_600_000, // 1 hour
  storeEmbeddings: false,
};
export class IntuitionCache {
  private entries = new Map<string, CacheEntry>();
  private readonly config: Required<IntuitionCacheConfig>;
  private accessOrder: string[] = [];
  private hits = 0;
  private misses = 0;
  private evictions = 0;
  constructor(config?: IntuitionCacheConfig) { this.config = { ...DEFAULT_CONFIG, ...config }; }
  get(domain: string, output: string): IntuitionAssessment | null {
    const key = this.hashKey(domain, output);
    const entry = this.entries.get(key);
    if (!entry) {
      this.misses++;
      return null;
    }
    if (Date.now() - entry.createdAt > this.config.ttlMs) {
      this.entries.delete(key);
      this.accessOrder = this.accessOrder.filter(k => k !== key);
      this.misses++;
      return null;
    }
    entry.lastAccessedAt = Date.now();
    entry.hitCount++;
    this.hits++;
    this.touchKey(key);
    return entry.assessment;
  }
  set(domain: string, output: string, assessment: IntuitionAssessment, embedding?: number[]): void {
    const key = this.hashKey(domain, output);
    if (this.entries.size >= this.config.maxSize && !this.entries.has(key)) { this.evictLRU(); }
    const now = Date.now();
    const entry: CacheEntry = { key, domain, assessment, createdAt: now, lastAccessedAt: now, hitCount: 0, ...(this.config.storeEmbeddings && embedding ? { embedding } : {}), };
    this.entries.set(key, entry);
    this.touchKey(key);
  }
  findSimilar(domain: string, embedding: number[], threshold: number = 0.85): CacheEntry | null {
    let bestEntry: CacheEntry | null = null;
    let bestSimilarity = 0;
    for (const entry of this.entries.values()) {
      if (entry.domain !== domain || !entry.embedding) continue;
      const similarity = this.cosineSimilarity(embedding, entry.embedding);
      if (similarity > threshold && similarity > bestSimilarity) {
        bestSimilarity = similarity;
        bestEntry = entry;
      }
    }
    if (bestEntry) {
      this.hits++;
      bestEntry.hitCount++;
      bestEntry.lastAccessedAt = Date.now();
    } else { this.misses++; }
    return bestEntry;
  }
  has(domain: string, output: string): boolean { return this.get(domain, output) !== null; }
  delete(domain: string, output: string): boolean {
    const key = this.hashKey(domain, output);
    const deleted = this.entries.delete(key);
    if (deleted) { this.accessOrder = this.accessOrder.filter(k => k !== key); }
    return deleted;
  }
  deleteByKeys(keys: readonly string[]): string[] {
    const removed = keys.filter(key => this.entries.delete(key));
    if (removed.length > 0) {
      const gone = new Set(removed);
      this.accessOrder = this.accessOrder.filter(k => !gone.has(k));
    }
    return removed;
  }
  getAllEntries(): CacheEntry[] { return Array.from(this.entries.values()); }
  getStats(): CacheStats {
    const total = this.hits + this.misses;
    return { size: this.entries.size, maxSize: this.config.maxSize, hits: this.hits, misses: this.misses, evictions: this.evictions, hitRate: total > 0 ? this.hits / total : 0, };
  }
  getDomainEntries(domain: string): CacheEntry[] {
    const results: CacheEntry[] = [];
    for (const entry of this.entries.values()) {
      if (entry.domain === domain) results.push(entry);
    }
    return results;
  }
  purgeExpired(): number {
    const now = Date.now();
    let purged = 0;
    for (const [key, entry] of this.entries.entries()) {
      if (now - entry.createdAt > this.config.ttlMs) {
        this.entries.delete(key);
        purged++;
      }
    }
    if (purged > 0) {
      this.accessOrder = this.accessOrder.filter(k => this.entries.has(k));
      Logger.info('IntuitionCache', `Purged ${purged} expired entries (${this.entries.size} remaining)`);
    }
    return purged;
  }
  reset(): void {
    this.entries.clear();
    this.accessOrder = [];
    this.hits = 0;
    this.misses = 0;
    this.evictions = 0;
  }
  serialize(): SerializedCache { return { version: 1, entries: Array.from(this.entries.values()), config: this.config, updatedAt: new Date().toISOString(), }; }
  deserialize(state: SerializedCache): void {
    this.entries.clear();
    this.accessOrder = [];
    for (const entry of state.entries) {
      this.entries.set(entry.key, entry);
      this.accessOrder.push(entry.key);
    }
    Logger.info('IntuitionCache', `Loaded ${this.entries.size} cached assessments`);
  }
  private hashKey(domain: string, output: string): string {
    const combined = `${domain}\0${output}`;
    let hash = 0;
    for (let i = 0; i < combined.length; i++) {
      const char = combined.charCodeAt(i);
      hash = (hash << 5) - hash + char;
      hash = hash & hash;
    }
    return `${hash}`;
  }
  private touchKey(key: string): void {
    this.accessOrder = this.accessOrder.filter(k => k !== key);
    this.accessOrder.push(key);
  }
  private evictLRU(): void {
    if (this.accessOrder.length === 0) return;
    const lruKey = this.accessOrder[0];
    this.entries.delete(lruKey);
    this.accessOrder.shift();
    this.evictions++;
  }
  private cosineSimilarity(a: number[], b: number[]): number {
    let dot = 0;
    let normA = 0;
    let normB = 0;
    const len = Math.min(a.length, b.length);
    for (let i = 0; i < len; i++) {
      dot += a[i] * b[i];
      normA += a[i] * a[i];
      normB += b[i] * b[i];
    }
    if (normA === 0 || normB === 0) return 0;
    return dot / (Math.sqrt(normA) * Math.sqrt(normB));
  }
}
