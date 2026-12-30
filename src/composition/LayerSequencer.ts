import type { TierBasedGenerator } from '../generators/TierBasedGenerator.js';
import { DomainType, Layer } from './types.js';
export class AbortError extends Error {
  constructor(message = 'Generation aborted') {
    super(message);
    this.name = 'AbortError';
  }
}
export interface GovernedLayerRequest {
  readonly domain: DomainType;
  readonly prompt: string;
  readonly index: number;
  readonly context: readonly Layer[];
  readonly signal?: AbortSignal;
}
export type GovernedLayerGenerator = (request: GovernedLayerRequest) => Promise<Layer>;
export interface LayerSequencerOptions {
  generators: Map<DomainType, TierBasedGenerator>;
  layerPrompts?: readonly string[];
  generate?: GovernedLayerGenerator;
  passContext?: boolean;
  onProgress?: (completed: number, total: number) => void;
  continueOnError: boolean;
  rollbackOnError: boolean;
  optimizeOrder: boolean;
  signal?: AbortSignal;
}
export interface SequencerResult { layers: Layer[]; errors: Array<{ domain: DomainType; error: Error; index?: number }>; generationOrder?: number[]; }
interface ParallelTask { domain: DomainType; prompt: string; }
const DOMAIN_CATEGORIES: Record<string, number> = { p5: 1, three: 1, shader: 1, ascii: 1, tone: 2, strudel: 2, hydra: 3, revideo: 3, html: 4, textgen: 4, kinetic: 4, glsl: 1, nbe: 1, svg: 2, custom: 3, freeform: 3, };
export class LayerSequencer {
  private abortController?: AbortController;
  async generateLayers(
    prompt: string, domains: DomainType[], options: Partial<LayerSequencerOptions> = {}
  ): Promise<SequencerResult> {
    const opts = this.normalizeOptions(options);
    const result: SequencerResult = { layers: [], errors: [] };
    if (domains.length === 0) { return result; }
    if (opts.signal?.aborted) {
      result.errors.push({ domain: domains[0], error: new AbortError(), });
      return result;
    }
    const entries = domains.map((domain, index) => ({ domain, index, prompt: opts.layerPrompts?.[index] ?? prompt, }));
    const orderedEntries = opts.optimizeOrder ? [...entries].sort((a, b) => (DOMAIN_CATEGORIES[a.domain] || 99) - (DOMAIN_CATEGORIES[b.domain] || 99)) : entries;
    const orderedDomains = orderedEntries.map((e) => e.domain);
    result.generationOrder = [];
    const context: Layer[] = [];
    for (let i = 0; i < orderedDomains.length; i++) {
      const domain = orderedDomains[i];
      const entry = orderedEntries[i];
      result.generationOrder.push(entry.index);
      if (opts.signal?.aborted) {
        result.errors.push({ domain, error: new AbortError(), });
        if (opts.rollbackOnError) { return { layers: [], errors: result.errors }; }
        if (!opts.continueOnError) { break; }
        continue;
      }
      try {
        let layer: Layer;
        if (opts.generate) {
          const generate = opts.generate;
          const governedPrompt = opts.passContext === false ? entry.prompt : this.enhancePrompt(entry.prompt, context);
          layer = await this.generateWithAbort(() => generate({ domain, prompt: governedPrompt, index: entry.index, context: [...context], signal: opts.signal }), opts.signal);
        } else {
          const generator = opts.generators.get(domain);
          if (!generator) {
            throw new Error(`No generator registered for domain: ${domain}`);
          }
          const enhancedPrompt = opts.passContext === false ? entry.prompt : this.enhancePrompt(entry.prompt, context);
          layer = await this.generateWithAbort(() => generator.generateLayer(enhancedPrompt), opts.signal);
        }
        if (!this.isValidLayer(layer)) {
          throw new Error(`Generator for ${domain} returned invalid layer`);
        }
        result.layers.push(layer);
        context.push(layer);
        opts.onProgress?.(result.layers.length, orderedDomains.length);
      } catch (error) {
        const err = error instanceof Error ? error : new Error(String(error));
        result.errors.push({ domain, error: err, index: entry.index });
        if (opts.rollbackOnError) { return { layers: [], errors: result.errors }; }
        if (!opts.continueOnError) { break; }
      }
    }
    return result;
  }
  async generateParallel(
    tasks: ParallelTask[], options: Partial<LayerSequencerOptions> = {}
  ): Promise<SequencerResult> {
    const opts = this.normalizeOptions(options);
    const result: SequencerResult = { layers: [], errors: [] };
    if (tasks.length === 0) { return result; }
    if (opts.signal?.aborted) { return { layers: [], errors: tasks.map((t) => ({ domain: t.domain, error: new AbortError(), })), }; }
    let completedCount = 0;
    const reportProgress = () => { completedCount++; opts.onProgress?.(completedCount, tasks.length); };
    const promises = tasks.map(async (task) => {
      if (opts.signal?.aborted) { return { success: false as const, domain: task.domain, error: new AbortError(), }; }
      const generator = opts.generators.get(task.domain);
      if (!generator) {
        reportProgress();
        return {
          success: false as const,
          domain: task.domain,
          error: new Error(`No generator registered for domain: ${task.domain}`),
        };
      }
      try {
        const layer = await generator.generateLayer(task.prompt);
        if (!this.isValidLayer(layer)) {
          throw new Error(`Generator for ${task.domain} returned invalid layer`);
        }
        reportProgress();
        return { success: true as const, layer };
      } catch (error) {
        const err = error instanceof Error ? error : new Error(String(error));
        reportProgress();
        return { success: false as const, domain: task.domain, error: err };
      }
    });
    const results = await Promise.all(promises);
    for (const r of results) {
      if (r.success) { result.layers.push(r.layer); } else { result.errors.push({ domain: r.domain as DomainType, error: r.error, }); }
    }
    if (opts.rollbackOnError && result.errors.length > 0) { return { layers: [], errors: result.errors }; }
    return result;
  }
  abort(): void { this.abortController?.abort(); }
  private generateWithAbort<T>(
    fn: () => Promise<T>, signal?: AbortSignal
  ): Promise<T> {
    return new Promise((resolve, reject) => {
      if (signal?.aborted) {
        reject(new AbortError());
        return;
      }
      const abortHandler = () => { reject(new AbortError()); };
      signal?.addEventListener('abort', abortHandler, { once: true });
      fn() .then((result) => { signal?.removeEventListener('abort', abortHandler); resolve(result); })
        .catch((error) => {
          signal?.removeEventListener('abort', abortHandler);
          reject(error);
        });
    });
  }
  private normalizeOptions(
    options: Partial<LayerSequencerOptions>
  ): LayerSequencerOptions {
    return {
      generators: options.generators || new Map(),
      layerPrompts: options.layerPrompts,
      generate: options.generate,
      passContext: options.passContext,
      onProgress: options.onProgress,
      continueOnError: options.continueOnError ?? true,
      rollbackOnError: options.rollbackOnError ?? false,
      optimizeOrder: options.optimizeOrder ?? true,
      signal: options.signal,
    };
  }
  private enhancePrompt(basePrompt: string, contextLayers: Layer[]): string {
    if (contextLayers.length === 0) { return basePrompt; }
    const contextParts: string[] = [];
    for (const layer of contextLayers) {
      const summary = this.summarizeLayer(layer);
      contextParts.push(`[${layer.type}]: ${summary}`);
    }
    return `${basePrompt}

Context from previous layers:
${contextParts.join('\n')}`;
  }
  private summarizeLayer(layer: Layer): string {
    const codeSummary = layer.code .split('\n') .find((line: string) => line.trim().length > 0);
    return codeSummary?.slice(0, 100) || 'No code summary available';
  }
  orderDomains(domains: DomainType[]): DomainType[] { return this.optimizeDomainOrder(domains); }
  private optimizeDomainOrder(domains: DomainType[]): DomainType[] {
    return [...domains].sort((a, b) => { const priorityA = DOMAIN_CATEGORIES[a] || 99; const priorityB = DOMAIN_CATEGORIES[b] || 99; return priorityA - priorityB; });
  }
  private isValidLayer(layer: unknown): layer is Layer {
    if (!layer || typeof layer !== 'object') { return false; }
    const l = layer as Record<string, unknown>;
    return (
      typeof l.id === 'string' && typeof l.type === 'string' && typeof l.code === 'string' && typeof l.config === 'object' && l.config !== null &&
      typeof l.metadata === 'object' &&
      l.metadata !== null &&
      typeof l.enabled === 'boolean' &&
      typeof l.locked === 'boolean'
    );
  }
}
