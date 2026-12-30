import { Result, err, ok } from 'neverthrow';
import { createHash } from 'node:crypto';
import { AsyncLocalStorage } from 'node:async_hooks';
import type { ProviderConfig, ProviderRequest, ProviderResponse, ProviderCapabilities, StreamEvent, } from '../ProviderTypes.js';
import { LLMError } from '../errors.js';
import { configuredTimeoutError, describeUndiciTimeout, dispatcherFor, resolveProviderTimeoutMs, } from '../providerFetch.js';
import { authorizeProviderInvocation, completeProviderInvocation } from '../PreSpendInterlock.js';
import { assertWithinBudget } from '../ProviderBudgetLedger.js';
declare const PROVIDER_TRANSPORT_RESERVATION: unique symbol;
export interface ProviderTransportReservation { readonly [PROVIDER_TRANSPORT_RESERVATION]: true; }
export interface ReservedProviderTransport {
  readonly capability: ProviderTransportReservation;
  readonly provider: string;
  readonly model: string;
  readonly baseUrl: string;
  readonly credentialDigest: string;
}
type Effort = NonNullable<NonNullable<ProviderRequest['thinking']>['effort']>;
const EFFORT_STEP_DOWN: Record<Effort, Effort | undefined> = { max: 'high', xhigh: 'high', high: 'medium', medium: 'low', low: undefined, };
function isReasoningExhausted(response: ProviderResponse): boolean {
  return response.failureClass === 'reasoning-exhausted'
    || (!response.success && response.finishReason === 'length' && response.content.length === 0 && !(response.toolCalls && response.toolCalls.length > 0));
}
function stepDownEffort(req: ProviderRequest): Effort | undefined {
  if (!req.thinking?.enabled) return undefined;
  return EFFORT_STEP_DOWN[req.thinking.effort ?? 'high'];
}
function withReasoningRecovery(req: ProviderRequest, effort: Effort): ProviderRequest {
  const budget = req.maxTokens !== undefined
    ? `Your total output budget is ${req.maxTokens} tokens, reasoning included. A previous attempt spent all of it on reasoning and produced no answer. Keep reasoning brief and always finish with the complete answer.`
    : 'A previous attempt spent its whole output budget on reasoning and produced no answer. Keep reasoning brief and always finish with the complete answer.';
  return {
    ...req,
    systemPrompt: `${req.systemPrompt}\n\n${budget}`.trim(),
    thinking: { ...req.thinking, enabled: true, effort },
  };
}
function describeAttempt(response: ProviderResponse, req: ProviderRequest): string {
  const effort = req.thinking?.enabled ? (req.thinking.effort ?? 'high') : 'off';
  const out = response.usage ? `output_tokens=${response.usage.outputTokens}, input_tokens=${response.usage.inputTokens}` : 'tokens=unreported';
  const provider = response.error ? `; provider said: ${response.error}` : '';
  return `effort=${effort}, finish_reason=${response.finishReason ?? 'unknown'}, ${out}${provider}`;
}
function markReasoningExhausted(response: ProviderResponse, detail: string): ProviderResponse {
  return {
    ...response,
    success: false,
    failureClass: 'reasoning-exhausted',
    error: `reasoning-exhausted: the model spent its whole output budget on reasoning and returned no visible content (${detail})`,
  };
}
const signalTimeouts = new WeakMap<AbortSignal, { provider: string; timeoutMs: number }>();
export abstract class BaseProvider {
  abstract readonly name: string;
  readonly #transportContext = new AsyncLocalStorage<Readonly<ProviderConfig>>();
  readonly #timeoutCleanupContext = new AsyncLocalStorage<Array<() => void>>();
  #config: Readonly<ProviderConfig>;
  readonly #reservations = new WeakMap<object, Readonly<ProviderConfig>>();
  readonly #recoveryRequests = new WeakSet<object>();
  #reservedCount = 0;
  #inFlightCount = 0;
  constructor(config: ProviderConfig) {
    this.#config = Object.freeze({ ...config, ...(config.headers ? { headers: Object.freeze({ ...config.headers }) } : {}) });
    Object.defineProperty(this, 'config', { configurable: false, enumerable: false, get: () => this.#transportContext.getStore() ?? this.#config, });
  }
  protected get config(): Readonly<ProviderConfig> { return this.#transportContext.getStore() ?? this.#config; }
  reserveTransport(): ReservedProviderTransport {
    const capability = Object.freeze({}) as ProviderTransportReservation;
    this.#reservations.set(capability, this.config);
    this.#reservedCount += 1;
    return Object.freeze({ capability, provider: this.config.logicalProvider ?? this.name,
      model: this.config.model, baseUrl: this.config.baseUrl,
      credentialDigest: createHash('sha256').update(this.config.apiKey ?? '').digest('hex') });
  }
  cancelReservedTransport(reservation: ReservedProviderTransport): void {
    if (!this.#reservations.delete(reservation.capability)) return;
    this.#reservedCount -= 1;
  }
  private claimReservedTransport(reservation?: ReservedProviderTransport): Readonly<ProviderConfig> {
    const owned = reservation ? this.#reservations.get(reservation.capability) : undefined;
    if (reservation && !owned) throw new Error('Provider transport reservation is invalid or consumed');
    const config = owned ?? this.config;
    if (reservation) {
      this.#reservations.delete(reservation.capability);
      this.#reservedCount -= 1;
    }
    this.#inFlightCount += 1;
    return config;
  }
  async generate(req: ProviderRequest, reservation?: ReservedProviderTransport): Promise<Result<ProviderResponse, LLMError>> {
    const config = this.claimReservedTransport(reservation);
    let callId: string | undefined;
    try {
      callId = authorizeProviderInvocation({ provider: config.logicalProvider ?? this.name,
        model: config.model, request: req, mode: 'generate', transport: { baseUrl: config.baseUrl, credentialDigest: createHash('sha256').update(config.apiKey ?? '').digest('hex'), } });
      try {
        assertWithinBudget(config.baseUrl, config.model);
      } catch (error) {
        completeProviderInvocation(callId, 'error');
        callId = undefined;
        return err(new LLMError(error instanceof Error ? error.message : String(error), this.name, undefined, false, { model: config.model, endpoint: config.baseUrl, }));
      }
      const cleanups: Array<() => void> = [];
      let result: Result<ProviderResponse, LLMError>;
      try {
        result = await this.#transportContext.run(config, () => this.#timeoutCleanupContext.run(cleanups, () => this.generateImpl(req)));
      } finally {
        for (const fn of cleanups.splice(0)) fn();
      }
      let response = result.isOk() ? result.value : undefined;
      completeProviderInvocation(callId, result.isOk() && response?.success ? 'success' : 'error', response?.usage);
      callId = undefined;
      if (response && isReasoningExhausted(response)) {
        const isRecovery = this.#recoveryRequests.has(req);
        const lower = isRecovery ? undefined : stepDownEffort(req);
        if (lower) {
          const retryReq = withReasoningRecovery(req, lower);
          this.#recoveryRequests.add(retryReq);
          const retry = await this.#transportContext.run(config, () => this.generate(retryReq));
          const retried = retry.isOk() ? retry.value : undefined;
          if (retried?.success) return retry;
          if (retried && isReasoningExhausted(retried)) {
            return ok(markReasoningExhausted(retried, `${describeAttempt(response, req)}; retry at effort=${lower}: ${describeAttempt(retried, retryReq)}`));
          }
          if (retry.isErr()) return retry;
          if (retried) return retry;
          return ok(markReasoningExhausted(response, describeAttempt(response, req)));
        }
        response = response.error
          ? { ...response, success: false, failureClass: 'reasoning-exhausted' }
          : markReasoningExhausted(response, describeAttempt(response, req));
        result = ok(response);
      }
      return result;
    } catch (error) {
      completeProviderInvocation(callId, 'error');
      throw error;
    } finally {
      this.#inFlightCount -= 1;
    }
  }
  protected abstract generateImpl(req: ProviderRequest): Promise<Result<ProviderResponse, LLMError>>;
  async *stream(req: ProviderRequest, reservation?: ReservedProviderTransport): AsyncGenerator<StreamEvent> {
    const config = this.claimReservedTransport(reservation);
    let callId: string | undefined;
    let sawDone = false;
    let sawError = false;
    let completedNaturally = false;
    let threwError = false;
    let usage: { inputTokens: number; outputTokens: number } | undefined;
    let iterator: AsyncGenerator<StreamEvent> | undefined;
    const cleanups: Array<() => void> = [];
    try {
      callId = authorizeProviderInvocation({ provider: config.logicalProvider ?? this.name,
        model: config.model, request: req, mode: 'stream', transport: { baseUrl: config.baseUrl, credentialDigest: createHash('sha256').update(config.apiKey ?? '').digest('hex'), } });
      assertWithinBudget(config.baseUrl, config.model);
      iterator = this.streamImpl(req);
      while (true) {
        const next = await this.#transportContext.run(config, () => this.#timeoutCleanupContext.run(cleanups, () => iterator!.next()));
        if (next.done) {
          completedNaturally = true;
          break;
        }
        const event = next.value;
        if (event.type === 'error') sawError = true;
        if (event.type === 'done') {
          sawDone = true;
          if (event.usage) usage = event.usage;
        }
        yield event;
      }
    } catch (error) {
      threwError = true;
      throw error;
    } finally {
      if (iterator?.return) {
        try {
          await this.#transportContext.run(config, () => this.#timeoutCleanupContext.run(cleanups, () => iterator!.return(undefined)));
        } catch { /* ignore close errors during unwind */ }
      }
      for (const fn of cleanups.splice(0)) fn();
      const status: 'success' | 'error' = !threwError && !sawError && (sawDone || completedNaturally) ? 'success' : 'error';
      completeProviderInvocation(callId, status, usage);
      this.#inFlightCount -= 1;
    }
  }
  protected abstract streamImpl(req: ProviderRequest): AsyncGenerator<StreamEvent>;
  abstract get capabilities(): ProviderCapabilities;
  protected async withTimeoutScope<T>(fn: () => Promise<T>): Promise<T> {
    const cleanups: Array<() => void> = [];
    try {
      return await this.#timeoutCleanupContext.run(cleanups, fn);
    } finally {
      for (const cleanup of cleanups.splice(0)) cleanup();
    }
  }
  protected withTimeout(reqSignal: AbortSignal | undefined, requestedMs: number): AbortSignal {
    const provider = this.config.logicalProvider ?? this.name;
    const timeoutMs = resolveProviderTimeoutMs(provider, requestedMs);
    const controller = new AbortController();
    if (reqSignal?.aborted) {
      controller.abort(reqSignal.reason);
      signalTimeouts.set(controller.signal, { provider, timeoutMs });
      return controller.signal;
    }
    const timer = setTimeout(() => controller.abort(configuredTimeoutError(provider, timeoutMs)), timeoutMs);
    timer.unref?.();
    let onParentAbort: (() => void) | undefined;
    if (reqSignal) {
      onParentAbort = () => controller.abort(reqSignal.reason);
      reqSignal.addEventListener('abort', onParentAbort, { once: true });
    }
    const cleanup = () => {
      clearTimeout(timer);
      if (reqSignal && onParentAbort) reqSignal.removeEventListener('abort', onParentAbort);
    };
    controller.signal.addEventListener('abort', cleanup, { once: true });
    this.#timeoutCleanupContext.getStore()?.push(cleanup);
    signalTimeouts.set(controller.signal, { provider, timeoutMs });
    return controller.signal;
  }
  protected async limitedFetch(url: string | URL, init: RequestInit & { signal: AbortSignal }): Promise<Response> {
    const limits = signalTimeouts.get(init.signal);
    if (!limits) return fetch(url, init);
    try {
      return await fetch(url, { ...init, dispatcher: dispatcherFor(limits.timeoutMs) } as RequestInit);
    } catch (error) { throw describeUndiciTimeout(error, limits.provider, limits.timeoutMs) ?? error; }
  }
  supportsThinking(): boolean { return this.capabilities.thinking; }
  supportsStreaming(): boolean { return this.capabilities.streaming; }
  supportsJsonMode(): boolean { return this.capabilities.jsonMode; }
  supportsToolUse(): boolean { return this.capabilities.toolUse; }
  setModel(model: string): void {
    if (this.#reservedCount > 0 || this.#inFlightCount > 0) { throw new Error('Provider transport configuration is reserved or in-flight'); }
    this.#config = Object.freeze({ ...this.#config, model });
  }
  getModel(): string { return this.#config.model; }
  getConfig(): ProviderConfig { return { ...this.#config }; }
}
export function usesMaxCompletionTokens(model: string): boolean {
  return /^(gpt-(?:[5-9]|\d{2,})(?:[.-]|$)|o[1-9](?:-|$))/.test(model);
}
export function mapNativeFinishReason(native: unknown, hasToolCalls: boolean): 'stop' | 'tool_calls' | 'length' {
  if (hasToolCalls) return 'tool_calls';
  const reason = typeof native === 'string' ? native.toLowerCase() : '';
  return reason === 'length' || reason === 'max_tokens' || reason === 'max_output_tokens' ? 'length' : 'stop';
}
const EFFORT_REASONING_HEADROOM: Record<Effort, number> = { low: 4_096, medium: 8_192, high: 16_384, xhigh: 24_576, max: 24_576, };
export function effortReasoningWireMaxTokens(
  answerTokens: number | undefined, thinking: ProviderRequest['thinking'], capabilities: { thinking?: boolean; thinkingStyle?: string; maxOutputTokens?: number },
): number | undefined {
  if (answerTokens === undefined) return undefined;
  if (!thinking?.enabled || !capabilities.thinking || capabilities.thinkingStyle !== 'effort_level') { return answerTokens; }
  const safeAnswer = Number.isFinite(answerTokens) && answerTokens >= 1 ? Math.trunc(answerTokens) : 4096;
  const effort: Effort = thinking.effort ?? 'medium';
  const headroom = EFFORT_REASONING_HEADROOM[effort] ?? EFFORT_REASONING_HEADROOM.medium;
  let wire = safeAnswer + headroom;
  if (capabilities.maxOutputTokens && Number.isFinite(capabilities.maxOutputTokens) && capabilities.maxOutputTokens >= 1) { wire = Math.min(wire, Math.trunc(capabilities.maxOutputTokens)); }
  return Math.max(1, wire);
}
