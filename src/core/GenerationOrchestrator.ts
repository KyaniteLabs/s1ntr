import { Domain, legacyDomainId } from '../types/domains.js';
import { buildDomainTeaching as buildSharedDomainTeaching } from '../generators/DomainTeaching.js';
import { reasoningCapture } from '../llm/ReasoningCapture.js';
import { generatorRegistry } from '../generators/GeneratorRegistry.js';
import type { GeneratorEntry, GeneratorResult as GeneratorResultType } from '../generators/GeneratorRegistry.js';
import { registerAllGenerators } from '../generators/registerGenerators.js';
import { resolveLocalGeneratorOverride } from '../generators/resolveLocalGenerator.js';
import { runWithGeneratorOverride } from '../llm/generatorOverrideContext.js';
import { Gallery } from '../gallery/Gallery.js';
import { CollaborationEngine, type PhaseUpdate } from '../collab/CollaborationEngine.js';
import { SwarmOrchestrator } from '../swarm/SwarmOrchestrator.js';
import { MiningEngine } from '../swarm/MiningEngine.js';
import { ArchiveLearning } from '../learning/index.js';
import type { NormalizedLoopOptions } from './LoopConfig.js';
import { getEffectiveConfig } from '../config/ConfigLoader.js';
import { detectProviderLabel } from '../config/ProviderRuntime.js';
import { Logger } from '../utils/Logger.js';
import { AmbiguityDetector } from './AmbiguityDetector.js';
import type { ClarifyResult, GenerationSuccess } from './clarify.js';
import { abortable, throwIfAborted } from '../utils/abort.js';
type DispatchResult = { entry: GeneratorEntry; confidence: number } | null;
export function entryNameForDomain(domain?: Domain | string): string | null {
  const value = legacyDomainId(String(domain || '')).toLowerCase();
  if (!value) return null;
  if (value === Domain.GLSL || value === Domain.SHADER || value === Domain.WEBGL) return 'shader';
  if (value === Domain.KINETIC) return 'kinetic';
  if (value === Domain.NBE) return 'nbe';
  if (value === Domain.DATAVIZ) return 'dataviz';
  if (value === Domain.FREEFORM) return 'custom';
  if (value === Domain.BLENDER) return 'blender';
  if (value === Domain.DATAMOSH) return 'datamosh';
  if (value === Domain.CINEMA) return 'cinema';
  if (value === Domain.TEXTGEN) return 'textgen';
  if (value === Domain.P5 || value === Domain.THREE || value === Domain.HYDRA || value === Domain.TONE || value === Domain.STRUDEL || value === Domain.ASCII || value === Domain.SVG || value === Domain.HTML) return value;
  return null;
}
function dispatchForRequestedDomain(domain?: Domain | string): DispatchResult {
  const entryName = entryNameForDomain(domain);
  if (!entryName || typeof generatorRegistry.getAll !== 'function') return null;
  const entries = generatorRegistry.getAll();
  const entry = entries.find((candidate) => candidate.name === entryName)
    ?? (entryName === 'custom' ? entries.find((candidate) => candidate.name === 'freeform') : undefined);
  return entry ? { entry, confidence: 1 } : null;
}
export type GenerationResult = ClarifyResult | GenerationSuccess;
function normalizeGeneratorResult(
  result: string | GeneratorResultType
): GenerationSuccess {
  if (typeof result === 'string') { return { needsClarification: false, code: result }; }
  return {
    needsClarification: false,
    code: result.code,
    thinking: result.thinking,
    provider: result.provider,
    model: result.model,
    activeAdaptationIds: result.activeAdaptationIds,
    recoveredFromThinking: result.recoveredFromThinking,
    warnings: [],
  };
}
function extractCode(result: string | GeneratorResultType): string {
  if (typeof result === 'string') { return result; }
  return result.code;
}
async function collabLLMCaller(
  prompt: string, systemPrompt: string | undefined, normalizedOptions: NormalizedLoopOptions, dispatched: DispatchResult, signal?: AbortSignal,
): Promise<string> {
  if (normalizedOptions.collabConfig?.callLLM) {
    return signal
      ? normalizedOptions.collabConfig.callLLM(prompt, systemPrompt, { signal })
      : normalizedOptions.collabConfig.callLLM(prompt, systemPrompt);
  }
  const composedPrompt = systemPrompt?.trim()
    ? `${systemPrompt.trim()}\n\n${prompt}`
    : prompt;
  if (dispatched?.entry) {
    const result = await dispatched.entry.generate(composedPrompt, signal ? { signal } : {});
    return extractCode(result);
  }
  const { P5GeneratorLLM } = await import('../generators/p5/P5GeneratorLLM.js');
  const config = await getEffectiveConfig(undefined, process.cwd());
  const generator = new P5GeneratorLLM(config.baseUrl ? { baseUrl: config.baseUrl, model: config.model, apiKey: config.apiKey, role: 'generator' } : undefined);
  const result = await generator.generate(composedPrompt, signal ? { signal } : undefined);
  return extractCode(result);
}
export class GenerationOrchestrator {
  private buildDomainTeaching(domain: string): string { return buildSharedDomainTeaching(domain); }
  constructor(
    private options: NormalizedLoopOptions, private gallery: Gallery, private archiveLearning: ArchiveLearning | null
  ) {}
  async generate(
    usedPrompt: string, _loadedPrompt: string, bypassCache?: boolean, signal?: AbortSignal,
  ): Promise<GenerationResult> {
    const override = resolveLocalGeneratorOverride(this.options.collabDomain);
    const result = await runWithGeneratorOverride(override, () => this.generateInner(usedPrompt, _loadedPrompt, bypassCache, signal),);
    if (override && !result.needsClarification) {
      result.model = override.model;
      result.provider = detectProviderLabel(override.baseUrl, override.model);
    }
    return result;
  }
  private async generateInner(
    usedPrompt: string, _loadedPrompt: string, bypassCache?: boolean, signal?: AbortSignal,
  ): Promise<GenerationResult> {
    throwIfAborted(signal);
    await registerAllGenerators();
    throwIfAborted(signal);
    const dispatched = dispatchForRequestedDomain(this.options.collabDomain) ?? generatorRegistry.dispatch(usedPrompt);
    if (this.options.useSwarm) {
      const result = await this.generateWithSwarm(usedPrompt, dispatched, signal);
      throwIfAborted(signal);
      return result;
    }
    if (this.options.useDeepCollab || this.options.useCollab) {
      const result = await this.generateWithCollaboration(usedPrompt, dispatched, signal);
      throwIfAborted(signal);
      return result;
    }
    if (dispatched) {
      const generatorParams = bypassCache !== undefined || signal ? { bypassCache, signal } : undefined;
      const result = generatorParams ? await dispatched.entry.generate(usedPrompt, generatorParams) : await dispatched.entry.generate(usedPrompt);
      throwIfAborted(signal);
      return normalizeGeneratorResult(result);
    }
    const ambiguityDetector = new AmbiguityDetector();
    const issues = ambiguityDetector.detect(usedPrompt);
    if (issues.length > 0) {
      const hints = ambiguityDetector.getDomainHints(usedPrompt);
      const questions = issues.slice(0, 4).map((issue) => ({
        question: issue.suggestedQuestion,
        options: null, // free-text answer
        default: '',
      }));
      return { needsClarification: true, clarifyingQuestions: questions, suggestions: hints, } as ClarifyResult;
    }
    const { P5GeneratorLLM } = await import('../generators/p5/P5GeneratorLLM.js');
    const config = await getEffectiveConfig(undefined, process.cwd());
    const generator = new P5GeneratorLLM(config.baseUrl ? { baseUrl: config.baseUrl, model: config.model, apiKey: config.apiKey, role: 'generator' } : undefined, { bypassCache });
    const result = await generator.generateFull(usedPrompt, { bypassCache, signal });
    throwIfAborted(signal);
    return { ...normalizeGeneratorResult(result), provider: result.provenance?.provider, model: result.provenance?.model, activeAdaptationIds: [], };
  }
  private async generateWithSwarm(prompt: string, dispatched: DispatchResult, signal?: AbortSignal): Promise<GenerationResult> {
    const orchestrator = new SwarmOrchestrator(this.options.swarmConfig, {
      signal,
      calibrationLedgerPath: this.options.swarmConfig?.calibrationLedgerPath,
      callOllama: (_model, personaSystemPrompt, userPrompt, callOptions) => {
        const callerSignal = callOptions?.signal ?? signal;
        throwIfAborted(callerSignal);
        return abortable(collabLLMCaller(userPrompt, personaSystemPrompt, this.options, dispatched, callerSignal), callerSignal,);
      },
      onProgress: (data) => {
        throwIfAborted(signal);
        this.options.onProgress?.({ iteration: data.round, score: 0, promiseDetected: false, code: '', timestamp: new Date().toISOString(), });
      },
    });
    const swarmResult = await abortable(orchestrator.run(prompt, this.options.swarmMode), signal);
    throwIfAborted(signal);
    const warnings: string[] = [];
    if (this.options.project) {
      try {
        await this.gallery.saveSwarmSession(this.options.project, swarmResult);
      } catch (err) {
        const msg = err instanceof Error ? err.message : String(err);
        Logger.error('GenerationOrchestrator', 'Swarm session save failed:', err);
        warnings.push(`Swarm session save failed: ${msg}`);
      }
    }
    if (this.archiveLearning) {
      try {
        const mined = MiningEngine.mineResult(swarmResult);
        for (const fragment of mined) { await this.archiveLearning.addFragment(fragment, this.options.collabDomain || 'p5'); }
      } catch (err) {
        const msg = err instanceof Error ? err.message : String(err);
        Logger.error('GenerationOrchestrator', 'Swarm mining failed:', err);
        warnings.push(`Swarm mining failed: ${msg}`);
      }
    }
    return { needsClarification: false, code: swarmResult.finalOutput, warnings: warnings.length > 0 ? warnings : undefined };
  }
  private async generateWithCollaboration(
    usedPrompt: string, dispatched: DispatchResult, signal?: AbortSignal,
  ): Promise<GenerationResult> {
    const llmCaller = async (prompt: string, _systemPrompt?: string, callOpts?: { signal?: AbortSignal }) => {
      const activeSignal = callOpts?.signal ?? signal;
      throwIfAborted(activeSignal);
      const domain = this.options.collabDomain || Domain.P5;
      const teaching = this.buildDomainTeaching(String(domain));
      const systemWithTeaching = `${_systemPrompt ?? ''}${teaching ? `\n\n${teaching}` : ''}`.trim();
      const startedAt = Date.now();
      const result = await abortable(collabLLMCaller(prompt, systemWithTeaching, this.options, dispatched, activeSignal), activeSignal);
      try {
        const raw = typeof result === 'object' && result !== null
          ? String((result as { text?: string }).text ?? (result as { content?: string }).content ?? result)
          : String(result);
        const model = typeof result === 'object' && result !== null
          ? String((result as { provenance?: { model?: string } }).provenance?.model ?? 'unknown')
          : 'unknown';
        reasoningCapture.capture({ model, prompt: prompt.slice(0, 200), rawOutput: raw.slice(0, 20000), outcome: 'success', duration: Date.now() - startedAt, iteration: 0, });
      } catch { /* telemetry must never break generation */ }
      return result;
    };
    const engine = new CollaborationEngine({
      domain: this.options.collabDomain || Domain.P5,
      systemPrompt: '',
      callLLM: llmCaller,
      signal,
      convergenceThreshold: this.options.collabConfig?.convergenceThreshold,
      maxRounds: this.options.collabConfig?.maxRounds ?? this.options.collabConfig?.maxPhases,
      swarmConfig: {
        mode: this.options.swarmMode ?? 'hybrid',
        maxRounds: this.options.swarmConfig?.maxRounds ?? this.options.collabConfig?.maxRounds ?? this.options.collabConfig?.maxPhases ?? 4,
        ...this.options.swarmConfig,
      },
      onProgress: (update: PhaseUpdate & { mode: string }) => {
        throwIfAborted(signal);
        this.options.onProgress?.({ iteration: 0, score: update.quality || 0, promiseDetected: false, code: update.output || '', timestamp: new Date().toISOString(), });
      },
    });
    const collabResult = await abortable(engine.run(usedPrompt), signal);
    throwIfAborted(signal);
    return { needsClarification: false, code: collabResult.output };
  }
}
