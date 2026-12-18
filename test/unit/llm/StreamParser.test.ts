import { describe, it, expect } from 'vitest';
import {
  parseOpenAIStream,
  parseAnthropicStream,
  parseOllamaStream,
  parseThinkTagStream,
} from '../../../src/llm/StreamParser.js';

// ── Helpers ──

function toStream(text: string): ReadableStream<Uint8Array> {
  const encoder = new TextEncoder();
  return new ReadableStream({
    start(controller) {
      controller.enqueue(encoder.encode(text));
      controller.close();
    },
  });
}

/** Collect all events from an async generator into an array. */
async function collect<T>(gen: AsyncGenerator<T>): Promise<T[]> {
  const items: T[] = [];
  for await (const item of gen) {
    items.push(item);
  }
  return items;
}

// ── parseOpenAIStream ──

describe('parseOpenAIStream', () => {
  it('yields content events from SSE delta.content', async () => {
    const sse = 'data: {"choices":[{"delta":{"content":"hello"}}]}\n\ndata: [DONE]\n\n';
    const events = await collect(parseOpenAIStream(toStream(sse)));

    expect(events).toEqual([{ type: 'content', content: 'hello' }, { type: 'done' }]);
  });

  it('yields done on [DONE] sentinel', async () => {
    const sse = 'data: [DONE]\n\n';
    const events = await collect(parseOpenAIStream(toStream(sse)));

    expect(events).toEqual([{ type: 'done' }]);
  });

  it('yields thinking from delta.reasoning_content', async () => {
    const sse =
      'data: {"choices":[{"delta":{"reasoning_content":"let me think"}}]}\n\ndata: [DONE]\n\n';
    const events = await collect(parseOpenAIStream(toStream(sse)));

    expect(events).toEqual([
      { type: 'thinking', content: 'let me think' },
      { type: 'done' },
    ]);
  });

  it('yields thinking from delta.reasoning_details', async () => {
    const sse =
      'data: {"choices":[{"delta":{"reasoning_details":[{"text":"step 1"},{"text":"step 2"}]}}]}\n\ndata: [DONE]\n\n';
    const events = await collect(parseOpenAIStream(toStream(sse)));

    expect(events).toEqual([
      { type: 'thinking', content: 'step 1' },
      { type: 'thinking', content: 'step 2' },
      { type: 'done' },
    ]);
  });

  it('rejects malformed JSON instead of reporting a complete answer', async () => {
    const sse =
      'data: {"choices":[{"delta":{"content":"ok"}}]}\n\ndata: {bad json\n\ndata: [DONE]\n\n';
    const events = await collect(parseOpenAIStream(toStream(sse)));

    expect(events).toEqual([
      { type: 'content', content: 'ok' },
      { type: 'error', error: expect.stringMatching(/malformed/) },
    ]);
  });

  it('handles multiple tokens in sequence', async () => {
    const sse =
      'data: {"choices":[{"delta":{"content":"hel"}}]}\n\ndata: {"choices":[{"delta":{"content":"lo"}}]}\n\ndata: [DONE]\n\n';
    const events = await collect(parseOpenAIStream(toStream(sse)));

    expect(events).toEqual([
      { type: 'content', content: 'hel' },
      { type: 'content', content: 'lo' },
      { type: 'done' },
    ]);
  });

  it('reports truncation when the stream ends without a terminal signal', async () => {
    const sse = 'data: {"choices":[{"delta":{"content":"end"}}]}\n\n';
    const events = await collect(parseOpenAIStream(toStream(sse)));

    expect(events.at(-1)).toMatchObject({ type: 'error' });
    expect(events.some((event) => event.type === 'done')).toBe(false);
  });

  it('skips lines that do not start with "data: "', async () => {
    const sse = 'event: ping\ndata: {"choices":[{"delta":{"content":"x"}}]}\n\ndata: [DONE]\n\n';
    const events = await collect(parseOpenAIStream(toStream(sse)));

    expect(events).toEqual([{ type: 'content', content: 'x' }, { type: 'done' }]);
  });

  it('skips reasoning_details entries with no text', async () => {
    const sse =
      'data: {"choices":[{"delta":{"reasoning_details":[{"type":"summary"}]}}]}\n\ndata: [DONE]\n\n';
    const events = await collect(parseOpenAIStream(toStream(sse)));

    // No thinking event yielded because detail.text is falsy
    expect(events).toEqual([{ type: 'done' }]);
  });
});

// ── parseAnthropicStream ──

