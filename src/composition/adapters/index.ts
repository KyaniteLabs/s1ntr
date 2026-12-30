import type { Layer, DomainType, GlobalSettings } from '../types.js';
import type { RenderContext } from '../CompositionEngine.js';
export interface Export { name: string; type: 'number' | 'string' | 'boolean' | 'canvas' | 'audio' | 'object' | 'function'; getter: () => unknown; description?: string; }
export interface Import { from: DomainType; name: string; as: string; required?: boolean; }
export interface LayerAdapter {
  render(layer: Layer, container: HTMLElement, context?: RenderContext): unknown;
  getExports?(layer: Layer): Export[];
  getImports?(layer: Layer): Import[];
  destroy?(layer: Layer, instance: unknown): void;
  validate?(layer: Layer): { valid: boolean; errors?: string[] };
  generateScript?(layer: Layer, settings: GlobalSettings): string;
}
export class AdapterRegistry {
  private adapters = new Map<DomainType, LayerAdapter>();
  register(type: DomainType, adapter: LayerAdapter): void { this.adapters.set(type, adapter); }
  get(type: DomainType): LayerAdapter | undefined { return this.adapters.get(type); }
  has(type: DomainType): boolean { return this.adapters.has(type); }
  getTypes(): DomainType[] { return Array.from(this.adapters.keys()); }
}
export { ASCIIArtAdapter, asciiArtAdapter } from './ASCIIArtAdapter.js';
export { StrudelAdapter, strudelAdapter } from './StrudelAdapter.js';
export { ShaderAdapter, shaderAdapter } from './ShaderAdapter.js';
export { ThreeAdapter, threeAdapter } from './ThreeAdapter.js';
export { HTMLAdapter, htmlAdapter } from './HTMLAdapter.js';
export { HydraAdapter, hydraAdapter } from './HydraAdapter.js';
export { P5Adapter, p5Adapter } from './P5Adapter.js';
export { ToneAdapter, toneAdapter } from './ToneAdapter.js';
export const adapterRegistry = new AdapterRegistry();
export { registerAllAdapters, allAdapters } from './registerAdapters.js';
