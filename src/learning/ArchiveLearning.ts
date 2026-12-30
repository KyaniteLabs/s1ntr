import { QualityArchive } from './QualityArchive.js';
import { createHash } from 'crypto';
import { Logger } from '../utils/Logger.js';
import type { CreativeFragment } from '../core/types.js';
import type { MinedFragment } from '../swarm/types.js';
import type { CreativeLabelAdmission } from './CreativeLabelAdmission.js';
export interface ArchiveConfig { minQuality?: number; maxExamplesPerDomain?: number; archivePath?: string; useExamples?: boolean; examplesPerGeneration?: number; }
export interface ArchivedItem {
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
  fragment?: MinedFragment;
}
export class ArchiveLearning {
  private archive: QualityArchive;
  private config: Required<ArchiveConfig>;
  static readonly DEFAULT_MIN_QUALITY = 0.65;
  static readonly DEFAULT_MAX_EXAMPLES = 20;
  constructor(config: ArchiveConfig = {}) {
    this.config = {
      minQuality: config.minQuality ?? ArchiveLearning.DEFAULT_MIN_QUALITY,
      maxExamplesPerDomain: config.maxExamplesPerDomain ?? ArchiveLearning.DEFAULT_MAX_EXAMPLES,
      archivePath: config.archivePath ?? QualityArchive.DEFAULT_PATH,
      useExamples: config.useExamples ?? true,
      examplesPerGeneration: config.examplesPerGeneration ?? 3,
    };
    this.archive = new QualityArchive({ path: this.config.archivePath, minQuality: this.config.minQuality, maxExamplesPerDomain: this.config.maxExamplesPerDomain, });
  }
  async load(): Promise<void> { await this.archive.load(); }
  async addOutput(
    prompt: string, output: string, domain: string, qualityScore: number, metadata?: Record<string, unknown>
  ) {
    if (!Number.isFinite(qualityScore) || qualityScore < this.config.minQuality) { return null; }
    const hash = createHash('md5').update(output).digest('hex').substring(0, 8);
    const id = `${domain.substring(0, 3)}_${hash}`;
    const confidence = typeof metadata?.evaluationConfidence === 'number' ? (metadata.evaluationConfidence as number) : undefined;
    const failureClass = typeof metadata?.evaluationFailureClass === 'string' ? (metadata.evaluationFailureClass as string) : undefined;
    const creativeLabel = metadata?.creativeLabel as CreativeLabelAdmission | undefined;
    const item: ArchivedItem = {
      id,
      domain,
      prompt,
      output,
      qualityScore,
      metadata: metadata ?? {},
      createdAt: new Date().toISOString(),
      usedCount: 0,
      ...(confidence !== undefined ? { confidence } : {}),
      ...(failureClass !== undefined ? { failureClass } : {}),
      ...(creativeLabel ? { creativeLabel } : {}),
    };
    try {
      await this.archive.add(item);
    } catch (err: unknown) {
      Logger.warn('ArchiveLearning', `Failed to add item to archive: ${err instanceof Error ? err.message : String(err)}`);
    }
    return item;
  }
  getExamples(domain: string, n?: number, minScore?: number): ArchivedItem[] {
    return this.archive.queryTeaching(domain, 'few-shot', { limit: n ?? this.config.examplesPerGeneration, minQuality: minScore ?? ArchiveLearning.DEFAULT_EXEMPLAR_FLOOR, });
  }
  static readonly DEFAULT_EXEMPLAR_FLOOR = 0.87;
  getFewshotPrompt(domain: string, n?: number): string {
    const examples = this.getExamples(domain, n);
    if (examples.length === 0) { return ''; }
    const parts: string[] = [];
    for (let i = 0; i < examples.length; i++) {
      const example = examples[i];
      parts.push(
        `Example ${i + 1} (Quality: ${example.qualityScore.toFixed(2)}):\n` +
        `Prompt: ${example.prompt}\n` +
        `Output:\n${example.output}\n`
      );
      this.archive.recordUsage(example.id).catch((err: unknown) => {
        Logger.warn('ArchiveLearning', `Failed to record usage: ${err instanceof Error ? err.message : String(err)}`);
      });
    }
    return parts.join('\n');
  }
  buildEnhancedPrompt(prompt: string, domain: string): string {
    if (!this.config.useExamples) { return prompt; }
    const examples = this.archive.queryTeaching(domain, 'few-shot', { minQuality: ArchiveLearning.DEFAULT_EXEMPLAR_FLOOR, });
    if (examples.length === 0) { return this.appendFragmentExamples(prompt, domain); }
    const promptWords = new Set(prompt.toLowerCase().split(/\W+/).filter(w => w.length > 2));
    const scored = examples.map(ex => {
      const exWords = new Set((ex.prompt ?? '').toLowerCase().split(/\W+/).filter(w => w.length > 2));
      let overlap = 0;
      for (const w of promptWords) {
        if (exWords.has(w)) overlap++;
      }
      const score = promptWords.size > 0 ? overlap / promptWords.size : 0;
      return { example: ex, score };
    });
    scored.sort((a, b) => b.score - a.score || b.example.qualityScore - a.example.qualityScore);
    const maxChars = 2000;
    const n = this.config.examplesPerGeneration;
    const selected = scored.slice(0, n);
    const parts: string[] = [];
    let charBudget = maxChars;
    for (let i = 0; i < selected.length; i++) {
      const ex = selected[i].example;
      const lines = ex.output.split('\n');
      const truncated = lines.slice(0, 50).join('\n');
      const snippet = truncated.length > 500 ? truncated.slice(0, 500) + '\n...' : truncated;
      const entry = `Example ${i + 1} (Quality: ${ex.qualityScore.toFixed(2)}, Relevance: ${selected[i].score.toFixed(2)}):\n` +
        `Prompt: ${ex.prompt}\nOutput:\n${snippet}\n`;
      if (entry.length > charBudget) break;
      parts.push(entry);
      charBudget -= entry.length;
      this.archive.recordUsage(ex.id).catch((err: unknown) => {
        Logger.warn('ArchiveLearning', `Failed to record usage: ${err instanceof Error ? err.message : String(err)}`);
      });
    }
    if (parts.length === 0) return prompt;
    return `${parts.join('\n')}Now, create your own:\n\n${prompt}`;
  }
  private appendFragmentExamples(prompt: string, domain: string): string {
    const fragments = this.queryFragments({ domain, minScore: ArchiveLearning.DEFAULT_EXEMPLAR_FLOOR, });
    if (fragments.length === 0) return prompt;
    const parts: string[] = [];
    let charBudget = 2000;
    for (const item of fragments.slice(0, this.config.examplesPerGeneration)) {
      const text = (item.fragment?.text ?? '').split('\n').slice(0, 50).join('\n');
      const snippet = text.length > 500 ? text.slice(0, 500) + '\n...' : text;
      if (!snippet.trim()) continue;
      const entry = `Fragment (Quality: ${item.qualityScore.toFixed(2)}):\n${snippet}\n`;
      if (entry.length > charBudget) break;
      parts.push(entry);
      charBudget -= entry.length;
    }
    if (parts.length === 0) return prompt;
    return `${parts.join('\n')}Now, create your own:\n\n${prompt}`;
  }
  getStats(): { totalOutputs: number; byDomain: Record<string, number>; avgQuality: Record<string, number>; } { return this.archive.getStats(); }
  search(query: string, domain?: string, limit = 10): ArchivedItem[] { return this.archive.search(query, domain, limit); }
  async recordUsage(itemId: string): Promise<void> {
    try {
      await this.archive.recordUsage(itemId);
    } catch (err: unknown) {
      Logger.warn('ArchiveLearning', `Failed to record usage: ${err instanceof Error ? err.message : String(err)}`);
    }
  }
  async addUserRating(itemId: string, rating: number): Promise<void> {
    try {
      await this.archive.addUserRating(itemId, rating);
    } catch (err: unknown) {
      Logger.warn('ArchiveLearning', `Failed to add user rating: ${err instanceof Error ? err.message : String(err)}`);
    }
  }
  exportForFinetuning(domain?: string, minQuality = 0.75): Array<{ prompt: string; completion: string; domain: string; qualityScore: number; metadata: Record<string, unknown>; }> { return this.archive.exportForFinetuning(domain, minQuality); }
  getArchive(): QualityArchive { return this.archive; }
  addFragment(fragment: MinedFragment, domain: string) {
    const qualityScore = Math.min(fragment.score / 15, 1);
    return this.addOutput(
      fragment.sessionPrompt || fragment.text.slice(0, 100),
      fragment.text,
      domain,
      qualityScore,
      { fragmentId: fragment.id, source: fragment.source, persona: fragment.persona, mode: fragment.mode, round: fragment.round, tags: fragment.tags, fragment, }
    );
  }
  addCreativeFragment(fragment: CreativeFragment, domain?: string) {
    const effectiveDomain = domain ?? fragment.domains[0] ?? 'unknown';
    return this.addOutput(
      fragment.content.slice(0, 100),
      fragment.content,
      effectiveDomain,
      fragment.score,
      { fragmentId: fragment.id, origin: fragment.origin, source: fragment.source, tags: fragment.tags, domains: fragment.domains, }
    );
  }
  queryFragments(options?: { persona?: string; mode?: string; minScore?: number; domain?: string }): ArchivedItem[] {
    const knownDomains = new Set(['p5', 'glsl', 'three', 'music', 'swarm', 'generative-art', ...Object.keys(this.archive.getStats().byDomain),]);
    const domains = options?.domain ? [options.domain] : [...knownDomains];
    const results: ArchivedItem[] = [];
    for (const domain of domains) {
      const entries = this.archive.query(domain, { limit: 100, minQuality: options?.minScore ?? 0, });
      for (const entry of entries) {
        const meta = entry.metadata ?? {};
        const storedFragment = meta.fragment as MinedFragment | undefined;
        const fragment: MinedFragment | undefined = storedFragment ?? (
          typeof meta.fragmentId === 'string'
            ? {
                id: meta.fragmentId,
                text: entry.output,
                score: entry.qualityScore * 15,
                source: (meta.source as MinedFragment['source']) ?? 'proposal',
                persona: typeof meta.persona === 'string' ? meta.persona : undefined,
                mode: typeof meta.mode === 'string' ? meta.mode : undefined,
                round: typeof meta.round === 'number' ? meta.round : 0,
                tags: Array.isArray(meta.tags) ? (meta.tags as string[]) : [],
                sessionPrompt: entry.prompt,
              } as MinedFragment
            : undefined
        );
        if (!fragment) continue;
        if (options?.persona && fragment.persona !== options.persona) continue;
        if (options?.mode && fragment.mode !== options.mode) continue;
        results.push({ ...(entry as unknown as ArchivedItem), fragment });
      }
    }
    return results;
  }
}
