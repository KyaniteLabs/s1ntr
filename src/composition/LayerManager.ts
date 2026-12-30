import { Layer, LayerConfig, DomainType, Animation, Keyframe } from './types.js';
import { KeyframeAnimation } from './KeyframeAnimation.js';
const MAX_GROUP_DEPTH = 3;
export interface LayerManagerOptions { onChange?: (layers: Layer[]) => void; }
export class LayerManager {
  private layers: Layer[] = [];
  private onChange?: (layers: Layer[]) => void;
  constructor(options?: LayerManagerOptions) { this.onChange = options?.onChange; }
  getLayers(): Layer[] { return [...this.layers].sort((a, b) => a.config.zIndex - b.config.zIndex); }
  getLayer(id: string): Layer | undefined { return this.layers.find(l => l.id === id); }
  addLayer(layer: Layer): void {
    if (layer.config.zIndex === 0 && this.layers.length > 0) {
      const maxZ = Math.max(...this.layers.map(l => l.config.zIndex));
      layer.config.zIndex = maxZ + 1;
    }
    this.layers.push(layer);
    this.emitChange();
  }
  removeLayer(id: string): boolean {
    const index = this.layers.findIndex(l => l.id === id);
    if (index === -1) return false;
    const layer = this.layers[index];
    if (layer.isGroup && layer.children) {
      for (const childId of layer.children) {
        const child = this.layers.find(l => l.id === childId);
        if (child) { child.parentLayerId = undefined; }
      }
    }
    if (layer.parentLayerId) {
      const parent = this.layers.find(l => l.id === layer.parentLayerId);
      if (parent && parent.children) { parent.children = parent.children.filter(childId => childId !== id); }
    }
    this.layers.splice(index, 1);
    this.emitChange();
    return true;
  }
  updateLayer(id: string, updates: Partial<Pick<Layer, 'code' | 'enabled' | 'locked' | 'metadata'>>): boolean {
    const layer = this.layers.find(l => l.id === id);
    if (!layer) return false;
    if (updates.code !== undefined) layer.code = updates.code;
    if (updates.enabled !== undefined) layer.enabled = updates.enabled;
    if (updates.locked !== undefined) layer.locked = updates.locked;
    if (updates.metadata !== undefined) { layer.metadata = { ...layer.metadata, ...updates.metadata }; }
    this.emitChange();
    return true;
  }
  updateLayerConfig(id: string, config: Partial<LayerConfig>): boolean {
    const layer = this.layers.find(l => l.id === id);
    if (!layer) return false;
    layer.config = { ...layer.config, ...config };
    this.emitChange();
    return true;
  }
  moveLayer(id: string, newZIndex: number): boolean {
    const layer = this.layers.find(l => l.id === id);
    if (!layer) return false;
    layer.config.zIndex = newZIndex;
    this.emitChange();
    return true;
  }
  reorderLayers(orderedIds: string[]): boolean {
    if (orderedIds.length !== this.layers.length) return false;
    const currentIds = new Set(this.layers.map(l => l.id));
    if (!orderedIds.every(id => currentIds.has(id))) return false;
    orderedIds.forEach((id, index) => { const layer = this.layers.find(l => l.id === id); if (layer) layer.config.zIndex = index; });
    this.emitChange();
    return true;
  }
  toggleLayer(id: string): boolean {
    const layer = this.layers.find(l => l.id === id);
    if (!layer) return false;
    layer.enabled = !layer.enabled;
    this.emitChange();
    return true;
  }
  toggleLocked(id: string): boolean {
    const layer = this.layers.find(l => l.id === id);
    if (!layer) return false;
    layer.locked = !layer.locked;
    this.emitChange();
    return true;
  }
  duplicateLayer(id: string): Layer | null {
    const layer = this.layers.find(l => l.id === id);
    if (!layer) return null;
    const duplicated: Layer = { ...layer, id: this.generateLayerId(), config: { ...layer.config, zIndex: layer.config.zIndex + 1, }, metadata: { ...layer.metadata, generatedAt: new Date().toISOString(), }, };
    this.layers.push(duplicated);
    this.emitChange();
    return duplicated;
  }
  getLayersByType(type: DomainType): Layer[] { return this.layers.filter(l => l.type === type); }
  getEnabledLayers(): Layer[] { return this.layers.filter(l => l.enabled); }
  clear(): void {
    this.layers = [];
    this.emitChange();
  }
  get count(): number { return this.layers.length; }
  exportLayers(): Layer[] { return [...this.layers]; }
  importLayers(layers: Layer[]): void {
    this.layers = [...layers];
    this.emitChange();
  }
  createGroup(name: string, layerIds: string[]): Layer | null {
    if (layerIds.length === 0) return null;
    for (const id of layerIds) {
      const layer = this.layers.find(l => l.id === id);
      if (!layer) return null;
    }
    for (const id of layerIds) {
      if (this.getGroupDepth(id) >= MAX_GROUP_DEPTH) { return null; }
    }
    const groupId = this.generateLayerId();
    const group: Layer = {
      id: groupId,
      type: 'group',
      code: '',
      config: { zIndex: 0, blendMode: 'normal', opacity: 1.0, position: { x: 0, y: 0 }, scale: 1.0, role: 'standalone', transparentBackground: false, },
      metadata: { prompt: '', generator: 'LayerManager', model: 'internal', generatedAt: new Date().toISOString(), },
      enabled: true,
      locked: false,
      isGroup: true,
      children: [...layerIds],
      name,
    };
    if (this.layers.length > 0) {
      const maxZ = Math.max(...this.layers.map(l => l.config.zIndex));
      group.config.zIndex = maxZ + 1;
    }
    for (const id of layerIds) {
      const layer = this.layers.find(l => l.id === id);
      if (layer) { layer.parentLayerId = groupId; }
    }
    this.layers.push(group);
    this.emitChange();
    return group;
  }
  moveToGroup(layerId: string, groupId: string): boolean {
    const layer = this.layers.find(l => l.id === layerId);
    const group = this.layers.find(l => l.id === groupId);
    if (!layer || !group) return false;
    if (!group.isGroup) return false;
    if (layerId === groupId) return false;
    if (this.wouldCreateCycle(layerId, groupId)) return false;
    const targetDepth = this.getGroupDepth(groupId);
    const itemTreeDepth = this.getTreeDepth(layerId);
    if (targetDepth + 1 + itemTreeDepth > MAX_GROUP_DEPTH) return false;
    if (layer.parentLayerId) {
      const currentParent = this.layers.find(l => l.id === layer.parentLayerId);
      if (currentParent && currentParent.children) { currentParent.children = currentParent.children.filter(id => id !== layerId); }
    }
    if (!group.children?.includes(layerId)) {
      group.children = group.children || [];
      group.children.push(layerId);
    }
    layer.parentLayerId = groupId;
    this.emitChange();
    return true;
  }
  removeFromGroup(layerId: string): boolean {
    const layer = this.layers.find(l => l.id === layerId);
    if (!layer) return false;
    if (!layer.parentLayerId) return false;
    const parent = this.layers.find(l => l.id === layer.parentLayerId);
    if (!parent || !parent.children) return false;
    parent.children = parent.children.filter(id => id !== layerId);
    layer.parentLayerId = undefined;
    this.emitChange();
    return true;
  }
  toggleGroup(groupId: string): boolean {
    const group = this.layers.find(l => l.id === groupId);
    if (!group || !group.isGroup) return false;
    const newEnabledState = !group.enabled;
    group.enabled = newEnabledState;
    if (group.children) {
      for (const childId of group.children) {
        const child = this.layers.find(l => l.id === childId);
        if (child) { child.enabled = newEnabledState; }
      }
    }
    this.emitChange();
    return true;
  }
  setGroupOpacity(groupId: string, opacity: number): boolean {
    if (opacity < 0 || opacity > 1) return false;
    const group = this.layers.find(l => l.id === groupId);
    if (!group || !group.isGroup) return false;
    group.config.opacity = opacity;
    if (group.children) {
      for (const childId of group.children) {
        const child = this.layers.find(l => l.id === childId);
        if (child) { child.config.opacity = opacity; }
      }
    }
    this.emitChange();
    return true;
  }
  moveGroup(groupId: string, newZIndex: number): boolean {
    const group = this.layers.find(l => l.id === groupId);
    if (!group || !group.isGroup) return false;
    group.config.zIndex = newZIndex;
    this.emitChange();
    return true;
  }
  flattenGroup(groupId: string): boolean {
    const group = this.layers.find(l => l.id === groupId);
    if (!group || !group.isGroup) return false;
    if (group.children) {
      for (const childId of group.children) {
        const child = this.layers.find(l => l.id === childId);
        if (child) { child.parentLayerId = undefined; }
      }
    }
    const index = this.layers.findIndex(l => l.id === groupId);
    if (index !== -1) { this.layers.splice(index, 1); }
    this.emitChange();
    return true;
  }
  getGroupLayers(groupId: string): Layer[] {
    const group = this.layers.find(l => l.id === groupId);
    if (!group || !group.isGroup || !group.children) { return []; }
    return group.children .map(id => this.layers.find(l => l.id === id)) .filter((l): l is Layer => l !== undefined && !l.isGroup);
  }
  getGroupDepth(layerId: string): number {
    let depth = 0;
    let currentId = layerId;
    while (currentId) {
      const layer = this.layers.find(l => l.id === currentId);
      if (!layer || !layer.parentLayerId) break;
      depth++;
      currentId = layer.parentLayerId;
    }
    return depth;
  }
  getTreeDepth(layerId: string): number {
    const layer = this.layers.find(l => l.id === layerId);
    if (!layer || !layer.isGroup || !layer.children || layer.children.length === 0) { return 0; }
    let maxChildDepth = 0;
    for (const childId of layer.children) {
      const childDepth = this.getTreeDepth(childId);
      maxChildDepth = Math.max(maxChildDepth, childDepth);
    }
    return 1 + maxChildDepth;
  }
  private animationEngine = new KeyframeAnimation();
  private layerAnimations = new Map<string, Animation[]>();
  createAnimation(
    layerId: string, duration: number, keyframes: Keyframe[], options?: { loop?: boolean; autoplay?: boolean }
  ): Animation | null {
    const layer = this.layers.find(l => l.id === layerId);
    if (!layer) return null;
    const animation = this.animationEngine.createAnimation(layerId, duration, keyframes, options);
    const existingAnimations = this.layerAnimations.get(layerId) || [];
    existingAnimations.push(animation);
    this.layerAnimations.set(layerId, existingAnimations);
    return animation;
  }
  getAnimations(layerId: string): Animation[] { return this.layerAnimations.get(layerId) || []; }
  removeAnimation(animationId: string): boolean {
    for (const [layerId, animations] of this.layerAnimations.entries()) {
      const index = animations.findIndex(a => a.id === animationId);
      if (index !== -1) {
        animations.splice(index, 1);
        if (animations.length === 0) { this.layerAnimations.delete(layerId); }
        return true;
      }
    }
    return false;
  }
  playAnimation(animationId: string): boolean {
    for (const animations of this.layerAnimations.values()) {
      const animation = animations.find(a => a.id === animationId);
      if (animation) {
        this.animationEngine.play(animation);
        return true;
      }
    }
    return false;
  }
  pauseAnimation(animationId: string): boolean {
    for (const animations of this.layerAnimations.values()) {
      const animation = animations.find(a => a.id === animationId);
      if (animation) {
        this.animationEngine.pause(animation);
        return true;
      }
    }
    return false;
  }
  stopAnimation(animationId: string): boolean {
    for (const animations of this.layerAnimations.values()) {
      const animation = animations.find(a => a.id === animationId);
      if (animation) {
        this.animationEngine.stop(animation);
        return true;
      }
    }
    return false;
  }
  generateAnimationCSS(animationId: string): string | null {
    for (const animations of this.layerAnimations.values()) {
      const animation = animations.find(a => a.id === animationId);
      if (animation) { return this.animationEngine.generateCSS(animation); }
    }
    return null;
  }
  generateAnimationJS(animationId: string): string | null {
    for (const animations of this.layerAnimations.values()) {
      const animation = animations.find(a => a.id === animationId);
      if (animation) { return this.animationEngine.generateJS(animation); }
    }
    return null;
  }
  interpolateAnimation(animationId: string, time: number): Partial<LayerConfig> | null {
    for (const animations of this.layerAnimations.values()) {
      const animation = animations.find(a => a.id === animationId);
      if (animation) { return this.animationEngine.interpolate(animation, time); }
    }
    return null;
  }
  exportAnimations(): Animation[] {
    const all: Animation[] = [];
    for (const animations of this.layerAnimations.values()) { all.push(...animations); }
    return all;
  }
  private emitChange(): void { void this.onChange?.(this.getLayers()); }
  private generateLayerId(): string {
    return `layer_${Date.now()}_${Math.random().toString(36).substr(2, 9)}`;
  }
  private wouldCreateCycle(layerId: string, groupId: string): boolean {
    let currentId: string | undefined = groupId;
    while (currentId) {
      if (currentId === layerId) return true;
      const layer = this.layers.find(l => l.id === currentId);
      currentId = layer?.parentLayerId;
    }
    return false;
  }
}
