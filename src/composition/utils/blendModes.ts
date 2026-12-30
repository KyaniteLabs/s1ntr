import type { BlendMode } from '../types.js';
const WebGLConstants = { ONE: 1, ZERO: 0, SRC_ALPHA: 0x0302, ONE_MINUS_SRC_ALPHA: 0x0303, DST_COLOR: 0x0306, ONE_MINUS_DST_COLOR: 0x0307, SRC_COLOR: 0x0300, ONE_MINUS_SRC_COLOR: 0x0301, DST_ALPHA: 0x0304, ONE_MINUS_DST_ALPHA: 0x0305, BLEND: 0x0be2, } as const;
export function getCSSBlendMode(blendMode: BlendMode): string { return blendMode; }
export function getCanvasCompositeOp(blendMode: BlendMode): GlobalCompositeOperation {
  const mapping: Record<BlendMode, GlobalCompositeOperation> = { normal: 'source-over', multiply: 'multiply', screen: 'screen', overlay: 'overlay', darken: 'darken', lighten: 'lighten', difference: 'difference', exclusion: 'exclusion', };
  return mapping[blendMode];
}
export function getWebGLBlendFunc(blendMode: BlendMode): { src: number; dst: number } {
  const { ONE, ZERO, SRC_ALPHA, ONE_MINUS_SRC_ALPHA, DST_COLOR, ONE_MINUS_SRC_COLOR } = WebGLConstants;
  switch (blendMode) {
    case 'normal':
      return { src: SRC_ALPHA, dst: ONE_MINUS_SRC_ALPHA };
    case 'multiply':
      return { src: DST_COLOR, dst: ZERO };
    case 'screen':
      return { src: ONE, dst: ONE_MINUS_SRC_COLOR };
    case 'overlay':
      return { src: DST_COLOR, dst: ONE_MINUS_SRC_ALPHA };
    case 'darken':
      return { src: ONE, dst: ONE };
    case 'lighten':
      return { src: ONE, dst: ONE };
    case 'difference':
      return { src: ONE, dst: ONE };
    case 'exclusion':
      return { src: ONE, dst: ONE };
    default:
      return { src: SRC_ALPHA, dst: ONE_MINUS_SRC_ALPHA };
  }
}
function isHTMLElement(element: unknown): element is HTMLElement { return typeof HTMLElement !== 'undefined' && element instanceof HTMLElement; }
function isCanvasRenderingContext2D(element: unknown): element is CanvasRenderingContext2D {
  if (typeof CanvasRenderingContext2D !== 'undefined' && element instanceof CanvasRenderingContext2D) { return true; }
  return (typeof element === 'object' && element !== null && 'globalCompositeOperation' in element);
}
function isWebGLRenderingContext(element: unknown): element is WebGLRenderingContext {
  if (typeof WebGLRenderingContext !== 'undefined' && element instanceof WebGLRenderingContext) { return true; }
  return (
    typeof element === 'object' && element !== null && 'enable' in element && 'blendFunc' in element &&
    typeof (element as WebGLRenderingContext).enable === 'function'
  );
}
export function applyBlendMode(
  element: HTMLElement | CanvasRenderingContext2D | WebGLRenderingContext, blendMode: BlendMode, type: 'css' | 'canvas' | 'webgl'
): void {
  switch (type) {
    case 'css': {
      if (!isHTMLElement(element)) { throw new Error('Expected HTMLElement for CSS blend mode'); }
      const cssMode = getCSSBlendMode(blendMode);
      element.style.mixBlendMode = cssMode;
      break;
    }
    case 'canvas': {
      if (!isCanvasRenderingContext2D(element)) { throw new Error('Expected CanvasRenderingContext2D for canvas blend mode'); }
      const compositeOp = getCanvasCompositeOp(blendMode);
      element.globalCompositeOperation = compositeOp;
      break;
    }
    case 'webgl': {
      if (!isWebGLRenderingContext(element)) { throw new Error('Expected WebGLRenderingContext for WebGL blend mode'); }
      const { src, dst } = getWebGLBlendFunc(blendMode);
      element.enable(element.BLEND);
      element.blendFunc(src, dst);
      break;
    }
    default:
      throw new Error(`Unknown blend mode type: ${type}`);
  }
}
