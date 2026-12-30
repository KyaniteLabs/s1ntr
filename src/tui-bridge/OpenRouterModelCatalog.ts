export interface OpenRouterModelAlias { alias: string; model: string; label: string; }
export const OPENROUTER_MODEL_CATALOG: OpenRouterModelAlias[] = [{ alias: 'deepseek', model: 'deepseek/deepseek-v4.1-flash-1017', label: 'DeepSeek V4.1 Flash 1017', },];
export function resolveOpenRouterModelAlias(input?: string): OpenRouterModelAlias | null {
  if (!input) return null;
  const normalized = input.trim().toLowerCase();
  return OPENROUTER_MODEL_CATALOG.find((entry) => entry.alias === normalized || entry.model.toLowerCase() === normalized) || null;
}
