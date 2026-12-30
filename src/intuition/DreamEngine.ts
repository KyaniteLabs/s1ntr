import { ThompsonSampler, armName, inDomain } from './ThompsonSampler.js';
import { DomainPrototype } from './DomainPrototype.js';
import { IntuitionCache } from './IntuitionCache.js';
import { MemoryConsolidator } from './MemoryConsolidator.js';
import type { SleepDepth } from './SleepScheduler.js';
import { Logger } from '../utils/Logger.js';
import { MetabolicEntropyEngine } from '../entropy/MetabolicEntropyEngine.js';
export interface DreamConcept { id: string; domain: string; prompt: string; model: string; strategy: string; expectedQuality: number; reason: string; }
export interface DreamOutput {
  conceptId: string;
  code: string;
  qualityScore: number;
  intuitionScore: number;
  noveltyScore: number;
  durationMs: number;
  isKeeper: boolean;
  generationStatus: 'generated' | 'stub' | 'failed';
  evidenceMode: 'legacy-static-diagnostic';
  admissionEligible: false;
}
export interface DreamJournalEntry {
  id: string;
  startedAt: string;
  completedAt: string;
  depth: SleepDepth;
  conceptsGenerated: number;
  conceptsExecuted: number;
  measuredOutputs: number;
  bestQuality: number;
  avgQuality: number;
  keepers: number;
  results: Array<{ concept: DreamConcept; output: DreamOutput | null; rejection?: 'not-selected'; }>;
  totalDurationMs: number;
}
export interface DreamEngineConfig {
  stage1Count?: number;
  stage2Count?: number;
  keeperThreshold?: number;
  domains?: string[];
  generatePrompt?: (prompt: string) => Promise<string>;
  generateCode?: (prompt: string, domain: string) => Promise<string>;
}
const DEFAULT_CONFIG: Required<Omit<DreamEngineConfig, 'generatePrompt' | 'generateCode'>> = { stage1Count: 10, stage2Count: 3, keeperThreshold: 0.75, domains: ['p5'], };
export class DreamEngine {
  private readonly modelSampler: ThompsonSampler<string>;
  private readonly strategySampler: ThompsonSampler<string>;
  private readonly prototype: DomainPrototype;
  private readonly cache: IntuitionCache;
  private readonly consolidator: MemoryConsolidator;
  private readonly entropy: MetabolicEntropyEngine;
  private readonly config: Required<Omit<DreamEngineConfig, 'generatePrompt' | 'generateCode'>> & { generatePrompt?: DreamEngineConfig['generatePrompt']; generateCode?: DreamEngineConfig['generateCode']; };
  private journal: DreamJournalEntry[] = [];
  private dreamCounter = 0;
  constructor(
    deps: {
      modelSampler: ThompsonSampler<string>;
      strategySampler: ThompsonSampler<string>;
      prototype: DomainPrototype;
      cache: IntuitionCache;
      consolidator: MemoryConsolidator;
      entropy: MetabolicEntropyEngine;
    },
    config?: DreamEngineConfig,
  ) {
    if (!deps.entropy) { throw new Error('DreamEngine: entropy engine is required'); }
    this.modelSampler = deps.modelSampler;
    this.strategySampler = deps.strategySampler;
    this.prototype = deps.prototype;
    this.cache = deps.cache;
    this.consolidator = deps.consolidator;
    this.entropy = deps.entropy;
    this.config = { ...DEFAULT_CONFIG, ...config };
  }
  async dream(depth: SleepDepth = 'micro'): Promise<DreamJournalEntry> {
    const startedAt = new Date().toISOString();
    const stage1Multiplier = depth === 'deep' ? 2 : 1;
    const stage2Multiplier = depth === 'deep' ? 2 : 1;
    const stage1Count = this.config.stage1Count * stage1Multiplier;
    const stage2Count = this.config.stage2Count * stage2Multiplier;
    Logger.info('DreamEngine', `Starting ${depth} dream: ${stage1Count} concepts → ${stage2Count} executions`);
    const concepts = await this.generateConcepts(stage1Count);
    const selected = this.selectTopConcepts(concepts, stage2Count);
    const results: DreamJournalEntry['results'] = [];
    for (const concept of concepts) {
      if (selected.includes(concept)) {
        const output = await this.executeConcept(concept);
        results.push({ concept, output });
        // Legacy static diagnostics are intentionally sealed from learning.
      } else { results.push({ concept, output: null, rejection: 'not-selected' }); }
    }
    const completedAt = new Date().toISOString();
    const outputs = results.filter(r => r.output !== null).map(r => r.output!);
    const measured = outputs.filter(o => o.generationStatus === 'generated');
    const qualities = measured.map(o => o.qualityScore);
    const entry: DreamJournalEntry = {
      id: `dream-${++this.dreamCounter}`,
      startedAt,
      completedAt,
      depth,
      conceptsGenerated: concepts.length,
      conceptsExecuted: outputs.length,
      measuredOutputs: measured.length,
      bestQuality: qualities.length > 0 ? Math.max(...qualities) : 0,
      avgQuality: qualities.length > 0 ? qualities.reduce((a, b) => a + b, 0) / qualities.length : 0,
      keepers: outputs.filter(o => o.isKeeper).length,
      results,
      totalDurationMs: Date.now() - new Date(startedAt).getTime(),
    };
    this.journal.push(entry);
    Logger.info('DreamEngine',
      `Dream complete: ${entry.conceptsExecuted} executed, ${entry.keepers} keepers, ` +
      `best=${entry.bestQuality.toFixed(3)}, avg=${entry.avgQuality.toFixed(3)}`);
    return entry;
  }
  getJournal(): DreamJournalEntry[] { return [...this.journal]; }
  getRecentDreams(limit: number = 10): DreamJournalEntry[] { return this.journal.slice(-limit); }
  get dreamCount(): number { return this.dreamCounter; }
  get totalKeepers(): number { return this.journal.reduce((sum, e) => sum + e.keepers, 0); }
  getConsolidator(): MemoryConsolidator { return this.consolidator; }
  restoreJournal(entries: DreamJournalEntry[]): void {
    this.journal = [...entries];
    const ids = entries
      .map(e => /^dream-(\d+)$/.exec(e.id)?.[1])
      .filter((n): n is string => n !== undefined)
      .map(Number);
    this.dreamCounter = Math.max(entries.length, ...ids, 0);
  }
  reset(): void {
    this.journal = [];
    this.dreamCounter = 0;
  }
  private async generateConcepts(count: number): Promise<DreamConcept[]> {
    const concepts: DreamConcept[] = [];
    for (let i = 0; i < count; i++) {
      const domain = this.sampleDomain();
      const modelKey = this.modelSampler.select(inDomain(domain));
      const strategyKey = this.strategySampler.select(inDomain(domain));
      const model = modelKey ? armName(modelKey) : 'local';
      const strategy = strategyKey ? armName(strategyKey) : 'solo';
      const prompt = await this.generateCreativePrompt(domain);
      const modelConfidence = modelKey ? this.modelSampler.getConfidence(modelKey) : 0.5;
      const prototypeReady = this.prototype.isReady(domain, 3);
      const expectedQuality = prototypeReady ? modelConfidence * 0.7 + 0.3 : 0.5;
      concepts.push({
        id: `concept-${i + 1}`,
        domain,
        prompt,
        model,
        strategy,
        expectedQuality,
        reason: `Thompson selected ${model} (${modelConfidence.toFixed(2)} confidence) for ${domain}, strategy: ${strategy}`,
      });
    }
    return concepts;
  }
  private async generateCreativePrompt(domain: string): Promise<string> {
    if (this.config.generatePrompt) {
      try {
        const response = await this.config.generatePrompt(
          `Generate a creative coding prompt for a ${domain} sketch. Be imaginative and specific. One prompt only, no explanation.`,
        );
        return response.trim();
      } catch (err) { Logger.warn('DreamEngine', 'LLM prompt generation failed, using template:', err instanceof Error ? err.message : err); }
    }
    const templates: Record<string, string[]> = {
      p5: [ 'Flowing particles responding to mouse movement', 'Abstract landscape with procedural noise', 'Geometric patterns morphing over time', 'Color field painting with smooth gradients', 'Kinetic typography with wave motion', 'Organic shapes using Perlin noise', 'Constellation map connecting random points', 'Fluid simulation with color mixing', 'Recursive fractal tree with wind', 'Audio-reactive circle packing', ],
      glsl: ['Volumetric raymarched fog', 'Kaleidoscopic mirror effect', 'Plasma effect with smooth color cycling', 'Voronoi diagram with animated seeds', 'Reaction-diffusion pattern',],
      three: ['Low-poly terrain with dynamic lighting', 'Particle galaxy simulation', 'Metaball morphing animation', 'Procedural cityscape at night',],
    };
    const domainTemplates = templates[domain] ?? templates['p5'];
    return domainTemplates[this.entropy.nextInt(domainTemplates.length)];
  }
  private selectTopConcepts(concepts: DreamConcept[], k: number): DreamConcept[] {
    const scored = [...concepts].sort((a, b) => b.expectedQuality - a.expectedQuality || a.id.localeCompare(b.id));
    return scored.slice(0, k);
  }
  private async executeConcept(concept: DreamConcept): Promise<DreamOutput> {
    const start = Date.now();
    let code: string;
    let generationStatus: DreamOutput['generationStatus'] = 'generated';
    if (this.config.generateCode) {
      try {
        code = await this.config.generateCode(concept.prompt, concept.domain);
      } catch (err) {
        generationStatus = 'failed';
        Logger.warn('DreamEngine', `Code generation failed for "${concept.prompt}":`, err instanceof Error ? err.message : err);
        code = `// Generation failed: ${err instanceof Error ? err.message : String(err)}`;
      }
    } else {
      generationStatus = 'stub';
      code = `// Dream stub for: ${concept.prompt}\n// Domain: ${concept.domain}\n// Model: ${concept.model}\nfunction setup() {} function draw() {}`;
    }
    const durationMs = Date.now() - start;
    const qualityScore = generationStatus === 'generated' ? this.scoreOutput(code, concept.domain) : 0;
    const intuitionScore = concept.expectedQuality;
    const noveltyScore = this.computeNovelty(code);
    const isKeeper = false;
    return {
      conceptId: concept.id,
      code,
      qualityScore,
      intuitionScore,
      noveltyScore,
      durationMs,
      isKeeper,
      generationStatus,
      evidenceMode: 'legacy-static-diagnostic',
      admissionEligible: false,
    };
  }
  private scoreOutput(code: string, _domain: string): number {
    const lineCount = code.split('\n').length;
    const hasFunctions = /\bfunction\s+\w+/.test(code);
    const hasInteraction = /mouseX|mouseY|frameCount|keyIsPressed|millis/.test(code);
    const hasColor = /color\(|fill\(|stroke\(|background\(/.test(code);
    const hasLoop = /\bfor\s*\(|\bwhile\s*\(/.test(code);
    const isStub = code.includes('// Dream stub') || code.includes('Generation failed');
    if (isStub) return 0.1;
    const techniqueScore = [hasFunctions, hasInteraction, hasColor, hasLoop].filter(Boolean).length / 4;
    const lengthScore = Math.min(1, lineCount / 50);
    return Math.min(1, lengthScore * 0.4 + techniqueScore * 0.6);
  }
  private computeNovelty(code: string): number {
    const tokens = new Set(code.toLowerCase().split(/\s+/));
    const cached = this.cache.getDomainEntries('p5');
    if (cached.length === 0) return 1.0;
    let maxSimilarity = 0;
    for (const entry of cached.slice(-5)) {
      const cachedTokens = new Set(
        (entry.assessment.recommendation ?? '').toLowerCase().split(/\s+/)
      );
      const intersection = new Set([...tokens].filter(t => cachedTokens.has(t)));
      const union = new Set([...tokens, ...cachedTokens]);
      const jaccard = union.size > 0 ? intersection.size / union.size : 0;
      maxSimilarity = Math.max(maxSimilarity, jaccard);
    }
    return 1 - maxSimilarity;
  }
  private sampleDomain(): string {
    const domains = this.config.domains;
    const weights = domains.map(d => { const centroid = this.prototype.getCentroid(d); return centroid ? centroid.exampleCount : 1; });
    const totalWeight = weights.reduce((a, b) => a + b, 0);
    const r = this.entropy.nextFloat() * totalWeight;
    let cumulative = 0;
    for (let i = 0; i < domains.length; i++) {
      cumulative += weights[i];
      if (r <= cumulative) return domains[i];
    }
    return domains[0];
  }
}
