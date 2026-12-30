import type { LLMConfig } from '../llm/LLMClient.js';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import {
  PROVIDER_DEFAULTS,
  PROVIDER_ORDER,
  apiKeyEnvNamesForProvider,
  detectRuntimeProviderFromUrl,
  firstUsableApiKey,
  providerRequiresApiKey,
  resolveProviderAlias,
  resolveProviderRuntime,
  selectRuntimeApiKey,
  selectScopedEnvApiKey,
  type RuntimeProviderKey,
} from '../config/ProviderRuntime.js';
import { defaultOutputCeiling } from '../llm/CapabilityRegistry.js';
let _cachedDefault: string | null = null;
type ProviderFileConfig = Record<string, { apiKey?: string; baseUrl?: string; model?: string }>;
let _cachedConfig: ProviderFileConfig | null = null;
let _configLoaded = false;
let _loadedPath: string | null = null;
function resolveConfigFilePath(): string {
  const override = (process.env.SINTER_CONFIG_PATH ?? process.env.LIMINAL_CONFIG_PATH)?.trim();
  return override || path.join(os.homedir(), '.sinter', 'config.json');
}
function loadConfigFile(): ProviderFileConfig | null {
  const configPath = resolveConfigFilePath();
  if (_configLoaded && _loadedPath === configPath) return _cachedConfig;
  _cachedConfig = null;
  _cachedDefault = null;
  try {
    const raw = fs.readFileSync(configPath, 'utf-8');
    const parsed = JSON.parse(raw);
    _cachedConfig = parsed.providers || null;
    _cachedDefault = parsed.defaultProvider || null;
  } catch { _cachedConfig = null; }
  _configLoaded = true;
  _loadedPath = configPath;
  return _cachedConfig;
}
export function _resetConfigCache(): void {
  _cachedDefault = null;
  _cachedConfig = null;
  _configLoaded = false;
  _loadedPath = null;
}
function getDefaultProviderFromConfig(): string | null {
  loadConfigFile();
  return _cachedDefault;
}
export type ProviderType = RuntimeProviderKey;
export interface ProviderConfig extends LLMConfig { provider: ProviderType; name: string; description?: string; }
export const PROVIDER_TEMPLATES: Record<ProviderType, Omit<ProviderConfig, 'apiKey'>> = Object.fromEntries(
  PROVIDER_ORDER.map((provider) => {
    const runtime = PROVIDER_DEFAULTS[provider];
    return [provider, {
      provider,
      name: runtime.label,
      description: runtime.description,
      baseUrl: runtime.baseUrl,
      model: runtime.model,
      apiStyle: runtime.apiStyle,
      temperature: runtime.temperature,
      maxTokens: runtime.maxTokens,
    } satisfies Omit<ProviderConfig, 'apiKey'>];
  }),
) as Record<ProviderType, Omit<ProviderConfig, 'apiKey'>>;
function getProviderConfigInternal(
  provider: ProviderType, options: { respectGenericEnvOverrides?: boolean } = {},
): ProviderConfig | null {
  const { respectGenericEnvOverrides = true } = options;
  const template = PROVIDER_TEMPLATES[provider];
  const fileProviders = loadConfigFile();
  const fileProvider = fileProviders?.[provider];
  const configuredBaseUrl = (respectGenericEnvOverrides ? process.env.LIMINAL_LLM_BASE_URL : undefined) || fileProvider?.baseUrl;
  const model = (respectGenericEnvOverrides ? process.env.LIMINAL_LLM_MODEL : undefined) || fileProvider?.model;
  const runtime = resolveProviderRuntime({ provider, configuredBaseUrl, model, configuredApiKey: fileProvider?.apiKey, });
  const apiKey = selectRuntimeApiKey({ provider, baseUrl: runtime.baseUrl, model: runtime.model, configuredApiKey: fileProvider?.apiKey, genericFirst: provider === 'custom', });
  return { ...template, baseUrl: runtime.baseUrl, model: runtime.model, apiKey, apiStyle: runtime.apiStyle, temperature: runtime.temperature, maxTokens: runtime.maxTokens, };
}
export function getProviderConfig(provider: ProviderType): ProviderConfig | null { return getProviderConfigInternal(provider); }
export function detectProviderFromUrl(baseUrl: string): ProviderType { return detectRuntimeProviderFromUrl(baseUrl); }
export type ActiveProviderSource = | 'env-base-url' | 'env-provider' | 'config-file' | 'api-key-probe' | 'default';
export interface ResolvedActiveProvider { provider: ProviderType; source: ActiveProviderSource; }
export function resolveActiveProvider(): ResolvedActiveProvider {
  const baseUrl = process.env.LIMINAL_LLM_BASE_URL;
  if (baseUrl) { return { provider: detectProviderFromUrl(baseUrl), source: 'env-base-url' }; }
  const explicitProvider = resolveProviderAlias(process.env.LIMINAL_LLM_PROVIDER);
  if (explicitProvider) return { provider: explicitProvider, source: 'env-provider' };
  const fileDefault = resolveProviderAlias(getDefaultProviderFromConfig() ?? undefined);
  if (fileDefault) return { provider: fileDefault, source: 'config-file' };
  const keyedProviders: ProviderType[] = ['minimax', 'glm', 'moonshot', 'kimi', 'openrouter', 'openai'];
  for (const provider of keyedProviders) {
    const apiKey = firstUsableApiKey(...apiKeyEnvNamesForProvider(provider).map((key) => process.env[key]));
    if (apiKey) return { provider, source: 'api-key-probe' };
  }
  return { provider: 'ollama', source: 'default' };
}
export function getActiveProvider(): ProviderType { return resolveActiveProvider().provider; }
export function isProviderConfigured(provider: ProviderType): boolean {
  const config = getProviderConfig(provider);
  if (!config) return false;
  if (!providerRequiresApiKey(provider)) return true;
  return !!config.apiKey;
}
export function listConfiguredProviders(): ProviderType[] { return (Object.keys(PROVIDER_TEMPLATES) as ProviderType[]).filter(isProviderConfigured); }
export function getActiveProviderConfig(): LLMConfig | null {
  const provider = getActiveProvider();
  const config = getProviderConfig(provider);
  if (!config) return null;
  const { provider: _, name: _name, description: _description, ...llmConfig } = config;
  return llmConfig;
}
export interface HarnessLLMConfig { temperature: number; maxTokens: number; timeoutMs: number; maxRetries: number; contextWindow: number; }
const HARNESS_DEFAULTS = {
  temperature: 0.2,      // Low temp for precise code fixes
  maxTokens: 16384,      // Generous budget for complex code fixes
  timeoutMs: 120000,     // 2 minute timeout (cloud providers can be slow)
  maxRetries: 3,         // Retry failed requests
  contextWindow: 32768,  // Generous context for large files
} as const;
function finiteOverride(raw: string | undefined, fallback: number, integer = false): number {
  if (!raw?.trim()) return fallback;
  const value = Number(raw);
  if (!Number.isFinite(value)) return fallback;
  return integer ? Math.trunc(value) : value;
}
function requireHarnessKey(provider: ProviderType, apiKey?: string): void {
  if (providerRequiresApiKey(provider) && !apiKey) {
    throw new Error(`Harness provider ${provider} requires a usable API key for the selected seat.`);
  }
}
export function getHarnessLLMConfig(): HarnessLLMConfig {
  return {
    temperature: finiteOverride(process.env.LIMINAL_HARNESS_TEMPERATURE, HARNESS_DEFAULTS.temperature),
    maxTokens: finiteOverride(process.env.LIMINAL_HARNESS_MAX_TOKENS, HARNESS_DEFAULTS.maxTokens, true),
    timeoutMs: finiteOverride(process.env.LIMINAL_HARNESS_TIMEOUT, HARNESS_DEFAULTS.timeoutMs, true),
    maxRetries: finiteOverride(process.env.LIMINAL_HARNESS_MAX_RETRIES, HARNESS_DEFAULTS.maxRetries, true),
    contextWindow: finiteOverride(process.env.LIMINAL_HARNESS_CONTEXT_WINDOW, HARNESS_DEFAULTS.contextWindow, true),
  };
}
export function getHarnessProviderConfig(): LLMConfig | null {
  const harnessBaseUrl = process.env.LIMINAL_HARNESS_BASE_URL;
  const harnessModel = process.env.LIMINAL_HARNESS_MODEL;
  const harnessTemp = process.env.LIMINAL_HARNESS_TEMPERATURE;
  const harnessMaxTokens = process.env.LIMINAL_HARNESS_MAX_TOKENS;
  if (harnessBaseUrl && harnessModel) {
    const provider = detectProviderFromUrl(harnessBaseUrl);
    const runtime = resolveProviderRuntime({ provider, configuredBaseUrl: harnessBaseUrl, model: harnessModel, configuredApiKey: selectScopedEnvApiKey(process.env, 'HARNESS_API_KEY', harnessBaseUrl), });
    if (provider !== 'custom') requireHarnessKey(provider, runtime.apiKey);
    return {
      baseUrl: runtime.baseUrl,
      model: runtime.model,
      apiKey: runtime.apiKey ?? '',
      temperature: finiteOverride(harnessTemp, HARNESS_DEFAULTS.temperature),
      maxTokens: finiteOverride(harnessMaxTokens, defaultOutputCeiling(runtime.model), true),
      apiStyle: runtime.apiStyle,
    };
  }
  const activeProvider = getActiveProvider();
  const explicitlySelected = !!process.env.LIMINAL_LLM_BASE_URL || !!resolveProviderAlias(process.env.LIMINAL_LLM_PROVIDER)
    || !!resolveProviderAlias(getDefaultProviderFromConfig() ?? undefined);
  const selectedProvider = activeProvider === 'openrouter' && !explicitlySelected ? 'lmstudio' : activeProvider;
  const baseConfig = selectedProvider === activeProvider
    ? getActiveProviderConfig()
    : getProviderConfigInternal(selectedProvider, { respectGenericEnvOverrides: false });
  if (!baseConfig) return null;
  requireHarnessKey(selectedProvider, baseConfig.apiKey);
  const harnessConfig = getHarnessLLMConfig();
  return { ...baseConfig, temperature: harnessConfig.temperature, maxTokens: harnessConfig.maxTokens, };
}
