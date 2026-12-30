import { ThompsonSampler, armName, domainArmKey, inDomain } from './ThompsonSampler.js';
import type { SamplerState } from './ThompsonSampler.js';
import { DomainPrototype } from './DomainPrototype.js';
import { IntuitionCache } from './IntuitionCache.js';
import type { SerializedCache } from './IntuitionCache.js';
import { MemoryConsolidator } from './MemoryConsolidator.js';
import type { ConsolidationEpisode, ConsolidationResult } from './MemoryConsolidator.js';
import { DreamEngine } from './DreamEngine.js';
import type { DreamJournalEntry } from './DreamEngine.js';
import { SleepScheduler } from './SleepScheduler.js';
import type { SleepDepth, SleepSchedulerSnapshot } from './SleepScheduler.js';
import { CreativeWorldModel } from './CreativeWorldModel.js';
import type { WorldModelState } from './CreativeWorldModel.js';
import { ForgettingCurve } from './ForgettingCurve.js';
import type { DecayableItem, DecaySummary } from './ForgettingCurve.js';
import { MemoryBudget } from './MemoryBudget.js';
import type { MemoryHealthReport } from './MemoryBudget.js';
import { ProceduralTier } from './ProceduralTier.js';
import type { ProceduralTierState } from './ProceduralTier.js';
import { Logger } from '../utils/Logger.js';
import { MetabolicEntropyEngine } from '../entropy/MetabolicEntropyEngine.js';
import { isEnoent } from '../utils/errors.js';
import { canonicalStorePath, nextQuarantinePath, withFileLock } from '../utils/fileLock.js';
import { writeValidatedJson } from '../utils/safeJsonStore.js';
import { readFile, mkdir, rename } from 'node:fs/promises';
import { homedir } from 'node:os';
import { dirname, join } from 'node:path';
function isPlainStateObject(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}
function validateSamplerState(raw: unknown): void {
  if (!isPlainStateObject(raw) || !Array.isArray(raw.arms)) {
    throw new SyntaxError('Invalid ThompsonSampler state');
  }
  for (const arm of raw.arms) {
    if (!isPlainStateObject(arm)
      || typeof arm.key !== 'string'
      || typeof arm.alpha !== 'number' || !Number.isFinite(arm.alpha) || arm.alpha <= 0
      || typeof arm.beta !== 'number' || !Number.isFinite(arm.beta) || arm.beta <= 0
      || typeof arm.pulls !== 'number' || !Number.isFinite(arm.pulls) || arm.pulls < 0
      || typeof arm.totalReward !== 'number' || !Number.isFinite(arm.totalReward)) {
      throw new SyntaxError('Invalid ThompsonSampler arm');
    }
  }
}
function validateIntuitionStateObject(raw: unknown): IntuitionEngineState {
  if (!isPlainStateObject(raw)
    || !isPlainStateObject(raw.thompson)
    || !isPlainStateObject(raw.cache)
    || !isPlainStateObject(raw.consolidator)
    || !isPlainStateObject(raw.worldModel)
    || !isPlainStateObject(raw.proceduralTier)) {
    throw new SyntaxError('Invalid IntuitionEngineState schema');
  }
  validateSamplerState(raw.thompson);
  if (raw.strategySampler !== undefined) validateSamplerState(raw.strategySampler);
  if (!Array.isArray(raw.cache.entries) || !raw.cache.entries.every((e) => (
    isPlainStateObject(e) && typeof e.key === 'string' && isPlainStateObject(e.assessment) && typeof e.createdAt === 'number' && Number.isFinite(e.createdAt)
  ))) {
    throw new SyntaxError('Invalid IntuitionCache entries');
  }
  if (!Array.isArray(raw.consolidator.patterns) || !raw.consolidator.patterns.every((p) => isPlainStateObject(p) && typeof p.key === 'string')) {
    throw new SyntaxError('Invalid MemoryConsolidator patterns');
  }
  if (raw.consolidator.episodeIds !== undefined && (!Array.isArray(raw.consolidator.episodeIds) || !raw.consolidator.episodeIds.every((id) => typeof id === 'string'))) {
    throw new SyntaxError('Invalid MemoryConsolidator episodeIds');
  }
  const BEHAVIOR_KEYS = ['lineCount', 'techniqueDiversity', 'hasInteraction', 'hasColor', 'hasLoops', 'hasFunctions', 'hasClasses', 'commentDensity'] as const;
  if (!Array.isArray(raw.worldModel.observations) || !raw.worldModel.observations.every((o) => (
    isPlainStateObject(o)
    && typeof o.domain === 'string'
    && typeof o.qualityScore === 'number' && Number.isFinite(o.qualityScore)
    && isPlainStateObject(o.behavior)
    && BEHAVIOR_KEYS.every((k) => {
      const val = (o.behavior as Record<string, unknown>)[k];
      return typeof val === 'number' && Number.isFinite(val);
    })
  ))) {
    throw new SyntaxError('Invalid CreativeWorldModel observations');
  }
  if (!Array.isArray(raw.proceduralTier.routines) || !raw.proceduralTier.routines.every((r) => isPlainStateObject(r) && typeof r.key === 'string')) {
    throw new SyntaxError('Invalid ProceduralTier routines');
  }
  if (raw.dreamJournal !== undefined && (!Array.isArray(raw.dreamJournal) || !raw.dreamJournal.every(isPlainStateObject))) {
    throw new SyntaxError('Invalid DreamEngine journal');
  }
  if (raw.prototype !== undefined && (!isPlainStateObject(raw.prototype) || !Array.isArray(raw.prototype.centroids) || !raw.prototype.centroids.every((c) => (
    isPlainStateObject(c)
    && typeof c.domain === 'string'
    && Array.isArray(c.centroid) && c.centroid.length > 0 && c.centroid.every((n) => typeof n === 'number' && Number.isFinite(n))
    && typeof c.exampleCount === 'number' && Number.isFinite(c.exampleCount)
    && typeof c.avgQuality === 'number' && Number.isFinite(c.avgQuality)
  )))) {
    throw new SyntaxError('Invalid DomainPrototype centroids');
  }
  if (raw.sleep !== undefined && (!isPlainStateObject(raw.sleep) || !Array.isArray(raw.sleep.activityLog) || (raw.sleep.lastDreamAt !== null && (typeof raw.sleep.lastDreamAt !== 'number' || !Number.isFinite(raw.sleep.lastDreamAt))) || typeof raw.sleep.dreamsThisHour !== 'number' || !Number.isFinite(raw.sleep.dreamsThisHour) || typeof raw.sleep.currentHourBucket !== 'number' || !Number.isFinite(raw.sleep.currentHourBucket))) {
    throw new SyntaxError('Invalid SleepScheduler state');
  }
  return raw as unknown as IntuitionEngineState;
}
export interface IntuitionSignal { name: string; value: number; reason: string; weight: number; }
export interface IntuitionAssessment {
  score: number;
  confidence: number;
  signals: IntuitionSignal[];
  recommendedModel: string | null;
  recommendedStrategy: string | null;
  usedProceduralShortcut: boolean;
  explanation: string;
}
import type { LLMClient } from '../llm/LLMClient.js';
export interface IntuitionEngineConfig {
  thompsonWeight?: number;
  prototypeWeight?: number;
  worldModelWeight?: number;
  noveltyWeight?: number;
  proceduralShortcutThreshold?: number;
  dreamingEnabled?: boolean;
  dreamDomains?: string[];
  llm?: LLMClient;
}
export interface IntuitionHealthReport {
  thompsonArms: number;
  prototypeDomains: number;
  cacheEntries: number;
  consolidatedPatterns: number;
  worldModelObservations: number;
  proceduralRoutines: number;
  budgetHealth: MemoryHealthReport | null;
  decaySummary: DecaySummary | null;
}
export interface IntuitionEngineState {
  version: number;
  thompson: SamplerState;
  cache: SerializedCache;
  consolidator: ReturnType<MemoryConsolidator['serialize']>;
  worldModel: WorldModelState;
  proceduralTier: ProceduralTierState;
  dreamJournal: DreamJournalEntry[];
  strategySampler?: SamplerState;
  prototype?: ReturnType<DomainPrototype['serialize']>;
  sleep?: SleepSchedulerSnapshot;
  updatedAt: string;
}
const DEFAULT_CONFIG: Required<Omit<IntuitionEngineConfig, 'llm'>> = { thompsonWeight: 0.3, prototypeWeight: 0.25, worldModelWeight: 0.25, noveltyWeight: 0.2, proceduralShortcutThreshold: 0.8, dreamingEnabled: true, dreamDomains: ['p5'], };
export class IntuitionEngine {
  private readonly modelSampler: ThompsonSampler<string>;
  private readonly strategySampler: ThompsonSampler<string>;
  private readonly prototype: DomainPrototype;
  private readonly cache: IntuitionCache;
  private readonly consolidator: MemoryConsolidator;
  private readonly worldModel: CreativeWorldModel;
  private readonly dreamEngine: DreamEngine;
  private readonly sleepScheduler: SleepScheduler;
  private readonly forgettingCurve: ForgettingCurve;
  private readonly memoryBudget: MemoryBudget;
  private readonly proceduralTier: ProceduralTier;
  private readonly config: Required<Omit<IntuitionEngineConfig, 'llm'>> & { llm?: LLMClient };
  private readonly llm?: LLMClient;
  private readonly blockedSavePaths = new Set<string>();
  constructor(config?: IntuitionEngineConfig) {
    this.llm = config?.llm;
    this.config = { ...DEFAULT_CONFIG, ...config };
    this.modelSampler = new ThompsonSampler<string>({ minPulls: 3, successThreshold: 0.7, maxArms: 50, });
    this.strategySampler = new ThompsonSampler<string>({ minPulls: 3, successThreshold: 0.7, maxArms: 20, });
    this.prototype = new DomainPrototype();
    this.cache = new IntuitionCache({ maxSize: 500, ttlMs: 60 * 60 * 1000 });
    this.worldModel = new CreativeWorldModel({ minObservations: 3, kNeighbors: 5 });
    this.consolidator = new MemoryConsolidator(
      { modelSampler: this.modelSampler, strategySampler: this.strategySampler, prototype: this.prototype },
      { maxPatterns: 200, retentionStability: 10, maxAgeDays: 90 },
    );
    this.forgettingCurve = new ForgettingCurve({ stability: 10, pruneThreshold: 0.05 });
    this.memoryBudget = new MemoryBudget(this.forgettingCurve, { verbose: true });
    this.proceduralTier = new ProceduralTier({ modelSampler: this.modelSampler, strategySampler: this.strategySampler, prototype: this.prototype, worldModel: this.worldModel }, { maxRoutines: 50 },);
    const entropy = new MetabolicEntropyEngine({
      eventStore: { getRecent: () => [] },
      // eslint-disable-next-line @typescript-eslint/require-await -- inline mock satisfies Promise<string[]> contract
      heap: { listFiles: async () => [] },
      telemetry: { getSummary: () => ({ successRate: 0, avgDurationMs: 0, totalTasks: 0, totalViolations: 0 }) },
    });
    this.dreamEngine = new DreamEngine(
      { modelSampler: this.modelSampler, strategySampler: this.strategySampler, prototype: this.prototype, cache: this.cache, consolidator: this.consolidator, entropy, },
      {
        domains: this.config.dreamDomains,
        generatePrompt: this.llm
          ? (prompt) => this.llm!.generate(
              'You are a creative visual concept generator. Given a creative brief, generate a vivid, evocative visual concept description suitable for code generation.',
              prompt,
            ).then((r) => r.success ? r.code : Promise.reject(new Error(r.error ?? 'LLM generation failed')))
          : undefined,
        generateCode: this.llm
          ? (prompt, domain) => this.llm!.generate(
              'You are a creative coding engine. Given a visual concept and target domain, generate complete, runnable code.',
              `Domain: ${domain}\n${prompt}`,
            ).then((r) => r.success ? r.code : Promise.reject(new Error(r.error ?? 'LLM generation failed')))
          : undefined,
      },
    );
    this.sleepScheduler = new SleepScheduler();
    this.registerStores();
  }
  assess(
    output: string, domain: string, previousOutputs: string[] = [], embedding?: number[],
  ): IntuitionAssessment {
    const signals: IntuitionSignal[] = [];
    const shortcut = this.proceduralTier.lookup(domain);
    const advisoryRoutine = shortcut && shortcut.confidence === 'high' ? shortcut : null;
    const selectedKey = this.modelSampler.select(inDomain(domain));
    const selectedModel = selectedKey ? armName(selectedKey) : null;
    const modelConfidence = selectedKey ? this.modelSampler.getConfidence(selectedKey) : 0;
    signals.push({
      name: 'thompson_confidence',
      value: modelConfidence,
      reason: selectedModel
        ? `Thompson selected ${selectedModel} with confidence ${modelConfidence.toFixed(2)}`
        : 'No model has enough pulls for Thompson selection',
      weight: this.config.thompsonWeight,
    });
    let prototypeValue = 0.5;
    const distance = embedding && this.prototype.isReady(domain, 3) ? this.prototype.distanceToCentroid(domain, embedding) : null;
    const predicted = distance !== null && embedding ? this.prototype.predictQuality(domain, embedding) : null;
    if (distance !== null && predicted !== null) {
      prototypeValue = predicted;
      signals.push({
        name: 'prototype_distance',
        value: prototypeValue,
        reason: `Distance to ${domain} centroid: ${distance.toFixed(3)}, predicted quality: ${prototypeValue.toFixed(2)}`,
        weight: this.config.prototypeWeight,
      });
    } else {
      signals.push({
        name: 'prototype_distance',
        value: 0.5,
        reason: embedding && this.prototype.isReady(domain, 3)
          ? 'Prototype distance unavailable (empty, zero, non-finite or mismatched embedding; neutral default)'
          : 'No prototype data for domain (neutral default)',
        weight: this.config.prototypeWeight,
      });
    }
    let worldModelValue = 0.5;
    const behavior = CreativeWorldModel.extractBehavior(output, domain);
    if (this.worldModel.isReady(domain)) {
      const prediction = this.worldModel.predict(behavior);
      if (prediction && prediction.confidence <= 0) {
        signals.push({
          name: 'world_model_prediction',
          value: 0.5,
          reason: `K-NN surrogate no better than domain mean (LOO MAE ${prediction.calibration.looMae.toFixed(3)} vs baseline ${prediction.calibration.baselineMae.toFixed(3)}); neutral`,
          weight: this.config.worldModelWeight,
        });
      } else if (prediction) {
        worldModelValue = prediction.predicted;
        signals.push({
          name: 'world_model_prediction',
          value: worldModelValue,
          reason: `K-NN prediction: ${worldModelValue.toFixed(2)} (confidence: ${prediction.confidence.toFixed(2)}, ${prediction.neighborCount} neighbors)`,
          weight: this.config.worldModelWeight,
        });
      }
    } else {
      signals.push({ name: 'world_model_prediction', value: 0.5, reason: 'World model not ready for domain (neutral default)', weight: this.config.worldModelWeight, });
    }
    let noveltyValue = 1.0;
    if (previousOutputs.length > 0) {
      const outputTokens = new Set(output.toLowerCase().split(/\s+/));
      const maxSimilarity = Math.max(
        ...previousOutputs.map(prev => {
          const prevTokens = new Set(prev.toLowerCase().split(/\s+/));
          const intersection = new Set([...outputTokens].filter(t => prevTokens.has(t)));
          const union = new Set([...outputTokens, ...prevTokens]);
          return union.size > 0 ? intersection.size / union.size : 0;
        }),
      );
      noveltyValue = 1 - maxSimilarity;
    }
    signals.push({
      name: 'novelty',
      value: noveltyValue,
      reason: previousOutputs.length === 0
        ? 'No previous outputs (max novelty)'
        : `Novelty: ${noveltyValue.toFixed(2)} vs ${previousOutputs.length} previous outputs`,
      weight: this.config.noveltyWeight,
    });
    const totalWeight = signals.reduce((sum, s) => sum + s.weight, 0);
    const weightedSum = signals.reduce((sum, s) => sum + s.value * s.weight, 0);
    const score = totalWeight > 0 ? Math.min(1, Math.max(0, weightedSum / totalWeight)) : 0.5;
    const recommendedModel = advisoryRoutine?.model ?? selectedModel;
    const strategyKey = this.strategySampler.select(inDomain(domain));
    const recommendedStrategy = advisoryRoutine?.strategy ?? (strategyKey ? armName(strategyKey) : null);
    const confidence = this.computeOverallConfidence(signals);
    let explanation = this.buildExplanation(domain, score, confidence, recommendedModel, recommendedStrategy, signals);
    if (advisoryRoutine) {
      explanation += ` | Routine advice: ${advisoryRoutine.model}/${advisoryRoutine.strategy} (advisory; score is from this output's signals)`;
    }
    return { score, confidence, signals, recommendedModel, recommendedStrategy, usedProceduralShortcut: advisoryRoutine !== null, explanation, };
  }
  recordOutcome(
    output: string, domain: string, qualityScore: number, model?: string, strategy?: string, embedding?: number[],
  ): void {
    if (typeof qualityScore !== 'number' || !Number.isFinite(qualityScore)) {
      throw new RangeError(`IntuitionEngine.recordOutcome: qualityScore must be finite (got ${String(qualityScore)})`);
    }
    if (model) this.modelSampler.update(domainArmKey(domain, model), qualityScore);
    if (strategy) this.strategySampler.update(domainArmKey(domain, strategy), qualityScore);
    const behavior = CreativeWorldModel.extractBehavior(output, domain);
    this.worldModel.record(behavior, qualityScore);
    if (embedding && qualityScore >= 0.7) { this.prototype.addExample(domain, embedding, qualityScore); }
    this.cache.set(domain, output, {
      score: qualityScore,
      confidence: model ? this.modelSampler.getConfidence(domainArmKey(domain, model)) : 0.5,
      signals: [{ name: 'quality', value: qualityScore, reason: `Actual quality score: ${qualityScore.toFixed(2)}` }],
      recommendation: `domain: ${domain} | model: ${model ?? 'unknown'} | strategy: ${strategy ?? 'unknown'}`,
    }, embedding);
    this.sleepScheduler.recordActivity('generation');
    if (model && strategy) {
      const routineKey = `${domain}:${model}:${strategy}`;
      this.proceduralTier.recordApplication(routineKey, qualityScore >= 0.7);
    }
  }
  consolidate(episodes: ConsolidationEpisode[]): ConsolidationResult {
    const result = this.consolidator.consolidate(episodes);
    const patterns = this.consolidator.getAllPatterns();
    this.proceduralTier.evaluateAndPromote(patterns);
    this.memoryBudget.enforce();
    return result;
  }
  async dream(): Promise<DreamJournalEntry | null> {
    if (!this.config.dreamingEnabled) return null;
    const reservation = this.sleepScheduler.beginDream();
    if (!reservation) return null;
    const depth = reservation.depth;
    Logger.info('IntuitionEngine', `Starting ${depth} dream cycle`);
    let entry: DreamJournalEntry;
    try {
      entry = await this.dreamEngine.dream(depth);
    } catch (err) {
      this.sleepScheduler.abortDream(reservation.id);
      throw err;
    }
    this.sleepScheduler.markDreamCompleted(reservation.id);
    const patterns = this.consolidator.getAllPatterns();
    this.proceduralTier.evaluateAndPromote(patterns);
    this.memoryBudget.enforce();
    return entry;
  }
  async forceDream(depth: SleepDepth = 'micro'): Promise<DreamJournalEntry> {
    const reservation = this.sleepScheduler.reserveForced(depth);
    if (!reservation) throw new Error('DREAM_ALREADY_RUNNING');
    let entry: DreamJournalEntry;
    try {
      entry = await this.dreamEngine.dream(depth);
    } catch (err) {
      this.sleepScheduler.abortDream(reservation.id);
      throw err;
    }
    this.sleepScheduler.markDreamCompleted(reservation.id);
    const patterns = this.consolidator.getAllPatterns();
    this.proceduralTier.evaluateAndPromote(patterns);
    this.memoryBudget.enforce();
    return entry;
  }
  generateHint(domain: string, maxLength = 200): string {
    let hint = '';
    const shortcut = this.proceduralTier.lookup(domain);
    if (shortcut && shortcut.confidence === 'high') {
      hint = `Historical pattern: model=${shortcut.model}, strategy=${shortcut.strategy} tends to produce quality ~${shortcut.expectedQuality.toFixed(2)} for this domain.`;
    } else if (this.modelSampler.isReady(inDomain(domain))) {
      const bestModelKey = this.modelSampler.bestByMean(inDomain(domain));
      const bestStrategyKey = this.strategySampler.bestByMean(inDomain(domain));
      const bestModel = bestModelKey ? armName(bestModelKey) : null;
      const bestStrategy = bestStrategyKey ? armName(bestStrategyKey) : null;
      if (bestModel || bestStrategy) {
        const parts: string[] = [];
        if (bestModel) parts.push(`model=${bestModel}`);
        if (bestStrategy) parts.push(`strategy=${bestStrategy}`);
        hint = `Historical pattern: ${parts.join(', ')} shows the best mean performance for this domain.`;
      }
    }
    if (!hint) return '';
    if (hint.length > maxLength) { hint = hint.slice(0, maxLength - 3) + '...'; }
    return hint;
  }
  getModelSampler(): ThompsonSampler<string> { return this.modelSampler; }
  getStrategySampler(): ThompsonSampler<string> { return this.strategySampler; }
  getPrototype(): DomainPrototype { return this.prototype; }
  getCache(): IntuitionCache { return this.cache; }
  getConsolidator(): MemoryConsolidator { return this.consolidator; }
  getWorldModel(): CreativeWorldModel { return this.worldModel; }
  getDreamEngine(): DreamEngine { return this.dreamEngine; }
  getSleepScheduler(): SleepScheduler { return this.sleepScheduler; }
  getForgettingCurve(): ForgettingCurve { return this.forgettingCurve; }
  getMemoryBudget(): MemoryBudget { return this.memoryBudget; }
  getProceduralTier(): ProceduralTier { return this.proceduralTier; }
  getHealthReport(): IntuitionHealthReport {
    const allItems: DecayableItem[] = [...Array.from(this.cache.getDomainEntries('p5')).map(e => ({ lastUpdated: new Date(e.createdAt).toISOString(), quality: e.assessment.score, })),];
    return {
      thompsonArms: this.modelSampler.totalPulls,
      prototypeDomains: this.prototype.domainCount,
      cacheEntries: this.cache.getStats().size,
      consolidatedPatterns: this.consolidator.patternCount,
      worldModelObservations: this.worldModel.getObservationCount(),
      proceduralRoutines: this.proceduralTier.routineCount,
      budgetHealth: this.memoryBudget.getHealthReport(),
      decaySummary: this.forgettingCurve.summarize(allItems),
    };
  }
  getSummary(): string {
    const health = this.getHealthReport();
    return [
      `Intuition Engine Summary:`,
      `  Thompson arms: ${health.thompsonArms} pulls across models`,
      `  Prototypes: ${health.prototypeDomains} domains`,
      `  Cache: ${health.cacheEntries} entries (${this.cache.getStats().hitRate.toFixed(1)}% hit rate)`,
      `  Patterns: ${health.consolidatedPatterns} consolidated`,
      `  World model: ${health.worldModelObservations} observations`,
      `  Procedural: ${health.proceduralRoutines} routines`,
      `  Best model: ${this.modelSampler.bestByMean() ?? 'undetermined'}`,
      `  Best strategy: ${this.strategySampler.bestByMean() ?? 'undetermined'}`,
    ].join('\n');
  }
  serialize(): IntuitionEngineState {
    return {
      version: 1,
      thompson: this.modelSampler.serialize(),
      cache: this.cache.serialize(),
      consolidator: this.consolidator.serialize(),
      worldModel: this.worldModel.serialize(),
      proceduralTier: this.proceduralTier.serialize(),
      dreamJournal: this.dreamEngine.getJournal(),
      strategySampler: this.strategySampler.serialize(),
      prototype: this.prototype.serialize(),
      sleep: this.sleepScheduler.serialize(),
      updatedAt: new Date().toISOString(),
    };
  }
  deserialize(state: IntuitionEngineState): void {
    const validated = validateIntuitionStateObject(state);
    this.modelSampler.deserialize(validated.thompson);
    this.cache.deserialize(validated.cache);
    this.consolidator.deserialize(validated.consolidator);
    this.worldModel.deserialize(validated.worldModel);
    this.proceduralTier.deserialize(validated.proceduralTier);
    this.dreamEngine.restoreJournal(validated.dreamJournal ?? []);
    if (validated.strategySampler) this.strategySampler.deserialize(validated.strategySampler);
    if (validated.prototype) this.prototype.deserialize(validated.prototype);
    if (validated.sleep) this.sleepScheduler.deserialize(validated.sleep);
    Logger.info('IntuitionEngine', `Loaded engine state from ${validated.updatedAt}`);
  }
  static defaultStatePath(): string { return join(homedir(), '.sinter', 'intuition', 'engine-state.json'); }
  async load(filePath: string = IntuitionEngine.defaultStatePath()): Promise<boolean> {
    const key = canonicalStorePath(filePath);
    let raw: string;
    try {
      raw = await readFile(key, 'utf-8');
    } catch (err) {
      if (isEnoent(err)) {
        this.blockedSavePaths.delete(key);
        return false;
      }
      this.blockedSavePaths.add(key);
      Logger.warn('IntuitionEngine', 'Failed to load persisted state:', err);
      return false;
    }
    const applyWithRollback = (validated: IntuitionEngineState): void => {
      const prev = this.serialize();
      try {
        this.deserialize(validated);
      } catch (e) {
        this.deserialize(prev);
        throw e;
      }
    };
    try {
      const validated = validateIntuitionStateObject(JSON.parse(raw));
      applyWithRollback(validated);
      this.blockedSavePaths.delete(key);
      return true;
    } catch (err) {
      try {
        await mkdir(dirname(key), { recursive: true });
        const recovered = await withFileLock(`${key}.lock`, async () => {
          let latestRaw: string;
          try {
            latestRaw = await readFile(key, 'utf-8');
          } catch (readErr) {
            if (isEnoent(readErr)) return 'missing' as const;
            throw readErr;
          }
          try {
            const candidate = validateIntuitionStateObject(JSON.parse(latestRaw));
            applyWithRollback(candidate);
            return 'applied' as const;
          } catch {
            const target = nextQuarantinePath(key, '-');
            try {
              await rename(key, target);
              Logger.warn('IntuitionEngine', `Quarantined corrupt state ${key} to ${target}`);
            } catch (renameErr) {
              if (!isEnoent(renameErr)) throw renameErr;
            }
            return 'quarantined' as const;
          }
        });
        if (recovered === 'missing' || recovered === 'quarantined') {
          this.blockedSavePaths.delete(key);
          return false;
        }
        this.blockedSavePaths.delete(key);
        return true;
      } catch (quarantineErr) {
        this.blockedSavePaths.add(key);
        Logger.warn('IntuitionEngine', `Could not quarantine corrupt state ${key}:`, quarantineErr ?? err);
        return false;
      }
    }
  }
  async save(filePath: string = IntuitionEngine.defaultStatePath()): Promise<void> {
    const key = canonicalStorePath(filePath);
    if (this.blockedSavePaths.has(key)) {
      throw new Error(`INTUITION_STATE_BLOCKED: refusing to overwrite unreadable/unquarantined state ${filePath}`);
    }
    await writeValidatedJson(key, this.serialize(), validateIntuitionStateObject);
  }
  reset(): void {
    this.modelSampler.reset();
    this.strategySampler.reset();
    this.prototype.reset();
    this.cache.reset();
    this.consolidator.reset();
    this.worldModel.reset();
    this.proceduralTier.reset();
    this.dreamEngine.reset();
    this.sleepScheduler.reset();
  }
  private registerStores(): void {
    this.memoryBudget.registerStore('cache', {
      getSize: () => this.cache.getStats().size,
      getItems: () => this.cache.getAllEntries().map(e => ({ id: e.key, lastUpdated: new Date(e.createdAt).toISOString(), quality: e.assessment.score, })),
      evict: (ids) => this.cache.deleteByKeys(ids),
    }, { maxSize: 500 });
    this.memoryBudget.registerStore('patterns', {
      getSize: () => this.consolidator.patternCount,
      getItems: () => this.consolidator.getAllPatterns().map(p => ({ id: p.key, lastUpdated: p.lastUpdated, quality: p.avgQuality, })),
      evict: (ids) => this.consolidator.removePatterns(ids),
    }, { maxSize: 200 });
    this.memoryBudget.registerStore('routines', {
      getSize: () => this.proceduralTier.routineCount,
      getItems: () => this.proceduralTier.getAllRoutines().map(r => ({ id: r.key, lastUpdated: r.lastApplied, quality: r.expectedQuality, reinforcementCount: r.totalApplications, })),
      evict: (ids) => this.proceduralTier.removeRoutines(ids),
    }, { maxSize: 50 });
  }
  private computeOverallConfidence(signals: IntuitionSignal[]): number {
    if (signals.length === 0) return 0;
    const avgValue = signals.reduce((sum, s) => sum + s.value, 0) / signals.length;
    const countFactor = Math.min(1, this.modelSampler.totalPulls / 20);
    return avgValue * 0.7 + countFactor * 0.3;
  }
  private buildExplanation(
    domain: string, score: number, confidence: number, model: string | null, strategy: string | null, signals: IntuitionSignal[],
  ): string {
    const signalSummary = signals
      .map(s => `${s.name}=${s.value.toFixed(2)}`)
      .join(', ');
    return [
      `Intuition: domain=${domain}, score=${score.toFixed(2)}, confidence=${confidence.toFixed(2)}`,
      `  model=${model ?? 'undetermined'}, strategy=${strategy ?? 'undetermined'}`,
      `  signals: [${signalSummary}]`,
    ].join('\n');
  }
}
