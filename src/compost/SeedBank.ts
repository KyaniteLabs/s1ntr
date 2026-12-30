import fs from 'node:fs/promises';
import path from 'node:path';
import type { CompostConfig, Seed, SeedReuseStage } from './types.js';
import { safeJsonParse, SeedSchema } from '../security/JsonSchemas.js';
import { Logger } from '../utils/Logger.js';
import { EmbeddingService, type EmbeddingResult, } from '../embeddings/EmbeddingService.js';
import { cosineSimilarity } from '../utils/vectors.js';
import { normalizeCompostProvenance } from './CompostProvenance.js';
import { writeFileAtomic } from '../utils/atomicWrite.js';
import { AsyncLock } from '../utils/AsyncLock.js';
import { withFileLock } from '../utils/fileLock.js';
export interface EmbeddedSeed extends Seed { embedding?: number[]; embeddingModel?: string; embeddedAt?: string; }
export class SeedBank {
  private seedDir: string;
  private retentionDays: number;
  private seedsPath: string;
  private latestDir: string;
  private seeds: EmbeddedSeed[] = [];
  private loading: Promise<void> | null = null;
  private readonly writeLock = new AsyncLock();
  private embeddingService: EmbeddingService | null = null;
  private embeddingEnabled = false;
  constructor(
    config: CompostConfig, embeddingService?: EmbeddingService
  ) {
    this.seedDir = config.seedDir;
    this.retentionDays = config.nuggetRetentionDays;
    this.seedsPath = path.join(this.seedDir, 'seeds.json');
    this.latestDir = path.join(this.seedDir, 'latest');
    if (embeddingService) {
      this.embeddingService = embeddingService;
      this.embeddingEnabled = true;
    }
  }
  setEmbeddingService(service: EmbeddingService): void {
    this.embeddingService = service;
    this.embeddingEnabled = true;
  }
  isEmbeddingEnabled(): boolean { return this.embeddingEnabled && this.embeddingService !== null; }
  private async ensureLoaded(refresh = false): Promise<void> {
    if (!this.loading) {
      this.loading = this.load();
    }
    await this.loading;
    if (refresh) {
      this.seeds = await this.readSeedsStrict();
    }
  }
  private async load(): Promise<void> {
    await fs.mkdir(this.latestDir, { recursive: true });
    try {
      const raw = await fs.readFile(this.seedsPath, 'utf-8');
      const parsed = safeJsonParse(raw, SeedSchema.array(), 'SeedBank');
      if (parsed === null) {
        throw new Error(`Seed file corrupted or invalid schema: ${this.seedsPath}`);
      }
      this.seeds = parsed;
    } catch (err: unknown) {
      const code = err instanceof Error ? (err as NodeJS.ErrnoException).code : undefined;
      if (code === 'ENOENT') {
        Logger.debug('SeedBank', 'No saved seeds found, starting empty');
        this.seeds = [];
        return;
      }
      this.loading = null;
      Logger.error('SeedBank', 'Seed file corrupted or unreadable:', err instanceof Error ? err.message : err);
      throw err;
    }
  }
  private async readSeedsStrict(): Promise<EmbeddedSeed[]> {
    try {
      const raw = await fs.readFile(this.seedsPath, 'utf-8');
      const parsed = safeJsonParse(raw, SeedSchema.array(), 'SeedBank');
      if (parsed === null) {
        throw new Error(`Seed file corrupted or invalid schema: ${this.seedsPath}`);
      }
      return parsed;
    } catch (err: unknown) {
      if (err instanceof Error && (err as NodeJS.ErrnoException).code === 'ENOENT') return [];
      throw err;
    }
  }
  private async withWriteLock<T>(fn: () => Promise<T>): Promise<T> {
    return this.writeLock.acquire(async () => {
      await fs.mkdir(this.seedDir, { recursive: true });
      return withFileLock(`${this.seedsPath}.lock`, async () => {
        const disk = await this.readSeedsStrict();
        this.seeds = disk;
        return fn();
      });
    });
  }
  private async save(): Promise<void> {
    try {
      await fs.mkdir(this.seedDir, { recursive: true });
      await writeFileAtomic(this.seedsPath, JSON.stringify(this.seeds, null, 2));
    } catch (error) {
      const message = error instanceof Error ? error.message : 'Unknown error';
      throw new Error(`Failed to save seeds: ${message}`);
    }
  }
  async add(seed: EmbeddedSeed): Promise<void> {
    await this.ensureLoaded();
    seed.provenance ??= normalizeCompostProvenance(seed);
    if (this.embeddingEnabled && this.embeddingService) {
      try {
        const embedding = await this.embed(seed.content);
        // eslint-disable-next-line require-atomic-updates -- seed is the caller's single-use argument; this call is the only writer of its embedding fields
        seed.embedding = embedding.vector;
        // eslint-disable-next-line require-atomic-updates -- seed is the caller's single-use argument; this call is the only writer of its embedding fields
        seed.embeddingModel = embedding.model;
        // eslint-disable-next-line require-atomic-updates -- seed is the caller's single-use argument; this call is the only writer of its embedding fields
        seed.embeddedAt = new Date().toISOString();
      } catch (error) { Logger.warn( 'SeedBank', 'Failed to generate embedding for seed:', error ); }
    }
    const safeName = seed.id.replace(/[^a-zA-Z0-9-_]/g, '_');
    const mdContent = `# ${seed.id}\n\n**Score:** ${seed.score}\n\n${seed.content}\n\n---\n\nSources: ${seed.source.domains.join(', ')}\nCollision: ${seed.source.collisionType}\nPromoted: ${seed.promotedAt}\n`;
    await this.withWriteLock(async () => {
      const prevSeeds = structuredClone(this.seeds);
      const existingIdx = this.seeds.findIndex((s) => s.id === seed.id);
      if (existingIdx >= 0) this.seeds[existingIdx] = seed;
      else this.seeds.push(seed);
      try {
        await this.save();
      } catch (err) {
        this.seeds = prevSeeds;
        throw err;
      }
      await fs.mkdir(this.latestDir, { recursive: true });
      await writeFileAtomic(path.join(this.latestDir, `${safeName}.md`), mdContent);
    });
  }
  async getAll(): Promise<EmbeddedSeed[]> {
    await this.ensureLoaded(true);
    return [...this.seeds].sort((a, b) => b.score - a.score);
  }
  async getTop(n: number): Promise<EmbeddedSeed[]> {
    const all = await this.getAll();
    return all.slice(0, n);
  }
  async getByDomain(domain: string): Promise<EmbeddedSeed[]> {
    await this.ensureLoaded(true);
    return this.seeds.filter((s) => s.source.domains.includes(domain));
  }
  async markUsed(
    seedId: string, functionName: string
  ): Promise<void> {
    await this.ensureLoaded();
    await this.withWriteLock(async () => {
      const seed = this.seeds.find((s) => s.id === seedId);
      if (!seed) return;
      seed.useCount++;
      seed.lastUsedAt = new Date().toISOString();
      if (!seed.usedBy.includes(functionName)) { seed.usedBy.push(functionName); }
      await this.save();
    });
  }
  async recordReuse(seedIds: readonly string[], stage: SeedReuseStage, attributionId: string): Promise<number> {
    if (!attributionId) throw new Error('SEED_REUSE_ATTRIBUTION_REQUIRED');
    await this.ensureLoaded();
    return this.withWriteLock(async () => {
      const key = `${stage}:${attributionId}`;
      let counted = 0;
      const now = new Date().toISOString();
      for (const id of new Set(seedIds)) {
        const seed = this.seeds.find((s) => s.id === id);
        if (!seed) continue;
        seed.reuse ??= { retrieved: 0, injected: 0, helpful: 0, harmful: 0, attributions: [] };
        if (seed.reuse.attributions.includes(key)) continue;
        seed.reuse.attributions.push(key);
        if (seed.reuse.attributions.length > 200) { seed.reuse.attributions = seed.reuse.attributions.slice(-200); }
        seed.reuse[stage]++;
        if (stage === 'injected') seed.lastUsedAt = now;
        counted++;
      }
      if (counted > 0) await this.save();
      return counted;
    });
  }
  async reuseMetrics(): Promise<{ available: number; retrieved: number; injected: number; injectionRate: number; helpful: number; harmful: number; verifiedHelpfulRate: number | null }> {
    await this.ensureLoaded(true);
    const available = this.seeds.length;
    const sum = (k: SeedReuseStage) => this.seeds.filter(s => (s.reuse?.[k] ?? 0) > 0).length;
    const helpful = this.seeds.reduce((n, s) => n + (s.reuse?.helpful ?? 0), 0);
    const harmful = this.seeds.reduce((n, s) => n + (s.reuse?.harmful ?? 0), 0);
    const injected = sum('injected');
    return {
      available, retrieved: sum('retrieved'), injected,
      injectionRate: available === 0 ? 0 : injected / available,
      helpful, harmful,
      verifiedHelpfulRate: helpful + harmful === 0 ? null : helpful / (helpful + harmful),
    };
  }
  async pruneOld(retentionDays?: number): Promise<void> {
    await this.ensureLoaded(true);
    const days = retentionDays ?? this.retentionDays;
    const cutoff = new Date();
    cutoff.setDate(cutoff.getDate() - days);
    await this.withWriteLock(async () => {
      const prevSeeds = structuredClone(this.seeds);
      const removed: EmbeddedSeed[] = [];
      this.seeds = this.seeds.filter((s) => {
        const lastActivity = Math.max(new Date(s.promotedAt).getTime(), s.lastUsedAt ? new Date(s.lastUsedAt).getTime() : Number.NEGATIVE_INFINITY,);
        const keep = Number.isNaN(lastActivity) || lastActivity >= cutoff.getTime();
        if (!keep) removed.push(s);
        return keep;
      });
      if (this.seeds.length !== prevSeeds.length) {
        try {
          await this.save();
        } catch (err) {
          this.seeds = prevSeeds;
          throw err;
        }
        for (const s of removed) {
          const safeName = s.id.replace(/[^a-zA-Z0-9-_]/g, '_');
          await fs.unlink(path.join(this.latestDir, `${safeName}.md`)).catch(() => undefined);
        }
      }
    });
  }
  async count(): Promise<number> {
    await this.ensureLoaded(true);
    return this.seeds.length;
  }
  async getRandomSeed(): Promise<EmbeddedSeed | undefined> {
    await this.ensureLoaded(true);
    if (this.seeds.length === 0) return undefined;
    const idx = Math.floor(Math.random() * this.seeds.length);
    return this.seeds[idx];
  }
  async getRandomContent(): Promise<string | undefined> {
    const seed = await this.getRandomSeed();
    return seed?.content;
  }
  async embed(text: string): Promise<EmbeddingResult> {
    if (!this.embeddingService) { throw new Error( 'Embedding service not configured. ' + 'Call setEmbeddingService() first.' ); }
    return this.embeddingService.embed(text);
  }
  async retrieveRelevantSeeds(
    prompt: string, topK: number
  ): Promise<EmbeddedSeed[]> {
    await this.ensureLoaded(true);
    if (this.seeds.length === 0) return [];
    if (this.embeddingEnabled && this.embeddingService) { return this.retrieveSemanticSeeds(prompt, topK); }
    return this.retrieveKeywordSeeds(prompt, topK);
  }
  private async retrieveSemanticSeeds(
    prompt: string, topK: number
  ): Promise<EmbeddedSeed[]> {
    if (!this.embeddingService) { throw new Error('Embedding service not available'); }
    const promptEmbedding = await this.embed(prompt);
    const scored = this.seeds.map((seed) => {
      if (seed.embedding && seed.embedding.length > 0) {
        const similarity = cosineSimilarity(promptEmbedding.vector, seed.embedding);
        return { seed, score: similarity };
      } else {
        const keywordScore = this.calculateKeywordScore(prompt, seed.content);
        return { seed, score: keywordScore * 0.5 };
      }
    });
    return scored .sort((a, b) => b.score - a.score) .slice(0, topK) .map((s) => s.seed);
  }
  private async retrieveKeywordSeeds(
    prompt: string, topK: number
  ): Promise<EmbeddedSeed[]> {
    const promptWords = this.extractKeywords(prompt);
    if (promptWords.length === 0) { return this.getTop(topK); }
    const scored = this.seeds.map((seed) => { const score = this.calculateKeywordScore(prompt, seed.content); return { seed, score }; });
    return scored .sort((a, b) => b.score - a.score) .slice(0, topK) .map((s) => s.seed);
  }
  private calculateKeywordScore(
    prompt: string, content: string
  ): number {
    const promptWords = this.extractKeywords(prompt);
    const seedWords = this.extractKeywords(content);
    if (promptWords.length === 0 || seedWords.length === 0) { return 0; }
    let overlap = 0;
    for (const word of promptWords) {
      if (seedWords.includes(word)) overlap++;
    }
    return overlap / Math.max(promptWords.length, seedWords.length);
  }
  private extractKeywords(text: string): string[] {
    const stopWords = new Set([
      'a',
      'an',
      'the',
      'is',
      'are',
      'was',
      'were',
      'be',
      'been',
      'being',
      'have',
      'has',
      'had',
      'do',
      'does',
      'did',
      'will',
      'would',
      'could',
      'should',
      'may',
      'might',
      'must',
      'shall',
      'can',
      'need',
      'dare',
      'ought',
      'used',
      'to',
      'of',
      'in',
      'for',
      'on',
      'with',
      'at',
      'by',
      'from',
      'as',
      'into',
      'through',
      'during',
      'before',
      'after',
      'above',
      'below',
      'between',
      'under',
      'again',
      'further',
      'then',
      'once',
      'here',
      'there',
      'when',
      'where',
      'why',
      'how',
      'all',
      'each',
      'few',
      'more',
      'most',
      'other',
      'some',
      'such',
      'no',
      'nor',
      'not',
      'only',
      'own',
      'same',
      'so',
      'than',
      'too',
      'very',
      'just',
      'and',
      'but',
      'if',
      'or',
      'because',
      'until',
      'while',
      'this',
      'that',
      'these',
      'those',
      'i',
      'me',
      'my',
      'myself',
      'we',
      'our',
      'ours',
      'ourselves',
      'you',
      'your',
      'yours',
      'yourself',
      'yourselves',
      'he',
      'him',
      'his',
      'himself',
      'she',
      'her',
      'hers',
      'herself',
      'it',
      'its',
      'itself',
      'they',
      'them',
      'their',
      'theirs',
      'themselves',
      'what',
      'which',
      'who',
      'whom',
      'create',
      'make',
      'generate',
      'build',
      'using',
      'use',
      'using',
      'based',
      'following',
    ]);
    return text .toLowerCase()
      .replace(/[^a-z0-9\s]/g, ' ')
      .split(/\s+/)
      .filter((word) => word.length > 2 && !stopWords.has(word));
  }
  async updateMissingEmbeddings(): Promise<number> {
    if (!this.embeddingEnabled || !this.embeddingService) { throw new Error('Embedding service not configured'); }
    await this.ensureLoaded(true);
    const pendingEmbeddings = new Map<string, { content: string; embedding: number[]; model: string; embeddedAt: string }>();
    for (const seed of this.seeds) {
      if (!seed.embedding || seed.embedding.length === 0) {
        try {
          const embedding = await this.embed(seed.content);
          pendingEmbeddings.set(seed.id, {
            content: seed.content,
            embedding: embedding.vector,
            model: embedding.model,
            embeddedAt: new Date().toISOString(),
          });
        } catch (error) {
          Logger.warn(
            'SeedBank',
            `Failed to embed seed ${seed.id}:`,
            error
          );
        }
      }
    }
    if (pendingEmbeddings.size === 0) return 0;
    return this.withWriteLock(async () => {
      const prevSeeds = structuredClone(this.seeds);
      let updatedCount = 0;
      for (const seed of this.seeds) {
        const entry = pendingEmbeddings.get(seed.id);
        if (!entry || (seed.embedding && seed.embedding.length > 0)) continue;
        if (seed.content === entry.content) {
          seed.embedding = entry.embedding;
          seed.embeddingModel = entry.model;
          seed.embeddedAt = entry.embeddedAt;
          updatedCount++;
        } else {
          try {
            const refreshed = await this.embed(seed.content);
            seed.embedding = refreshed.vector;
            seed.embeddingModel = refreshed.model;
            seed.embeddedAt = new Date().toISOString();
            updatedCount++;
          } catch (error) {
            Logger.warn('SeedBank', `Failed to re-embed updated seed ${seed.id}:`, error);
          }
        }
      }
      if (updatedCount > 0) {
        try {
          await this.save();
        } catch (err) {
          this.seeds = prevSeeds;
          throw err;
        }
      }
      return updatedCount;
    });
  }
  async findSimilarByEmbedding(
    queryEmbedding: number[], topK: number
  ): Promise<EmbeddedSeed[]> {
    await this.ensureLoaded(true);
    const scored = this.seeds .filter((s) => s.embedding && s.embedding.length > 0) .map((seed) => ({ seed, similarity: cosineSimilarity(queryEmbedding, seed.embedding!), }));
    return scored .sort((a, b) => b.similarity - a.similarity) .slice(0, topK) .map((s) => s.seed);
  }
}
