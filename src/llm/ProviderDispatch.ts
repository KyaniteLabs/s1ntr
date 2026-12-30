import { Result, err } from 'neverthrow';
import type { ProviderRequest, ProviderResponse, StreamEvent } from './ProviderTypes.js';
import type { BaseProvider } from './providers/BaseProvider.js';
import { CircuitBreaker, type CircuitState } from './CircuitBreaker.js';
import { LLMError } from './errors.js';
import { detectProviderLabel, type RuntimeProviderKey } from '../config/ProviderRuntime.js';
export interface ProviderDispatchStatus { provider: string; label: string; model: string; breakerState: CircuitState; available: boolean; }
export interface ProviderDispatch {
  invoke(req: ProviderRequest): Promise<Result<ProviderResponse, LLMError>>;
  stream(req: ProviderRequest): AsyncGenerator<StreamEvent>;
  status(): ProviderDispatchStatus;
}
export interface ProviderDispatchOptions { breaker?: CircuitBreaker; providerKey?: RuntimeProviderKey | string; }
export function createProviderDispatch(
  provider: Pick<BaseProvider, 'name' | 'generate' | 'stream' | 'getConfig'>, options: ProviderDispatchOptions = {},
): ProviderDispatch {
  const breaker = options.breaker ?? new CircuitBreaker();
  const status = (): ProviderDispatchStatus => {
    const cfg = provider.getConfig();
    const label = detectProviderLabel(cfg.baseUrl ?? '', cfg.model ?? '');
    return { provider: provider.name, label, model: cfg.model ?? '', breakerState: breaker.getState(), available: breaker.isAvailable(), };
  };
  const invoke = async (req: ProviderRequest): Promise<Result<ProviderResponse, LLMError>> => {
    if (!breaker.canExecute()) {
      return err(new LLMError(`Circuit breaker open for ${provider.name}`, 'UNKNOWN', undefined, true));
    }
    let released = false;
    try {
      const result = await provider.generate(req);
      if (result.isOk() && result.value.success) { breaker.recordSuccess(); } else { breaker.recordFailure(); }
      released = true;
      return result;
    } catch (error) {
      breaker.recordFailure();
      released = true;
      return err(new LLMError(error instanceof Error ? error.message : String(error), 'UNKNOWN', undefined, true,));
    } finally {
      if (!released) breaker.releaseHalfOpenAttempt();
    }
  };
  const stream = async function* (req: ProviderRequest): AsyncGenerator<StreamEvent> {
    if (!breaker.canExecute()) {
      yield { type: 'error', error: `Circuit breaker open for ${provider.name}` };
      return;
    }
    let settled = false;
    try {
      for await (const event of provider.stream(req)) {
        if (event.type === 'error') {
          breaker.recordFailure();
          settled = true;
        } else if (event.type === 'done') {
          if (!settled) breaker.recordSuccess();
          settled = true;
        }
        yield event;
      }
    } catch (error) {
      breaker.recordFailure();
      settled = true;
      yield { type: 'error', error: error instanceof Error ? error.message : String(error) };
    } finally {
      if (!settled) breaker.releaseHalfOpenAttempt();
    }
  };
  return { invoke, stream, status };
}