describe('parseAnthropicStream', () => {
  it('yields thinking from content_block_delta with thinking block', async () => {
    const sse = [
      'data: {"type":"content_block_start","content_block":{"type":"thinking"}}',
      'data: {"type":"content_block_delta","delta":{"thinking":"reasoning here"}}',
      'data: {"type":"message_stop"}',
    ].join('\n\n') + '\n\n';

    const events = await collect(parseAnthropicStream(toStream(sse)));

    // message_stop yields exactly one done; EOF must not duplicate it.
    expect(events).toEqual([
      { type: 'thinking', content: 'reasoning here' },
      { type: 'done' },
    ]);
  });

  it('yields content from content_block_delta with text block', async () => {
    const sse = [
      'data: {"type":"content_block_start","content_block":{"type":"text"}}',
      'data: {"type":"content_block_delta","delta":{"text":"hello world"}}',
      'data: {"type":"message_stop"}',
    ].join('\n\n') + '\n\n';

    const events = await collect(parseAnthropicStream(toStream(sse)));

    // message_stop yields exactly one done; EOF must not duplicate it.
    expect(events).toEqual([
      { type: 'content', content: 'hello world' },
      { type: 'done' },
    ]);
  });

  it('yields done with usage from message_stop', async () => {
    const sse = [
      'data: {"type":"message_stop","message":{"usage":{"input_tokens":25,"output_tokens":50}}}',
    ].join('\n\n') + '\n\n';

    const events = await collect(parseAnthropicStream(toStream(sse)));

    // message_stop yields done with usage; EOF must not duplicate it.
    expect(events).toEqual([
      {
        type: 'done',
        usage: { inputTokens: 25, outputTokens: 50 },
      },
    ]);
  });

  it('yields done without usage when no usage present', async () => {
    const sse = 'data: {"type":"message_stop"}\n\n';
    const events = await collect(parseAnthropicStream(toStream(sse)));

    // message_stop yields exactly one done; EOF must not duplicate it.
    expect(events).toEqual([{ type: 'done' }]);
  });

  it('handles interleaved thinking and text blocks', async () => {
    const sse = [
      'data: {"type":"content_block_start","content_block":{"type":"thinking"}}',
      'data: {"type":"content_block_delta","delta":{"thinking":"hmm"}}',
      'data: {"type":"content_block_start","content_block":{"type":"text"}}',
      'data: {"type":"content_block_delta","delta":{"text":"answer"}}',
      'data: {"type":"message_stop"}',
    ].join('\n\n') + '\n\n';

    const events = await collect(parseAnthropicStream(toStream(sse)));

    // message_stop yields exactly one done; EOF must not duplicate it.
    expect(events).toEqual([
      { type: 'thinking', content: 'hmm' },
      { type: 'content', content: 'answer' },
      { type: 'done' },
    ]);
  });

  it('ignores thinking delta when currentBlockType is text', async () => {
    const sse = [
      'data: {"type":"content_block_start","content_block":{"type":"text"}}',
      'data: {"type":"content_block_delta","delta":{"thinking":"should be ignored"}}',
      'data: {"type":"content_block_delta","delta":{"text":"actual content"}}',
      'data: {"type":"message_stop"}',
    ].join('\n\n') + '\n\n';

    const events = await collect(parseAnthropicStream(toStream(sse)));

    // message_stop yields exactly one done; EOF must not duplicate it.
    expect(events).toEqual([
      { type: 'content', content: 'actual content' },
      { type: 'done' },
    ]);
  });

  it('reports truncation when the stream ends without message_stop', async () => {
    const sse = 'data: {"type":"content_block_delta","delta":{"text":"partial"}}\n\n';
    const events = await collect(parseAnthropicStream(toStream(sse)));

    expect(events.at(-1)).toMatchObject({ type: 'error' });
    expect(events.some((event) => event.type === 'done')).toBe(false);
  });

  it('handles [DONE] sentinel', async () => {
    const sse = 'data: [DONE]\n\n';
    const events = await collect(parseAnthropicStream(toStream(sse)));

    expect(events).toEqual([{ type: 'done' }]);
  });
});

// ── parseOllamaStream ──

