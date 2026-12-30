export interface OpenRouterModelAlias { alias: string; model: string; label: string; }
export const OPENROUTER_MODEL_CATALOG: OpenRouterModelAlias[] = [
  { alias: 'deepseek', model: 'deepseek/deepseek-v4.1-flash-1017', label: 'DeepSeek V4.1 Flash 1017', },
  { alias: 'or-free', model: 'openrouter/free', label: 'OpenRouter Free Router (hardening canary)', },
  { alias: 'lfm-1.7b-free', model: 'liquid/lfm-3-1.7b:free', label: 'Liquid LFM-3 1.7B (free tiny canary)', },
  { alias: 'nemotron-vl-free', model: 'nvidia/nemotron-3.5-super-vl:free', label: 'Nemotron 3.5 Super VL (free vision canary)', },
];
export function resolveOpenRouterModelAlias(input?: string): OpenRouterModelAlias | null {
  if (!input) return null;
  const normalized = input.trim().toLowerCase();
  return OPENROUTER_MODEL_CATALOG.find((entry) => entry.alias === normalized || entry.model.toLowerCase() === normalized) || null;
}
