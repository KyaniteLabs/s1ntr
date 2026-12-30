import { describe, it, expect } from 'vitest';
import { Result, ok } from 'neverthrow';
import { BaseProvider } from '../../../src/llm/providers/BaseProvider.js';
import type {
  ProviderConfig,
  ProviderRequest,
  ProviderResponse,
  ProviderCapabilities,
  StreamEvent,
} from '../../../src/llm/ProviderTypes.js';
import type { LLMError } from '../../../src/llm/errors.js';

// Minimal concrete subclass that exposes the protected withTimeout for behavioral testing.
class TestProvider extends BaseProvider {
  readonly name = 'test';
  protected async generateImpl(_req: ProviderRequest): Promise<Result<ProviderResponse, LLMError>> {
    return ok({ content: '', model: this.config.model });
  }
  // eslint-disable-next-line require-yield
  protected async *streamImpl(_req: ProviderRequest): AsyncGenerator<StreamEvent> {
    return;
  }
  get capabilities(): ProviderCapabilities {
    return { thinking: false, streaming: false, jsonMode: false, toolUse: false, vision: false };
  }
  public exposeWithTimeout(reqSignal: AbortSignal | undefined, timeoutMs: number): AbortSignal {
    return this.withTimeout(reqSignal, timeoutMs);
  }
}

class RetryInspectProvider extends BaseProvider {
  readonly name = 'retry-inspect';
  public seenModels: string[] = [];
  public seenConfigs: Readonly<ProviderConfig>[] = [];
  constructor(
    config: ProviderConfig,
    private readonly handler: (attempt: number, model: string, req: ProviderRequest) => Result<ProviderResponse, LLMError>,
  ) {
    super(config);
  }
  protected async generateImpl(req: ProviderRequest): Promise<Result<ProviderResponse, LLMError>> {
    const attempt = this.seenModels.length;
    this.seenModels.push(this.config.model);
    this.seenConfigs.push(this.config);
    return this.handler(attempt, this.config.model, req);
  }
  // eslint-disable-next-line require-yield
  protected async *streamImpl(_req: ProviderRequest): AsyncGenerator<StreamEvent> {
    return;
  }
  get capabilities(): ProviderCapabilities {
    return { thinking: true, streaming: false, jsonMode: false, toolUse: false, vision: false };
  }
}

const provider = new TestProvider({ baseUrl: 'http://x', model: 'm' } as never);
const delay = (ms: number) => new Promise((r) => setTimeout(r, ms));

describe('BaseProvider.withTimeout', () => {
  it('bounds the call by the timeout when no caller signal is given', async () => {
    const signal = provider.exposeWithTimeout(undefined, 30);
    expect(signal.aborted).toBe(false);
    await delay(70);
    expect(signal.aborted).toBe(true);
  });

  it('STILL fires the timeout when the caller passes a never-aborting signal (the bug fix)', async () => {
    const caller = new AbortController(); // never aborted
    const signal = provider.exposeWithTimeout(caller.signal, 30);
    expect(signal.aborted).toBe(false);
    await delay(70);
    // Previously `req.signal || AbortSignal.timeout(...)` returned caller.signal and never aborted.
    expect(signal.aborted).toBe(true);
  });

  it('aborts immediately when the caller signal is already aborted', () => {
    const caller = new AbortController();
    caller.abort(new Error('caller cancelled'));
    const signal = provider.exposeWithTimeout(caller.signal, 10_000);
    expect(signal.aborted).toBe(true);
  });

  it('propagates caller cancellation that happens before the timeout', async () => {
    const caller = new AbortController();
    const signal = provider.exposeWithTimeout(caller.signal, 10_000);
    expect(signal.aborted).toBe(false);
    caller.abort(new Error('caller cancelled'));
    await delay(5);
    expect(signal.aborted).toBe(true);
  });
});

describe('BaseProvider reasoning-exhausted retry', () => {
  it('preserves reserved transport config across step-down retry', async () => {
    const p = new RetryInspectProvider(
      { baseUrl: 'http://x', model: 'reserved-model' } as ProviderConfig,
      (attempt, model) =>
        attempt === 0
          ? ok({ content: '', model, success: false, failureClass: 'reasoning-exhausted', finishReason: 'length' })
          : ok({ content: `ok:${model}`, model, success: true, finishReason: 'stop' }),
    );
    const reservation = p.reserveTransport();
    const res = await p.generate(
      { systemPrompt: 's', userPrompt: 'u', thinking: { enabled: true, effort: 'high' } },
      reservation,
    );
    expect(res.isOk()).toBe(true);
    expect(p.seenModels).toEqual(['reserved-model', 'reserved-model']);
    expect(p.seenConfigs[1]).toBe(p.seenConfigs[0]);
    if (res.isOk()) expect(res.value.content).toBe('ok:reserved-model');
  });

  it('returns non-reasoning-exhausted retry failure instead of overwriting with original error', async () => {
    const p = new RetryInspectProvider(
      { baseUrl: 'http://x', model: 'm' } as ProviderConfig,
      (attempt, model) =>
        attempt === 0
          ? ok({ content: '', model, success: false, failureClass: 'reasoning-exhausted', finishReason: 'length' })
          : ok({ content: '', model, success: false, failureClass: 'provider-error', error: 'rate limit hit', finishReason: 'stop' }),
    );
    const res = await p.generate({
      systemPrompt: 's',
      userPrompt: 'u',
      thinking: { enabled: true, effort: 'high' },
    });
    expect(res.isOk()).toBe(true);
    if (res.isOk()) {
      expect(res.value.success).toBe(false);
      expect(res.value.failureClass).toBe('provider-error');
      expect(res.value.error).toBe('rate limit hit');
    }
  });
});
