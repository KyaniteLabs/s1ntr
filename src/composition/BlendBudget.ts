import type { BlendMode, DomainType } from './types.js';
export interface BudgetLayer { domain: DomainType; blendMode?: BlendMode; opacity?: number; }
export const BLEND_BRIGHTNESS: Record<BlendMode, number> = { normal: 0, multiply: 0, screen: 1.0, overlay: 0.35, darken: 0, lighten: 0.85, difference: 0, exclusion: 0, };
export const CUMULATIVE_BRIGHTNESS_BUDGET = 1.3;
const AUDIO_DOMAINS = new Set<DomainType>(['tone', 'strudel', 'music']);
function brightnessOf(layer: BudgetLayer): number {
  if (AUDIO_DOMAINS.has(layer.domain)) return 0;
  const weight = BLEND_BRIGHTNESS[layer.blendMode ?? 'normal'] ?? 0;
  const opacity = layer.opacity ?? 1;
  return weight * opacity;
}
export function cumulativeBrightness(layers: BudgetLayer[]): number { return layers.reduce((sum, layer) => sum + brightnessOf(layer), 0); }
export function exceedsWashoutBudget(layers: BudgetLayer[]): boolean { return cumulativeBrightness(layers) > CUMULATIVE_BRIGHTNESS_BUDGET; }
export function capLayerBrightness<T extends BudgetLayer>(layers: T[]): T[] {
  let running = 0;
  return layers.map((layer) => {
    if (AUDIO_DOMAINS.has(layer.domain)) return layer;
    const weight = BLEND_BRIGHTNESS[layer.blendMode ?? 'normal'] ?? 0;
    if (weight <= 0) return layer;
    const opacity = layer.opacity ?? 1;
    const contribution = weight * opacity;
    if (running + contribution <= CUMULATIVE_BRIGHTNESS_BUDGET) {
      running += contribution;
      return layer;
    }
    const remaining = Math.max(0, CUMULATIVE_BRIGHTNESS_BUDGET - running);
    const cappedOpacity = Math.floor(Math.min(opacity, remaining / weight) * 1000) / 1000;
    running = CUMULATIVE_BRIGHTNESS_BUDGET;
    return { ...layer, opacity: cappedOpacity };
  });
}
