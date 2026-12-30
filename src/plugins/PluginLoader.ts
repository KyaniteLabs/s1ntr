import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { formatError } from '../utils/errors.js';
import { Logger } from '../utils/Logger.js';
import type { GeneratorPlugin, PluginManifest, PluginLoadError, PluginLoadResult, PluginEvent, PluginEventHandler, } from './types.js';
import { GovernedPluginGate, type PinnedPluginManifest, type PinnedPluginWorkload, type PluginOperationCapability } from './GovernedPluginGate.js';
const __dirname = path.dirname(fileURLToPath(import.meta.url));
export class PluginLoader {
  private pluginsDir: string;
  private loadedPlugins: Map<string, GeneratorPlugin> = new Map();
  private manifests: Map<string, PluginManifest> = new Map();
  private eventHandlers: PluginEventHandler[] = [];
  private readonly legacyExecution: boolean;
  constructor(pluginsDir?: string, options: { readonly executionBoundary?: 'governed-only' | 'test-legacy'; } = {}) {
    this.pluginsDir = pluginsDir || path.resolve(__dirname, '../../plugins');
    if (options.executionBoundary === 'test-legacy' && process.env.NODE_ENV !== 'test') { throw new Error('PLUGIN_TEST_EXECUTION_BOUNDARY_FORBIDDEN'); }
    this.legacyExecution = options.executionBoundary === 'test-legacy';
  }
  admitPinnedWorkload(input: { manifest: PinnedPluginManifest; capability: PluginOperationCapability; source: string; assertCapability(capability: PluginOperationCapability): void }): PinnedPluginWorkload { return new GovernedPluginGate(input.assertCapability) .admit(input.manifest, input.capability, input.source); }
  async loadGovernedPlugin(input: {
    pluginPath: string;
    manifest: PinnedPluginManifest;
    capability: PluginOperationCapability;
    assertCapability(capability: PluginOperationCapability): void;
  }): Promise<PluginLoadResult> {
    try {
      const manifestRaw = await fs.readFile(path.join(input.pluginPath, 'plugin.json'), 'utf-8');
      const diskManifest: PluginManifest = JSON.parse(manifestRaw);
      if (!diskManifest.id || !diskManifest.entry || diskManifest.id !== input.manifest.id) {
        throw new Error('PINNED_PLUGIN_MANIFEST_MISMATCH');
      }
      const entryPath = path.resolve(input.pluginPath, diskManifest.entry);
      const rootResolved = path.resolve(input.pluginPath) + path.sep;
      if (!entryPath.startsWith(rootResolved)) throw new Error('PINNED_PLUGIN_ENTRY_ESCAPES_DIR');
      const source = await fs.readFile(entryPath, 'utf-8');
      const admitted = this.admitPinnedWorkload({ manifest: input.manifest, capability: input.capability, source, assertCapability: input.assertCapability });
      const module = await import(entryPath);
      const plugin: GeneratorPlugin = { manifest: diskManifest, generate: module.generate.bind(module), canHandle: module.canHandle?.bind(module), initialize: module.initialize?.bind(module), destroy: module.destroy?.bind(module) };
      if (plugin.initialize) await plugin.initialize();
      this.loadedPlugins.set(admitted.pluginId, plugin);
      this.manifests.set(admitted.pluginId, diskManifest);
      this.emitEvent({ type: 'plugin:loaded', pluginId: admitted.pluginId, timestamp: new Date().toISOString() });
      return { success: true, plugin };
    } catch (error) {
      const loadError: PluginLoadError = { pluginId: input.manifest.id, path: input.pluginPath, error: formatError('PluginLoader', error) };
      this.emitEvent({ type: 'plugin:error', pluginId: input.manifest.id, timestamp: new Date().toISOString(), data: loadError });
      return { success: false, error: loadError };
    }
  }
  async loadAll(): Promise<PluginLoadResult[]> {
    const results: PluginLoadResult[] = [];
    try {
      const entries = await fs.readdir(this.pluginsDir, { withFileTypes: true });
      for (const entry of entries) {
        if (entry.isDirectory()) {
          const pluginPath = path.join(this.pluginsDir, entry.name);
          const result = await this.loadPlugin(pluginPath);
          results.push(result);
        }
      }
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'ENOENT') { throw error; }
    }
    return results;
  }
  async loadPlugin(pluginPath: string): Promise<PluginLoadResult> {
    const pluginId = path.basename(pluginPath);
    if (!this.legacyExecution) {
      const error = { pluginId, path: pluginPath, error: 'UNGOVERNED_PLUGIN_EXECUTION_DISABLED' };
      this.emitEvent({ type: 'plugin:error', pluginId, timestamp: new Date().toISOString(), data: error });
      return { success: false, error };
    }
    try {
      const manifestPath = path.join(pluginPath, 'plugin.json');
      const manifestContent = await fs.readFile(manifestPath, 'utf-8');
      const manifest: PluginManifest = JSON.parse(manifestContent);
      if (!manifest.id || !manifest.entry) { throw new Error('Invalid manifest: missing id or entry'); }
      if (manifest.dependencies) {
        for (const dep of manifest.dependencies) {
          if (!this.loadedPlugins.has(dep)) {
            throw new Error(`Missing dependency: ${dep}`);
          }
        }
      }
      const entryPath = path.join(pluginPath, manifest.entry);
      const module = await import(entryPath);
      const plugin: GeneratorPlugin = { manifest, generate: module.generate.bind(module), canHandle: module.canHandle?.bind(module), initialize: module.initialize?.bind(module), destroy: module.destroy?.bind(module), };
      if (plugin.initialize) { await plugin.initialize(); }
      this.loadedPlugins.set(manifest.id, plugin);
      this.manifests.set(manifest.id, manifest);
      this.emitEvent({ type: 'plugin:loaded', pluginId: manifest.id, timestamp: new Date().toISOString(), });
      return { success: true, plugin };
    } catch (error) {
      const loadError: PluginLoadError = { pluginId, path: pluginPath, error: formatError('PluginLoader', error), };
      this.emitEvent({ type: 'plugin:error', pluginId, timestamp: new Date().toISOString(), data: loadError, });
      return { success: false, error: loadError };
    }
  }
  registerPlugin(plugin: GeneratorPlugin): void {
    if (!this.legacyExecution) throw new Error('UNGOVERNED_PLUGIN_EXECUTION_DISABLED');
    this.loadedPlugins.set(plugin.manifest.id, plugin);
    this.manifests.set(plugin.manifest.id, plugin.manifest);
    this.emitEvent({ type: 'plugin:loaded', pluginId: plugin.manifest.id, timestamp: new Date().toISOString(), });
  }
  async unloadPlugin(pluginId: string): Promise<boolean> {
    const plugin = this.loadedPlugins.get(pluginId);
    if (!plugin) return false;
    if (plugin.destroy) { await plugin.destroy(); }
    this.loadedPlugins.delete(pluginId);
    this.manifests.delete(pluginId);
    this.emitEvent({ type: 'plugin:unloaded', pluginId, timestamp: new Date().toISOString(), });
    return true;
  }
  getPlugin(id: string): GeneratorPlugin | undefined { return this.loadedPlugins.get(id); }
  getAllPlugins(): GeneratorPlugin[] { return Array.from(this.loadedPlugins.values()); }
  getManifest(id: string): PluginManifest | undefined { return this.manifests.get(id); }
  findPluginForPrompt(prompt: string): GeneratorPlugin | undefined {
    let bestPlugin: GeneratorPlugin | undefined;
    let bestScore = 0;
    for (const plugin of this.loadedPlugins.values()) {
      let score = 0;
      if (plugin.canHandle) { score = plugin.canHandle(prompt); } else {
        const lowerPrompt = prompt.toLowerCase();
        for (const keyword of plugin.manifest.keywords) {
          if (lowerPrompt.includes(keyword.toLowerCase())) { score = Math.max(score, 0.5); }
        }
        for (const domain of plugin.manifest.domains) {
          if (lowerPrompt.includes(domain.toLowerCase())) { score = Math.max(score, 0.7); }
        }
      }
      if (score > bestScore) {
        bestScore = score;
        bestPlugin = plugin;
      }
    }
    return bestPlugin;
  }
  isLoaded(id: string): boolean { return this.loadedPlugins.has(id); }
  onEvent(handler: PluginEventHandler): void { this.eventHandlers.push(handler); }
  offEvent(handler: PluginEventHandler): void {
    const index = this.eventHandlers.indexOf(handler);
    if (index >= 0) { this.eventHandlers.splice(index, 1); }
  }
  private emitEvent(event: PluginEvent): void {
    for (const handler of this.eventHandlers) {
      try {
        handler(event);
      } catch (err) { Logger.warn('PluginLoader', 'Plugin handler error:', err instanceof Error ? err.message : err); }
    }
  }
}
export const pluginLoader = new PluginLoader();
