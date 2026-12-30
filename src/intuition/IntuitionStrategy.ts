import type { ScoringStrategy, ScoringInput, ScoringResult } from '../core/ScoringEngine.js';
import { ThompsonSampler, armName, inDomain } from './ThompsonSampler.js';
import { DomainPrototype } from './DomainPrototype.js';
import { IntuitionCache } from './IntuitionCache.js';
import { Logger } from '../utils/Logger.js';
export interface IntuitionConfig { minPrototypeExamples?: number; prototypeWeight?: number; noveltyWeight?: number; thompsonWeight?: number; debug?: boolean; }
const DEFAULT_INTUITION_CONFIG: Required<IntuitionConfig> = { minPrototypeExamples: 3, prototypeWeight: 0.4, noveltyWeight: 0.3, thompsonWeight: 0.3, debug: true, };
export interface IntuitionSignal { name: string; value: number; reason: string; }
export interface IntuitionAssessment { score: number; confidence: number; signals: IntuitionSignal[]; recommendation?: string; }
export class IntuitionStrategy implements ScoringStrategy {
  readonly name = 'intuition';
  private readonly prototype: DomainPrototype;
  private readonly modelSampler: ThompsonSampler<string>;
  private readonly strategySampler: ThompsonSampler<string>;
  private readonly cache: IntuitionCache | null;
  private readonly config: Required<IntuitionConfig>;
  private lastAssessment: IntuitionAssessment | null = null;
  constructor(
    prototype: DomainPrototype, modelSampler: ThompsonSampler<string>, strategySampler: ThompsonSampler<string>, config?: IntuitionConfig, cache?: IntuitionCache,
  ) {
    this.prototype = prototype;
    this.modelSampler = modelSampler;
    this.strategySampler = strategySampler;
    this.config = { ...DEFAULT_INTUITION_CONFIG, ...config };
    this.cache = cache ?? null;
  }
  // eslint-disable-next-line @typescript-eslint/require-await
  async score(input: ScoringInput): Promise<ScoringResult> {
    const domain = input.domain ?? 'p5';
    if (this.cache) {
      const cached = this.cache.get(domain, input.output);
      if (cached) {
        this.lastAssessment = cached;
        if (this.config.debug) {
          Logger.info('IntuitionStrategy', `Cache hit for ${domain} (score: ${cached.score.toFixed(3)})`);
        }
        return {
          score: cached.score,
          dimensions: { intuition: cached.score, novelty: cached.signals.find(s => s.name === 'novelty')?.value ?? 0.5, },
          strategy: this.name,
          issues: cached.signals.filter(s => s.value < 0.3).map(s => `Low ${s.name}: ${s.reason}`),
          report: { signals: cached.signals, recommendation: cached.recommendation ?? '', confidence: cached.confidence, },
        };
      }
    }
    const signals: IntuitionSignal[] = [];
    let totalScore = 0;
    let totalConfidence = 0;
    let confidenceDivisor = 0;
    const prototypeScore = this.computePrototypeSignal(domain, input.output);
    const prototypeReady = this.prototype.isReady(domain, this.config.minPrototypeExamples);
    if (prototypeReady) {
      signals.push({
        name: 'prototype',
        value: prototypeScore,
        reason: `Domain prototype distance: ${prototypeScore.toFixed(3)} (${domain}, ${this.prototype.getCentroid(domain)?.exampleCount ?? 0} examples)`,
      });
      totalScore += prototypeScore * this.config.prototypeWeight;
      totalConfidence += 1;
      confidenceDivisor++;
    } else {
      signals.push({
        name: 'prototype',
        value: 0.5,
        reason: `Insufficient prototype data for ${domain} (need ${this.config.minPrototypeExamples})`,
      });
      totalScore += 0.5 * this.config.prototypeWeight;
      totalConfidence += 0.3;
      confidenceDivisor++;
    }
    const noveltyScore = this.computeNoveltySignal(input.output, input.previousOutputs ?? []);
    signals.push({
      name: 'novelty',
      value: noveltyScore,
      reason: noveltyScore > 0.6
        ? `High novelty (${noveltyScore.toFixed(3)}) — explores new territory`
        : `Low novelty (${noveltyScore.toFixed(3)}) — similar to past outputs`,
    });
    totalScore += noveltyScore * this.config.noveltyWeight;
    totalConfidence += noveltyScore > 0.3 ? 1 : 0.5;
    confidenceDivisor++;
    const thompsonScore = this.computeThompsonSignal(domain);
    signals.push({
      name: 'thompson_confidence',
      value: thompsonScore,
      reason: thompsonScore > 0.7
        ? `High Thompson confidence (${thompsonScore.toFixed(3)}) — model selection well-calibrated`
        : `Low Thompson confidence (${thompsonScore.toFixed(3)}) — still exploring`,
    });
    totalScore += thompsonScore * this.config.thompsonWeight;
    totalConfidence += this.modelSampler.isReady(inDomain(domain)) ? 1 : 0.3;
    confidenceDivisor++;
    const score = Math.min(1, Math.max(0, totalScore));
    const confidence = confidenceDivisor > 0 ? totalConfidence / confidenceDivisor : 0;
    const recommendation = this.buildRecommendation(domain, signals);
    this.lastAssessment = { score, confidence, signals, recommendation };
    if (this.cache) { this.cache.set(domain, input.output, this.lastAssessment); }
    if (this.config.debug) {
      Logger.info('IntuitionStrategy', `Intuition: ${score.toFixed(3)} (confidence: ${confidence.toFixed(3)}) for ${domain}`);
      Logger.debug('IntuitionStrategy', `Signals: ${signals.map(s => `${s.name}=${s.value.toFixed(3)}`).join(', ')}`);
    }
    return {
      score,
      dimensions: { intuition: score, novelty: noveltyScore, },
      strategy: this.name,
      issues: signals.filter(s => s.value < 0.3).map(s => `Low ${s.name}: ${s.reason}`),
      report: { signals, recommendation, confidence, },
    };
  }
  getLastAssessment(): IntuitionAssessment | null { return this.lastAssessment; }
  getModelSampler(): ThompsonSampler<string> { return this.modelSampler; }
  getStrategySampler(): ThompsonSampler<string> { return this.strategySampler; }
  getCache(): IntuitionCache | null { return this.cache; }
  private computePrototypeSignal(domain: string, output: string): number {
    const centroid = this.prototype.getCentroid(domain);
    if (!centroid) return 0.5;
    const lineCount = output.split('\n').length;
    const hasComments = /\/\/.*creative|\/\/.*effect|\/\/.*animation/.test(output);
    const hasInteraction = /mouseX|mouseY|frameCount|keyIsPressed|millis/.test(output);
    const hasFunctions = /\bfunction\s+\w+/.test(output);
    const hasClasses = /\bclass\s+\w+/.test(output);
    const hasColor = /color\(|fill\(|stroke\(|background\(/.test(output);
    const hasLoop = /\bfor\s*\(|\bwhile\s*\(/.test(output);
    const techniqueCount = [hasComments, hasInteraction, hasFunctions, hasClasses, hasColor, hasLoop] .filter(Boolean).length;
    const lengthScore = Math.min(1, lineCount / 100);
    const techniqueScore = techniqueCount / 6;
    return 0.5 * lengthScore + 0.5 * techniqueScore;
  }
  private computeNoveltySignal(output: string, previousOutputs: string[]): number {
    if (previousOutputs.length === 0) return 1.0;
    const outputTokens = new Set(output.toLowerCase().split(/\s+/));
    let maxSimilarity = 0;
    for (const prev of previousOutputs.slice(-5)) { // Compare with last 5
      const prevTokens = new Set(prev.toLowerCase().split(/\s+/));
      const intersection = new Set([...outputTokens].filter(t => prevTokens.has(t)));
      const union = new Set([...outputTokens, ...prevTokens]);
      const jaccard = union.size > 0 ? intersection.size / union.size : 0;
      maxSimilarity = Math.max(maxSimilarity, jaccard);
    }
    return 1 - maxSimilarity;
  }
  private computeThompsonSignal(domain: string): number {
    if (!this.modelSampler.isReady(inDomain(domain))) return 0.5;
    const best = this.modelSampler.bestByMean(inDomain(domain));
    if (!best) return 0.5;
    return this.modelSampler.getConfidence(best);
  }
  private buildRecommendation(domain: string, signals: IntuitionSignal[]): string {
    const parts: string[] = [`domain: ${domain}`];
    const bestModel = this.modelSampler.bestByMean(inDomain(domain));
    if (bestModel) {
      const confidence = this.modelSampler.getConfidence(bestModel);
      const stats = this.modelSampler.getArmStats(bestModel);
      if (stats) {
        parts.push(`model: ${armName(bestModel)} (α=${stats.alpha}, β=${stats.beta}, confidence=${confidence.toFixed(2)})`);
      }
    }
    const bestStrategy = this.strategySampler.bestByMean(inDomain(domain));
    if (bestStrategy) {
      parts.push(`strategy: ${armName(bestStrategy)}`);
    }
    const signalSummary = signals
      .map(s => `${s.name}=${s.value.toFixed(2)}`)
      .join(', ');
    parts.push(`intuition signals: ${signalSummary}`);
    return parts.join(' | ');
  }
}
