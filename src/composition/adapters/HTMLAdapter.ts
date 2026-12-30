import type { Layer, GlobalSettings } from '../types.js';
import type { LayerAdapter, Export, Import } from './index.js';
import type { RenderContext } from '../CompositionEngine.js';
import { getCSSBlendMode } from '../utils/blendModes.js';
interface HTMLLayerInstance { container: HTMLElement; elements: Map<string, Element>; styles: string[]; cleanup?: () => void; }
export class HTMLAdapter implements LayerAdapter {
  private instances = new Map<string, HTMLLayerInstance>();
  render(layer: Layer, container: HTMLElement, context?: RenderContext): HTMLLayerInstance {
    const wrapper = document.createElement('div');
    wrapper.style.position = 'absolute';
    wrapper.style.top = '0';
    wrapper.style.left = '0';
    wrapper.style.width = '100%';
    wrapper.style.height = '100%';
    wrapper.style.pointerEvents = 'none';
    wrapper.style.zIndex = String(layer.config.zIndex);
    if (layer.config.blendMode !== 'normal') { wrapper.style.mixBlendMode = getCSSBlendMode(layer.config.blendMode); }
    const { html, styles } = this.parseHTML(layer.code);
    wrapper.innerHTML = html;
    const elements = new Map<string, Element>();
    const allElements = wrapper.querySelectorAll('[id]');
    allElements.forEach(el => { const id = el.getAttribute('id'); if (id) { elements.set(id, el); } });
    if (context) { this.applyImports(layer, wrapper, context); }
    container.appendChild(wrapper);
    const instance: HTMLLayerInstance = { container: wrapper, elements, styles, };
    this.instances.set(layer.id, instance);
    return instance;
  }
  private parseHTML(code: string): { html: string; styles: string[] } {
    const styles: string[] = [];
    let cleanCode = code;
    const styleRegex = /<style[^>]*>([\s\S]*?)<\/style>/gi;
    let match: RegExpExecArray | null;
    while ((match = styleRegex.exec(code)) !== null) { styles.push(this.sanitizeCSS(match[1].trim())); }
    cleanCode = code.replace(styleRegex, '');
    cleanCode = this.sanitizeHTML(cleanCode);
    return { html: cleanCode.trim(), styles };
  }
  private sanitizeHTML(html: string): string {
    let sanitized = html.replace(/<script[^>]*>[\s\S]*?<\/script>/gi, '');
    sanitized = sanitized.replace(/javascript:/gi, '');
    sanitized = sanitized.replace(/data:text\/javascript[^"'\s>)]+/gi, '');
    sanitized = sanitized.replace(/\s+on[a-z0-9_-]+\s*=\s*(?:"[^"]*"|'[^']*'|[^\s>]+)/gi, '');
    return sanitized;
  }
  private sanitizeCSS(css: string): string {
    return css
      .replace(/javascript:/gi, '')
      .replace(/data:text\/javascript[^)"'\s;]+/gi, '')
      .replace(/expression\s*\([^)]*\)/gi, '')
      .replace(/@import[^;]+;/gi, '');
  }
  private applyImports(layer: Layer, wrapper: HTMLElement, context: RenderContext): void {
    const imports = context.state.get<Record<string, unknown>>(`__imports_${layer.id}`);
    if (!imports) return;
    Object.entries(imports).forEach(([key, value]) => {
      if (typeof value === 'number') {
        wrapper.style.setProperty(`--import-${key}`, String(value));
      } else if (typeof value === 'string') {
        wrapper.style.setProperty(`--import-${key}`, value);
      }
    });
  }
  getExports(layer: Layer): Export[] {
    const instance = this.instances.get(layer.id);
    if (!instance) return [];
    return [
      { name: 'container', type: 'object', getter: () => instance.container, description: 'Container element for this HTML layer', },
      { name: 'elements', type: 'object', getter: () => instance.elements, description: 'Map of ID -> Element for all elements with IDs', },
      { name: 'computedStyles', type: 'object', getter: () => this.getComputedStyles(instance.container), description: 'Computed CSS styles for the container', },
    ];
  }
  private getComputedStyles(element: Element): Record<string, string> {
    if (typeof window === 'undefined') return {};
    const computed = window.getComputedStyle(element);
    const styles: Record<string, string> = {};
    const properties = ['width', 'height', 'top', 'left', 'right', 'bottom', 'backgroundColor', 'color', 'fontSize', 'opacity', 'transform', 'zIndex',];
    properties.forEach(prop => { styles[prop] = computed.getPropertyValue(prop); });
    return styles;
  }
  getImports(): Import[] {
    return [ { from: 'p5', name: 'mouseX', as: 'mouseX', required: false, }, { from: 'p5', name: 'mouseY', as: 'mouseY', required: false, }, { from: 'p5', name: 'frameCount', as: 'frameCount', required: false, }, { from: 'three', name: 'cameraX', as: 'cameraX', required: false, }, { from: 'three', name: 'cameraY', as: 'cameraY', required: false, }, ];
  }
  destroy(layer: Layer, instance: unknown): void {
    const htmlInstance = instance as HTMLLayerInstance | null;
    if (htmlInstance?.container?.parentNode) { htmlInstance.container.parentNode.removeChild(htmlInstance.container); }
    if (htmlInstance?.cleanup) { htmlInstance.cleanup(); }
    this.instances.delete(layer.id);
  }
  validate(layer: Layer): { valid: boolean; errors?: string[] } {
    const errors: string[] = [];
    const code = layer.code.trim();
    if (!code) {
      errors.push('HTML content is empty');
      return { valid: false, errors };
    }
    // Check for script tags (security)
    if (/<script/i.test(code)) { errors.push('script tags are not allowed for security'); }
    const tagRegex = /<(\/?)([a-zA-Z][a-zA-Z0-9]*)[^>]*>/g;
    const stack: string[] = [];
    let match: RegExpExecArray | null;
    while ((match = tagRegex.exec(code)) !== null) {
      const isClosing = match[1] === '/';
      const tagName = match[2].toLowerCase();
      const isSelfClosing = /\/>$/.test(match[0]) || 
        ['br', 'hr', 'img', 'input', 'meta', 'link', 'area', 'base', 'col', 'embed', 'param', 'source', 'track', 'wbr'].includes(tagName);
      if (isSelfClosing) continue;
      if (isClosing) {
        const lastTag = stack.pop();
        if (lastTag !== tagName) {
          errors.push(`Mismatched tags: expected </${lastTag}>, found </${tagName}>`);
        }
      } else { stack.push(tagName); }
    }
    if (stack.length > 0) {
      errors.push(`Unclosed tags: ${stack.join(', ')}`);
    }
    if (typeof DOMParser !== 'undefined') {
      const parser = new DOMParser();
      const doc = parser.parseFromString(code, 'text/html');
      const parseError = doc.querySelector('parsererror');
      if (parseError) { errors.push('HTML parsing error detected'); }
    }
    return { valid: errors.length === 0, errors: errors.length > 0 ? errors : undefined, };
  }
  generateScript(layer: Layer, _settings: GlobalSettings): string {
    const { html, styles } = this.parseHTML(layer.code);
    const styleBlock = styles.length > 0 
      ? `<style>${styles.join('\n')}</style>` 
      : '';
    return `
<!-- HTML Layer: ${layer.id} -->
<div class="layer" style="z-index: ${layer.config.zIndex}; position: absolute; top: 0; left: 0; width: 100%; height: 100%; pointer-events: none;">
  ${styleBlock}
  ${html}
</div>`;
  }
}
export const htmlAdapter = new HTMLAdapter();
