import { Agent } from 'undici';
import { LLMTimeoutError } from './errors.js';
export const UNDICI_LIMIT_MARGIN_MS = 5_000;
export function dispatcherLimits(timeoutMs: number): { headersTimeout: number; bodyTimeout: number } {
  const limit = Math.max(0, timeoutMs) + UNDICI_LIMIT_MARGIN_MS;
  return { headersTimeout: limit, bodyTimeout: limit };
}
const MAX_DISPATCHERS = 32;
const dispatchers = new Map<number, Agent>();
export function dispatcherFor(timeoutMs: number): Agent {
  const existing = dispatchers.get(timeoutMs);
  if (existing) {
    dispatchers.delete(timeoutMs);
    dispatchers.set(timeoutMs, existing);
    return existing;
  }
  const agent = new Agent(dispatcherLimits(timeoutMs));
  dispatchers.set(timeoutMs, agent);
  if (dispatchers.size > MAX_DISPATCHERS) {
    const oldestKey = dispatchers.keys().next().value;
    if (oldestKey !== undefined) {
      const oldest = dispatchers.get(oldestKey);
      dispatchers.delete(oldestKey);
      void oldest?.close().catch(() => {});
    }
  }
  return agent;
}
function timeoutEnvKey(provider: string): string {
  return `LIMINAL_${provider.toUpperCase().replace(/[^A-Z0-9]+/g, '_')}_TIMEOUT_MS`;
}
export function resolveProviderTimeoutMs(provider: string, configuredMs: number): number {
  const override = Number.parseInt(process.env[timeoutEnvKey(provider)] ?? '', 10);
  return Number.isFinite(override) && override > 0 ? override : configuredMs;
}
export function configuredTimeoutError(provider: string, timeoutMs: number): LLMTimeoutError {
  return new LLMTimeoutError(
    provider,
    `request timeout of ${timeoutMs}ms exceeded (ProviderConfig.timeout; raise the role's LIMINAL_*_TIMEOUT or ${timeoutEnvKey(provider)})`,
  );
}
const UNDICI_LIMIT_NAMES: Record<string, string> = { UND_ERR_HEADERS_TIMEOUT: 'headersTimeout', UND_ERR_BODY_TIMEOUT: 'bodyTimeout', UND_ERR_CONNECT_TIMEOUT: 'connectTimeout', };
export function describeUndiciTimeout(
  error: unknown, provider: string, timeoutMs: number,
): LLMTimeoutError | undefined {
  const code = (error as { cause?: { code?: unknown } } | undefined)?.cause?.code;
  if (typeof code !== 'string' || !Object.hasOwn(UNDICI_LIMIT_NAMES, code)) return undefined;
  const limit = UNDICI_LIMIT_NAMES[code];
  const value = limit === 'connectTimeout' ? 10_000 : dispatcherLimits(timeoutMs)[limit as 'headersTimeout' | 'bodyTimeout'];
  return new LLMTimeoutError(provider, `undici ${limit} of ${value}ms exceeded (${code})`);
}
