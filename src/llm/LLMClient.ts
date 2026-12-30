import { appendFileSync, mkdirSync, writeFileSync } from 'node:fs';
import { join as pathJoin } from 'node:path';
import { debitCurrentCampaignFunding, claimCurrentCampaignTransportProof, hasCurrentCampaignFundingContext, settleCurrentCampaignFunding, } from '../creative-run/CampaignExecutionAuthority.js';
import { LLMError, LLMVisionRequiredError, LLMReasoningExhaustedError, LLMCircuitOpenError, LLMTimeoutError, LLMAuthError, LLMRateLimitError, isTransientNetworkError } from './errors.js';
import { providerRequestDigest } from './ProviderRequestDigest.js';
import { LLMGenerationError } from '../errors/LLMGenerationError.js';
export { LLMError, LLMVisionRequiredError, LLMReasoningExhaustedError, LLMTimeoutError, LLMRateLimitError, LLMAuthError } from './errors.js';
import { CircuitBreaker } from './CircuitBreaker.js';
import { SERVICE_DEFAULTS } from '../constants/index.js';
import { PromptLibrary } from '../prompts/index.js';
import { resolvePromptTier, tiered } from '../prompts/PromptTier.js';
import { CapabilityRegistry, defaultOutputCeiling } from './CapabilityRegistry.js';
import { RetryManager } from './RetryManager.js';
import { TIMEOUT_DEFAULT_MS, TIMEOUT_EVALUATOR_MS, TIMEOUT_OLLAMA_MS, TRUNCATE_SHORT, TRUNCATE_LONG, TOKEN_LIMIT_XL } from '../constants/limits.js';
import { CacheManager } from './CacheManager.js';
import { eventBus, EventTypes } from '../core/EventBus.js';
import { sanitizeOutputWithReasoning } from './outputSanitization.js';
export { sanitizeOutputWithReasoning, sanitizeOutput, isCodeComplete } from './outputSanitization.js';
import { validateUrl, getAllowedHostsFromEnv, SSRFError } from '../security/UrlValidator.js';
import { failureLogger } from '../harness/FailureLogger.js';
import { detectProviderFromUrl } from '../harness/MultiProviderConfig.js';
import { env } from '../utils/env.js';
import { Logger } from '../utils/Logger.js';
import { Provider } from '../types/providers.js';
import { recordEvent } from '../telemetry/EventLedger.js';
import {
  buildGenerationAttemptEventV1,
  type GenerationAttemptCounterDelta,
  type GenerationAttemptEventV1,
  type GenerationAttemptFailureReason,
  type GenerationAttemptStage,
  type GenerationAttemptTelemetryContext,
} from '../telemetry/generationAttemptEvent.js';
const LOCAL_MODEL_DETECT_TIMEOUT_MS = 2500;
const LEGACY_LM_STUDIO_MODEL_PLACEHOLDER = 'local-model';
const DEFAULT_SYSTEM_PROMPT = 'You are a helpful assistant.';
export type ProviderAttemptGuard = () => void | Promise<void>;
import { assertRoleBoundProviderAttempt, assertProviderAttemptAllowed, currentHarnessTransportAuthority, currentProductTransportGrant, } from './providerAttemptContext.js';
export type { ProductTransportPurpose, LiminalProductTransportGrant, } from './providerAttemptContext.js';
export { productPurposeForRole, withProviderAttemptGuard, withHarnessTransportAuthority, withLiminalProductTransportAuthority, withProviderAttemptLimit, assertProviderAttemptAllowed, assertRoleBoundProviderAttempt, } from './providerAttemptContext.js';
export function assertGenerativeModel(model: string): void {
  if (CapabilityRegistry.isDecisionModel(model)) {
    throw new Error(`DECISION_MODEL_NOT_GENERATIVE: ${model} answers typed questions only; route it through DecisionModelClient`);
  }
}
export function normalizeSystemPrompt(systemPrompt: string | undefined | null): string {
  if (typeof systemPrompt === 'string' && systemPrompt.trim().length > 0) { return systemPrompt; }
  return DEFAULT_SYSTEM_PROMPT;
}
import { createProvider, transportEndpoint } from './ProviderFactory.js';
import { BaseProvider } from './providers/BaseProvider.js';
import type { ProviderImageInput, ProviderRequest, ProviderResponse, StreamEvent, ThinkingConfig, TokenLogprob, TokenUsage } from './ProviderTypes.js';
import type { ModelRole, ResolvedRoleConfig, RoleConfigFile } from '../config/RoleConfig.js';
import { loadRoleConfig, getFallbacks, isFatalRoleConfigError, resolveThinkingConfig, envRoleTimeout } from '../config/RoleConfig.js';
import { isGLMCodingPlanModel, type GLMCodingPlanModel } from '../identity/GLMCodingPlanSeat.js';
import { KILO_SEAT_FALLBACKS, isKiloGatewayUrl, isCodexProxyUrl, isOllamaCloudUrl } from '../config/KiloGateway.js';
import { getActiveGeneratorOverride } from './generatorOverrideContext.js';
import { selectApiKeyForEndpoint, selectRoleApiKeyForEndpoint } from '../config/ProviderKeyResolver.js';
import { PROVIDER_ORDER, apiKeyEnvNamesForProvider, detectProviderLabel, firstUsableApiKey, readRuntimeEnv, apiStyleForEndpoint, sameProviderEndpoint, } from '../config/ProviderRuntime.js';
import { compactLLMErrorProvenance, extractLLMErrorProvenance, type LLMRequestProvenance } from './ErrorProvenance.js';
import { buildExecutorIdentity, isKnownResponseModelAlias, isLunaIdentity } from '../identity/canonicalAlias.js';
import { decideRoleEligibility } from '../identity/roleEligibilityPolicy.js';
import type { EligibilityPhase, ExecutorIdentity, ModelEffort } from '../identity/types.js';
import type { ExecutorAttestationV2, ExecutorAttestationV3 } from '../identity/executorAttestation.js';
import { classifyProviderSurface, isOwnerLanGatewayUrl, resolveRuntimeExecutorAuthority, loadPinnedProductionHostAuthority } from '../identity/executorAuthorityBootstrap.js';
import { canonicalCliSeatUrl } from '../identity/cliSeatUrl.js';
import { loadGLMCodingPlanSeat } from '../identity/GLMCodingPlanSeat.js';
import { parseHermesSeat } from '../identity/cliSeatUrl.js';
import type { ExecutorAttemptRecord, ExecutorAttestationRef, HarnessAttemptContext, HarnessExecutorProjection, HarnessTransportAuthority, } from '../identity/harnessTransportGuard.js';
import { projectExecutorAttemptHistory, toExecutorAttemptRecord, toExecutorAttestationRef, } from '../identity/harnessTransportGuard.js';
import { sha256Hex } from '../utils/sha256.js';
import { redactUrlCredentials } from '../utils/redactUrl.js';
interface VerifiedHarnessCompletion { readonly ref: ExecutorAttestationRef; readonly attestation: ExecutorAttestationV2 | ExecutorAttestationV3; }
export interface LLMConfig {
  baseUrl: string;
  apiKey?: string;
  model: string;
  provider?: string;
  name?: string;
  description?: string;
  temperature?: number;
  maxTokens?: number;
  timeout?: number;
  role?: ModelRole;
  explicitTransportOnly?: boolean;
  harnessTransportAuthority?: HarnessTransportAuthority;
  apiStyle?: 'openai' | 'ollama' | 'anthropic';
  endpointPath?: string;
  headers?: Record<string, string>;
  transformRequest?: (body: unknown) => unknown;
  parseResponse?: (data: unknown) => { content: string; reasoning?: string } | null;
  thinking?: ThinkingConfig;
  grokSubscriptionSeat?: boolean;
  glmCodingPlanSeat?: boolean;
  minimaxTokenPlanSeat?: boolean;
  keySource?: string;
}
const TRANSPORT_FAILURE_PATTERN = /fetch failed|econnrefused|econnreset|enotfound|etimedout|socket hang up|network/i;
const PRE_TRANSPORT_REFUSAL_PATTERN = /^(?:SSRF Protection:|Harness executor blocked|Roleless provider transport|Provider transport requires|CAMPAIGN_FUNDING_|PROVIDER_BUDGET_|Action provider-call budget)/;
function isPreTransportRefusal(error: Error): boolean {
  if (error instanceof SSRFError) return true;
  if (error instanceof LLMError && error.provider === 'authority') return true;
  return PRE_TRANSPORT_REFUSAL_PATTERN.test(error.message);
}
export function breakerRule(error: unknown): '5xx' | 'timeout' | 'transport' {
  if (error instanceof LLMTimeoutError) return 'timeout';
  if (error instanceof LLMError && error.statusCode !== undefined) return '5xx';
  return 'transport';
}
export function isBreakerFailure(error: unknown): boolean {
  if (!(error instanceof Error)) return false;
  if (error.name === 'AbortError') return false;
  if (isPreTransportRefusal(error)) return false;
  if (error instanceof LLMReasoningExhaustedError) return false;
  if (error instanceof LLMTimeoutError) return true;
  if (error instanceof LLMAuthError || error instanceof LLMRateLimitError) return false;
  if (error instanceof LLMError && error.statusCode !== undefined) return error.statusCode >= 500;
  return TRANSPORT_FAILURE_PATTERN.test(error.message);
}
export interface LLMResponse {
  code: string;
  explanation?: string;
  reasoning?: string;
  thinking?: string;
  recoveredFromThinking?: boolean;
  success: boolean;
  error?: string;
  fromCache?: boolean;
  isComplete?: boolean;
  finishReason?: ProviderResponse['finishReason'];
  reasoningTraceId?: string;
  thinkingSource?: string;
  reasoningQuality?: number;
  detectedPatterns?: string[];
  provenance?: LLMRequestProvenance;
  usage?: TokenUsage;
  tokenLogprobs?: TokenLogprob[];
  executorAttestations?: readonly ExecutorAttestationRef[];
}
export function sumTokenUsage(...parts: ReadonlyArray<TokenUsage | undefined>): TokenUsage | undefined {
  const reported = parts.filter((u): u is TokenUsage => u !== undefined);
  if (reported.length === 0) return undefined;
  const total: TokenUsage = { inputTokens: 0, outputTokens: 0 };
  for (const u of reported) {
    total.inputTokens += u.inputTokens;
    total.outputTokens += u.outputTokens;
    if (u.thinkingTokens !== undefined) total.thinkingTokens = (total.thinkingTokens ?? 0) + u.thinkingTokens;
  }
  return total;
}
export interface LLMCompleteResult {
  text: string;
  success: boolean;
  error?: string;
  provider?: string;
  model?: string;
  endpoint?: string;
  statusCode?: number;
  retryable?: boolean;
  responseBody?: string;
  provenance?: LLMRequestProvenance;
  endpointStyle?: LLMRequestProvenance['endpointStyle'];
  fallbackUsed?: boolean;
  fallbackFrom?: string;
  fallbackTo?: string;
  errorSource?: 'provider' | 'client' | 'network' | 'unknown';
  usage?: TokenUsage;
  executorAttestations?: readonly ExecutorAttestationRef[];
}
export interface LLMResponseCacheStore {
  get(system: string | null | undefined, user: string | null | undefined, scope?: string): string | null;
  set(system: string | null | undefined, user: string | null | undefined, value: string | null | undefined, scope?: string): void;
  clear?(): void;
  readonly size?: number;
  readonly enabled?: boolean;
}
export class LLMClient {
  private config: LLMConfig;
  private cache: LLMResponseCacheStore = new CacheManager({ enabled: true });
  private provider: BaseProvider | null = null;
  private role: ModelRole | undefined;
  private readonly harnessTransportAuthority: HarnessTransportAuthority | undefined;
  private readonly hasExplicitHarnessTransportAuthority: boolean;
  private harnessExecutorProjection: HarnessExecutorProjection = { status: 'idle', attempts: [] };
  private readonly executorAttemptHistory: ExecutorAttemptRecord[] = [];
  private readonly currentExecutorAttempts: ExecutorAttemptRecord[] = [];
  private lastRoleTraceDigest: string | null = null;
  private readonly explicitEndpointConfig: boolean;
  private readonly pinnedTransport: boolean;
  private readonly explicitTemperatureConfig: boolean;
  private readonly explicitMaxTokensConfig: boolean;
  private readonly explicitTimeout: number | undefined;
  private roleConfigResolutionPromise: Promise<void> | null = null;
  private static roleConfigs: Record<ModelRole, ResolvedRoleConfig> | null = null;
  private static codingPlanVerified = new Map<GLMCodingPlanModel, boolean>();
  private static codingPlanDeclarationVerified(requestedModel: string | undefined): boolean {
    if (!isGLMCodingPlanModel(requestedModel)) { return false; }
    let verified = LLMClient.codingPlanVerified.get(requestedModel);
    if (verified === undefined) {
      try {
        const { binding } = loadGLMCodingPlanSeat({ registry: loadPinnedProductionHostAuthority().registry, model: requestedModel, });
        verified = binding.subject.model === requestedModel;
      } catch { verified = false; }
      LLMClient.codingPlanVerified.set(requestedModel, verified);
    }
    return verified;
  }
  private static roleConfigFile: RoleConfigFile | null = null;
  private fallbackProviders: BaseProvider[] | null = null;
  private breakers = new Map<string, CircuitBreaker>();
  private breakerWindows = new Map<string, { firstError?: { rule: string; message: string }; record?: { id: string; count: number }; }>();
  private formatFallbackFailure(model: string, error: unknown): string {
    const reason = error instanceof Error ? error.message : String(error);
    return `${model}: ${reason}`;
  }
  private withFallbackDiagnostics(primaryError: unknown, failures: string[]): Error {
    const suffix = failures.length > 0
      ? ` Fallbacks exhausted (${failures.join(' | ')})`
      : '';
    if (primaryError instanceof LLMError) {
      return new LLMError(
        `${primaryError.message}${suffix}`,
        primaryError.provider,
        primaryError.statusCode,
        primaryError.retryable,
        { model: primaryError.model, endpoint: primaryError.endpoint, statusText: primaryError.statusText, responseBody: primaryError.responseBody, },
      );
    }
    if (primaryError instanceof Error) {
      return new Error(`${primaryError.message}${suffix}`, { cause: primaryError });
    }
    return new Error(`Unknown error${suffix}`);
  }
  private parseToolArguments(raw: string, toolName: string): Record<string, unknown> {
    try {
      const parsed = JSON.parse(raw);
      if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) { return parsed as Record<string, unknown>; }
      throw new Error('arguments must be a JSON object');
    } catch (error) {
      const reason = error instanceof Error ? error.message : String(error);
      throw new Error(`Tool ${toolName} arguments invalid: ${reason}`);
    }
  }
  private extractToolCodeCandidate(args: Record<string, unknown>, toolResult: string): string | null {
    if (typeof args.code !== 'string' || args.code.trim().length === 0) return null;
    try {
      const parsed = JSON.parse(toolResult);
      if (
        parsed && typeof parsed === 'object' &&
        ((parsed as { valid?: unknown }).valid === false || (parsed as { success?: unknown }).success === false ||
          (parsed as { ok?: unknown }).ok === false)
      ) { return null; }
    } catch {
      if (/\b(error|invalid|failed|failure)\b/i.test(toolResult)) return null;
    }
    return args.code;
  }
  private contentOrToolCodeCandidate(content: string, fallbackCode: string | null): string { return content && content.trim().length > 0 ? content : fallbackCode || ''; }
  constructor(rawConfig?: Partial<LLMConfig>, deps?: { cache?: LLMResponseCacheStore }) {
    if (deps?.cache) this.cache = deps.cache;
    const override = rawConfig?.role === 'generator' && !rawConfig.explicitTransportOnly ? getActiveGeneratorOverride() : undefined;
    const config: Partial<LLMConfig> | undefined = override
      ? {
        ...rawConfig,
        baseUrl: override.baseUrl, model: override.model, apiKey: override.apiKey,
        provider: undefined, headers: undefined, endpointPath: undefined,
        glmCodingPlanSeat: false, minimaxTokenPlanSeat: false,
      }
      : rawConfig;
    this.role = config?.role;
    this.hasExplicitHarnessTransportAuthority = config?.harnessTransportAuthority !== undefined;
    this.harnessTransportAuthority = this.role ? resolveRuntimeExecutorAuthority(config?.harnessTransportAuthority) : config?.harnessTransportAuthority;
    const durableAttempts = this.harnessTransportAuthority?.readAttemptHistory?.() ?? [];
    this.executorAttemptHistory.push(...durableAttempts);
    this.currentExecutorAttempts.push(...durableAttempts);
    this.lastRoleTraceDigest = durableAttempts.at(-1)?.policyTraceDigest ?? null;
    this.harnessExecutorProjection = projectExecutorAttemptHistory(this.executorAttemptHistory);
    this.explicitEndpointConfig = Boolean(config?.baseUrl || config?.model || config?.apiKey || env('LLM_BASE_URL') || env('LLM_MODEL'));
    this.explicitTemperatureConfig = config?.temperature !== undefined;
    this.explicitMaxTokensConfig = config?.maxTokens !== undefined;
    this.explicitTimeout = config?.timeout;
    let roleBaseUrl: string | undefined;
    let roleProvider: ResolvedRoleConfig['provider'];
    let roleApiKey: string | undefined;
    let roleModel: string | undefined;
    let roleTemperature: number | undefined;
    let roleMaxTokens: number | undefined;
    let roleThinking: ThinkingConfig | undefined;
    let roleTimeout: number | undefined;
    let roleSeatFlag: boolean | undefined;
    let roleMinimaxSeatFlag: boolean | undefined;
    if (this.role) {
      const roleCfg = LLMClient.getRoleConfigSync(this.role);
      if (roleCfg) {
        roleSeatFlag = roleCfg.glmCodingPlanSeat;
        roleMinimaxSeatFlag = roleCfg.minimaxTokenPlanSeat;
        roleBaseUrl = roleCfg.baseUrl;
        roleProvider = roleCfg.provider;
        roleApiKey = roleCfg.apiKey;
        roleModel = roleCfg.model;
        roleTemperature = roleCfg.temperature;
        roleMaxTokens = roleCfg.maxTokens;
        roleThinking = roleCfg.thinking;
        roleTimeout = roleCfg.timeout;
      }
    }
    const genericEnvAllowed = !this.role || this.role === 'generator';
    const genericEnvBaseUrl = genericEnvAllowed ? env('LLM_BASE_URL') : undefined;
    const generatorEnvBaseUrl = this.role === 'generator' ? env('GENERATOR_BASE_URL') : undefined;
    const envBaseUrl = generatorEnvBaseUrl || genericEnvBaseUrl;
    const envModel = (this.role === 'generator' ? env('GENERATOR_MODEL') : undefined) || (genericEnvAllowed ? env('LLM_MODEL') : undefined);
    const keepsRoleSeat = roleBaseUrl !== undefined && (!config?.baseUrl || config.baseUrl === roleBaseUrl || sameProviderEndpoint(config.baseUrl, roleBaseUrl))
      && (!config?.model || config.model === roleModel);
    this.pinnedTransport = Boolean(envBaseUrl || envModel || ((config?.baseUrl || config?.model) && !keepsRoleSeat));
    const baseUrl = config?.baseUrl || envBaseUrl || roleBaseUrl || SERVICE_DEFAULTS.LOCAL_LLM_URL;
    const model = config?.model || envModel || roleModel || SERVICE_DEFAULTS.DEFAULT_MODEL;
    const sameRoleRoute = (baseUrl === roleBaseUrl || sameProviderEndpoint(baseUrl, roleBaseUrl)) && (!config?.provider || config.provider === roleProvider);
    const allowUnboundGenericKey = !this.role && !config?.baseUrl && !genericEnvBaseUrl;
    const resolveApiKey = () => {
      if (sameRoleRoute && (config?.baseUrl || !envBaseUrl)) return roleApiKey;
      if (this.role === 'generator' && !config?.baseUrl && envBaseUrl) { return selectRoleApiKeyForEndpoint(this.role, baseUrl, model); }
      return selectApiKeyForEndpoint(baseUrl, model, genericEnvAllowed ? ['LLM_API_KEY'] : [], allowUnboundGenericKey,);
    };
    const apiKey = override ? override.apiKey : config?.apiKey ?? resolveApiKey();
    this.config = {
      baseUrl,
      apiKey,
      model,
      provider: config?.provider,
      name: config?.name,
      description: config?.description,
      temperature: config?.temperature ?? roleTemperature ?? 0.7,
      maxTokens: config?.maxTokens ?? roleMaxTokens ?? defaultOutputCeiling(model),
      timeout: this.getTimeoutOverride() ?? roleTimeout
        ?? (() => { const n = Number.parseInt(process.env.LIMINAL_HARNESS_TIMEOUT || process.env.LIMINAL_LLM_TIMEOUT || '', 10,); return Number.isFinite(n) && n > 0 ? n : undefined; })(),
      role: this.role,
      explicitTransportOnly: config?.explicitTransportOnly,
      thinking: config?.thinking ?? resolveThinkingConfig(roleThinking),
      glmCodingPlanSeat: (config?.glmCodingPlanSeat ?? roleSeatFlag) === true ? LLMClient.codingPlanDeclarationVerified(model) : false,
      minimaxTokenPlanSeat: (config?.minimaxTokenPlanSeat ?? roleMinimaxSeatFlag) === true,
      apiStyle: config?.apiStyle,
      endpointPath: config?.endpointPath,
      headers: config?.headers,
      transformRequest: config?.transformRequest,
      parseResponse: config?.parseResponse,
    };
    if (process.env.NODE_ENV !== 'production' && config) {
      const knownKeys = new Set(Object.keys(this.config));
      knownKeys.add('harnessTransportAuthority');
      const providedKeys = Object.keys(config) as (keyof LLMConfig)[];
      const dropped = providedKeys.filter(k => !knownKeys.has(k as string));
      if (dropped.length > 0) {
        Logger.warn('LLMClient', `Config properties silently dropped: ${dropped.join(', ')}. Add to LLMConfig or constructor.`);
      }
    }
  }
  private static getRoleConfigSync(role: ModelRole): ResolvedRoleConfig | null {
    if (LLMClient.roleConfigs) { return LLMClient.roleConfigs[role] || null; }
    const envMap: Record<ModelRole, { baseUrl: string[]; model: string[] }> = { generator: { baseUrl: ['GENERATOR_BASE_URL', 'LLM_BASE_URL'], model: ['GENERATOR_MODEL', 'LLM_MODEL'], }, evaluator: { baseUrl: ['EVALUATOR_BASE_URL'], model: ['EVALUATOR_MODEL'], }, harness: { baseUrl: ['HARNESS_BASE_URL'], model: ['HARNESS_MODEL'], }, studio: { baseUrl: ['STUDIO_BASE_URL', 'HARNESS_BASE_URL'], model: ['STUDIO_MODEL', 'HARNESS_MODEL'], }, };
    const sources = envMap[role];
    const baseUrl = sources.baseUrl.map(k => env(k)).find(Boolean);
    const model = sources.model.map(k => env(k)).find(Boolean);
    if (baseUrl || model) {
      const endpoint = baseUrl || SERVICE_DEFAULTS.LOCAL_LLM_URL;
      const studioUsesHarnessEndpoint = role === 'studio' && !!env('HARNESS_BASE_URL') && !env('STUDIO_BASE_URL');
      return {
        baseUrl: endpoint,
        model: model || SERVICE_DEFAULTS.DEFAULT_MODEL,
        apiKey: selectRoleApiKeyForEndpoint(role, endpoint, model, !studioUsesHarnessEndpoint),
        temperature: role === 'generator' ? 0.7 : role === 'evaluator' ? 0.2 : 0.5,
        maxTokens: defaultOutputCeiling(model || SERVICE_DEFAULTS.DEFAULT_MODEL),
        timeout: envRoleTimeout(role) ?? (role === 'evaluator' ? TIMEOUT_EVALUATOR_MS : role === 'studio' ? TIMEOUT_OLLAMA_MS : TIMEOUT_DEFAULT_MS),
        thinking: resolveThinkingConfig(),
        streaming: role === 'harness',
      };
    }
    return null;
  }
  static async loadRoles(projectDir?: string): Promise<void> {
    try {
      const { configs, rawFile } = await LLMClient.loadRoleConfigWithFile(projectDir);
      // eslint-disable-next-line require-atomic-updates
      LLMClient.roleConfigs = configs;
      // eslint-disable-next-line require-atomic-updates
      LLMClient.roleConfigFile = rawFile;
    } catch (err) {
      if (process.env.SINTER_DEBUG) Logger.warn('LLMClient', 'Role config loading failed:', err);
      else Logger.warn('LLMClient', `Role config loading failed: ${err instanceof Error ? err.message : String(err)}`);
      if (isFatalRoleConfigError(err)) { throw err; }
      // eslint-disable-next-line require-atomic-updates
      LLMClient.roleConfigs = null;
      // eslint-disable-next-line require-atomic-updates
      LLMClient.roleConfigFile = null;
    }
  }
  static clearGlobalCache(): void {
    LLMClient.roleConfigs = null;
    LLMClient.roleConfigFile = null;
  }
  static getResolvedRoleConfig(role: ModelRole): ResolvedRoleConfig | null { return LLMClient.roleConfigs?.[role] ?? null; }
  static getRawRoleConfig(): RoleConfigFile | null { return LLMClient.roleConfigFile; }
  private async resolveRoleConfigForRequest(): Promise<void> {
    if (!this.role || this.explicitEndpointConfig) return;
    if (!this.roleConfigResolutionPromise) {
      this.roleConfigResolutionPromise = this.doResolveRoleConfigForRequest().catch((error) => { this.roleConfigResolutionPromise = null; throw error; });
    }
    return this.roleConfigResolutionPromise;
  }
  private async doResolveRoleConfigForRequest(): Promise<void> {
    if (!LLMClient.roleConfigs) { await LLMClient.loadRoles(process.cwd()); }
    const roleConfig = this.role ? LLMClient.roleConfigs?.[this.role] : undefined;
    if (!roleConfig || !this.hasUsableRoleEndpoint(roleConfig)) return;
    const timeout = this.getTimeoutOverride() ?? roleConfig.timeout;
    if (
      this.config.baseUrl === roleConfig.baseUrl && this.config.model === roleConfig.model && this.config.apiKey === roleConfig.apiKey &&
      this.config.timeout === timeout
    ) { return; }
    const roleSeat = roleConfig as ResolvedRoleConfig & { grokSubscriptionSeat?: boolean; glmCodingPlanSeat?: boolean; minimaxTokenPlanSeat?: boolean; keySource?: string; };
    this.config = {
      ...this.config,
      baseUrl: roleConfig.baseUrl,
      apiKey: roleConfig.apiKey,
      model: roleConfig.model,
      provider: roleConfig.provider,
      temperature: this.explicitTemperatureConfig ? this.config.temperature : roleConfig.temperature,
      maxTokens: this.explicitMaxTokensConfig ? this.config.maxTokens : roleConfig.maxTokens,
      timeout,
      thinking: resolveThinkingConfig(roleConfig.thinking),
      grokSubscriptionSeat: this.config.grokSubscriptionSeat || roleSeat.grokSubscriptionSeat || roleSeat.keySource === 'grok-oidc',
      glmCodingPlanSeat: (this.config.glmCodingPlanSeat || roleSeat.glmCodingPlanSeat === true) ? LLMClient.codingPlanDeclarationVerified(roleConfig.model) : false,
      minimaxTokenPlanSeat: this.config.minimaxTokenPlanSeat || roleSeat.minimaxTokenPlanSeat,
      keySource: this.config.keySource ?? roleSeat.keySource,
    };
    this.provider = null;
    this.fallbackProviders = null;
    this.resolvedModel = null;
  }
  private hasUsableRoleEndpoint(roleConfig: ResolvedRoleConfig): boolean {
    const configuredBaseUrl = roleConfig.baseUrl && roleConfig.baseUrl !== SERVICE_DEFAULTS.LOCAL_LLM_URL;
    const configuredModel = Boolean(roleConfig.model && roleConfig.model !== SERVICE_DEFAULTS.DEFAULT_MODEL && roleConfig.model !== 'unknown');
    return Boolean(configuredBaseUrl || configuredModel || roleConfig.apiKey);
  }
  getRole(): ModelRole | undefined { return this.role; }
  hasExplicitMaxTokens(): boolean { return this.explicitMaxTokensConfig; }
  getHarnessExecutorProjection(): HarnessExecutorProjection { return this.harnessExecutorProjection; }
  verifyPersistedExecutorCompletion(attestation: ExecutorAttestationV2 | ExecutorAttestationV3) {
    const authority = this.currentHarnessAuthority();
    return authority?.guard.verifyPersistedCompletion(attestation) ?? { ok: false as const, reason: 'authority-unavailable' as const };
  }
  private static async loadRoleConfigWithFile(
    projectDir?: string,
  ): Promise<{ configs: Record<ModelRole, ResolvedRoleConfig>; rawFile: RoleConfigFile | null }> {
    let rawFile: RoleConfigFile | null = null;
    const configs = await loadRoleConfig(projectDir, (merged) => { rawFile = merged; });
    return { configs, rawFile };
  }
  private getFallbackProviders(providerTimeoutMs?: number): BaseProvider[] {
    if (providerTimeoutMs === undefined && this.fallbackProviders) { return this.fallbackProviders; }
    if (!this.role || this.config.explicitTransportOnly || this.pinnedTransport) {
      this.fallbackProviders = [];
      return this.fallbackProviders;
    }
    const rawFile = LLMClient.roleConfigFile;
    let fallbackConfigs = getFallbacks(this.role, rawFile);
    if (fallbackConfigs.length === 0 && this.isSeatFrontedForFallbacks()) { fallbackConfigs = KILO_SEAT_FALLBACKS[this.role] ?? []; }
    if (fallbackConfigs.length === 0) {
      this.fallbackProviders = [];
      return this.fallbackProviders;
    }
    const providers = fallbackConfigs.map((cfg) => {
      const providerCfg: import('../llm/ProviderTypes.js').ProviderConfig = {
        baseUrl: cfg.baseUrl,
        logicalProvider: cfg.provider,
        glmCodingPlanSeat: cfg.glmCodingPlanSeat === true ? LLMClient.codingPlanDeclarationVerified(cfg.model) : false,
        minimaxTokenPlanSeat: cfg.minimaxTokenPlanSeat === true,
        apiKey: cfg.apiKey ?? selectApiKeyForEndpoint(cfg.baseUrl, cfg.model),
        model: cfg.model,
        temperature: cfg.temperature,
        maxTokens: cfg.maxTokens,
        timeout: providerTimeoutMs ?? cfg.timeout,
      };
      Logger.info('LLMClient.fallback', `Registered fallback provider: ${cfg.model} @ ${redactUrlCredentials(cfg.baseUrl)}`);
      const created = createProvider(providerCfg);
      this.fallbackUrls.set(created, cfg.baseUrl);
      if (cfg.thinking) this.fallbackThinking.set(created, cfg.thinking);
      return created;
    });
    if (providerTimeoutMs === undefined) this.fallbackProviders = providers;
    return providers;
  }
  private readonly fallbackThinking = new WeakMap<object, NonNullable<ProviderRequest['thinking']>>();
  private readonly fallbackUrls = new WeakMap<object, string>();
  private readonly fallbackValidated = new WeakSet<object>();
  private requestForFallback(fallback: { getConfig?(): { temperature?: number; maxTokens?: number } }, req: ProviderRequest): ProviderRequest {
    const seat = typeof fallback.getConfig === 'function' ? fallback.getConfig() : {};
    return {
      ...req,
      temperature: req.temperature === this.config.temperature && seat.temperature !== undefined ? seat.temperature : req.temperature,
      maxTokens: req.maxTokens === this.config.maxTokens && seat.maxTokens !== undefined ? seat.maxTokens : req.maxTokens,
      thinking: this.fallbackThinking.get(fallback) ?? req.thinking,
    };
  }
  private isSeatFrontedForFallbacks(): boolean {
    if (
      isKiloGatewayUrl(this.config.baseUrl) || isCodexProxyUrl(this.config.baseUrl) || isOllamaCloudUrl(this.config.baseUrl)
    ) { return true; }
    const genUrl = LLMClient.roleConfigs?.generator?.baseUrl;
    return this.role === 'evaluator' && (isKiloGatewayUrl(genUrl) || isCodexProxyUrl(genUrl));
  }
  private assertRoleAttemptEligible(
    provider: BaseProvider, phase: Extract<EligibilityPhase, 'pre-primary-transport' | 'pre-fallback-transport' | 'pre-retry-transport'>, fallbackOrdinal = 0, retryOrdinal = 0,
  ): void {
    if (this.role !== 'harness') return;
    const requested = this.identityFor(this.config.model);
    const actualModel = provider.getModel();
    const resolved = this.identityFor(actualModel);
    const decision = decideRoleEligibility({
      role: 'harness', sourceLayer: phase === 'pre-fallback-transport' ? 'fallbacks-harness' : 'explicit-harness-client',
      phase, requestedIdentity: requested, resolvedIdentity: resolved,
      fallbackOrdinal, retryOrdinal,
      priorDigest: null, policyInvokedAt: [phase], substitutionAllowed: false,
    });
    if (!decision.ok) {
      throw new LLMError(`Harness executor blocked before transport: ${decision.reason}: ${decision.detail}`,
        provider.name, undefined, false, { model: actualModel, endpoint: this.providerEndpoint(provider.getConfig().baseUrl, actualModel) });
    }
  }
  private glmCodingPlanEndpointFlag(baseUrl: string, declared?: boolean): boolean {
    if (!((declared ?? this.config.glmCodingPlanSeat) === true)) return false;
    return String(baseUrl).replace(/\/+$/, '') === 'https://api.z.ai/api/anthropic';
  }
  private classifySurface(provider: string, baseUrl: string, fallbackSeatOverride?: boolean, minimaxTokenPlanSeat?: boolean, model?: string) {
    return classifyProviderSurface(provider, baseUrl, {
      grokSubscriptionSeat: this.config.grokSubscriptionSeat === true || this.config.keySource === 'grok-oidc',
      glmCodingPlanSeat: fallbackSeatOverride ?? this.config.glmCodingPlanSeat === true,
      minimaxTokenPlanSeat: (minimaxTokenPlanSeat ?? this.config.minimaxTokenPlanSeat) === true,
      model: model ?? this.config.model,
    });
  }
  private identityFor(model: string): ExecutorIdentity {
    const effort = (this.config.thinking?.effort ?? 'high') as ModelEffort;
    const cliSeatUrl = canonicalCliSeatUrl(this.config.baseUrl);
    const hermesSeat = parseHermesSeat(this.config.baseUrl);
    const providerHint = cliSeatUrl === 'cli://codex' ? 'openai'
      : cliSeatUrl === 'cli://claude' ? 'anthropic'
      : cliSeatUrl === 'cli://agy' ? 'google'
        : cliSeatUrl === 'cli://command-code' ? undefined
          : hermesSeat ? (hermesSeat.provider === 'openai-api' ? 'openai' : hermesSeat.provider) : this.config.provider;
    return buildExecutorIdentity(model, effort, { providerHint, }) ?? { provider: 'unknown', model: model || 'unknown', effort, alias: model || 'unknown', };
  }
  private assertHarnessAuthorityBeforeResolution(): void {
    if (!this.role) return;
    const identity = this.identityFor(this.config.model);
    const context: HarnessAttemptContext = {
      role: this.role,
      requestDigest: 'not-yet-authorized',
      routeDigest: 'not-yet-resolved',
      requestedIdentity: identity,
      resolvedIdentity: identity,
      phase: 'pre-primary-transport',
      fallbackOrdinal: 0,
      retryOrdinal: 0,
      attemptOrdinal: 0,
      priorTraceDigest: null,
      policyTraceDigest: 'preflight',
      fallbackChain: [{ ordinal: 0, identity }],
      surface: this.classifySurface(this.config.provider ?? identity.provider, this.config.baseUrl),
      seatDigest: sha256Hex(this.config.apiKey ?? this.config.baseUrl),
    };
    const decision = decideRoleEligibility({
      role: this.role, sourceLayer: 'explicit-harness-client', phase: 'pre-primary-transport',
      requestedIdentity: identity, resolvedIdentity: identity, fallbackOrdinal: 0, retryOrdinal: 0,
      priorDigest: null, policyInvokedAt: ['pre-primary-transport'], substitutionAllowed: false,
    });
    if (!decision.ok && decision.reason !== 'unknown-resolved-identity') {
      return this.blockHarnessAttempt(context, `${decision.reason}: ${decision.detail}`);
    }
    if (decision.ok) this.lastRoleTraceDigest = decision.trace.digest;
    if (!this.currentHarnessAuthority()) { return this.blockHarnessAttempt(context, 'host-owned completion authority is required'); }
  }
  private currentHarnessAuthority(): HarnessTransportAuthority | undefined {
    if (this.hasExplicitHarnessTransportAuthority) return this.harnessTransportAuthority;
    return currentHarnessTransportAuthority() ?? this.harnessTransportAuthority;
  }
  private requestDigest(req: ProviderRequest): string { return providerRequestDigest(req); }
  private describeUnsuccessfulResponse(elapsedMs?: number, providerName?: string): string {
    const provider = providerName ?? this.config.provider ?? 'unknown';
    const elapsedSuffix = elapsedMs === undefined ? '' : elapsedMs >= 1000
      ? ` after ${(elapsedMs / 1000).toFixed(1)}s`
      : ` after ${Math.round(elapsedMs)}ms`;
    return `Provider returned unsuccessful response from ${provider}${elapsedSuffix}`;
  }
  private startExecutorAttemptSequence(): void {
    // Durable history is retained. Request-digest filtering in
    // beginHarnessAttempt preserves ordinals and trace lineage across restart.
  }
  private blockHarnessAttempt(context: HarnessAttemptContext, terminalReason: string): never {
    this.harnessExecutorProjection = {
      status: 'blocked',
      attempts: [...this.executorAttemptHistory],
      requested: context.requestedIdentity,
      resolved: context.resolvedIdentity,
      fallbackOrdinal: context.fallbackOrdinal,
      retryOrdinal: context.retryOrdinal,
      terminalReason,
    };
    throw new LLMError(`Harness executor blocked before transport: ${terminalReason}`, context.resolvedIdentity.provider,
      undefined, false, { model: context.resolvedIdentity.model });
  }
  private async beginHarnessAttempt(
    provider: BaseProvider,
    req: ProviderRequest,
    phase: Extract<EligibilityPhase, 'pre-primary-transport' | 'pre-fallback-transport' | 'pre-retry-transport'>,
    fallbackOrdinal = 0,
    retryOrdinal = 0,
  ): Promise<{ context: HarnessAttemptContext; reservation?: import('../identity/executorReservation.js').ExecutorReservationV1 } | null> {
    assertRoleBoundProviderAttempt(this.role);
    await assertProviderAttemptAllowed();
    this.assertRoleAttemptEligible(provider, phase, fallbackOrdinal, retryOrdinal);
    if (!this.role) return null;
    const requestDigest = this.requestDigest(req);
    const attemptProviderCfg = provider.getConfig();
    const providerFamily = attemptProviderCfg.logicalProvider ?? this.config.provider ?? provider.name;
    const routeDigest = sha256Hex(JSON.stringify({ provider: providerFamily, model: provider.getModel(), baseUrl: provider.getConfig().baseUrl, phase, fallbackOrdinal, retryOrdinal, }));
    const requestedIdentity = this.identityFor(this.config.model);
    const resolvedIdentity = this.identityFor(provider.getModel());
    const priorTraceDigest = this.lastRoleTraceDigest;
    const previousAttempts = this.currentExecutorAttempts.filter(item => item.requestDigest === requestDigest);
    const baseContext = {
      role: this.role, requestDigest, routeDigest, requestedIdentity, resolvedIdentity,
      phase, fallbackOrdinal, retryOrdinal, attemptOrdinal: previousAttempts.length,
      priorTraceDigest,
      fallbackChain: [
        ...previousAttempts.map((item, index) => ({ ordinal: index, identity: item.attestation.subject.resolvedIdentity, reason: item.attestation.subject.terminalReason })),
        { ordinal: previousAttempts.length, identity: resolvedIdentity },
      ],
      surface: this.classifySurface(providerFamily, attemptProviderCfg.baseUrl,
        this.glmCodingPlanEndpointFlag(attemptProviderCfg.baseUrl, attemptProviderCfg.glmCodingPlanSeat === true),
        attemptProviderCfg.minimaxTokenPlanSeat === true,
        provider.getModel()),
      seatDigest: sha256Hex(attemptProviderCfg.apiKey ?? routeDigest),
    };
    const authority = this.currentHarnessAuthority();
    if (!authority) return this.blockHarnessAttempt({ ...baseContext, policyTraceDigest: 'authority-unavailable' }, 'host-owned completion authority is required');
    if (!authority.guard.isDurable) {
      return this.blockHarnessAttempt({ ...baseContext, policyTraceDigest: 'authority-not-durable' }, 'host-owned transport authority requires durable atomic replay ledgers');
    }
    const genericDecision = decideRoleEligibility({
      role: this.role,
      sourceLayer: phase === 'pre-fallback-transport' ? 'fallbacks-harness' : phase === 'pre-retry-transport' ? 'internal-retry' : 'explicit-harness-client',
      phase,
      requestedIdentity,
      resolvedIdentity,
      fallbackOrdinal,
      retryOrdinal,
      priorDigest: priorTraceDigest,
      policyInvokedAt: [phase],
      substitutionAllowed: this.role === 'harness' ? false : undefined,
    });
    const context: HarnessAttemptContext = { ...baseContext, policyTraceDigest: genericDecision.trace.digest };
    if (!genericDecision.ok) {
      return this.blockHarnessAttempt(context, `${genericDecision.reason}: ${genericDecision.detail}`);
    }
    this.lastRoleTraceDigest = genericDecision.trace.digest;
    const productGrant = currentProductTransportGrant();
    if (productGrant?.scope.role === this.role) await productGrant.reserveAttempt?.(requestDigest);
    if (this.role !== 'harness') return { context };
    let reservation: import('../identity/executorReservation.js').ExecutorReservationV1;
    try {
      reservation = await authority.reserveAttempt(context);
    } catch (error) {
      return this.blockHarnessAttempt(context,
        `reservation unavailable: ${error instanceof Error ? error.message : String(error)}`);
    }
    const authorization = authority.guard.authorizeTransport({
      policy: {
        role: 'harness',
        sourceLayer: phase === 'pre-fallback-transport' ? 'fallbacks-harness' : phase === 'pre-retry-transport' ? 'internal-retry' : 'explicit-harness-client',
        phase,
        requestedIdentity: context.requestedIdentity,
        resolvedIdentity: context.resolvedIdentity,
        fallbackOrdinal,
        retryOrdinal,
        priorDigest: context.priorTraceDigest,
        policyInvokedAt: [phase],
        substitutionAllowed: false,
      },
      reservation,
      now: new Date().toISOString(),
      expectedRequestDigest: context.requestDigest,
      expectedRouteDigest: context.routeDigest,
    });
    if (!authorization.ok) {
      return this.blockHarnessAttempt(context, `${authorization.reason}: ${authorization.detail}`);
    }
    this.lastRoleTraceDigest = authorization.policyTraceDigest;
    return { context, reservation };
  }
  private async finishHarnessAttempt(
    attempt: Awaited<ReturnType<LLMClient['beginHarnessAttempt']>>,
    response: { readonly model: string; readonly content?: string; readonly success: boolean; readonly usage?: TokenUsage; readonly durationMs: number; readonly terminalReason?: string },
  ): Promise<VerifiedHarnessCompletion | null> {
    if (!attempt) return null;
    const authority = this.currentHarnessAuthority();
    if (!authority) return this.blockHarnessAttempt(attempt.context, 'host-owned transport authority disappeared');
    let attestation: ExecutorAttestationV2 | ExecutorAttestationV3;
    try {
      attestation = await authority.attestCompletion({ ...attempt, response });
    } catch (error) {
      if (this.role === 'harness') {
        return this.blockHarnessAttempt(attempt.context,
          `completion attestation unavailable: ${error instanceof Error ? error.message : String(error)}`);
      }
      Logger.warn('LLMClient', `[attestation] non-harness ${String(this.role ?? 'roleless')} attempt completes unattested: ${error instanceof Error ? error.message : String(error)}`.slice(0, 300));
      return null;
    }
    const signed = attestation.subject;
    const responseIdentity = this.identityFor(response.model);
    let host = '';
    try { host = new URL(this.config.baseUrl).hostname.toLowerCase(); } catch { host = ''; }
    const isFreeGatewayRouter = (isKiloGatewayUrl(this.config.baseUrl) || host === 'openrouter.ai' || host.endsWith('.openrouter.ai'))
      && /(?::free|\/free|-free)$/i.test((signed.requestedIdentity.alias ?? '').trim());
    const allowKnownAlias = isCodexProxyUrl(this.config.baseUrl) || isOwnerLanGatewayUrl(this.config.baseUrl) || isFreeGatewayRouter;
    const isAllowedFreeRouterResponse = isFreeGatewayRouter
      && signed.resolvedIdentity.model === 'free'
      && Boolean(response.model && response.model.trim().length > 0)
      && !response.model.toLowerCase().includes('luna')
      && !isLunaIdentity(responseIdentity);
    if (signed.requestDigest !== attempt.context.requestDigest || signed.routeDigest !== attempt.context.routeDigest
      || signed.attemptOrdinal !== attempt.context.attemptOrdinal
      || signed.fallbackOrdinal !== attempt.context.fallbackOrdinal
      || signed.retryOrdinal !== attempt.context.retryOrdinal
      || signed.priorTraceDigest !== attempt.context.priorTraceDigest
      || signed.policyTraceDigest !== attempt.context.policyTraceDigest
      || JSON.stringify(signed.fallbackChain) !== JSON.stringify(attempt.context.fallbackChain)
      || signed.requestedIdentity.model !== attempt.context.requestedIdentity.model
      || signed.requestedIdentity.provider !== attempt.context.requestedIdentity.provider
      || signed.resolvedIdentity.model !== attempt.context.resolvedIdentity.model
      || signed.resolvedIdentity.provider !== attempt.context.resolvedIdentity.provider
      || signed.resolvedIdentity.effort !== attempt.context.resolvedIdentity.effort
      || (signed.resolvedIdentity.provider !== responseIdentity.provider && !isAllowedFreeRouterResponse)
      || (!allowKnownAlias && signed.resolvedIdentity.model !== responseIdentity.model)
      || (allowKnownAlias && !isAllowedFreeRouterResponse && !isKnownResponseModelAlias(signed.resolvedIdentity, responseIdentity))) {
      return this.blockHarnessAttempt(attempt.context, 'identity-mismatch: completion does not bind exact request, route, and response model');
    }
    const verified = authority.guard.verifyCompletion({
      attestation,
      reservation: attempt.reservation,
      role: attempt.context.role,
      sourceLayer: attempt.context.phase === 'pre-fallback-transport' ? 'fallbacks-harness' : attempt.context.phase === 'pre-retry-transport' ? 'internal-retry' : 'explicit-harness-client',
      phase: attempt.context.phase,
      policyInvokedAt: [attempt.context.phase],
      now: new Date().toISOString(),
    });
    if (!verified.ok) {
      return this.blockHarnessAttempt(attempt.context, `${verified.reason}: ${verified.detail}`);
    }
    if (verified.attestation.subject.schemaVersion === 'executor-attestation.v1') { return this.blockHarnessAttempt(attempt.context, 'legacy completion cannot authorize exact attempt telemetry'); }
    const delta = verified.attestation.subject.quotaCounterDelta;
    const expected = { calls: 1, inputTokens: response.usage?.inputTokens ?? 0, outputTokens: response.usage?.outputTokens ?? 0, activeSeconds: response.durationMs / 1_000, };
    if (delta.calls !== expected.calls || delta.inputTokens !== expected.inputTokens || delta.outputTokens !== expected.outputTokens
      || Math.abs(delta.activeSeconds - expected.activeSeconds) > Number.EPSILON) { return this.blockHarnessAttempt(attempt.context, 'signed per-attempt quota delta does not match transport result'); }
    if (verified.attestation.subject.success !== response.success) { return this.blockHarnessAttempt(attempt.context, 'signed attempt outcome does not match transport result'); }
    const record: ExecutorAttemptRecord = toExecutorAttemptRecord(verified.attestation);
    this.executorAttemptHistory.push(record);
    this.currentExecutorAttempts.push(record);
    this.harnessExecutorProjection = projectExecutorAttemptHistory(this.executorAttemptHistory);
    const ref = toExecutorAttestationRef(record);
    if (!ref) return this.blockHarnessAttempt(attempt.context, 'verified V2 completion ref is unavailable');
    return Object.freeze({ ref, attestation });
  }
  private async executeProviderAttempt(
    provider: BaseProvider,
    req: ProviderRequest,
    phase: Extract<EligibilityPhase, 'pre-primary-transport' | 'pre-fallback-transport' | 'pre-retry-transport'>,
    fallbackOrdinal = 0,
    retryOrdinal = 0,
    collector?: ExecutorAttestationRef[],
  ): Promise<ProviderResponse> {
    const fallbackUrl = this.fallbackUrls.get(provider);
    if (fallbackUrl && !this.fallbackValidated.has(provider)) {
      await this.assertProviderUrlAllowed(fallbackUrl);
      this.fallbackValidated.add(provider);
    }
    const attempt = await this.beginHarnessAttempt(provider, req, phase, fallbackOrdinal, retryOrdinal);
    if (!attempt && hasCurrentCampaignFundingContext()) { throw new Error('CAMPAIGN_FUNDING_REQUIRES_CANONICAL_MODEL_ROLE'); }
    const campaignActive = hasCurrentCampaignFundingContext();
    const transport = attempt && campaignActive ? provider.reserveTransport() : undefined;
    const campaignProfile = attempt && transport ? {
        executorRouteDigest: attempt.context.routeDigest,
        requestDigest: attempt.context.requestDigest,
        role: attempt.context.role,
        identity: attempt.context.resolvedIdentity,
        phase: attempt.context.phase, mode: 'generate' as const,
        attemptOrdinal: attempt.context.attemptOrdinal,
        fallbackOrdinal: attempt.context.fallbackOrdinal,
        retryOrdinal: attempt.context.retryOrdinal,
        maxInputTokens: Math.ceil((req.systemPrompt.length + req.userPrompt.length) / 4),
        maxOutputTokens: req.maxTokens ?? 0,
        baseUrl: transport.baseUrl,
        credentialDigest: transport.credentialDigest,
        transportProvider: transport.provider,
        transportModel: transport.model,
      } : undefined;
    let campaignDebit;
    try {
      const campaignProof = campaignProfile ? claimCurrentCampaignTransportProof(campaignProfile) : undefined;
      campaignDebit = campaignProfile && campaignProof ? await debitCurrentCampaignFunding({ ...campaignProfile, ...campaignProof }) : undefined;
    } catch (error) {
      if (transport) provider.cancelReservedTransport(transport);
      throw error;
    }
    const startedAt = Date.now();
    let result: Awaited<ReturnType<BaseProvider['generate']>>;
    try {
      result = await provider.generate(req, transport);
    } catch (error) {
      if (attempt) {
        const completion = await this.finishHarnessAttempt(attempt, { model: provider.getModel(), success: false, durationMs: Date.now() - startedAt, terminalReason: error instanceof Error ? error.message : String(error), });
        if (completion && collector) collector.push(completion.ref);
        if (completion && campaignDebit) await settleCurrentCampaignFunding(campaignDebit, completion.attestation);
      }
      throw error;
    }
    if (result.isErr()) {
      if (attempt) {
        const completion = await this.finishHarnessAttempt(attempt, { model: provider.getModel(), success: false, durationMs: Date.now() - startedAt, terminalReason: result.error.message, });
        if (completion && collector) collector.push(completion.ref);
        if (completion && campaignDebit) await settleCurrentCampaignFunding(campaignDebit, completion.attestation);
      }
      throw result.error;
    }
    const completion = await this.finishHarnessAttempt(attempt, {
      model: result.value.model,
      content: result.value.content,
      success: result.value.success,
      usage: result.value.usage,
      durationMs: Date.now() - startedAt,
      terminalReason: result.value.error,
    });
    if (completion && collector) collector.push(completion.ref);
    if (completion && campaignDebit) await settleCurrentCampaignFunding(campaignDebit, completion.attestation);
    return result.value;
  }
  private async *executeProviderStreamAttempt(
    provider: BaseProvider,
    req: ProviderRequest,
    phase: Extract<EligibilityPhase, 'pre-primary-transport' | 'pre-fallback-transport' | 'pre-retry-transport'>,
    fallbackOrdinal = 0,
    retryOrdinal = 0,
    collector?: ExecutorAttestationRef[],
  ): AsyncGenerator<StreamEvent> {
    const fallbackUrl = this.fallbackUrls.get(provider);
    if (fallbackUrl && !this.fallbackValidated.has(provider)) {
      await this.assertProviderUrlAllowed(fallbackUrl);
      this.fallbackValidated.add(provider);
    }
    const attempt = await this.beginHarnessAttempt(provider, req, phase, fallbackOrdinal, retryOrdinal);
    if (!attempt && hasCurrentCampaignFundingContext()) { throw new Error('CAMPAIGN_FUNDING_REQUIRES_CANONICAL_MODEL_ROLE'); }
    const campaignActive = hasCurrentCampaignFundingContext();
    const transport = attempt && campaignActive ? provider.reserveTransport() : undefined;
    const campaignProfile = attempt && transport ? {
        executorRouteDigest: attempt.context.routeDigest,
        requestDigest: attempt.context.requestDigest,
        role: attempt.context.role,
        identity: attempt.context.resolvedIdentity,
        phase: attempt.context.phase, mode: 'stream' as const,
        attemptOrdinal: attempt.context.attemptOrdinal,
        fallbackOrdinal: attempt.context.fallbackOrdinal,
        retryOrdinal: attempt.context.retryOrdinal,
        maxInputTokens: Math.ceil((req.systemPrompt.length + req.userPrompt.length) / 4),
        maxOutputTokens: req.maxTokens ?? 0,
        baseUrl: transport.baseUrl,
        credentialDigest: transport.credentialDigest,
        transportProvider: transport.provider,
        transportModel: transport.model,
      } : undefined;
    let campaignDebit;
    try {
      const campaignProof = campaignProfile ? claimCurrentCampaignTransportProof(campaignProfile) : undefined;
      campaignDebit = campaignProfile && campaignProof ? await debitCurrentCampaignFunding({ ...campaignProfile, ...campaignProof }) : undefined;
    } catch (error) {
      if (transport) provider.cancelReservedTransport(transport);
      throw error;
    }
    if (!attempt) {
      yield* provider.stream(req);
      return;
    }
    const contentParts: string[] = [];
    let doneUsage: TokenUsage | undefined;
    let failedError: string | undefined;
    let streamError: unknown;
    let streamDone = false;
    let settled = false;
    const startedAt = Date.now();
    const providerStream = provider.stream(req, transport);
    const settleAttempt = async (success: boolean, terminalReason?: string): Promise<void> => {
      if (settled) return;
      settled = true;
      const completion = await this.finishHarnessAttempt(attempt, { model: provider.getModel(), content: contentParts.join(''), success, usage: doneUsage, durationMs: Date.now() - startedAt, terminalReason, });
      if (completion && collector) collector.push(completion.ref);
      if (completion && campaignDebit) await settleCurrentCampaignFunding(campaignDebit, completion.attestation);
    };
    try {
      for (let next = await providerStream.next(); !next.done; next = await providerStream.next()) {
        const event = next.value;
        if (event.type === 'content') contentParts.push(event.content);
        else if (event.type === 'done' && event.usage) doneUsage = event.usage;
        else if (event.type === 'error' && failedError === undefined) failedError = event.error;
        if (event.type === 'error') {
          await settleAttempt(false, failedError);
          yield event;
          return;
        }
        yield event;
      }
      streamDone = true;
      await settleAttempt(failedError === undefined, failedError);
    } catch (error) {
      streamError = error;
      await settleAttempt(false, error instanceof Error ? error.message : String(error));
      throw error;
    } finally {
      if (!settled && streamError === undefined) {
        if (!streamDone) {
          try {
            for (let next = await providerStream.next(); !next.done; next = await providerStream.next()) {
              const event = next.value;
              if (event.type === 'content') contentParts.push(event.content);
              else if (event.type === 'done' && event.usage) doneUsage = event.usage;
              else if (event.type === 'error' && failedError === undefined) failedError = event.error;
            }
            streamDone = true;
          } catch (drainError) {
            if (failedError === undefined) { failedError = drainError instanceof Error ? drainError.message : String(drainError); }
          }
        }
        await settleAttempt(failedError === undefined, failedError);
      }
      if (!streamDone && typeof providerStream.return === 'function') {
        try {
          await providerStream.return(undefined);
        } catch { /* ignore unwind errors */ }
      }
    }
  }
  private isFallbackableError(error: unknown): boolean {
    if (error instanceof LLMTimeoutError) return true;
    if (error instanceof LLMAuthError) return true;
    if (error instanceof LLMRateLimitError) return true;
    if (error instanceof LLMError) {
      const msg = error.message.toLowerCase();
      if (msg.includes('econnrefused') || msg.includes('enotfound') || msg.includes('econnreset') || msg.includes('fetch failed') ||
          msg.includes('network') || msg.includes('socket hang up')) { return true; }
      if (error.statusCode && (error.statusCode >= 500 || error.statusCode === 429)) return true;
    }
    if (error instanceof Error) {
      const msg = error.message.toLowerCase();
      if (msg.includes('econnrefused') || msg.includes('enotfound') || msg.includes('econnreset') || msg.includes('fetch failed') ||
          msg.includes('network') || msg.includes('socket hang up')) { return true; }
    }
    return false;
  }
  private getBreaker(provider: string): CircuitBreaker {
    if (!this.breakers.has(provider)) { this.breakers.set(provider, new CircuitBreaker({ failureThreshold: 5, resetTimeoutMs: 30000, halfOpenMaxAttempts: 1, })); }
    return this.breakers.get(provider)!;
  }
  private async generateWithBreaker<T>(provider: string, fn: () => Promise<T>): Promise<T> {
    const breaker = this.getBreaker(provider);
    if (!breaker.canExecute()) {
      const window = this.breakerWindows.get(provider);
      if (window?.record) {
        window.record.count++;
        failureLogger.update(window.record.id, { count: window.record.count });
      }
      throw new LLMCircuitOpenError(provider);
    }
    try {
      const result = await fn();
      breaker.recordSuccess();
      this.breakerWindows.delete(provider);
      return result;
    } catch (error) {
      if (isBreakerFailure(error)) {
        const window = this.breakerWindows.get(provider) ?? {};
        this.breakerWindows.set(provider, window);
        window.firstError ??= { rule: breakerRule(error), message: (error as Error).message };
        const wasOpen = breaker.getState() === 'open';
        breaker.recordFailure();
        if (!wasOpen && breaker.getState() === 'open') {
          const trigger = { rule: window.firstError.rule, firstError: window.firstError.message };
          const written = failureLogger.log({
            model: this.config.model,
            provider,
            domain: 'unknown',
            prompt: '',
            error: `Circuit breaker opened for provider ${provider}: rule=${trigger.rule}; first error: ${trigger.firstError}`,
            errorType: 'generation',
            duration: 0,
            count: 0,
            trigger,
          });
          window.record = { id: written.id, count: 0 };
        }
      }
      // A non-provider error (e.g. a local authority-gate refusal) must not
      // burn the half-open probe slot, or the breaker never closes (#1736).
      else breaker.releaseProbe();
      throw error;
    }
  }
  private async assertProviderUrlAllowed(baseUrl: string): Promise<void> {
    const allowLocalhost = process.env.LIMINAL_ALLOW_LOCALHOST_LLM === 'true' || this.isKnownLocalLlmEndpoint(baseUrl);
    const allowPrivateIPs = process.env.LIMINAL_ALLOW_PRIVATE_IP_LLM === 'true';
    const allowedHosts = getAllowedHostsFromEnv();
    const localCli = /^cli:\/\/(?:codex|agy|command-code|claude|grok)$/.test(
      canonicalCliSeatUrl(baseUrl).replace(/^(cli:\/\/grok)\/chat\/completions$/, '$1')
    ) || parseHermesSeat(baseUrl) !== null;
    if (!localCli && !baseUrl.startsWith('grok-cli:')) {
      try {
        await validateUrl(baseUrl, { allowedHosts, allowPrivateIPs, allowLocalhost });
      } catch (err) {
        if (err instanceof SSRFError) {
          throw new LLMError(`SSRF Protection: ${err.message}`, 'llm', undefined, false);
        }
        throw err;
      }
    }
  }
  private async getProvider(providerTimeoutMs?: number, preferMiniMaxOpenAI = false): Promise<BaseProvider> {
    const configuredUrl = this.config.baseUrl;
    const baseUrl = preferMiniMaxOpenAI && /^https:\/\/api\.minimax\.io\/anthropic(?:\/|$)/i.test(configuredUrl)
      ? 'https://api.minimax.io/v1'
      : configuredUrl;
    const timeoutMs = this.config.timeout ?? TIMEOUT_DEFAULT_MS;
    const useCachedProvider = baseUrl === configuredUrl && (providerTimeoutMs === undefined || providerTimeoutMs === timeoutMs);
    if (!this.provider || !useCachedProvider) {
      await this.assertProviderUrlAllowed(baseUrl);
      const provider = createProvider({
        baseUrl,
        logicalProvider: this.config.provider,
        minimaxTokenPlanSeat: this.config.minimaxTokenPlanSeat === true,
        apiKey: this.config.apiKey,
        model: this.config.model,
        temperature: this.config.temperature,
        maxTokens: this.config.maxTokens,
        timeout: providerTimeoutMs ?? timeoutMs,
        headers: this.config.headers,
      });
      if (useCachedProvider) this.provider = provider;
      return provider;
    }
    return this.provider;
  }
  private isKnownLocalLlmEndpoint(baseUrl = this.config.baseUrl): boolean {
    let hostname = '';
    let port = '';
    try {
      const u = new URL(baseUrl);
      hostname = u.hostname.toLowerCase();
      port = u.port || (u.protocol === 'https:' ? '443' : '80');
    } catch { return false; }
    const isLoopback = hostname === 'localhost' || hostname === '127.0.0.1' || hostname === '::1';
    if (!isLoopback) return false;
    if (port === '8317' || port === '8318' || port === '1234' || port === '11434' || port === '8080') { return true; }
    const declared = this.config.provider ?? env('LLM_PROVIDER');
    if (declared === 'lmstudio' || declared === 'ollama') return true;
    const provider = this.detectProvider();
    return provider === Provider.LMSTUDIO || provider === Provider.OLLAMA;
  }
  private providerEndpoint(baseUrl = this.config.baseUrl, model = this.config.model): string { return transportEndpoint({ baseUrl, model }); }
  private requestProvenanceForProvider(
    provider: BaseProvider, fallback?: Pick<LLMRequestProvenance, 'fallbackUsed' | 'fallbackFrom'>,
  ): LLMRequestProvenance {
    const config = provider.getConfig();
    const providerName = provider.name;
    const model = provider.getModel();
    return {
      provider: providerName,
      model,
      endpoint: this.providerEndpoint(config.baseUrl, model),
      endpointStyle: apiStyleForEndpoint(config.baseUrl),
      fallbackUsed: fallback?.fallbackUsed ?? false,
      fallbackFrom: fallback?.fallbackFrom,
      fallbackTo: fallback?.fallbackUsed ? `${providerName}:${model}` : undefined,
    };
  }
  private readonly emittedFallbackNotices = new Set<string>();
  private emitFallbackNotice(from: string, to: string, endpoint?: string): void {
    const key = `${from}→${to}`;
    if (this.emittedFallbackNotices.has(key)) return;
    this.emittedFallbackNotices.add(key);
    const endpointPart = endpoint ? ` @ ${endpoint}` : '';
    // eslint-disable-next-line no-console -- intentional user-facing config notice
    console.error(`[config] fallback: requested ${from} → resolved ${to}${endpointPart} (fallback beats requested)`);
  }
  private currentRequestProvenance(): LLMRequestProvenance {
    return { provider: this.detectProvider(), model: this.config.model, endpoint: this.providerEndpoint(), endpointStyle: apiStyleForEndpoint(this.config.baseUrl), fallbackUsed: false, };
  }
  private detectProvider(): string {
    if (this.config.baseUrl.startsWith('grok-cli:')) return 'grok-cli';
    const hermesSeat = /^cli:\/\/hermes\/([a-z0-9-]+)\//.exec(this.config.baseUrl);
    if (hermesSeat) return `hermes:${hermesSeat[1]}`;
    const model = this.config.model.toLowerCase();
    const provider = detectProviderLabel(this.config.baseUrl, this.config.model);
    if (provider !== 'llm' && provider !== 'unknown') return provider;
    const baseUrl = this.config.baseUrl.toLowerCase();
    if (baseUrl.includes('anthropic')) return 'anthropic';
    if (model.includes('qwen')) return Provider.LMSTUDIO;
    if (model.includes('llama')) return Provider.OLLAMA;
    if (model.includes('gemma') || model.includes('mistral')) return 'local';
    return 'local';
  }
  private endpointHostForTelemetry(): string | null {
    const base = this.config.baseUrl;
    if (!base || typeof base !== 'string') return null;
    try {
      return new URL(base).host || null;
    } catch {
      return base.replace(/^https?:\/\//, '').split('/')[0] || null;
    }
  }
  enableCache(options?: { ttlMs?: number; maxEntries?: number }): void { this.cache = new CacheManager({ enabled: true, ...options }); }
  clearCache(): void { this.cache.clear?.(); }
  disableCache(): void { this.cache = new CacheManager({ enabled: false }); }
  getCacheStats(): { size: number; enabled: boolean } { return { size: this.cache.size ?? 0, enabled: this.cache.enabled !== false, }; }
  getConfig(): LLMConfig { return { ...this.config }; }
  getTimeoutOverride(): number | undefined {
    return this.explicitTimeout ?? (this.role ? envRoleTimeout(this.role) ?? LLMClient.roleConfigs?.[this.role]?.timeoutOverride : undefined);
  }
  getSafeConfig(): LLMConfig {
    const config = this.getConfig();
    return { ...config, apiKey: config.apiKey ? '[REDACTED]' : undefined, };
  }
  private resolvedModel: string | null = null;
  private resolveModelPromise: Promise<string> | null = null;
  private async resolveModel(): Promise<string> {
    if (this.resolvedModel) return this.resolvedModel;
    if (!this.resolveModelPromise) { this.resolveModelPromise = this.doResolveModel().catch((error) => { this.resolveModelPromise = null; throw error; }); }
    return this.resolveModelPromise;
  }
  async resolveEffectiveModel(): Promise<string> {
    const resolvedModel = await this.resolveModel();
    this.syncResolvedModel(resolvedModel);
    return resolvedModel;
  }
  private async doResolveModel(): Promise<string> {
    await this.resolveRoleConfigForRequest();
    const baseUrl = this.config.baseUrl;
    let isLocal = false;
    try {
      const host = new URL(baseUrl).hostname.toLowerCase().replace(/^\[|\]$/g, '');
      isLocal = host === 'localhost' || host === '127.0.0.1' || host === '::1';
    } catch { isLocal = false; }
    const shouldAutoDetectLocalModel = this.shouldAutoDetectLocalModel(baseUrl, this.config.model);
    if (!isLocal) {
      this.resolvedModel = this.config.model;
      return this.resolvedModel;
    }
    try {
      const response = await this.fetchLocalModels(baseUrl, async (res) => {
        if (!res.ok) {
          await res.body?.cancel?.().catch(() => undefined);
          throw new Error(`HTTP ${res.status}`);
        }
        return await res.json() as { data?: Array<{ id: string }> };
      });
      const models = response.data || [];
      if (!shouldAutoDetectLocalModel) {
        const modelIds = new Set(models.map(model => model.id));
        if (models.length > 0 && !modelIds.has(this.config.model)) {
          Logger.info('LLMClient', `Configured local model not advertised by /models; preserving explicit model: ${this.config.model}`);
        }
        this.resolvedModel = this.config.model;
        return this.resolvedModel;
      }
      if (models.length > 0) {
        this.resolvedModel = this.config.model === LEGACY_LM_STUDIO_MODEL_PLACEHOLDER ? this.selectBestLocalModel(models) : models[0].id;
        Logger.info('LLMClient', `Auto-detected model: ${this.resolvedModel}`);
        return this.resolvedModel;
      }
    } catch (err) {
      Logger.info('LLMClient', `Auto-detect failed: ${err instanceof Error ? err.message : String(err)}`);
    }
    if (shouldAutoDetectLocalModel) {
      throw new LLMError(
        `No LLM model detected at ${baseUrl}/models. Set ANTHROPIC_API_KEY to use the Anthropic API (Claude), run "sinter --configure", or set SINTER_LLM_BASE_URL and SINTER_LLM_MODEL for a custom endpoint.`,
        this.detectProvider(),
        undefined,
        false,
      );
    }
    this.resolvedModel = this.config.model;
    Logger.info('LLMClient', `Using configured fallback model: ${this.resolvedModel}`);
    return this.resolvedModel;
  }
  private shouldAutoDetectLocalModel(baseUrl: string, model: string): boolean {
    if (model === SERVICE_DEFAULTS.DEFAULT_MODEL) return true;
    return model === LEGACY_LM_STUDIO_MODEL_PLACEHOLDER && detectProviderLabel(baseUrl, model) === 'lmstudio';
  }
  private selectBestLocalModel(models: Array<{ id: string }>): string {
    const ranked = [...models].sort((a, b) => this.scoreLocalModel(b.id) - this.scoreLocalModel(a.id));
    return ranked[0]?.id || models[0].id;
  }
  private scoreLocalModel(modelId: string): number {
    const id = modelId.toLowerCase();
    let score = 0;
    const explicitBillions = id.match(/(?:^|[^a-z0-9])(\d+(?:\.\d+)?)\s*b(?:[^a-z0-9]|$)/i);
    const compactQwenSize = id.match(/qwen\s*[-_ ]?(\d{2})(?![\d.])/i);
    const size = explicitBillions?.[1] ? Number(explicitBillions[1]) : compactQwenSize?.[1] ? Number(compactQwenSize[1]) : 0;
    score += size * 10;
    if (/\b(code|coder|coding|repo|pipeline|prod|instruct|chat)\b/.test(id)) score += 30;
    if (/\b(qwen|llama|mistral|gemma|glm|gpt)\b/.test(id)) score += 10;
    if (/\b(embed|embedding|rerank|election|draft|test)\b/.test(id)) score -= 20;
    if (/\b(0\.\d+|1|2)\s*b\b/.test(id)) score -= 10;
    return score;
  }
  private async fetchLocalModels<T = Response>(baseUrl: string, consume?: (res: Response) => Promise<T>): Promise<T> {
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), LOCAL_MODEL_DETECT_TIMEOUT_MS);
    try {
      const res = await fetch(`${baseUrl}/models`, { signal: controller.signal });
      return consume ? await consume(res) : res as unknown as T;
    } finally {
      clearTimeout(timeout);
    }
  }
  private syncResolvedModel(resolvedModel: string): void {
    if (resolvedModel !== this.config.model) {
      this.config.model = resolvedModel;
      if (this.provider) { this.provider.setModel(resolvedModel); }
    }
  }
  async generate(
    systemPrompt: string,
    userPrompt: string,
    signal?: AbortSignal,
    bypassCache?: boolean,
    imageInputs?: ProviderImageInput[],
    opts?: { jsonMode?: boolean; maxTokens?: number; requireVision?: boolean; thinking?: ThinkingConfig; logprobs?: boolean; topLogprobs?: number },
  ): Promise<LLMResponse> {
    await this.resolveRoleConfigForRequest();
    this.startExecutorAttemptSequence();
    this.assertHarnessAuthorityBeforeResolution();
    const llmStartTime = Date.now();
    systemPrompt = normalizeSystemPrompt(systemPrompt);
    const resolvedModel = await this.resolveModel();
    this.syncResolvedModel(resolvedModel);
    assertGenerativeModel(resolvedModel);
    if (imageInputs && imageInputs.length > 0 && !CapabilityRegistry.supportsVision(resolvedModel)) {
      if (opts?.requireVision) { throw new LLMVisionRequiredError(this.detectProvider(), this.role, resolvedModel, imageInputs.length); }
      const dropReason = `Model ${resolvedModel} is not vision-capable; dropped ${imageInputs.length} image input(s) and proceeded text-only. Visual evidence was NOT seen by the model.`;
      Logger.warn('LLMClient', `[vision-degraded] ${dropReason}`);
      failureLogger.log({
        model: resolvedModel,
        provider: this.detectProvider(),
        domain: 'unknown', // Determined by caller context; LLMClient only sees prompts
        prompt: userPrompt.slice(0, TRUNCATE_LONG),
        error: `[vision-degraded] ${dropReason}`,
        errorType: 'degraded',
        duration: 0,
      });
      const visionRefs = imageInputs
        .map((img, index) => {
          const labeled = img as { path?: string; label?: string; mimeType?: string };
          if (typeof labeled.path === 'string' && labeled.path.length > 0) return labeled.path;
          if (typeof labeled.label === 'string' && labeled.label.length > 0) return labeled.label;
          return `image-input:${index}:${labeled.mimeType ?? 'unknown'}`;
        });
      void recordEvent({
        event: 'eval.verdict',
        model: resolvedModel,
        provider: this.detectProvider(),
        role: 'evaluator',
        runId: null,
        episodeId: null,
        domain: 'unknown',
        inputHash: null,
        verdict: 'vision-degraded',
        latencyMs: 0,
        costUsd: null,
        evidenceRefs: visionRefs,
        payload: { failureClass: 'scorer', degraded: true, reason: 'vision-degraded', visionEvidenceRefs: visionRefs, },
      }).catch(err => { Logger.warn('LLMClient', 'Failed to record eval.verdict event:', err instanceof Error ? err.message : err); });
      imageInputs = undefined;
    }
    try {
      const hasImages = !!(imageInputs && imageInputs.length > 0);
      const cacheScope = JSON.stringify([this.role ?? '', this.detectProvider(), this.config.baseUrl ?? '', resolvedModel,
        opts?.jsonMode ?? false, opts?.maxTokens ?? null, this.config.temperature,
        opts?.thinking ?? this.config.thinking ?? null,
        opts?.logprobs ?? false, opts?.topLogprobs ?? null]);
      const cached = this.role === 'harness' || bypassCache || hasImages ? null : this.cache.get(systemPrompt, userPrompt, cacheScope);
      if (cached) { return { code: cached, success: true, fromCache: true, provenance: this.currentRequestProvenance() }; }
      eventBus.emit(EventTypes.LLM_REQUEST, 'LLMClient', { provider: this.detectProvider(), model: this.config.model, promptPreview: userPrompt.slice(0, TRUNCATE_SHORT) });
      const providerName = this.detectProvider();
      let primaryAttemptOrdinal = 0;
      const executorAttestations: ExecutorAttestationRef[] = [];
      const failedAttemptUsage: TokenUsage[] = [];
      const result = await this.generateWithBreaker(providerName, () => RetryManager.executeWithRetry(async () => {
          const provider = await this.getProvider();
          const req: ProviderRequest = {
            systemPrompt,
            userPrompt,
            temperature: this.config.temperature,
            maxTokens: opts?.maxTokens ?? this.config.maxTokens,
            thinking: opts?.thinking ?? this.config.thinking,
            signal,
            imageInputs,
            jsonMode: opts?.jsonMode,
            ...(opts?.logprobs !== undefined ? { logprobs: opts.logprobs } : {}),
            ...(opts?.topLogprobs !== undefined ? { topLogprobs: opts.topLogprobs } : {}),
          };
        const retryOrdinal = primaryAttemptOrdinal++;
        const response = await this.executeProviderAttempt(provider, req, retryOrdinal === 0 ? 'pre-primary-transport' : 'pre-retry-transport', 0, retryOrdinal, executorAttestations);
        if (!response.success) {
          if (response.usage) failedAttemptUsage.push(response.usage);
          const failureDetails = { model: provider.getModel(), endpoint: this.providerEndpoint(provider.getConfig().baseUrl, provider.getModel()), responseBody: response.error, };
          if (response.failureClass === 'reasoning-exhausted') {
            throw new LLMReasoningExhaustedError(provider.name, response.error || this.describeUnsuccessfulResponse(Date.now() - llmStartTime, provider.name), failureDetails);
          }
          throw new LLMError(
            response.error || this.describeUnsuccessfulResponse(Date.now() - llmStartTime, provider.name),
            provider.name,
            undefined,
            isTransientNetworkError(response.error ?? ''),
            failureDetails,
          );
        }
        return { ...this.mapProviderResponse(response), provenance: this.requestProvenanceForProvider(provider), };
      }, { signal })).catch(async (primaryError: unknown) => {
        if (!this.isFallbackableError(primaryError)) { throw primaryError; }
        const fallbacks = this.getFallbackProviders();
        if (fallbacks.length === 0) { throw primaryError; }
        Logger.info('LLMClient.fallback',
          `Primary provider failed (${primaryError instanceof Error ? primaryError.message : 'unknown'}), trying ${fallbacks.length} fallback(s)`);
        const req: ProviderRequest = {
          systemPrompt,
          userPrompt,
          temperature: this.config.temperature,
          maxTokens: opts?.maxTokens ?? this.config.maxTokens,
          thinking: opts?.thinking ?? this.config.thinking,
          signal,
          imageInputs,
          jsonMode: opts?.jsonMode,
          ...(opts?.logprobs !== undefined ? { logprobs: opts.logprobs } : {}),
          ...(opts?.topLogprobs !== undefined ? { topLogprobs: opts.topLogprobs } : {}),
        };
        const fallbackFailures: string[] = [];
        for (const [fallbackIndex, fallback] of fallbacks.entries()) {
          try {
            Logger.info('LLMClient.fallback', `Trying fallback: ${fallback.getModel()}`);
            const fbResponse = await this.executeProviderAttempt(fallback, this.requestForFallback(fallback, req), 'pre-fallback-transport', fallbackIndex + 1, 0, executorAttestations);
            if (!fbResponse.success) {
              if (fbResponse.usage) failedAttemptUsage.push(fbResponse.usage);
              throw new LLMError(
                fbResponse.error || this.describeUnsuccessfulResponse(Date.now() - llmStartTime, fallback.name),
                fallback.name,
                undefined,
                false,
                { model: fallback.getModel(), endpoint: this.providerEndpoint(fallback.getConfig().baseUrl, fallback.getModel()), responseBody: fbResponse.error, },
              );
            }
            const mapped = this.mapProviderResponse(fbResponse);
            Logger.info('LLMClient.fallback', `Fallback succeeded: ${fallback.getModel()}`);
            const fallbackFrom = `${this.detectProvider()}:${this.config.model}`;
            const provenance = this.requestProvenanceForProvider(fallback, { fallbackUsed: true, fallbackFrom, });
            this.emitFallbackNotice(
              fallbackFrom,
              `${provenance.provider}:${provenance.model}`,
              fallback.getConfig().baseUrl,
            );
            return { ...mapped, usage: sumTokenUsage(...failedAttemptUsage, mapped.usage), provenance, };
          } catch (fallbackErr) {
            fallbackFailures.push(this.formatFallbackFailure(fallback.getModel(), fallbackErr));
            Logger.info('LLMClient.fallback',
              `Fallback ${fallback.getModel()} failed: ${fallbackErr instanceof Error ? fallbackErr.message : 'unknown'}`);
            continue;
          }
        }
        throw this.withFallbackDiagnostics(primaryError, fallbackFailures);
      });
      if (this.role !== 'harness' && !result.provenance?.fallbackUsed && result.success && result.code && !bypassCache && !hasImages) { this.cache.set(systemPrompt, userPrompt, result.code, cacheScope); }
      eventBus.emit(EventTypes.LLM_RESPONSE, 'LLMClient', {
        provider: this.detectProvider(),
        model: this.config.model,
        role: this.role ?? null,
        endpointHost: this.endpointHostForTelemetry(),
        baseUrl: this.config.baseUrl ?? null,
        success: true,
        latencyMs: Date.now() - llmStartTime,
        reasoningTraceId: result.reasoningTraceId,
        thinkingSource: result.thinkingSource,
        reasoningQuality: result.reasoningQuality,
        reasoningLength: result.reasoning?.length ?? result.thinking?.length,
        detectedPatterns: result.detectedPatterns,
        recoveredFromThinking: result.recoveredFromThinking,
      });
      return { ...result, executorAttestations };
    } catch (error) {
      const errMsg = (error instanceof Error && error.message) ? error.message : String(error ?? 'Unknown error');
      const isRetryable = error instanceof LLMError && error.retryable;
      Logger.error('LLMClient', 'LLMClient.generate failed:', errMsg, isRetryable ? '(retryable, retries exhausted)' : '');
      eventBus.emit(EventTypes.LLM_RESPONSE, 'LLMClient', {
        provider: this.detectProvider(),
        model: this.config.model,
        role: this.role ?? null,
        endpointHost: this.endpointHostForTelemetry(),
        baseUrl: this.config.baseUrl ?? null,
        success: false,
        latencyMs: Date.now() - llmStartTime,
        error: errMsg
      });
      if (!(error instanceof LLMCircuitOpenError)) failureLogger.log({
        model: this.config.model,
        domain: 'unknown', // Will be determined by caller context
        prompt: userPrompt.slice(0, TRUNCATE_LONG), // Truncate for privacy/size
        error: errMsg,
        errorType: error instanceof LLMTimeoutError ? 'timeout' : error instanceof LLMAuthError ? 'validation' : 'generation',
        duration: Date.now() - llmStartTime,
      });
      const provenance = compactLLMErrorProvenance(
        extractLLMErrorProvenance(error),
        {
          provider: this.detectProvider(),
          model: this.config.model,
          endpoint: this.providerEndpoint(),
          endpointStyle: apiStyleForEndpoint(this.config.baseUrl),
          fallbackUsed: false,
          errorSource: 'client',
          retryable: isRetryable,
        },
      );
      throw new LLMGenerationError(`LLM generation failed: ${errMsg}`, {
        cause: error instanceof Error ? error : undefined,
        model: provenance.model,
        provider: provenance.provider,
        endpoint: provenance.endpoint,
        endpointStyle: provenance.endpointStyle,
        fallbackUsed: provenance.fallbackUsed,
        fallbackFrom: provenance.fallbackFrom,
        fallbackTo: provenance.fallbackTo,
        errorSource: provenance.errorSource,
        statusCode: provenance.statusCode,
        retryable: provenance.retryable,
        responseBody: provenance.responseBody,
        duration: Date.now() - llmStartTime,
      });
    }
  }
  async generateWithImages(
    systemPrompt: string,
    userPrompt: string,
    imageInputs: ProviderImageInput[],
    signal?: AbortSignal,
    bypassCache = true,
    opts?: { jsonMode?: boolean; maxTokens?: number; requireVision?: boolean; thinking?: ThinkingConfig; logprobs?: boolean; topLogprobs?: number },
  ): Promise<LLMResponse> { return this.generate(systemPrompt, userPrompt, signal, bypassCache, imageInputs, opts); }
  async generateP5Sketch(prompt: string, context?: string, signal?: AbortSignal, bypassCache?: boolean): Promise<LLMResponse> {
    const promptTier = resolvePromptTier(this.config.model, detectProviderFromUrl(this.config.baseUrl));
    const simplifiedSystem = `You are a creative coder specializing in p5.js.

<rules>
- Output raw JavaScript only
- Use function setup() and function draw()
- Include createCanvas()
- No markdown fences or explanations
</rules>`;
    const simplifiedUser = [
      '<request>',
      `Create a p5.js sketch: ${prompt}`,
      '</request>',
      context ? `<context>\n${context}\n</context>` : '',
    ].filter(Boolean).join('\n');
    const rendered = PromptLibrary.render('p5.generate', { prompt, context: context || '' });
    return this.generate(tiered({ full: rendered.system, compact: simplifiedSystem }, promptTier), tiered({ full: rendered.user, compact: simplifiedUser }, promptTier), signal, bypassCache,);
  }
  async improveP5Sketch(currentCode: string): Promise<LLMResponse> {
    const rendered = PromptLibrary.render('p5.improve', { code: currentCode });
    return this.generate(rendered.system, rendered.user);
  }
  static isConfigured(): boolean {
    const configuredProviderKey = PROVIDER_ORDER.some(provider => firstUsableApiKey(...apiKeyEnvNamesForProvider(provider).map(key => readRuntimeEnv(process.env, key)),));
    const hasExplicitConfig = !!(env('LLM_BASE_URL') || env('LLM_API_KEY') || configuredProviderKey);
    if (hasExplicitConfig) return true;
    return process.env.NODE_ENV !== 'test' && !!SERVICE_DEFAULTS.LOCAL_LLM_URL;
  }
  async complete(options: {
    prompt: string;
    systemPrompt?: string;
    maxTokens?: number;
    temperature?: number;
    signal?: AbortSignal;
    providerTimeoutMs?: number;
    preferMiniMaxOpenAI?: boolean;
    jsonMode?: boolean;
    imageInputs?: ProviderImageInput[];
  }): Promise<LLMCompleteResult> {
    this.startExecutorAttemptSequence();
    try {
      await this.resolveRoleConfigForRequest();
      this.assertHarnessAuthorityBeforeResolution();
    } catch (error) {
      return {
        text: '',
        success: false,
        error: error instanceof Error ? error.message : String(error),
        provider: this.detectProvider(),
        model: this.config.model,
        endpoint: this.providerEndpoint(),
        endpointStyle: apiStyleForEndpoint(this.config.baseUrl),
        fallbackUsed: false,
        errorSource: 'client',
        retryable: false,
      };
    }
    const { prompt, systemPrompt: systemPromptRaw, maxTokens = TOKEN_LIMIT_XL, temperature = 0.7, signal, jsonMode, imageInputs, } = options;
    const systemPrompt = normalizeSystemPrompt(systemPromptRaw);
    const resolvedModel = await this.resolveModel();
    this.syncResolvedModel(resolvedModel);
    assertGenerativeModel(resolvedModel);
    let effectiveImageInputs = imageInputs;
    if (effectiveImageInputs && effectiveImageInputs.length > 0 && !CapabilityRegistry.supportsVision(resolvedModel)) {
      Logger.debug('LLMClient', `Model ${resolvedModel} is text-only; dropping ${effectiveImageInputs.length} image input(s) and proceeding text-only.`);
      effectiveImageInputs = undefined;
    }
    const startTime = Date.now();
    const executorAttestations: ExecutorAttestationRef[] = [];
    try {
      eventBus.emit(EventTypes.LLM_REQUEST, 'LLMClient', { provider: this.detectProvider(), model: this.config.model, method: 'complete', promptPreview: systemPrompt?.slice(0, 100), });
      const failedAttemptUsage: TokenUsage[] = [];
      let primaryAttemptOrdinal = 0;
      let providerPromise: Promise<BaseProvider> | undefined;
      const result = await this.generateWithBreaker(this.detectProvider(), () => RetryManager.executeWithRetry(async () => {
        const provider = await (providerPromise ??= this.getProvider(options.providerTimeoutMs, options.preferMiniMaxOpenAI));
        const req: ProviderRequest = { systemPrompt, userPrompt: prompt, temperature, maxTokens, thinking: this.config.thinking, signal, jsonMode, imageInputs: effectiveImageInputs, };
        const retryOrdinal = primaryAttemptOrdinal++;
        const response = await this.executeProviderAttempt(provider, req, retryOrdinal === 0 ? 'pre-primary-transport' : 'pre-retry-transport', 0, retryOrdinal, executorAttestations);
        if (!response.success) {
          if (response.usage) failedAttemptUsage.push(response.usage);
          const failureDetails = { model: provider.getModel(), endpoint: this.providerEndpoint(provider.getConfig().baseUrl, provider.getModel()), responseBody: response.error, };
          const failureMessage = response.error || this.describeUnsuccessfulResponse(Date.now() - startTime, provider.name);
          if (response.failureClass === 'reasoning-exhausted') { throw new LLMReasoningExhaustedError(provider.name, failureMessage, failureDetails); }
          throw new LLMError(failureMessage, provider.name, undefined, false, failureDetails);
        }
        return {
          text: response.content,
          success: true as const,
          provider: provider.name,
          model: provider.getModel(),
          endpoint: this.providerEndpoint(provider.getConfig().baseUrl, provider.getModel()),
          endpointStyle: apiStyleForEndpoint(provider.getConfig().baseUrl),
          fallbackUsed: false,
          provenance: this.requestProvenanceForProvider(provider),
          usage: response.usage,
        };
      }, { signal })).catch(async (primaryError: unknown) => {
        if (!this.isFallbackableError(primaryError)) { throw primaryError; }
        const fallbacks = this.getFallbackProviders(options.providerTimeoutMs);
        if (fallbacks.length === 0) { throw primaryError; }
        Logger.info('LLMClient.fallback',
          `complete(): primary failed, trying ${fallbacks.length} fallback(s)`);
        const req: ProviderRequest = { systemPrompt, userPrompt: prompt, temperature, maxTokens, thinking: this.config.thinking, signal, jsonMode, imageInputs: effectiveImageInputs, };
        const fallbackFailures: string[] = [];
        for (const [fallbackIndex, fallback] of fallbacks.entries()) {
          try {
            Logger.info('LLMClient.fallback', `complete() trying fallback: ${fallback.getModel()}`);
            const fbResponse = await this.executeProviderAttempt(fallback, this.requestForFallback(fallback, req), 'pre-fallback-transport', fallbackIndex + 1, 0, executorAttestations);
            if (fbResponse.success) {
              Logger.info('LLMClient.fallback', `complete() fallback succeeded: ${fallback.getModel()}`);
              const fallbackFrom = `${this.detectProvider()}:${this.config.model}`;
              const provenance = this.requestProvenanceForProvider(fallback, { fallbackUsed: true, fallbackFrom, });
              this.emitFallbackNotice(
                fallbackFrom,
                `${provenance.provider}:${provenance.model}`,
                fallback.getConfig().baseUrl,
              );
              return {
                text: fbResponse.content,
                success: true as const,
                provider: provenance.provider,
                model: provenance.model,
                endpoint: provenance.endpoint,
                endpointStyle: provenance.endpointStyle,
                fallbackUsed: provenance.fallbackUsed,
                fallbackFrom: provenance.fallbackFrom,
                fallbackTo: provenance.fallbackTo,
                provenance,
                usage: sumTokenUsage(...failedAttemptUsage, fbResponse.usage),
              };
            }
            if (fbResponse.usage) failedAttemptUsage.push(fbResponse.usage);
            fallbackFailures.push(this.formatFallbackFailure(fallback.getModel(), fbResponse.error || this.describeUnsuccessfulResponse(undefined, fallback.name),));
          } catch (err) {
            fallbackFailures.push(this.formatFallbackFailure(fallback.getModel(), err));
            Logger.debug('LLMClient', 'Fallback provider failed in complete():', err);
            continue;
          }
        }
        throw this.withFallbackDiagnostics(primaryError, fallbackFailures);
      });
      eventBus.emit(EventTypes.LLM_RESPONSE, 'LLMClient', {
        provider: this.detectProvider(),
        model: this.config.model,
        role: this.role ?? null,
        endpointHost: this.endpointHostForTelemetry(),
        baseUrl: this.config.baseUrl ?? null,
        method: 'complete',
        success: true,
        duration: Date.now() - startTime,
      });
      return { ...result, executorAttestations };
    } catch (error) {
      const errMsg = error instanceof Error ? error.message : 'Unknown error';
      const isRetryable = error instanceof LLMError ? error.retryable : undefined;
      const provenance = compactLLMErrorProvenance(
        extractLLMErrorProvenance(error),
        {
          provider: this.detectProvider(),
          model: this.config.model,
          endpoint: this.providerEndpoint(),
          endpointStyle: apiStyleForEndpoint(this.config.baseUrl),
          fallbackUsed: false,
          errorSource: 'client',
          retryable: isRetryable,
        },
      );
      eventBus.emit(EventTypes.LLM_RESPONSE, 'LLMClient', {
        provider: provenance.provider,
        model: provenance.model,
        role: this.role ?? null,
        endpointHost: this.endpointHostForTelemetry(),
        baseUrl: this.config.baseUrl ?? null,
        endpoint: provenance.endpoint,
        statusCode: provenance.statusCode,
        endpointStyle: provenance.endpointStyle,
        fallbackUsed: provenance.fallbackUsed,
        fallbackFrom: provenance.fallbackFrom,
        fallbackTo: provenance.fallbackTo,
        errorSource: provenance.errorSource,
        retryable: provenance.retryable,
        method: 'complete',
        success: false,
        duration: Date.now() - startTime,
        error: errMsg,
      });
      return {
        text: '',
        success: false,
        error: errMsg,
        provider: provenance.provider,
        model: provenance.model,
        endpoint: provenance.endpoint,
        endpointStyle: provenance.endpointStyle,
        fallbackUsed: provenance.fallbackUsed,
        fallbackFrom: provenance.fallbackFrom,
        fallbackTo: provenance.fallbackTo,
        errorSource: provenance.errorSource,
        statusCode: provenance.statusCode,
        retryable: provenance.retryable,
        responseBody: provenance.responseBody,
        provenance,
        executorAttestations: executorAttestations,
      };
    }
  }
  async generateWithTools(options: {
    systemPrompt: string;
    userPrompt: string;
    tools: import('./ProviderTypes.js').ToolDefinition[];
    toolResults?: import('./ProviderTypes.js').ToolResultMessage[];
    maxTokens?: number;
    temperature?: number;
    signal?: AbortSignal;
    jsonMode?: boolean;
  }): Promise<{
    content: string;
    toolCalls?: import('./ProviderTypes.js').ToolCallResult[];
    finishReason?: string;
    success: boolean;
    error?: string;
    provenance?: LLMRequestProvenance;
    usage?: TokenUsage;
    executorAttestations?: readonly ExecutorAttestationRef[];
  }> {
    await this.resolveRoleConfigForRequest();
    this.startExecutorAttemptSequence();
    this.assertHarnessAuthorityBeforeResolution();
    const resolvedModel = await this.resolveModel();
    this.syncResolvedModel(resolvedModel);
    const systemPrompt = normalizeSystemPrompt(options.systemPrompt);
    const executorAttestations: ExecutorAttestationRef[] = [];
    try {
      const provider = await this.getProvider();
      if (!provider.supportsToolUse()) {
        const result = await this.complete({ prompt: options.userPrompt, systemPrompt, maxTokens: options.maxTokens, temperature: options.temperature, signal: options.signal, jsonMode: options.jsonMode, });
        return {
          content: result.text,
          success: result.success,
          error: result.error,
          finishReason: 'stop',
          provenance: result.provenance,
          usage: result.usage,
          executorAttestations: [...executorAttestations, ...(result.executorAttestations ?? [])],
        };
      }
      const req: ProviderRequest = {
        systemPrompt,
        userPrompt: options.userPrompt,
        tools: options.tools,
        toolResults: options.toolResults,
        temperature: options.temperature ?? this.config.temperature,
        maxTokens: options.maxTokens ?? this.config.maxTokens,
        thinking: this.config.thinking,
        signal: options.signal,
        jsonMode: options.jsonMode,
      };
      const response = await this.executeProviderAttempt(provider, req, 'pre-primary-transport', 0, 0, executorAttestations);
      return {
        content: response.content,
        toolCalls: response.toolCalls,
        finishReason: response.finishReason,
        success: response.success,
        error: response.error,
        provenance: this.requestProvenanceForProvider(provider),
        usage: response.usage,
        executorAttestations,
      };
    } catch (error) {
      const errMsg = error instanceof Error ? error.message : 'Unknown error';
      return { content: '', success: false, error: errMsg, finishReason: 'error', executorAttestations, };
    }
  }
  async generateWithToolLoop(options: {
    systemPrompt: string;
    userPrompt: string;
    tools: import('./ProviderTypes.js').ToolDefinition[];
    toolExecutor: (name: string, args: Record<string, unknown>) => Promise<string>;
    maxIterations?: number;
    maxTokens?: number;
    temperature?: number;
    signal?: AbortSignal;
    jsonMode?: boolean;
    attemptTelemetry?: GenerationAttemptTelemetryContext;
  }): Promise<{
    content: string;
    iterations: number;
    toolCallsMade: number;
    success: boolean;
    error?: string;
    provenance?: LLMRequestProvenance;
    executorAttestations?: readonly ExecutorAttestationRef[];
  }> {
    const maxIterations = options.maxIterations ?? 5;
    let toolResults: import('./ProviderTypes.js').ToolResultMessage[] | undefined;
    let iterations = 0;
    let toolCallsMade = 0;
    let lastArtifactCandidate: string | null = null;
    let lastArtifactProvenance: LLMRequestProvenance | undefined;
    const executorAttestations: ExecutorAttestationRef[] = [];
    const telemetry = options.attemptTelemetry;
    const declaredTools = new Set(options.tools.map((tool) => tool.name));
    const safeToolName = (name: string): string => declaredTools.has(name) ? name : 'unknown-tool';
    const payloadDigest = (payload: string): string => sha256Hex(payload);
    const signedCounterDelta = (refs: readonly ExecutorAttestationRef[]): GenerationAttemptCounterDelta => {
      if (refs.length === 0) return {};
      const delta = refs.reduce((acc, ref) => ({
        providerCalls: acc.providerCalls + ref.quotaCounterDelta.calls,
        inputTokens: acc.inputTokens + ref.quotaCounterDelta.inputTokens,
        outputTokens: acc.outputTokens + ref.quotaCounterDelta.outputTokens,
        activeTimeMs: acc.activeTimeMs + Math.round(ref.quotaCounterDelta.activeSeconds * 1_000),
        quotaUnits: acc.quotaUnits + ref.quotaCounterDelta.calls,
      }), { providerCalls: 0, inputTokens: 0, outputTokens: 0, activeTimeMs: 0, quotaUnits: 0 });
      return delta;
    };
    const signedDurationMs = (refs: readonly ExecutorAttestationRef[]): number | undefined => {
      if (refs.length === 0) return undefined;
      return refs.reduce((sum, ref) => sum + ref.durationMs, 0);
    };
    const emit = async (
      stage: GenerationAttemptStage, partial: Partial<GenerationAttemptEventV1> = {}, counters?: GenerationAttemptCounterDelta, newRefs?: readonly ExecutorAttestationRef[],
    ): Promise<void> => {
      if (!telemetry) return;
      await telemetry.emit(buildGenerationAttemptEventV1({
        runId: telemetry.runId,
        candidateId: telemetry.candidateId,
        attemptId: telemetry.attemptId,
        attemptOrdinal: telemetry.attemptOrdinal,
        domain: telemetry.domain,
        recoveryOfAttemptId: telemetry.recoveryOfAttemptId,
        executorReservationDigest: telemetry.executorReservationDigest,
        campaignFundingReservationDigest: telemetry.campaignFundingReservationDigest,
        requestedExecutor: this.config.model,
        stage,
        ...partial,
      }), counters, newRefs);
    };
    await emit('request');
    for (let i = 0; i < maxIterations; i++) {
      iterations++;
      const result = await this.generateWithTools({
        systemPrompt: options.systemPrompt,
        userPrompt: i === 0 ? options.userPrompt : `Tool results received. Continue generating the artifact for: ${options.userPrompt}`,
        tools: options.tools,
        toolResults,
        maxTokens: options.maxTokens,
        temperature: options.temperature,
        signal: options.signal,
        jsonMode: options.jsonMode,
      });
      const turnRefs = result.executorAttestations ?? [];
      if (turnRefs.length > 0) executorAttestations.push(...turnRefs);
      const failedRefs = turnRefs.filter((ref) => ref.outcome === 'failure');
      const payloadRefs = turnRefs.filter((ref) => ref.outcome === 'success');
      for (const ref of failedRefs) { await emit('failure_class', { failureReason: 'unknown' }, signedCounterDelta([ref]), [ref]); }
      await emit('assistant_payload', {
        payloadByteLength: Buffer.byteLength(result.content ?? '', 'utf8'),
        payloadDigest: result.content ? payloadDigest(result.content) : undefined,
        durationMs: signedDurationMs(turnRefs),
        resolvedExecutor: result.provenance?.model,
        providerFamily: result.provenance?.provider,
      }, signedCounterDelta(payloadRefs), payloadRefs);
      if (result.content && result.content.trim().length > 0) {
        lastArtifactCandidate = result.content;
        lastArtifactProvenance = result.provenance;
      }
      if (!result.success) {
        const failureReason = /tim(?:e|ed)\s*out|abort/i.test(result.error ?? '')
          ? 'timeout' as const
          : /denied|forbidden|unauthori[sz]ed|payment|quota/i.test(result.error ?? '')
            ? 'provider_denied' as const
            : 'unknown' as const;
        await emit('failure_class', { failureReason });
        return {
          content: this.contentOrToolCodeCandidate(result.content || '', lastArtifactCandidate),
          iterations,
          toolCallsMade,
          success: !!lastArtifactCandidate,
          error: lastArtifactCandidate ? undefined : result.error,
          provenance: result.content?.trim() ? result.provenance : lastArtifactProvenance,
          executorAttestations,
        };
      }
      if (!result.toolCalls || result.toolCalls.length === 0 || result.finishReason === 'stop') {
        await emit('extracted_artifact', { extractionOutcome: this.contentOrToolCodeCandidate(result.content, lastArtifactCandidate).trim() ? 'pass' : 'fail', }, undefined, turnRefs);
        return {
          content: this.contentOrToolCodeCandidate(result.content, lastArtifactCandidate),
          iterations,
          toolCallsMade,
          success: true,
          provenance: result.content?.trim() ? result.provenance : lastArtifactProvenance,
          executorAttestations,
        };
      }
      toolResults = [];
      for (const tc of result.toolCalls) {
        toolCallsMade++;
        const toolName = safeToolName(tc.name);
        await emit('tool_selection', { toolName });
        await emit('tool_call', {
          toolName,
          toolStatus: declaredTools.has(tc.name) ? 'success' : 'forbidden',
          payloadByteLength: Buffer.byteLength(tc.arguments ?? '', 'utf8'),
          payloadDigest: tc.arguments ? payloadDigest(tc.arguments) : undefined,
        });
        if (tc.name === 'submit_code') {
          try {
            const args = JSON.parse(tc.arguments);
            if (typeof args.code === 'string' && args.code.length > 0) {
              await emit('tool_result', { toolName, toolStatus: 'success', payloadByteLength: Buffer.byteLength(args.code, 'utf8'), payloadDigest: payloadDigest(args.code), });
              await emit('extracted_artifact', { extractionOutcome: 'pass', toolName });
              return { content: args.code, iterations, toolCallsMade, success: true, provenance: result.provenance, executorAttestations, };
            }
          } catch {
            await emit('failure_class', { failureReason: 'malformed_assistant_payload', toolName });
            /* fall through to normal tool execution */
          }
        }
        try {
          const args = this.parseToolArguments(tc.arguments, tc.name);
          const toolResult = await options.toolExecutor(tc.name, args);
          await emit('tool_result', { toolName, toolStatus: 'success', payloadByteLength: Buffer.byteLength(toolResult, 'utf8'), payloadDigest: payloadDigest(toolResult), });
          lastArtifactCandidate = this.extractToolCodeCandidate(args, toolResult) ?? lastArtifactCandidate;
          toolResults.push({ toolCallId: tc.id, result: toolResult, toolCall: tc });
        } catch (err) {
          const errMsg = err instanceof Error ? err.message : String(err);
          await emit('tool_result', { toolName, toolStatus: 'error' });
          await emit('failure_class', { failureReason: 'malformed_tool_result', toolName });
          toolResults.push({ toolCallId: tc.id, result: errMsg, isError: true, toolCall: tc });
        }
      }
    }
    const lastResult = await this.generateWithTools({
      systemPrompt: options.systemPrompt,
      userPrompt: `Tool calls completed. Now output the final artifact for: ${options.userPrompt}`,
      tools: [],
      toolResults,
      maxTokens: options.maxTokens,
      temperature: options.temperature,
      signal: options.signal,
    });
    const finalRefs = lastResult.executorAttestations ?? [];
    if (finalRefs.length > 0) executorAttestations.push(...finalRefs);
    const failedFinalRefs = finalRefs.filter((ref) => ref.outcome === 'failure');
    const payloadFinalRefs = finalRefs.filter((ref) => ref.outcome === 'success');
    for (const ref of failedFinalRefs) { await emit('failure_class', { failureReason: 'unknown' }, signedCounterDelta([ref]), [ref]); }
    await emit('assistant_payload', {
      payloadByteLength: Buffer.byteLength(lastResult.content ?? '', 'utf8'),
      payloadDigest: lastResult.content ? payloadDigest(lastResult.content) : undefined,
      durationMs: signedDurationMs(finalRefs),
      resolvedExecutor: lastResult.provenance?.model,
      providerFamily: lastResult.provenance?.provider,
    }, signedCounterDelta(payloadFinalRefs), payloadFinalRefs);
    if (lastResult.content?.trim()) { lastArtifactProvenance = lastResult.provenance; }
    await emit('extracted_artifact', { extractionOutcome: this.contentOrToolCodeCandidate(lastResult.content || '', lastArtifactCandidate).trim() ? 'pass' : 'fail', }, undefined, finalRefs);
    return {
      content: this.contentOrToolCodeCandidate(lastResult.content || '', lastArtifactCandidate),
      iterations,
      toolCallsMade,
      success: lastResult.success || !!lastArtifactCandidate,
      error: lastArtifactCandidate ? undefined : 'Max iterations reached',
      provenance: lastResult.content?.trim() ? lastResult.provenance : lastArtifactProvenance,
      executorAttestations,
    };
  }
  private async *streamTransportEvents(
    provider: BaseProvider, req: ProviderRequest, telemetry?: GenerationAttemptTelemetryContext,
  ): AsyncGenerator<StreamEvent> {
    const accounted = new Set<string>();
    let activeRefs: ExecutorAttestationRef[] = [];
    let completed = false;
    let yieldingToConsumer = false;
    const countersFor = (refs: readonly ExecutorAttestationRef[]): GenerationAttemptCounterDelta =>
      refs.reduce((sum, ref) => ({
        providerCalls: sum.providerCalls + ref.quotaCounterDelta.calls,
        inputTokens: sum.inputTokens + ref.quotaCounterDelta.inputTokens,
        outputTokens: sum.outputTokens + ref.quotaCounterDelta.outputTokens,
        activeTimeMs: sum.activeTimeMs + Math.round(ref.quotaCounterDelta.activeSeconds * 1_000),
        quotaUnits: sum.quotaUnits + ref.quotaCounterDelta.calls,
      }), { providerCalls: 0, inputTokens: 0, outputTokens: 0, activeTimeMs: 0, quotaUnits: 0 });
    const emit = async (
      stage: GenerationAttemptStage, refs: readonly ExecutorAttestationRef[] = [], partial: Partial<GenerationAttemptEventV1> = {}, charge = false,
    ): Promise<void> => {
      if (!telemetry) return;
      const unaccounted = charge ? refs.filter((ref) => !accounted.has(ref.attestationDigest)) : [];
      for (const ref of unaccounted) accounted.add(ref.attestationDigest);
      await telemetry.emit(buildGenerationAttemptEventV1({
        runId: telemetry.runId,
        candidateId: telemetry.candidateId,
        attemptId: telemetry.attemptId,
        attemptOrdinal: telemetry.attemptOrdinal,
        domain: telemetry.domain,
        recoveryOfAttemptId: telemetry.recoveryOfAttemptId,
        executorReservationDigest: telemetry.executorReservationDigest,
        campaignFundingReservationDigest: telemetry.campaignFundingReservationDigest,
        requestedExecutor: this.config.model,
        stage,
        ...partial,
      }), unaccounted.length > 0 ? countersFor(unaccounted) : undefined, refs);
    };
    const failureReason = (error: unknown): GenerationAttemptFailureReason => {
      const message = error instanceof Error ? error.message : String(error);
      if (/tim(?:e|ed)\s*out|abort/i.test(message)) return 'timeout';
      if (/denied|forbidden|unauthori[sz]ed|payment|quota/i.test(message)) return 'provider_denied';
      return 'unknown';
    };
    const consume = async function* (
      self: LLMClient, transport: BaseProvider, phase: 'pre-primary-transport' | 'pre-fallback-transport', fallbackOrdinal: number, refs: ExecutorAttestationRef[],
    ): AsyncGenerator<StreamEvent> {
      const effectiveReq = phase === 'pre-fallback-transport' ? self.requestForFallback(transport, req) : req;
      const gen = self.executeProviderStreamAttempt(transport, effectiveReq, phase, fallbackOrdinal, 0, refs);
      for await (const event of gen) {
        if (event.type === 'error') throw new LLMError(event.error, transport.name, undefined, false);
        yield event;
      }
    };
    await emit('request');
    try {
      let primaryPayloadByteLength = 0;
      try {
        activeRefs = [];
        for await (const event of consume(this, provider, 'pre-primary-transport', 0, activeRefs)) {
          if (event.type === 'content' || event.type === 'thinking') { primaryPayloadByteLength += Buffer.byteLength(event.content, 'utf8'); }
          yieldingToConsumer = true;
          yield event;
          yieldingToConsumer = false;
        }
        await emit('assistant_payload', activeRefs, { payloadByteLength: primaryPayloadByteLength }, true);
        await emit('terminal', activeRefs, { recoveryDecision: 'no_recovery' });
        completed = true;
        return;
      } catch (primaryError) {
        await emit('failure_class', activeRefs, { failureReason: failureReason(primaryError) }, true);
        if (primaryPayloadByteLength > 0 || !this.isFallbackableError(primaryError)) throw primaryError;
        const fallbacks = this.getFallbackProviders();
        if (fallbacks.length === 0) throw primaryError;
        const failures: string[] = [];
        for (const [index, fallback] of fallbacks.entries()) {
          activeRefs = [];
          let payloadByteLength = 0;
          try {
            for await (const event of consume(this, fallback, 'pre-fallback-transport', index + 1, activeRefs)) {
              if (event.type === 'content' || event.type === 'thinking') { payloadByteLength += Buffer.byteLength(event.content, 'utf8'); }
              yieldingToConsumer = true;
              yield event;
              yieldingToConsumer = false;
            }
            await emit('assistant_payload', activeRefs, { payloadByteLength }, true);
            await emit('terminal', activeRefs, { recoveryDecision: 'no_recovery' });
            completed = true;
            return;
          } catch (error) {
            await emit('failure_class', activeRefs, { failureReason: failureReason(error) }, true);
            if (payloadByteLength > 0) throw error;
            failures.push(this.formatFallbackFailure(fallback.getModel(), error));
          }
        }
        throw this.withFallbackDiagnostics(primaryError, failures);
      }
    } finally {
      if (!completed && yieldingToConsumer && activeRefs.length > 0) { await emit('failure_class', activeRefs, { failureReason: 'consumer_abort' }, true); }
    }
  }
  async *stream(
    systemPromptRaw: string, userPrompt: string, signal?: AbortSignal, attemptTelemetry?: GenerationAttemptTelemetryContext,
  ): AsyncGenerator<string> {
    await this.resolveRoleConfigForRequest();
    this.startExecutorAttemptSequence();
    this.assertHarnessAuthorityBeforeResolution();
    const systemPrompt = normalizeSystemPrompt(systemPromptRaw);
    const resolvedModel = await this.resolveModel();
    this.syncResolvedModel(resolvedModel);
    assertGenerativeModel(resolvedModel);
    const provider = await this.getProvider();
    const req: ProviderRequest = { systemPrompt, userPrompt, temperature: this.config.temperature, maxTokens: this.config.maxTokens, thinking: this.config.thinking, signal, };
    for await (const event of this.streamTransportEvents(provider, req, attemptTelemetry)) {
      if (event.type === 'content') yield event.content;
      // Error events are thrown inside consume() before reaching this loop;
      // a truncated stream therefore rejects rather than yielding text.
    }
  }
  async *streamWithThinking(
    systemPromptRaw: string, userPrompt: string, signal?: AbortSignal, maxTokens?: number, attemptTelemetry?: GenerationAttemptTelemetryContext,
  ): AsyncGenerator<{ type: 'thinking' | 'content'; content: string }> {
    await this.resolveRoleConfigForRequest();
    this.startExecutorAttemptSequence();
    this.assertHarnessAuthorityBeforeResolution();
    const systemPrompt = normalizeSystemPrompt(systemPromptRaw);
    const resolvedModel = await this.resolveModel();
    this.syncResolvedModel(resolvedModel);
    assertGenerativeModel(resolvedModel);
    const startTime = Date.now();
    eventBus.emit(EventTypes.LLM_REQUEST, 'LLMClient', { provider: this.detectProvider(), model: this.config.model, method: 'streamWithThinking', promptPreview: userPrompt.slice(0, 100), });
    const provider = await this.getProvider();
    const req: ProviderRequest = { systemPrompt, userPrompt, temperature: this.config.temperature, maxTokens: maxTokens ?? this.config.maxTokens, thinking: this.config.thinking, signal, };
    try {
      for await (const event of this.streamTransportEvents(provider, req, attemptTelemetry)) {
        if (event.type === 'thinking') { yield { type: 'thinking' as const, content: event.content }; } else if (event.type === 'content') { yield { type: 'content' as const, content: event.content }; }
        // 'done' events are silently consumed
      }
      eventBus.emit(EventTypes.LLM_RESPONSE, 'LLMClient', {
        provider: this.detectProvider(),
        model: this.config.model,
        role: this.role ?? null,
        endpointHost: this.endpointHostForTelemetry(),
        baseUrl: this.config.baseUrl ?? null,
        method: 'streamWithThinking',
        success: true,
        duration: Date.now() - startTime,
      });
    } catch (primaryError: unknown) {
      eventBus.emit(EventTypes.LLM_RESPONSE, 'LLMClient', {
        provider: this.detectProvider(),
        model: this.config.model,
        role: this.role ?? null,
        endpointHost: this.endpointHostForTelemetry(),
        baseUrl: this.config.baseUrl ?? null,
        method: 'streamWithThinking',
        success: false,
        duration: Date.now() - startTime,
        error: primaryError instanceof Error ? primaryError.message : 'Unknown error',
      });
      throw primaryError;
    }
  }
  private mapProviderResponse(response: ProviderResponse): LLMResponse {
    if (!response.success) {
      return { code: '', success: false, error: response.error || this.describeUnsuccessfulResponse(), usage: response.usage, finishReason: response.finishReason, };
    }
    const { sanitized, extractedReasoning } = sanitizeOutputWithReasoning(response.content);
    const thinking = response.thinking?.text || extractedReasoning || undefined;
    const thinkingSource = response.thinking?.source || (extractedReasoning ? 'think_tags' : 'none');
    const code = sanitized.code;
    const mapped: LLMResponse = {
      code,
      explanation: response.content,
      reasoning: thinking,
      thinking,
      thinkingSource,
      recoveredFromThinking: false,
      success: code.length > 0 && response.finishReason !== 'length',
      isComplete: response.finishReason === 'length' ? false : sanitized.isComplete,
      finishReason: response.finishReason,
      ...(response.finishReason === 'length'
        ? { error: `Provider stopped at the token cap (finish_reason=length, maxTokens reached)` }
        : {}),
      usage: response.usage,
      ...(response.tokenLogprobs ? { tokenLogprobs: response.tokenLogprobs } : {}),
    };
    this.maybeWriteThinkingTrace(mapped, response);
    return mapped;
  }
  private maybeWriteThinkingTrace(mapped: LLMResponse, response: ProviderResponse): void {
    const dir = process.env.SINTER_THINKING_OUT_DIR?.trim() || process.env.LIMINAL_THINKING_OUT_DIR?.trim();
    if (!dir) return;
    try {
      mkdirSync(dir, { recursive: true });
      const role = process.env.SINTER_THINKING_ROLE?.trim() || process.env.LIMINAL_THINKING_ROLE?.trim() || this.role || 'llm';
      const attempt = process.env.SINTER_THINKING_ATTEMPT?.trim() || process.env.LIMINAL_THINKING_ATTEMPT?.trim() || '1';
      const base = `${role}-attempt-${attempt}`;
      const thinkingText = mapped.thinking || mapped.reasoning || '';
      const md = [
        `# ${role} reasoning trace`,
        '',
        `- model: ${this.config.model}`,
        `- requested thinking: ${JSON.stringify(this.config.thinking || null)}`,
        `- thinkingSource: ${mapped.thinkingSource || 'none'}`,
        `- usage: ${JSON.stringify(mapped.usage || response.usage || null)}`,
        `- capturedAt: ${new Date().toISOString()}`,
        '',
        '## Trace',
        '',
        thinkingText.trim() ? thinkingText : '_(no reasoning/thinking content returned by route)_',
        '',
      ].join('\n');
      writeFileSync(pathJoin(dir, `${base}.md`), md, 'utf8');
      writeFileSync(
        pathJoin(dir, `${base}.json`),
        JSON.stringify({
          role,
          attempt,
          model: this.config.model,
          thinkingRequested: this.config.thinking || null,
          thinkingSource: mapped.thinkingSource || 'none',
          thinking: thinkingText,
          usage: mapped.usage || response.usage || null,
          capturedAt: new Date().toISOString(),
        }, null, 2),
        'utf8',
      );
      appendFileSync(
        pathJoin(dir, 'index.jsonl'),
        `${JSON.stringify({ role, attempt, model: this.config.model, hasTrace: Boolean(thinkingText.trim()), usage: mapped.usage || null, ts: new Date().toISOString() })}\n`,
        'utf8',
      );
    } catch (err) { Logger.debug('LLMClient', 'thinking trace write skipped:', err); }
  }
}
