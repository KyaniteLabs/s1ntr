export type PromptTier = 'full' | 'compact';
const LOCAL_PROVIDERS = new Set(['ollama', 'lmstudio']);
const SMALL_MODEL_RE = /(^|[^a-z0-9])(mini|nano|tiny|phi\d*)([^a-z0-9]|$)/;
const SMALL_MODEL_FRAGMENTS = ['gemma'];
const SMALL_PARAM_THRESHOLD_B = 14;
function matchesPattern(value: string, pattern: string): boolean {
  const v = value.toLowerCase();
  const p = pattern.toLowerCase();
  if (p.endsWith('*')) return v.startsWith(p.slice(0, -1));
  return v === p;
}
function paramCountB(model: string): number | undefined {
  const m = model.toLowerCase().match(/[:\-_](\d+(?:\.\d+)?)b\b/);
  return m ? parseFloat(m[1]) : undefined;
}
export function resolvePromptTier(
  model: string, provider?: string, overrides?: Record<string, PromptTier>,
): PromptTier {
  if (overrides) {
    for (const [pattern, tier] of Object.entries(overrides)) {
      if (matchesPattern(model, pattern)) return tier;
    }
  }
  if (provider && LOCAL_PROVIDERS.has(provider.toLowerCase())) return 'compact';
  const m = model.toLowerCase();
  if (SMALL_MODEL_FRAGMENTS.some((f) => m.includes(f)) || SMALL_MODEL_RE.test(m)) return 'compact';
  const params = paramCountB(model);
  if (params !== undefined) return params <= SMALL_PARAM_THRESHOLD_B ? 'compact' : 'full';
  return 'full';
}
export function tiered(variants: { full: string; compact?: string }, tier: PromptTier): string {
  if (tier === 'compact' && variants.compact !== undefined) return variants.compact;
  return variants.full;
}
