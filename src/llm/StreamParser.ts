import type { StreamEvent, TokenUsage } from './ProviderTypes.js';
import { Logger } from '../utils/Logger.js';
function malformedChunkCounter(provider: string) {
  let malformed = 0;
  let parsed = 0;
  return {
    ok: () => { parsed += 1; },
    bad: (err: unknown) => {
      malformed += 1;
      Logger.debug('StreamParser', `Failed to parse ${provider} stream JSON chunk:`, err);
    },
    report: (): StreamEvent | null => {
      if (malformed === 0) return null;
      Logger.warn('StreamParser', `${provider} stream: dropped ${malformed} of ${malformed + parsed} chunks (malformed JSON); the reply may be shorter than the model wrote`);
      return parsed === 0
        ? { type: 'error', error: `stream-unreadable: all ${malformed} ${provider} stream chunks were malformed` }
        : null;
    },
  };
}
export async function* parseOpenAIStream(
  body: ReadableStream<Uint8Array>,
): AsyncGenerator<StreamEvent> {
  const reader = body.getReader();
  const decoder = new TextDecoder();
  let buffer = '';
  let sawTerminal = false;
  let eof = false;
  const chunks = malformedChunkCounter('OpenAI');
  const parseSseLine = function* (line: string): Generator<StreamEvent, boolean> {
    if (!line.startsWith('data:')) return false;
    const data = line.slice(5).trim();
    if (data === '[DONE]') {
      const unreadable = chunks.report();
      if (unreadable) { yield unreadable; return true; }
      yield { type: 'done' };
      return true;
    }
    try {
      const parsed = JSON.parse(data);
      if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
        throw new Error('OpenAI stream JSON chunk must be an object');
      }
      chunks.ok();
      if (parsed.error) {
        const detail = parsed.error?.message ?? parsed.error?.code ?? (typeof parsed.error === 'string' ? parsed.error : JSON.stringify(parsed.error));
        yield { type: 'error', error: String(detail) };
        return true;
      }
      const delta = parsed.choices?.[0]?.delta;
      if (parsed.choices?.[0]?.finish_reason) sawTerminal = true;
      if (delta) {
        if (delta.reasoning_details) {
          for (const detail of delta.reasoning_details) {
            if (detail.text) { yield { type: 'thinking', content: detail.text }; }
          }
        }
        if (delta.reasoning_content) { yield { type: 'thinking', content: delta.reasoning_content }; }
        if (delta.content) { yield { type: 'content', content: delta.content }; }
      }
    } catch (err) { chunks.bad(err); }
    return false;
  };
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) { eof = true; break; }
      buffer += decoder.decode(value, { stream: true });
      const lines = buffer.split('\n');
      buffer = lines.pop() || '';
      for (const line of lines) {
        const stopped = yield* parseSseLine(line);
        if (stopped) return;
      }
    }
    buffer += decoder.decode();
    if (buffer.trim().length > 0) {
      const stopped = yield* parseSseLine(buffer.trimEnd());
      if (stopped) return;
    }
  } finally {
    if (!eof) { try { await reader.cancel(); } catch { /* ignore cancel error */ } }
    reader.releaseLock();
  }
  const unreadable = chunks.report();
  if (unreadable) { yield unreadable; return; }
  if (!sawTerminal) {
    yield { type: 'error', error: 'stream-truncated: upstream closed before [DONE] or finish_reason' };
    return;
  }
  yield { type: 'done' };
}
export async function* parseAnthropicStream(
  body: ReadableStream<Uint8Array>,
): AsyncGenerator<StreamEvent> {
  const reader = body.getReader();
  const decoder = new TextDecoder();
  let buffer = '';
  let currentBlockType: 'thinking' | 'text' | null = null;
  let sawStop = false;
  let eof = false;
  const chunks = malformedChunkCounter('Anthropic');
  const parseSseLine = function* (line: string): Generator<StreamEvent, boolean> {
    if (!line.startsWith('data:')) return false;
    const data = line.slice(5).trim();
    if (data === '[DONE]') {
      const unreadable = chunks.report();
      if (unreadable) { yield unreadable; return true; }
      if (!sawStop) yield { type: 'done' };
      return true;
    }
    try {
      const parsed = JSON.parse(data);
      if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
        throw new Error('Anthropic stream JSON chunk must be an object');
      }
      chunks.ok();
      if (parsed.type === 'error' || parsed.error) {
        const detail = parsed.error?.message ?? parsed.error?.type ?? (typeof parsed.error === 'string' ? parsed.error : 'anthropic stream error');
        yield { type: 'error', error: String(detail) };
        return true;
      }
      if (parsed.type === 'content_block_start') {
        const block = parsed.content_block as { type: string } | undefined;
        if (block?.type === 'thinking') { currentBlockType = 'thinking'; } else { currentBlockType = 'text'; }
      }
      if (parsed.type === 'content_block_delta') {
        const delta = parsed.delta as { thinking?: string; text?: string } | undefined;
        if (delta?.thinking && currentBlockType === 'thinking') { yield { type: 'thinking', content: delta.thinking }; } else if (delta?.text) { yield { type: 'content', content: delta.text }; }
      }
      if (parsed.type === 'message_stop') {
        sawStop = true;
        const usage = parsed.message?.usage as { input_tokens: number; output_tokens: number } | undefined;
        if (usage) { yield { type: 'done', usage: { inputTokens: usage.input_tokens, outputTokens: usage.output_tokens, }, }; } else { yield { type: 'done' }; }
      }
    } catch (err) { chunks.bad(err); }
    return false;
  };
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) { eof = true; break; }
      buffer += decoder.decode(value, { stream: true });
      const lines = buffer.split('\n');
      buffer = lines.pop() || '';
      for (const line of lines) {
        const stopped = yield* parseSseLine(line);
        if (stopped) return;
      }
    }
    buffer += decoder.decode();
    if (buffer.trim().length > 0) {
      const stopped = yield* parseSseLine(buffer.trimEnd());
      if (stopped) return;
    }
  } finally {
    if (!eof) { try { await reader.cancel(); } catch { /* ignore cancel error */ } }
    reader.releaseLock();
  }
  const unreadable = chunks.report();
  if (unreadable) { yield unreadable; return; }
  if (!sawStop) {
    yield { type: 'error', error: 'stream-truncated: upstream closed before message_stop' };
    return;
  }
  // message_stop already emitted done; do not emit a duplicate.
}
export async function* parseOllamaStream(
  body: ReadableStream<Uint8Array>,
): AsyncGenerator<StreamEvent> {
  const reader = body.getReader();
  const decoder = new TextDecoder();
  let buffer = '';
  let sawDone = false;
  let eof = false;
  const chunks = malformedChunkCounter('Ollama');
  const parseLine = function* (trimmed: string): Generator<StreamEvent, boolean> {
    try {
      const parsed = JSON.parse(trimmed);
      if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
        throw new Error('Ollama stream JSON chunk must be an object');
      }
      chunks.ok();
      if (parsed.error) {
        const detail = typeof parsed.error === 'string' ? parsed.error : (parsed.error?.message ?? JSON.stringify(parsed.error));
        yield { type: 'error', error: String(detail) };
        return true;
      }
      if (parsed.thinking) { yield { type: 'thinking', content: parsed.thinking }; }
      if (parsed.response) { yield { type: 'content', content: parsed.response }; }
      if (parsed.done === true) {
        sawDone = true;
        const usage: TokenUsage | undefined = parsed.eval_count ? { inputTokens: parsed.prompt_eval_count || 0, outputTokens: parsed.eval_count || 0, } : undefined;
        yield { type: 'done', usage };
        return true;
      }
    } catch (err) { chunks.bad(err); }
    return false;
  };
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) { eof = true; break; }
      buffer += decoder.decode(value, { stream: true });
      const lines = buffer.split('\n');
      buffer = lines.pop() || '';
      for (const line of lines) {
        const trimmed = line.trim();
        if (!trimmed) continue;
        const stopped = yield* parseLine(trimmed);
        if (stopped) return;
      }
    }
    buffer += decoder.decode();
    const tail = buffer.trim();
    if (tail) {
      const stopped = yield* parseLine(tail);
      if (stopped) return;
    }
  } finally {
    if (!eof) { try { await reader.cancel(); } catch { /* ignore cancel error */ } }
    reader.releaseLock();
  }
  const unreadable = chunks.report();
  if (unreadable) { yield unreadable; return; }
  if (!sawDone) {
    yield { type: 'error', error: 'stream-truncated: Ollama stream closed before done:true' };
    return;
  }
  yield { type: 'done' };
}
function trailingTagPrefixLength(text: string, tag: string): number {
  const max = Math.min(text.length, tag.length - 1);
  for (let len = max; len >= 1; len -= 1) {
    if (text.endsWith(tag.slice(0, len))) return len;
  }
  return 0;
}
export async function* parseThinkTagStream(
  body: ReadableStream<Uint8Array>,
): AsyncGenerator<StreamEvent> {
  const reader = body.getReader();
  const decoder = new TextDecoder();
  let inThinking = false;
  let buffer = '';
  let eof = false;
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) { eof = true; break; }
      buffer += decoder.decode(value, { stream: true });
      while (true) {
        if (!inThinking) {
          const thinkStart = buffer.indexOf('<think');
          if (thinkStart === -1) {
            const hold = trailingTagPrefixLength(buffer, '<think');
            const emitLen = buffer.length - hold;
            if (emitLen > 0) {
              yield { type: 'content', content: buffer.slice(0, emitLen) };
              buffer = buffer.slice(emitLen);
            }
            break;
          }
          if (thinkStart > 0) { yield { type: 'content', content: buffer.slice(0, thinkStart) }; }
          const tagEnd = buffer.indexOf('>', thinkStart);
          if (tagEnd === -1) {
            buffer = buffer.slice(thinkStart);
            break;
          }
          inThinking = true;
          buffer = buffer.slice(tagEnd + 1);
        } else {
          const thinkEnd = buffer.indexOf('</think');
          if (thinkEnd === -1) {
            const hold = trailingTagPrefixLength(buffer, '</think');
            const emitLen = buffer.length - hold;
            if (emitLen > 0) {
              yield { type: 'thinking', content: buffer.slice(0, emitLen) };
              buffer = buffer.slice(emitLen);
            }
            break;
          }
          if (thinkEnd > 0) { yield { type: 'thinking', content: buffer.slice(0, thinkEnd) }; }
          const tagEnd = buffer.indexOf('>', thinkEnd);
          if (tagEnd === -1) {
            buffer = buffer.slice(thinkEnd);
            break;
          }
          inThinking = false;
          buffer = buffer.slice(tagEnd + 1);
        }
      }
    }
    buffer += decoder.decode();
  } finally {
    if (!eof) { try { await reader.cancel(); } catch { /* ignore cancel error */ } }
    reader.releaseLock();
  }
  if (buffer.length > 0) {
    if (inThinking) { yield { type: 'thinking', content: buffer }; } else { yield { type: 'content', content: buffer }; }
  }
  yield { type: 'done' };
}
