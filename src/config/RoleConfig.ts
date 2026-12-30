import { assertProofCannotTouchRealState } from './ProofIsolationGuard.js';
import { readFile } from 'fs/promises';
import { join } from 'path';
import { homedir } from 'os';
import { env } from '../utils/env.js';
import { CapabilityRegistry, defaultOutputCeiling } from '../llm/CapabilityRegistry.js';
import { Logger } from '../utils/Logger.js';
import { TIMEOUT_DEFAULT_MS, TIMEOUT_EVALUATOR_MS } from '../constants/limits.js';
import type { ModelCapabilities } from '../llm/CapabilityRegistry.js';
import type { ThinkingConfig } from '../llm/ProviderTypes.js';
import { getEffectiveConfig, updateConfig } from './ConfigLoader.js';
import { selectRoleApiKeyForEndpoint } from './ProviderKeyResolver.js';
import { PROVIDER_DEFAULTS, detectRoleProviderType, resolveProviderAlias, sameProviderEndpoint, type RuntimeProviderKey } from './ProviderRuntime.js';
import {
  KILO_SEAT_MODELS,
  CODEX_PROXY_HARNESS_SEAT,
  CODEX_PROXY_GENERATOR_SEAT,
  CODEX_PROXY_EVALUATOR_SEAT,
  isKiloGatewayUrl,
  isOllamaCloudUrl,
  isCodexProxyUrl,
  isSeatFrontedUrl,
  getCodexProxyApiKey,
  getCodexProxyApiKeyFromEnv,
  getCodexProxyBaseUrl,
} from './KiloGateway.js';
import { resolveRoleConfig as evaluateRoleConfig } from '../identity/roleIntegration.js';
import { SSRFError, validateUrlSync } from '../security/UrlValidator.js';
export type ModelRole = 'generator' | 'evaluator' | 'harness' | 'studio';
export type FatalRoleConfigCode = 'CODEX_PROXY_API_KEY_REQUIRED' | 'HARNESS_ROLE_CONFIG_REJECTED' | 'USER_CONFIG_INVALID'
  | 'DECISION_MODEL_AT_WRITING_SEAT' | 'DECISION_HEAD_INVALID' | 'THINKING_EFFORT_INVALID'
  | 'PROJECT_CONFIG_UNREADABLE' | 'PROJECT_CONFIG_MALFORMED' | 'PROVIDER_UNKNOWN';
