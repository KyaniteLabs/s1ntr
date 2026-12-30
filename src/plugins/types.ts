export interface PluginManifest {
  id: string;
  name: string;
  version: string;
  description: string;
  entry: string;
  domains: string[];
  keywords: string[];
  author?: string;
  dependencies?: string[];
  minSinterVersion?: string;
}
export interface GenerateOptions { signal?: AbortSignal; bypassCache?: boolean; temperature?: number; maxTokens?: number; context?: string; }
export interface GeneratorPlugin {
  manifest: PluginManifest;
  generate(prompt: string, options?: GenerateOptions): Promise<string>;
  canHandle?(prompt: string): number;
  initialize?(): Promise<void>;
  destroy?(): Promise<void>;
}
export interface PluginLoadError { pluginId: string; path: string; error: string; }
export interface PluginLoadResult { success: boolean; plugin?: GeneratorPlugin; error?: PluginLoadError; }
export type PluginEventType = | 'plugin:loaded' | 'plugin:unloaded' | 'plugin:error' | 'generation:start' | 'generation:complete' | 'generation:error';
export interface PluginEvent { type: PluginEventType; pluginId: string; timestamp: string; data?: unknown; }
export type PluginEventHandler = (event: PluginEvent) => void;
