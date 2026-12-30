import crypto from 'node:crypto';
import type { CompostConfig, CompostFragment, SoupState } from './types.js';
import { SoupStateManager } from './SoupStateManager.js';
import { SeedBank } from './SeedBank.js';
import { FragmentScorer } from './FragmentScorer.js';
import { FitnessCombiner } from '../evolution/FitnessCombiner.js';
import { MapElites } from '../evolution/MapElites.js';
import { eventBus, EventTypes } from '../core/EventBus.js';
import type { LLMClientLike } from './SemanticExtractor.js';
import { Logger } from '../utils/Logger.js';
import { SymbolicCreativeLanguage } from '../brain/SymbolicCreativeLanguage.js';
import { expandNotation } from '../swarm/CreativeNotation.js';
import { MetabolicEntropyEngine } from '../entropy/MetabolicEntropyEngine.js';
import { deriveCompostProvenance } from './CompostProvenance.js';
export class CompostSoup {
  private config: CompostConfig;
  private llm: LLMClientLike;
  private entropy: MetabolicEntropyEngine;
  private stateManager: SoupStateManager;
  private seedBank: SeedBank;
  private scorer: FragmentScorer;
  private fitnessCombiner: FitnessCombiner;
  private mapElites: MapElites;
  private abortController: AbortController | null = null;
  private readonly activeControllers = new Set<AbortController>();
  private lastCycleMergeFailed = false;
  private notationLang: SymbolicCreativeLanguage;
  constructor(config: CompostConfig, llm: LLMClientLike, entropy: MetabolicEntropyEngine) {
    this.config = config;
    this.llm = llm;
    if (!entropy) { throw new Error('CompostSoup: entropy engine is required'); }
    this.entropy = entropy;
    this.stateManager = new SoupStateManager(config);
    this.seedBank = new SeedBank(config);
    this.scorer = new FragmentScorer(config, llm);
    this.fitnessCombiner = new FitnessCombiner(config.fitnessWeights);
    this.mapElites = new MapElites(config.mapElitesDims ?? [10, 10]);
    this.notationLang = new SymbolicCreativeLanguage();
    void this.fitnessCombiner;
    void this.mapElites;
  }
  async cycle(fragments: CompostFragment[]): Promise<SoupState> {
    this.lastCycleMergeFailed = false;
    let state = await this.stateManager.load();
    eventBus.emit(EventTypes.COMPOST_STAGE, 'CompostSoup', { stage: 'soup-cycle', message: `Soup cycle: ${fragments.length} fragments, ${[...new Set(fragments.map(f => f.domain))].length} domains` });
    const domains = [...new Set(fragments.map(f => f.domain))];
    if (domains.length < 2 || fragments.length < 2) { return state; }
    const domainA = domains[this.entropy.nextInt(domains.length)];
    const otherDomains = domains.filter(d => d !== domainA);
    const domainB = otherDomains[this.entropy.nextInt(otherDomains.length)];
    const fragsA = fragments.filter(f => f.domain === domainA);
    const fragsB = fragments.filter(f => f.domain === domainB);
    if (fragsA.length === 0 || fragsB.length === 0) return state;
    const fragA = fragsA[this.entropy.nextInt(fragsA.length)];
    const fragB = fragsB[this.entropy.nextInt(fragsB.length)];
    let offspringContent: string;
    try {
      offspringContent = await this.mergeViaLLM(fragA, fragB);
    } catch (mergeErr) {
      this.lastCycleMergeFailed = true;
      Logger.warn('CompostSoup', `LLM merge failed, skipping offspring: ${mergeErr instanceof Error ? mergeErr.message : String(mergeErr)}`);
      return state;
    }
    const offspring: CompostFragment = {
      id: `offspring-${crypto.randomBytes(6).toString('hex')}`,
      source: `soup:${fragA.id}+${fragB.id}`,
      domain: 'cross-domain',
      layer: 'semantic',
      content: offspringContent,
      metadata: {
        fileType: 'soup',
        timestamp: new Date().toISOString(),
        hash: crypto.createHash('sha256').update(offspringContent).digest('hex'),
        size: offspringContent.length,
        extractedAt: new Date().toISOString(),
      },
      tags: [domainA, domainB, 'offspring'],
      provenance: deriveCompostProvenance([fragA, fragB]),
    };
    const score = await this.scorer.score(offspring);
    offspring.score = score.total;
    eventBus.emit(EventTypes.COMPOST_SCORE, 'CompostSoup', { fragmentId: offspring.id, domain: 'cross-domain', total: score.total });
    state = this.stateManager.updateGeneration(state);
    state = this.stateManager.replaceWorst(state, offspring);
    state = this.stateManager.updateHeatmap(state, domainA, domainB, score.total);
    if (score.judgment !== 'llm-failed' && score.total >= this.config.soupSeedPromotionThreshold * 10) {
      await this.seedBank.add({
        id: offspring.id,
        content: offspring.content,
        score: score.total,
        source: { fragments: [fragA.id, fragB.id], collisionType: 'soup-offspring', domains: [domainA, domainB], },
        promotedAt: new Date().toISOString(),
        usedBy: [],
        useCount: 0,
        provenance: deriveCompostProvenance([offspring]),
      });
      eventBus.emit(EventTypes.COMPOST_SEED, 'CompostSoup', { seedId: offspring.id, score: score.total, source: `soup:${fragA.id}+${fragB.id}`, domains: [domainA, domainB] });
      state = this.stateManager.recordPromotion(state, offspring);
    }
    if (state.population.length >= 2) {
      const sorted = [...state.population].sort((a, b) => (b.score ?? 0) - (a.score ?? 0));
      const mid = Math.ceil(sorted.length / 2);
      const winners = sorted.slice(0, mid).map((f) => f.content);
      const losers = sorted.slice(mid).map((f) => f.content);
      this.notationLang.evolveNotation(winners, losers);
    }
    await this.stateManager.save(state);
    return state;
  }
  async run(fragments: CompostFragment[], signal?: AbortSignal): Promise<void> {
    if (signal?.aborted) {
      eventBus.emit(EventTypes.PROCESS_START, 'CompostSoup', { process: 'compost-soup' });
      eventBus.emit(EventTypes.PROCESS_END, 'CompostSoup', { process: 'compost-soup', success: false });
      return;
    }
    const controller = new AbortController();
    this.activeControllers.add(controller);
    this.abortController = controller;
    eventBus.emit(EventTypes.PROCESS_START, 'CompostSoup', { process: 'compost-soup' });
    const onExternalAbort = () => controller.abort();
    if (signal) { signal.addEventListener('abort', onExternalAbort, { once: true }); }
    let consecutiveFailures = 0;
    let failedOut = false;
    const MAX_CONSECUTIVE_FAILURES = 5;
    try {
      while (!controller.signal.aborted) {
        try {
          await this.cycle(fragments);
          if (this.lastCycleMergeFailed) {
            throw new Error('CompostSoup cycle LLM merge failed');
          }
          consecutiveFailures = 0;
        } catch (err) {
          consecutiveFailures++;
          Logger.warn('CompostSoup', 'cycle failed, continuing:', err);
          if (consecutiveFailures >= MAX_CONSECUTIVE_FAILURES) {
            failedOut = true;
            Logger.error('CompostSoup', `${MAX_CONSECUTIVE_FAILURES} consecutive cycle failures, stopping soup`);
            break;
          }
        }
        if (controller.signal.aborted) break;
        await new Promise<void>((resolve, reject) => {
          const onAbort = () => { clearTimeout(timeout); reject(new DOMException('Aborted', 'AbortError')); };
          const timeout = setTimeout(() => { controller.signal.removeEventListener('abort', onAbort); resolve(); }, this.config.soupCycleIntervalMs);
          controller.signal.addEventListener('abort', onAbort, { once: true });
        }).catch((err) => { Logger.debug('CompostSoup', 'Cycle wait aborted:', err); });
      }
    } finally {
      if (signal) signal.removeEventListener('abort', onExternalAbort);
      this.activeControllers.delete(controller);
      this.abortController = [...this.activeControllers].at(-1) ?? null;
      eventBus.emit(EventTypes.PROCESS_END, 'CompostSoup', { process: 'compost-soup', success: !failedOut && !controller.signal.aborted });
    }
  }
  stop(): void {
    for (const controller of this.activeControllers) controller.abort();
    this.activeControllers.clear();
    this.abortController?.abort();
    this.abortController = null;
  }
  isRunning(): boolean { return [...this.activeControllers].some(c => !c.signal.aborted); }
  private async mergeViaLLM(a: CompostFragment, b: CompostFragment): Promise<string> {
    if (!this.llm) {
      throw new Error(`Cannot merge fragments: no LLM client available (${a.id} + ${b.id})`);
    }
    const provenance = deriveCompostProvenance([a, b]);
    const systemPrompt =
      'You are a creative exploration engine. Combine these fragments into a novel offspring. ' + 'This transformation grants no quality authority.' + this.learnedNotationHint();
    const result = await this.llm.generate(
      systemPrompt,
      `[Lineage taint: ${provenance.taint}; ancestors: ${provenance.ancestorDigests.join(',')}]`
      + `\n[Parent A — domain: ${a.domain}]\n${a.content.slice(0, 1000)}`
      + `\n\n[Parent B — domain: ${b.domain}]\n${b.content.slice(0, 1000)}`
      + '\n\nCreate a novel offspring idea:'
    );
    if (!result.success) {
      throw new Error(`LLM merge failed for ${a.id} + ${b.id}: generation unsuccessful`);
    }
    return result.code;
  }
  private learnedNotationHint(): string {
    const NEUTRAL = 0.5;
    const MAX_TOKENS = 4;
    const stats = this.notationLang.getNotationStats();
    const favored = [...stats.entries()] .filter(([, score]) => score > NEUTRAL) .sort((x, y) => y[1] - x[1]) .slice(0, MAX_TOKENS) .map(([token]) => token);
    if (favored.length === 0) { return ''; }
    const guidance = expandNotation(favored.join(' '));
    return ` Past winning offspring favored these creative qualities — lean into them: ${guidance}.`;
  }
}
