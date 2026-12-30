import type { NormalizedThinking } from './ProviderTypes.js';
import { splitThinking } from '../llm/ModelOutput.js';
export function extractAnthropicThinking(response: unknown): NormalizedThinking {
  const resp = response as Record<string, unknown>;
  const contentBlocks = resp.content as Array<{ type: string; thinking?: string }> | undefined;
  if (!contentBlocks) { return { text: '', source: 'none' }; }
  const thinkingBlocks = contentBlocks.filter(b => b.type === 'thinking');
  if (thinkingBlocks.length === 0) { return { text: '', source: 'none' }; }
  const text = thinkingBlocks .map(b => b.thinking || '') .filter(t => t.length > 0) .join('\n');
  return { text, source: text ? 'thinking_blocks' : 'none', };
}
export function extractReasoningContent(response: unknown): NormalizedThinking {
  const resp = response as Record<string, unknown>;
  const choices = resp.choices as Array<{ message?: { reasoning_content?: string } }> | undefined;
  if (choices?.[0]?.message?.reasoning_content) {
    const text = choices[0].message.reasoning_content;
    return { text, source: text ? 'reasoning_content' : 'none', };
  }
  const reasoning = resp.reasoning_content as string | undefined;
  if (reasoning) { return { text: reasoning, source: 'reasoning_content' }; }
  return { text: '', source: 'none' };
}
export function extractOpenRouterThinking(response: unknown): NormalizedThinking {
  const resp = response as Record<string, unknown>;
  const choices = resp.choices as Array<{ message?: { reasoning?: string; reasoning_details?: Array<{ type: string; text?: string }> } }> | undefined;
  const details = choices?.[0]?.message?.reasoning_details;
  if (details && details.length > 0) {
    const text = details .filter(d => d.type === 'reasoning.text' || d.type === 'reasoning.summary') .map(d => d.text || '') .filter(t => t.length > 0) .join('\n');
    if (text) { return { text, source: 'reasoning_details' }; }
  }
  const reasoning = choices?.[0]?.message?.reasoning as string | undefined;
  if (reasoning) { return { text: reasoning, source: 'reasoning_details' }; }
  return { text: '', source: 'none' };
}
export function extractOllamaThinking(response: unknown): NormalizedThinking {
  const resp = response as Record<string, unknown>;
  const thinking = resp.thinking as string | undefined;
  if (thinking) { return { text: thinking, source: 'think_tags' }; }
  return { text: '', source: 'none' };
}
export function stripThinkTags(content: string): { content: string; thinking: string } {
  const reply = splitThinking(content);
  return { content: reply.answer.trim(), thinking: reply.thinking };
}
export function normalizeThinking(
  response: unknown, providerName: string,
): NormalizedThinking {
  switch (providerName) {
    case 'anthropic':
      return extractAnthropicThinking(response);
    case 'openrouter':
      return extractOpenRouterThinking(response);
    case 'ollama':
      return extractOllamaThinking(response);
    default:
      break;
  }
  const reasoningResult = extractReasoningContent(response);
  if (reasoningResult.source !== 'none') { return reasoningResult; }
  const resp = response as Record<string, unknown>;
  const choices = resp.choices as Array<{ message?: { content?: string } }> | undefined;
  const content = choices?.[0]?.message?.content || (resp.response as string) || '';
  const { thinking } = stripThinkTags(content);
  if (thinking) { return { text: thinking, source: 'think_tags' }; }
  return { text: '', source: 'none' };
}
