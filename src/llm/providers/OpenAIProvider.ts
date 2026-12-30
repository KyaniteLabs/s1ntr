import { Result, ok, err } from 'neverthrow';
import type { ProviderRequest, ProviderResponse, StreamEvent, TokenLogprob, } from '../ProviderTypes.js';
import { BaseProvider, effortReasoningWireMaxTokens, usesMaxCompletionTokens } from './BaseProvider.js';
import { CapabilityRegistry, type ModelCapabilities } from '../CapabilityRegistry.js';
import { acquireHostSlot } from '../hostConcurrency.js';
import { TIMEOUT_DEFAULT_MS } from '../../constants/limits.js';
import { normalizeThinking } from '../ThinkingNormalizer.js';
import { parseOpenAIStream } from '../StreamParser.js';
import { createLLMHttpError, describeUnreachableEndpoint, isTransientNetworkError, LLMError } from '../errors.js';
import { recordServerCost } from '../ProviderBudgetLedger.js';
import { hasThinkTags, splitThinking } from '../../llm/ModelOutput.js';
function buildOpenAIUserContent(req: ProviderRequest): unknown {
  if (!req.imageInputs || req.imageInputs.length === 0) return req.userPrompt;
  return [
    { type: 'text', text: req.userPrompt },
    ...req.imageInputs.flatMap(image => [
      ...(image.label
        ? [{ type: 'text' as const, text: `Evidence frame: ${image.label}` }]
        : []),
      {
        type: 'image_url' as const,
        image_url: {
          url: `data:${image.mimeType};base64,${image.dataBase64}`,
        },
      },
    ]),
  ];
}
export const LFM3_THINK_BUDGET = 8192;
export const LFM3_THINK_MIN = 256;
function promptTokenCeiling(req: ProviderRequest, systemContent: string): number { return Math.ceil((systemContent.length + req.userPrompt.length) / 3) + 1024 * (req.imageInputs?.length ?? 0) + 64; }
function lfm3Thinking(
  req: ProviderRequest, systemContent: string, answerTokens: number | undefined, slotTokens: number | undefined,
) {
  let think = Math.max(req.thinking?.budgetTokens ?? 0, LFM3_THINK_BUDGET);
  let answer = answerTokens;
  if (slotTokens !== undefined) {
    const room = slotTokens - promptTokenCeiling(req, systemContent);
    think = Math.max(Math.min(think, room - (answer ?? Math.floor(room / 2))), LFM3_THINK_MIN);
    if (answer !== undefined) answer = Math.max(Math.min(answer, room - think), 1);
  }
  const answerNote = answer === undefined ? '' : ` Your answer then has up to ${answer} tokens.`;
  return {
    fields: { chat_template_kwargs: { enable_thinking: true }, thinking_budget_tokens: think },
    maxTokens: answer === undefined ? undefined : think + answer,
    systemContent: `${systemContent}\n\nThink first, for up to ${think} tokens.${answerNote}`,
  };
}
function stripInlineThinking(content: string): string { return hasThinkTags(content) ? splitThinking(content).answer.trimStart() : content; }
function reserveReasoningHeadroom(
  req: ProviderRequest, systemContent: string, answerTokens: number | undefined, slotTokens: number | undefined, caps: ModelCapabilities,
): number | undefined {
  if (answerTokens === undefined) return undefined;
  const requestedBudget = req.thinking?.budgetTokens ?? 0;
  const floor = Math.max(requestedBudget, caps.thinkingBudgetFloor ?? 0);
  if (floor <= 0) return answerTokens;
  let wire = Math.trunc(answerTokens) + Math.trunc(floor);
  if (caps.maxOutputTokens !== undefined && Number.isFinite(caps.maxOutputTokens) && caps.maxOutputTokens >= 1) { wire = Math.min(wire, Math.trunc(caps.maxOutputTokens)); }
  if (slotTokens !== undefined) {
    const room = slotTokens - promptTokenCeiling(req, systemContent);
    if (room > 0) wire = Math.min(wire, room);
  }
  return Math.max(1, wire);
}
async function* finalReasoningStrippedContent(events: AsyncGenerator<StreamEvent>): AsyncGenerator<StreamEvent> {
  let text = '';
  const flush = function* (): Generator<StreamEvent> {
    const final = stripInlineThinking(text);
    text = '';
    if (final) yield { type: 'content', content: final };
  };
  for await (const event of events) {
    if (event.type === 'content') {
      text += event.content;
      continue;
    }
    if (event.type === 'done' || event.type === 'error') yield* flush();
    yield event;
  }
  yield* flush();
}
const PREFIX_THOUGHT_TOKENS = ['<think', '<|thought', '<thought'];
function opensInlineThinkingPrefix(trimmed: string): boolean {
  const lower = trimmed.toLowerCase();
  return hasThinkTags(trimmed) || PREFIX_THOUGHT_TOKENS.some((tok) => lower.startsWith(tok));
}
async function* incrementalThinkingStrippedStream(events: AsyncGenerator<StreamEvent>): AsyncGenerator<StreamEvent> {
  let mode: 'probe' | 'passthrough' | 'buffer' = 'probe';
  let buffer = '';
  const flushBuffer = function* (): Generator<StreamEvent> {
    if (!buffer) return;
    const out = mode === 'buffer' ? stripInlineThinking(buffer) : buffer;
    buffer = '';
    if (out) yield { type: 'content', content: out };
  };
  for await (const event of events) {
    if (event.type !== 'content') {
      if (event.type === 'done' || event.type === 'error') yield* flushBuffer();
      yield event;
      continue;
    }
    if (mode === 'passthrough') {
      yield event;
      continue;
    }
    buffer += event.content;
    if (mode === 'buffer') continue;
    const trimmed = buffer.trimStart();
    if (!trimmed) continue;
    if (opensInlineThinkingPrefix(trimmed)) {
      mode = 'buffer';
      continue;
    }
    if (!trimmed.startsWith('<') || trimmed.length >= 24) {
      mode = 'passthrough';
      yield* flushBuffer();
    }
  }
  yield* flushBuffer();
}
function normalizeMessageContent(content: unknown): string {
  if (typeof content === 'string') return content;
  if (Array.isArray(content)) {
    return content
      .map((part) => {
        if (typeof part === 'string') return part;
        if (part && typeof part === 'object') {
          const text = (part as { text?: unknown }).text;
          if (typeof text === 'string') return text;
        }
        return '';
      })
      .filter(Boolean)
      .join('\n');
  }
  if (content && typeof content === 'object') {
    const text = (content as { text?: unknown }).text;
    if (typeof text === 'string') return text;
  }
  return '';
}
function summarizeOpenAIResponse(data: unknown): string {
  if (!data || typeof data !== 'object') return 'non-object response';
  const record = data as Record<string, unknown>;
  const choices = Array.isArray(record.choices) ? record.choices : [];
  const choice = choices[0] as Record<string, unknown> | undefined;
  const message = choice?.message as Record<string, unknown> | undefined;
  const rawContent = message?.content;
  const contentKind = Array.isArray(rawContent) ? 'array' : typeof rawContent;
  const finishReason = typeof choice?.finish_reason === 'string' ? choice.finish_reason : 'unknown';
  const reasoningContent = typeof message?.reasoning_content === 'string'
    ? message.reasoning_content.slice(0, 120)
    : typeof record.reasoning_content === 'string' ? record.reasoning_content.slice(0, 120) : '';
  return `choices=${choices.length}, finish_reason=${finishReason}, content_kind=${contentKind}, reasoning_present=${reasoningContent ? 'yes' : 'no'}, snippet=${JSON.stringify(rawContent).slice(0, 200)}`;
}
function parseOpenAITokenLogprobs(raw: unknown): TokenLogprob[] | undefined {
  if (!raw || typeof raw !== 'object') return undefined;
  const content = (raw as { content?: unknown }).content;
  if (!Array.isArray(content) || content.length === 0) return undefined;
  const parsed: TokenLogprob[] = [];
  for (const item of content) {
    if (!item || typeof item !== 'object') continue;
    const entry = item as { token?: unknown; logprob?: unknown; bytes?: unknown; top_logprobs?: unknown };
    if (typeof entry.token !== 'string' || typeof entry.logprob !== 'number' || !Number.isFinite(entry.logprob)) continue;
    const topLogprobs = Array.isArray(entry.top_logprobs)
      ? entry.top_logprobs
        .filter((t): t is { token: string; logprob: number; bytes?: number[] } =>
          Boolean(t) && typeof t === 'object'
          && typeof (t as { token?: unknown }).token === 'string'
          && typeof (t as { logprob?: unknown }).logprob === 'number'
          && Number.isFinite((t as { logprob: number }).logprob))
        .map(t => ({
          token: t.token,
          logprob: t.logprob,
          ...(Array.isArray(t.bytes) ? { bytes: t.bytes.filter((b): b is number => typeof b === 'number' && Number.isFinite(b)) } : {}),
        }))
      : undefined;
    parsed.push({
      token: entry.token,
      logprob: entry.logprob,
      ...(Array.isArray(entry.bytes) ? { bytes: entry.bytes.filter((b): b is number => typeof b === 'number' && Number.isFinite(b)) } : {}),
      ...(topLogprobs && topLogprobs.length > 0 ? { topLogprobs } : {}),
    });
  }
  return parsed.length > 0 ? parsed : undefined;
}
function isOpenAIDirectHost(baseUrl: string | undefined): boolean {
  try {
    return new URL(baseUrl ?? '').hostname.toLowerCase() === 'api.openai.com';
  } catch { return false; }
}
export class OpenAIProvider extends BaseProvider {
  readonly name = 'openai';
  get capabilities(): ModelCapabilities { return CapabilityRegistry.getCapabilities(this.config.model); }
  private get isLFM3(): boolean {
    return /lfm3/i.test(this.config.model) && !CapabilityRegistry.isDecisionModel(this.config.model);
  }
  private get shouldStripInlineThinking(): boolean { return this.isLFM3 || this.capabilities.thinking; }
  private get needsNonLfm3ReasoningHeadroom(): boolean {
    if (this.isLFM3) return false;
    return typeof this.capabilities.thinkingBudgetFloor === 'number' && this.capabilities.thinkingBudgetFloor > 0
      && !isOpenAIDirectHost(this.config.baseUrl);
  }
  private slotTokens?: Promise<number | undefined>;
  private readSlotTokens(): Promise<number | undefined> {
    this.slotTokens ??= fetch(new URL('/props', this.config.baseUrl), { signal: AbortSignal.timeout(3000) }) .then(async (response) => {
      if (!response.ok) {
        await response.body?.cancel().catch(() => undefined);
        return undefined;
      }
      return response.json();
    })
      .then((props: { default_generation_settings?: { n_ctx?: unknown } } | undefined) => {
        const nCtx = props?.default_generation_settings?.n_ctx;
        return typeof nCtx === 'number' && nCtx > 0 ? nCtx : undefined;
      })
      .catch(() => undefined);
    return this.slotTokens;
  }
  private async lfm3For(req: ProviderRequest, systemContent: string) {
    if (!this.isLFM3) return null;
    return lfm3Thinking(req, systemContent, req.maxTokens ?? this.config.maxTokens, await this.readSlotTokens());
  }
  private async computeWireMaxTokens(req: ProviderRequest, systemContent: string): Promise<number | undefined> {
    const answerTokens = req.maxTokens ?? this.config.maxTokens;
    if (this.needsNonLfm3ReasoningHeadroom && req.thinking?.enabled !== false && answerTokens !== undefined) {
      const slotTokens = await this.readSlotTokens();
      return reserveReasoningHeadroom(req, systemContent, answerTokens, slotTokens, this.capabilities);
    }
    return effortReasoningWireMaxTokens(answerTokens, req.thinking, this.capabilities);
  }
  protected async generateImpl(req: ProviderRequest): Promise<Result<ProviderResponse, LLMError>> {
    try {
      const url = `${this.config.baseUrl}/chat/completions`;
      const headers: Record<string, string> = { 'Content-Type': 'application/json', };
      if (this.config.apiKey) {
        headers['Authorization'] = `Bearer ${this.config.apiKey}`;
      }
      if (this.config.baseUrl.includes('kimi.com')) { headers['User-Agent'] = 'claude-code/1.0'; }
      const baseSystem = (req.systemPrompt || '').trim() || 'You are a helpful assistant.';
      const lfm3 = await this.lfm3For(req, baseSystem);
      const maxTokensValue = lfm3 ? lfm3.maxTokens : await this.computeWireMaxTokens(req, baseSystem);
      const systemContent = lfm3?.systemContent ?? baseSystem;
      const body: Record<string, unknown> = {
        model: this.config.model,
        messages: [{ role: 'system', content: systemContent }, { role: 'user', content: buildOpenAIUserContent(req) },],
        temperature: this.capabilities.temperatureFixed ?? req.temperature ?? this.config.temperature,
      };
      const isKiloGateway = (this.config.baseUrl || '').toLowerCase().includes('kilo.ai');
      if (req.jsonMode && this.capabilities.jsonMode && !isKiloGateway) { body.response_format = { type: 'json_object' }; }
      if (maxTokensValue !== undefined) { body[usesMaxCompletionTokens(this.config.model) ? 'max_completion_tokens' : 'max_tokens'] = maxTokensValue; }
      if (req.logprobs !== undefined) { body.logprobs = req.logprobs; }
      if (req.logprobs !== false && req.topLogprobs !== undefined && Number.isFinite(req.topLogprobs)) {
        body.top_logprobs = Math.max(0, Math.min(20, Math.trunc(req.topLogprobs)));
        if (req.logprobs === undefined) body.logprobs = true;
      }
      if (lfm3) { Object.assign(body, lfm3.fields); } else if (req.thinking?.enabled && this.capabilities.thinking) {
        const effort = req.thinking.effort || 'medium';
        body.reasoning_effort = effort;
        if (!isOpenAIDirectHost(this.config.baseUrl)) body.reasoning = { effort };
      } else if (!this.capabilities.thinking && this.capabilities.thinkingStyle === 'none') {
        const base = (this.config.baseUrl || '').toLowerCase();
        if (base.includes('kimi.com') || base.includes('moonshot.cn') || base.includes('moonshot.ai')) {
          body.thinking = { type: 'disabled' };
          body.temperature = 0.6;
        }
      }
      if (req.tools && req.tools.length > 0 && this.capabilities.toolUse) {
        body.tools = req.tools.map(t => ({ type: 'function', function: { name: t.name, description: t.description, parameters: t.parameters, }, }));
      }
      if (req.toolResults && req.toolResults.length > 0) {
        const messages = body.messages as Array<Record<string, unknown>>;
        for (const tr of req.toolResults) {
          messages.push({
            role: 'assistant',
            content: '',
            tool_calls: [{ id: tr.toolCallId, type: 'function', function: { name: tr.toolCall?.name || 'tool', arguments: tr.toolCall?.arguments || '{}', }, }],
          });
          messages.push({ role: 'tool', tool_call_id: tr.toolCallId, content: tr.result, });
        }
      }
      const releaseSlot = await acquireHostSlot(url, req.signal);
      let response: Response;
      let data: unknown;
      try {
        const signal = this.withTimeout(req.signal, this.config.timeout || TIMEOUT_DEFAULT_MS);
        response = await this.limitedFetch(url, { method: 'POST', headers, body: JSON.stringify(body), signal, });
        if (!response.ok) {
          return err(await createLLMHttpError({ provider: this.name, model: this.config.model, endpoint: url, response, label: 'OpenAI API error', }));
        }
        data = await response.json();
      } finally {
        releaseSlot();
      }
      const payload = data as {
        choices?: Array<{ message?: { content?: unknown; reasoning_content?: string; tool_calls?: Array<{ id: string; function: { name: string; arguments: string } }> }; finish_reason?: string; logprobs?: unknown }>;
        usage?: { prompt_tokens?: number; completion_tokens?: number; reasoning_tokens?: number; estimated_cost?: number; completion_tokens_details?: { reasoning_tokens?: number } };
        model?: string;
      };
      const thinking = normalizeThinking(payload, 'openai');
      const thinkingText = typeof thinking.text === 'string' ? thinking.text : '';
      const choices = payload.choices as Array<{ message?: { content?: unknown; reasoning_content?: string; tool_calls?: Array<{ id: string; function: { name: string; arguments: string }; }>; }; finish_reason?: string; logprobs?: unknown; }> | undefined;
      const choice = choices?.[0];
      const tokenLogprobs = parseOpenAITokenLogprobs(choice?.logprobs);
      const rawContent = normalizeMessageContent(choice?.message?.content);
      const inlineThink = hasThinkTags(rawContent) ? splitThinking(rawContent) : null;
      const content = this.shouldStripInlineThinking || inlineThink ? (inlineThink ? inlineThink.answer.trimStart() : stripInlineThinking(rawContent)) : rawContent;
      const effectiveThinking = thinking.source !== 'none'
        ? { ...thinking, text: thinkingText }
        : inlineThink && inlineThink.thinking ? { source: 'think_tags' as const, text: inlineThink.thinking } : undefined;
      const usage = payload.usage as { prompt_tokens?: number; completion_tokens?: number; reasoning_tokens?: number; estimated_cost?: number; completion_tokens_details?: { reasoning_tokens?: number }; } | undefined;
      if (usage && typeof usage.estimated_cost === 'number') { recordServerCost(this.config.baseUrl, usage.estimated_cost); }
      const reasoningTokens = usage?.completion_tokens_details?.reasoning_tokens ?? usage?.reasoning_tokens;
      let toolCalls: import('../ProviderTypes.js').ToolCallResult[] | undefined;
      let finishReason: import('../ProviderTypes.js').ProviderResponse['finishReason'] = 'stop';
      if (choice?.message?.tool_calls && choice.message.tool_calls.length > 0) {
        toolCalls = choice.message.tool_calls.map(tc => ({ id: tc.id, name: tc.function.name, arguments: tc.function.arguments, }));
        finishReason = 'tool_calls';
      }
      if (choice?.finish_reason === 'tool_calls') { finishReason = 'tool_calls'; } else if (choice?.finish_reason === 'length') { finishReason = 'length'; }
      const hasToolCalls = !!(toolCalls && toolCalls.length > 0);
      const hasContent = content.length > 0 || hasToolCalls;
      if (!hasContent) {
        const starvedInReasoning = finishReason === 'length' && (thinking.source !== 'none' || Boolean(inlineThink && !inlineThink.thinkClosed) || Boolean(effectiveThinking?.text));
        return ok({
          content,
          thinking: effectiveThinking,
          model: payload.model || this.config.model,
          success: false,
          ...(starvedInReasoning ? { failureClass: 'reasoning-exhausted' as const } : {}),
          error: starvedInReasoning
            ? `wire_protocol_budget:thinking_starvation — reasoning exhausted output budget (${summarizeOpenAIResponse(data)})`
            : `OpenAI-compatible provider returned no usable content (${summarizeOpenAIResponse(data)})`,
          usage: usage ? { inputTokens: usage.prompt_tokens || 0, outputTokens: usage.completion_tokens || 0, thinkingTokens: typeof reasoningTokens === 'number' ? reasoningTokens : undefined, } : undefined,
          toolCalls,
          finishReason,
        });
      }
      return ok({
        content,
        thinking: effectiveThinking,
        model: payload.model || this.config.model,
        success: hasContent,
        usage: usage ? { inputTokens: usage.prompt_tokens || 0, outputTokens: usage.completion_tokens || 0, thinkingTokens: typeof reasoningTokens === 'number' ? reasoningTokens : undefined, } : undefined,
        toolCalls,
        finishReason,
        ...(tokenLogprobs ? { tokenLogprobs } : {}),
      });
    } catch (error) {
      const message = describeUnreachableEndpoint(error, this.config.baseUrl) ?? (error instanceof Error ? error.message : 'Unknown error');
      return err(new LLMError(message, this.name, undefined, isTransientNetworkError(error), {
        model: this.config.model,
        endpoint: `${this.config.baseUrl}/chat/completions`,
      }));
    }
  }
  protected async *streamImpl(req: ProviderRequest): AsyncGenerator<StreamEvent> {
    const url = `${this.config.baseUrl}/chat/completions`;
    const headers: Record<string, string> = { 'Content-Type': 'application/json', };
    if (this.config.apiKey) {
      headers['Authorization'] = `Bearer ${this.config.apiKey}`;
    }
    if (this.config.baseUrl.includes('kimi.com')) { headers['User-Agent'] = 'claude-code/1.0'; }
    const baseSystemStream = (req.systemPrompt || '').trim() || 'You are a helpful assistant.';
    const lfm3 = await this.lfm3For(req, baseSystemStream);
    const maxTokensValueStream = lfm3 ? lfm3.maxTokens : await this.computeWireMaxTokens(req, baseSystemStream);
    const systemContentStream = lfm3?.systemContent ?? baseSystemStream;
    const body: Record<string, unknown> = {
      model: this.config.model,
      messages: [{ role: 'system', content: systemContentStream }, { role: 'user', content: buildOpenAIUserContent(req) },],
      temperature: this.capabilities.temperatureFixed ?? req.temperature ?? this.config.temperature,
      stream: true,
    };
    const isKiloGatewayStream = (this.config.baseUrl || '').toLowerCase().includes('kilo.ai');
    if (req.jsonMode && this.capabilities.jsonMode && !isKiloGatewayStream) { body.response_format = { type: 'json_object' }; }
    if (maxTokensValueStream !== undefined) { body[usesMaxCompletionTokens(this.config.model) ? 'max_completion_tokens' : 'max_tokens'] = maxTokensValueStream; }
    if (lfm3) { Object.assign(body, lfm3.fields); } else if (req.thinking?.enabled && this.capabilities.thinking) {
      const effort = req.thinking.effort || 'medium';
      body.reasoning_effort = effort;
      if (!isOpenAIDirectHost(this.config.baseUrl)) body.reasoning = { effort };
    } else if (!this.capabilities.thinking && this.capabilities.thinkingStyle === 'none') {
      const base = (this.config.baseUrl || '').toLowerCase();
      if (base.includes('kimi.com') || base.includes('moonshot.cn') || base.includes('moonshot.ai')) {
        body.thinking = { type: 'disabled' };
        body.temperature = 0.6;
      }
    }
    const releaseSlot = await acquireHostSlot(url, req.signal);
    try {
      const signal = this.withTimeout(req.signal, this.config.timeout || TIMEOUT_DEFAULT_MS);
      const response = await this.limitedFetch(url, { method: 'POST', headers, body: JSON.stringify(body), signal, });
      if (!response.ok) {
        await response.body?.cancel().catch(() => undefined);
        yield { type: 'error', error: `OpenAI API error ${response.status}` };
        return;
      }
      if (!response.body) {
        yield { type: 'error', error: 'No response body' };
        return;
      }
      const events = parseOpenAIStream(response.body);
      if (this.isLFM3) { yield* finalReasoningStrippedContent(events); } else if (this.capabilities.thinking) { yield* incrementalThinkingStrippedStream(events); } else { yield* events; }
    } finally {
      releaseSlot();
    }
  }
}
