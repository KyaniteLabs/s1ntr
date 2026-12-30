import { generatorRegistry } from './GeneratorRegistry.js';
import { domainToRoutingType } from '../routing/RoutingData.js';
import { LLMClient } from '../llm/LLMClient.js';
import { Logger } from '../utils/Logger.js';
import type { GeneratorOverride } from '../llm/generatorOverrideContext.js';
export function resolveLocalGeneratorOverride(domain: string | null | undefined): GeneratorOverride | null {
  try {
    const local = LLMClient.getRawRoleConfig()?.roles?.generatorLocal;
    if (!local?.baseUrl || !local?.model) return null;
    const decision = generatorRegistry.route(domainToRoutingType(domain));
    if (decision.model !== 'local') return null;
    return local.apiKey ? { baseUrl: local.baseUrl, model: local.model, apiKey: local.apiKey } : { baseUrl: local.baseUrl, model: local.model };
  } catch (err) {
    Logger.warn('resolveLocalGenerator', 'Local route resolution failed; falling back to cloud generator:', err instanceof Error ? err.message : err);
    return null;
  }
}
