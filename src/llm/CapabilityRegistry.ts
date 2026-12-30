import type { ProviderCapabilities } from './ProviderTypes.js';
import { TOKEN_LIMIT_DEFAULT } from '../constants/limits.js';
export type ModelKind = 'generative' | 'decision';
export type ModelModality = 'text' | 'image' | 'video' | 'audio';
export interface ModelCapabilities extends ProviderCapabilities {
  kind?: ModelKind;
  inputModalities?: readonly ModelModality[];
  outputModalities?: readonly ModelModality[];
  thinkingStyle: 'budget_tokens' | 'effort_level' | 'think_tags' | 'reasoning_content' | 'none';
  streamingStyle: 'sse' | 'json_lines' | 'tag_based';
  vision?: boolean;
  temperatureFixed?: number;
  maxOutputTokens?: number;
  alwaysThinks?: boolean;
  thinkingBudgetFloor?: number;
  uncappedThinkingMaxOutput?: number;
}
const DEFAULT_CAPABILITIES: ModelCapabilities = { thinking: false, streaming: true, jsonMode: true, toolUse: false, maxContextTokens: 4096, thinkingStyle: 'none', streamingStyle: 'sse', vision: false, };
const VISION_MODEL_PATTERNS: string[] = [ 'claude-*', 'gpt-5*', 'gpt-4o*', 'o3*', 'o4*', 'gpt-6*', 'openai/gpt-6*', 'gemini*', 'glm-5v*', 'glm-4v*', 'glm-4.1v*', 'glm-4.6v*', 'glm-5.3-flash*', 'minimax-m4*', 'minimax/minimax-m4*', 'minimax-m3*', 'gemma4*', 'gemma3*', '*qwen4*', '*-vl*', '*-vision*', '*vl-*', 'kimi-k3*', 'grok*', 'openai/gpt-5*', 'moonshotai/kimi-k3*', 'google/gemini-*', 'anthropic/claude-*', 'xai/grok*', 'dots-studio/dots-3-note-preview:free', '*lfm3-omni*', '*d1-2b*', '*d1-omni*', '*inkling-2*', ];
const MODEL_CAPABILITIES: Record<string, Partial<ModelCapabilities>> = {
  'claude-opus-4-*':    { thinking: true, streaming: true, jsonMode: true, toolUse: true, maxContextTokens: 200000, thinkingStyle: 'budget_tokens', streamingStyle: 'sse' },
  'claude-sonnet-4-*':  { thinking: true, streaming: true, jsonMode: true, toolUse: true, maxContextTokens: 200000, thinkingStyle: 'budget_tokens', streamingStyle: 'sse' },
  'claude-haiku-4-*':   { thinking: true, streaming: true, jsonMode: true, toolUse: true, maxContextTokens: 200000, thinkingStyle: 'budget_tokens', streamingStyle: 'sse' },
  'gpt-5*':             { thinking: true, streaming: true, jsonMode: true, toolUse: true, maxContextTokens: 400000, thinkingStyle: 'effort_level', streamingStyle: 'sse' },
  'o3*':                { thinking: true, streaming: true, jsonMode: true, toolUse: true, maxContextTokens: 128000, thinkingStyle: 'effort_level', streamingStyle: 'sse' },
  'o4-mini*':           { thinking: true, streaming: true, jsonMode: true, toolUse: true, maxContextTokens: 128000, thinkingStyle: 'effort_level', streamingStyle: 'sse' },
  'gpt-4o*':            { thinking: false, streaming: true, jsonMode: true, toolUse: true, maxContextTokens: 128000, thinkingStyle: 'none', streamingStyle: 'sse' },
  'gemini-2.5-pro*':    { thinking: true, streaming: true, jsonMode: true, toolUse: true, maxContextTokens: 2000000, thinkingStyle: 'budget_tokens', streamingStyle: 'sse' },
  'gemini-2.5-flash*':  { thinking: true, streaming: true, jsonMode: true, toolUse: true, maxContextTokens: 1000000, thinkingStyle: 'budget_tokens', streamingStyle: 'sse' },
  'gemma-4-31b*':       { thinking: true, streaming: true, jsonMode: true, toolUse: true, maxContextTokens: 256000, thinkingStyle: 'think_tags', streamingStyle: 'sse' },
  'gemma-4-26b*':       { thinking: true, streaming: true, jsonMode: true, toolUse: true, maxContextTokens: 256000, thinkingStyle: 'think_tags', streamingStyle: 'sse' },
  'gemma-4-E4B*':       { thinking: true, streaming: true, jsonMode: true, toolUse: true, maxContextTokens: 128000, thinkingStyle: 'think_tags', streamingStyle: 'sse' },
  'gemma-4-E2B*':       { thinking: true, streaming: true, jsonMode: true, toolUse: true, maxContextTokens: 128000, thinkingStyle: 'think_tags', streamingStyle: 'sse' },
  'gemma4:31b*':        { thinking: true, streaming: true, jsonMode: true, toolUse: true, maxContextTokens: 256000, thinkingStyle: 'think_tags', streamingStyle: 'json_lines' },
  'gemma4:26b*':        { thinking: true, streaming: true, jsonMode: true, toolUse: true, maxContextTokens: 256000, thinkingStyle: 'think_tags', streamingStyle: 'json_lines' },
  'gemma4:E4B*':        { thinking: true, streaming: true, jsonMode: true, toolUse: true, maxContextTokens: 128000, thinkingStyle: 'think_tags', streamingStyle: 'json_lines' },
  'gemma4:E2B*':        { thinking: true, streaming: true, jsonMode: true, toolUse: true, maxContextTokens: 128000, thinkingStyle: 'think_tags', streamingStyle: 'json_lines' },
  'gemma4*':            { thinking: true, streaming: true, jsonMode: true, toolUse: true, maxContextTokens: 128000, thinkingStyle: 'think_tags', streamingStyle: 'json_lines' },
  'deepseek-v4*':       { thinking: true, streaming: true, jsonMode: true, toolUse: true, maxContextTokens: 128000, thinkingStyle: 'reasoning_content', streamingStyle: 'sse' },
  'deepseek/deepseek-v4*': { thinking: true, streaming: true, jsonMode: true, toolUse: true, maxContextTokens: 128000, thinkingStyle: 'reasoning_content', streamingStyle: 'sse' },
  'deepseek/deepseek-flash*': { thinking: true, streaming: true, jsonMode: true, toolUse: true, maxContextTokens: 128000, thinkingStyle: 'reasoning_content', streamingStyle: 'sse' },
  'deepseek-r1*':       { thinking: true, streaming: true, jsonMode: true, toolUse: true, maxContextTokens: 128000, thinkingStyle: 'think_tags', streamingStyle: 'sse' },
  'deepseek-chat*':     { thinking: false, streaming: true, jsonMode: true, toolUse: true, maxContextTokens: 128000, thinkingStyle: 'none', streamingStyle: 'sse' },
  'glm-5v-turbo*':      { thinking: true, streaming: true, jsonMode: true, toolUse: true, maxContextTokens: 200000, maxOutputTokens: 131_072, thinkingStyle: 'reasoning_content', streamingStyle: 'sse' },
  'glm-5.1*':           { thinking: true, streaming: true, jsonMode: true, toolUse: true, maxContextTokens: 205000, maxOutputTokens: 131_072, thinkingStyle: 'reasoning_content', streamingStyle: 'sse' },
  'glm-5.2*':           { thinking: true, streaming: true, jsonMode: true, toolUse: true, maxContextTokens: 205000, maxOutputTokens: 131_072, thinkingStyle: 'reasoning_content', streamingStyle: 'sse' },
  'glm-5-turbo*':       { thinking: true, streaming: true, jsonMode: true, toolUse: true, maxContextTokens: 200000, maxOutputTokens: 131_072, thinkingStyle: 'reasoning_content', streamingStyle: 'sse' },
  'glm-5.4*':           { thinking: true, streaming: true, jsonMode: true, toolUse: true, maxContextTokens: 205000, maxOutputTokens: 131_072, thinkingStyle: 'reasoning_content', streamingStyle: 'sse', uncappedThinkingMaxOutput: 131_072 },
  'glm-5.3*':           { thinking: true, streaming: true, jsonMode: true, toolUse: true, maxContextTokens: 205000, maxOutputTokens: 131_072, thinkingStyle: 'reasoning_content', streamingStyle: 'sse', uncappedThinkingMaxOutput: 131_072 },
  'glm-5*':             { thinking: true, streaming: true, jsonMode: true, toolUse: true, maxContextTokens: 205000, maxOutputTokens: 131_072, thinkingStyle: 'reasoning_content', streamingStyle: 'sse' },
  'glm-4.7*':           { thinking: true, streaming: true, jsonMode: true, toolUse: true, maxContextTokens: 200000, thinkingStyle: 'reasoning_content', streamingStyle: 'sse' },
  'glm-4.5*':           { thinking: true, streaming: true, jsonMode: true, toolUse: true, maxContextTokens: 128000, thinkingStyle: 'reasoning_content', streamingStyle: 'sse' },
  'glm-4-plus*':        { thinking: true, streaming: true, jsonMode: true, toolUse: true, maxContextTokens: 128000, thinkingStyle: 'reasoning_content', streamingStyle: 'sse' },
  'glm-4-flash*':       { thinking: false, streaming: true, jsonMode: true, toolUse: true, maxContextTokens: 128000, thinkingStyle: 'none', streamingStyle: 'sse' },
  'glm-4*':             { thinking: false, streaming: true, jsonMode: true, toolUse: true, maxContextTokens: 128000, thinkingStyle: 'none', streamingStyle: 'sse' },
  'codegeex-4*':        { thinking: false, streaming: true, jsonMode: true, toolUse: true, maxContextTokens: 128000, thinkingStyle: 'none', streamingStyle: 'sse' },
  'kimi-for-coding*':    { thinking: false, streaming: true, jsonMode: true, toolUse: true, maxContextTokens: 256000, thinkingStyle: 'none', streamingStyle: 'sse', temperatureFixed: 1 },
  'kimi-k2-p5*':         { thinking: true, streaming: true, jsonMode: true, toolUse: true, maxContextTokens: 256000, thinkingStyle: 'reasoning_content', streamingStyle: 'sse' },
  'kimi-k2*':            { thinking: true, streaming: true, jsonMode: true, toolUse: true, maxContextTokens: 256000, thinkingStyle: 'reasoning_content', streamingStyle: 'sse' },
  'moonshot-v1*':        { thinking: false, streaming: true, jsonMode: true, toolUse: true, maxContextTokens: 128000, thinkingStyle: 'none', streamingStyle: 'sse' },
  'minimax-m4*':        { thinking: true, streaming: true, jsonMode: true, toolUse: true,  maxContextTokens: 256000, thinkingStyle: 'reasoning_content', streamingStyle: 'sse' },
  'minimax/minimax-m4*': { thinking: true, streaming: true, jsonMode: true, toolUse: true,  maxContextTokens: 256000, thinkingStyle: 'reasoning_content', streamingStyle: 'sse' },
  'minimax-m3*':        { thinking: true, streaming: true, jsonMode: true, toolUse: true,  maxContextTokens: 256000, thinkingStyle: 'reasoning_content', streamingStyle: 'sse' },
  'kimi-k3*':               { thinking: true, streaming: true, jsonMode: true, toolUse: true, maxContextTokens: 1048576, thinkingStyle: 'reasoning_content', streamingStyle: 'sse', temperatureFixed: 1 },
  'moonshotai/kimi-k3*':    { thinking: true, streaming: true, jsonMode: true, toolUse: true, maxContextTokens: 1048576, thinkingStyle: 'reasoning_content', streamingStyle: 'sse', temperatureFixed: 1 },
  'gpt-6*':                 { thinking: true, streaming: true, jsonMode: true, toolUse: true, maxContextTokens: 1050000, thinkingStyle: 'effort_level', streamingStyle: 'sse', temperatureFixed: 1 },
  'gpt-5.6-luna*':          { thinking: true, streaming: true, jsonMode: true, toolUse: true, maxContextTokens: 1050000, thinkingStyle: 'effort_level', streamingStyle: 'sse' },
  'openai/gpt-5.6-luna*':   { thinking: true, streaming: true, jsonMode: true, toolUse: true, maxContextTokens: 1050000, thinkingStyle: 'effort_level', streamingStyle: 'sse' },
  'gemini-4*':              { thinking: true, streaming: true, jsonMode: true, toolUse: true, maxContextTokens: 1048576, thinkingStyle: 'effort_level', streamingStyle: 'sse' },
  'google/gemini-4*':       { thinking: true, streaming: true, jsonMode: true, toolUse: true, maxContextTokens: 1048576, thinkingStyle: 'effort_level', streamingStyle: 'sse' },
  'gemini-helium*':         { thinking: true, streaming: true, jsonMode: true, toolUse: true, maxContextTokens: 1048576, thinkingStyle: 'effort_level', streamingStyle: 'sse' },
  'google/gemini-helium*':  { thinking: true, streaming: true, jsonMode: true, toolUse: true, maxContextTokens: 1048576, thinkingStyle: 'effort_level', streamingStyle: 'sse' },
  'thinkingmachines/inkling-2-mini*':  { thinking: true, streaming: true, jsonMode: true, toolUse: true, maxContextTokens: 1048576, maxOutputTokens: 65_536, thinkingStyle: 'effort_level', streamingStyle: 'sse', inputModalities: ['text', 'image'], outputModalities: ['text'] },
  'inkling-2-mini*':                   { thinking: true, streaming: true, jsonMode: true, toolUse: true, maxContextTokens: 1048576, maxOutputTokens: 65_536, thinkingStyle: 'effort_level', streamingStyle: 'sse', inputModalities: ['text', 'image'], outputModalities: ['text'] },
  'thinkingmachines/inkling-2-small*': { thinking: true, streaming: true, jsonMode: true, toolUse: true, maxContextTokens: 1048576, thinkingStyle: 'effort_level', streamingStyle: 'sse', inputModalities: ['text', 'image'], outputModalities: ['text'] },
  'inkling-2-small*':                  { thinking: true, streaming: true, jsonMode: true, toolUse: true, maxContextTokens: 1048576, thinkingStyle: 'effort_level', streamingStyle: 'sse', inputModalities: ['text', 'image'], outputModalities: ['text'] },
  'gemini-3.6-flash-high*': { thinking: true, streaming: true, jsonMode: true, toolUse: true, maxContextTokens: 1048576, thinkingStyle: 'effort_level', streamingStyle: 'sse' },
  'gemini-3.1-pro-low*':    { thinking: true, streaming: true, jsonMode: true, toolUse: true, maxContextTokens: 1048576, thinkingStyle: 'effort_level', streamingStyle: 'sse' },
  'gemini-3.6*':            { thinking: true, streaming: true, jsonMode: true, toolUse: true, maxContextTokens: 1048576, thinkingStyle: 'effort_level', streamingStyle: 'sse' },
  'gemini-3.8*':            { thinking: true, streaming: true, jsonMode: true, toolUse: true, maxContextTokens: 1048576, thinkingStyle: 'effort_level', streamingStyle: 'sse' },
  'gemini-3.1*':            { thinking: true, streaming: true, jsonMode: true, toolUse: true, maxContextTokens: 1048576, thinkingStyle: 'effort_level', streamingStyle: 'sse' },
  'gemini-3*':              { thinking: true, streaming: true, jsonMode: true, toolUse: true, maxContextTokens: 1048576, thinkingStyle: 'effort_level', streamingStyle: 'sse' },
  'google/gemini-3.6*':     { thinking: true, streaming: true, jsonMode: true, toolUse: true, maxContextTokens: 1048576, thinkingStyle: 'effort_level', streamingStyle: 'sse' },
  'google/gemini-3.1*':     { thinking: true, streaming: true, jsonMode: true, toolUse: true, maxContextTokens: 1048576, thinkingStyle: 'effort_level', streamingStyle: 'sse' },
  'google/gemini-3.5-flash*': { thinking: true, streaming: true, jsonMode: true, toolUse: true, maxContextTokens: 1048576, thinkingStyle: 'reasoning_content', streamingStyle: 'sse' },
  'claude-opus-5-*':    { thinking: true, streaming: true, jsonMode: true, toolUse: true, maxContextTokens: 1000000, thinkingStyle: 'budget_tokens', streamingStyle: 'sse' },
  'claude-sonnet-5-*':  { thinking: true, streaming: true, jsonMode: true, toolUse: true, maxContextTokens: 1000000, thinkingStyle: 'budget_tokens', streamingStyle: 'sse' },
  'anthropic/claude-opus-5*': { thinking: true, streaming: true, jsonMode: true, toolUse: true, maxContextTokens: 1000000, thinkingStyle: 'budget_tokens', streamingStyle: 'sse' },
  'minimax-m2.7*':      { thinking: true, streaming: true, jsonMode: true, toolUse: false, maxContextTokens: 256000, thinkingStyle: 'reasoning_content', streamingStyle: 'sse' },
  'minimax-m2.5*':      { thinking: true, streaming: true, jsonMode: true, toolUse: false, maxContextTokens: 256000, thinkingStyle: 'reasoning_content', streamingStyle: 'sse' },
  'minimax-text-01*':   { thinking: true, streaming: true, jsonMode: true, toolUse: false, maxContextTokens: 256000, thinkingStyle: 'reasoning_content', streamingStyle: 'sse' },
  'minimax*':           { thinking: true, streaming: true, jsonMode: true, toolUse: false, maxContextTokens: 256000, thinkingStyle: 'reasoning_content', streamingStyle: 'sse' },
  'qwen3.5-coder-480b': { thinking: true, streaming: true, jsonMode: true, toolUse: false, maxContextTokens: 128000, thinkingStyle: 'budget_tokens', streamingStyle: 'sse' },
  'qwen3.5-coder-14b':  { thinking: true, streaming: true, jsonMode: true, toolUse: false, maxContextTokens: 128000, thinkingStyle: 'budget_tokens', streamingStyle: 'sse' },
  'qwen3.5-coder-7b':   { thinking: false, streaming: true, jsonMode: true, toolUse: false, maxContextTokens: 32768, thinkingStyle: 'none', streamingStyle: 'json_lines' },
  'qwen3.5*':           { thinking: true, streaming: true, jsonMode: true, toolUse: false, maxContextTokens: 128000, thinkingStyle: 'budget_tokens', streamingStyle: 'sse' },
  '*qwen3-coder*':      { thinking: false, streaming: true, jsonMode: true, toolUse: false, maxContextTokens: 128000, thinkingStyle: 'none', streamingStyle: 'sse' },
  '*qwen3*':            { kind: 'generative', thinking: true, streaming: true, jsonMode: true, toolUse: false, maxContextTokens: 65536, thinkingStyle: 'reasoning_content', streamingStyle: 'sse' },
  '*qwen4*':            { kind: 'generative', thinking: true, streaming: true, jsonMode: true, toolUse: false, maxContextTokens: 32768, thinkingStyle: 'reasoning_content', streamingStyle: 'sse', thinkingBudgetFloor: 1024 },
  '*cascade-3*':        { kind: 'generative', thinking: true, streaming: true, jsonMode: true, toolUse: false, maxContextTokens: 65536, thinkingStyle: 'reasoning_content', streamingStyle: 'sse', thinkingBudgetFloor: 1024 },
  '*cascade3*':         { kind: 'generative', thinking: true, streaming: true, jsonMode: true, toolUse: false, maxContextTokens: 65536, thinkingStyle: 'reasoning_content', streamingStyle: 'sse', thinkingBudgetFloor: 1024 },
  '*minicpm5*':         { kind: 'generative', thinking: true, streaming: true, jsonMode: true, toolUse: false, maxContextTokens: 128000, thinkingStyle: 'reasoning_content', streamingStyle: 'sse', thinkingBudgetFloor: 1024 },
  '*minicpm*':          { kind: 'generative', thinking: true, streaming: true, jsonMode: true, toolUse: false, maxContextTokens: 65536, thinkingStyle: 'reasoning_content', streamingStyle: 'sse' },
  '*nemotron*':         { kind: 'generative', thinking: true, streaming: true, jsonMode: true, toolUse: false, maxContextTokens: 128000, thinkingStyle: 'reasoning_content', streamingStyle: 'sse', thinkingBudgetFloor: 1024 },
  '*phi-4*':            { kind: 'generative', thinking: true, streaming: true, jsonMode: true, toolUse: false, maxContextTokens: 128000, thinkingStyle: 'think_tags', streamingStyle: 'sse' },
  'qwen2.5*':           { thinking: false, streaming: true, jsonMode: true, toolUse: false, maxContextTokens: 32768, thinkingStyle: 'none', streamingStyle: 'json_lines' },
  'llama4-maverick*':   { thinking: true, streaming: true, jsonMode: true, toolUse: false, maxContextTokens: 128000, thinkingStyle: 'reasoning_content', streamingStyle: 'json_lines' },
  'llama*':             { thinking: false, streaming: true, jsonMode: true, toolUse: false, maxContextTokens: 128000, thinkingStyle: 'none', streamingStyle: 'json_lines' },
  'devstral-small*':    { thinking: false, streaming: true, jsonMode: true, toolUse: true, maxContextTokens: 128000, thinkingStyle: 'none', streamingStyle: 'json_lines' },
  'codestral*':         { thinking: false, streaming: true, jsonMode: true, toolUse: true, maxContextTokens: 32000, thinkingStyle: 'none', streamingStyle: 'json_lines' },
  '*lfm3-1.7b*':        { kind: 'generative', thinking: true, alwaysThinks: true, thinkingBudgetFloor: 8192, streaming: true, jsonMode: true, toolUse: false, maxContextTokens: 256000, thinkingStyle: 'reasoning_content', streamingStyle: 'sse', inputModalities: ['text'], outputModalities: ['text'] },
  '*lfm-3-1.7b*':       { kind: 'generative', thinking: true, alwaysThinks: true, thinkingBudgetFloor: 8192, streaming: true, jsonMode: true, toolUse: false, maxContextTokens: 256000, maxOutputTokens: 16384, thinkingStyle: 'reasoning_content', streamingStyle: 'sse', inputModalities: ['text'], outputModalities: ['text'] },
  '*lfm3-vl-2b*':       { kind: 'generative', thinking: true, alwaysThinks: true, thinkingBudgetFloor: 8192, streaming: true, jsonMode: true, toolUse: false, maxContextTokens: 128000, thinkingStyle: 'reasoning_content', streamingStyle: 'sse', inputModalities: ['text', 'image'], outputModalities: ['text'] },
  '*lfm3-audio-2b*':    { kind: 'generative', thinking: true, alwaysThinks: true, thinkingBudgetFloor: 8192, streaming: true, jsonMode: false, toolUse: false, maxContextTokens: 128000, thinkingStyle: 'reasoning_content', streamingStyle: 'sse', inputModalities: ['text', 'audio'], outputModalities: ['text', 'audio'] },
  '*lfm3-omni-2b*':     { kind: 'generative', thinking: true, alwaysThinks: true, thinkingBudgetFloor: 8192, streaming: true, jsonMode: false, toolUse: false, maxContextTokens: 128000, thinkingStyle: 'reasoning_content', streamingStyle: 'sse', inputModalities: ['text', 'image', 'video', 'audio'], outputModalities: ['text', 'audio'] },
  '*lfm3*':             { kind: 'generative', thinking: true, alwaysThinks: true, thinkingBudgetFloor: 8192, streaming: true, jsonMode: true, toolUse: false, maxContextTokens: 128000, thinkingStyle: 'reasoning_content', streamingStyle: 'sse' },
  '*lfm-3*':            { kind: 'generative', thinking: true, alwaysThinks: true, thinkingBudgetFloor: 8192, streaming: true, jsonMode: true, toolUse: false, maxContextTokens: 128000, maxOutputTokens: 16384, thinkingStyle: 'reasoning_content', streamingStyle: 'sse' },
  '*flint*':            { kind: 'generative', thinking: true, alwaysThinks: true, thinkingBudgetFloor: 2048, streaming: true, jsonMode: true, toolUse: false, maxContextTokens: 128000, maxOutputTokens: 16384, thinkingStyle: 'reasoning_content', streamingStyle: 'sse' },
  '*intellect-4*':      { kind: 'generative', thinking: true, alwaysThinks: true, thinkingBudgetFloor: 2048, streaming: true, jsonMode: true, toolUse: false, maxContextTokens: 128000, maxOutputTokens: 16384, thinkingStyle: 'reasoning_content', streamingStyle: 'sse' },
  'kilo-auto/free':     { kind: 'generative', thinking: true, streaming: true, jsonMode: true, toolUse: false, maxContextTokens: 128000, maxOutputTokens: 16384, thinkingStyle: 'reasoning_content', streamingStyle: 'sse', thinkingBudgetFloor: 2048 },
  'openrouter/free':    { kind: 'generative', thinking: true, streaming: true, jsonMode: true, toolUse: false, maxContextTokens: 128000, maxOutputTokens: 16384, thinkingStyle: 'reasoning_content', streamingStyle: 'sse', thinkingBudgetFloor: 2048 },
  '*d1-2b*':            { kind: 'decision', thinking: false, streaming: false, jsonMode: false, toolUse: false, maxContextTokens: 128000, thinkingStyle: 'none', streamingStyle: 'sse', inputModalities: ['text', 'image', 'video'], outputModalities: [] },
  '*d1-omni-2b*':       { kind: 'decision', thinking: false, streaming: false, jsonMode: false, toolUse: false, maxContextTokens: 128000, thinkingStyle: 'none', streamingStyle: 'sse', inputModalities: ['text', 'image', 'video', 'audio'], outputModalities: [] },
};
const userOverrides: Map<string, Partial<ModelCapabilities>> = new Map();
function matchesPattern(model: string, pattern: string): boolean {
  const escaped = pattern.toLowerCase().replace(/[.+^${}()|[\]\\]/g, '\\$&');
  return new RegExp(`^${escaped.replace(/\*/g, '.*')}$`).test(model.toLowerCase());
}
export class CapabilityRegistry {
  static getCapabilities(model: string): ModelCapabilities {
    const override = userOverrides.get(model);
    if (override) { return { ...DEFAULT_CAPABILITIES, ...override }; }
    const patterns = Object.keys(MODEL_CAPABILITIES).sort((a, b) => b.length - a.length);
    for (const pattern of patterns) {
      if (matchesPattern(model, pattern)) { return { ...DEFAULT_CAPABILITIES, ...MODEL_CAPABILITIES[pattern] }; }
    }
    return { ...DEFAULT_CAPABILITIES };
  }
  static supportsVision(model: string): boolean {
    const override = userOverrides.get(model);
    if (override && typeof override.vision === 'boolean') return override.vision;
    const m = (model || '').toLowerCase();
    return VISION_MODEL_PATTERNS.some((p) => matchesPattern(m, p.toLowerCase()));
  }
  static modelKind(model: string): ModelKind { return CapabilityRegistry.getCapabilities(model || '').kind ?? 'generative'; }
  static isDecisionModel(model: string): boolean { return CapabilityRegistry.modelKind(model) === 'decision'; }
  static override(model: string, caps: Partial<ModelCapabilities>): void { userOverrides.set(model, caps); }
  static clearOverrides(): void { userOverrides.clear(); }
}
export function defaultOutputCeiling(model: string | undefined): number {
  const ceiling = CapabilityRegistry.getCapabilities(model ?? '').maxOutputTokens;
  return ceiling !== undefined && Number.isFinite(ceiling) && ceiling >= 1 ? Math.trunc(ceiling) : TOKEN_LIMIT_DEFAULT;
}
