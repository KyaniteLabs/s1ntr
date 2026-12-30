import { MapElites } from '../evolution/MapElites.js';
import { NoveltyArchive } from '../evolution/NoveltyArchive.js';
import type { EvaluationStrategy } from './ScoringEngine.js';
import type { SafetyConfig } from './SafetyGuardrails.js';
import type { CollaborationMode } from '../collab/CollaborationEngine.js';
import type { DeepCollaborationConfig, CollaborativeConfig } from '../collab/types.js';
import { Domain } from '../types/domains.js';
import { env } from '../utils/env.js';
import { DEFAULT_GIT_CONFIG } from '../git/types.js';
import type { SwarmConfig, SwarmMode } from '../swarm/types.js';
import type { SwarmOptions } from '../types/options/SwarmOptions.js';
import { type DebugOptions, normalizeDebugOptions } from '../types/options/DebugOptions.js';
import { type RenderOptions, normalizeRenderOptions } from '../types/options/RenderOptions.js';
import type { EvalMode } from '../config/FeatureFlags.js';
import type { ActionProviderBudgetPlan, ActionProviderBudgetSnapshot } from '../llm/ActionProviderBudget.js';
import type { Suggestion } from '../conversation/types.js';
import type { GuidanceEngine } from '../conversation/GuidanceEngine.js';
import type { GenerationEvaluation, RenderEvidence } from './types/GenerationEvaluation.js';
export const DEFAULT_MAX_ITERATIONS = 20;
export const DEFAULT_TIMEOUT_MINUTES = 30;
export const DEFAULT_MIN_QUALITY_SCORE = 0.7;
export interface LoopOptions {
  maxIterations?: number;
  timeoutMinutes?: number;
  galleryDir?: string;
  project?: string;
  tolerateErrors?: boolean;
  minQualityScore?: number;
  domainQualityThresholds?: Record<string, number>;
  mode?: 'p5' | 'organism';
  traits?: { bpm?: number; palette?: string };
  seedCode?: string;
  seedTemplate?: string;
  maxContextLength?: number;
  lastKIterations?: number;
  evaluationCriteria?: string[];
  evaluationStrategy?: EvaluationStrategy;
  onProgress?: (data: { iteration: number; score: number; promiseDetected: boolean; code: string; timestamp: string }) => void;
  onCandidateGenerated?: (data: { iteration: number; candidateIndex: number; kind: 'initial' | 'repair'; code: string; }) => void | Promise<void>;
  onRenderedEvidence?: (data: { iteration: number; candidateIndex: number; kind: 'initial' | 'repair'; code: string; evidence: RenderEvidence; }) => void | Promise<void>;
  signal?: AbortSignal;
  mergeEveryN?: number;
  onMergeStep?: (data: { codeA: string; codeB: string; proposed: string }) => void;
  useMapElites?: boolean;
  mapElitesDims?: [number, number];
  /** Safety guardrails configuration */
  safetyConfig?: SafetyConfig;
  stagnationThreshold?: number;
  useDeepCollab?: boolean;
  useCollab?: boolean;
  collabMode?: CollaborationMode;
  collabConfig?: Partial<DeepCollaborationConfig & CollaborativeConfig>;
  collabDomain?: Domain;
  swarm?: SwarmOptions;
  useArchiveLearning?: boolean;
  archivePath?: string;
  useAestheticModel?: boolean;
  autoCompost?: boolean;
  useCompostEnhancement?: boolean;
  chatMode?: boolean;
  onIteration?: (iteration: IterationContext) => void;
  onThought?: (thought: string) => void;
  onSuggestion?: (suggestion: Suggestion) => void;
  guidanceEngine?: GuidanceEngine;
  /** Enable aesthetic guardrails in the quality gate */
  useAestheticGuardrails?: boolean;
  useHumanPerceptionGuardrails?: boolean;
  useIntuition?: boolean;
  useEntropy?: boolean;
  useEvolution?: boolean;
  aestheticConfig?: { preset?: string; strictness?: 'lenient' | 'moderate' | 'strict'; constraints?: Record<string, unknown> };
  visualMappingParams?: Record<string, unknown>;
  voiceFile?: string;
  voice?: boolean;
  lirEnabled?: boolean;
  _disableIterationExtension?: boolean;
  debug?: DebugOptions;
  render?: RenderOptions;
  numCandidates?: number;
  maxParallelism?: number;
  swarmDiversify?: boolean;
  git?: import('../git/types.js').GitConfig;
  useRenderScoring?: boolean;
  renderScoringOptions?: import('../render/RenderAndScorePipeline.js').PipelineOptions;
  evalMode?: EvalMode;
  providerCallBudget?: ActionProviderBudgetPlan;
}
export interface LoopResult {
  code: string;
  iterations: number;
  completed: boolean;
  reason: string;
  timestamp: string;
  duration: number;
  finalScore: number;
  evaluationConfidence?: number;
  evaluationFailureClass?: 'none' | 'render' | 'validator' | 'parse' | 'scorer' | 'infra' | 'legacy';
  evaluation?: GenerationEvaluation;
  providerCallBudget?: ActionProviderBudgetSnapshot;
  project?: string;
  thinking?: string;
  provider?: string;
  model?: string;
  activeAdaptationIds?: string[];
}
export interface IterationContext {
  iteration: number;
  prompt: string;
  usedPrompt: string;
  code: string;
  evaluation: { score: number; issues: string[]; [key: string]: unknown };
  timestamp: string;
  maxIterations?: number;
  selectedCandidateIndex?: number;
  numCandidatesGenerated?: number;
  generatorThinking?: string;
  generatorModel?: string;
  evaluatorReasoning?: string;
  evaluatorRepairAdvice?: import('./types/GenerationEvaluation.js').ConcreteRepairAdvice;
  stageTimings?: Array<{ label: 'Generate' | 'Evaluate'; durationMs: number }>;
  git?: import('../git/types.js').GitConfig;
}
export interface NormalizedLoopOptions extends LoopOptions {
  maxIterations: number;
  timeoutMinutes: number;
  galleryDir: string;
  project: string;
  tolerateErrors: boolean;
  minQualityScore: number;
  domainQualityThresholds: Record<string, number>;
  useMapElites: boolean;
  mapElitesDims: [number, number];
  safetyConfig: SafetyConfig | undefined;
  _mapElites?: MapElites;
  _noveltyArchive?: NoveltyArchive;
  useDeepCollab: boolean;
  useCollab: boolean;
  collabConfig: Partial<DeepCollaborationConfig & CollaborativeConfig>;
  collabDomain: Domain;
  useSwarm: boolean;
  swarmConfig: Partial<SwarmConfig>;
  swarmMode: SwarmMode;
  chatMode: boolean;
  onIteration?: (iteration: IterationContext) => void;
  onThought?: (thought: string) => void;
  onSuggestion?: (suggestion: Suggestion) => void;
  guidanceEngine?: GuidanceEngine;
  useAestheticGuardrails: boolean;
  useHumanPerceptionGuardrails: boolean;
  useIntuition: boolean;
  useEntropy: boolean;
  useEvolution: boolean;
  aestheticConfig: Record<string, unknown>;
  visualMappingParams?: Record<string, unknown>;
  voiceFile?: string;
  voice?: boolean;
  lirEnabled: boolean;
  _disableIterationExtension: boolean;
  debug: Required<DebugOptions>;
  render: Required<NonNullable<RenderOptions>>;
  git?: import('../git/types.js').GitConfig;
  evalMode?: EvalMode;
  providerCallBudget?: ActionProviderBudgetPlan;
}
export function gitConfigFromEnv(): import('../git/types.js').GitConfig | undefined { return env('GIT_PER_RUN') === '1' ? { ...DEFAULT_GIT_CONFIG, enabled: true } : undefined; }
export function normalizeOptions(options: LoopOptions | null): NormalizedLoopOptions {
  return {
    maxIterations: options?.maxIterations || DEFAULT_MAX_ITERATIONS,
    timeoutMinutes: options?.timeoutMinutes || DEFAULT_TIMEOUT_MINUTES,
    galleryDir: options?.galleryDir || 'gallery',
    project: options?.project || `project-${Date.now()}`,
    tolerateErrors: options?.tolerateErrors ?? false,
    minQualityScore: options?.minQualityScore ?? DEFAULT_MIN_QUALITY_SCORE,
    domainQualityThresholds: options?.domainQualityThresholds ?? {
      'ascii': 0.5,    // ASCII art has different quality criteria
      'music': 0.5,    // Music generation is more subjective
      'visual': 0.6,   // Visual art (Hydra) slightly lower threshold
    },
    mode: options?.mode ?? 'p5',
    traits: options?.traits,
    mergeEveryN: options?.mergeEveryN,
    onMergeStep: options?.onMergeStep,
    seedCode: options?.seedCode,
    seedTemplate: options?.seedTemplate,
    maxContextLength: options?.maxContextLength,
    lastKIterations: options?.lastKIterations,
    evaluationCriteria: options?.evaluationCriteria,
    evaluationStrategy: options?.evaluationStrategy,
    onProgress: options?.onProgress,
    onCandidateGenerated: options?.onCandidateGenerated,
    onRenderedEvidence: options?.onRenderedEvidence,
    signal: options?.signal,
    useMapElites: options?.useMapElites ?? false,
    mapElitesDims: options?.mapElitesDims ?? [10, 10],
    safetyConfig: options?.safetyConfig,
    stagnationThreshold: options?.stagnationThreshold ?? 7,
    useDeepCollab: options?.useDeepCollab ?? false,
    useCollab: options?.useCollab ?? false,
    collabConfig: options?.collabConfig || {},
    collabMode: options?.collabMode,
    collabDomain: options?.collabDomain || Domain.P5,
    useSwarm: options?.swarm?.enabled ?? false,
    swarmConfig: options?.swarm?.config || {},
    swarmMode: options?.swarm?.mode ?? ('hybrid' as SwarmMode),
    useArchiveLearning: options?.useArchiveLearning ?? false,
    archivePath: options?.archivePath,
    useAestheticModel: options?.useAestheticModel ?? false,
    autoCompost: options?.autoCompost ?? false,
    useCompostEnhancement: options?.useCompostEnhancement ?? false,
    chatMode: options?.chatMode ?? false,
    onIteration: options?.onIteration,
    onThought: options?.onThought,
    onSuggestion: options?.onSuggestion,
    guidanceEngine: options?.guidanceEngine,
    useAestheticGuardrails: options?.useAestheticGuardrails ?? false,
    useHumanPerceptionGuardrails: options?.useHumanPerceptionGuardrails ?? options?.useAestheticGuardrails ?? false,
    useIntuition: options?.useIntuition ?? false,
    useEntropy: options?.useEntropy ?? false,
    useEvolution: options?.useEvolution ?? false,
    aestheticConfig: (options?.aestheticConfig ?? {}) as Record<string, unknown>,
    visualMappingParams: options?.visualMappingParams,
    voiceFile: options?.voiceFile,
    voice: options?.voice,
    lirEnabled: options?.lirEnabled ?? false,
    _disableIterationExtension: options?._disableIterationExtension ?? false,
    _mapElites: options?.useMapElites ? new MapElites(options?.mapElitesDims ?? [10, 10]) : undefined,
    _noveltyArchive: new NoveltyArchive(),
    debug: normalizeDebugOptions(options?.debug),
    render: normalizeRenderOptions(options?.render),
    numCandidates: Math.max(1, options?.numCandidates ?? 1),
    maxParallelism: Math.max(1, options?.maxParallelism ?? 3),
    swarmDiversify: options?.swarmDiversify ?? false,
    useRenderScoring: options?.useRenderScoring ?? false,
    renderScoringOptions: options?.renderScoringOptions ?? {},
    evalMode: options?.evalMode,
    providerCallBudget: options?.providerCallBudget,
    git: options?.git ?? gitConfigFromEnv(),
  };
}
