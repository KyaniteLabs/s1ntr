export interface LLMErrorDetails { model?: string; endpoint?: string; statusText?: string; responseBody?: string; }
const ERROR_BODY_LIMIT = 1200;
export function sanitizeLLMErrorBody(body: string, maxLength = ERROR_BODY_LIMIT): string {
  return body
    .replace(/(bearer\s+)[a-z0-9._~+/=-]+/gi, '$1[REDACTED]')
    .replace(/("(?:api[_-]?key|authorization|token|secret)"\s*:\s*")[^"]+/gi, '$1[REDACTED]')
    .slice(0, maxLength);
}
export function sanitizeLLMEndpoint(endpoint: string): string {
  return endpoint.replace(/([?&](?:key|api[_-]?key|token|secret)=)[^&\s,;'"<>)]+/gi, '$1[REDACTED]');
}
export class LLMError extends Error {
  public readonly model?: string;
  public readonly endpoint?: string;
  public readonly statusText?: string;
  public readonly responseBody?: string;
  constructor(
    message: string, public readonly provider: string, public readonly statusCode?: number, public readonly retryable: boolean = false, details: LLMErrorDetails = {},
  ) {
    super(message);
    this.name = 'LLMError';
    this.model = details.model;
    this.endpoint = details.endpoint;
    this.statusText = details.statusText;
    this.responseBody = details.responseBody;
  }
}
const TRANSIENT_NETWORK_ERROR_PATTERNS = [
  'econnreset',        // connection reset mid-stream (live peer, transient)
  'socket hang up',    // peer closed keep-alive between requests (transient)
  'etimedout',         // network-level timeout (transient under load)
];
const HARD_CONNECTION_FAILURE_PATTERNS = [
  'fetch failed',      // Node's generic wrapper — see cause for the real error
  'econnrefused',      // nothing listening on the host:port (server is down)
  'enotfound',         // DNS did not resolve (misconfig / offline)
];
function messageMatchesAny(message: string, patterns: readonly string[]): boolean {
  const lower = message.toLowerCase();
  return patterns.some((p) => lower.includes(p));
}
export function describeUnreachableEndpoint(error: unknown, baseUrl: string | undefined): string | null {
  if (!(error instanceof Error) || !baseUrl) return null;
  if (!messageMatchesAny(error.message, HARD_CONNECTION_FAILURE_PATTERNS)) return null;
  const cause = (error as { cause?: { code?: unknown } }).cause;
  const code = typeof cause?.code === 'string' ? cause.code : '';
  let host: string;
  try {
    host = new URL(baseUrl).host;
  } catch { host = baseUrl; }
  const detail = code && !error.message.includes(code) ? `${error.message}: ${code}` : error.message;
  return `Could not reach the model server at ${host}. Is it running? (${detail})`;
}
export function isTransientNetworkError(error: unknown): boolean {
  const message = error instanceof Error ? error.message : String(error ?? '');
  if (!message) return false;
  if (messageMatchesAny(message, TRANSIENT_NETWORK_ERROR_PATTERNS)) return true;
  if (messageMatchesAny(message, HARD_CONNECTION_FAILURE_PATTERNS)) return false;
  return false;
}
const QUOTA_EXHAUSTED_PATTERNS = ['usage limit', 'insufficient_quota', 'insufficient balance', 'exceeded your current quota', 'quota exceeded',];
export function isQuotaExhaustedBody(body: string): boolean { return messageMatchesAny(body, QUOTA_EXHAUSTED_PATTERNS); }
export async function createLLMHttpError(args: { provider: string; model: string; endpoint: string; response: Response; label?: string; }): Promise<LLMError> {
  const status = args.response.status;
  const responseBody = sanitizeLLMErrorBody(await args.response.text().catch(() => args.response.statusText));
  const retryable = (status === 429 && !isQuotaExhaustedBody(responseBody)) || status >= 500;
  const label = args.label ?? `${args.provider} API error`;
  const message = `${label} ${status}: ${responseBody}`;
  const details: LLMErrorDetails = { model: args.model, endpoint: sanitizeLLMEndpoint(args.endpoint), statusText: args.response.statusText, responseBody, };
  if (status === 401 || status === 403) { return new LLMAuthError(args.provider, status, details, message); }
  return new LLMError(message, args.provider, status, retryable, details);
}
export class LLMCircuitOpenError extends LLMError {
  constructor(provider: string) {
    super(`Circuit breaker open for provider: ${provider}. Too many recent failures.`, provider, undefined, false);
    this.name = 'LLMCircuitOpenError';
  }
}
export class LLMReasoningExhaustedError extends LLMError {
  readonly failureClass = 'reasoning-exhausted' as const;
  constructor(provider: string, message: string, details: LLMErrorDetails = {}) {
    super(message, provider, undefined, false, details);
    this.name = 'LLMReasoningExhaustedError';
  }
}
export class LLMVisionRequiredError extends LLMError {
  readonly failureClass = 'vision-required' as const;
  constructor(provider: string, readonly role: string | undefined, model: string, readonly imageCount: number) {
    super(`Vision required: model ${model} (role ${role ?? 'unset'}) is not vision-capable but the request carries ${imageCount} image input(s)`,
      provider, undefined, false, { model });
    this.name = 'LLMVisionRequiredError';
  }
}
export class LLMTimeoutError extends LLMError {
  constructor(provider: string, detail?: string) {
    super(detail ? `Timeout calling ${provider} API: ${detail}` : `Timeout calling ${provider} API`, provider, undefined, true);
    this.name = 'LLMTimeoutError';
  }
}
export class LLMRateLimitError extends LLMError {
  constructor(provider: string, retryAfterSeconds?: number) {
    super(`Rate limited by ${provider} API`, provider, 429, true);
    this.name = 'LLMRateLimitError';
    this.retryAfterSeconds = retryAfterSeconds;
  }
  retryAfterSeconds?: number;
}
export class LLMAuthError extends LLMError {
  constructor(
    provider: string, statusCode: number = 401, details: LLMErrorDetails = {}, message?: string,
  ) {
    super(
      message ?? `Authentication failed for ${provider}`,
      provider,
      statusCode,
      false,
      details,
    );
    this.name = 'LLMAuthError';
  }
}
