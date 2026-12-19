import { describe, expect, it, vi } from 'vitest';
import { BaseProvider } from '../../../src/llm/providers/BaseProvider.js';
import { parseOpenAIStream } from '../../../src/llm/StreamParser.js';
import { completeProviderInvocation } from '../../../src/llm/PreSpendInterlock.js';
import type { StreamEvent } from '../../../src/llm/ProviderTypes.js';

vi.mock('../../../src/llm/PreSpendInterlock.js', () => ({
  authorizeProviderInvocation: vi.fn(() => 'request'), completeProviderInvocation: vi.fn(),
}));

class LocalFixture extends BaseProvider {
  readonly name = 'local';
  readonly capabilities = { thinking: false, streaming: true, jsonMode: false, toolUse: false, maxContextTokens: 1000, thinkingStyle: 'none', streamingStyle: 'sse' } as const;
  released = false;
  cancelled = false;

  protected generateImpl(): never { throw new Error('not used'); }
  protected async *streamImpl(): AsyncGenerator<StreamEvent> {
    try {
      yield* parseOpenAIStream(new ReadableStream<Uint8Array>({
        start(controller) {
          controller.enqueue(new TextEncoder().encode('data: {"choices":[{"delta":{"content":"x"}}]}\ndata: [DONE]\n'));
        },
        cancel: () => { this.cancelled = true; },
      }));
    } finally {
      this.released = true;
    }
  }
}

describe('provider stream lifecycle', () => {
  it.each([true, false])('releases transport, body and settles once on early break=%s', async early => {
    vi.clearAllMocks();
    const provider = new LocalFixture({ baseUrl: 'http://localhost:1234/v1', model: 'test' });
    for await (const event of provider.stream({ systemPrompt: 'test', userPrompt: 'test' })) {
      if (early || event.type === 'done') break;
    }
    expect(provider.released).toBe(true);
    expect(provider.cancelled).toBe(true);
    expect(completeProviderInvocation).toHaveBeenCalledExactlyOnceWith('request', early ? 'error' : 'success', undefined);
  });
});
