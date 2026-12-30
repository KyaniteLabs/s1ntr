import type { LayerMask, MaskMode } from './types.js';
export class LayerMaskManager {
  private masks = new Map<string, LayerMask>();
  createMask(
    sourceLayerId: string, targetLayerId: string, mode: MaskMode = 'alpha'
  ): LayerMask {
    const mask: LayerMask = { id: this.generateMaskId(), sourceLayerId, targetLayerId, mode, invert: false, feather: 0, };
    this.masks.set(mask.id, mask);
    return mask;
  }
  removeMask(maskId: string): boolean { return this.masks.delete(maskId); }
  updateMask(
    maskId: string, updates: Partial<Omit<LayerMask, 'id'>>
  ): boolean {
    const mask = this.masks.get(maskId);
    if (!mask) { return false; }
    Object.assign(mask, updates);
    return true;
  }
  getMasksForLayer(layerId: string): LayerMask[] { return this.getAllMasks().filter((mask) => mask.targetLayerId === layerId); }
  getMasksForSourceLayer(layerId: string): LayerMask[] { return this.getAllMasks().filter((mask) => mask.sourceLayerId === layerId); }
  getMask(maskId: string): LayerMask | undefined {
    const mask = this.masks.get(maskId);
    return mask ? { ...mask } : undefined;
  }
  hasMask(maskId: string): boolean { return this.masks.has(maskId); }
  getAllMasks(): LayerMask[] { return Array.from(this.masks.values()).map((mask) => ({ ...mask })); }
  clearMasks(): void { this.masks.clear(); }
  applyMask(
    container: HTMLElement, mask: LayerMask, sourceCanvas: HTMLCanvasElement
  ): void {
    if (!sourceCanvas) { return; }
    const maskUrl = sourceCanvas.toDataURL();
    const maskValue = `url(${maskUrl})`;
    container.style.maskImage = maskValue;
    container.style.webkitMaskImage = maskValue;
    const mode = this.getCSSMaskMode(mask);
    container.style.maskMode = mode;
    (container.style as CSSStyleDeclaration & { webkitMaskMode?: string }).webkitMaskMode = mode;
    if (mask.feather > 0) {
      container.style.maskComposite = 'source-in';
      // Note: CSS mask blur is limited, consider canvas for advanced feathering
    }
  }
  generateCSSMask(mask: LayerMask): string {
    const mode = this.getCSSMaskMode(mask);
    const invert = mask.invert || mask.mode === 'inverse-alpha';
    const properties = [
      'mask-image: var(--mask-source);',
      `mask-mode: ${mode};`,
      '-webkit-mask-image: var(--mask-source);',
      `-webkit-mask-mode: ${mode};`,
    ];
    if (mask.feather > 0) {
      properties.push(`filter: blur(${mask.feather}px);`);
    }
    if (invert) {
      properties.push('mask-composite: exclude;');
      properties.push('-webkit-mask-composite: xor;');
    }
    return properties.join('\n  ');
  }
  generateCanvasMask(
    mask: LayerMask, ctx: CanvasRenderingContext2D, sourceCanvas: HTMLCanvasElement
  ): void {
    const prevComposite = ctx.globalCompositeOperation;
    const prevFilter = ctx.filter;
    if (mask.feather > 0) {
      ctx.filter = `blur(${mask.feather}px)`;
    }
    const compositeOp = this.getCanvasCompositeOperation(mask);
    ctx.globalCompositeOperation = compositeOp;
    ctx.drawImage(sourceCanvas, 0, 0);
    ctx.globalCompositeOperation = prevComposite;
    ctx.filter = prevFilter;
  }
  applyWebGLMask(
    mask: LayerMask, gl: WebGLRenderingContext, _maskTexture?: WebGLTexture
  ): void {
    gl.enable(gl.STENCIL_TEST);
    const stencilFunc = this.getWebGLStencilFunc(mask);
    gl.stencilFunc(stencilFunc, 1, 0xff);
    gl.stencilOp(gl.KEEP, gl.KEEP, gl.REPLACE);
    gl.clear(gl.STENCIL_BUFFER_BIT);
    gl.stencilFunc(gl.EQUAL, 1, 0xff);
    gl.stencilOp(gl.KEEP, gl.KEEP, gl.KEEP);
    // After rendering target content, disable stencil
    // gl.disable(gl.STENCIL_TEST);
  }
  private getCSSMaskMode(mask: LayerMask): string {
    switch (mask.mode) {
      case 'luminance':
        return 'luminance';
      case 'alpha':
      case 'inverse-alpha':
      default:
        return 'alpha';
    }
  }
  private getCanvasCompositeOperation(mask: LayerMask): GlobalCompositeOperation {
    const effectiveMode = mask.mode === 'inverse-alpha' || mask.invert ? 'inverse-alpha' : mask.mode;
    switch (effectiveMode) {
      case 'inverse-alpha':
        return 'destination-out';
      case 'luminance':
        return 'destination-in';
      case 'alpha':
      default:
        return 'destination-in';
    }
  }
  private getWebGLStencilFunc(mask: LayerMask): number {
    const invert = mask.invert || mask.mode === 'inverse-alpha';
    return invert ? WebGLRenderingContext.NEVER : WebGLRenderingContext.ALWAYS;
  }
  private generateMaskId(): string {
    return `mask_${Date.now()}_${Math.random().toString(36).substr(2, 9)}`;
  }
}
export class LayerMaskGroup {
  private manager: LayerMaskManager;
  private maskIds: string[] = [];
  constructor(manager: LayerMaskManager) { this.manager = manager; }
  maskMultipleLayers(
    sourceLayerId: string, targetLayerIds: string[], mode: MaskMode = 'alpha'
  ): string[] {
    this.maskIds = targetLayerIds.map((targetId) => { const mask = this.manager.createMask(sourceLayerId, targetId, mode); return mask.id; });
    return this.maskIds;
  }
  clear(): void {
    for (const maskId of this.maskIds) { this.manager.removeMask(maskId); }
    this.maskIds = [];
  }
  updateAll(updates: Partial<Omit<LayerMask, 'id'>>): void {
    for (const maskId of this.maskIds) { this.manager.updateMask(maskId, updates); }
  }
}
