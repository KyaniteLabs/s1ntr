import { VOICE_BRIEF_HEADER, describeVisualMapping } from '../audio/VoiceBrief.js';
import { ContextAccumulation } from './ContextAccumulation.js';
import type { IterationContext } from './LoopConfig.js';
import { createHash } from 'node:crypto';
import { MapElites } from '../evolution/MapElites.js';
import { NoveltyArchive } from '../evolution/NoveltyArchive.js';
import { SeedBank } from '../compost/SeedBank.js';
import type { EmbeddedSeed } from '../compost/SeedBank.js';
import { EmbeddingService } from '../embeddings/EmbeddingService.js';
export interface ArchiveSources { mapElites?: MapElites; noveltyArchive?: NoveltyArchive; seedBank?: SeedBank; embeddingService?: EmbeddingService; }
export interface ArchiveRetrievalOptions {
  diverseEliteCount?: number;
  novelExampleCount?: number;
  relevantSeedCount?: number;
  useSemanticSearch?: boolean;
  similarityThreshold?: number;
}
export function buildContextForInjection(
  iteration: number,
  options: { seedCode?: string; seedTemplate?: string; maxContextLength?: number; lastKIterations?: number; visualMappingParams?: Record<string, unknown>; maxIterations?: number; },
  _prompt?: string,
  _loadedPrompt?: string,
  previousCode?: string,
  archives?: ArchiveSources,
  archiveOptions?: ArchiveRetrievalOptions
): string {
  let history = ContextAccumulation.getHistory();
  if (
    options.lastKIterations != null && options.lastKIterations > 0 && history.length > options.lastKIterations
  ) { history = history.slice(-options.lastKIterations); }
  let base: string;
  if (history.length === 0) {
    base = `Iteration: ${iteration}\nNo previous context available.`;
  } else {
    const contextParts: string[] = [
      `Current iteration: ${iteration} of ${options.maxIterations ?? 5}`,
    ];
    contextParts.push(`\nPrevious iterations: ${history.length}`);
    contextParts.push(`\nTimestamp: ${Date.now()}`);
    contextParts.push(
      `Random seed: ${Math.random().toString(36).substring(2, 10)}`
    );
    const mostRecent = history[history.length - 1];
    contextParts.push(`\nLast iteration (${mostRecent.iteration}):`);
    contextParts.push(`- Quality score: ${mostRecent.evaluation.score.toFixed(2)}`);
    contextParts.push(`- Code length: ${mostRecent.code.length} characters`);
    if (
      mostRecent.evaluation.issues && mostRecent.evaluation.issues.length > 0
    ) {
      contextParts.push(
        `- Issues to address: ${mostRecent.evaluation.issues.join(', ')}`
      );
    }
    const codeToHash = previousCode || mostRecent.code;
    const codeHash = createHash('sha256') .update(codeToHash) .digest('hex') .substring(0, 16);
    contextParts.push(`- Previous output hash: ${codeHash}`);
    const codeSnippet = mostRecent.code.substring(0, 500);
    if (codeSnippet.length > 0) {
      contextParts.push(`\nPrevious code (first 500 chars):\n${codeSnippet}`);
    }
    if (history.length > 1) {
      const scores = history.map((h: IterationContext) => h.evaluation.score);
      const avgScore = scores.reduce((a: number, b: number) => a + b, 0) / scores.length;
      const improving = scores[scores.length - 1] > scores[0];
      contextParts.push(`\nQuality trend:`);
      contextParts.push(`- Average score: ${avgScore.toFixed(2)}`);
      contextParts.push(`- Trend: ${improving ? 'Improving' : 'Declining'}`);
    }
    base = contextParts.join('\n');
  }
  let context = base;
  if (
    iteration === 1 && (options.seedCode != null || options.seedTemplate != null)
  ) {
    const seed = options.seedCode ?? options.seedTemplate ?? '';
    context = "Here is the seed/template; improve it toward the user's goal.\nSeed:\n" + seed + '\n\n' + context;
  }
  if (options.visualMappingParams) { context += VOICE_BRIEF_HEADER + describeVisualMapping(options.visualMappingParams); }
  const archiveContext = buildArchiveContext(archives, archiveOptions);
  if (archiveContext) { context += '\n\n' + archiveContext; }
  if (
    options.maxContextLength != null && options.maxContextLength > 0 && context.length > options.maxContextLength
  ) { context = context.slice(-options.maxContextLength); }
  return context;
}
function buildArchiveContext(
  archives?: ArchiveSources, _options?: ArchiveRetrievalOptions
): string | null {
  if (!archives) return null;
  const parts: string[] = [];
  return parts.length > 0 ? parts.join('\n') : null;
}
export function formatSeedsForContext(seeds: EmbeddedSeed[]): string {
  if (seeds.length === 0) return '';
  const parts: string[] = ['Relevant seeds from archive:'];
  seeds.forEach((seed, idx) => {
    const preview = seed.content.length > 100 ? seed.content.substring(0, 100) + '...' : seed.content;
    const similarity = seed.embedding
      ? `(Embedding: ${seed.embeddingModel ?? 'unknown'})`
      : '';
    parts.push(
      `  ${idx + 1}. "${preview}" (Score: ${seed.score.toFixed(1)}, Domains: ${seed.source.domains.join(', ')}) ${similarity}`
    );
  });
  return parts.join('\n');
}
export function retrieveSeedBankContext(
  seedBank: SeedBank | undefined, _prompt: string, topK: number, _options?: { useSemanticSearch?: boolean; similarityThreshold?: number; embeddingService?: EmbeddingService; }
): Promise<string> { return new Promise(resolve => { if (!seedBank || topK <= 0) return resolve(''); resolve(''); }); }
