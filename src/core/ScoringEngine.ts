import { evaluatorCall } from './EvaluatorScope.js';
import { CreativeEvaluator } from './CreativeEvaluator.js';
import { AestheticCritic } from '../aesthetic/AestheticCritic.js';
import { resolvePromptTier, tiered } from '../prompts/PromptTier.js';
import { detectProviderFromUrl } from '../harness/MultiProviderConfig.js';
import { Logger } from '../utils/Logger.js';
import { firstJsonObject, boundedEvaluatorImages, parseJudgeJson } from './EvaluatorIO.js';
export { firstJsonObject, boundedEvaluatorImages, parseJudgeJson };
import { HeuristicScorer } from '../swarm/HeuristicScorer.js';
import { quickScore } from '../collab/Scoring.js';
import { Domain } from '../types/domains.js';
import type { SwarmPersona } from '../swarm/types.js';
import type { DesignConstraints, CriticConfig, LIREvaluationContext } from '../aesthetic/types.js';
import { LLMClient } from '../llm/LLMClient.js';
import { EVALUATOR_TOOLS, createGeneratorToolExecutor } from '../harness/tools/generator-tools.js';
import { Result, ok, err } from 'neverthrow';
import { LLMError } from '../llm/errors.js';
import { DomainEvaluatorRegistry } from './evaluators/DomainEvaluatorRegistry.js';
import { RUBRIC_BANDS, reliableScoreBoostTimeoutMs, createTimeoutController, withScoringTimeout, } from './renderedEvidenceScoring.js';
export {
  sourcePaletteSummary,
  renderedEvidenceScoreTimeoutMs,
  isSlowEvaluatorProvider,
  parseBriefDifficulty,
  scoreRenderedEvidence,
  DECISION_QUALITY_LABELS,
  DECISION_VALIDITY_THRESHOLD,
  DECISION_PANEL,
  composeDecisionFrames,
  scoreRenderedEvidenceWithDecisionModel,
} from './renderedEvidenceScoring.js';
export type EvaluationStrategy = 'detailed' | 'fast' | 'heuristic' | 'fitness' | 'comprehensive' | 'keyword' | 'creative' | 'aesthetic' | 'llm';
export type EvaluationResult = ScoringResult;
export interface EvaluationContext {
  prompt?: string;
  domain?: Domain;
  criteria?: string[];
  previousOutputs?: string[];
  persona?: SwarmPersona;
  dimensionScores?: Record<string, number | undefined>;
  weights?: Record<string, number | undefined>;
  designConstraints?: DesignConstraints;
  criticConfig?: Partial<CriticConfig>;
  lirContext?: LIREvaluationContext;
}
export type ScoreDimension =
  | 'technical' | 'creative' | 'novelty' | 'aesthetic' | 'emergence' | 'interestingness' | 'constraint' | 'vocabulary' | 'codeStructure' | 'length' | 'intuition';
