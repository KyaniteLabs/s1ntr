/**
 * Provider stream decoders. Treat the last unterminated line exactly like any
 * other frame, and never turn a broken or capped response into a completion.
 */
import type { StreamEvent, TokenUsage } from './ProviderTypes.js';
import { Logger } from '../utils/Logger.js';

async function* decodeChunks(body: ReadableStream<Uint8Array>): AsyncGenerator<string> {
  const reader = body.getReader();
  const decoder = new TextDecoder();
  let finished = false;
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) {
        finished = true;
        const tail = decoder.decode();
        if (tail) yield tail;
        return;
      }
      const text = decoder.decode(value, { stream: true });
      if (text) yield text;
    }
  } finally {
    // A sentinel or a consumer break can arrive before HTTP EOF.
    try {
      if (!finished) await reader.cancel();
    } catch (error) {
      Logger.warn('StreamParser', 'Failed to cancel unread response body', error);
    } finally {
      reader.releaseLock();
    }
  }
}

export async function* streamLines(body: ReadableStream<Uint8Array>): AsyncGenerator<string> {
  let pending = '';
  for await (const text of decodeChunks(body)) {
    const parts = text.split('\n');
    parts[0] = pending + parts[0];
    pending = parts.pop()!;
    for (const line of parts) yield line.trimEnd();
  }
  if (pending.trim()) yield pending.trimEnd();
}

function done(usage?: TokenUsage): StreamEvent {
  return usage ? { type: 'done', usage } : { type: 'done' };
}

function streamFailure(reason: unknown): StreamEvent | undefined {
  if (typeof reason !== 'string') return;
  switch (reason.toLowerCase()) {
    case 'max_output_tokens':
    case 'max_tokens':
    case 'length':
      return { type: 'error', error: 'stream-truncated: output token limit reached' };
    case 'content_filter':
    case 'error':
    case 'refusal':
      return { type: 'error', error: 'stream halted: ' + reason };
    default:
      return undefined;
  }
}

function malformed(provider: string): StreamEvent {
  return { type: 'error', error: provider + ' stream: malformed JSON frame' };
}

/** OpenAI, LM Studio and OpenRouter chat-completion SSE. */
export async function* parseOpenAIStream(body: ReadableStream<Uint8Array>): AsyncGenerator<StreamEvent> {
  let sawTerminal = false;
  let usage: TokenUsage | undefined;
  for await (const line of streamLines(body)) {
    if (!line.startsWith('data:')) continue;
    const data = line.slice(5).trim();
    if (!data) continue;
    if (data === '[DONE]') {
      yield done(usage);
      return;
    }

    let parsed;
    try {
      parsed = JSON.parse(data);
    } catch {
      yield malformed('OpenAI');
      return;
    }
    if (parsed?.error) {
      yield { type: 'error', error: String(parsed.error.message ?? parsed.error.type ?? parsed.error) };
      return;
    }
    const choice = parsed?.choices?.[0];
    const delta = choice?.delta;
    if (Array.isArray(delta?.reasoning_details)) {
      for (const detail of delta.reasoning_details) {
        if (detail?.text) yield { type: 'thinking', content: detail.text };
      }
    }
    if (delta?.reasoning_content) yield { type: 'thinking', content: delta.reasoning_content };
    if (delta?.content) yield { type: 'content', content: delta.content };
    // The usage-only chunk can arrive after the final choice.
    if (parsed?.usage) {
      const tokens = parsed.usage;
      const thinking = tokens.completion_tokens_details?.reasoning_tokens;
      usage = {
        inputTokens: tokens.prompt_tokens ?? 0,
        outputTokens: tokens.completion_tokens ?? 0,
        ...(thinking == null ? {} : { thinkingTokens: thinking }),
      };
    }
    const failure = streamFailure(choice?.finish_reason);
    if (failure) {
      yield failure;
      return;
    }
    if (choice?.finish_reason) sawTerminal = true;
  }
  yield sawTerminal ? done(usage)
    : { type: 'error', error: 'stream-truncated: upstream closed before [DONE] or finish_reason' };
}

