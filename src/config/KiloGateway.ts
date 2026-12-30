import type { ModelRole, RoleProviderConfig } from './RoleConfig.js';
export const KILO_GATEWAY_BASE_URL = 'https://api.kilo.ai/api/gateway';
export const DEFAULT_CODEX_PROXY_BASE_URL = 'http://localhost:8317/v1';
export function isKiloGatewayUrl(baseUrl: string | undefined): boolean { return typeof baseUrl === 'string' && baseUrl.toLowerCase().includes('kilo.ai'); }
export function isOllamaCloudUrl(baseUrl: string | undefined): boolean { return typeof baseUrl === 'string' && baseUrl.toLowerCase().includes('ollama.com'); }
export function getCodexProxyBaseUrl(): string {
  return (
    process.env.CODEX_PROXY_BASE_URL?.trim() || process.env.SINTER_CODEX_PROXY_BASE_URL?.trim() || process.env.LIMINAL_CODEX_PROXY_BASE_URL?.trim()
    || DEFAULT_CODEX_PROXY_BASE_URL
  );
}
export function getCodexProxyApiKey(): string | undefined { return getCodexProxyApiKeyFromEnv(); }
export function getCodexProxyApiKeyFromEnv(): string | undefined {
  return (
    process.env.CODEX_PROXY_API_KEY?.trim() || process.env.SINTER_CODEX_PROXY_API_KEY?.trim() || process.env.LIMINAL_CODEX_PROXY_API_KEY?.trim()
    || undefined
  );
}
export function isCodexProxyUrl(baseUrl: string | undefined): boolean {
  if (typeof baseUrl !== 'string' || !baseUrl.trim()) return false;
  const normalize = (value: string): string | null => {
    try {
      const parsed = new URL(value);
      if (parsed.username || parsed.password || parsed.search || parsed.hash) return null;
      const path = parsed.pathname.replace(/\/+$/, '') || '/';
      return `${parsed.protocol}//${parsed.host}${path}`.toLowerCase();
    } catch { return null; }
  };
  const candidate = normalize(baseUrl);
  if (!candidate) return false;
  const configured = normalize(getCodexProxyBaseUrl());
  if (configured && candidate === configured) return true;
  return candidate === 'http://localhost:8317/v1'
    || candidate === 'http://127.0.0.1:8317/v1';
}
export function isSeatFrontedUrl(baseUrl: string | undefined): boolean { return isKiloGatewayUrl(baseUrl) || isCodexProxyUrl(baseUrl); }
export const KILO_SEAT_MODELS: Partial<Record<ModelRole, string>> = { harness: 'anthropic/claude-opus-5', generator: 'anthropic/claude-opus-5', evaluator: 'google/gemini-3.5-flash', };
export const CODEX_PROXY_HARNESS_SEAT = { model: 'kimi-k3', } as const;
export const CODEX_PROXY_GENERATOR_SEAT = { model: 'gemini-3.6-flash-high', } as const;
export const CODEX_PROXY_EVALUATOR_SEAT = { model: 'gemini-3.1-pro-low', } as const;
export const CODEX_PROXY_FALLBACK_SEAT = { model: 'gpt-5.6-luna', } as const;
export const MINIMAX_REPAIR_LANE = {
  baseUrl: 'https://api.minimax.io/anthropic',
  model: 'MiniMax-M3',
} as const;
export const KILO_SEAT_FALLBACKS: Partial<Record<ModelRole, RoleProviderConfig[]>> = {
  generator: [{ baseUrl: DEFAULT_CODEX_PROXY_BASE_URL, model: CODEX_PROXY_FALLBACK_SEAT.model },],
  evaluator: [{ baseUrl: DEFAULT_CODEX_PROXY_BASE_URL, model: CODEX_PROXY_FALLBACK_SEAT.model },],
};
