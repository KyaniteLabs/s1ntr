import type { LLMClientLike } from './SemanticExtractor.js';
import type { MultiModelConfig } from '../config/ConfigLoader.js';
import { formatError } from '../utils/errors.js';
import { Logger } from '../utils/Logger.js';
export type TaskType = | 'extraction' | 'shredding' | 'collision' | 'scoring' | 'soup' | 'general';
export interface Task {
  type: TaskType;
  systemPrompt: string;
  userPrompt: string;
  complexity?: 'simple' | 'medium' | 'complex';
  priority?: 'low' | 'normal' | 'high';
  signal?: AbortSignal;
  domain?: string;
}
export interface ModelResponse {
  code: string;
  success: boolean;
  error?: string;
  model: 'primary' | 'secondary' | 'ensemble' | 'speculative';
  confidence?: number;
  latencyMs?: number;
  qualityScore?: number;
}
interface ModelWrapper { client: LLMClientLike; name: 'primary' | 'secondary'; }
export interface ModelPerformanceRecord { model: 'primary' | 'secondary'; domain: string; prompt: string; score: number; timestamp: number; }
export interface BetaDistribution { alpha: number; beta: number; }
export interface BanditArm { model: 'primary' | 'secondary'; distribution: BetaDistribution; totalPulls: number; totalReward: number; }
export interface ThompsonConfig { minExplorationPulls: number; explorationMode: boolean; successThreshold: number; maxHistoryPerModel: number; }
export type UniformRng = () => number;
export function sampleBeta(alpha: number, beta: number, rng: UniformRng = Math.random): number {
  if (!Number.isFinite(alpha) || !Number.isFinite(beta) || alpha <= 0 || beta <= 0) {
    throw new RangeError(`sampleBeta: invalid parameters alpha=${alpha}, beta=${beta}`);
  }
  const x = sampleGamma(alpha, 1, rng);
  const y = sampleGamma(beta, 1, rng);
  return x / (x + y);
}
function sampleGamma(shape: number, scale: number, rng: UniformRng): number {
  if (shape < 1) {
    const u = rng();
    return sampleGamma(1 + shape, scale, rng) * Math.pow(u, 1 / shape);
  }
  const d = shape - 1 / 3;
  const c = 1 / Math.sqrt(9 * d);
  for (;;) {
    const x = sampleNormal(rng);
    let v = 1 + c * x;
    if (v <= 0) continue;
    v = v * v * v;
    const u = rng();
    if (u < 1 - 0.0331 * x * x * x * x) { return d * v * scale; }
    if (Math.log(u) < 0.5 * x * x + d * (1 - v + Math.log(v))) { return d * v * scale; }
  }
}
function sampleNormal(rng: UniformRng): number {
  const u1 = 1 - rng();
  const u2 = rng();
  return Math.sqrt(-2 * Math.log(u1)) * Math.cos(2 * Math.PI * u2);
}
export class ModelRouter implements LLMClientLike {
  private primary: ModelWrapper;
  private secondary?: ModelWrapper;
  private config: MultiModelConfig['routing'];
  private thompsonConfig: ThompsonConfig;
  private arms: Map<'primary' | 'secondary', BanditArm>;
  private performanceHistory: ModelPerformanceRecord[];
  private recentScores: number[];
  private stagnationWindowSize: number;
  private stagnationThreshold: number;
  constructor(
    primaryClient: LLMClientLike, secondaryClient: LLMClientLike | undefined, config: MultiModelConfig
  ) {
    this.primary = { client: primaryClient, name: 'primary' };
    this.secondary = secondaryClient ? { client: secondaryClient, name: 'secondary' } : undefined;
    this.config = config.routing;
    this.thompsonConfig = { minExplorationPulls: 10, explorationMode: false, successThreshold: 0.7, maxHistoryPerModel: 100, };
    this.arms = new Map();
    this.arms.set('primary', { model: 'primary', distribution: { alpha: 1, beta: 1 }, totalPulls: 0, totalReward: 0, });
    if (this.secondary) { this.arms.set('secondary', { model: 'secondary', distribution: { alpha: 1, beta: 1 }, totalPulls: 0, totalReward: 0, }); }
    this.performanceHistory = [];
    this.recentScores = [];
    this.stagnationWindowSize = 20;
    this.stagnationThreshold = 0.05;
  }
  async generate(systemPrompt: string, userPrompt: string, signal?: AbortSignal): Promise<ModelResponse> {
    const task: Task = { type: 'general', systemPrompt, userPrompt, signal, };
    return await this.route(task);
  }
  async route(task: Task): Promise<ModelResponse> {
    switch (this.config.mode) {
      case 'cascade':
        return await this.cascadeRoute(task);
      case 'speculative':
        return await this.speculativeDecode(task);
      case 'ensemble':
        return await this.ensembleGenerate(task);
      case 'specialized':
        return await this.specializedRoute(task);
      case 'thompson':
        return await this.thompsonRoute(task);
      default:
        return await this.thompsonRoute(task);
    }
  }
  private async thompsonRoute(task: Task): Promise<ModelResponse> {
    const startTime = Date.now();
    const domain = task.domain || 'general';
    const selectedModel = this.selectModelThompson();
    const model = selectedModel === 'primary' ? this.primary : this.secondary;
    if (!model) {
      const result = await this.callModel(this.primary, task.systemPrompt, task.userPrompt, task.signal);
      const response: ModelResponse = { ...result, model: 'primary', latencyMs: Date.now() - startTime, };
      this.updateAfterGeneration('primary', domain, task.userPrompt, response);
      return response;
    }
    Logger.info('ModelRouter', `Thompson Sampling selected: ${selectedModel}`);
    const result = await this.callModel(model, task.systemPrompt, task.userPrompt, task.signal);
    const response: ModelResponse = { ...result, model: selectedModel, latencyMs: Date.now() - startTime, };
    this.updateAfterGeneration(selectedModel, domain, task.userPrompt, response);
    return response;
  }
  private selectModelThompson(): 'primary' | 'secondary' {
    if (this.thompsonConfig.explorationMode) {
      const primaryPulls = this.arms.get('primary')?.totalPulls || 0;
      const secondaryPulls = this.arms.get('secondary')?.totalPulls || 0;
      if (this.secondary && secondaryPulls < primaryPulls) { return 'secondary'; }
      return 'primary';
    }
    if (!this.secondary) { return 'primary'; }
    const primaryArm = this.arms.get('primary')!;
    const secondaryArm = this.arms.get('secondary')!;
    if (primaryArm.totalPulls < this.thompsonConfig.minExplorationPulls) { return 'primary'; }
    if (secondaryArm.totalPulls < this.thompsonConfig.minExplorationPulls) { return 'secondary'; }
    const primarySample = sampleBeta(primaryArm.distribution.alpha, primaryArm.distribution.beta);
    const secondarySample = sampleBeta(secondaryArm.distribution.alpha, secondaryArm.distribution.beta);
    Logger.debug('ModelRouter', `Thompson samples - primary: ${primarySample.toFixed(4)}, secondary: ${secondarySample.toFixed(4)}`);
    return primarySample >= secondarySample ? 'primary' : 'secondary';
  }
  private updateAfterGeneration(
    model: 'primary' | 'secondary', domain: string, prompt: string, response: ModelResponse
  ): void {
    const qualityScore = this.calculateQualityScore(response);
    response.qualityScore = qualityScore;
    const record: ModelPerformanceRecord = {
      model,
      domain,
      prompt: prompt.slice(0, 200), // Truncate for storage
      score: qualityScore,
      timestamp: Date.now(),
    };
    this.performanceHistory.push(record);
    this.trimHistory();
    const arm = this.arms.get(model);
    if (arm) {
      arm.totalPulls++;
      arm.totalReward += qualityScore;
      if (qualityScore >= this.thompsonConfig.successThreshold) { arm.distribution.alpha += 1; } else { arm.distribution.beta += 1; }
      Logger.debug('ModelRouter', `Updated ${model} arm: α=${arm.distribution.alpha}, β=${arm.distribution.beta}`);
    }
    this.recentScores.push(qualityScore);
    if (this.recentScores.length > this.stagnationWindowSize) { this.recentScores.shift(); }
    this.detectStagnation();
  }
  private calculateQualityScore(response: ModelResponse): number {
    let score = 0;
    if (response.success) { score += 0.7; }
    if (response.code && response.code.length > 0) {
      const codeLength = response.code.length;
      const hasStructure = response.code.includes('function') || response.code.includes('class') || response.code.includes('const') || response.code.includes('let') ||
                          response.code.includes('var');
      const lengthScore = codeLength > 50 && codeLength < 5000 ? 0.15 : 0.05;
      const structureScore = hasStructure ? 0.15 : 0;
      score += lengthScore + structureScore;
    }
    return Math.min(1, Math.max(0, score));
  }
  private detectStagnation(): void {
    if (this.recentScores.length < this.stagnationWindowSize) { return; }
    const mean = this.recentScores.reduce((a, b) => a + b, 0) / this.recentScores.length;
    const variance = this.recentScores.reduce((sum, score) => sum + Math.pow(score - mean, 2), 0) / this.recentScores.length;
    const stdDev = Math.sqrt(variance);
    const isStagnating = stdDev < this.stagnationThreshold;
    if (isStagnating && !this.thompsonConfig.explorationMode) {
      Logger.info('ModelRouter', `Stagnation detected (stdDev: ${stdDev.toFixed(4)}), enabling exploration mode`);
      this.thompsonConfig.explorationMode = true;
      const cooldown = setTimeout(() => { this.thompsonConfig.explorationMode = false; Logger.info('ModelRouter', 'Exploration mode disabled'); }, 60000);
      cooldown.unref?.();
    }
  }
  private trimHistory(): void {
    const maxTotal = this.thompsonConfig.maxHistoryPerModel * 2;
    if (this.performanceHistory.length > maxTotal) {
      this.performanceHistory.sort((a, b) => b.timestamp - a.timestamp);
      this.performanceHistory = this.performanceHistory.slice(0, maxTotal);
    }
  }
  private async cascadeRoute(task: Task): Promise<ModelResponse> {
    const startTime = Date.now();
    const primaryResult = await this.callModel(this.primary, task.systemPrompt, task.userPrompt, task.signal);
    const shouldEscalate =
      !primaryResult.success || (primaryResult.confidence !== undefined && primaryResult.confidence < (this.config.confidenceThreshold ?? 0.8)) ||
      task.complexity === 'complex' ||
      task.priority === 'high';
    if (shouldEscalate && this.secondary) {
      Logger.info('ModelRouter', `Escalating to secondary model (reason: ${!primaryResult.success ? 'failure' : 'low confidence/complexity'})`);
      const secondaryResult = await this.callModel(this.secondary, task.systemPrompt, task.userPrompt, task.signal);
      return { ...secondaryResult, model: 'secondary', latencyMs: Date.now() - startTime, };
    }
    return { ...primaryResult, model: 'primary', latencyMs: Date.now() - startTime, };
  }
  private async speculativeDecode(task: Task): Promise<ModelResponse> {
    if (!this.secondary) { return await this.cascadeRoute(task); }
    const startTime = Date.now();
    const primaryPromise = this.callModel(this.primary, task.systemPrompt, task.userPrompt, task.signal);
    const primaryResult = await primaryPromise;
    if (!primaryResult.success) {
      Logger.info('ModelRouter', 'Speculative: primary failed, falling back to secondary directly');
      const secondaryResult = await this.callModel(this.secondary, task.systemPrompt, task.userPrompt, task.signal);
      return { ...secondaryResult, model: 'secondary', latencyMs: Date.now() - startTime, };
    }
    const secondaryResult = await this.callModel(
      this.secondary,
      task.systemPrompt,
      `${task.userPrompt}\n\nPrimary draft to verify:\n${primaryResult.code}`,
      task.signal
    );
    const similarity = this.calculateSimilarity(primaryResult.code, secondaryResult.code);
    const winner = similarity > 0.85 ? primaryResult : secondaryResult;
    const winnerModel = similarity > 0.85 ? 'primary (verified)' : 'secondary (corrected)';
    Logger.info('ModelRouter', `Speculative: ${winnerModel} won (agreement=${similarity.toFixed(2)})`);
    return { ...winner, model: 'speculative', confidence: similarity, latencyMs: Date.now() - startTime, };
  }
  private async ensembleGenerate(task: Task): Promise<ModelResponse> {
    if (!this.secondary) { return await this.cascadeRoute(task); }
    const startTime = Date.now();
    const [primaryResult, secondaryResult] = await Promise.all([this.callModel(this.primary, task.systemPrompt, task.userPrompt, task.signal), this.callModel(this.secondary, task.systemPrompt, task.userPrompt, task.signal),]);
    if (primaryResult.success && secondaryResult.success) {
      const similarity = this.calculateSimilarity(primaryResult.code, secondaryResult.code);
      if (similarity > 0.8) {
        Logger.info('ModelRouter', `Ensemble: high agreement (${similarity.toFixed(2)}), using primary`);
        return { ...primaryResult, model: 'ensemble', confidence: similarity, latencyMs: Date.now() - startTime, };
      } else {
        Logger.info('ModelRouter', `Ensemble: low agreement (${similarity.toFixed(2)}), using secondary`);
        return { ...secondaryResult, model: 'ensemble', confidence: similarity, latencyMs: Date.now() - startTime, };
      }
    }
    if (secondaryResult.success) { return { ...secondaryResult, model: 'ensemble', latencyMs: Date.now() - startTime }; }
    return { ...primaryResult, model: 'ensemble', latencyMs: Date.now() - startTime };
  }
  private async specializedRoute(task: Task): Promise<ModelResponse> {
    const startTime = Date.now();
    const useSecondary = this.shouldUseSecondaryForTask(task);
    const model = useSecondary ? this.secondary : this.primary;
    if (!model) {
      const result = await this.callModel(this.primary, task.systemPrompt, task.userPrompt, task.signal);
      return { ...result, model: 'primary', latencyMs: Date.now() - startTime };
    }
    const result = await this.callModel(model, task.systemPrompt, task.userPrompt, task.signal);
    return { ...result, model: model.name, latencyMs: Date.now() - startTime };
  }
  private shouldUseSecondaryForTask(task: Task): boolean {
    if (!this.secondary) return false;
    const powerfulTasks: TaskType[] = ['collision', 'soup'];
    const fastTasks: TaskType[] = ['extraction', 'shredding', 'scoring'];
    if (powerfulTasks.includes(task.type)) return true;
    if (fastTasks.includes(task.type)) return false;
    return task.complexity === 'complex' || task.priority === 'high';
  }
  private async callModel(
    model: ModelWrapper, systemPrompt: string, userPrompt: string, signal?: AbortSignal
  ): Promise<Omit<ModelResponse, 'model' | 'latencyMs'>> {
    try {
      const result = await model.client.generate(systemPrompt, userPrompt, signal);
      return { code: result.code, success: result.success, error: (result as { error?: string }).error, };
    } catch (error) { return { code: '', success: false, error: formatError('ModelRouter', error), }; }
  }
  private calculateSimilarity(text1: string, text2: string): number {
    if (!text1 || !text2) return 0;
    const bigrams1 = this.toBigrams(text1.toLowerCase());
    const bigrams2 = this.toBigrams(text2.toLowerCase());
    if (bigrams1.size === 0 && bigrams2.size === 0) return 0;
    let intersectionSize = 0;
    for (const bigram of bigrams1) {
      if (bigrams2.has(bigram)) intersectionSize++;
    }
    const unionSize = bigrams1.size + bigrams2.size - intersectionSize;
    return unionSize > 0 ? intersectionSize / unionSize : 0;
  }
  private toBigrams(text: string): Set<string> {
    const normalized = text.replace(/\s+/g, ' ').trim();
    const bigrams = new Set<string>();
    for (let i = 0; i < normalized.length - 1; i++) { bigrams.add(normalized[i] + normalized[i + 1]); }
    return bigrams;
  }
  getStats() {
    const armStats: Record<string, { alpha: number; beta: number; pulls: number; reward: number }> = {};
    for (const [name, arm] of this.arms) { armStats[name] = { alpha: arm.distribution.alpha, beta: arm.distribution.beta, pulls: arm.totalPulls, reward: arm.totalReward, }; }
    return {
      mode: this.config.mode,
      confidenceThreshold: this.config.confidenceThreshold,
      hasSecondary: !!this.secondary,
      thompson: { arms: armStats, explorationMode: this.thompsonConfig.explorationMode, historySize: this.performanceHistory.length, },
    };
  }
  getPerformanceHistory(): ModelPerformanceRecord[] { return [...this.performanceHistory]; }
  getArms(): Map<'primary' | 'secondary', BanditArm> {
    const result = new Map<'primary' | 'secondary', BanditArm>();
    this.arms.forEach((value, key) => { result.set(key, value); });
    return result;
  }
  enableExplorationMode(): void {
    this.thompsonConfig.explorationMode = true;
    Logger.info('ModelRouter', 'Exploration mode enabled manually');
  }
  disableExplorationMode(): void {
    this.thompsonConfig.explorationMode = false;
    Logger.info('ModelRouter', 'Exploration mode disabled manually');
  }
  resetBandit(): void {
    this.arms.set('primary', { model: 'primary', distribution: { alpha: 1, beta: 1 }, totalPulls: 0, totalReward: 0, });
    if (this.secondary) { this.arms.set('secondary', { model: 'secondary', distribution: { alpha: 1, beta: 1 }, totalPulls: 0, totalReward: 0, }); }
    this.performanceHistory = [];
    this.recentScores = [];
    this.thompsonConfig.explorationMode = false;
  }
}
