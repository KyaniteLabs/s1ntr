import { RalphLoop } from './core/RalphLoop.js';
import { writeTheorySidecar } from './utils/theorySidecar.js';
import { GuidanceEngine } from './conversation/GuidanceEngine.js';
import { ValidationError } from './errors/ValidationError.js';
import { GenerationError } from './errors/GenerationError.js';
import { CodeValidator } from './core/CodeValidator.js';
import { CreativeEvaluator } from './core/CreativeEvaluator.js';
import { PromiseDetector } from './core/PromiseDetector.js';
import { PromptStore } from './core/PromptStore.js';
import { ContextAccumulation } from './core/ContextAccumulation.js';
import { createHash } from 'node:crypto';
import type { CreativeFragment, FragmentOrigin } from './core/types.js';
import { seedToFragment, compostFragmentToFragment, minedFragmentToFragment, scavengerToFragment, isFromOrigin, } from './core/types.js';
import { validatePrompt } from './utils/validation.js';
import { P5Generator } from './generators/p5/P5Generator.js';
import { P5GeneratorLLM } from './generators/p5/P5GeneratorLLM.js';
import type { HTMLGeneratorOptions as _HTMLGeneratorOptions } from './generators/html/HTMLWebGenerator.js';
import type { ASCIIOptions as _ASCIIOptions, ASCIIStyle as _ASCIIStyle } from './generators/ascii/ASCIIArtGenerator.js';
import { Renderer } from './render/Renderer.js';
import { PreviewServer } from './render/PreviewServer.js';
import { Exporter, type Project } from './export/Exporter.js';
import { Gallery, type Iteration } from './gallery/Gallery.js';
import { SeedArchive, type SeedMetadata } from './gallery/SeedArchive.js';
import { MapElites } from './evolution/MapElites.js';
import { NoveltyArchive } from './evolution/NoveltyArchive.js';
import { extractBehavior, detectDomain } from './evolution/BehaviorVectors.js';
import { AestheticModel } from './evolution/AestheticModel.js';
import { MetaMode } from './evolution/MetaMode.js';
import { SafetyGuardrails } from './core/SafetyGuardrails.js';
import { metaHarness } from './harness/MetaHarnessIntegration.js';
import { validateLLMConfig } from './config/schema.js';
import { generateVisuals } from './generateVisuals.js';
import { generateMusicToVisual } from './musicToVisual/generateMusicToVisual.js';
import { generateMusic } from './music/generateMusic.js';
import fs from 'fs/promises';
import path from 'path';
import { resolveOutputPath, assertSafeSegment } from './utils/normalizePath.js';
import { SERVICE_DEFAULTS } from './constants/index.js';
export const SINTER_VERSION = '2.6.0';
export interface SinterConfig {
  name: string;
  version: string;
  loop: { maxIterations: number; timeoutMinutes: number; completionPromise: string; };
  creative: { defaultFramework: 'p5.js'; evaluationCriteria: string[]; minQualityScore: number; };
  gallery: { autoSave: boolean; maxHistoryPerProject: number; };
  renderer: { port: number; screenshotOnIteration: boolean; };
}
export const defaultConfig: SinterConfig = {
  name: 'sinter',
  version: SINTER_VERSION,
  loop: { maxIterations: 20, timeoutMinutes: 30, completionPromise: 'COMPLETE', },
  creative: { defaultFramework: 'p5.js', evaluationCriteria: ['aesthetic', 'technical', 'novelty'], minQualityScore: 0.7, },
  gallery: { autoSave: true, maxHistoryPerProject: 50, },
  renderer: { port: SERVICE_DEFAULTS.PREVIEW_PORT, screenshotOnIteration: true, },
};
type SourceFileExtension = 'js' | 'svg' | 'txt' | 'py';
export function getSourceFileExtension(code: string): SourceFileExtension {
  const domain = CodeValidator.detectDomain(code);
  if (domain === 'svg') return 'svg';
  if (domain === 'ascii' || domain === 'textgen') return 'txt';
  if (domain === 'blender') return 'py';
  return 'js';
}
function isCurrentRunIteration(iteration: { timestamp: string }, runStartedAt: number): boolean {
  const timestamp = Date.parse(iteration.timestamp);
  return Number.isFinite(timestamp) && timestamp >= runStartedAt;
}
export async function run(prompt: string, options: {
  maxIterations?: number;
  timeoutMinutes?: number;
  output?: string;
  project?: string;
  minQualityScore?: number;
  galleryDir?: string;
  seedCode?: string;
  seedTemplate?: string;
  tolerateErrors?: boolean;
  creativeOptions?: { evaluationCriteria?: string[] };
  onProgress?: (data: { iteration: number; score: number; promiseDetected: boolean; code: string; timestamp: string }) => void;
  signal?: AbortSignal;
  swarm?: import('./types/options/SwarmOptions.js').SwarmOptions;
  useIntuition?: boolean;
  useArchiveLearning?: boolean;
  archivePath?: string;
  collabDomain?: import('./types/domains.js').Domain;
  /** Enable the AestheticCritic "soul" guardrails in the quality gate. */
  useAestheticGuardrails?: boolean;
  aestheticConfig?: { preset?: string; strictness?: 'lenient' | 'moderate' | 'strict'; constraints?: Record<string, unknown> };
  providerCallBudget?: import('./llm/ActionProviderBudget.js').ActionProviderBudgetPlan;
  evalMode?: import('./config/FeatureFlags.js').EvalMode;
  requirePreEvaluationPersistence?: boolean;
} = {}): Promise<{
  code: string;
  iterations: number;
  completed: boolean;
  reason: string;
  timestamp: string;
  duration: number;
  finalScore: number;
  evaluationConfidence?: number;
  evaluationFailureClass?: 'none' | 'render' | 'validator' | 'parse' | 'scorer' | 'infra' | 'legacy';
  project?: string;
  outputDir: string;
  prompt: string;
  htmlPath?: string;
  sourcePath?: string;
  jsPath?: string;
  zipPath?: string;
  domainSidecarPath?: string;
  thinking?: string;
  model?: string;
  providerCallBudget?: import('./llm/ActionProviderBudget.js').ActionProviderBudgetSnapshot;
  artifactDigest: string;
  preEvaluationArtifact?: { sourcePath: string; playablePath: string; manifestPath: string; artifactDigest: string; sourceDigest: string; playableDigest: string; persistedAt: string; };
  renderedEvidenceArtifact?: {
    receiptPath: string;
    receiptDigest: string;
    artifactDigest: string;
    earlyFramePath: string;
    earlyFrameDigest: string;
    lateFramePath: string;
    lateFrameDigest: string;
    evaluationReceiptPath?: string;
    evaluationReceiptDigest?: string;
  };
}> {
  const startTime = Date.now();
  const {
    maxIterations = 20,
    timeoutMinutes = 30,
    output = './output',
    project = 'default',
    minQualityScore = 0.7,
    galleryDir = 'gallery',
    seedCode,
    seedTemplate,
    tolerateErrors = false,
    creativeOptions,
    onProgress,
    signal
  } = options;
  const evaluationCriteria = creativeOptions?.evaluationCriteria ?? defaultConfig.creative.evaluationCriteria;
  try {
    const rawConfig = { baseUrl: process.env.LIMINAL_LLM_BASE_URL, apiKey: process.env.LIMINAL_LLM_API_KEY, model: process.env.LIMINAL_LLM_MODEL, };
    validateLLMConfig(rawConfig);
    validatePrompt(prompt);
    const cwd = process.cwd();
    const outputResolved = resolveOutputPath(cwd, output);
    const galleryDirResolved = resolveOutputPath(cwd, galleryDir);
    assertSafeSegment(project, 'Project name');
    await fs.mkdir(outputResolved, { recursive: true });
    const guidanceEngine = new GuidanceEngine();
    const exporter = new Exporter();
    const preEvaluationArtifacts = new Map<string, { sourcePath: string; playablePath: string; manifestPath: string; artifactDigest: string; sourceDigest: string; playableDigest: string; persistedAt: string; }>();
    const renderedEvidenceArtifacts = new Map<string, {
      receiptPath: string;
      receiptDigest: string;
      artifactDigest: string;
      earlyFramePath: string;
      earlyFrameDigest: string;
      lateFramePath: string;
      lateFrameDigest: string;
      evaluationReceiptPath?: string;
      evaluationReceiptDigest?: string;
    }>();
    const loopResult = await RalphLoop.run(prompt, {
      maxIterations,
      timeoutMinutes,
      galleryDir: galleryDirResolved,
      project,
      tolerateErrors,
      minQualityScore,
      seedCode,
      seedTemplate,
      evaluationCriteria,
      onProgress,
      signal,
      swarm: options.swarm,
      useIntuition: options.useIntuition,
      useArchiveLearning: options.useArchiveLearning,
      archivePath: options.archivePath,
      collabDomain: options.collabDomain,
      // B8: forward the AestheticCritic guardrails so --aesthetic actually runs the
      // set useAestheticGuardrails the critic never ran in the autonomous path.
      useAestheticGuardrails: options.useAestheticGuardrails,
      aestheticConfig: options.aestheticConfig,
      guidanceEngine,
      onCandidateGenerated: async ({ iteration, candidateIndex, kind, code }) => {
        const artifactDigest = createHash('sha256').update(code).digest('hex');
        const stem = `${project}-candidate-${iteration}-${candidateIndex + 1}-${kind}-${artifactDigest.slice(0, 12)}`;
        const sourcePath = path.join(outputResolved, `${stem}.${getSourceFileExtension(code)}`);
        const playablePath = path.join(outputResolved, `${stem}.html`);
        const manifestPath = path.join(outputResolved, `${stem}.pre-evaluation.json`);
        await exporter.exportHTML(code, playablePath);
        if (sourcePath.endsWith('.svg') || sourcePath.endsWith('.txt') || sourcePath.endsWith('.py')) { await fs.writeFile(sourcePath, code, 'utf-8'); } else { await exporter.exportJS(code, sourcePath); }
        const sourceDigest = createHash('sha256') .update(await fs.readFile(sourcePath)) .digest('hex');
        const playableDigest = createHash('sha256') .update(await fs.readFile(playablePath)) .digest('hex');
        const persistedAt = new Date().toISOString();
        const artifact = { sourcePath, playablePath, manifestPath, artifactDigest, sourceDigest, playableDigest, persistedAt };
        await fs.writeFile(manifestPath, `${JSON.stringify(artifact, null, 2)}\n`, 'utf-8');
        preEvaluationArtifacts.set(artifactDigest, artifact);
      },
      onRenderedEvidence: async ({ code, evidence }) => {
        const artifactDigest = createHash('sha256').update(code).digest('hex');
        const source = preEvaluationArtifacts.get(artifactDigest);
        if (!source || !evidence.screenshot || !evidence.lateScreenshot) return;
        const stem = source.sourcePath.replace(/\.[^.]+$/, '');
        const earlyFramePath = `${stem}.early.png`;
        const lateFramePath = `${stem}.late.png`;
        const receiptPath = `${stem}.render-evidence.json`;
        await fs.writeFile(earlyFramePath, Buffer.from(evidence.screenshot.dataBase64, 'base64'));
        await fs.writeFile(lateFramePath, Buffer.from(evidence.lateScreenshot.dataBase64, 'base64'));
        const digestFile = async (file: string) => createHash('sha256') .update(await fs.readFile(file)).digest('hex');
        const earlyFrameDigest = await digestFile(earlyFramePath);
        const lateFrameDigest = await digestFile(lateFramePath);
        const receipt = {
          schemaVersion: 1, artifactDigest, sourceDigest: source.sourceDigest,
          playableDigest: source.playableDigest, earlyFramePath, earlyFrameDigest,
          lateFramePath, lateFrameDigest, framesDiffer: earlyFrameDigest !== lateFrameDigest,
          rendererEnvironmentDigest: evidence.rendererEnvironmentDigest,
          timingMs: evidence.timingMs, runtimeErrors: evidence.errors ?? [],
          logs: evidence.logs ?? [], audio: evidence.audio, playback: evidence.playback,
          interaction: evidence.interaction, containment: evidence.containment,
          infraUnavailable: evidence.infraUnavailable,
          candidateFailure: evidence.candidateFailure,
          capturedAt: new Date().toISOString(),
        };
        await fs.writeFile(receiptPath, `${JSON.stringify(receipt, null, 2)}\n`, 'utf-8');
        renderedEvidenceArtifacts.set(artifactDigest, { receiptPath, receiptDigest: await digestFile(receiptPath), artifactDigest, earlyFramePath, earlyFrameDigest, lateFramePath, lateFrameDigest, });
      },
      providerCallBudget: options.providerCallBudget,
      evalMode: options.evalMode,
    });
    const finalValidation = CodeValidator.validate(loopResult.code, options.collabDomain);
    if (!finalValidation.valid) { throw new ValidationError('Generation failed validation', finalValidation.errors, { reason: loopResult.reason }); }
    const finalCode = finalValidation.cleanedCode;
    const artifactDigest = createHash('sha256').update(finalCode).digest('hex');
    const preEvaluationArtifact = preEvaluationArtifacts.get(artifactDigest);
    if (options.requirePreEvaluationPersistence && !preEvaluationArtifact) {
      throw new ValidationError('Exact final candidate was not persisted before evaluation', ['Missing pre-evaluation source/playable digest manifest'],);
    }
    let renderedEvidenceArtifact = renderedEvidenceArtifacts.get(artifactDigest);
    const domain = String(options.collabDomain ?? '').toLowerCase();
    const requiresRenderedEvidence = options.evalMode !== 'legacy' && domain !== 'tone' && domain !== 'strudel';
    if (options.requirePreEvaluationPersistence && requiresRenderedEvidence && !renderedEvidenceArtifact) {
      throw new ValidationError('Exact final candidate has no persisted rendered evidence', ['Missing early frame, late frame, or render-evidence receipt'],);
    }
    if (renderedEvidenceArtifact) {
      const evaluationReceiptPath = renderedEvidenceArtifact.receiptPath
        .replace(/\.render-evidence\.json$/, '.rendered-evaluation.json');
      const evaluationReceipt = {
        schemaVersion: 1, artifactDigest,
        renderEvidenceReceiptDigest: renderedEvidenceArtifact.receiptDigest,
        score: loopResult.finalScore,
        confidence: loopResult.evaluationConfidence,
        failureClass: loopResult.evaluationFailureClass,
        reasoning: loopResult.evaluation?.reasoning,
        dimensionScores: loopResult.evaluation?.dimensionScores,
        repairAdvice: loopResult.evaluation?.repairAdvice,
        renderMeasure: loopResult.evaluation?.renderMeasure,
        calibrationDigest: loopResult.evaluation?.calibrationDigest,
        evaluatedAt: new Date().toISOString(),
      };
      await fs.writeFile(evaluationReceiptPath, `${JSON.stringify(evaluationReceipt, null, 2)}\n`, 'utf-8');
      renderedEvidenceArtifact = { ...renderedEvidenceArtifact, evaluationReceiptPath, evaluationReceiptDigest: createHash('sha256') .update(await fs.readFile(evaluationReceiptPath)).digest('hex'), };
    }
    const htmlPath = path.join(outputResolved, `${project}-final.html`);
    await exporter.exportHTML(finalCode, htmlPath, options.collabDomain);
    let domainSidecarPath: string | undefined;
    const collabDomainLower = String(options.collabDomain || '').toLowerCase();
    if (collabDomainLower === 'freeform' || collabDomainLower === 'custom' || collabDomainLower === 'meta') {
      try {
        const { parseMetaDescriptorFromHtml } = await import('./generators/custom/CustomGenerator.js');
        const descriptor = parseMetaDescriptorFromHtml(finalCode);
        if (descriptor) {
          domainSidecarPath = path.join(outputResolved, `${project}-final.domain.json`);
          await fs.writeFile(domainSidecarPath, `${JSON.stringify(descriptor, null, 2)}\n`, 'utf-8');
        }
      } catch { domainSidecarPath = undefined; }
    }
    const sourcePath = path.join(outputResolved, `${project}-final.${getSourceFileExtension(finalCode)}`);
    if (finalValidation.theoryAssessment && finalValidation.theoryAssessment.length > 0) { writeTheorySidecar(sourcePath, options.collabDomain, finalValidation.theoryAssessment); }
    if (sourcePath.endsWith('.svg') || sourcePath.endsWith('.txt') || sourcePath.endsWith('.py')) { await fs.writeFile(sourcePath, finalCode, 'utf-8'); } else { await exporter.exportJS(finalCode, sourcePath, options.collabDomain); }
    const gallery = new Gallery(galleryDirResolved);
    let zipPath: string | undefined;
    try {
      const history = (await gallery.loadHistory(project)).filter((iter) => isCurrentRunIteration(iter, startTime));
      const projectData: Project = {
        name: project,
        iterations: (history.length > 0 ? history : [{ code: finalCode, timestamp: loopResult.timestamp }]).map((iter, index) => {
          const code = 'code' in iter && iter.code != null
            ? iter.code
            : JSON.stringify({ type: 'organism', musicCode: (iter as { musicCode: string; visualCode: string }).musicCode, visualCode: (iter as { musicCode: string; visualCode: string }).visualCode, });
          return { version: index + 1, code, timestamp: iter.timestamp };
        })
      };
      zipPath = path.join(outputResolved, `${project}-archive.zip`);
      await exporter.exportZIP(projectData, zipPath);
    } catch {
      const simpleProject: Project = { name: project, iterations: [{ version: 1, code: loopResult.code, timestamp: loopResult.timestamp }] };
      zipPath = path.join(outputResolved, `${project}-archive.zip`);
      await exporter.exportZIP(simpleProject, zipPath);
    }
    const duration = Date.now() - startTime;
    if (process.env.NODE_ENV !== 'test') {
      await metaHarness.onGenerationComplete({
        success: loopResult.completed,
        model: loopResult.model || 'local',
        domain: 'unknown', // Generators report their own domain with thinking
        prompt: prompt,
        code: loopResult.code,
        error: loopResult.completed ? undefined : loopResult.reason,
        duration: duration,
        thinking: loopResult.thinking,
      });
    }
    return {
      code: loopResult.code,
      iterations: loopResult.iterations,
      completed: loopResult.completed,
      reason: loopResult.reason,
      timestamp: loopResult.timestamp,
      duration,
      finalScore: loopResult.finalScore,
      evaluationConfidence: loopResult.evaluationConfidence,
      evaluationFailureClass: loopResult.evaluationFailureClass,
      project: loopResult.project,
      outputDir: outputResolved,
      prompt,
      htmlPath,
      sourcePath,
      jsPath: sourcePath,
      zipPath,
      domainSidecarPath,
      thinking: loopResult.thinking,
      model: loopResult.model,
      providerCallBudget: loopResult.providerCallBudget,
      artifactDigest,
      preEvaluationArtifact,
      renderedEvidenceArtifact,
    };
  } catch (error) {
    if (process.env.NODE_ENV !== 'test') {
      await metaHarness.onGenerationComplete({
        success: false,
        model: 'local',
        domain: 'unknown', // Generators report their own domain with thinking
        prompt: prompt,
        error: error instanceof Error ? error.message : 'Unknown error',
        duration: Date.now() - startTime,
      });
    }
    throw new GenerationError(
        `Sinter run failed: ${error instanceof Error ? error.message : 'Unknown error'}`,
        'unknown',
        {},
        error instanceof Error ? error : undefined
      );
  }
}
export async function runFromArgs(args: { prompt: string; maxIterations?: number; output?: string; project?: string; }) {
  const { prompt, maxIterations = 20, output = './output', project = 'default' } = args;
  return run(prompt, { maxIterations, output, project });
}
export class Sinter {
  private config: SinterConfig;
  constructor(config: Partial<SinterConfig> = {}) { this.config = { ...defaultConfig, ...config }; }
  getConfig(): SinterConfig { return this.config; }
  async run(prompt: string, options?: {
    maxIterations?: number;
    timeoutMinutes?: number;
    output?: string;
    project?: string;
    minQualityScore?: number;
    tolerateErrors?: boolean;
    creativeOptions?: { evaluationCriteria?: string[] };
  }) {
    return run(prompt, {
      ...options,
      maxIterations: options?.maxIterations || this.config.loop.maxIterations,
      timeoutMinutes: options?.timeoutMinutes || this.config.loop.timeoutMinutes,
      minQualityScore: options?.minQualityScore || this.config.creative.minQualityScore,
      creativeOptions: options?.creativeOptions ?? { evaluationCriteria: this.config.creative.evaluationCriteria }
    });
  }
}
export { RalphLoop };
import { requestImprovement } from './core/SelfImprovement.js';
export { CreativeEvaluator };
export { PromiseDetector };
export { PromptStore };
export { ContextAccumulation };
export type { CreativeFragment, FragmentOrigin };
export { seedToFragment, compostFragmentToFragment, minedFragmentToFragment, scavengerToFragment, isFromOrigin };
export { P5Generator };
export { Renderer };
export { PreviewServer };
export { Exporter, type Project };
export { ProjectSerializer } from './composition/ProjectSerializer.js';
export { Gallery, type Iteration };
export { SeedArchive, type SeedMetadata };
// Safety Guardrails
export { generateMusic };
export default {
  run,
  runFromArgs,
  Sinter,
  RalphLoop,
  requestImprovement,
  CreativeEvaluator,
  PromiseDetector,
  PromptStore,
  ContextAccumulation,
  seedToFragment,
  compostFragmentToFragment,
  minedFragmentToFragment,
  scavengerToFragment,
  isFromOrigin,
  P5Generator,
  Renderer,
  PreviewServer,
  Exporter,
  Gallery,
  SeedArchive,
  MapElites,
  NoveltyArchive,
  extractBehavior,
  detectDomain,
  AestheticModel,
  MetaMode,
  SafetyGuardrails,
  generateVisuals,
  generateMusicToVisual,
  generateMusic,
  SINTER_VERSION,
  defaultConfig
};
export { P5GeneratorLLM };
// Guardrails
// Aesthetic guardrails
export * from './publicExports.js';
export { writeCliCognitiveReceipt } from './cli/CognitiveReceiptReporter.js';