/** Anthropic sends input usage with message_start and cumulative output usage with message_delta. */
export async function* parseAnthropicStream(body: ReadableStream<Uint8Array>): AsyncGenerator<StreamEvent> {
  let thinking = false;
  let usage: TokenUsage | undefined;
  for await (const line of streamLines(body)) {
    if (!line.startsWith('data:')) continue;
    const data = line.slice(5).trim();
    if (!data) continue;
    if (data === '[DONE]') {
      yield done(usage);
      return;
    }
    let parsed;
    try {
      parsed = JSON.parse(data);
    } catch {
      yield malformed('Anthropic');
      return;
    }
    const tokens = parsed?.message?.usage ?? parsed?.usage;
    if (tokens) {
      usage = {
        inputTokens: tokens.input_tokens ?? usage?.inputTokens ?? 0,
        outputTokens: tokens.output_tokens ?? usage?.outputTokens ?? 0,
      };
    }
    const failure = streamFailure(parsed?.delta?.stop_reason ?? parsed?.stop_reason);
    if (failure) {
      yield failure;
      return;
    }
    switch (parsed?.type) {
      case 'error':
        yield { type: 'error', error: String(parsed.error?.message ?? parsed.error?.type ?? 'anthropic stream error') };
        return;
      case 'content_block_start':
        thinking = parsed.content_block?.type === 'thinking';
        break;
      case 'content_block_delta':
        if (thinking && parsed.delta?.thinking) yield { type: 'thinking', content: parsed.delta.thinking };
        else if (parsed.delta?.text) yield { type: 'content', content: parsed.delta.text };
        break;
      case 'message_stop':
        yield done(usage);
        return;
    }
  }
  yield { type: 'error', error: 'stream-truncated: upstream closed before message_stop' };
}

/** Native Ollama /api/generate uses newline-delimited JSON. */
export async function* parseOllamaStream(body: ReadableStream<Uint8Array>): AsyncGenerator<StreamEvent> {
  for await (const line of streamLines(body)) {
    if (!line) continue;
    let parsed;
    try {
      parsed = JSON.parse(line);
    } catch {
      yield malformed('Ollama');
      return;
    }
    if (parsed?.error) {
      yield { type: 'error', error: String(parsed.error.message ?? parsed.error) };
      return;
    }
    if (parsed?.thinking) yield { type: 'thinking', content: parsed.thinking };
    if (parsed?.response) yield { type: 'content', content: parsed.response };
    const failure = streamFailure(parsed?.done_reason);
    if (failure) {
      yield failure;
      return;
    }
    if (parsed?.done === true) {
      yield done(parsed.eval_count == null && parsed.prompt_eval_count == null ? undefined : {
        inputTokens: parsed.prompt_eval_count ?? 0,
        outputTokens: parsed.eval_count ?? 0,
      });
      return;
    }
  }
  yield { type: 'error', error: 'stream-truncated: upstream closed before done=true' };
}

/** Split raw local reasoning tags even when a tag spans multiple network reads. */
export async function* parseThinkTagStream(body: ReadableStream<Uint8Array>): AsyncGenerator<StreamEvent> {
  let thinking = false;
  let buffer = '';
  for await (const chunk of decodeChunks(body)) {
    buffer += chunk;
    while (buffer) {
      const marker = thinking ? '</think' : '<think';
      const type = thinking ? 'thinking' : 'content';
      const start = buffer.indexOf(marker);
      if (start < 0) {
        // Only a suffix that could start the next marker must be retained.
        const lt = buffer.lastIndexOf('<');
        const end = lt >= 0 && marker.startsWith(buffer.slice(lt)) ? lt : buffer.length;
        if (end) yield { type, content: buffer.slice(0, end) };
        buffer = buffer.slice(end);
        break;
      }
      if (start) yield { type, content: buffer.slice(0, start) };
      buffer = buffer.slice(start);
      if (buffer.length > marker.length && !/[\s/>]/.test(buffer[marker.length])) {
        yield { type, content: marker };
        buffer = buffer.slice(marker.length);
        continue;
      }
      const close = buffer.indexOf('>');
      if (close < 0) break;
      buffer = buffer.slice(close + 1);
      thinking = !thinking;
    }
  }
  if (buffer) yield { type: thinking ? 'thinking' : 'content', content: buffer };
  yield { type: 'done' };
}