export interface ScoringInput {
  output: string;
  domain?: Domain;
  prompt?: string;
  previousOutputs?: string[];
  persona?: SwarmPersona;
  criteria?: string[];
  lirContext?: LIREvaluationContext;
  designConstraints?: DesignConstraints;
  criticConfig?: Partial<CriticConfig>;
  signal?: AbortSignal;
}
export interface ScoringResult {
  score: number;
  dimensions: Partial<Record<ScoreDimension, number>>;
  issues?: string[];
  strategy: string;
  violations?: Array<{ rule: string; severity: 'error' | 'warning' | 'info'; message: string }>;
  report?: unknown;
}
export interface ScoringStrategy { name: string; score(input: ScoringInput): ScoringResult | Promise<ScoringResult>; }
class ComprehensiveStrategy implements ScoringStrategy {
  name = 'comprehensive';
  private readonly domainEvaluators = DomainEvaluatorRegistry.withDefaults();
  score(input: ScoringInput): ScoringResult {
    const result = CreativeEvaluator.assess(input.output, { evaluationCriteria: input.criteria, domain: input.domain, });
    const dimensions: Partial<Record<ScoreDimension, number>> = { technical: result.technicalScore, creative: result.creativeScore, };
    if (result.noveltyScore !== undefined) dimensions.novelty = result.noveltyScore;
    if (result.aestheticScore !== undefined) dimensions.aesthetic = result.aestheticScore;
    if (result.emergenceScore !== undefined) dimensions.emergence = result.emergenceScore;
    if (result.interestingnessScore !== undefined) dimensions.interestingness = result.interestingnessScore;
    const domainEvaluation = this.domainEvaluators.evaluate(input.domain, input.output);
    return { score: result.score, dimensions, issues: result.issues, strategy: this.name, report: domainEvaluation ? { domainEvaluation } : undefined, };
  }
}
class FastStrategy implements ScoringStrategy {
  name = 'fast';
  score(input: ScoringInput): ScoringResult {
    const defaultPersona: SwarmPersona = { id: 'default', name: 'Default', displayName: 'Default', model: 'default', temperature: 0.7, maxTokens: 2000, systemPrompt: 'Evaluate creative code.', voice: 'neutral', thinkingStyle: 'balanced', votingBias: 'neutral', constraints: [], votingPower: 2, };
    const persona = input.persona ?? defaultPersona;
    const dims = HeuristicScorer.scoreOutput(input.output, persona, input.prompt ?? '', input.previousOutputs ?? [],);
    const weights = { constraint: 0.25, novelty: 0.20, length: 0.20, vocabulary: 0.20, codeStructure: 0.15 };
    const score =
      weights.constraint * dims.constraint + weights.novelty * dims.novelty + weights.length * dims.length + weights.vocabulary * dims.vocabulary +
      weights.codeStructure * dims.codeStructure;
    return {
      score,
      dimensions: { constraint: dims.constraint, novelty: dims.novelty, length: dims.length, vocabulary: dims.vocabulary, codeStructure: dims.codeStructure, },
      strategy: this.name,
    };
  }
}
class KeywordStrategy implements ScoringStrategy {
  name = 'keyword';
  score(input: ScoringInput): ScoringResult {
    const raw = quickScore(input.output, input.domain ?? Domain.EMPTY);
    return { score: Math.max(0, Math.min(1, raw)), dimensions: {}, strategy: this.name, };
  }
}
class FitnessStrategy implements ScoringStrategy {
  name = 'fitness';
  score(input: ScoringInput): ScoringResult {
    const weights = (input as FitnessInput).weights ?? {};
    const scores = (input as FitnessInput).dimensionScores ?? {};
    const entries = Object.entries(scores).filter(([, val]) => val !== undefined) as [string, number][];
    let totalWeight = 0;
    let weightedSum = 0;
    for (const [dimension, score] of entries) {
      const weight = weights[dimension] ?? weights['default'] ?? 1;
      weightedSum += score * weight;
      totalWeight += weight;
    }
    const score = totalWeight > 0 ? weightedSum / totalWeight : 0;
    const details: Record<string, number> = {};
    for (const [key, value] of entries) { details[key] = value; }
    return { score, dimensions: details, strategy: this.name };
  }
}
class CreativeStrategy implements ScoringStrategy {
  name = 'creative';
  score(input: ScoringInput): ScoringResult {
    const result = CreativeEvaluator.assess(input.output, { evaluationCriteria: ['creative', 'technical', 'novelty', 'emergence', 'interestingness'], domain: input.domain, });
    const dimensions: Partial<Record<ScoreDimension, number>> = { creative: result.creativeScore, technical: result.technicalScore, };
    if (result.noveltyScore !== undefined) dimensions.novelty = result.noveltyScore;
    if (result.emergenceScore !== undefined) dimensions.emergence = result.emergenceScore;
    if (result.interestingnessScore !== undefined) dimensions.interestingness = result.interestingnessScore;
    return {
      score: result.score,
      dimensions,
      issues: result.issues,
      strategy: this.name,
      report: { metrics: result.metrics, improvementTrajectory: (result as unknown as { improvementTrajectory?: number[] }).improvementTrajectory, },
    };
  }
}
class AestheticStrategy implements ScoringStrategy {
  name = 'aesthetic';
  private critic = new AestheticCritic();
  private llmWired = false;
  private async wireLLM(): Promise<void> {
    if (this.llmWired) return;
    try {
      const { LLMClient } = await import('../llm/LLMClient.js');
      const llm = new LLMClient({ role: 'evaluator' });
      this.critic.setLLMClient(llm as unknown as import('../aesthetic/critics/LLMJudgeCritic.js').LLMClientLike);
      this.llmWired = true;
    } catch (err) {
      Logger.warn('ScoringEngine', 'Failed to wire LLM for dual-path evaluation:', err);
      this.llmWired = false;
    }
  }
  async score(input: ScoringInput): Promise<ScoringResult> {
    await this.wireLLM();
    const report = input.domain
      ? this.critic.critique(input.output, input.criticConfig, input.lirContext, input.domain)
      : this.critic.critique(input.output, input.criticConfig, input.lirContext);
    const dimensions: Partial<Record<ScoreDimension, number>> = { aesthetic: report.score, };
    return {
      score: report.score,
      dimensions,
      strategy: this.name,
      violations: report.violations,
      report: { passed: report.passed, timestamp: report.timestamp, ...(report as unknown as Record<string, unknown>), },
    };
  }
}
export interface FitnessInput extends ScoringInput { dimensionScores?: Record<string, number | undefined>; weights?: Record<string, number | undefined>; }
export class LLMScoringStrategy implements ScoringStrategy {
  name = 'llm';
  private llm: LLMClient;
  constructor(llm?: LLMClient) { this.llm = llm ?? new LLMClient({ role: 'evaluator' }); }
  async scoreWithResult(input: ScoringInput): Promise<Result<ScoringResult, LLMError>> {
    const criteria = input.criteria?.join(', ') ?? 'technical quality, creativity, novelty';
    const config = this.llm.getConfig();
    const provider = config.provider ?? (config.baseUrl ? detectProviderFromUrl(config.baseUrl) : undefined);
    const promptTier = resolvePromptTier(config.model, provider);
    const systemPrompt = tiered({
      full: `You are an expert creative artifact evaluator. Score the artifact against the given criteria.
${RUBRIC_BANDS}
	Return ONLY a JSON object with this exact structure:
	{
	  "score": <number 0-1>,
	  "technical": <number 0-1>,
	  "creative": <number 0-1>,
	  "novelty": <number 0-1>,
	  "reasoning": "<brief explanation>",
	  "suggestions": ["<suggestion1>", ...]
	}`,
      compact: `${RUBRIC_BANDS}
Reply with ONE line of flat JSON only: {"score":0.0,"technical":0.0,"creative":0.0,"novelty":0.0,"reasoning":"...","suggestions":["..."]}. No markdown. No nested objects.`,
    }, promptTier);
    const userPrompt = `Criteria: ${criteria}\nDomain: ${input.domain ?? 'general'}\n${input.prompt ? `Prompt: ${input.prompt}\n` : ''}Artifact:\n${input.output}`;
    try {
      const toolResult = await evaluatorCall(() => this.llm.generateWithToolLoop({
        systemPrompt,
        userPrompt,
        tools: EVALUATOR_TOOLS,
        toolExecutor: createGeneratorToolExecutor(String(input.domain ?? 'general')),
        maxIterations: 2,
        signal: input.signal,
        jsonMode: promptTier === 'compact',
      }));
      const responseText = toolResult.content;
      if (!toolResult.success || !responseText) { return err(new LLMError('LLM evaluation failed: no successful response', 'scoring-engine', undefined, true)); }
      const jsonMatch = responseText.match(/\{[\s\S]*\}/);
      if (!jsonMatch) { return err(new LLMError('LLM evaluation failed: could not parse LLM response', 'scoring-engine', undefined, true)); }
      const parsed = JSON.parse(jsonMatch[0]);
      const dimensions: Partial<Record<ScoreDimension, number>> = {};
      const parsedDimensions = typeof parsed.dimensions === 'object' && parsed.dimensions ? parsed.dimensions : {};
      const technical = typeof parsed.technical === 'number' ? parsed.technical : parsedDimensions.technical;
      const creative = typeof parsed.creative === 'number' ? parsed.creative : parsedDimensions.creative;
      const novelty = typeof parsed.novelty === 'number' ? parsed.novelty : parsedDimensions.novelty;
      if (typeof technical === 'number') dimensions.technical = Math.max(0, Math.min(1, technical));
      if (typeof creative === 'number') dimensions.creative = Math.max(0, Math.min(1, creative));
      if (typeof novelty === 'number') dimensions.novelty = Math.max(0, Math.min(1, novelty));
      return ok({
        score: Math.max(0, Math.min(1, typeof parsed.score === 'number' ? parsed.score : 0.5)),
        dimensions,
        strategy: this.name,
        issues: Array.isArray(parsed.suggestions) ? parsed.suggestions : [],
        report: { reasoning: parsed.reasoning || '' },
      });
    } catch (error) {
      Logger.warn('ScoringEngine', 'LLM evaluation parse failed:', error);
      return err(new LLMError('LLM evaluation error', 'scoring-engine', undefined, true));
    }
  }
  async score(input: ScoringInput): Promise<ScoringResult> {
    const result = await this.scoreWithResult(input);
    return result.match(
      (scoringResult) => scoringResult,
      (error) => {
        Logger.warn('ScoringEngine', `LLM evaluation failed, using neutral score: ${error.message}`);
        return { score: 0.5, dimensions: {}, strategy: this.name, issues: [error.message] };
      },
    );
  }
}
export class ScoringEngine {
  private strategies = new Map<string, ScoringStrategy>();
  private defaultStrategyName: string;
  private readonly reliableLlmBoostEnabled: boolean;
  constructor(defaultStrategy: string = 'comprehensive', llm?: LLMClient) {
    this.register(new ComprehensiveStrategy());
    this.register(new FastStrategy());
    this.register(new KeywordStrategy());
    this.register(new FitnessStrategy());
    this.register(new CreativeStrategy());
    this.register(new AestheticStrategy());
    this.register(new LLMScoringStrategy(llm));
    this.registerAlias('detailed', 'comprehensive');
    this.registerAlias('heuristic', 'fast');
    this.registerAlias('fast', 'keyword');
    this.defaultStrategyName = defaultStrategy;
    this.reliableLlmBoostEnabled = Boolean(llm) || defaultStrategy === 'llm' || process.env.LIMINAL_SCORE_LLM_BOOST === 'true';
  }
  private registerAlias(alias: string, targetName: string): void {
    const target = this.strategies.get(targetName);
    if (!target) return;
    this.strategies.set(alias, target);
  }
  register(strategy: ScoringStrategy): void { this.strategies.set(strategy.name, strategy); }
  unregister(name: string): boolean { return this.strategies.delete(name); }
  getStrategy(name: string): ScoringStrategy | undefined { return this.strategies.get(name); }
  listStrategies(): string[] { return [...this.strategies.keys()]; }
  hasStrategy(name: string): boolean { return this.strategies.has(name); }
  async score(input: ScoringInput, strategyName?: string): Promise<ScoringResult> {
    const name = strategyName ?? this.defaultStrategyName;
    const strategy = this.strategies.get(name);
    if (!strategy) {
      throw new Error(`Unknown scoring strategy: "${name}". Available: ${this.listStrategies().join(', ')}`);
    }
    let result = strategy.score(input);
    result = result instanceof Promise ? await result : result;
    return result;
  }
  async quick(input: string): Promise<number> {
    const result = await this.score({ output: input });
    return result.score;
  }
  async scoreCreative(input: string, domain?: Domain): Promise<ScoringResult> { return this.score({ output: input, domain }, 'creative'); }
  async scoreAesthetic(
    input: string, criticConfig?: Partial<CriticConfig>, lirContext?: LIREvaluationContext, domain?: Domain,
  ): Promise<ScoringResult> { return this.score({ output: input, criticConfig, lirContext, domain }, 'aesthetic'); }
  setDefault(name: string): void {
    if (!this.strategies.has(name)) {
      throw new Error(`Unknown scoring strategy: "${name}". Available: ${this.listStrategies().join(', ')}`);
    }
    this.defaultStrategyName = name;
  }
  getDefault(): string { return this.defaultStrategyName; }
  async scoreReliable(input: ScoringInput): Promise<ScoringResult> {
    const result = await this.score(input, 'comprehensive');
    const MIN_DIMENSIONS = 6;
    const dimensionCount = Object.keys(result.dimensions).length;
    if (dimensionCount >= MIN_DIMENSIONS) { return result; }
    if (!this.reliableLlmBoostEnabled) { return result; }
    const llmStrategy = this.strategies.get('llm');
    if (!llmStrategy) { return result; }
    if (typeof LLMClient.isConfigured === 'function' && !LLMClient.isConfigured()) { return result; }
    const boostTimeoutMs = reliableScoreBoostTimeoutMs();
    const timeoutController = createTimeoutController(input.signal, boostTimeoutMs);
    try {
      const boostInput = timeoutController.signal ? { ...input, signal: timeoutController.signal } : input;
      const llmResult = llmStrategy.score(boostInput);
      const resolved = llmResult instanceof Promise ? await withScoringTimeout(llmResult, boostTimeoutMs) : llmResult;
      return {
        ...resolved,
        dimensions: { ...result.dimensions, ...resolved.dimensions },
        strategy: `${result.strategy}+llm`,
        issues: [...(result.issues ?? []), ...(resolved.issues ?? [])],
      };
    } catch (err) {
      Logger.warn('ScoringEngine', 'LLM score boost failed, returning heuristic result:', err instanceof Error ? err.message : err);
      return {
        ...result,
        issues: [...(result.issues ?? []), `LLM score boost unavailable: ${err instanceof Error ? err.message : String(err)}`],
      };
    } finally {
      timeoutController.cleanup();
    }
  }
}
