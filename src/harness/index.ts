export { failureLogger, FailureLogger, type FailureRecord } from './FailureLogger.js';
export { patternDetector, PatternDetector, type Pattern, KNOWN_PATTERNS } from './PatternDetector.js';
export { metaHarness, MetaHarnessIntegration, type MetaHarnessStatus } from './MetaHarnessIntegration.js';
export {
  createEnvelope,
  appendProofStep,
  validateEnvelopeForGreen,
  evaluateWaveGate,
  linkGuidanceContinuity,
  attachRequeueContinuity,
  validateGuidanceContinuity,
  writeEnvelope,
  lessonIdentity,
  isFailureRetryable,
  classifyTimeoutError,
  type CompoundRunEnvelope,
  type CompoundFailureClass,
  type TimeoutSource,
} from './CompoundRunEnvelope.js';
export { publishDiagnosePlan, normalizePlanText } from './PlanPublisher.js';
export { DIAGNOSE_READ_ROOTS, isPathAllowlisted, assertPathAllowlisted, } from './DiagnosePathAllowlist.js';
export {
  withLearnedGuidance,
  writeDiagnosePlanFile,
  recordSelfImproveOutcome,
  verifyPatternBeforeLearn,
  formatAdaptationGuidanceLine,
  extractAdaptationId,
  identityOracleContainsAdaptationId,
  loadLearnedGuidanceLines,
  LEARNED_SECTION_HEADER,
  ADAPTATION_TAG_RE,
} from './SelfImproveCompoundLoop.js';
export { harnessMemory, HarnessMemory, type HarnessMemoryState, type HarnessTask, type AdaptationRecord, type MemoryEpisode, type PatternHistory, } from './HarnessMemory.js';
export { selfEvaluation, SelfEvaluation, type TaskOutcome, type StrategyMetrics, type SelfEvaluationReport, } from './SelfEvaluation.js';
export {
  getProviderConfig,
  getActiveProvider,
  getActiveProviderConfig,
  listConfiguredProviders,
  isProviderConfigured,
  detectProviderFromUrl,
  getHarnessLLMConfig,
  getHarnessProviderConfig,
  PROVIDER_TEMPLATES,
  type ProviderType,
  type ProviderConfig,
  type HarnessLLMConfig,
} from './MultiProviderConfig.js';
export { HarnessAgent, createHarnessAgent, LLMModeAgent, createLLMModeAgent, type AgentTask, type AgentStep, type AgentSession, type LLMTask, type LLMSession, } from './agent/index.js';
export { readFileTool, writeFileTool, applyEditTool, runBuildTool, runTestsTool, executeSkillTool, searchCodeTool, searchDocsTool, runLintTool, runFocusedTestsTool, rateLimiter, validationGuard, } from './tools/index.js';
export { SkillLoader, type LoadedSkill } from './skills/SkillLoader.js';
export { toolTelemetry, ToolTelemetry, telemetryWrapper, TelemetryWrapper, type ToolCallRecord, type ToolTelemetryAnalysis, type ToolContext, } from './tools/index.js';
