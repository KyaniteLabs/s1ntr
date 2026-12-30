export interface ThinkingConfig { enabled: boolean; budgetTokens?: number; effort?: 'low' | 'medium' | 'high' | 'xhigh' | 'max'; }
export interface ToolDefinition { name: string; description: string; parameters: Record<string, unknown>; }
export interface ToolCallResult { id: string; name: string; arguments: string; }
export interface ToolResultMessage { toolCallId: string; result: string; isError?: boolean; toolCall?: ToolCallResult; }
export interface ProviderImageInput { mimeType: string; dataBase64: string; width?: number; height?: number; label?: string; }
export type PaidProviderCallerClass =
  | 'studio' | 'cli' | 'script' | 'retry' | 'creative' | 'domain-smoke' | 'assimilate' | 'dream' | 'autoresearch' | 'independent-review' | 'product-review' | 'recovery';
export interface PreSpendCallContext { slotId: string; purpose: 'product' | 'sol-review-bootstrap'; callerClass: PaidProviderCallerClass; }
export interface TopLogprobEntry { token: string; logprob: number; bytes?: number[]; }
export interface TokenLogprob { token: string; logprob: number; bytes?: number[]; topLogprobs?: TopLogprobEntry[]; }
export interface ProviderRequest {
  systemPrompt: string;
  userPrompt: string;
  temperature?: number;
  maxTokens?: number;
  thinking?: ThinkingConfig;
  signal?: AbortSignal;
  tools?: ToolDefinition[];
  toolResults?: ToolResultMessage[];
  imageInputs?: ProviderImageInput[];
  jsonMode?: boolean;
  logprobs?: boolean;
  topLogprobs?: number;
  preSpend?: PreSpendCallContext;
}
export interface NormalizedThinking { text: string; source: | 'thinking_blocks' | 'reasoning_content' | 'think_tags' | 'reasoning_details' | 'none'; budgetUsed?: number; }
export interface TokenUsage { inputTokens: number; outputTokens: number; thinkingTokens?: number; }
export interface ProviderResponse {
  content: string;
  thinking?: NormalizedThinking;
  usage?: TokenUsage;
  model: string;
  success: boolean;
  error?: string;
  toolCalls?: ToolCallResult[];
  finishReason?: 'stop' | 'tool_calls' | 'length' | 'error';
  failureClass?: 'reasoning-exhausted';
  tokenLogprobs?: TokenLogprob[];
}
export type StreamEvent =
  | { type: 'thinking'; content: string }
  | { type: 'content'; content: string }
  | { type: 'tool_call'; toolCallId: string; toolName: string; arguments: string }
  | { type: 'done'; usage?: TokenUsage }
  | { type: 'error'; error: string };
export interface ProviderConfig {
  baseUrl: string;
  logicalProvider?: string;
  glmCodingPlanSeat?: boolean;
  minimaxTokenPlanSeat?: boolean;
  apiKey?: string;
  model: string;
  temperature?: number;
  maxTokens?: number;
  timeout?: number;
  headers?: Record<string, string>;
}
export interface ProviderCapabilities {
  thinking: boolean;
  streaming: boolean;
  jsonMode: boolean;
  toolUse: boolean;
  maxContextTokens: number;
  thinkingStyle: 'budget_tokens' | 'effort_level' | 'think_tags' | 'reasoning_content' | 'none';
  streamingStyle: 'sse' | 'json_lines' | 'tag_based';
  temperatureFixed?: number;
}