describe('parseOllamaStream', () => {
  it('yields content from response field', async () => {
    const line = '{"response":"token","done":true}\n';
    const events = await collect(parseOllamaStream(toStream(line)));

    expect(events).toEqual([{ type: 'content', content: 'token' }, { type: 'done' }]);
  });

  it('yields thinking from thinking field', async () => {
    const line = '{"thinking":"reasoning","done":true}\n';
    const events = await collect(parseOllamaStream(toStream(line)));

    expect(events).toEqual([
      { type: 'thinking', content: 'reasoning' },
      { type: 'done' },
    ]);
  });

  it('yields done with usage when done is true', async () => {
    const line = '{"response":"","done":true,"eval_count":50,"prompt_eval_count":10}\n';
    const events = await collect(parseOllamaStream(toStream(line)));

    expect(events).toEqual([
      {
        type: 'done',
        usage: { inputTokens: 10, outputTokens: 50 },
      },
    ]);
  });

  it('yields done without usage when done is true and no eval_count', async () => {
    const line = '{"response":"","done":true}\n';
    const events = await collect(parseOllamaStream(toStream(line)));

    expect(events).toEqual([{ type: 'done', usage: undefined }]);
  });

  it('handles multiple tokens before done', async () => {
    const lines =
      '{"response":"hel","done":false}\n{"response":"lo","done":false}\n{"response":"","done":true}\n';
    const events = await collect(parseOllamaStream(toStream(lines)));

    expect(events).toEqual([
      { type: 'content', content: 'hel' },
      { type: 'content', content: 'lo' },
      { type: 'done' },
    ]);
  });

  it('yields thinking before content on same line', async () => {
    const line = '{"thinking":"pondering","response":"answer","done":true}\n';
    const events = await collect(parseOllamaStream(toStream(line)));

    expect(events).toEqual([
      { type: 'thinking', content: 'pondering' },
      { type: 'content', content: 'answer' },
      { type: 'done' },
    ]);
  });

  it('skips blank lines', async () => {
    const lines = '\n{"response":"x","done":false}\n\n{"response":"","done":true}\n';
    const events = await collect(parseOllamaStream(toStream(lines)));

    expect(events).toEqual([
      { type: 'content', content: 'x' },
      { type: 'done' },
    ]);
  });

  it('defaults prompt_eval_count to 0 when missing', async () => {
    const line = '{"response":"","done":true,"eval_count":30}\n';
    const events = await collect(parseOllamaStream(toStream(line)));

    expect(events).toEqual([
      {
        type: 'done',
        usage: { inputTokens: 0, outputTokens: 30 },
      },
    ]);
  });

  it('rejects malformed JSON instead of reporting a complete answer', async () => {
    const lines = 'not json\n{"response":"ok","done":false}\n{"response":"","done":true}\n';
    const events = await collect(parseOllamaStream(toStream(lines)));

    expect(events).toEqual([
      { type: 'error', error: expect.stringMatching(/malformed/) },
    ]);
  });
});

// ── parseThinkTagStream ──

describe('parseThinkTagStream', () => {
  it('yields thinking then content from <think/> tags', async () => {
    // Parser looks for <think then > to open, </think then > to close
    // Standard HTML-style tags: <think ...>content</think ...>
    const input = '<think/>reasoning</think/>output';
    const events = await collect(parseThinkTagStream(toStream(input)));

    expect(events).toEqual([
      { type: 'thinking', content: 'reasoning' },
      { type: 'content', content: 'output' },
      { type: 'done' },
    ]);
  });

  it('yields only content for text without tags', async () => {
    const input = 'just plain text';
    const events = await collect(parseThinkTagStream(toStream(input)));

    expect(events).toEqual([
      { type: 'content', content: 'just plain text' },
      { type: 'done' },
    ]);
  });

  it('properly parses <think/> with standard angle bracket closing', async () => {
    // Parser: <think then > to open, </think then > to close
    const input = '<think >inner thought</think >final output';
    const events = await collect(parseThinkTagStream(toStream(input)));

    expect(events).toEqual([
      { type: 'thinking', content: 'inner thought' },
      { type: 'content', content: 'final output' },
      { type: 'done' },
    ]);
  });

  it('flushes remaining buffer as thinking when inThinking is true at end', async () => {
    const input = '<think >unfinished reasoning';
    const events = await collect(parseThinkTagStream(toStream(input)));

    expect(events).toEqual([
      { type: 'thinking', content: 'unfinished reasoning' },
      { type: 'done' },
    ]);
  });

  it('flushes remaining buffer as content when not inThinking at end', async () => {
    const input = '<think >reasoned</think >remaining text';
    const events = await collect(parseThinkTagStream(toStream(input)));

    expect(events).toEqual([
      { type: 'thinking', content: 'reasoned' },
      { type: 'content', content: 'remaining text' },
      { type: 'done' },
    ]);
  });

  it('handles empty think tags', async () => {
    const input = '<think > </think >after';
    const events = await collect(parseThinkTagStream(toStream(input)));

    expect(events).toEqual([
      { type: 'thinking', content: ' ' },
      { type: 'content', content: 'after' },
      { type: 'done' },
    ]);
  });

  it('handles content before think tag', async () => {
    const input = 'prefix<think >thought</think >suffix';
    const events = await collect(parseThinkTagStream(toStream(input)));

    expect(events).toEqual([
      { type: 'content', content: 'prefix' },
      { type: 'thinking', content: 'thought' },
      { type: 'content', content: 'suffix' },
      { type: 'done' },
    ]);
  });
});

