import { createHash } from 'node:crypto';
import type { FeatureExtractionPipeline } from '@xenova/transformers';
import { Logger } from '../utils/Logger.js';
import { authorizeProviderInvocation, completeProviderInvocation } from '../llm/PreSpendInterlock.js';
export interface EmbeddingConfig {
  localModel?: string;
  openAIApiKey?: string;
  openAIModel?: string;
  maxLength?: number;
  useLocal?: boolean;
  localRevision?: string;
  maxCacheSize?: number;
}
export interface EmbeddingResult { vector: number[]; model: string; dimension: number; cached: boolean; descriptor: EmbeddingDescriptor; }
export interface EmbeddingDescriptor { provider: 'local' | 'openai'; model: string; revision?: string; maxLength: number; inputChars: number; truncated: boolean; }
type TransformersModule = typeof import('@xenova/transformers');
let transformersModulePromise: Promise<TransformersModule> | null = null;
async function loadTransformers(): Promise<TransformersModule> {
  transformersModulePromise ??= import('@xenova/transformers');
  return transformersModulePromise;
}
export class EmbeddingService {
  private config: Required<EmbeddingConfig>;
  private localPipeline: FeatureExtractionPipeline | null = null;
  private cache: Map<string, EmbeddingResult> = new Map();
  private initialized = false;
  private observedDimension: number | undefined;
  private initPromise: Promise<void> | null = null;
  private static readonly DEFAULT_LOCAL_MODEL = 'Xenova/all-MiniLM-L6-v2';
  private static readonly DEFAULT_OPENAI_MODEL = 'text-embedding-ada-002';
  private static readonly DEFAULT_MAX_LENGTH = 512;
  private static readonly DEFAULT_MAX_CACHE_SIZE = 10_000;
  private static readonly KNOWN_DIMENSIONS: Readonly<Record<string, number>> = { 'Xenova/all-MiniLM-L6-v2': 384, 'text-embedding-ada-002': 1536, };
  private static readonly DEFAULT_BATCH_CONCURRENCY = 8;
  constructor(config: EmbeddingConfig = {}) {
    this.config = {
      localModel:
        config.localModel ?? EmbeddingService.DEFAULT_LOCAL_MODEL,
      openAIApiKey: config.openAIApiKey ?? '',
      openAIModel:
        config.openAIModel ?? EmbeddingService.DEFAULT_OPENAI_MODEL,
      maxLength: config.maxLength ?? EmbeddingService.DEFAULT_MAX_LENGTH,
      useLocal: config.useLocal ?? true,
      localRevision: config.localRevision ?? 'main',
      maxCacheSize: Math.max(0, Math.floor(config.maxCacheSize ?? EmbeddingService.DEFAULT_MAX_CACHE_SIZE,)),
    };
  }
  async initialize(): Promise<void> {
    if (this.initialized) return;
    if (this.initPromise) { return this.initPromise; }
    this.initPromise = this.doInitialize();
    return this.initPromise;
  }
  private async doInitialize(): Promise<void> {
    try {
      if (this.config.useLocal) {
        Logger.info(
          'EmbeddingService',
          `Loading local model: ${this.config.localModel}`
        );
        const { pipeline } = await loadTransformers();
        this.localPipeline = await pipeline(
          'feature-extraction',
          this.config.localModel,
          {
            revision: this.config.localRevision,
            quantized: true, // Use quantized model for faster inference
          }
        );
        Logger.info('EmbeddingService', 'Local embedding model loaded successfully');
      }
      this.initialized = true;
    } catch (error) {
      const message = error instanceof Error ? error.message : 'Unknown error';
      Logger.error(
        'EmbeddingService',
        `Failed to initialize local model: ${message}`
      );
      this.initPromise = null;
      throw error;
    }
  }
  async embed(
    text: string, useCache = true
  ): Promise<EmbeddingResult> {
    const cacheKey = this.getCacheKey(text);
    if (useCache) {
      const cached = this.cache.get(cacheKey);
      if (cached) {
        this.cache.delete(cacheKey);
        this.cache.set(cacheKey, cached);
        return { ...cached, cached: true };
      }
    }
    if (!this.initialized) { await this.initialize(); }
    const truncatedText = this.truncateText(text);
    let result: EmbeddingResult;
    if (this.config.useLocal && this.localPipeline) { result = await this.embedLocal(truncatedText); } else if (this.config.openAIApiKey) { result = await this.embedOpenAI(truncatedText); } else { throw new Error( 'No embedding provider available. ' + 'Enable local embeddings or provide OpenAI API key.' ); }
    result.descriptor = Object.freeze({ ...result.descriptor, maxLength: this.config.maxLength, inputChars: text.length, truncated: truncatedText.length < text.length, });
    if (this.observedDimension !== undefined && this.observedDimension !== result.dimension) {
      throw new Error(
        `Embedding dimension drift: expected ${this.observedDimension}, got ${result.dimension}`,
      );
    }
    this.observedDimension = result.dimension;
    if (useCache && this.config.maxCacheSize > 0) {
      this.cache.delete(cacheKey);
      this.cache.set(cacheKey, { ...result, cached: false });
      while (this.cache.size > this.config.maxCacheSize) {
        const oldest = this.cache.keys().next().value;
        if (oldest === undefined) break;
        this.cache.delete(oldest);
      }
    }
    return result;
  }
  async embedBatch(
    texts: string[], concurrency = EmbeddingService.DEFAULT_BATCH_CONCURRENCY,
  ): Promise<EmbeddingResult[]> {
    if (!this.initialized) { await this.initialize(); }
    const batchSize = Math.max(1, concurrency);
    const results: EmbeddingResult[] = new Array(texts.length);
    for (let start = 0; start < texts.length; start += batchSize) {
      const chunk = texts.slice(start, start + batchSize);
      const chunkResults = await Promise.all(chunk.map((text) => this.embed(text)),);
      for (let i = 0; i < chunkResults.length; i++) { results[start + i] = chunkResults[i]; }
    }
    return results;
  }
  private async embedLocal(text: string): Promise<EmbeddingResult> {
    if (!this.localPipeline) { throw new Error('Local pipeline not initialized'); }
    const output = await this.localPipeline(text, { pooling: 'mean', normalize: true, });
    const vector = Array.from(output.data as Float32Array).map((v) => Number(v));
    return {
      vector,
      model: this.config.localModel,
      dimension: vector.length,
      cached: false,
      descriptor: { provider: 'local', model: this.config.localModel, revision: this.config.localRevision, maxLength: this.config.maxLength, inputChars: text.length, truncated: false, },
    };
  }
  private async embedOpenAI(text: string): Promise<EmbeddingResult> {
    const callId = authorizeProviderInvocation({ provider: 'openai', model: this.config.openAIModel, request: { systemPrompt: 'Generate a text embedding.', userPrompt: text }, });
    try {
      const response = await fetch('https://api.openai.com/v1/embeddings', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${this.config.openAIApiKey}`,
        },
        body: JSON.stringify({ input: text, model: this.config.openAIModel, }),
        signal: AbortSignal.timeout(30_000),
      });
      if (!response.ok) {
        const error = await response.text();
        completeProviderInvocation(callId, 'error');
        throw new Error(`OpenAI API error: ${error}`);
      }
      const data = await response.json();
      const vector = data.data[0].embedding as number[];
      completeProviderInvocation(callId, 'success', { inputTokens: Number(data.usage?.prompt_tokens ?? 0), outputTokens: 0, });
      return {
        vector, model: this.config.openAIModel, dimension: vector.length, cached: false,
        descriptor: { provider: 'openai', model: this.config.openAIModel, maxLength: this.config.maxLength, inputChars: text.length, truncated: false, },
      };
    } catch (error) {
      const pending = callId;
      try { completeProviderInvocation(pending, 'error'); } catch { /* already completed */ }
      throw error;
    }
  }
  private truncateText(text: string): string {
    if (text.length <= this.config.maxLength) { return text; }
    return text.slice(0, this.config.maxLength);
  }
  private getCacheKey(text: string): string {
    const identity = this.config.useLocal
      ? { provider: 'local', model: this.config.localModel, revision: this.config.localRevision }
      : { provider: 'openai', model: this.config.openAIModel };
    return createHash('sha256') .update(JSON.stringify({ ...identity, maxLength: this.config.maxLength, text })) .digest('hex');
  }
  getDimension(): number {
    if (this.observedDimension !== undefined) return this.observedDimension;
    const model = this.config.useLocal ? this.config.localModel : this.config.openAIModel;
    const known = EmbeddingService.KNOWN_DIMENSIONS[model];
    if (known === undefined) {
      throw new Error(`Embedding dimension for model '${model}' is unknown until an embedding is produced`);
    }
    return known;
  }
  clearCache(): void { this.cache.clear(); }
  getCacheStats(): { size: number; maxSize: number } { return { size: this.cache.size, maxSize: this.config.maxCacheSize, }; }
}
let globalEmbeddingService: EmbeddingService | null = null;
export function getGlobalEmbeddingService(
  config?: EmbeddingConfig
): EmbeddingService {
  if (!globalEmbeddingService) { globalEmbeddingService = new EmbeddingService(config); }
  return globalEmbeddingService;
}
export function resetGlobalEmbeddingService(): void { globalEmbeddingService = null; }
