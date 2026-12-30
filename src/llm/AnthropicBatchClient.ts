export const ANTHROPIC_VERSION = '2023-06-01';
export const DEFAULT_ANTHROPIC_BASE_URL = 'https://api.anthropic.com';
export const BATCH_MAX_REQUESTS = 100_000;
export const BATCH_MAX_BYTES = 256 * 1024 * 1024;
export const DEFAULT_BATCH_WAIT_TIMEOUT_MS = 24 * 60 * 60 * 1000;
export const DEFAULT_BATCH_MAX_POLLS = 100_000;
export class AnthropicBatchValidationError extends Error {}
const FORBIDDEN_PARAM_KEYS = ['temperature', 'top_p', 'top_k', 'stream', 'speed', 'fallbacks'] as const;
export interface BatchRequestParams { model: string; max_tokens: number; messages: Array<{ role: string; content: unknown }>; system?: unknown; [k: string]: unknown }
export interface BatchRequest { custom_id: string; params: BatchRequestParams }
export interface BatchStatus {
  id: string;
  processing_status: 'in_progress' | 'canceling' | 'ended' | string;
  request_counts: { processing: number; succeeded: number; errored: number; canceled: number; expired: number };
}
type SubmitAttempt = (ordinal: number, post: () => Promise<BatchStatus>) => Promise<BatchStatus>;
export interface BatchMessage {
  id?: string; type?: string; role?: string; model?: string; stop_reason?: string | null;
  content: Array<{ type: string; text?: string; [k: string]: unknown }>;
  usage?: { input_tokens?: number; output_tokens?: number; cache_creation_input_tokens?: number; cache_read_input_tokens?: number };
}
export type BatchResult =
  | { custom_id: string; result: { type: 'succeeded'; message: BatchMessage } }
  | { custom_id: string; result: { type: 'errored'; error: { type?: string; error?: { type?: string; message?: string }; message?: string } } }
  | { custom_id: string; result: { type: 'canceled' | 'expired' } };