describe('stream integrity across chunk boundaries', () => {
  function splitAt(text: string, cut: number) {
    const bytes = new TextEncoder().encode(text);
    return new ReadableStream<Uint8Array>({ start(controller) {
      controller.enqueue(bytes.slice(0, cut));
      controller.enqueue(bytes.slice(cut));
      controller.close();
    } });
  }

  it('delivers content and usage on newline-free OpenAI tails', async () => {
    const text = 'data: {"choices":[{"delta":{"content":"🌊"},"finish_reason":"stop"}],"usage":{"prompt_tokens":5,"completion_tokens":4}}';
    for (let cut = 0; cut <= new TextEncoder().encode(text).length; cut++) {
      expect(await collect(parseOpenAIStream(splitAt(text, cut)))).toEqual([
        { type: 'content', content: '🌊' }, { type: 'done', usage: { inputTokens: 5, outputTokens: 4 } },
      ]);
    }
  });

  it('carries real Anthropic start and delta usage into a newline-free stop', async () => {
    const text = [
      'data: {"type":"message_start","message":{"usage":{"input_tokens":8,"output_tokens":1}}}',
      'data: {"type":"message_delta","usage":{"output_tokens":23}}',
      'data: {"type":"message_stop"}',
    ].join('\r\n\r\n');
    expect(await collect(parseAnthropicStream(toStream(text)))).toEqual([
      { type: 'done', usage: { inputTokens: 8, outputTokens: 23 } },
    ]);
  });

  it('keeps a final Ollama token and an explicitly zero output count', async () => {
    expect(await collect(parseOllamaStream(toStream('{"response":"ok","done":true,"eval_count":0,"prompt_eval_count":12}')))).toEqual([
      { type: 'content', content: 'ok' }, { type: 'done', usage: { inputTokens: 12, outputTokens: 0 } },
    ]);
  });

  it('does not label an incomplete native response as done', async () => {
    expect(await collect(parseOllamaStream(toStream('{"response":"a","done":false}')))).toEqual([
      { type: 'content', content: 'a' }, { type: 'error', error: expect.stringMatching(/truncated/) },
    ]);
  });

  it('reports upstream failures once, even when a sentinel follows', async () => {
    const error = [{ type: 'error', error: 'unavailable' }];
    expect(await collect(parseOpenAIStream(toStream('data: {"error":{"message":"unavailable"}}\n\ndata: [DONE]')))).toEqual(error);
    expect(await collect(parseOllamaStream(toStream('{"error":"unavailable"}')))).toEqual(error);
  });

  it('does not accept a token limit as a complete answer', async () => {
    for (const stream of [
      parseOpenAIStream(toStream('data: {"choices":[{"finish_reason":"length"}]}\ndata: [DONE]')),
      parseAnthropicStream(toStream('data: {"type":"message_delta","delta":{"stop_reason":"max_tokens"}}\ndata: {"type":"message_stop"}')),
      parseOllamaStream(toStream('{"done":true,"done_reason":"length"}')),
    ]) expect(await collect(stream)).toEqual([{type: 'error', error: expect.stringMatching(/truncated/) }]);
  });

  it('keeps thinking separate when opening or closing tags straddle any byte boundary', async () => {
    const text = '🌊<think/>hidden</think/>shown';
    for (let cut = 0; cut <= new TextEncoder().encode(text).length; cut++) {
      const events = await collect(parseThinkTagStream(splitAt(text, cut)));
      const join = (kind: string) => events.map(e => e.type === kind && 'content' in e ? e.content : '').join('');
      expect(join('thinking')).toBe('hidden');
      expect(join('content')).toBe('🌊shown');
      expect(events.at(-1)).toEqual({ type: 'done' });
    }
  });
});
