import fs from 'fs/promises';
import path from 'path';
import os from 'os';
import { env } from '../utils/env.js';
import { Logger } from '../utils/Logger.js';
import { SERVICE_DEFAULTS } from '../constants/index.js';
import { PROVIDER_DEFAULTS, firstUsableApiKey, isPlaceholderApiKey, isRuntimeProviderKey, PROVIDER_IDS, resolveProviderAlias, sameProviderEndpoint, selectRuntimeApiKey, type RuntimeProviderKey, } from './ProviderRuntime.js';
import { FatalRoleConfigError, loadRoleConfig } from './RoleConfig.js';
import type { ModelRole, ResolvedRoleConfig, RoleProviderConfig } from './RoleConfig.js';
import { Result, ok, err as reject } from 'neverthrow';
import { PersistenceError } from '../errors/PersistenceError.js';
import { writeFileAtomic } from '../utils/atomicWrite.js';
import { withFileLock } from '../utils/fileLock.js';
import { migrateConfigHome } from './migrateConfigHome.js';
import type { HauteAtelierPolarityPref, HauteAtelierSystemId } from './HauteAtelierThemes.js';
export type RoutingMode = 'cascade' | 'speculative' | 'ensemble' | 'specialized' | 'thompson';
export interface UserConfig {
  defaultProvider: string;
  providers: { [key: string]: { baseUrl?: string; model?: string; apiKey?: string; }; };
  roles?: Partial<Record<ModelRole, RoleProviderConfig>>;
  loop?: { maxIterations?: number; timeoutMinutes?: number; };
  creative?: { minQualityScore?: number; };
  galleryPath?: string;
  theme?: { system?: HauteAtelierSystemId; polarity?: HauteAtelierPolarityPref; };
}
export interface ProjectConfig {
  name?: string;
  version?: string;
  loop?: { maxIterations?: number; timeoutMinutes?: number; completionPromise?: string; };
  llm?: { provider?: string; apiKey?: string; baseUrl?: string; model?: string; temperature?: number; maxTokens?: number; timeout?: number; localFallback?: boolean; };
  multiModel?: {
    primary?: { provider?: string; baseUrl?: string; model?: string; temperature?: number; maxTokens?: number; timeout?: number; };
    secondary?: { provider?: string; baseUrl?: string; model?: string; temperature?: number; maxTokens?: number; };
    routing?: { mode?: RoutingMode; confidenceThreshold?: number; primaryConcurrency?: number; secondaryConcurrency?: number; };
  };
  creative?: { defaultFramework?: string; evaluationCriteria?: string[]; minQualityScore?: number; };
  gallery?: { autoSave?: boolean; maxHistoryPerProject?: number; };
  renderer?: { port?: number; screenshotOnIteration?: boolean; };
  swarm?: { ollamaHost?: string; maxRounds?: number; mode?: 'competitive' | 'hybrid' | 'ring' | 'mesh'; streamDir?: string; calibrationLedgerPath?: string; };
  scavenger?: { scanPaths?: string[]; outputDir?: string; autoRegister?: boolean; };
  compost?: {
    heapDir?: string;
    maxHeapSizeBytes?: number;
    digestDir?: string;
    seedDir?: string;
    digestSchedule?: 'manual' | 'daily' | 'weekly';
    soupEnabled?: boolean;
    soupPopulationSize?: number;
    soupMaxStepsPerCycle?: number;
    seedPromotionThreshold?: number;
    nuggetRetentionDays?: number;
  };
  collab?: { mode?: 'swarm' | 'phases' | 'simple'; maxRounds?: number; convergenceThreshold?: number; domain?: string; };
  evolution?: { useMapElites?: boolean; mapElitesDims?: [number, number]; useAestheticModel?: boolean; stagnationThreshold?: number; useArchiveLearning?: boolean; };
  intuition?: { enabled?: boolean; minPrototypeExamples?: number; prototypeWeight?: number; noveltyWeight?: number; thompsonWeight?: number; successThreshold?: number; };
  mode?: { defaultMode?: 'ask' | 'make' | 'remix' | 'improve'; defaultAutonomy?: 'assist' | 'co-create' | 'autopilot'; defaultProfile?: 'creative' | 'engineering' | 'hybrid'; };
}
export interface EffectiveConfig { provider?: RuntimeProviderKey | 'hybrid'; baseUrl?: string; model: string; apiKey?: string; }
export interface ModelConfig { baseUrl?: string; model: string; apiKey?: string; temperature?: number; maxTokens?: number; }
function isValidProjectConfig(value: unknown): value is ProjectConfig {
  if (typeof value !== 'object' || value === null) return false;
  if (Array.isArray(value)) return false;
  return true;
}
function isValidUserConfig(value: unknown): value is UserConfig {
  if (typeof value !== 'object' || value === null) return false;
  if (Array.isArray(value)) return false;
  const obj = value as Record<string, unknown>;
  if (obj.providers !== undefined) {
    if (typeof obj.providers !== 'object' || obj.providers === null || Array.isArray(obj.providers)) return false;
  }
  if (obj.defaultProvider !== undefined && typeof obj.defaultProvider !== 'string') { return false; }
  return true;
}
export interface MultiModelConfig {
  primary: ModelConfig;
  secondary?: ModelConfig;
  routing: { mode: RoutingMode; confidenceThreshold?: number; primaryConcurrency?: number; secondaryConcurrency?: number; };
}
const LIMINAL_CONFIG_DIR = '.sinter';
export function resolveDefaultConfigPath(): string {
  const override = (process.env.SINTER_CONFIG_PATH ?? process.env.LIMINAL_CONFIG_PATH)?.trim();
  return override || path.join(os.homedir(), LIMINAL_CONFIG_DIR, 'config.json');
}
const PROJECT_CONFIG_FILENAME = 'sinter.json';
const LEGACY_PROJECT_CONFIG_FILENAMES = ['liminal.json', 'atelier.json'] as const;
function migrateLegacyConfig(): void {
  const outcome = migrateConfigHome(os.homedir(), []);
  if (outcome === 'moved' || outcome === 'copied') {
    Logger.info('ConfigLoader', `Migrated the old config home to ~/${LIMINAL_CONFIG_DIR} (${outcome})`);
  } else if (outcome === 'failed') {
    Logger.warn('ConfigLoader', `Could not move the old config home to ~/${LIMINAL_CONFIG_DIR}; it was left in place`);
  }
}
export async function loadProjectConfig(configDirOrPath?: string): Promise<Result<ProjectConfig, PersistenceError>> {
  let projectConfigPath: string;
  if (!configDirOrPath) { projectConfigPath = path.join(process.cwd(), 'config', PROJECT_CONFIG_FILENAME); } else {
    const stat = await fs.stat(configDirOrPath).catch(() => null);
    if (stat?.isDirectory()) { projectConfigPath = path.join(configDirOrPath, 'config', PROJECT_CONFIG_FILENAME); } else { projectConfigPath = configDirOrPath; }
  }
  try {
    const content = await fs.readFile(projectConfigPath, 'utf-8');
    const parsed: unknown = JSON.parse(content);
    if (!isValidProjectConfig(parsed)) {
      Logger.warn('ConfigLoader', `Invalid project config structure at ${projectConfigPath}`);
      return reject(new PersistenceError('Invalid project config structure', { retryable: false }));
    }
    return ok(parsed);
  } catch (readError) {
    if (!isEnoent(readError)) {
      Logger.warn('ConfigLoader', `Failed to load project config ${projectConfigPath}:`, readError);
      return reject(new PersistenceError('Failed to load project config', { cause: readError instanceof Error ? readError : new Error(String(readError)), retryable: false, }));
    }
    let lastError: unknown = readError;
    if (path.basename(projectConfigPath) === PROJECT_CONFIG_FILENAME) {
      for (const legacyName of LEGACY_PROJECT_CONFIG_FILENAMES) {
        const legacyPath = path.join(path.dirname(projectConfigPath), legacyName);
        if (legacyPath === projectConfigPath) continue;
        try {
          const content = await fs.readFile(legacyPath, 'utf-8');
          const parsed: unknown = JSON.parse(content);
          if (!isValidProjectConfig(parsed)) {
            Logger.warn('ConfigLoader', `Invalid legacy project config structure at ${legacyPath}`);
            return reject(new PersistenceError('Invalid legacy project config structure', { retryable: false }));
          }
          return ok(parsed);
        } catch (error) {
          if (!isEnoent(error)) {
            Logger.warn('ConfigLoader', `Failed to load legacy config ${legacyPath}:`, error);
            return reject(new PersistenceError('Failed to load project config', { cause: error instanceof Error ? error : new Error(String(error)), retryable: false, }));
          }
          lastError = error;
        }
      }
    }
    Logger.debug('ConfigLoader', `No project config found at ${projectConfigPath} or legacy names — using defaults`);
    return reject(new PersistenceError('Failed to load project config', { cause: lastError instanceof Error ? lastError : new Error(String(lastError)), retryable: false, context: { reason: 'missing-project-config' }, }));
  }
}
function isEnoent(error: unknown): boolean { return (error as NodeJS.ErrnoException)?.code === 'ENOENT' || (error instanceof Error && error.message.includes('ENOENT')); }
export async function loadConfig(configPath: string = resolveDefaultConfigPath()): Promise<Result<UserConfig, PersistenceError>> {
  migrateLegacyConfig();
  try {
    const content = await fs.readFile(configPath, 'utf-8');
    const parsed: unknown = JSON.parse(content);
    if (!isValidUserConfig(parsed)) { return reject(new PersistenceError('Invalid user config structure', { retryable: false })); }
    return ok(parsed);
  } catch (error) {
    if ((error as NodeJS.ErrnoException)?.code === 'ENOENT') {
      Logger.debug('ConfigLoader', `No config file at ${configPath} — using env vars / defaults`);
    } else {
      Logger.warn('ConfigLoader', `Failed to load config ${configPath}:`, error);
    }
    return reject(new PersistenceError('Failed to load config', { cause: error instanceof Error ? error : new Error(String(error)), retryable: false, }));
  }
}
export async function saveConfig(config: UserConfig, configPath: string = resolveDefaultConfigPath()): Promise<void> {
  const result = await updateConfig(config as unknown as Partial<UserConfig> & Record<string, unknown>, configPath);
  if (result.isErr()) throw result.error;
}
const UNSAFE_CONFIG_KEYS = new Set(['__proto__', 'constructor', 'prototype']);
function isPlainObject(value: unknown): value is Record<string, unknown> {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return false;
  const proto = Object.getPrototypeOf(value);
  return proto === Object.prototype || proto === null;
}
function deepMergeConfig(base: Record<string, unknown>, update: Record<string, unknown>): Record<string, unknown> {
  const merged: Record<string, unknown> = {};
  for (const key of Object.keys(base)) {
    if (UNSAFE_CONFIG_KEYS.has(key)) continue;
    merged[key] = base[key];
  }
  for (const key of Object.keys(update)) {
    if (UNSAFE_CONFIG_KEYS.has(key)) continue;
    const incoming = update[key];
    const existing = merged[key];
    if (isPlainObject(incoming)) { merged[key] = deepMergeConfig(isPlainObject(existing) ? existing : {}, incoming); } else { merged[key] = incoming; }
  }
  return merged;
}
export async function updateConfig(
  update: Partial<UserConfig> & Record<string, unknown>, configPath: string = resolveDefaultConfigPath(),
): Promise<Result<UserConfig, PersistenceError>> {
  if (!isPlainObject(update)) { return reject(new PersistenceError('Invalid config update: expected a plain object', { retryable: false })); }
  migrateLegacyConfig();
  await fs.mkdir(path.dirname(configPath), { recursive: true });
  return withFileLock(`${configPath}.lock`, async (): Promise<Result<UserConfig, PersistenceError>> => {
    let current: Record<string, unknown> = {};
    try {
      const content = await fs.readFile(configPath, 'utf-8');
      const parsed: unknown = JSON.parse(content);
      if (!isPlainObject(parsed)) { return reject(new PersistenceError('Invalid user config structure', { retryable: false })); }
      current = parsed;
    } catch (error) {
      if ((error as NodeJS.ErrnoException)?.code !== 'ENOENT') {
        Logger.warn('ConfigLoader', `Refusing to update config ${configPath}: existing file could not be read`);
        return reject(new PersistenceError('Failed to load config for update', { cause: error instanceof Error ? error : new Error(String(error)), retryable: false, }));
      }
      // ENOENT: first run — merge onto an empty config.
    }
    const merged = deepMergeConfig(current, update);
    if (!isValidUserConfig(merged)) { return reject(new PersistenceError('Invalid config update: merged config fails validation', { retryable: false })); }
    await fs.mkdir(path.dirname(configPath), { recursive: true });
    await writeFileAtomic(configPath, JSON.stringify(merged, null, 2), { mode: 0o600 });
    return ok(merged as UserConfig);
  });
}
export async function getEffectiveConfig(configPath?: string, projectConfigPath?: string): Promise<EffectiveConfig> {
  const userConfigPath = configPath ?? resolveDefaultConfigPath();
  const fileConfigResult = configPath ? await loadConfig(configPath) : await loadConfig();
  const fileConfig = fileConfigResult.match(
    (config) => config,
    (error) => {
      Logger.debug('ConfigLoader', `Config load failed, using defaults: ${error.message}`);
      const cause: unknown = error.cause;
      if ((cause as NodeJS.ErrnoException | undefined)?.code !== 'ENOENT' && !env('LLM_PROVIDER')) {
        const detail = cause instanceof Error ? cause.message : cause === undefined ? error.message : String(cause);
        throw new FatalRoleConfigError('USER_CONFIG_INVALID', `${userConfigPath}: ${detail}`);
      }
      return null;
    },
  );
  const projectConfigResult = projectConfigPath ? await loadProjectConfig(projectConfigPath) : null;
  const projectConfig = projectConfigResult?.match(
    (config) => config,
    (error) => {
      if (error.context?.reason === 'missing-project-config') {
        Logger.debug('ConfigLoader', `Project config load skipped: ${error.message}`);
      } else {
        Logger.warn('ConfigLoader', `Project config load failed: ${error.message}`);
      }
      return null;
    },
  ) ?? null;
  const projectProvider = projectConfig?.llm?.provider;
  const fileProviderName = fileConfig?.defaultProvider;
  const rawFileProviderConfig = fileProviderName ? fileConfig?.providers?.[fileProviderName] || {} : {};
  const usableFileProviderName = fileProviderName && !isPlaceholderProviderConfig(fileProviderName, rawFileProviderConfig) ? fileProviderName : undefined;
  const keyedProvider = providerFromAvailableApiKey();
  const rawProviderName = env('LLM_PROVIDER') || projectProvider || usableFileProviderName || keyedProvider || 'lmstudio';
  const provider = effectiveProviderName(rawProviderName, fileConfig?.providers);
  const runtimeProvider = runtimeProviderForEffective(provider);
  const hasProviderSignal = Boolean(env('LLM_PROVIDER') || projectProvider || usableFileProviderName || keyedProvider);
  const providersMap = fileConfig?.providers;
  const rawFileProviderConfigForProvider = (
    (providersMap && Object.hasOwn(providersMap, rawProviderName) ? providersMap[rawProviderName] : undefined)
    || (providersMap && Object.hasOwn(providersMap, provider) ? providersMap[provider] : undefined)
    || {}
  );
  const fileProviderConfig = isPlaceholderProviderConfig(rawProviderName, rawFileProviderConfigForProvider) ? {} : rawFileProviderConfigForProvider;
  const projectLlm = projectConfig?.llm || {};
  const runtimeDefaults = runtimeProvider && hasProviderSignal ? PROVIDER_DEFAULTS[runtimeProvider] : undefined;
  const envBaseUrl = env('LLM_BASE_URL');
  const fileBaseUrl = fileProviderConfig.baseUrl || runtimeDefaults?.baseUrl;
  const projectBaseUrl = projectLlm.baseUrl ?? fileBaseUrl;
  const baseUrl = envBaseUrl || projectBaseUrl || runtimeDefaults?.baseUrl;
  const model = env('LLM_MODEL') || projectLlm.model || fileProviderConfig.model || runtimeDefaults?.model || SERVICE_DEFAULTS.DEFAULT_MODEL;
  const matchesSavedRoute = baseUrl === fileBaseUrl || sameProviderEndpoint(baseUrl, fileBaseUrl);
  const projectChangesRoute = (projectLlm.baseUrl !== undefined && !matchesSavedRoute) || Boolean(projectProvider && projectProvider !== usableFileProviderName);
  const projectKey = !envBaseUrl || sameProviderEndpoint(envBaseUrl, projectLlm.baseUrl) ? projectLlm.apiKey : undefined;
  const configuredApiKey = firstUsableApiKey(projectKey, matchesSavedRoute ? fileProviderConfig.apiKey : undefined);
  if (projectChangesRoute && !envBaseUrl) return { provider, baseUrl, model, apiKey: configuredApiKey };
  const apiKey = selectRuntimeApiKey({ provider: runtimeProvider, baseUrl: baseUrl ?? '', model, configuredApiKey, genericFallbackKeys: ['LLM_API_KEY'], genericFirst: true, });
  return { provider, baseUrl, model, apiKey };
}
const KEYLESS_PROVIDER_NAMES: Record<string, 'lmstudio'> = { inception: 'lmstudio', google: 'lmstudio' };
function effectiveProviderName(
  providerName: string, definedProviders: Record<string, unknown> | undefined,
): NonNullable<EffectiveConfig['provider']> {
  if (providerName === 'hybrid') return 'hybrid';
  const keyless = KEYLESS_PROVIDER_NAMES[providerName];
  if (keyless) return keyless;
  const resolved = resolveProviderAlias(providerName);
  if (resolved) return resolved;
  if (definedProviders && Object.hasOwn(definedProviders, providerName)) return 'lmstudio';
  throw new FatalRoleConfigError(
    'PROVIDER_UNKNOWN',
    `unknown LLM provider "${providerName}"; valid providers: ${[...PROVIDER_IDS, 'hybrid', ...Object.keys(KEYLESS_PROVIDER_NAMES)].join(', ')} (or define it under providers)`,
  );
}
function runtimeProviderForEffective(provider: NonNullable<EffectiveConfig['provider']>): RuntimeProviderKey | undefined {
  if (provider === 'hybrid') return undefined;
  return isRuntimeProviderKey(provider) ? provider : undefined;
}
function providerFromAvailableApiKey(): string | undefined {
  const keyedProviders: RuntimeProviderKey[] = ['anthropic', 'minimax', 'glm', 'moonshot', 'kimi', 'openrouter', 'openai', 'kilo'];
  return keyedProviders.find((provider) => selectRuntimeApiKey({ provider, baseUrl: PROVIDER_DEFAULTS[provider].baseUrl, model: PROVIDER_DEFAULTS[provider].model, genericFallbackKeys: [], }));
}
function isPlaceholderProviderConfig(
  providerName: string, config: { baseUrl?: string; model?: string; apiKey?: string },
): boolean {
  const baseUrl = config.baseUrl?.toLowerCase() ?? '';
  return providerName === 'test-provider'
    || baseUrl === 'https://api.test.com/v1'
    || baseUrl.includes('api.test.com')
    || (config.apiKey !== undefined && isPlaceholderApiKey(config.apiKey));
}
export async function getEffectiveRoleConfig(
  projectDir?: string,
): Promise<Record<ModelRole, ResolvedRoleConfig>> { return loadRoleConfig(projectDir); }