export class FatalRoleConfigError extends Error {
  constructor(readonly code: FatalRoleConfigCode, detail: string) {
    super(`${code}: ${detail}`);
    this.name = 'FatalRoleConfigError';
  }
}
export function isFatalRoleConfigError(error: unknown): error is FatalRoleConfigError { return error instanceof FatalRoleConfigError; }
export type ProviderType = RuntimeProviderKey | 'google';
export interface RoleProviderConfig {
  provider?: ProviderType;
  baseUrl: string;
  apiKey?: string;
  model: string;
  temperature?: number;
  maxTokens?: number;
  timeout?: number;
  thinking?: ThinkingConfig;
  streaming?: boolean;
  glmCodingPlanSeat?: boolean;
  minimaxTokenPlanSeat?: boolean;
  decisionHead?: DecisionHeadConfig;
}
export interface DecisionHeadConfig { baseUrl: string; model: string; timeout?: number; }
export interface EvolutionTunables { enabled?: boolean; temperatureRange?: { min: number; max: number }; maxTokensRange?: { min: number; max: number }; mutationRate?: number; }
export interface RoleConfigFile {
  roles: { generator: RoleProviderConfig; evaluator?: RoleProviderConfig; harness?: RoleProviderConfig; studio?: RoleProviderConfig; generatorLocal?: RoleProviderConfig; auditor?: RoleProviderConfig; };
  fallbacks?: Partial<Record<ModelRole, RoleProviderConfig[]>>;
  capabilities?: Record<string, Partial<ModelCapabilities>>;
  evolution?: EvolutionTunables;
}
export interface ResolvedRoleConfig {
  provider?: ProviderType;
  glmCodingPlanSeat?: boolean;
  minimaxTokenPlanSeat?: boolean;
  baseUrl: string;
  apiKey?: string;
  model: string;
  temperature: number;
  maxTokens: number;
  timeout: number;
  timeoutOverride?: number;
  thinking: ThinkingConfig;
  streaming: boolean;
  decisionHead?: Required<DecisionHeadConfig>;
}
const UNSAFE_KEYS = new Set(['__proto__', 'constructor', 'prototype']);
function stripUnsafeDeep<T>(value: T): T {
  if (Array.isArray(value)) return value.map((item) => stripUnsafeDeep(item)) as T;
  if (!isObj(value)) return value;
  const clean: Record<string, unknown> = {};
  for (const [key, entry] of Object.entries(value)) {
    if (UNSAFE_KEYS.has(key)) continue;
    clean[key] = stripUnsafeDeep(entry);
  }
  return clean as T;
}
function isLoopbackDecisionHost(hostname: string): boolean {
  const host = hostname.toLowerCase().replace(/^\[|\]$/g, '');
  return host === 'localhost' || host === '::1' || /^127(\.\d{1,3}){3}$/.test(host);
}
const DECISION_SOLO_SEATS: ReadonlySet<ModelRole> = new Set(['evaluator']);
function resolveDecisionHead(role: ModelRole, fileRole: RoleProviderConfig | undefined, timeout: number): Required<DecisionHeadConfig> | undefined {
  const upper = role.toUpperCase();
  const envModel = firstEnvValue([`${upper}_DECISION_MODEL`]);
  const envBaseUrl = firstEnvValue([`${upper}_DECISION_BASE_URL`]);
  const file = fileRole?.decisionHead;
  const fromEnv = Boolean(envModel || envBaseUrl);
  const model = fromEnv ? envModel?.value : file?.model;
  const baseUrl = fromEnv ? envBaseUrl?.value : file?.baseUrl;
  if (!model && !baseUrl) return undefined;
  if (!model || !baseUrl || !/^https?:\/\//.test(baseUrl)) {
    throw new FatalRoleConfigError('DECISION_HEAD_INVALID',
      `role '${role}' decision head needs both a model and an http(s) baseUrl`);
  }
  try {
    validateUrlSync(baseUrl, { allowLocalhost: true, allowPrivateIPs: process.env.LIMINAL_ALLOW_PRIVATE_IP_LLM === 'true' });
  } catch (error) {
    const detail = error instanceof SSRFError ? error.message : String(error);
    throw new FatalRoleConfigError('DECISION_HEAD_INVALID',
      `role '${role}' decision head baseUrl rejected: ${detail}`);
  }
  const allowRemoteHttp = (process.env.SINTER_DECISION_ALLOW_REMOTE_HTTP ?? process.env.LIMINAL_DECISION_ALLOW_REMOTE_HTTP) === '1';
  const parsedBaseUrl = new URL(baseUrl);
  if (!fromEnv && parsedBaseUrl.protocol === 'http:' && !isLoopbackDecisionHost(parsedBaseUrl.hostname) && !allowRemoteHttp) {
    throw new FatalRoleConfigError('DECISION_HEAD_INVALID',
      `role '${role}' decision head baseUrl ${parsedBaseUrl.host} is not loopback; use https or set SINTER_DECISION_ALLOW_REMOTE_HTTP=1`);
  }
  if (!CapabilityRegistry.isDecisionModel(model)) {
    throw new FatalRoleConfigError('DECISION_HEAD_INVALID',
      `role '${role}' decision head ${model} is not a decision model`);
  }
  return { model, baseUrl, timeout: file?.timeout ?? timeout };
}
const DEFAULT_BASE_URL = PROVIDER_DEFAULTS.anthropic.baseUrl;
const DEFAULT_MODEL = PROVIDER_DEFAULTS.anthropic.model;
const DEFAULT_TEMPERATURES: Record<ModelRole, number> = {
  generator: 0.7,   // Creative — needs variety
  evaluator: 0.2,   // Precise — needs consistency
  harness: 0.5,     // Balanced — reasoning + action
  studio: 0.6,      // Conversational — creative-first, structured enough to delegate
};
function defaultRoleTimeout(role: string): number { return role === 'evaluator' ? TIMEOUT_EVALUATOR_MS : TIMEOUT_DEFAULT_MS; }
export function envRoleTimeout(role: string): number | undefined { return envTimeout(role); }
function envTimeout(role: string): number | undefined {
  const upper = role.toUpperCase();
  const raw =
    process.env[`SINTER_${upper}_TIMEOUT_MS`] ??
    process.env[`LIMINAL_${upper}_TIMEOUT_MS`] ??
    process.env.SINTER_LLM_TIMEOUT_MS ??
    process.env.LIMINAL_LLM_TIMEOUT_MS;
  if (raw === undefined) return undefined;
  const trimmed = raw.trim();
  if (!/^\d+$/.test(trimmed)) return undefined;
  const value = Number.parseInt(trimmed, 10);
  return Number.isSafeInteger(value) && value > 0 ? value : undefined;
}
const CONFIG_DIR = join(homedir(), '.sinter');
const DEFAULT_USER_CONFIG_PATH = join(CONFIG_DIR, 'config.json');
export function resolveUserConfigPath(): string {
  const override = (process.env.SINTER_CONFIG_PATH ?? process.env.LIMINAL_CONFIG_PATH)?.trim();
  const target = override || DEFAULT_USER_CONFIG_PATH;
  assertProofCannotTouchRealState(target);
  return target;
}
export async function loadRoleConfig(
  projectDir?: string, onMerged?: (config: RoleConfigFile | null) => void,
): Promise<Record<ModelRole, ResolvedRoleConfig>> {
  const fileConfig = await loadConfigFile();
  const projectConfig = await loadProjectConfig(projectDir);
  let merged = mergeConfigs(fileConfig, projectConfig);
  const projectChangesRoute = (role: ModelRole) => roleRouteChanged(fileConfig?.roles?.[role], projectConfig?.roles?.[role]);
  const generatorConfig = merged?.roles?.generator;
  if (!projectChangesRoute('generator') && !generatorConfig?.baseUrl && !generatorConfig?.model && !generatorConfig?.provider && !env('LLM_BASE_URL')) {
    const effective = await getEffectiveConfig(resolveUserConfigPath());
    if (effective.baseUrl && effective.apiKey) {
      merged = { ...merged, roles: { ...merged?.roles, generator: { ...generatorConfig, baseUrl: effective.baseUrl, model: effective.model || DEFAULT_MODEL, apiKey: effective.apiKey, }, }, };
    }
  }
  CapabilityRegistry.clearOverrides();
  if (merged?.capabilities) {
    for (const [model, caps] of Object.entries(merged.capabilities)) { CapabilityRegistry.override(model, caps); }
  }
  warnIfOpenAiEnvIgnored(merged);
  warnIfUnprefixedRoleEnvIgnored();
  const generatorProjectRoute = projectChangesRoute('generator');
  const generator = resolveRole('generator', merged, generatorProjectRoute);
  const inheritedRouteChanged = generatorProjectRoute
    || Boolean(fileConfig?.roles?.generator?.baseUrl && !sameProviderEndpoint(fileConfig.roles.generator.baseUrl, generator.baseUrl));
  const resolveInheritedRole = (role: Exclude<ModelRole, 'generator'>) =>
    resolveRole(role, merged, projectChangesRoute(role), generator, inheritedRouteChanged, Boolean(projectConfig?.roles?.[role]?.apiKey));
  const evaluator = resolveInheritedRole('evaluator');
  const harness = resolveInheritedRole('harness');
  const studio = resolveInheritedRole('studio');
  const harnessSource = merged?.roles?.harness ? 'project-config' as const : 'generator-to-harness-inheritance' as const;
  const harnessDecision = evaluateRoleConfig({
    role: 'harness', sourceLayer: harnessSource, phase: 'post-merged-resolution',
    requestedModelAlias: harness.model,
    requestedEffort: harness.thinking.effort ?? 'high',
    providerHint: harness.provider === 'custom' ? 'unknown' : harness.provider,
    policyInvokedAt: ['post-merged-resolution'], substitutionAllowed: false,
  });
  if (!harnessDecision.allowed && !harnessDecision.decision.ok && harnessDecision.decision.reason === 'role-luna-harness-forbidden') {
    const decision = harnessDecision.decision;
    const reason = decision.ok ? 'unknown' : `${decision.reason}: ${decision.detail}`;
    throw new FatalRoleConfigError('HARNESS_ROLE_CONFIG_REJECTED', reason);
  }
  onMerged?.(merged);
  return { generator, evaluator, harness, studio };
}
const emittedOverrideNotices = new Set<string>();
export function clearRoleOverrideNoticeCache(): void { emittedOverrideNotices.clear(); }
function emitOverrideNotice(line: string): void {
  if (emittedOverrideNotices.has(line)) return;
  emittedOverrideNotices.add(line);
  console.error(line); // eslint-disable-line no-console -- intentional user-facing config notice
}
function warnIfOpenAiEnvIgnored(_fileConfig: RoleConfigFile | null): void {
  const openaiBase = process.env.OPENAI_BASE_URL;
  if (!openaiBase) return;
  if (firstEnvValue(['LLM_BASE_URL'])) return;
  emitOverrideNotice(
    `[config] OPENAI_BASE_URL detected but ignored — Sinter reads SINTER_LLM_BASE_URL / ` +
    `SINTER_LLM_API_KEY and ~/.sinter/config.json. ` +
    `Set those instead to route the generator.`,
  );
}
const UNPREFIXED_ROLE_ENV_KEYS = [
  'GENERATOR_MODEL', 'GENERATOR_PROVIDER', 'GENERATOR_BASE_URL', 'GENERATOR_API_KEY',
  'EVALUATOR_MODEL', 'EVALUATOR_PROVIDER', 'EVALUATOR_BASE_URL', 'EVALUATOR_API_KEY',
  'HARNESS_MODEL', 'HARNESS_PROVIDER', 'HARNESS_BASE_URL', 'HARNESS_API_KEY',
  'STUDIO_MODEL', 'STUDIO_PROVIDER', 'STUDIO_BASE_URL', 'STUDIO_API_KEY',
] as const;
function warnIfUnprefixedRoleEnvIgnored(): void {
  for (const key of UNPREFIXED_ROLE_ENV_KEYS) {
    if (!process.env[key] || firstEnvValue([key])) continue;
    emitOverrideNotice(
      `[config] ${key} detected but ignored — Sinter reads SINTER_${key} ` +
      `(and ~/.sinter/config.json unless SINTER_CONFIG_PATH overrides it).`,
    );
  }
}
export function resolveThinkingConfig(fileThinking?: ThinkingConfig): ThinkingConfig {
  const fromEnv = firstEnvValue(['LLM_THINKING_EFFORT', 'REASONING_EFFORT', 'LLM_THINKING']);
  if (fromEnv?.value) {
    const v = fromEnv.value.trim().toLowerCase();
    if (v === '0' || v === 'false' || v === 'off' || v === 'none' || v === 'disabled') { return { enabled: false }; }
    const effort = (v === '1' || v === 'true' || v === 'on' ? 'high' : v) as NonNullable<ThinkingConfig['effort']>;
    if (effort === 'low' || effort === 'medium' || effort === 'high' || effort === 'xhigh' || effort === 'max') {
      const budgetTokens = effort === 'max' ? 32_000 : effort === 'xhigh' ? 24_000 : effort === 'high' ? 16_000 : effort === 'medium' ? 8_000 : 4_000;
      return { enabled: true, effort, budgetTokens };
    }
    throw new FatalRoleConfigError('THINKING_EFFORT_INVALID',
      `${fromEnv.name}='${fromEnv.value}' is not a thinking effort; use off|false|0|none|disabled or low|medium|high|xhigh|max`);
  }
  return fileThinking ?? { enabled: false };
}
function firstEnvValue(keys: string[]): { name: string; value: string } | undefined {
  for (const key of keys) {
    const value = env(key);
    if (value) {
      const name = process.env[`SINTER_${key}`] !== undefined ? `SINTER_${key}` : `LIMINAL_${key}`;
      return { name, value };
    }
  }
  return undefined;
}
function resolveRole(
  role: ModelRole, fileConfig: RoleConfigFile | null, projectChangesRoute: boolean, inherit?: ResolvedRoleConfig, inheritedRouteChanged = false, hasProjectKey = false,
): ResolvedRoleConfig {
  const fileRole = fileConfig?.roles?.[role];
  const envMap: Record<ModelRole, { baseUrl: string[]; model: string[] }> = { generator: { baseUrl: ['GENERATOR_BASE_URL', 'LLM_BASE_URL'], model: ['GENERATOR_MODEL', 'LLM_MODEL'], }, evaluator: { baseUrl: ['EVALUATOR_BASE_URL'], model: ['EVALUATOR_MODEL'], }, harness: { baseUrl: ['HARNESS_BASE_URL'], model: ['HARNESS_MODEL'], }, studio: { baseUrl: ['STUDIO_BASE_URL', 'HARNESS_BASE_URL'], model: ['STUDIO_MODEL', 'HARNESS_MODEL'], }, };
  const envSources = envMap[role];
  const envBaseUrl = firstEnvValue(envSources.baseUrl);
  const envModel = firstEnvValue(envSources.model);
  const envProvider = firstEnvValue(role === 'generator' ? ['GENERATOR_PROVIDER', 'LLM_PROVIDER'] : fileRole?.provider ? [] : ['LLM_PROVIDER']);
  if (envBaseUrl && fileRole?.baseUrl) {
    emitOverrideNotice(`[config] role '${role}': env ${envBaseUrl.name} overrides file baseUrl`);
  }
  if (envModel && fileRole?.model) {
    emitOverrideNotice(`[config] role '${role}': env ${envModel.name} overrides file model`);
  }
  if (envBaseUrl && fileRole?.apiKey) {
    emitOverrideNotice(`[config] role '${role}': file apiKey not applied (endpoint from env ${envBaseUrl.name})`);
  }
  const explicitBaseUrl = envBaseUrl?.value || fileRole?.baseUrl;
  const explicitModel = envModel?.value || fileRole?.model;
  const inheritSeatFronted = isSeatFrontedUrl(inherit?.baseUrl);
  const cliproxyHarnessSeat = role === 'harness' && !explicitBaseUrl && inheritSeatFronted;
  const cliproxyEvaluatorSeat = role === 'evaluator' && !explicitBaseUrl && inheritSeatFronted;
  const cliproxyStudioSeat = role === 'studio' && !explicitBaseUrl && inheritSeatFronted;
  const doctrineCliproxySeat = cliproxyHarnessSeat || cliproxyEvaluatorSeat || cliproxyStudioSeat;
  const doctrineSeat = doctrineCliproxySeat;
  const baseUrl = explicitBaseUrl || (doctrineCliproxySeat ? getCodexProxyBaseUrl() : undefined) || inherit?.baseUrl || DEFAULT_BASE_URL;
  const seatModel = cliproxyHarnessSeat
    ? CODEX_PROXY_HARNESS_SEAT.model
    : cliproxyEvaluatorSeat
      ? CODEX_PROXY_EVALUATOR_SEAT.model
      : cliproxyStudioSeat
        ? CODEX_PROXY_GENERATOR_SEAT.model
        : isCodexProxyUrl(baseUrl) && role === 'harness'
          ? CODEX_PROXY_HARNESS_SEAT.model
          : isCodexProxyUrl(baseUrl) && role === 'evaluator'
            ? CODEX_PROXY_EVALUATOR_SEAT.model
            : isCodexProxyUrl(baseUrl)
              ? CODEX_PROXY_GENERATOR_SEAT.model
              : isOllamaCloudUrl(baseUrl) ? CODEX_PROXY_HARNESS_SEAT.model : isKiloGatewayUrl(baseUrl) ? KILO_SEAT_MODELS[role] : undefined;
  const model = explicitModel || seatModel || inherit?.model || DEFAULT_MODEL;
  const resolvedEnvProvider = resolveProviderAlias(envProvider?.value) as ProviderType | undefined;
  if (resolvedEnvProvider && fileRole?.provider && resolvedEnvProvider !== fileRole.provider) {
    emitOverrideNotice(
      `[config] role '${role}': env ${envProvider!.name} overrides file provider ('${fileRole.provider}' → '${resolvedEnvProvider}')`,
    );
  }
  const provider: ProviderType = resolvedEnvProvider || (envBaseUrl ? detectProviderType(baseUrl, model) : undefined) || fileRole?.provider
    || (explicitBaseUrl || doctrineSeat ? detectProviderType(baseUrl, model) : inherit?.provider)
    || detectProviderType(baseUrl, model);
  const failClosedProxySeat = cliproxyHarnessSeat || cliproxyEvaluatorSeat;
  const endpointFromEnv = Boolean(envBaseUrl || resolvedEnvProvider);
  const inheritedEndpointChanged = inheritedRouteChanged && !explicitBaseUrl;
  const allowAmbient = Boolean(envBaseUrl) || (!projectChangesRoute && !inheritedEndpointChanged);
  const studioUsesHarnessEndpoint = role === 'studio' && envBaseUrl !== undefined && !env('STUDIO_BASE_URL');
  const ambientApiKey = allowAmbient
    ? selectRoleApiKeyForEndpoint(role, baseUrl, model, !studioUsesHarnessEndpoint)
      || (isCodexProxyUrl(baseUrl) ? (failClosedProxySeat ? getCodexProxyApiKeyFromEnv() : getCodexProxyApiKey()) : undefined)
    : undefined;
  const inheritedApiKey = explicitBaseUrl || doctrineSeat || projectChangesRoute ? undefined : inherit?.apiKey;
  const fileApiKey = endpointFromEnv || (inheritedEndpointChanged && !hasProjectKey) ? undefined : fileRole?.apiKey;
  const apiKey = fileApiKey || ambientApiKey || inheritedApiKey;
  if (role === 'generator' && isCodexProxyUrl(baseUrl) && !apiKey) {
    throw new FatalRoleConfigError('CODEX_PROXY_API_KEY_REQUIRED', 'set CODEX_PROXY_API_KEY before using the cliproxy generator endpoint',);
  }
  if (CapabilityRegistry.isDecisionModel(model) && !DECISION_SOLO_SEATS.has(role)) {
    throw new FatalRoleConfigError('DECISION_MODEL_AT_WRITING_SEAT',
      `role '${role}' model ${model} is a decision model and cannot write; give the seat a generative model and set ${model} as its decisionHead`);
  }
  const timeoutOverride = envTimeout(role) ?? fileRole?.timeout;
  const timeout = timeoutOverride ?? defaultRoleTimeout(role);
  const decisionHead = resolveDecisionHead(role, fileRole, timeout);
  return {
    provider,
    baseUrl,
    apiKey,
    model,
    ...(decisionHead ? { decisionHead } : {}),
    temperature: fileRole?.temperature ?? DEFAULT_TEMPERATURES[role],
    maxTokens: fileRole?.maxTokens ?? defaultOutputCeiling(model),
    timeout,
    ...(timeoutOverride !== undefined ? { timeoutOverride } : {}),
    thinking: resolveThinkingConfig(fileRole?.thinking),
    streaming: fileRole?.streaming ?? (role === 'harness' || role === 'studio'),
    glmCodingPlanSeat: fileRole?.glmCodingPlanSeat === true,
    minimaxTokenPlanSeat: fileRole?.minimaxTokenPlanSeat === true,
  };
}
export function detectProviderType(baseUrl: string, model?: string): ProviderType { return detectRoleProviderType(baseUrl, model) as ProviderType; }
async function loadConfigFile(): Promise<RoleConfigFile | null> {
  const configPath = resolveUserConfigPath();
  try {
    const content = await readFile(configPath, 'utf-8');
    const parsed: unknown = JSON.parse(content);
    if (!isObj(parsed)) {
      throw new FatalRoleConfigError('USER_CONFIG_INVALID', `${configPath}: Invalid user config structure`);
    }
    return parsed as unknown as RoleConfigFile;
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') { return null; }
    if (error instanceof FatalRoleConfigError) throw error;
    const message = error instanceof Error ? error.message : String(error);
    throw new FatalRoleConfigError('USER_CONFIG_INVALID', `${configPath}: ${message}`);
  }
}
type ProjectRoleConfig = Omit<RoleConfigFile, 'roles'> & { roles: Partial<Record<keyof RoleConfigFile['roles'], Partial<RoleProviderConfig>>>; };
async function loadProjectConfig(projectDir?: string): Promise<ProjectRoleConfig | null> {
  if (!projectDir) { projectDir = process.cwd(); }
  const candidates = ['sinter.json', 'liminal.json', 'atelier.json'];
  for (const filename of candidates) {
    const configPath = join(projectDir, 'config', filename);
    let content: string;
    try {
      content = await readFile(configPath, 'utf-8');
    } catch (err) {
      if ((err as NodeJS.ErrnoException)?.code === 'ENOENT') continue;
      throw new FatalRoleConfigError('PROJECT_CONFIG_UNREADABLE', `${configPath}: ${err instanceof Error ? err.message : String(err)}`);
    }
    let parsed: unknown;
    try {
      parsed = JSON.parse(content);
    } catch (err) {
      throw new FatalRoleConfigError('PROJECT_CONFIG_MALFORMED', `${configPath} is not valid JSON (${err instanceof Error ? err.message : String(err)}); fix or remove it. Older config files are not used as a fallback.`);
    }
    if (!isObj(parsed)) throw new FatalRoleConfigError('PROJECT_CONFIG_MALFORMED', `${configPath} must contain a JSON object`);
    return projectToRoleConfig(parsed as Parameters<typeof projectToRoleConfig>[0]);
  }
  Logger.debug('RoleConfig', `No project role config in config/{${candidates.join(',')}}`);
  return null;
}
interface ProjectConfigLike {
  roles?: Partial<Record<'generator' | 'evaluator' | 'harness' | 'studio' | 'generatorLocal' | 'auditor', RoleProviderConfig>>;
  fallbacks?: RoleConfigFile['fallbacks'];
  capabilities?: RoleConfigFile['capabilities'];
  evolution?: RoleConfigFile['evolution'];
  llm?: { baseUrl?: string; model?: string; apiKey?: string; temperature?: number; maxTokens?: number; timeout?: number; };
  multiModel?: {
    primary?: { baseUrl?: string; model?: string; temperature?: number; maxTokens?: number; timeout?: number; };
    secondary?: { baseUrl?: string; model?: string; temperature?: number; maxTokens?: number; };
  };
}
function isObj(v: unknown): v is Record<string, unknown> { return typeof v === 'object' && v !== null && !Array.isArray(v); }
function projectToRoleConfig(project: ProjectConfigLike): ProjectRoleConfig | null {
  const hasRoleSchema = project.roles !== undefined || project.fallbacks !== undefined || project.capabilities !== undefined || project.evolution !== undefined;
  if (!project.llm && !project.multiModel && !hasRoleSchema) return null;
  if (project.roles !== undefined) {
    if (!isObj(project.roles)) throw new FatalRoleConfigError('PROJECT_CONFIG_MALFORMED', '"roles" must be an object keyed by role name');
    for (const [name, value] of Object.entries(project.roles)) {
      if (!isObj(value)) throw new FatalRoleConfigError('PROJECT_CONFIG_MALFORMED', `roles.${name} must be an object`);
    }
  }
  for (const key of ['fallbacks', 'capabilities', 'evolution'] as const) {
    if (project[key] !== undefined && !isObj(project[key])) throw new FatalRoleConfigError('PROJECT_CONFIG_MALFORMED', `"${key}" must be an object`);
  }
  const trustProjectApiKey = (process.env.SINTER_TRUST_PROJECT_API_KEY ?? process.env.LIMINAL_TRUST_PROJECT_API_KEY) === '1';
  const roles: ProjectRoleConfig['roles'] = {};
  if (project.llm || project.multiModel) {
    const primary = project.multiModel?.primary;
    const baseUrl = project.llm?.baseUrl || primary?.baseUrl;
    const model = project.llm?.model || primary?.model;
    const rawApiKey = project.llm?.apiKey;
    if (rawApiKey !== undefined && !trustProjectApiKey) {
      emitOverrideNotice('[config] project config llm.apiKey ignored (untrusted repo override; set SINTER_TRUST_PROJECT_API_KEY=1 to allow)');
    }
    const apiKey = trustProjectApiKey ? rawApiKey : undefined;
    const temperature = project.llm?.temperature ?? primary?.temperature;
    const maxTokens = project.llm?.maxTokens ?? primary?.maxTokens;
    const timeout = project.llm?.timeout ?? primary?.timeout;
    roles.generator = {
      ...(baseUrl === undefined ? {} : { baseUrl }),
      ...(model === undefined ? {} : { model }),
      ...(apiKey === undefined ? {} : { apiKey }),
      ...(temperature === undefined ? {} : { temperature }),
      ...(maxTokens === undefined ? {} : { maxTokens }),
      ...(timeout === undefined ? {} : { timeout }),
    };
  }
  if (project.multiModel?.secondary) {
    const sec = project.multiModel.secondary;
    roles.harness = {
      ...(sec.baseUrl ? { baseUrl: sec.baseUrl } : {}),
      ...(sec.model ? { model: sec.model } : {}),
      ...(sec.temperature === undefined ? {} : { temperature: sec.temperature }),
      ...(sec.maxTokens === undefined ? {} : { maxTokens: sec.maxTokens }),
    };
  }
  if (project.roles) {
    for (const [name, value] of Object.entries(project.roles)) {
      if (UNSAFE_KEYS.has(name)) continue;
      const sanitized = stripUnsafeDeep(value) as Partial<RoleProviderConfig>;
      if (sanitized.apiKey !== undefined && !trustProjectApiKey) {
        emitOverrideNotice(`[config] project config roles.${name}.apiKey ignored (untrusted repo override; set SINTER_TRUST_PROJECT_API_KEY=1 to allow)`);
        delete sanitized.apiKey;
      }
      const entries = roles as Record<string, Partial<RoleProviderConfig>>;
      entries[name] = mergeRole(entries[name], sanitized);
    }
  }
  const out: ProjectRoleConfig = { roles };
  if (project.fallbacks) out.fallbacks = stripUnsafeDeep(project.fallbacks);
  if (project.capabilities) out.capabilities = stripUnsafeDeep(project.capabilities);
  if (project.evolution) out.evolution = stripUnsafeDeep(project.evolution);
  return out;
}
function roleEndpointChanged(base?: Partial<RoleProviderConfig>, overlay?: Partial<RoleProviderConfig>): boolean { return overlay?.baseUrl !== undefined && overlay.baseUrl !== base?.baseUrl && !sameProviderEndpoint(overlay.baseUrl, base?.baseUrl); }
function roleRouteChanged(base?: Partial<RoleProviderConfig>, overlay?: Partial<RoleProviderConfig>): boolean { return roleEndpointChanged(base, overlay) || (overlay?.provider !== undefined && overlay.provider !== base?.provider); }
function mergeRole(base: Partial<RoleProviderConfig> | undefined, overlay: Partial<RoleProviderConfig>): Partial<RoleProviderConfig> {
  const merged = { ...base };
  if (roleRouteChanged(base, overlay)) delete merged.apiKey;
  if (roleEndpointChanged(base, overlay)) delete merged.provider;
  return { ...merged, ...overlay };
}
function mergeConfigs(base: RoleConfigFile | null, overlay: ProjectRoleConfig | null): RoleConfigFile | null {
  if (!overlay) return base;
  function mergedRole(role: keyof RoleConfigFile['roles']): RoleProviderConfig | undefined {
    const user = base?.roles?.[role];
    const project = overlay?.roles[role];
    if (!project) return user;
    const inherited = role === 'generator' && roleEndpointChanged(user, project) ? { timeout: user?.timeout } : user;
    return { baseUrl: '', model: '', ...mergeRole(inherited, project) };
  }
  return {
    roles: {
      generator: mergedRole('generator') ?? { baseUrl: '', model: '' },
      generatorLocal: mergedRole('generatorLocal'),
      auditor: mergedRole('auditor'),
      evaluator: mergedRole('evaluator'),
      harness: mergedRole('harness'),
      studio: mergedRole('studio'),
    },
    fallbacks: stripUnsafeDeep({ ...base?.fallbacks, ...overlay.fallbacks }),
    capabilities: stripUnsafeDeep({ ...base?.capabilities, ...overlay.capabilities }),
    evolution: stripUnsafeDeep({ ...base?.evolution, ...overlay.evolution }),
  };
}
export async function saveRoleConfig(config: RoleConfigFile, configPath?: string): Promise<void> {
  const target = configPath || resolveUserConfigPath();
  assertProofCannotTouchRealState(target);
  const result = await updateConfig(config as unknown as Record<string, unknown>, target);
  if (result.isErr()) throw result.error;
}
export function getFallbacks(
  role: ModelRole, config: RoleConfigFile | null,
): RoleProviderConfig[] {
  const fallbacks = config?.fallbacks?.[role] || [];
  if (role !== 'harness') return fallbacks;
  for (const [fallbackOrdinal, fallback] of fallbacks.entries()) {
    const decision = evaluateRoleConfig({
      role, sourceLayer: 'fallbacks-harness', phase: 'pre-fallback-transport',
      requestedModelAlias: fallback.model, requestedEffort: fallback.thinking?.effort ?? 'high',
      providerHint: fallback.provider === 'custom' || fallback.provider === undefined ? 'unknown' : fallback.provider,
      fallbackOrdinal, policyInvokedAt: ['pre-fallback-transport'], substitutionAllowed: false,
    });
    if (!decision.allowed && !decision.decision.ok && decision.decision.reason === 'role-luna-harness-forbidden') {
      const rejected = decision.decision;
      const reason = rejected.ok ? 'unknown' : `${rejected.reason}: ${rejected.detail}`;
      throw new Error(`HARNESS_FALLBACK_CONFIG_REJECTED: ${reason}`);
    }
  }
  return fallbacks;
}
