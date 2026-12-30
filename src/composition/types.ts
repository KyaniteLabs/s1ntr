import type { LLMResponse } from '../llm/LLMClient.js';
export type DomainType =
  | 'p5'
  | 'three'
  | 'shader'
  | 'tone'
  | 'music'
  | 'strudel'
  | 'hydra'
  | 'ascii'
  | 'video'
  | 'html'
  | 'dataviz'
  | 'glsl'
  | 'svg'
  | 'kinetic'
  | 'nbe'
  | 'datamosh'
  | 'freeform'
  | 'custom'
  | 'textgen'
  | 'group';
export type BlendMode = | 'normal' | 'multiply' | 'screen' | 'overlay' | 'darken' | 'lighten' | 'difference' | 'exclusion';
export type LayerRole = 'background' | 'overlay' | 'mask' | 'standalone';
export type MaskMode = 'alpha' | 'luminance' | 'inverse-alpha';
export interface LayerMask { id: string; sourceLayerId: string; targetLayerId: string; mode: MaskMode; invert: boolean; feather: number; }
export interface Layer {
  id: string;
  type: DomainType;
  code: string;
  config: LayerConfig;
  metadata: LayerMetadata;
  enabled: boolean;
  locked: boolean;
  parentLayerId?: string;
  isGroup?: boolean;
  children?: string[];
  name?: string;
}
export interface LayerConfig {
  zIndex: number;
  blendMode: BlendMode;
  opacity: number;
  position: { x: number; y: number };
  scale: number;
  role: LayerRole;
  transparentBackground: boolean;
}
export interface LayerMetadata {
  prompt: string;
  generator: string;
  model: string;
  generatedAt: string;
  thinking?: string;
  recoveredFromThinking?: boolean;
  validation?: { passed: boolean; errors?: string[]; };
  aestheticScore?: number;
  [key: string]: unknown;
}
export const DEFAULT_LAYER_CONFIG: LayerConfig = { zIndex: 0, blendMode: 'normal', opacity: 1.0, position: { x: 0, y: 0 }, scale: 1.0, role: 'standalone', transparentBackground: false, };
export interface Composition { id: string; layers: Layer[]; globalSettings: GlobalSettings; metadata: CompositionMetadata; }
export interface GlobalSettings { width: number; height: number; frameRate: number; backgroundColor: string; audio?: AudioSettings; }
export interface AudioSettings { sampleRate: number; enabled: boolean; volume: number; }
export const DEFAULT_GLOBAL_SETTINGS: GlobalSettings = { width: 800, height: 600, frameRate: 60, backgroundColor: '#000000', audio: { sampleRate: 44100, enabled: true, volume: 0.8, }, };
export interface CompositionMetadata { name: string; description?: string; createdAt: string; modifiedAt: string; tags: string[]; }
export type AssetType = 'image' | 'audio' | 'font' | 'data';
export interface Asset { id: string; type: AssetType; url: string; data?: string; }
export interface SinterProject {
  version: '2.0' | '1.0';
  composition: Composition;
  metadata: { created: string; modified: string; generator?: string; version?: string; };
  animations?: Animation[];
  masks?: LayerMask[];
  assets?: Asset[];
}
export interface SinterProjectV1 { version: '1.0'; composition: Composition; metadata: { created: string; modified: string; generator?: string; version?: string; }; }
export type EasingFunction = | 'linear' | 'ease' | 'ease-in' | 'ease-out' | 'ease-in-out' | 'bounce' | 'elastic' | 'back-in' | 'back-out';
export interface Keyframe { time: number; properties: Partial<LayerConfig>; easing?: EasingFunction; }
export interface Animation { id: string; layerId: string; duration: number; keyframes: Keyframe[]; loop?: boolean; autoplay?: boolean; }
export interface Export { name: string; type: 'number' | 'string' | 'boolean' | 'canvas' | 'audio' | 'object'; getter: () => unknown; description?: string; }
export interface Import { from: DomainType; name: string; as: string; required?: boolean; }
export function createLayer(
  type: DomainType, code: string, prompt: string, metadata?: Partial<LayerMetadata>, config?: Partial<LayerConfig>
): Layer {
  return {
    id: generateLayerId(),
    type,
    code,
    config: { ...DEFAULT_LAYER_CONFIG, ...config },
    metadata: { prompt, generator: metadata?.generator || 'unknown', model: metadata?.model || 'unknown', generatedAt: new Date().toISOString(), ...metadata, },
    enabled: true,
    locked: false,
  };
}
export function createLayerFromResponse(
  type: DomainType, response: LLMResponse, prompt: string, generator: string, model: string
): Layer {
  return createLayer(type, response.code, prompt, { generator, model, thinking: response.thinking, recoveredFromThinking: response.recoveredFromThinking, });
}
function generateLayerId(): string {
  return `layer_${Date.now()}_${Math.random().toString(36).substr(2, 9)}`;
}
export function createComposition(
  name: string, settings?: Partial<GlobalSettings>
): Composition {
  const now = new Date().toISOString();
  return { id: generateCompositionId(), layers: [], globalSettings: { ...DEFAULT_GLOBAL_SETTINGS, ...settings }, metadata: { name, createdAt: now, modifiedAt: now, tags: [], }, };
}
function generateCompositionId(): string {
  return `comp_${Date.now()}_${Math.random().toString(36).substr(2, 9)}`;
}
export function exportProject(composition: Composition): SinterProject {
  const now = new Date().toISOString();
  return { version: '1.0', composition, metadata: { created: composition.metadata.createdAt, modified: now, }, };
}