export class AnthropicBatchHttpError extends Error {
  constructor(readonly status: number, readonly body: string, readonly retryAfterMs?: number) {
    super(`ANTHROPIC_BATCH_HTTP_${status}: ${body.slice(0, 300)}`);
    this.name = 'AnthropicBatchHttpError';
  }
}
export function sanitizeBatchParams(params: BatchRequestParams): BatchRequestParams {
  const out: Record<string, unknown> = { ...params };
  for (const k of FORBIDDEN_PARAM_KEYS) delete out[k];
  delete out.thinking;
  delete out.tool_choice;
  const messages = (out.messages as BatchRequestParams['messages']).slice();
  while (messages.length > 1 && messages[messages.length - 1].role === 'assistant') messages.pop();
  out.messages = messages;
  if (!Number.isInteger(out.max_tokens) || (out.max_tokens as number) < 1) throw new Error('BATCH_MAX_TOKENS_INVALID: every batch request needs max_tokens >= 1');
  return out as BatchRequestParams;
}
export function assertBatchBodyClean(body: unknown): void {
  const text = JSON.stringify(body);
  for (const k of [...FORBIDDEN_PARAM_KEYS, 'budget_tokens']) {
    if (new RegExp(`"${k}"\\s*:`).test(text)) throw new Error(`BATCH_BODY_FORBIDDEN_FIELD: ${k}`);
  }
}
export interface AnthropicBatchClientOptions {
  readonly baseUrl: string;
  readonly apiKey: string;
  readonly fetchImpl?: typeof fetch;
  readonly sleep?: (ms: number) => Promise<void>;
  readonly maxSubmitAttempts?: number;
}
export class AnthropicBatchClient {
  readonly #base: string;
  readonly #key: string;
  readonly #fetch: typeof fetch;
  readonly #sleep?: (ms: number) => Promise<void>;
  readonly #maxSubmit: number;
  constructor(options: AnthropicBatchClientOptions) {
    if (!options.apiKey) throw new Error('ANTHROPIC_API_KEY is not set');
    this.#base = options.baseUrl.replace(/\/+$/, '').replace(/\/v1$/, '');
    this.#key = options.apiKey;
    this.#fetch = options.fetchImpl ?? fetch;
    this.#sleep = options.sleep;
    this.#maxSubmit = options.maxSubmitAttempts ?? 8;
  }
  #sleepWithSignal(ms: number, signal?: AbortSignal): Promise<void> {
    if (this.#sleep) return this.#sleep(ms);
    if (signal?.aborted) return Promise.reject(signal.reason ?? new Error('BATCH_POLL_ABORTED'));
    return new Promise<void>((resolve, reject) => {
      const onAbort = () => {
        clearTimeout(timer);
        reject(signal?.reason ?? new Error('BATCH_POLL_ABORTED'));
      };
      const timer = setTimeout(() => {
        signal?.removeEventListener('abort', onAbort);
        resolve();
      }, ms);
      timer.unref?.();
      signal?.addEventListener('abort', onAbort, { once: true });
    });
  }
  async #call(method: string, pathname: string, body?: string, signal?: AbortSignal): Promise<Response> {
    const timeoutSignal = AbortSignal.timeout(60_000);
    const requestSignal = signal ? AbortSignal.any([signal, timeoutSignal]) : timeoutSignal;
    const res = await this.#fetch(`${this.#base}${pathname}`, {
      method,
      redirect: 'error',
      signal: requestSignal,
      headers: { 'x-api-key': this.#key, 'anthropic-version': ANTHROPIC_VERSION, ...(body === undefined ? {} : { 'content-type': 'application/json' }) },
      ...(body === undefined ? {} : { body }),
    });
    if (!res.ok) {
      const ra = Number(res.headers.get('retry-after'));
      const detail = (await res.text().catch(() => '')).split(this.#key).join('[redacted]');
      throw new AnthropicBatchHttpError(res.status, detail, Number.isFinite(ra) && ra > 0 ? ra * 1000 : undefined);
    }
    return res;
  }
  async submit(requests: readonly BatchRequest[]): Promise<BatchStatus> { return this.prepareSubmission(requests)(); }
  prepareSubmission(requests: readonly BatchRequest[]): (runAttempt?: SubmitAttempt) => Promise<BatchStatus> {
    let serialized: string;
    try {
      if (requests.length < 1 || requests.length > BATCH_MAX_REQUESTS) throw new Error(`BATCH_SIZE_INVALID: ${requests.length} requests (1..${BATCH_MAX_REQUESTS})`);
      const body = { requests: requests.map((r) => ({ custom_id: r.custom_id, params: sanitizeBatchParams(r.params) })) };
      assertBatchBodyClean(body);
      serialized = JSON.stringify(body);
      if (Buffer.byteLength(serialized) > BATCH_MAX_BYTES) throw new Error('BATCH_TOO_LARGE: over 256 MB');
    } catch (error) { throw new AnthropicBatchValidationError(error instanceof Error ? error.message : 'Batch request is invalid', { cause: error }); }
    return runAttempt => this.#submitPrepared(serialized, runAttempt);
  }
  async #submitPrepared(body: string, runAttempt: SubmitAttempt = (_, post) => post()): Promise<BatchStatus> {
    let delay = 2000;
    for (let attempt = 1; ; attempt++) {
      try {
        return await runAttempt(attempt, async () => {
          const response = await this.#call('POST', '/v1/messages/batches', body);
          const submitted = await response.json() as BatchStatus;
          if (typeof submitted.id !== 'string' || !submitted.id) throw new Error('BATCH_SUBMIT_ID_MISSING');
          return submitted;
        });
      } catch (error) {
        if (!(error instanceof AnthropicBatchHttpError) || error.status !== 429 || attempt >= this.#maxSubmit) throw error;
        await this.#sleepWithSignal(error.retryAfterMs ?? delay);
        delay = Math.min(delay * 2, 120_000);
      }
    }
  }
  async get(batchId: string, signal?: AbortSignal): Promise<BatchStatus> {
    return await (await this.#call('GET', `/v1/messages/batches/${encodeURIComponent(batchId)}`, undefined, signal)).json() as BatchStatus;
  }
  async results(batchId: string): Promise<BatchResult[]> {
    const text = await (await this.#call('GET', `/v1/messages/batches/${encodeURIComponent(batchId)}/results`)).text();
    return text.split('\n').filter((l) => l.trim()).map((l) => JSON.parse(l) as BatchResult);
  }
  async cancel(batchId: string): Promise<BatchStatus> {
    return await (await this.#call('POST', `/v1/messages/batches/${encodeURIComponent(batchId)}/cancel`)).json() as BatchStatus;
  }
  async waitForEnd(
    batchId: string,
    pollMs: number,
    onPoll?: (s: BatchStatus) => void,
    waitOptions?: { signal?: AbortSignal; timeoutMs?: number; maxConsecutiveErrors?: number; maxPolls?: number },
  ): Promise<BatchStatus> {
    const maxErrors = waitOptions?.maxConsecutiveErrors ?? 5;
    const timeoutMs = waitOptions?.timeoutMs ?? DEFAULT_BATCH_WAIT_TIMEOUT_MS;
    if (!Number.isFinite(timeoutMs) || timeoutMs <= 0) {
      throw new Error(`BATCH_POLL_TIMEOUT: ${batchId}`);
    }
    const deadlineAt = Date.now() + timeoutMs;
    const maxPolls = waitOptions?.maxPolls ?? DEFAULT_BATCH_MAX_POLLS;
    const signal = waitOptions?.signal;
    const raceWithDeadline = async <T>(work: (stepSignal: AbortSignal) => Promise<T>): Promise<T> => {
      if (signal?.aborted) throw signal.reason ?? new Error('BATCH_POLL_ABORTED');
      const left = deadlineAt - Date.now();
      if (left <= 0) throw new Error(`BATCH_POLL_TIMEOUT: ${batchId}`);
      const stepController = new AbortController();
      let timer: ReturnType<typeof setTimeout> | undefined;
      let onAbort: (() => void) | undefined;
      const interrupted = new Promise<never>((_, reject) => {
        onAbort = () => {
          const reason = signal?.reason ?? new Error('BATCH_POLL_ABORTED');
          stepController.abort(reason);
          reject(reason);
        };
        signal?.addEventListener('abort', onAbort, { once: true });
        timer = setTimeout(() => {
          const timeoutErr = new Error(`BATCH_POLL_TIMEOUT: ${batchId}`);
          stepController.abort(timeoutErr);
          reject(timeoutErr);
        }, left);
        timer.unref?.();
      });
      try {
        return await Promise.race([work(stepController.signal), interrupted]);
      } finally {
        if (timer) clearTimeout(timer);
        if (signal && onAbort) signal.removeEventListener('abort', onAbort);
      }
    };
    let consecutiveErrors = 0;
    let polls = 0;
    for (;;) {
      if (signal?.aborted) throw signal.reason ?? new Error('BATCH_POLL_ABORTED');
      if (Date.now() >= deadlineAt) throw new Error(`BATCH_POLL_TIMEOUT: ${batchId}`);
      if (polls >= maxPolls) throw new Error(`BATCH_POLL_LIMIT_EXCEEDED: ${batchId}`);
      polls += 1;
      let status: BatchStatus | null = null;
      try {
        status = await raceWithDeadline(stepSignal => this.get(batchId, stepSignal));
        consecutiveErrors = 0;
      } catch (error) {
        if (signal?.aborted) throw signal.reason ?? error;
        if (error instanceof Error && error.message === `BATCH_POLL_TIMEOUT: ${batchId}`) throw error;
        if (Date.now() >= deadlineAt) throw new Error(`BATCH_POLL_TIMEOUT: ${batchId}`);
        const http = error instanceof AnthropicBatchHttpError ? error : null;
        if (http && http.status >= 400 && http.status < 500 && http.status !== 429) throw error;
        consecutiveErrors += 1;
        if (consecutiveErrors >= maxErrors) {
          throw new Error(`BATCH_POLL_FAILED: ${batchId} failed ${consecutiveErrors} consecutive polls`, { cause: error });
        }
      }
      if (Date.now() >= deadlineAt) throw new Error(`BATCH_POLL_TIMEOUT: ${batchId}`);
      if (status) { onPoll?.(status); if (status.processing_status === 'ended') return status; }
      const remaining = deadlineAt - Date.now();
      if (remaining <= 0) throw new Error(`BATCH_POLL_TIMEOUT: ${batchId}`);
      await raceWithDeadline(stepSignal => this.#sleepWithSignal(Math.min(Math.max(0, pollMs), remaining), stepSignal));
    }
  }
}
