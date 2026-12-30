import { promises as fs } from 'fs';
import { createHash } from 'node:crypto';
import { dirname, join } from 'path';
import { homedir } from 'os';
import { Logger } from '../utils/Logger.js';
import { writeFileAtomic } from '../utils/atomicWrite.js';
import { quarantineCorruptFile, withFileLock } from '../utils/fileLock.js';
import { safeJsonParse, ArchiveDataSchema } from '../security/JsonSchemas.js';
import { isCreativeLabelAdmitted, type CreativeLabelAdmission, type CreativeLabelUse } from './CreativeLabelAdmission.js';
export interface ArchiveQueryOptions { limit?: number; minQuality?: number; since?: string; sortBy?: 'quality' | 'recent'; }
export interface ArchiveEntry {
  id: string;
  domain: string;
  prompt: string;
  output: string;
  qualityScore: number;
  metadata: Record<string, unknown>;
  createdAt: string;
  usedCount?: number;
  userRating?: number;
  confidence?: number;
  failureClass?: string;
  creativeLabel?: CreativeLabelAdmission;
}
interface ArchiveData { archives: Record<string, ArchiveEntry[]>; lastUpdated: string; }
export interface QualityArchiveConfig { path?: string; minQuality?: number; maxExamplesPerDomain?: number; }
function clonePlainValue(value: unknown): unknown {
  if (value === null || typeof value !== 'object') return value;
  if (Array.isArray(value)) {
    const out = new Array<unknown>(value.length);
    for (let i = 0; i < value.length; i += 1) out[i] = clonePlainValue(value[i]);
    return out;
  }
  if (value instanceof Date) return new Date(value.getTime());
  const src = value as Record<string, unknown>;
  const out: Record<string, unknown> = {};
  for (const key in src) {
    if (Object.prototype.hasOwnProperty.call(src, key)) { out[key] = clonePlainValue(src[key]); }
  }
  return out;
}
function cloneArchiveEntry(entry: ArchiveEntry): ArchiveEntry {
  return {
    ...entry,
    metadata: clonePlainValue(entry.metadata) as Record<string, unknown>,
    ...(entry.creativeLabel ? { creativeLabel: { ...entry.creativeLabel, allowedUses: [...entry.creativeLabel.allowedUses], }, } : {}),
  };
}
export class QualityArchive {
  private path: string;
  private maxExamplesPerDomain: number;
  private cache: Map<string, ArchiveEntry[]>;
  private queryCache = new Map<string, ArchiveEntry[]>();
  static readonly DEFAULT_MIN_QUALITY = 0.65;
  static readonly DEFAULT_MAX_EXAMPLES = 20;
  static readonly DEFAULT_PATH = join(homedir(), '.sinter', 'archive', 'quality_archive.json');
  constructor(config: QualityArchiveConfig = {}) {
    this.path = config.path ?? QualityArchive.DEFAULT_PATH;
    this.maxExamplesPerDomain = config.maxExamplesPerDomain ?? QualityArchive.DEFAULT_MAX_EXAMPLES;
    this.cache = QualityArchive.emptyCache();
  }
  private static emptyCache(): Map<string, ArchiveEntry[]> { return new Map([['p5', []], ['glsl', []], ['three', []], ['music', []]]); }
  private recoveryRequired = false;
  async load(holdsLock = false): Promise<void> {
    this.recoveryRequired = false;
    this.queryCache.clear();
    try {
      const data = await fs.readFile(this.path, 'utf-8');
      const archiveData = safeJsonParse(data, ArchiveDataSchema, 'QualityArchive');
      if (!archiveData) {
        const quarantineUnderLock = async (): Promise<void> => {
          let latestRaw: string;
          try {
            latestRaw = await fs.readFile(this.path, 'utf-8');
          } catch (readErr) {
            if ((readErr as NodeJS.ErrnoException).code === 'ENOENT') {
              this.cache = QualityArchive.emptyCache();
              return;
            }
            this.recoveryRequired = true;
            Logger.error('QualityArchive', `Archive unreadable during quarantine, refusing writes: ${(readErr as Error).message}`);
            return;
          }
          const reparsed = safeJsonParse(latestRaw, ArchiveDataSchema, 'QualityArchive');
          if (reparsed) {
            const cache = QualityArchive.emptyCache();
            for (const [domain, entries] of Object.entries(reparsed.archives)) { cache.set(domain, entries); }
            this.cache = cache;
            return;
          }
          this.cache = QualityArchive.emptyCache();
          try {
            const quarantinePath = await quarantineCorruptFile(this.path, '-');
            Logger.error(
              'QualityArchive',
              `Archive failed schema validation — original preserved at ${quarantinePath}, starting fresh`
            );
          } catch (renameError) {
            this.recoveryRequired = true;
            Logger.error(
              'QualityArchive',
              `Archive failed schema validation and quarantine rename failed (${(renameError as Error).message}) — refusing writes until recovery succeeds`
            );
          }
        };
        if (holdsLock) await quarantineUnderLock();
        else await withFileLock(`${this.path}.lock`, quarantineUnderLock);
        return;
      }
      const cache = QualityArchive.emptyCache();
      for (const [domain, entries] of Object.entries(archiveData.archives)) { cache.set(domain, entries); }
      this.cache = cache;
      const total = Array.from(this.cache.values()).reduce((sum, arr) => sum + arr.length, 0);
      Logger.info('QualityArchive', `Loaded ${total} archived outputs from ${this.path}`);
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === 'ENOENT') {
        this.cache = QualityArchive.emptyCache();
        Logger.info('QualityArchive', 'Archive file not found, starting fresh');
      } else {
        this.recoveryRequired = true;
        Logger.error('QualityArchive', `Archive file corrupted or unreadable, refusing writes: ${(error as Error).message}`);
      }
    }
  }
  async save(): Promise<void> { await this.update(() => true); }
  private async update<T>(change: () => T | false): Promise<T | false> {
    if (this.recoveryRequired) throw new Error('ARCHIVE_RECOVERY_REQUIRED');
    try {
      await fs.mkdir(dirname(this.path), { recursive: true });
      return await withFileLock(`${this.path}.lock`, async () => {
        await this.load(true);
        if (this.recoveryRequired) throw new Error('ARCHIVE_RECOVERY_REQUIRED');
        const result = change();
        if (result === false) return false;
        this.queryCache.clear();
        const data: ArchiveData = { archives: Object.fromEntries(this.cache), lastUpdated: new Date().toISOString(), };
        await writeFileAtomic(this.path, JSON.stringify(data, null, 2));
        return result;
      });
    } catch (error) {
      Logger.error('QualityArchive', `Error saving archive: ${(error as Error).message}`);
      throw error;
    }
  }
  static isHonestEntry(entry: Pick<ArchiveEntry, 'creativeLabel'>): boolean { return isCreativeLabelAdmitted(entry.creativeLabel, 'few-shot'); }
  static isTeachingEligible(entry: Pick<ArchiveEntry, 'output' | 'creativeLabel'>, use: CreativeLabelUse): boolean {
    return isCreativeLabelAdmitted(entry.creativeLabel, use)
      && entry.creativeLabel!.artifactDigest === createHash('sha256').update(entry.output).digest('hex');
  }
  async add(entry: ArchiveEntry): Promise<void> { await this.update(() => this.applyAdd(entry)); }
  private applyAdd(entry: ArchiveEntry): true {
    if (!Number.isFinite(entry.qualityScore)) {
      throw new Error(`Invalid non-finite qualityScore for archive entry "${entry.id}"`);
    }
    const domain = entry.domain;
    if (!this.cache.has(domain)) { this.cache.set(domain, []); }
    const entries = this.cache.get(domain)!.filter((existing) => existing.id !== entry.id);
    entries.push(entry);
    entries.sort((a, b) => b.qualityScore - a.qualityScore);
    const trimmed = entries.slice(0, this.maxExamplesPerDomain);
    this.cache.set(domain, trimmed);
    return true;
  }
  async rescoreEntry(itemId: string, freshScore: number, provenance: string): Promise<boolean> {
    if (!Number.isFinite(freshScore)) {
      throw new Error(`Invalid non-finite rescore value for archive entry "${itemId}"`);
    }
    return (await this.update(() => this.applyRescore(itemId, freshScore, provenance))) === true;
  }
  private applyRescore(itemId: string, freshScore: number, provenance: string): true | false {
    if (!Number.isFinite(freshScore)) {
      throw new Error(`Invalid non-finite rescore value for archive entry "${itemId}"`);
    }
    const clamped = Math.max(0, Math.min(1, freshScore));
    for (const [domain, entries] of this.cache.entries()) {
      const entry = entries.find((e) => e.id === itemId);
      if (!entry) continue;
      entry.metadata = { ...entry.metadata, rescore: { priorScore: entry.qualityScore, rescoredAt: new Date().toISOString(), provenance, }, };
      entry.qualityScore = clamped;
      entries.sort((a, b) => b.qualityScore - a.qualityScore);
      this.cache.set(domain, entries);
      return true;
    }
    return false;
  }
  query(domain: string, options: ArchiveQueryOptions = {}): ArchiveEntry[] {
    const sortBy = options.sortBy ?? 'quality';
    const key = `${domain}\0${sortBy}\0${options.minQuality ?? ''}\0${options.since ?? ''}\0${options.limit ?? ''}`;
    let cached = this.queryCache.get(key);
    if (!cached) {
      let entries = [...(this.cache.get(domain) ?? [])];
      if (options.minQuality !== undefined) {
        const floor = options.minQuality;
        entries = entries.filter(e => e.qualityScore >= floor);
      }
      if (options.since !== undefined) {
        const sinceMs = new Date(options.since).getTime();
        if (Number.isNaN(sinceMs)) {
          throw new RangeError(`Invalid since timestamp: "${options.since}"`);
        }
        entries = entries.filter(e => new Date(e.createdAt).getTime() >= sinceMs);
      }
      if (sortBy === 'quality') { entries.sort((a, b) => b.qualityScore - a.qualityScore); } else if (sortBy === 'recent') { entries.sort((a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime()); }
      if (options.limit !== undefined) { entries = entries.slice(0, options.limit); }
      cached = entries.map(cloneArchiveEntry);
      this.queryCache.set(key, cached);
    }
    const out = new Array<ArchiveEntry>(cached.length);
    for (let i = 0; i < cached.length; i += 1) { out[i] = cloneArchiveEntry(cached[i]); }
    return out;
  }
  queryTeaching(domain: string, use: CreativeLabelUse, options: ArchiveQueryOptions = {}): ArchiveEntry[] {
    const eligible = this.query(domain, { ...options, limit: undefined }) .filter(entry => QualityArchive.isTeachingEligible(entry, use));
    return options.limit !== undefined ? eligible.slice(0, options.limit) : eligible;
  }
  search(query: string, domain?: string, limit = 10): ArchiveEntry[] {
    const queryLower = query.toLowerCase();
    const results: ArchiveEntry[] = [];
    const domainsToSearch = domain ? [domain] : Array.from(this.cache.keys());
    for (const d of domainsToSearch) {
      const entries = this.cache.get(d) ?? [];
      for (const entry of entries) {
        if (
          entry.prompt.toLowerCase().includes(queryLower) || entry.output.toLowerCase().includes(queryLower)
        ) { results.push(entry); }
      }
    }
    results.sort((a, b) => b.qualityScore - a.qualityScore);
    return results.slice(0, limit);
  }
  async recordUsage(itemId: string): Promise<void> {
    await this.update(() => { const entry = this.findCached(itemId); if (!entry) return false; entry.usedCount = (entry.usedCount ?? 0) + 1; return true; });
  }
  private findCached(itemId: string): ArchiveEntry | undefined {
    for (const entries of this.cache.values()) {
      const entry = entries.find(e => e.id === itemId);
      if (entry) return entry;
    }
    return undefined;
  }
  async addUserRating(itemId: string, rating: number): Promise<void> { await this.update(() => { const entry = this.findCached(itemId); if (!entry) return false; entry.userRating = rating; return true; }); }
  getStats(): { totalOutputs: number; byDomain: Record<string, number>; avgQuality: Record<string, number>; } {
    const byDomain: Record<string, number> = {};
    const avgQuality: Record<string, number> = {};
    let total = 0;
    for (const [domain, entries] of this.cache) {
      const count = entries.length;
      byDomain[domain] = count;
      total += count;
      if (count > 0) {
        const sumQuality = entries.reduce((sum, e) => sum + e.qualityScore, 0);
        avgQuality[domain] = sumQuality / count;
      } else { avgQuality[domain] = 0; }
    }
    return { totalOutputs: total, byDomain, avgQuality };
  }
  exportForFinetuning(
    domain?: string, minQuality = 0.75
  ): Array<{ prompt: string; completion: string; domain: string; qualityScore: number; metadata: Record<string, unknown>; }> {
    const trainingData: Array<{ prompt: string; completion: string; domain: string; qualityScore: number; metadata: Record<string, unknown>; }> = [];
    const domainsToExport = domain ? [domain] : Array.from(this.cache.keys());
    for (const d of domainsToExport) {
      const entries = this.cache.get(d) ?? [];
      for (const entry of entries) {
        if (entry.qualityScore >= minQuality && QualityArchive.isTeachingEligible(entry, 'evaluator-training')) {
          trainingData.push({ prompt: entry.prompt, completion: entry.output, domain: entry.domain, qualityScore: entry.qualityScore, metadata: entry.metadata, });
        }
      }
    }
    return trainingData;
  }
  async clear(): Promise<void> { await this.update(() => { for (const domain of this.cache.keys()) { this.cache.set(domain, []); } return true; }); }
  getAll(domain: string): ArchiveEntry[] { return (this.cache.get(domain) ?? []).map(entry => structuredClone(entry)); }
  getById(itemId: string): ArchiveEntry | undefined {
    for (const entries of this.cache.values()) {
      const entry = entries.find(e => e.id === itemId);
      if (entry) { return structuredClone(entry); }
    }
    return undefined;
  }
}
