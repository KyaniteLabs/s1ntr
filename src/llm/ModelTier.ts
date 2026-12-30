import type { LLMConfig } from './LLMClient.js';
export type ModelTier = 'flagship' | 'medium' | 'local' | 'tiny';
export interface ModelProfile {
  tier: ModelTier;
  contextWindow: number;
  recommendedContextTokens: number;
  supportsSystemPrompt: boolean;
  needsExplicitInstructions: boolean;
  fewShotExamples: number;
}
const MODEL_TIERS: Record<string, ModelTier> = {
  'claude-3-5-sonnet': 'flagship',
  'claude-3-5': 'flagship',
  'claude-3-opus': 'flagship',
  'claude-4': 'flagship',
  'gpt-4': 'flagship',
  'gpt-4o': 'flagship',
  'gpt-4-turbo': 'flagship',
  'kimi-k3': 'flagship',
  'moonshotai/kimi-k3': 'flagship',
  'gpt-5.6-sol': 'flagship',
  'gpt-5.6-luna': 'flagship',
  'gpt-6-luna': 'flagship',
  'gpt-5.6-terra': 'flagship',
  'grok-4.5': 'flagship',
  'grok-4': 'flagship',
  'gemini-3.6-flash-high': 'flagship',
  'gemini-3.1-pro-low': 'flagship',
  'gemini-4-neon': 'flagship',
  'gemini-4-carbon': 'flagship',
  'gemini-4-hydrogen': 'flagship',
  'gemini-helium': 'flagship',
  'glm-5.4': 'flagship',
  'glm-5.3': 'flagship',
  'glm-5.3-flash': 'flagship',
  'glm-5.2': 'flagship',
  'glm-5': 'flagship',
  'gpt-6.3-astra': 'flagship',
  'gpt-6.2-sol': 'flagship',
  'gpt-6.1-sol': 'flagship',
  'gpt-6.1-terra': 'flagship',
  'gpt-6-astra': 'flagship',
  'claude-opus-5-6': 'flagship',
  'claude-sonnet-5-6': 'flagship',
  'claude-opus-5-5': 'flagship',
  'claude-sonnet-5-5': 'flagship',
  'claude-opus-5': 'flagship',
  'claude-sonnet-5': 'flagship',
  'minimax-m4': 'flagship',
  'minimax-m3': 'flagship',
  'deepseek-v4-pro': 'flagship',
  'deepseek-v4': 'flagship',
  'inkling-2-small': 'flagship',
  'inkling-2-mini': 'flagship',
  'claude-3-haiku': 'medium',
  'gpt-3.5-turbo': 'medium',
  'gpt-4o-mini': 'medium',
  'gpt-5.4-nano': 'medium',
  'gpt-5-nano': 'medium',
  'glm-4.7-flash': 'medium',
  'glm-4.7': 'medium',
  'glm-4.5-air': 'medium',
  'glm-4.5': 'medium',
  'qwen': 'local',
  'qwen2.5': 'local',
  'qwen2.5-3b': 'local',
  'qwen3': 'local',
  'llama': 'local',
  'llama-3': 'local',
  'llama3.2-3b': 'local',
  'mistral': 'local',
  'mixtral': 'local',
  'phi': 'local',
  'gemma': 'local',
  'qwen2.5-0.5b': 'tiny',
  'qwen2.5-1.5b': 'tiny',
  'lfm-3-1.7b': 'tiny',
  'lfm3-1.7b': 'tiny',
  'solar-mini': 'local',
  'llama3.2-1b': 'tiny',
  'phi-2': 'tiny',
  'tinyllama': 'tiny',
};
export function isFreeTierModel(model?: string): boolean { return /(?::free|\/free|-free)$/i.test((model ?? '').trim()); }
const MODEL_TIER_ENTRIES: ReadonlyArray<readonly [string, ModelTier]> = Object.entries(MODEL_TIERS)
  .sort((a, b) => b[0].length - a[0].length);
const TIER_PROFILES: Record<ModelTier, ModelProfile> = {
  flagship: {
    tier: 'flagship',
    contextWindow: 200000,
    recommendedContextTokens: 8000,  // Can handle lots of context
    supportsSystemPrompt: true,
    needsExplicitInstructions: false,  // Smart enough to infer
    fewShotExamples: 3,
  },
  medium: { tier: 'medium', contextWindow: 100000, recommendedContextTokens: 4000, supportsSystemPrompt: true, needsExplicitInstructions: true, fewShotExamples: 2, },
  local: {
    tier: 'local',
    contextWindow: 16000,  // Currently 16k for local models
    recommendedContextTokens: 2000,  // Keep it tight
    supportsSystemPrompt: true,
    needsExplicitInstructions: true,  // Needs clear guidance
    fewShotExamples: 1,
  },
  tiny: {
    tier: 'tiny',
    contextWindow: 8000,
    recommendedContextTokens: 1000,  // Minimal context
    supportsSystemPrompt: false,  // Often doesn't work well
    needsExplicitInstructions: true,  // Needs very clear instructions
    fewShotExamples: 1,
  },
};
export function detectModelTier(config: LLMConfig): ModelTier {
  const modelLower = config.model?.toLowerCase() || '';
  const clampFree = (tier: ModelTier): ModelTier => (isFreeTierModel(modelLower) && tier === 'flagship' ? 'medium' : tier);
  if (MODEL_TIERS[modelLower]) { return clampFree(MODEL_TIERS[modelLower]); }
  for (const [key, tier] of MODEL_TIER_ENTRIES) {
    if (modelLower.includes(key)) { return clampFree(tier); }
  }
  if (/\b(?:0\.5|1|1\.5|1\.7|2)b\b/i.test(modelLower)) { return 'tiny'; }
  if (/\b(?:3|4|7|8|9|12|14)b\b/i.test(modelLower)) { return 'local'; }
  if (config.maxTokens && config.maxTokens > 100000) { return clampFree('flagship'); }
  if (config.maxTokens && config.maxTokens > 50000) { return 'medium'; }
  if (config.maxTokens && config.maxTokens < 10000) { return 'tiny'; }
  const baseUrl = config.baseUrl?.toLowerCase() || '';
  if (baseUrl.includes('anthropic') || baseUrl.includes('openai.com')) { return clampFree('flagship'); }
  if (baseUrl.includes('localhost') || baseUrl.includes('127.0.0.1') || baseUrl.includes('ollama')) { return 'local'; }
  return 'medium';
}
export function getModelProfile(tier: ModelTier): ModelProfile { return TIER_PROFILES[tier]; }
export function trimContext(context: string, maxTokens: number): string {
  const maxChars = maxTokens * 4;
  if (context.length <= maxChars) { return context; }
  const keepStart = Math.floor(maxChars * 0.3);
  const keepEnd = Math.floor(maxChars * 0.4);
  return context.slice(0, keepStart) + '\n\n[... context trimmed for length ...]\n\n' + context.slice(-keepEnd);
}
