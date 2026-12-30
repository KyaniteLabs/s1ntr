import { getEvalMode, getRepairMode } from '../config/FeatureFlags.js';
import type { GenerationEvaluation, ConcreteRepairAdvice, RenderEvidence } from '../core/types/GenerationEvaluation.js';
import { isHonestFitnessScore } from './fitnessHonesty.js';
import { GeneratorHarnessTools } from '../generators/GeneratorHarnessTools.js';
import { CRAFT_CONTRACT } from '../prompts/CraftContract.js';
import { MetabolicEntropyEngine } from '../entropy/MetabolicEntropyEngine.js';
import type { EntropyResult } from '../entropy/types.js';
import { Domain } from '../types/domains.js';
import { isCodeComplete } from './isCodeComplete.js';
import { PromptStore } from './PromptStore.js';
import path from 'node:path';
import { homedir } from 'node:os';
import { ContextAccumulation } from './ContextAccumulation.js';
import { ScoringEngine } from './ScoringEngine.js';
import { PromiseDetector } from './PromiseDetector.js';
import { Gallery } from '../gallery/Gallery.js';
import { SinterFS } from '../fs/SinterFS.js';
import { resolveSinterProjectRoot } from '../fs/projectRoot.js';
import { SafetyGuardrails } from './SafetyGuardrails.js';
import { CompostHeap } from '../compost/CompostHeap.js';
import { EventStore } from '../compost/EventStore.js';
import { getTelemetry } from '../guardrails/observation/TelemetryCollector.js';
import { formatError } from '../utils/errors.js';
import { CodeValidator } from './CodeValidator.js';
import { loadRoleConfig } from '../config/RoleConfig.js';
import { mergeConfig as mergeCompostConfig } from '../compost/defaults.js';
import { ArchiveLearning } from '../learning/index.js';
import { QualityArchive } from '../learning/index.js';
import { AestheticModel } from '../evolution/AestheticModel.js';
import { eventBus, EventTypes } from './EventBus.js';
import { LLMClient, withProviderAttemptGuard } from '../llm/LLMClient.js';
import { ActionProviderBudget } from '../llm/ActionProviderBudget.js';
import { Logger } from '../utils/Logger.js';
import { metaHarness } from '../harness/MetaHarnessIntegration.js';
import { failureLogger } from '../harness/FailureLogger.js';
import { LLMGenerationError } from '../errors/LLMGenerationError.js';
import { normalizeOptions, DEFAULT_MAX_ITERATIONS, type LoopOptions, type LoopResult, type IterationContext, type NormalizedLoopOptions, } from './LoopConfig.js';
import type { LIREvaluationContext } from '../aesthetic/types.js';
import type { VisualMappingParams } from '../audio/types.js';
import type { LLMClientLike } from '../aesthetic/critics/LLMJudgeCritic.js';
import { buildContextForInjection } from './ContextBuilder.js';
import { enhancePrompt } from './PromptEnhancer.js';
import { GenerationOrchestrator } from './GenerationOrchestrator.js';
import { EvolutionIntegration } from './EvolutionIntegration.js';
import { EvolutionEngine, type EvolutionProposal } from '../evolution/EvolutionEngine.js';
import { LoopPersistence } from './LoopPersistence.js';
import { StagnationDetector } from './StagnationDetector.js';
import { CreativeIterationGate } from './CreativeIterationGate.js';
import { SuccessRateTracker } from './SuccessRateTracker.js';
import { GitIntegration } from '../git/GitIntegration.js';
import { AmbiguityDetector } from './AmbiguityDetector.js';
import { env } from '../utils/env.js';
import { Provider } from '../types/providers.js';
import { SinterError } from '../errors/index.js';
import { isAbortError } from '../utils/abort.js';
import { appendFitnessObservation } from '../quality/FitnessObservationStore.js';
import { recordEvent } from '../telemetry/EventLedger.js';
import { setSinterMemoryStage } from '../telemetry/SinterMemoryProfile.js';
export type { LoopOptions, LoopResult, IterationContext, NormalizedLoopOptions };
void getEvalMode;
void getRepairMode;
void 0 as unknown as GenerationEvaluation;
type RalphQualityEvaluation = {
  score: number;
  issues?: string[];
  dimensions?: Record<string, number>;
  repairAdvice?: ConcreteRepairAdvice;
  evaluatorReasoning?: string;
  report?: unknown;
  confidence?: number;
  failureClass?: GenerationEvaluation['failureClass'];
  renderMeasure?: GenerationEvaluation['renderMeasure'];
  calibrationDigest?: string;
};
function logStageTiming(stage: string, startedAt: number): void {
  setSinterMemoryStage(stage);
  Logger.info('RalphLoop', `[stage-timing] ${stage}: ${Date.now() - startedAt}ms`);
}
function assertCompleteRenderedEvidence(evidence: RenderEvidence): void {
  if (evidence.infraUnavailable) return;
  if (evidence.candidateFailure || !evidence.screenshot || !evidence.lateScreenshot) { throw new SinterError( 'Rendered evidence is incomplete; refusing to produce a quality score', 'ERR_RENDER_EVIDENCE_INCOMPLETE', ); }
}
function logEvaluatorDegradation(context: { model?: string; provider?: string; domain: string; prompt: string; code: string; reason: string; iteration: number; }): void {
  failureLogger.log({
    model: context.model ?? 'unknown',
    provider: context.provider,
    domain: context.domain,
    prompt: context.prompt,
    code: context.code,
    error: `[evaluator-degraded] ${context.reason}`,
    errorType: 'degraded',
    duration: 0,
    iteration: context.iteration,
    codeLength: context.code.length,
  });
  void recordEvent({
    event: 'eval.verdict',
    model: context.model ?? null,
    provider: context.provider ?? null,
    role: 'evaluator',
    runId: null,
    episodeId: null,
    domain: context.domain,
    inputHash: null,
    verdict: 'degraded',
    latencyMs: 0,
    costUsd: null,
    evidenceRefs: [],
    payload: { failureClass: 'scorer', degraded: true, reason: context.reason, },
  }).catch(err => { Logger.warn('RalphLoop', 'Failed to record eval.verdict event:', err instanceof Error ? err.message : err); });
}
export async function emitRalphLoopScoringEvents(
  obs: {
    model: string | null;
    provider: string | null;
    runId: string;
    episodeId: string | null;
    domain: string;
    sourceFingerprint: string;
    honest: boolean;
    score: number;
    confidence: number;
    failureClass: string;
    timestamp: string;
  },
  durationMs: number,
): Promise<void> {
  const payload = { ...obs } as Record<string, unknown>;
  await recordEvent({
    event: 'generation.scored',
    model: obs.model,
    provider: obs.provider,
    role: 'generator',
    runId: obs.runId,
    episodeId: obs.episodeId,
    domain: obs.domain,
    inputHash: obs.sourceFingerprint,
    verdict: obs.honest ? 'honest' : 'degraded',
    latencyMs: durationMs,
    costUsd: null,
    evidenceRefs: [],
    payload,
    ts: obs.timestamp,
  });
  await recordEvent({
    event: 'eval.verdict',
    model: obs.model,
    provider: obs.provider,
    role: 'evaluator',
    runId: obs.runId,
    episodeId: obs.episodeId,
    domain: obs.domain,
    inputHash: obs.sourceFingerprint,
    verdict: obs.honest ? 'pass' : 'degraded',
    latencyMs: durationMs,
    costUsd: null,
    evidenceRefs: [],
    payload: { score: obs.score, confidence: obs.confidence, failureClass: obs.failureClass, degraded: !obs.honest, },
    ts: obs.timestamp,
  });
}
export function aestheticPenaltyFactor(score: number, threshold: number): number {
  if (threshold <= 0) return 1;
  if (score >= threshold) return 1;
  const gap = threshold - Math.max(0, score);
  return Math.max(0, 1 - gap / threshold);
}
export function glslHasRuntimeOutput(code: string): boolean {
  const hasMain = /void\s+main\s*\(/.test(code);
  const hasFragColor = /gl_FragColor/.test(code);
  const hasOutVec4 = /\bout\s+(?:(?:lowp|mediump|highp)\s+)?vec4\s+\w+\s*;/.test(code);
  return hasMain && (hasFragColor || hasOutVec4);
}
function extractScoringReasoning(result: { report?: unknown }): string | undefined {
  const report = result.report;
  if (!report || typeof report !== 'object') return undefined;
  const reasoning = (report as { reasoning?: unknown }).reasoning;
  return typeof reasoning === 'string' && reasoning.trim() ? reasoning : undefined;
}
function buildGenerationEvaluationFromReliableScore(
  evaluation: { score: number; issues?: string[]; report?: unknown }, degradation?: { failureClass: Exclude<GenerationEvaluation['failureClass'], 'none'>; reason: string },
): GenerationEvaluation {
  const legacyReasoning = extractScoringReasoning(evaluation);
  const reasoning = degradation
    ? [
        degradation.reason,
        `Legacy fallback score ${evaluation.score.toFixed(2)} is diagnostic only.`,
        legacyReasoning,
      ].filter(Boolean).join(' ')
    : legacyReasoning;
  return {
    score: evaluation.score,
    confidence: degradation ? 0 : 1,
    failureClass: degradation?.failureClass ?? 'none',
    repairAdvice: evaluation.issues?.[0]
      ? { issue: evaluation.issues[0], fix: 'Address the reported issue and regenerate.', constraint: 'Return a complete, runnable artifact.' }
      : degradation
        ? { issue: degradation.reason, fix: 'Restore evaluator evidence before trusting this score.', constraint: 'Do not mark degraded evaluator fallback as release-ready.' }
        : undefined,
    reasoning,
  };
}
function qualityEvaluationFromGenerationEvaluation(genEval: GenerationEvaluation): RalphQualityEvaluation {
  return {
    score: genEval.score,
    issues: genEval.repairAdvice ? [genEval.repairAdvice.issue] : [],
    dimensions: genEval.dimensionScores ?? {},
    repairAdvice: genEval.repairAdvice,
    evaluatorReasoning: genEval.reasoning,
    confidence: genEval.confidence,
    failureClass: genEval.failureClass,
    renderMeasure: genEval.renderMeasure,
    calibrationDigest: genEval.calibrationDigest,
  };
}
function generationEvaluationFromQualityEvaluation(evaluation: RalphQualityEvaluation): GenerationEvaluation {
  return {
    score: evaluation.score,
    confidence: evaluation.confidence ?? 1,
    failureClass: evaluation.failureClass ?? 'none',
    repairAdvice: evaluation.repairAdvice ?? (evaluation.issues && evaluation.issues.length > 0
      ? { issue: evaluation.issues[0], fix: 'Address the reported issue and regenerate.', constraint: 'Return a complete, runnable artifact.' }
      : undefined),
    reasoning: evaluation.evaluatorReasoning ?? extractScoringReasoning(evaluation),
    renderMeasure: evaluation.renderMeasure,
    dimensionScores: evaluation.dimensions,
    calibrationDigest: evaluation.calibrationDigest,
  };
}
function hasFailedRenderMeasure(evaluation: GenerationEvaluation): boolean { return evaluation.renderMeasure !== undefined && evaluation.renderMeasure.verdict !== 'ok'; }
export class RalphLoop {
  private static activeRuns = 0;
  static async run(prompt: string, options: LoopOptions | null = {}): Promise<LoopResult> {
    RalphLoop.activeRuns += 1;
    try {
      const plan = options?.providerCallBudget;
      if (!plan) return await RalphLoop.runInternal(prompt, options);
      const budget = new ActionProviderBudget(plan);
      const result = await withProviderAttemptGuard(budget.guard, () => RalphLoop.runInternal(prompt, options));
      return { ...result, providerCallBudget: budget.snapshot() };
    } finally {
      RalphLoop.activeRuns -= 1;
    }
  }
  private static async runInternal(prompt: string, options: LoopOptions | null = {}): Promise<LoopResult> {
    const startTime = Date.now();
    const normalizedOptions = normalizeOptions(options);
    const sessionId = `sess-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
    eventBus.emit(EventTypes.PROCESS_START, 'RalphLoop', { process: 'ralph-loop', maxIterations: normalizedOptions.maxIterations });
    const ambiguityIssues = new AmbiguityDetector().detect(prompt);
    if (ambiguityIssues.length > 0) {
      const highPriority = ambiguityIssues.filter(i => i.severity === 'high');
      if (highPriority.length > 0) {
        Logger.warn('RalphLoop', `Prompt has ${highPriority.length} high-priority ambiguity issues:`);
        for (const issue of highPriority) {
          Logger.warn('RalphLoop', `  [${issue.type}] ${issue.description}`);
        }
      }
    }
    if (normalizedOptions.useSwarm) {
      const provider = env('LLM_PROVIDER') || Provider.LMSTUDIO;
      if (provider !== Provider.OLLAMA) {
        Logger.warn('RalphLoop', `Swarm mode is designed for Ollama. Current provider is "${provider}". Swarm may not work correctly.`);
      }
    }
    const liminalFs = SinterFS.open(resolveSinterProjectRoot());
    try {
      liminalFs.recordRun({ runId: sessionId, prompt, project: normalizedOptions.project, status: 'started', metadata: { maxIterations: normalizedOptions.maxIterations, mode: normalizedOptions.mode }, });
    } catch (err) { Logger.warn('RalphLoop', 'SinterFS recordRun (started) failed:', err); }
    if (normalizedOptions.mode === 'organism') {
      try {
        const { runOrganismMode } = await import('./OrganismLoop.js');
        return await runOrganismMode(prompt, normalizedOptions, startTime, liminalFs, sessionId);
      } finally {
        try {
          liminalFs.close();
        } catch {
          // ignore close errors
        }
      }
    }
    const gallery = new Gallery(normalizedOptions.galleryDir);
    const projectStore = liminalFs.getProjectStore();
    const stagnation = new StagnationDetector(normalizedOptions.stagnationThreshold ?? 7);
    const creativeIterationGate = new CreativeIterationGate();
    const successRateTracker = new SuccessRateTracker({ windowSize: 20, explorationThreshold: 0.2, recoveryThreshold: 0.3, });
    const gitIntegration = new GitIntegration(normalizedOptions.git ?? {});
    const gitStartRunStartedAt = Date.now();
    await gitIntegration.startRun(normalizedOptions.project ?? `run-${Date.now()}`, sessionId);
    logStageTiming('preloop:git-start-run', gitStartRunStartedAt);
    if (normalizedOptions.voiceFile && !normalizedOptions.visualMappingParams) {
      try {
        const { AudioAnalyzer } = await import('../audio/index.js');
        const { spawn } = await import('child_process');
        const ffmpegProcess = spawn('ffmpeg', ['-protocol_whitelist', 'file', '-i', normalizedOptions.voiceFile, '-f', 's16le', '-ac', '1', '-ar', '44100', '-v', 'quiet', 'pipe:1',], { stdio: ['ignore', 'pipe', 'pipe'] });
        const FFMPEG_TIMEOUT_MS = 30000;
        let ffmpegExited = false;
        let killTimer: ReturnType<typeof setTimeout> | undefined;
        const timeout = setTimeout(() => {
          Logger.warn('RalphLoop', 'ffmpeg timeout reached, killing process');
          ffmpegProcess.kill('SIGTERM');
          killTimer = setTimeout(() => { if (!ffmpegExited) { ffmpegProcess.kill('SIGKILL'); } }, 5000);
          killTimer.unref?.();
        }, FFMPEG_TIMEOUT_MS);
        const chunks: Buffer[] = [];
        ffmpegProcess.stdout?.on('data', (chunk: Buffer) => chunks.push(chunk));
        const exitCode = await new Promise<number | null>((resolve) => {
          ffmpegProcess.on('close', (code) => { ffmpegExited = true; resolve(code); });
          ffmpegProcess.on('error', () => { ffmpegExited = true; resolve(null); });
        });
        clearTimeout(timeout);
        if (killTimer) clearTimeout(killTimer);
        if (exitCode !== 0) {
          throw new LLMGenerationError(`ffmpeg exited with code ${exitCode}`, { model: 'ffmpeg' });
        }
        const pcmBuffer = Buffer.concat(chunks);
        const sampleCount = Math.floor(pcmBuffer.byteLength / 2);
        const int16 = new Int16Array(pcmBuffer.buffer, pcmBuffer.byteOffset, sampleCount);
        const float32 = new Float32Array(int16.length);
        for (let i = 0; i < int16.length; i++) { float32[i] = int16[i] / 32768; }
        const analyzer = new AudioAnalyzer();
        const result = analyzer.analyze(float32, 44100);
        const visualMapping = analyzer.getVisualMapping(result);
        // eslint-disable-next-line require-atomic-updates -- normalizedOptions is built per run by normalizeOptions() and never shared across runs
        normalizedOptions.visualMappingParams = visualMapping as unknown as Record<string, unknown>;
        Logger.info('RalphLoop', `Voice analysis complete: mapped audio features to visual params`);
      } catch (err) {
        Logger.warn('RalphLoop', `Voice analysis failed (is ffmpeg installed?), continuing without visual mapping: ${err instanceof Error ? err.message : err}`);
      }
    }
    if (normalizedOptions.voice && !normalizedOptions.visualMappingParams) {
      try {
        const { captureMicAudio } = await import('../audio/MicCapture.js');
        const { AudioAnalyzer } = await import('../audio/index.js');
        const float32 = await captureMicAudio();
        const analyzer = new AudioAnalyzer();
        const result = analyzer.analyze(float32);
        // eslint-disable-next-line require-atomic-updates -- normalizedOptions is built per run by normalizeOptions() and never shared across runs
        normalizedOptions.visualMappingParams = analyzer.getVisualMapping(result) as unknown as Record<string, unknown>;
        Logger.info('RalphLoop', `Mic capture analysis complete: mapped audio features to visual params`);
      } catch (err) {
        Logger.warn('RalphLoop', `Mic capture failed, continuing without visual mapping: ${err instanceof Error ? err.message : err}`);
      }
    }
    let archiveLearning: ArchiveLearning | null = null;
    let qualityArchive: QualityArchive | null = null;
    let aestheticModel: AestheticModel | null = null;
    if (normalizedOptions.useArchiveLearning) {
      const archiveLoadStartedAt = Date.now();
      archiveLearning = new ArchiveLearning({ archivePath: normalizedOptions.archivePath });
      qualityArchive = archiveLearning.getArchive();
      await qualityArchive.load();
      logStageTiming('preloop:archive-load', archiveLoadStartedAt);
    }
    if (normalizedOptions.useAestheticModel) {
      aestheticModel = new AestheticModel();
      const aestheticPath = `${homedir()}/.sinter/aesthetic_model.json`;
      await aestheticModel.load(aestheticPath).catch((err) => { Logger.warn('RalphLoop', 'Failed to load aesthetic model:', err); });
    }
    if (normalizedOptions.useMapElites) {
      const mapElitesPath = `${homedir()}/.sinter/map_elites.json`;
      const mapElites = normalizedOptions._mapElites;
      if (mapElites) { await mapElites.load(mapElitesPath).catch((err) => { Logger.warn('RalphLoop', 'Failed to load MAP-Elites archive:', err); }); }
    }
    const evolution = new EvolutionIntegration(normalizedOptions, aestheticModel);
    const persistence = new LoopPersistence(gallery, normalizedOptions, liminalFs);
    const generator = new GenerationOrchestrator(normalizedOptions, gallery, archiveLearning);
    const recentScores: number[] = [];
    const evolutionEngine = normalizedOptions.useEvolution
      ? new EvolutionEngine({ recentScores, currentPolicy: { minQualityScore: normalizedOptions.minQualityScore, maxIterations: normalizedOptions.maxIterations, }, })
      : undefined;
    let compostMaterials: import('../compost/types.js').GenerationMaterials | undefined;
    if (normalizedOptions.autoCompost || normalizedOptions.useCompostEnhancement) {
      try {
        const compostConfig = mergeCompostConfig();
        const { openCompostMill } = await import('../compost/openCompostMill.js');
        const mill = openCompostMill({ llm: new LLMClient({ role: 'generator' }), projectStore, config: compostConfig });
        await mill.digest();
        compostMaterials = await mill.getGenerationMaterials(normalizedOptions.collabDomain || 'p5');
      } catch (err) { Logger.warn('RalphLoop', 'Compost digest for generation failed:', err); }
    }
    let iteration = 0;
    let completed = false;
    let reason = '';
    let currentCode = '';
    let previousCode = '';
    let finalScore = 0;
    let finalConfidence = 1;
    let finalFailureClass: GenerationEvaluation['failureClass'] = 'none';
    let finalEvaluation: GenerationEvaluation | undefined;
    let lastThinking: string | undefined;
    let generatorRoleModel: string | undefined;
    try {
      generatorRoleModel = (await loadRoleConfig()).generator?.model;
      if (generatorRoleModel === 'auto' || generatorRoleModel === 'unknown') generatorRoleModel = undefined;
    } catch { /* role config unavailable — leave undefined */ }
    let lastModel: string | undefined = generatorRoleModel;
    let lastProvider: string | undefined;
    let lastActiveAdaptationIds: string[] = [];
    let bestScore = -1;
    let bestCode = '';
    let bestConfidence = 1;
    let bestFailureClass: GenerationEvaluation['failureClass'] = 'none';
    let bestEvaluation: GenerationEvaluation | undefined;
    let bestThinking: string | undefined;
    let bestModel: string | undefined;
    let bestProvider: string | undefined;
    let bestActiveAdaptationIds: string[] = [];
    const scoreHistory: number[] = [];
    const CONVERGENCE_WINDOW = 3;
    const CONVERGENCE_THRESHOLD = 0.01;
    const repairHistory: GenerationEvaluation[] = [];
    const evalMode = normalizedOptions.evalMode ?? getEvalMode();
    const guardrails = normalizedOptions.safetyConfig ? new SafetyGuardrails(normalizedOptions.safetyConfig) : null;
    try {
    while (iteration < normalizedOptions.maxIterations) {
      if (normalizedOptions.signal?.aborted) {
        reason = 'aborted by user';
        break;
      }
      // Safety guardrails check (persists across iterations for circuit breaker, rate limit, budget)
      if (guardrails) {
        if (!guardrails.checkAll(iteration > 0 ? finalScore : undefined)) {
          reason = 'safety guardrails triggered';
          break;
        }
        guardrails.recordApiCall();
      }
      iteration++;
      let generationDurationMs = 0;
      let evaluationDurationMs = 0;
      const evoRestores: Array<() => void> = [];
      try {
        if (normalizedOptions.chatMode) {
          normalizedOptions.onThought?.(`Starting iteration ${iteration}...`);
          normalizedOptions.onThought?.('Loading prompt...');
        }
        const loadedPrompt = PromptStore.load(prompt);
        const contextForInjection = buildContextForInjection(iteration, normalizedOptions, prompt, loadedPrompt, previousCode);
        let usedPrompt = PromptStore.injectContext(loadedPrompt, contextForInjection);
        if (usedPrompt === loadedPrompt) { usedPrompt = loadedPrompt + '\n\n---\nContext from previous iterations:\n' + contextForInjection; }
        if (!usedPrompt.includes('<craft_contract>')) {
          usedPrompt = `${usedPrompt}\n\n${CRAFT_CONTRACT}`;
        }
        if (normalizedOptions.chatMode) { normalizedOptions.onThought?.('Enhancing prompt with context and compost...'); }
        let evoProposal: EvolutionProposal | undefined;
        if (evolutionEngine && recentScores.length > 2) {
          const rawProposal = evolutionEngine.propose();
          if (rawProposal) {
            evoProposal = { ...rawProposal, delta: evolutionEngine.clamp(rawProposal.delta) };
            Logger.info('RalphLoop', `Evolution proposal (${evoProposal.type}): ${evoProposal.description}`);
            if (evoProposal.delta.promptPrefix) { usedPrompt = evoProposal.delta.promptPrefix + usedPrompt; }
            if (evoProposal.delta.promptSuffix) { usedPrompt = usedPrompt + evoProposal.delta.promptSuffix; }
            if (evoProposal.delta.minQualityScoreAdjustment !== undefined) {
              const original = normalizedOptions.minQualityScore;
              normalizedOptions.minQualityScore = Math.max(0, Math.min(1, normalizedOptions.minQualityScore + evoProposal.delta.minQualityScoreAdjustment));
              evoRestores.push(() => { normalizedOptions.minQualityScore = original; });
            }
          }
        }
        let intuitionHint: string | undefined;
        if (normalizedOptions.useIntuition) {
          try {
            const { IntuitionEngine } = await import('../intuition/index.js');
            const intuitionEngine = new IntuitionEngine();
            await intuitionEngine.load();
            intuitionHint = intuitionEngine.generateHint(String(normalizedOptions.collabDomain), 200);
          } catch (err) { Logger.warn('RalphLoop', 'Intuition hint generation failed:', err); }
        }
        // eslint-disable-next-line require-atomic-updates -- usedPrompt is a per-iteration local of this run; no other task can write it
        usedPrompt = await enhancePrompt(usedPrompt, loadedPrompt, normalizedOptions, archiveLearning, compostMaterials, intuitionHint);
        const adjustedNumCandidates = successRateTracker.getRecommendedCandidates(normalizedOptions.numCandidates ?? 1);
        if (adjustedNumCandidates !== (normalizedOptions.numCandidates ?? 1) && normalizedOptions.chatMode) {
          normalizedOptions.onThought?.(`Increasing to ${adjustedNumCandidates} candidates for exploration...`);
        }
        if (normalizedOptions.chatMode) {
          normalizedOptions.onThought?.(`Generating ${adjustedNumCandidates} candidate(s)...`);
        }
        const generationPhaseStartedAt = Date.now();
        setSinterMemoryStage(`iter${iteration}:generating`);
        let numCandidates = adjustedNumCandidates;
        const candidates: Array<{
          code: string;
          score: number;
          issues: string[];
          index: number;
          thinking?: string;
          provider?: string;
          model?: string;
          activeAdaptationIds?: string[];
          genEval?: GenerationEvaluation;
        }> = [];
        let lastGenerationError: Error | undefined;
        let lastValidationError: string | undefined;
        let winnerIndex = 0;
        let entropyEngine: MetabolicEntropyEngine | undefined;
        let entropyResult: EntropyResult | undefined;
        if (normalizedOptions.useEntropy) {
          try {
            const compostConfig = mergeCompostConfig();
            const projectRoot = normalizedOptions.project ? path.join(normalizedOptions.galleryDir, normalizedOptions.project) : process.cwd();
            const telemetry = getTelemetry();
            entropyEngine = new MetabolicEntropyEngine({
              eventStore: new EventStore({ projectRoot, createDirs: true }),
              heap: new CompostHeap(compostConfig),
              telemetry: telemetry ?? { getSummary: () => ({ successRate: 0, avgDurationMs: 0, totalTasks: 0, totalViolations: 0 }) },
            });
            entropyResult = await entropyEngine.harvest();
          } catch (err) { Logger.warn('RalphLoop', 'Entropy harvest failed:', err); }
        }
        if (entropyResult && entropyResult.seed % 2 === 0) { numCandidates += 1; }
        const harnessTools = entropyEngine ? new GeneratorHarnessTools({ entropySource: entropyEngine }) : new GeneratorHarnessTools({ seededRandom: Math.random });
        const maxParallelism = normalizedOptions.maxParallelism ?? 3;
        for (let batchStart = 0; batchStart < numCandidates; batchStart += maxParallelism) {
          const batchEnd = Math.min(batchStart + maxParallelism, numCandidates);
          const batchPromises: Promise<{ code: string; score: number; issues: string[]; index: number; thinking?: string; provider?: string; model?: string; activeAdaptationIds?: string[]; } | undefined>[] = [];
          for (let i = batchStart; i < batchEnd; i++) {
            batchPromises.push(
              (async (index: number) => {
                try {
                  const diversityPrompt = normalizedOptions.swarmDiversify ? harnessTools.buildDiversityPrompt(usedPrompt, index, numCandidates, entropyResult?.phrase) : usedPrompt;
                  const generationResult = await generator.generate(diversityPrompt, loadedPrompt, true, normalizedOptions.signal);
                  if (generationResult.needsClarification) {
                    const msgs = generationResult.clarifyingQuestions.map(q => q.question).join('; ');
                    throw new Error(
                      `Ambiguous prompt — please clarify before running RalphLoop:\n${msgs}\n\n` +
                      `Detected intent: ${generationResult.suggestions.join(', ') || 'unknown'}`
                    );
                  }
                  let { code, thinking, provider, model, activeAdaptationIds } = generationResult;
                  const validationDomain = String(normalizedOptions.collabDomain || normalizedOptions.mode || 'p5');
                  let validation = CodeValidator.validate(code, validationDomain);
                  if (!validation.valid) {
                    Logger.warn('RalphLoop', `Candidate ${index} validation failed, asking for one repair: ${validation.errors.join('; ')}`);
                    const repairPrompt = `${diversityPrompt}\n\n---\nYour previous code failed validation:\n${validation.errors.map(e => `- ${e}`).join('\n')}\n\nPrevious code:\n${code}\n\nReturn the complete corrected code.`;
                    const repaired = await generator.generate(repairPrompt, loadedPrompt, true, normalizedOptions.signal);
                    if (!repaired.needsClarification) {
                      ({ code, thinking, provider, model, activeAdaptationIds } = repaired);
                      validation = CodeValidator.validate(code, validationDomain);
                    }
                  }
                  if (!validation.valid) {
                    lastValidationError = validation.errors.join('; ');
                    Logger.warn('RalphLoop', `Candidate ${index} validation failed: ${validation.errors.join('; ')}`);
                    if (process.env.NODE_ENV !== 'test') {
                      await metaHarness.onGenerationComplete({
                        success: false,
                        model: normalizedOptions.useSwarm ? 'swarm' : 'local',
                        domain: normalizedOptions.collabDomain as unknown as import('../conversation/types.js').Domain,
                        prompt: prompt,
                        code: code,
                        error: `Validation failed: ${validation.errors.join('; ')}`,
                        duration: Date.now() - startTime,
                        thinking,
                      });
                    }
                    return undefined;
                  }
                  const candidateCode = validation.cleanedCode;
                  await normalizedOptions.onCandidateGenerated?.({ iteration, candidateIndex: index, kind: 'initial', code: candidateCode, });
                  const isComplete = RalphLoop.isCodeComplete(candidateCode, normalizedOptions.collabDomain,);
                  const quickScore = isComplete ? 0.5 : 0.3;
                  return {
                    code: candidateCode,
                    score: quickScore, // Will be replaced with full score
                    issues: [],
                    index,
                    thinking,
                    provider,
                    model,
                    activeAdaptationIds,
                  };
                } catch (candidateError) {
                  Logger.warn('RalphLoop', `Candidate ${index} generation failed: ${formatError('RalphLoop', candidateError)}`);
                  const error = candidateError instanceof Error ? candidateError : new Error(String(candidateError));
                  lastGenerationError = error;
                  if (!normalizedOptions.tolerateErrors) { throw error; }
                  return undefined;
                }
              })(i)
            );
          }
          const batchResults = await Promise.all(batchPromises);
          for (const result of batchResults) {
            if (result) { candidates.push(result); }
          }
        }
        if (candidates.length === 0) {
          const innerReason = lastGenerationError?.message ?? lastValidationError;
          throw new SinterError(
            innerReason
              ? `All generation candidates failed: ${innerReason}`
              : 'All generation candidates failed',
            'ERR_ALL_CANDIDATES_FAILED',
            { attempts: numCandidates, lastError: innerReason, }
          );
        } else {
          let bestCandidate = candidates[0];
          if (candidates.length > 1) {
            const candidateEvaluations: GenerationEvaluation[] = [];
            for (let i = 0; i < candidates.length; i++) {
              const candidate = candidates[i];
              try {
                let lirContext: LIREvaluationContext | undefined;
                if (normalizedOptions.lirEnabled) {
                  try {
                    const { GeneratedCodeParser } = await import('./lir/GeneratedCodeParser.js');
                    const genParser = new GeneratedCodeParser();
                    const lirTokens = genParser.parse(candidate.code);
                    if (lirTokens.length > 0) { lirContext = { lirTokens, visualIntent: normalizedOptions.visualMappingParams as unknown as VisualMappingParams, lirEnabled: true, }; }
                  } catch (err) {
                    Logger.debug('RalphLoop', 'LIR parsing failed, regex fallback will be used:', err);
                    // LIR parsing failed — regex fallback will be used
                  }
                }
                let genEval: GenerationEvaluation;
                if ((evalMode === 'auto' || evalMode === 'strict-browser') && !isAudioDomain(normalizedOptions.collabDomain)) {
                  const { HeadlessRenderer } = await import('../render/HeadlessRenderer.js');
                  const renderer = HeadlessRenderer.getInstance();
                  const renderEvidence = await renderer.renderWithEvidence(candidate.code, { domain: (normalizedOptions.collabDomain || 'p5') as import('../render/HeadlessRenderer.js').RenderDomain, width: 400, height: 400, });
                  await normalizedOptions.onRenderedEvidence?.({ iteration, candidateIndex: candidate.index, kind: 'initial', code: candidate.code, evidence: renderEvidence, });
                  assertCompleteRenderedEvidence(renderEvidence);
                  if (renderEvidence.infraUnavailable) {
                    if (evalMode === 'strict-browser') { throw new SinterError( 'Browser rendering infrastructure is unavailable in strict-browser mode', 'ERR_RENDER_INFRA_UNAVAILABLE', ); }
                    Logger.warn('RalphLoop', 'Browser render infra unavailable, falling back to legacy scoring for candidate');
                    logEvaluatorDegradation({
                      model: lastModel,
                      provider: env('LLM_PROVIDER'),
                      domain: String(normalizedOptions.collabDomain || 'p5'),
                      prompt,
                      code: candidate.code,
                      reason: 'Browser render infrastructure is unavailable; using legacy candidate scoring.',
                      iteration,
                    });
                    const scoringEngine = new ScoringEngine(normalizedOptions.evaluationStrategy ?? 'detailed');
                    const quickEvaluation = await scoringEngine.scoreReliable({ output: candidate.code, criteria: normalizedOptions.evaluationCriteria, lirContext, });
                    genEval = buildGenerationEvaluationFromReliableScore(quickEvaluation, { failureClass: 'infra', reason: 'Browser render infrastructure is unavailable in auto evaluation mode.', });
                    candidate.score = quickEvaluation.score;
                    candidate.issues = quickEvaluation.issues ?? [];
                  } else {
                    const { scoreRenderedEvidence } = await import('../core/ScoringEngine.js');
                    genEval = await scoreRenderedEvidence(renderEvidence, candidate.code, prompt, undefined, String(normalizedOptions.collabDomain || 'p5'),);
                    if (genEval.failureClass === 'parse') {
                      genEval = await scoreRenderedEvidence(renderEvidence, candidate.code, prompt, undefined, String(normalizedOptions.collabDomain || 'p5'),);
                    }
                    if (genEval.failureClass === 'parse') {
                      logEvaluatorDegradation({
                        model: lastModel,
                        provider: env('LLM_PROVIDER'),
                        domain: String(normalizedOptions.collabDomain || 'p5'),
                        prompt,
                        code: candidate.code,
                        reason: genEval.reasoning ?? 'Evaluator response could not be parsed after retry; keeping degraded candidate score.',
                        iteration,
                      });
                    }
                    if (genEval.failureClass === 'scorer') {
                      if (evalMode === 'strict-browser') { throw new SinterError( 'Evaluator LLM is unavailable in strict-browser mode', 'ERR_EVALUATOR_UNAVAILABLE', ); }
                      if (hasFailedRenderMeasure(genEval)) {
                        Logger.warn('RalphLoop', 'Evaluator LLM unavailable but render measurement failed; keeping objective render penalty for candidate');
                        candidate.score = genEval.score;
                        candidate.issues = genEval.repairAdvice ? [genEval.repairAdvice.issue] : [];
                      } else {
                        Logger.warn('RalphLoop', 'Evaluator LLM unavailable for rendered-evidence scoring, falling back to legacy scoring for candidate');
                        logEvaluatorDegradation({
                          model: lastModel,
                          provider: env('LLM_PROVIDER'),
                          domain: String(normalizedOptions.collabDomain || 'p5'),
                          prompt,
                          code: candidate.code,
                          reason: genEval.reasoning ?? 'Evaluator LLM is unavailable; using legacy candidate scoring.',
                          iteration,
                        });
                        const scoringEngine = new ScoringEngine(normalizedOptions.evaluationStrategy ?? 'detailed');
                        const quickEvaluation = await scoringEngine.scoreReliable({ output: candidate.code, criteria: normalizedOptions.evaluationCriteria, lirContext, });
                        genEval = buildGenerationEvaluationFromReliableScore(quickEvaluation, { failureClass: 'scorer', reason: genEval.reasoning ?? 'Evaluator LLM is unavailable in auto evaluation mode.', });
                        candidate.score = quickEvaluation.score;
                        candidate.issues = quickEvaluation.issues ?? [];
                      }
                    } else {
                      candidate.score = genEval.score;
                      candidate.issues = genEval.repairAdvice ? [genEval.repairAdvice.issue] : [];
                    }
                  }
                } else {
                  const scoringEngine = new ScoringEngine(normalizedOptions.evaluationStrategy ?? 'detailed');
                  const quickEvaluation = await scoringEngine.scoreReliable({ output: candidate.code, criteria: normalizedOptions.evaluationCriteria, lirContext, });
                  genEval = buildGenerationEvaluationFromReliableScore(quickEvaluation);
                  genEval.failureClass = 'legacy';
                  candidate.score = quickEvaluation.score;
                  candidate.issues = quickEvaluation.issues ?? [];
                }
                candidate.genEval = genEval;
                candidateEvaluations.push(genEval);
              } catch (scoringError) {
                Logger.warn('RalphLoop', `Failed to score candidate ${candidate.index}: ${formatError('RalphLoop', scoringError)}`);
                const fallbackEval: GenerationEvaluation = { score: candidate.score, confidence: 0, failureClass: 'scorer', };
                candidate.genEval = fallbackEval;
                candidateEvaluations.push(fallbackEval);
              }
            }
            const { winnerIndex: rankedWinnerIndex } = harnessTools.rankCandidates(candidates.map(c => c.code), candidateEvaluations,);
            if (rankedWinnerIndex === -1) { Logger.warn('RalphLoop', 'Candidate evaluations are empty; falling back to first candidate'); }
            winnerIndex = rankedWinnerIndex === -1 ? 0 : rankedWinnerIndex;
            bestCandidate = candidates[winnerIndex] ?? candidates[0];
            if (normalizedOptions.chatMode) {
              normalizedOptions.onThought?.(`Selected candidate ${bestCandidate.index + 1}/${numCandidates} (score: ${bestCandidate.score.toFixed(2)})`);
            }
          }
          currentCode = bestCandidate.code;
          lastThinking = bestCandidate.thinking;
          lastProvider = bestCandidate.provider;
          lastModel = bestCandidate.model ?? lastModel;
          lastActiveAdaptationIds = bestCandidate.activeAdaptationIds ?? [];
        }
        generationDurationMs = Math.max(0, Date.now() - generationPhaseStartedAt);
        logStageTiming(`iter${iteration}:generate`, generationPhaseStartedAt);
        const isComplete = RalphLoop.isCodeComplete(currentCode, normalizedOptions.collabDomain);
        let runtimeValid = true;
        let runtimeError = '';
        const outputType = detectOutputType(currentCode);
        if (outputType === Domain.GLSL) {
          if (!glslHasRuntimeOutput(currentCode)) {
            runtimeValid = false;
            runtimeError = 'Missing main() or a fragment output (gl_FragColor / out vec4 <name>;)';
          }
        }
        if (!runtimeValid) {
          Logger.warn('RalphLoop', `Runtime validation failed: ${runtimeError}`);
          if (normalizedOptions.chatMode) {
            normalizedOptions.onThought?.(`Runtime check failed: ${runtimeError}`);
          }
        }
        if (normalizedOptions.chatMode) {
          normalizedOptions.onThought?.(`Generated ${currentCode.length} characters of code (iteration ${iteration})`);
        }
        const evaluationPhaseStartedAt = Date.now();
        let evaluation: RalphQualityEvaluation;
        let lirContext: LIREvaluationContext | undefined;
        let iterationScreenshot: import('../llm/ProviderTypes.js').ProviderImageInput | undefined;
        if (candidates.length === 0) { evaluation = { score: 0, issues: ['All candidates failed validation'] }; } else if (candidates.length > 1) {
          const winner = candidates[winnerIndex];
          evaluation = {
            score: winner?.score ?? 0,
            issues: winner?.issues ?? [],
            dimensions: {},
            repairAdvice: winner?.genEval?.repairAdvice,
            evaluatorReasoning: winner?.genEval?.reasoning,
            confidence: winner?.genEval?.confidence,
            failureClass: winner?.genEval?.failureClass,
            renderMeasure: winner?.genEval?.renderMeasure,
          };
          if (normalizedOptions.chatMode) {
            normalizedOptions.onThought?.(`Using pre-evaluated score: ${evaluation.score.toFixed(2)}`);
          }
        } else {
          if (normalizedOptions.chatMode) { normalizedOptions.onThought?.('Evaluating code quality...'); }
          if (normalizedOptions.lirEnabled) {
            try {
              const { GeneratedCodeParser } = await import('./lir/GeneratedCodeParser.js');
              const genParser = new GeneratedCodeParser();
              const lirTokens = genParser.parse(currentCode);
              if (lirTokens.length > 0) { lirContext = { lirTokens, visualIntent: normalizedOptions.visualMappingParams as unknown as VisualMappingParams, lirEnabled: true, }; }
            } catch (err) {
              Logger.debug('RalphLoop', 'LIR parsing failed, regex fallback will be used:', err);
              // LIR parsing failed — regex fallback will be used
            }
          }
          if ((evalMode === 'auto' || evalMode === 'strict-browser') && !isAudioDomain(normalizedOptions.collabDomain)) {
            const { HeadlessRenderer } = await import('../render/HeadlessRenderer.js');
            const renderer = HeadlessRenderer.getInstance();
            const renderStartedAt = Date.now();
            const renderEvidence = await renderer.renderWithEvidence(currentCode, { domain: (normalizedOptions.collabDomain || 'p5') as import('../render/HeadlessRenderer.js').RenderDomain, width: 400, height: 400, });
            await normalizedOptions.onRenderedEvidence?.({ iteration, candidateIndex: 0, kind: 'initial', code: currentCode, evidence: renderEvidence, });
            assertCompleteRenderedEvidence(renderEvidence);
            logStageTiming(`iter${iteration}:evaluate:render`, renderStartedAt);
            iterationScreenshot = renderEvidence.screenshot ? { ...renderEvidence.screenshot, label: 'rendered-artifact' } : undefined;
            if (renderEvidence.infraUnavailable) {
              if (evalMode === 'strict-browser') { throw new SinterError( 'Browser rendering infrastructure is unavailable in strict-browser mode', 'ERR_RENDER_INFRA_UNAVAILABLE', ); }
              Logger.warn('RalphLoop', 'Browser render infra unavailable, falling back to legacy scoring');
              logEvaluatorDegradation({
                model: lastModel,
                provider: env('LLM_PROVIDER'),
                domain: String(normalizedOptions.collabDomain || 'p5'),
                prompt,
                code: currentCode,
                reason: 'Browser render infrastructure is unavailable; using legacy scoring.',
                iteration,
              });
              const legacyScoreStartedAt = Date.now();
              const scoringEngine = new ScoringEngine(normalizedOptions.evaluationStrategy ?? 'detailed');
              const quickEvaluation = await scoringEngine.scoreReliable({ output: currentCode, criteria: normalizedOptions.evaluationCriteria, lirContext, },);
              logStageTiming(`iter${iteration}:evaluate:legacy-score(infra)`, legacyScoreStartedAt);
              evaluation = qualityEvaluationFromGenerationEvaluation(
                buildGenerationEvaluationFromReliableScore(quickEvaluation, { failureClass: 'infra', reason: 'Browser render infrastructure is unavailable in auto evaluation mode.', }),
              );
            } else {
              const { scoreRenderedEvidence } = await import('../core/ScoringEngine.js');
              const renderedScoreStartedAt = Date.now();
              let genEval = await scoreRenderedEvidence(renderEvidence, currentCode, prompt, undefined, String(normalizedOptions.collabDomain || 'p5'),);
              if (genEval.failureClass === 'parse') {
                genEval = await scoreRenderedEvidence(renderEvidence, currentCode, prompt, undefined, String(normalizedOptions.collabDomain || 'p5'),);
              }
              if (genEval.failureClass === 'parse') {
                logEvaluatorDegradation({
                  model: lastModel,
                  provider: env('LLM_PROVIDER'),
                  domain: String(normalizedOptions.collabDomain || 'p5'),
                  prompt,
                  code: currentCode,
                  reason: genEval.reasoning ?? 'Evaluator response could not be parsed after retry; keeping degraded score.',
                  iteration,
                });
              }
              logStageTiming(`iter${iteration}:evaluate:rendered-score`, renderedScoreStartedAt);
              if (genEval.failureClass === 'scorer') {
                if (evalMode === 'strict-browser') { throw new SinterError( 'Evaluator LLM is unavailable in strict-browser mode', 'ERR_EVALUATOR_UNAVAILABLE', ); }
                if (hasFailedRenderMeasure(genEval)) {
                  Logger.warn('RalphLoop', 'Evaluator LLM unavailable but render measurement failed; keeping objective render penalty');
                  evaluation = qualityEvaluationFromGenerationEvaluation(genEval);
                } else {
                  Logger.warn('RalphLoop', 'Evaluator LLM unavailable for rendered-evidence scoring, falling back to legacy scoring');
                  logEvaluatorDegradation({
                    model: lastModel,
                    provider: env('LLM_PROVIDER'),
                    domain: String(normalizedOptions.collabDomain || 'p5'),
                    prompt,
                    code: currentCode,
                    reason: genEval.reasoning ?? 'Evaluator LLM is unavailable; using legacy scoring.',
                    iteration,
                  });
                  const legacyScoreStartedAt = Date.now();
                  const scoringEngine = new ScoringEngine(normalizedOptions.evaluationStrategy ?? 'detailed');
                  const quickEvaluation = await scoringEngine.scoreReliable({ output: currentCode, criteria: normalizedOptions.evaluationCriteria, lirContext, },);
                  logStageTiming(`iter${iteration}:evaluate:legacy-score(scorer)`, legacyScoreStartedAt);
                  evaluation = qualityEvaluationFromGenerationEvaluation(
                    buildGenerationEvaluationFromReliableScore(quickEvaluation, { failureClass: 'scorer', reason: genEval.reasoning ?? 'Evaluator LLM is unavailable in auto evaluation mode.', }),
                  );
                }
              } else { evaluation = qualityEvaluationFromGenerationEvaluation(genEval); }
            }
          } else {
            const legacyScoreStartedAt = Date.now();
            const scoringEngine = new ScoringEngine(normalizedOptions.evaluationStrategy ?? 'detailed');
            evaluation = await scoringEngine.scoreReliable({ output: currentCode, criteria: normalizedOptions.evaluationCriteria, lirContext, },);
            evaluation.failureClass = 'legacy';
            logStageTiming(`iter${iteration}:evaluate:legacy-score`, legacyScoreStartedAt);
          }
        }
        const repairMode = getRepairMode();
        const elevationBand = (() => { const v = Number.parseFloat(process.env.SINTER_ELEVATION_BAND ?? ''); return Number.isFinite(v) && v > 0 && v <= 1 ? v : 0.9; })();
        const evaluationHonestForRepair = isHonestFitnessScore(evaluation.confidence, evaluation.failureClass);
        if (repairMode === 'single-round' && evaluationHonestForRepair && evaluation.score < Math.max(normalizedOptions.minQualityScore, elevationBand)) {
          const repairStartedAt = Date.now();
          if (normalizedOptions.chatMode) { normalizedOptions.onThought?.('Attempting single-round repair...'); }
          try {
            const harness = new GeneratorHarnessTools({ seededRandom: Math.random });
            const genEval = generationEvaluationFromQualityEvaluation(evaluation);
            const repairPacket = harness.buildRepairPacket(genEval, repairHistory);
            if (repairPacket) {
              let repairPrompt = `${usedPrompt}\n\n---\n${repairPacket}`;
              if (entropyResult) { repairPrompt = harness.modulateRepairPrompt(repairPrompt, entropyResult.phrase); }
              const repairResult = await generator.generate(repairPrompt, loadedPrompt, true, normalizedOptions.signal);
              if (!repairResult.needsClarification) {
                const repairValidation = CodeValidator.validate(repairResult.code, String(normalizedOptions.collabDomain || normalizedOptions.mode || 'p5'),);
                if (repairValidation.valid) {
                  const repairCode = repairValidation.cleanedCode;
                  await normalizedOptions.onCandidateGenerated?.({ iteration, candidateIndex: winnerIndex, kind: 'repair', code: repairCode, });
                  let repairEval: RalphQualityEvaluation;
                  let repairLirContext: LIREvaluationContext | undefined;
                  if (normalizedOptions.lirEnabled) {
                    try {
                      const { GeneratedCodeParser } = await import('./lir/GeneratedCodeParser.js');
                      const genParser = new GeneratedCodeParser();
                      const lirTokens = genParser.parse(repairCode);
                      if (lirTokens.length > 0) {
                        repairLirContext = { lirTokens, visualIntent: normalizedOptions.visualMappingParams as unknown as VisualMappingParams, lirEnabled: true, };
                      }
                    } catch {
                      // ignore LIR parse errors for repair
                    }
                  }
                  if ((evalMode === 'auto' || evalMode === 'strict-browser') && !isAudioDomain(normalizedOptions.collabDomain)) {
                    const { HeadlessRenderer } = await import('../render/HeadlessRenderer.js');
                    const renderer = HeadlessRenderer.getInstance();
                    const renderEvidence = await renderer.renderWithEvidence(repairCode, { domain: (normalizedOptions.collabDomain || 'p5') as import('../render/HeadlessRenderer.js').RenderDomain, width: 400, height: 400, });
                    await normalizedOptions.onRenderedEvidence?.({ iteration, candidateIndex: winnerIndex, kind: 'repair', code: repairCode, evidence: renderEvidence, });
                    assertCompleteRenderedEvidence(renderEvidence);
                    if (renderEvidence.infraUnavailable) {
                      logEvaluatorDegradation({
                        model: lastModel,
                        provider: env('LLM_PROVIDER'),
                        domain: String(normalizedOptions.collabDomain || 'p5'),
                        prompt,
                        code: repairCode,
                        reason: 'Browser render infrastructure is unavailable; using legacy repair scoring.',
                        iteration,
                      });
                      const scoringEngine = new ScoringEngine(normalizedOptions.evaluationStrategy ?? 'detailed');
                      const quickRepairEval = await scoringEngine.scoreReliable({ output: repairCode, criteria: normalizedOptions.evaluationCriteria, lirContext: repairLirContext, });
                      repairEval = qualityEvaluationFromGenerationEvaluation(
                        buildGenerationEvaluationFromReliableScore(quickRepairEval, { failureClass: 'infra', reason: 'Browser render infrastructure is unavailable during repair evaluation.', }),
                      );
                    } else {
                      const { scoreRenderedEvidence } = await import('../core/ScoringEngine.js');
                      const genEvalRepair = await scoreRenderedEvidence(renderEvidence, repairCode, prompt, undefined, String(normalizedOptions.collabDomain || 'p5'),);
                      if (genEvalRepair.failureClass === 'parse') {
                        logEvaluatorDegradation({
                          model: lastModel,
                          provider: env('LLM_PROVIDER'),
                          domain: String(normalizedOptions.collabDomain || 'p5'),
                          prompt,
                          code: repairCode,
                          reason: genEvalRepair.reasoning ?? 'Evaluator response could not be parsed; keeping degraded repair score.',
                          iteration,
                        });
                      }
                      if (genEvalRepair.failureClass === 'scorer') {
                        if (evalMode === 'strict-browser') { throw new SinterError( 'Evaluator LLM is unavailable in strict-browser mode', 'ERR_EVALUATOR_UNAVAILABLE', ); }
                        if (hasFailedRenderMeasure(genEvalRepair)) {
                          Logger.warn('RalphLoop', 'Evaluator LLM unavailable but repair render measurement failed; keeping objective render penalty');
                          repairEval = qualityEvaluationFromGenerationEvaluation(genEvalRepair);
                        } else {
                          Logger.warn('RalphLoop', 'Evaluator LLM unavailable for rendered-evidence repair scoring, falling back to legacy scoring');
                          logEvaluatorDegradation({
                            model: lastModel,
                            provider: env('LLM_PROVIDER'),
                            domain: String(normalizedOptions.collabDomain || 'p5'),
                            prompt,
                            code: repairCode,
                            reason: genEvalRepair.reasoning ?? 'Evaluator LLM is unavailable; using legacy repair scoring.',
                            iteration,
                          });
                          const scoringEngine = new ScoringEngine(normalizedOptions.evaluationStrategy ?? 'detailed');
                          const quickRepairEval = await scoringEngine.scoreReliable({ output: repairCode, criteria: normalizedOptions.evaluationCriteria, lirContext: repairLirContext, });
                          repairEval = qualityEvaluationFromGenerationEvaluation(
                            buildGenerationEvaluationFromReliableScore(quickRepairEval, { failureClass: 'scorer', reason: genEvalRepair.reasoning ?? 'Evaluator LLM is unavailable during repair evaluation.', }),
                          );
                        }
                      } else { repairEval = qualityEvaluationFromGenerationEvaluation(genEvalRepair); }
                    }
                  } else {
                    const scoringEngine = new ScoringEngine(normalizedOptions.evaluationStrategy ?? 'detailed');
                    repairEval = await scoringEngine.scoreReliable({ output: repairCode, criteria: normalizedOptions.evaluationCriteria, lirContext: repairLirContext, });
                    repairEval.failureClass = 'legacy';
                  }
                  const repairEvalHonest = isHonestFitnessScore(repairEval.confidence, repairEval.failureClass);
                  if (repairEvalHonest && repairEval.score >= evaluation.score) {
                    // eslint-disable-next-line require-atomic-updates -- sequential loop, no concurrent mutation
                    currentCode = repairCode;
                    evaluation = repairEval;
                    if (normalizedOptions.chatMode) {
                      normalizedOptions.onThought?.(`Repair improved score to ${evaluation.score.toFixed(2)}`);
                    }
                  } else if (normalizedOptions.chatMode) {
                    if (!repairEvalHonest) { normalizedOptions.onThought?.('Repair evaluation was degraded — keeping incumbent'); } else {
                      normalizedOptions.onThought?.(`Repair did not improve (score ${repairEval.score.toFixed(2)}), keeping incumbent`);
                    }
                  }
                }
              }
            }
          } catch (repairError) {
            Logger.warn('RalphLoop', 'Single-round repair failed:', repairError instanceof Error ? repairError.message : repairError);
            if (normalizedOptions.chatMode) { normalizedOptions.onThought?.('Repair attempt failed, continuing with incumbent'); }
          }
          logStageTiming(`iter${iteration}:repair`, repairStartedAt);
        }
        evaluationDurationMs = Math.max(0, Date.now() - evaluationPhaseStartedAt);
        logStageTiming(`iter${iteration}:evaluate(total)`, evaluationPhaseStartedAt);
        if (!runtimeValid) {
          evaluation.score = Math.min(evaluation.score, 0.2);
          evaluation.failureClass = 'validator';
          evaluation.issues = [
            ...(evaluation.issues ?? []),
            `[runtime] ${runtimeError}`,
          ];
        }
        repairHistory.push(generationEvaluationFromQualityEvaluation(evaluation));
        const evaluationHonest = isHonestFitnessScore(evaluation.confidence, evaluation.failureClass);
        const shouldRunHumanPerception = normalizedOptions.useHumanPerceptionGuardrails;
        let aestheticScore = evaluation.dimensions?.aesthetic ?? evaluation.dimensions?.creative ?? 0;
        let humanPerceptionPassed: boolean | undefined;
        let humanPerceptionIssues: string[] | undefined;
        if (normalizedOptions.useAestheticGuardrails) {
          try {
            const { AestheticCritic } = await import('../aesthetic/index.js');
            const critic = new AestheticCritic();
            try {
              const llmForCritic = new LLMClient({ role: 'evaluator' });
              critic.setLLMClient(llmForCritic as unknown as LLMClientLike);
            } catch (err) {
              Logger.warn('RalphLoop', `aesthetic critic LLM unavailable for this iteration; scoring heuristics only: ${
                err instanceof Error ? `${err.constructor.name}: ${err.message}` : String(err)}`);
            }
            const aestheticConfig = normalizedOptions.aestheticConfig as unknown as Partial<import('../aesthetic/types.js').CriticConfig>;
            const aestheticReport = iterationScreenshot
              ? await critic.critiqueWithLLM(currentCode, String(normalizedOptions.collabDomain || 'p5'), aestheticConfig, [iterationScreenshot], prompt,)
              : critic.critique(
                  currentCode,
                  aestheticConfig,
                  lirContext,  // Pass LIR context for structured evaluation
                );
            aestheticScore = aestheticReport.score;
            if (process.env.LIMINAL_CRITIC_AGREEMENT === '1') {
              const { synthesize } = await import('../evaluation/ConfidenceSynthesizer.js');
              const agreement = synthesize(evaluation as unknown as import('./ScoringEngine.js').ScoringResult, aestheticReport);
              if (agreement.agreement === 'major-divergence') {
                evaluation.issues = [...(evaluation.issues ?? []),
                  `[critics] code score ${evaluation.score.toFixed(2)} and aesthetic ${aestheticReport.score.toFixed(2)} diverge sharply; trust neither alone`];
              }
            }
            if (!aestheticReport.passed) {
              const { DEFAULT_DESIGN_CONSTRAINTS } = await import('../aesthetic/index.js');
              const configThreshold = (normalizedOptions.aestheticConfig as
                | { constraints?: { general?: { minAestheticScore?: number } } } | undefined)?.constraints?.general?.minAestheticScore;
              const threshold = typeof configThreshold === 'number' ? configThreshold : DEFAULT_DESIGN_CONSTRAINTS.general.minAestheticScore;
              const penaltyFactor = aestheticPenaltyFactor(aestheticReport.score, threshold);
              evaluation.score = evaluation.score * penaltyFactor;
              const aestheticIssues = aestheticReport.violations .filter(v => v.severity === 'error' || v.severity === 'warning')
                .map(v => `[aesthetic] ${v.rule}: ${v.message}`);
              if (evaluation.issues) { evaluation.issues = [...evaluation.issues, ...aestheticIssues]; }
            }
          } catch (e) {
            normalizedOptions.onThought?.(`Aesthetic analysis skipped: ${e instanceof Error ? e.message : 'unknown error'}`);
          }
        }
        if (shouldRunHumanPerception) {
          try {
            const { evaluateCodePerception } = await import('../perception/index.js');
            const perceptionReport = evaluateCodePerception(currentCode, String(normalizedOptions.collabDomain || normalizedOptions.mode || 'p5'),);
            humanPerceptionPassed = perceptionReport.passed;
            humanPerceptionIssues = perceptionReport.issues.map(issue => issue.id);
            if (!perceptionReport.passed) {
              evaluation.score = evaluation.score * 0.85;
              const perceptionIssues = perceptionReport.issues .filter(issue => issue.severity === 'error' || issue.severity === 'warning')
                .map(issue => `[human-perception] ${issue.id}: ${issue.message}`);
              evaluation.issues = [...(evaluation.issues ?? []), ...perceptionIssues];
            }
          } catch (e) {
            normalizedOptions.onThought?.(`Human perception analysis skipped: ${e instanceof Error ? e.message : 'unknown error'}`);
          }
        }
        eventBus.emit(EventTypes.LOOP_EVALUATION, 'RalphLoop', {
          iteration,
          overallScore: evaluation.score,
          technicalScore: evaluation.dimensions?.technical ?? 0,
          aestheticScore,
          ...(humanPerceptionPassed === undefined ? {} : { humanPerceptionPassed }),
          ...(humanPerceptionIssues === undefined ? {} : { humanPerceptionIssues }),
          noveltyScore: evaluation.dimensions?.novelty ?? 0,
        });
        if (normalizedOptions.useIntuition && candidates.length > 0 && evaluationHonest) {
          try {
            const { IntuitionEngine } = await import('../intuition/index.js');
            const intuitionEngine = new IntuitionEngine();
            await intuitionEngine.load();
            intuitionEngine.recordOutcome(currentCode, String(normalizedOptions.collabDomain), evaluation.score, lastModel);
            await intuitionEngine.save();
          } catch (e) {
            normalizedOptions.onThought?.(`Intuition recording skipped: ${e instanceof Error ? e.message : 'unknown error'}`);
          }
        }
        if (normalizedOptions.useRenderScoring && candidates.length > 0 && evalMode === 'legacy') {
          try {
            if (normalizedOptions.chatMode) { normalizedOptions.onThought?.('Running render-based quality analysis...'); }
            const { RenderAndScorePipeline } = await import('../render/RenderAndScorePipeline.js');
            const pipeline = new RenderAndScorePipeline(normalizedOptions.renderScoringOptions);
            const renderResult = await pipeline.process(currentCode, normalizedOptions.collabDomain === Domain.BLENDER ? 'blender' : undefined);
            if (renderResult.success) {
              const blendedScore = RenderAndScorePipeline.blendScores({ baseScore: evaluation.score, renderScore: renderResult.score, renderWeight: 0.4, mode: 'adaptive', });
              const oldScore = evaluation.score;
              evaluation.score = blendedScore;
              if (normalizedOptions.chatMode) {
                normalizedOptions.onThought?.(`Render score: ${renderResult.score.toFixed(2)}, blended: ${blendedScore.toFixed(2)} (was ${oldScore.toFixed(2)})`);
                if (renderResult.warnings?.length) {
                  normalizedOptions.onThought?.(`Render warnings: ${renderResult.warnings.join(' | ')}`);
                }
              }
              if (renderResult.warnings?.length) {
                Logger.warn('RalphLoop', `Render scoring warnings: ${renderResult.warnings.join(' | ')}`);
              }
              if (!evaluation.dimensions) { evaluation.dimensions = {}; }
              evaluation.dimensions.render = renderResult.score;
              if (renderResult.visual) {
                Logger.debug('RalphLoop', `Visual score: ${renderResult.visual.score.toFixed(2)} (color: ${renderResult.visual.colorVariety.toFixed(2)}, edges: ${renderResult.visual.edgeComplexity.toFixed(2)})`);
              }
              if (renderResult.audio) {
                Logger.debug('RalphLoop', `Audio score: ${renderResult.audio.score.toFixed(2)} (freq: ${renderResult.audio.frequencyVariety.toFixed(2)}, dynamics: ${renderResult.audio.dynamics.toFixed(2)})`);
              }
            } else {
              Logger.warn('RalphLoop', `Render scoring failed: ${renderResult.error}`);
              if (normalizedOptions.chatMode) {
                normalizedOptions.onThought?.(`Render analysis skipped: ${renderResult.error}`);
              }
            }
            await pipeline.close();
          } catch (renderError) {
            Logger.warn('RalphLoop', 'Render scoring error:', renderError);
            if (normalizedOptions.chatMode) { normalizedOptions.onThought?.('Render analysis unavailable'); }
          }
        }
        const iterationContext: IterationContext = {
          iteration,
          prompt: loadedPrompt,
          usedPrompt,
          code: currentCode,
          evaluation: { score: evaluation.score, issues: evaluation.issues ?? [], confidence: evaluation.confidence ?? 1, failureClass: evaluation.failureClass ?? 'none', },
          timestamp: new Date().toISOString(),
          maxIterations: normalizedOptions.maxIterations,
          selectedCandidateIndex: candidates.length > 0 ? (candidates[winnerIndex]?.index ?? winnerIndex) : 0,
          numCandidatesGenerated: numCandidates,
          generatorThinking: lastThinking,
          generatorModel: lastModel,
          evaluatorReasoning: evaluation.evaluatorReasoning ?? extractScoringReasoning(evaluation),
          evaluatorRepairAdvice: evaluation.repairAdvice,
          stageTimings: [{ label: 'Generate', durationMs: generationDurationMs }, { label: 'Evaluate', durationMs: evaluationDurationMs },],
        };
        ContextAccumulation.save(iterationContext);
        normalizedOptions.onIteration?.(iterationContext);
        finalScore = evaluation.score;
        finalConfidence = evaluation.confidence ?? 1;
        finalFailureClass = evaluation.failureClass ?? 'none';
        finalEvaluation = generationEvaluationFromQualityEvaluation(evaluation);
        if (evaluation.score > bestScore && evaluationHonest) {
          const domainForValidation = String(normalizedOptions.collabDomain || normalizedOptions.mode || 'p5');
          if (CodeValidator.validate(currentCode, domainForValidation).valid) {
            bestScore = evaluation.score;
            bestCode = currentCode;
            bestConfidence = evaluation.confidence ?? 1;
            bestFailureClass = evaluation.failureClass ?? 'none';
            bestEvaluation = generationEvaluationFromQualityEvaluation(evaluation);
            bestThinking = lastThinking;
            bestProvider = lastProvider;
            bestModel = lastModel;
            bestActiveAdaptationIds = [...lastActiveAdaptationIds];
          }
        }
        let persistedCurrentIteration = false;
        const promiseDetected = PromiseDetector.detect(currentCode);
        normalizedOptions.onProgress?.({ iteration, score: evaluation.score, promiseDetected, code: currentCode, timestamp: iterationContext.timestamp, });
        if (normalizedOptions.signal?.aborted) {
          reason = 'aborted by user';
          break;
        }
        previousCode = currentCode;
        const persistStartedAt = Date.now();
        await persistence.saveIteration(iteration, currentCode);
        await persistence.saveMergeStep(iteration);
        logStageTiming(`iter${iteration}:persist:gallery`, persistStartedAt);
        persistedCurrentIteration = true;
        if (normalizedOptions.signal?.aborted) {
          reason = 'aborted by user';
          break;
        }
        const gateDecision = creativeIterationGate.decide({
          iteration,
          prompt,
          score: evaluation.score,
          evaluationConfidence: evaluation.confidence ?? 1,
          evaluationFailureClass: evaluation.failureClass ?? 'none',
          isComplete,
          maxIterations: normalizedOptions.maxIterations,
          minQualityScore: normalizedOptions.minQualityScore,
          domainQualityThresholds: normalizedOptions.domainQualityThresholds,
          collabDomain: normalizedOptions.collabDomain,
          disableIterationExtension: normalizedOptions._disableIterationExtension,
        });
        const domain = gateDecision.domain;
        if (gateDecision.logMessage) { Logger.info('RalphLoop', gateDecision.logMessage); }
        if (gateDecision.maxIterations !== normalizedOptions.maxIterations) {
          normalizedOptions.maxIterations = gateDecision.maxIterations;
          if (normalizedOptions.chatMode && gateDecision.thought) { normalizedOptions.onThought?.(gateDecision.thought); }
        }
        const archiveEvalConfidence = evaluation.confidence ?? 1;
        const archiveEvalFailureClass = evaluation.failureClass ?? 'none';
        const isHonestScore = isHonestFitnessScore(evaluation.confidence, evaluation.failureClass);
        if (archiveLearning && evaluation.score >= 0.65 && isHonestScore) {
          const archiveAddStartedAt = Date.now();
          const archiveMetadata: Record<string, unknown> = { iteration, domain: normalizedOptions.collabDomain || 'p5', evaluationConfidence: archiveEvalConfidence, evaluationFailureClass: archiveEvalFailureClass, };
          if (evaluation.renderMeasure) archiveMetadata.renderMeasure = evaluation.renderMeasure;
          await archiveLearning.addOutput(loadedPrompt, currentCode, normalizedOptions.collabDomain || 'p5', evaluation.score, archiveMetadata,);
          logStageTiming(`iter${iteration}:archive:add-output`, archiveAddStartedAt);
        } else if (archiveLearning && evaluation.score >= 0.65) {
          Logger.info(
            'RalphLoop',
            `archive: skipped degraded exemplar (score ${evaluation.score.toFixed(2)}, ` +
              `confidence ${archiveEvalConfidence}, failureClass ${archiveEvalFailureClass}) — ` +
              `not a trustworthy fitness signal`,
          );
        }
        if (gateDecision.shouldBreak) {
          completed = gateDecision.completed;
          reason = gateDecision.reason;
          break;
        }
        const evolutionStartedAt = Date.now();
        const { noveltyScore, hints } = evolution.update(iteration, currentCode, evaluation.score, prompt, evaluationHonest,);
        logStageTiming(`iter${iteration}:evolution:update`, evolutionStartedAt);
        if (evolutionEngine && evaluationHonest) { recentScores.push(evaluation.score); }
        if (hints) {
          ContextAccumulation.save({
            iteration: iteration + 0.2,
            prompt,
            usedPrompt: '',
            code: '',
            evaluation: { score: 0, issues: [hints.trim()], aestheticModelHint: hints.trim(), },
            timestamp: new Date().toISOString(),
            maxIterations: normalizedOptions.maxIterations,
          });
        }
        if (
          normalizedOptions.autoCompost && evaluationHonest && evaluation.score >= 0.7 && normalizedOptions.project
        ) {
          try {
            const compostConfig = mergeCompostConfig();
            const heap = new CompostHeap(compostConfig);
            const tempDir = path.join(normalizedOptions.galleryDir, normalizedOptions.project);
            const codePath = path.join(tempDir, `v${iteration}.js`);
            const fs = await import('node:fs/promises');
            await fs.mkdir(tempDir, { recursive: true });
            await fs.writeFile(codePath, currentCode, 'utf-8');
            await heap.addFile(codePath);
            eventBus.emit(EventTypes.COMPOST_STAGE, 'RalphLoop', {
              stage: 'auto-compost',
              message: `Auto-fed iteration ${iteration} (score: ${evaluation.score.toFixed(2)}) to compost heap`,
            });
            if (await heap.isOverCapacity()) {
              const { openCompostMill } = await import('../compost/openCompostMill.js');
              const mill = openCompostMill({ llm: new LLMClient({ role: 'generator' }), projectStore, config: compostConfig });
              await mill.digest();
              compostMaterials = await mill.getGenerationMaterials(normalizedOptions.collabDomain || 'p5');
              eventBus.emit(EventTypes.COMPOST_STAGE, 'RalphLoop', { stage: 'auto-digest', message: 'Heap at capacity — triggered auto-digest', });
            }
          } catch (err) { Logger.warn('RalphLoop', 'Auto-compost failed:', err); }
        }
        if (normalizedOptions.guidanceEngine) {
          const guidance = normalizedOptions.guidanceEngine;
          if (guidance.updateIteration) { guidance.updateIteration(iteration, evaluation.score); }
          const suggestions = guidance.suggestNextAction({
            prompt: loadedPrompt,
            domain: normalizedOptions.collabDomain as unknown as import('../conversation/types.js').Domain,
            techniques: [],
            constraints: [],
            references: [],
            iteration,
            currentScore: evaluation.score,
          });
          if (normalizedOptions.chatMode) {
            for (const suggestion of suggestions) { normalizedOptions.onSuggestion?.(suggestion); }
          }
        }
        if (!persistedCurrentIteration) {
          previousCode = currentCode;
          await persistence.saveIteration(iteration, currentCode);
          await persistence.saveMergeStep(iteration);
          persistedCurrentIteration = true;
        }
        try {
          const detectedDomain = CodeValidator.detectDomain(currentCode);
          if (detectedDomain === 'revideo' || detectedDomain === 'hyperframes') {
            const { Exporter } = await import('../export/Exporter.js');
            const videoFs = await import('node:fs/promises');
            const videoOutDir = path.join(normalizedOptions.galleryDir, normalizedOptions.project, 'video');
            await videoFs.mkdir(videoOutDir, { recursive: true });
            const videoPath = path.join(videoOutDir, `v${iteration}-${detectedDomain}.mp4`);
            const exporter = new Exporter();
            await exporter.exportVideo(currentCode, videoPath, { domain: detectedDomain, fps: 30 });
            Logger.info('RalphLoop', `Video rendered: ${videoPath}`);
            try {
              const gallery = new (await import('../gallery/Gallery.js')).Gallery(normalizedOptions.galleryDir);
              await gallery.saveVideoIteration(normalizedOptions.project, iteration, currentCode, videoPath, detectedDomain);
            } catch (galleryErr) { Logger.warn('RalphLoop', 'Failed to save video iteration metadata:', galleryErr instanceof Error ? galleryErr.message : galleryErr); }
          }
        } catch (videoErr) { Logger.warn('RalphLoop', 'Video render skipped:', videoErr instanceof Error ? videoErr.message : videoErr); }
        const gitCommitStartedAt = Date.now();
        await gitIntegration.commitIteration({
          prompt: loadedPrompt,
          score: evaluation.score,
          iteration,
          code: currentCode,
          filePath: path.join(normalizedOptions.galleryDir, normalizedOptions.project, `v${iteration}.js`),
          model: lastModel,
        });
        logStageTiming(`iter${iteration}:git:commit-iteration`, gitCommitStartedAt);
        if (evaluationHonest) { scoreHistory.push(evaluation.score); }
        if (evaluationHonest) {
          const stagnationResult = stagnation.check(iteration, evaluation.score, noveltyScore, prompt, domain);
          if (stagnationResult.exploreAggressively !== undefined) {
            const wasExploring = successRateTracker.shouldExploreAggressively();
            successRateTracker.recordAttempt(evaluation.score >= 0.7);
            const isExploring = successRateTracker.shouldExploreAggressively();
            if (!wasExploring && isExploring) {
              Logger.info('RalphLoop', `Entering high-exploration mode (success rate: ${(stagnationResult.successRate ?? 0).toFixed(2)})`);
              if (normalizedOptions.chatMode) { normalizedOptions.onThought?.('Success rate dropped — increasing exploration...'); }
            } else if (wasExploring && !isExploring) {
              Logger.info('RalphLoop', `Exiting high-exploration mode (success rate: ${successRateTracker.getSuccessRate().toFixed(2)})`);
              if (normalizedOptions.chatMode) { normalizedOptions.onThought?.('Success rate recovered — returning to normal mode'); }
            }
          }
          if (stagnationResult.shouldBreak) {
            reason = stagnationResult.reason;
            break;
          }
        }
        if (scoreHistory.length >= CONVERGENCE_WINDOW) {
          const recentScores = scoreHistory.slice(-CONVERGENCE_WINDOW);
          const maxInWindow = Math.max(...recentScores);
          const minInWindow = Math.min(...recentScores);
          const improvement = maxInWindow - minInWindow;
          if (improvement < CONVERGENCE_THRESHOLD) {
            reason = `convergence detected (score plateau: ${minInWindow.toFixed(3)}-${maxInWindow.toFixed(3)} over ${CONVERGENCE_WINDOW} iterations)`;
            Logger.info('RalphLoop', reason);
            break;
          }
        }
        eventBus.emit(EventTypes.LOOP_ITERATION, 'RalphLoop', { iteration, maxIterations: normalizedOptions.maxIterations, score: evaluation.score, promiseDetected, durationMs: Date.now() - startTime, });
        if (promiseDetected) {
          completed = true;
          reason = 'promise detected in generated code';
          break;
        }
        const elapsed = (Date.now() - startTime) / 1000 / 60;
        if (elapsed > normalizedOptions.timeoutMinutes) {
          reason = `Timeout exceeded (${normalizedOptions.timeoutMinutes} minutes)`;
          break;
        }
      } catch (error) {
        if (isAbortError(error) || normalizedOptions.signal?.aborted) {
          completed = false;
          reason = 'aborted by user';
          break;
        }
        if (process.env.NODE_ENV !== 'test') {
          await metaHarness.onGenerationComplete({
            success: false,
            model: normalizedOptions.useSwarm ? 'swarm' : 'local',
            domain: normalizedOptions.collabDomain || Domain.P5,
            prompt: prompt,
            error: formatError('RalphLoop', error),
            duration: Date.now() - startTime,
          });
        }
        if (!normalizedOptions.tolerateErrors) { throw error; }
        const errorText = error instanceof Error ? error.message : String(error);
        const lastGood = ContextAccumulation.getHistory().filter(h => h.code).at(-1);
        const carriedCode = previousCode || lastGood?.code || '';
        const carried = carriedCode.length > 0;
        ContextAccumulation.save({
          iteration: iteration + 0.5,
          prompt,
          usedPrompt: '',
          code: carriedCode,
          evaluation: {
            score: lastGood?.evaluation.score ?? 0,
            issues: [`iteration ${iteration} failed before it could be scored: ${errorText.slice(0, 300)}`],
            confidence: 0,
            failureClass: 'infra',
          },
          timestamp: new Date().toISOString(),
          maxIterations: normalizedOptions.maxIterations,
        });
        eventBus.emit(EventTypes.LOOP_ITERATION, 'RalphLoop', { iteration, error: errorText, carriedForward: carried, carriedCodeLength: carriedCode.length, });
        if (!carried) {
          Logger.warn('RalphLoop', `iteration ${iteration} failed and no earlier code exists: the next iteration carries only the error text (${errorText.slice(0, 200)})`);
        }
      } finally {
        for (const restore of evoRestores) { restore(); }
      }
    }
    if (!reason) {
      if (iteration >= normalizedOptions.maxIterations) {
        reason = `max iterations reached (${normalizedOptions.maxIterations})`;
        completed = false;
      } else { reason = 'Loop terminated'; }
    }
    } finally {
      const gitEndRunStartedAt = Date.now();
      await gitIntegration.endRun(reason || 'loop ended', sessionId);
      logStageTiming('postloop:git-end-run', gitEndRunStartedAt);
    }
    try {
      const duration = Date.now() - startTime;
      if (process.env.NODE_ENV !== 'test') {
        const metaHarnessStartedAt = Date.now();
        await metaHarness.onGenerationComplete({
          success: completed,
          model: lastModel || (normalizedOptions.useSwarm ? 'swarm' : 'local'),
          domain: normalizedOptions.collabDomain || 'p5',
          prompt: prompt,
          code: currentCode,
          error: completed ? undefined : reason,
          duration: duration,
          thinking: lastThinking,
        });
        logStageTiming('postloop:meta-harness', metaHarnessStartedAt);
      }
      if (qualityArchive) {
        const archiveSaveStartedAt = Date.now();
        await qualityArchive.save();
        logStageTiming('postloop:archive-save', archiveSaveStartedAt);
      }
      if (normalizedOptions.useMapElites) {
        const mapElitesPath = `${homedir()}/.sinter/map_elites.json`;
        const mapElites = normalizedOptions._mapElites;
        if (mapElites) {
          await mapElites.save(mapElitesPath).catch((err) => { Logger.warn('RalphLoop', 'Failed to save MAP-Elites:', err instanceof Error ? err.message : err); });
        }
      }
      if (aestheticModel) {
        const aestheticPath = `${homedir()}/.sinter/aesthetic_model.json`;
        await aestheticModel.save(aestheticPath).catch((err) => { Logger.warn('RalphLoop', 'Failed to save aesthetic model:', err instanceof Error ? err.message : err); });
      }
      eventBus.emit(EventTypes.PROCESS_END, 'RalphLoop', { process: 'ralph-loop', success: completed, durationMs: Date.now() - startTime, reason, iterations: iteration, finalScore, });
      const returnBest = bestScore >= 0;
      const swappedForBest = returnBest && bestCode !== currentCode;
      const reportedCode = returnBest ? bestCode : currentCode;
      const reportedScore = returnBest ? bestScore : finalScore;
      const reportedConfidence = returnBest ? bestConfidence : finalConfidence;
      const reportedFailureClass = returnBest ? bestFailureClass : finalFailureClass;
      const reportedEvaluationHonest = isHonestFitnessScore(reportedConfidence, reportedFailureClass);
      let runArtifact: import('../fs/types.js').SinterObjectRef | undefined;
      if (reportedCode) {
        try {
          runArtifact = liminalFs.writeArtifact({
            kind: 'generated-code',
            content: reportedCode,
            filename: 'final.js',
            metadata: { project: normalizedOptions.project, iterations: iteration, finalScore: reportedScore, reason, duration, sessionId, },
          });
        } catch (err) { Logger.warn('RalphLoop', 'SinterFS writeArtifact failed:', err); }
      }
      try {
        liminalFs.recordRun({
          runId: sessionId,
          prompt,
          project: normalizedOptions.project,
          status: completed ? 'completed' : 'suspended',
          artifacts: runArtifact ? [runArtifact] : [],
          metadata: { iterations: iteration, finalScore: reportedScore, reason, duration, },
        });
      } catch (err) { Logger.warn('RalphLoop', 'SinterFS recordRun (final) failed:', err); }
      if (process.env.NODE_ENV !== 'test' && reportedCode && reportedEvaluationHonest) {
        const emergenceStartedAt = Date.now();
        try {
          const { EmergenceHooks } = await import('../emergence/EmergenceHooks.js');
          const { DreamArchiveSourceAdmission } = await import('../dreaming/research/DreamArchiveSourceAdmission.js');
          const { createDreamRenderedEvidenceAuthority } = await import('../dreaming/research/DreamResearchEvidence.js');
          const renderedEvidence = createDreamRenderedEvidenceAuthority();
          const creativeRun = await new EmergenceHooks(liminalFs, undefined, new DreamArchiveSourceAdmission(renderedEvidence.resolver)).onCreativeRun({
            output: reportedCode,
            qualityScore: reportedScore,
            provenance: 'fresh-generation',
            seed: sessionId,
            runId: sessionId,
            runParams: { project: normalizedOptions.project, domain: normalizedOptions.collabDomain ?? 'p5', model: returnBest ? bestModel : lastModel, },
          });
          Logger.info(
            'RalphLoop',
            `emergence placement: ${creativeRun.placement.outcome} ` +
              `(cell ${creativeRun.placement.cellId}, novelty ${creativeRun.signals.novelty.toFixed(2)}, ` +
              `accepted ${creativeRun.placement.accepted})`,
          );
        } catch (err) { Logger.warn('RalphLoop', 'Failed to record emergence outcome:', err instanceof Error ? err.message : err); }
        logStageTiming('postloop:emergence-hooks', emergenceStartedAt);
      } else if (process.env.NODE_ENV !== 'test' && reportedCode) {
        Logger.info(
          'RalphLoop',
          `emergence: skipped degraded run (failureClass ${reportedFailureClass}, confidence ${reportedConfidence}) — ` +
            `not recorded as taste/emergence experience`,
        );
      }
      const reportedProvider = returnBest ? bestProvider : lastProvider;
      const reportedModel = returnBest ? bestModel : lastModel;
      const reportedAdaptationIds = returnBest ? bestActiveAdaptationIds : lastActiveAdaptationIds;
      const completionTimestamp = new Date().toISOString();
      if (reportedCode) {
        try {
          const recorded = await appendFitnessObservation({
            runId: sessionId,
            domain: String(normalizedOptions.collabDomain ?? normalizedOptions.mode ?? 'p5'),
            provider: reportedProvider,
            model: reportedModel,
            sourceCode: reportedCode,
            score: returnBest ? bestScore : finalScore,
            confidence: reportedConfidence,
            failureClass: reportedFailureClass,
            activeAdaptationIds: reportedAdaptationIds,
            timestamp: completionTimestamp,
            durationMs: duration,
          });
          if (recorded) { await emitRalphLoopScoringEvents(recorded.observation, duration); }
        } catch (error) { Logger.warn('RalphLoop', 'Failed to record fitness observation:', error); }
      }
      return {
        code: reportedCode,
        iterations: iteration,
        completed,
        reason: swappedForBest
          ? `${reason} (returned best valid candidate, score ${bestScore.toFixed(2)})`
          : reason,
        timestamp: completionTimestamp,
        duration,
        finalScore: returnBest ? bestScore : finalScore,
        evaluationConfidence: returnBest ? bestConfidence : finalConfidence,
        evaluationFailureClass: returnBest ? bestFailureClass : finalFailureClass,
        evaluation: returnBest ? bestEvaluation : finalEvaluation,
        project: normalizedOptions.project,
        thinking: returnBest ? bestThinking : lastThinking,
        provider: reportedProvider,
        model: reportedModel,
        activeAdaptationIds: reportedAdaptationIds,
      };
    } finally {
      try {
        liminalFs.close();
      } catch {
        // ignore close errors
      }
    }
  }
  static getState(): { iteration: number; history: IterationContext[] } {
    const history = ContextAccumulation.getHistory();
    return { iteration: history.length, history };
  }
  static reset(): void { ContextAccumulation.clear(); }
  static isRunning(): boolean { return RalphLoop.activeRuns > 0; }
  static getProgress(): { iteration: number; maxIterations?: number; progress: number } | null {
    const history = ContextAccumulation.getHistory();
    if (history.length === 0) return null;
    const mostRecentRealContext = [...history].reverse().find((context) => (Number.isInteger(context.iteration) && context.iteration > 0));
    const mostRecentContext = (mostRecentRealContext ?? history[history.length - 1]) as IterationContext;
    const iteration = mostRecentContext?.iteration ?? history.length;
    const maxIterations = mostRecentContext?.maxIterations || DEFAULT_MAX_ITERATIONS;
    return { iteration, maxIterations, progress: Math.min(1, iteration / maxIterations), };
  }
  static isCodeComplete(code: string, domain?: string): boolean { return isCodeComplete(code, domain); }
}
const AUDIO_DOMAINS = new Set(['tone', 'strudel']);
function isAudioDomain(domain?: string): boolean { return AUDIO_DOMAINS.has(String(domain || '').toLowerCase()); }
function detectOutputType(code: string): 'p5' | 'three' | 'glsl' | 'hydra' | 'strudel' | 'revideo' | 'unknown' {
  if (code.includes('function setup()') || code.includes('createCanvas')) { return 'p5'; }
  if (code.includes('THREE.') || code.includes('WebGLRenderer')) { return 'three'; }
  if (code.includes('void main') && code.includes('gl_FragColor')) { return 'glsl'; }
  if (code.includes('.out(o0)') || code.includes('src(o0)')) { return 'hydra'; }
  if (code.includes('.s(') && (code.includes('stack') || code.includes('$:'))) { return 'strudel'; }
  if (code.includes('makeScene') || code.includes('@revideo')) { return 'revideo'; }
  return 'unknown';
}
