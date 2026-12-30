import type { ExecutorIdentity, ModelEffort, ProviderFamily } from './types.js';
export const LUNA_MODEL_ID = 'gpt-5.6-luna';
export const CURRENT_LUNA_MODEL_ID = 'gpt-6-luna';
export const LUNA_ALIASES: readonly string[] = [LUNA_MODEL_ID, 'openai/gpt-5.6-luna', 'anthropic/gpt-5.6-luna', 'google/gpt-5.6-luna', 'moonshotai/gpt-5.6-luna', 'openai/gpt-5.6-luna-high', 'gpt-5.6-luna-high',];
const LUNA_ALIAS_SET: ReadonlySet<string> = new Set(LUNA_ALIASES.map((alias) => normalizeAliasToken(alias)),);
const CURRENT_LUNA_ALIAS_SET: ReadonlySet<string> = new Set([
  CURRENT_LUNA_MODEL_ID,
  `openai/${CURRENT_LUNA_MODEL_ID}`,
]);
export interface AliasResolution {
  readonly ok: boolean;
  readonly canonicalProvider: ProviderFamily;
  readonly canonicalModel: string;
  readonly isLuna: boolean;
  readonly ambiguity: readonly string[];
}
function normalizeAliasToken(alias: string): string { return alias.trim().toLowerCase(); }
function detectProviderFamily(alias: string): { provider: ProviderFamily; bareModel: string; } {
  let token = normalizeAliasToken(alias);
  if (token.endsWith('.gguf')) token = token.slice(token.lastIndexOf('/') + 1, -'.gguf'.length);
  if (token === 'deepseek-ai/deepseek-v4-flash-0731') { return { provider: 'openai', bareModel: token }; }
  if (token === 'dots-studio/dots-3-note-preview:free') { return { provider: 'openai', bareModel: token }; }
  const slashIndex = token.indexOf('/');
  if (slashIndex >= 0) {
    const providerToken = token.slice(0, slashIndex);
    const bareModel = token.slice(slashIndex + 1);
    return { provider: mapProviderToken(providerToken), bareModel };
  }
  if (token.startsWith('claude')) return { provider: 'anthropic', bareModel: token };
  if (token.startsWith('gpt') || token.startsWith('o3') || token.startsWith('o4')) { return { provider: 'openai', bareModel: token }; }
  if (/^grok(?:-|$)/.test(token)) return { provider: 'openai', bareModel: token };
  if (token.startsWith('gemini') || token.startsWith('gemma')) { return { provider: 'google', bareModel: token }; }
  if (token.startsWith('glm') || token.startsWith('codegeex')) { return { provider: 'glm', bareModel: token }; }
  if (token.startsWith('minimax')) return { provider: 'minimax', bareModel: token };
  if (token.startsWith('kimi')) return { provider: 'kimi', bareModel: token };
  if (token.startsWith('qwen')) return { provider: 'openai', bareModel: token };
  if (token.startsWith('moonshot')) return { provider: 'moonshot', bareModel: token };
  if (token.startsWith('hy3')) return { provider: 'openai', bareModel: token };
  if (token.startsWith('mimo') || token.startsWith('xiaomi/mimo')) return { provider: 'openai', bareModel: token };
  if (token.startsWith('deepseek')) return { provider: 'ollama', bareModel: token };
  if (token.startsWith('lfm3')) return { provider: 'lmstudio', bareModel: token };
  return { provider: 'unknown', bareModel: token };
}
function mapProviderToken(token: string): ProviderFamily {
  switch (token) {
    case 'openai':
    case 'grok-cli':
      return 'openai';
    case 'anthropic':
      return 'anthropic';
    case 'google':
      return 'google';
    case 'glm':
    case 'zhipu':
    case 'z-ai':
    case '~z-ai':
      return 'glm';
    case 'minimax':
      return 'minimax';
    case 'moonshot':
    case 'moonshotai':
      return 'moonshot';
    case 'kimi':
      return 'kimi';
    case 'qwen':
      return 'openai';
    case 'kilo':
    case 'kilo-auto':
      return 'kilo';
    case 'stepfun':
    case 'tencent':
    case 'meituan':
    case 'poolside':
    case 'liquid':
    case 'nvidia':
    case 'thinkingmachines':
    case 'deepseek':
    case 'deepinfra':
    case 'upstage':
    case 'prime-intellect':
    case 'recursive':
    case '~recursive':
    case 'scaledown':
    case 'particle-ai':
    case 'meta-llama':
    case 'mistralai':
    case 'nousresearch':
    case 'arcee-ai':
      return 'openai';
    case 'ollama':
    case 'ollama-cloud':
      return 'ollama';
    case 'lmstudio':
      return 'lmstudio';
    case 'openrouter':
      return 'openrouter';
    default:
      return 'unknown';
  }
}
export function resolveExecutorAlias(
  modelAlias: string, options?: { providerHint?: string; effort?: ModelEffort },
): AliasResolution {
  const token = normalizeAliasToken(modelAlias);
  if (!token) { return { ok: false, canonicalProvider: 'unknown', canonicalModel: '', isLuna: false, ambiguity: [] }; }
  const mappedHint = options?.providerHint === undefined ? undefined : mapProviderToken(normalizeAliasToken(options.providerHint));
  const providerHint = mappedHint === 'unknown' ? undefined : mappedHint;
  if (LUNA_ALIAS_SET.has(token)) {
    const { provider } = detectProviderFamily(modelAlias);
    return { ok: true, canonicalProvider: providerHint ?? provider, canonicalModel: LUNA_MODEL_ID, isLuna: true, ambiguity: [], };
  }
  if (CURRENT_LUNA_ALIAS_SET.has(token)) {
    const { provider } = detectProviderFamily(modelAlias);
    return { ok: true, canonicalProvider: providerHint ?? provider, canonicalModel: CURRENT_LUNA_MODEL_ID, isLuna: true, ambiguity: [] };
  }
  const { provider, bareModel } = detectProviderFamily(modelAlias);
  if (provider === 'unknown' && (providerHint === 'lmstudio' || providerHint === 'ollama')) { return { ok: true, canonicalProvider: providerHint, canonicalModel: bareModel, isLuna: false, ambiguity: [] }; }
  if (provider === 'unknown' && (providerHint === 'kilo' || providerHint === 'openrouter') && /(?:^free$|:free$|-free$)/i.test(bareModel) && !bareModel.includes('luna')) {
    return { ok: true, canonicalProvider: providerHint, canonicalModel: bareModel, isLuna: false, ambiguity: [] };
  }
  if (provider === 'unknown') { return { ok: false, canonicalProvider: 'unknown', canonicalModel: bareModel, isLuna: false, ambiguity: [], }; }
  return { ok: true, canonicalProvider: providerHint ?? provider, canonicalModel: bareModel, isLuna: false, ambiguity: [], };
}
export function buildExecutorIdentity(
  modelAlias: string, effort: ModelEffort, options?: { providerHint?: string },
): ExecutorIdentity | null {
  const resolution = resolveExecutorAlias(modelAlias, { ...options, effort });
  if (!resolution.ok) return null;
  return { provider: resolution.canonicalProvider, model: resolution.canonicalModel, effort, alias: modelAlias, };
}
export function isLunaIdentity(identity: { provider: ProviderFamily; model: string }): boolean {
  if (identity.model === LUNA_MODEL_ID || identity.model === CURRENT_LUNA_MODEL_ID) return true;
  const resolution = resolveExecutorAlias(identity.model, { providerHint: identity.provider });
  return resolution.ok && resolution.isLuna;
}
export function isKnownResponseModelAlias(
  resolved: Pick<ExecutorIdentity, 'provider' | 'model'>, response: Pick<ExecutorIdentity, 'provider' | 'model'>,
): boolean {
  if (resolved.provider !== response.provider) return false;
  if (resolved.model === response.model) return true;
  const norm = (value: string) => value.toLowerCase();
  if (resolved.provider === 'glm' && norm(resolved.model) === norm(response.model)) return true;
  if (resolved.provider === 'kilo' || resolved.provider === 'openrouter') {
    const reqM = norm(resolved.model);
    const respM = norm(response.model);
    if (reqM === 'free' && /(?:^free$|:free$|-free$)/i.test(respM) && !respM.includes('luna')) return true;
    if (reqM.replace(/:free$/, '') === respM.replace(/:free$/, '')) return true;
  }
  if (resolved.provider === 'openai'
    && (norm(resolved.model) === norm(response.model) || (norm(resolved.model) === 'qwen3.6-27b-mtp' && norm(response.model) === 'qwen3.8-27b'))) { return true; }
  if ((resolved.provider === 'openai' || resolved.provider === 'google')
    && response.model.endsWith(`/${resolved.model}`)
    && !resolved.model.includes('/')) { return true; }
  if (resolved.provider === 'openai' || resolved.provider === 'google') {
    const match = /^(gemini-.+-flash)-high$/.exec(resolved.model);
    if (match && response.model === match[1]) return true;
  }
  return (resolved.provider === 'openai' || resolved.provider === 'google') && resolved.model === 'gemini-3.6-flash-high'
    && response.model === 'gemini-3.6-flash';
}
