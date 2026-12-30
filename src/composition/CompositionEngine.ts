import { Layer, Composition, DomainType, GlobalSettings, DEFAULT_GLOBAL_SETTINGS, Animation, LayerMask } from './types.js';
import { LayerManager } from './LayerManager.js';
import { LayerAdapter, Import } from './adapters/index.js';
import { LayerMaskManager } from './LayerMask.js';
import { getCSSBlendMode } from './utils/blendModes.js';
import { Logger } from '../utils/Logger.js';
import { controlRecipeLayers, migrateControlRecipe, type ControlRecipe, type LegacyControlRecipe, } from './ControlRecipe.js';
import { CompositionControlRuntime, type ControlScheduler, type LayerControlBinding, } from './CompositionControlRuntime.js';
import { generateControlArtifact } from './ControlArtifact.js';
import { CompositionEvaluator, type CompositionEvaluationAttempt, type CompositionEvaluationResult, } from '../evaluation/CompositionEvaluator.js';
export interface CompositionEngineOptions { container?: HTMLElement; settings?: Partial<GlobalSettings>; onChange?: (composition: Composition) => void; }
export interface RenderContext { state: StateManager; container: HTMLElement; settings: GlobalSettings; layerInstances: Map<string, unknown>; }
export class StateManager {
  private state = new Map<string, () => unknown>();
  private subscribers = new Map<string, Set<(value: unknown) => void>>();
  register(key: string, getter: () => unknown): void { this.state.set(key, getter); }
  get<T>(key: string): T | undefined {
    const getter = this.state.get(key);
    return getter ? (getter() as T) : undefined;
  }
  subscribe(key: string, callback: (value: unknown) => void): () => void {
    if (!this.subscribers.has(key)) { this.subscribers.set(key, new Set()); }
    this.subscribers.get(key)!.add(callback);
    return () => { this.subscribers.get(key)?.delete(callback); };
  }
  clear(): void {
    this.state.clear();
    this.subscribers.clear();
  }
}
export class CompositionEngine {
  private layerManager: LayerManager;
  private maskManager: LayerMaskManager;
  private adapters = new Map<DomainType, LayerAdapter>();
  private settings: GlobalSettings;
  private container?: HTMLElement;
  private onChange?: (composition: Composition) => void;
  private renderContext?: RenderContext;
  private controlRecipe?: ControlRecipe;
  constructor(options?: CompositionEngineOptions) {
    this.settings = { ...DEFAULT_GLOBAL_SETTINGS, ...options?.settings };
    this.container = options?.container;
    this.onChange = options?.onChange;
    this.layerManager = new LayerManager({ onChange: () => this.handleLayersChange(), });
    this.maskManager = new LayerMaskManager();
  }
  registerAdapter(type: DomainType, adapter: LayerAdapter): void { this.adapters.set(type, adapter); }
  getAdapter(type: DomainType): LayerAdapter | undefined { return this.adapters.get(type); }
  loadControlRecipe(input: ControlRecipe | LegacyControlRecipe): ControlRecipe {
    const recipe = migrateControlRecipe(input);
    const layers = controlRecipeLayers(recipe);
    this.layerManager.importLayers(layers);
    this.controlRecipe = recipe;
    return this.getControlRecipe()!;
  }
  getControlRecipe(): ControlRecipe | undefined { return this.controlRecipe ? JSON.parse(JSON.stringify(this.controlRecipe)) as ControlRecipe : undefined; }
  createControlRuntime(
    bindings: ReadonlyMap<string, LayerControlBinding>, scheduler?: ControlScheduler,
  ): CompositionControlRuntime {
    if (!this.controlRecipe) { throw new Error('CompositionEngine: No control recipe loaded'); }
    return new CompositionControlRuntime(this.controlRecipe, bindings, scheduler);
  }
  generateControlHTML(): string {
    if (!this.controlRecipe) { throw new Error('CompositionEngine: No control recipe loaded'); }
    return generateControlArtifact(this.controlRecipe);
  }
  evaluateControlRecipe(
    attempts: CompositionEvaluationAttempt[], evaluator = new CompositionEvaluator(),
  ): CompositionEvaluationResult {
    if (!this.controlRecipe) { throw new Error('CompositionEngine: No control recipe loaded'); }
    return evaluator.evaluate(this.controlRecipe, attempts);
  }
  getLayerManager(): LayerManager { return this.layerManager; }
  getMaskManager(): LayerMaskManager { return this.maskManager; }
  addLayer(layer: Layer): void { this.layerManager.addLayer(layer); }
  removeLayer(id: string): boolean { return this.layerManager.removeLayer(id); }
  getLayers(): Layer[] { return this.layerManager.getLayers(); }
  updateSettings(settings: Partial<GlobalSettings>): void {
    this.settings = { ...this.settings, ...settings };
    this.handleLayersChange();
  }
  getSettings(): GlobalSettings { return { ...this.settings }; }
  setContainer(container: HTMLElement): void { this.container = container; }
  render(): void {
    if (!this.container) { throw new Error('CompositionEngine: No container set. Call setContainer() first.'); }
    this.cleanup();
    const stateManager = new StateManager();
    const layerInstances = new Map<string, unknown>();
    this.renderContext = { state: stateManager, container: this.container, settings: this.settings, layerInstances, };
    this.container.innerHTML = '';
    this.container.style.position = 'relative';
    this.container.style.width = `${this.settings.width}px`;
    this.container.style.height = `${this.settings.height}px`;
    this.container.style.backgroundColor = this.settings.backgroundColor;
    this.container.style.overflow = 'hidden';
    const layers = this.layerManager.getEnabledLayers() .sort((a, b) => a.config.zIndex - b.config.zIndex);
    for (const layer of layers) {
      const adapter = this.adapters.get(layer.type);
      if (!adapter) {
        Logger.warn('CompositionEngine', `No adapter registered for layer type: ${layer.type}`);
        continue;
      }
      const exports = adapter.getExports?.(layer) || [];
      for (const exp of exports) {
        const key = `${layer.type}.${exp.name}`;
        stateManager.register(key, exp.getter);
      }
    }
    for (const layer of layers) {
      const adapter = this.adapters.get(layer.type);
      if (!adapter) continue;
      const layerContainer = document.createElement('div');
      layerContainer.style.position = 'absolute';
      layerContainer.style.top = '0';
      layerContainer.style.left = '0';
      layerContainer.style.width = '100%';
      layerContainer.style.height = '100%';
      layerContainer.style.zIndex = String(layer.config.zIndex);
      layerContainer.style.opacity = String(layer.config.opacity);
      layerContainer.style.transform = `translate(${layer.config.position.x}px, ${layer.config.position.y}px) scale(${layer.config.scale})`;
      layerContainer.style.pointerEvents = layer.type === 'p5' || layer.type === 'three' ? 'auto' : 'none';
      if (layer.config.blendMode !== 'normal') { layerContainer.style.mixBlendMode = getCSSBlendMode(layer.config.blendMode); }
      if (layer.config.transparentBackground) { layerContainer.style.background = 'transparent'; }
      this.container.appendChild(layerContainer);
      const imports = adapter.getImports?.(layer) || [];
      this.setupImports(layer, imports, stateManager);
      try {
        const instance = adapter.render(layer, layerContainer, this.renderContext);
        layerInstances.set(layer.id, instance);
      } catch (error) {
        Logger.error('CompositionEngine', `Error rendering layer ${layer.id}:`, error);
      }
    }
  }
  cleanup(): void {
    if (!this.renderContext) return;
    for (const [layerId, instance] of this.renderContext.layerInstances) {
      const layer = this.layerManager.getLayer(layerId);
      if (layer) {
        const adapter = this.adapters.get(layer.type);
        adapter?.destroy?.(layer, instance);
      }
    }
    this.renderContext.state.clear();
    this.renderContext.layerInstances.clear();
    this.renderContext = undefined;
  }
  getAnimations(): Animation[] { return this.layerManager.exportAnimations(); }
  getMasks(): LayerMask[] { return this.maskManager.getAllMasks(); }
  exportLayers(): Layer[] { return this.layerManager.exportLayers(); }
  importLayers(layers: Layer[]): void { this.layerManager.importLayers(layers); }
  generateHTML(): string {
    const layers = this.layerManager.getEnabledLayers() .sort((a, b) => a.config.zIndex - b.config.zIndex);
    const layerScripts = layers.map(layer => { const adapter = this.adapters.get(layer.type); if (!adapter?.generateScript) return ''; return adapter.generateScript(layer, this.settings); }).filter(Boolean).join('\n\n');
    return `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8">
  <meta name="viewport" content="width=device-width, initial-scale=1.0">
  <title>Sinter Composition</title>
  <style>
    body {
      margin: 0;
      overflow: hidden;
      background: ${this.settings.backgroundColor};
    }
    #composition {
      position: relative;
      width: ${this.settings.width}px;
      height: ${this.settings.height}px;
    }
    .layer {
      position: absolute;
      top: 0;
      left: 0;
      width: 100%;
      height: 100%;
    }
  </style>
</head>
<body>
  <div id="composition"></div>
  
${layerScripts}
</body>
</html>`;
  }
  private setupImports(layer: Layer, imports: Import[], stateManager: StateManager): void {
    const importProxy: Record<string, unknown> = {};
    for (const imp of imports) {
      const key = `${imp.from}.${imp.name}`;
      Object.defineProperty(importProxy, imp.as, { get: () => stateManager.get(key), enumerable: true, });
    }
    if (this.renderContext) {
      this.renderContext.state.register(`__imports_${layer.id}`, () => importProxy);
    }
  }
  private handleLayersChange(): void { this.onChange?.(this.getComposition()); }
  private getComposition(): Composition {
    return {
      id: `comp_${Date.now()}`,
      layers: this.layerManager.exportLayers(),
      globalSettings: this.settings,
      metadata: { name: 'Untitled', createdAt: new Date().toISOString(), modifiedAt: new Date().toISOString(), tags: [], },
    };
  }
}
