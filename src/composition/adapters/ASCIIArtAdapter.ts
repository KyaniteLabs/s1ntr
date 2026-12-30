import type { Layer, GlobalSettings } from '../types.js';
import type { LayerAdapter, Export, Import } from './index.js';
import type { RenderContext } from '../CompositionEngine.js';
import { getCSSBlendMode } from '../utils/blendModes.js';
interface ASCIIInstance { element: HTMLPreElement; code: string; width: number; height: number; lineCount: number; maxLineLength: number; }
export class ASCIIArtAdapter implements LayerAdapter {
  private instances = new Map<string, ASCIIInstance>();
  async initialize(): Promise<void> { return Promise.resolve(); }
  render(layer: Layer, container: HTMLElement, _context?: RenderContext): HTMLPreElement {
    const code = layer.code;
    const lines = code.split('\n');
    const lineCount = lines.length;
    const maxLineLength = Math.max(...lines.map(line => line.length));
    const preElement = document.createElement('pre');
    preElement.textContent = code;
    preElement.style.fontFamily = 'monospace, "Courier New", Courier';
    preElement.style.whiteSpace = 'pre';
    preElement.style.margin = '0';
    preElement.style.padding = '10px';
    preElement.style.zIndex = String(layer.config.zIndex);
    preElement.dataset.layerId = layer.id;
    if (layer.config.blendMode !== 'normal') { preElement.style.mixBlendMode = getCSSBlendMode(layer.config.blendMode); }
    container.appendChild(preElement);
    const instance: ASCIIInstance = { element: preElement, code, width: maxLineLength, height: lineCount, lineCount, maxLineLength, };
    this.instances.set(layer.id, instance);
    return preElement;
  }
  getExports(layer: Layer): Export[] {
    const instance = this.instances.get(layer.id);
    if (!instance) return [];
    return [
      { name: 'characterData', type: 'string', getter: () => instance.code, description: 'Raw ASCII art character data', },
      { name: 'width', type: 'number', getter: () => instance.width, description: 'Width in characters (longest line)', },
      { name: 'height', type: 'number', getter: () => instance.height, description: 'Height in lines', },
      { name: 'lineCount', type: 'number', getter: () => instance.lineCount, description: 'Number of lines in the ASCII art', },
      { name: 'maxLineLength', type: 'number', getter: () => instance.maxLineLength, description: 'Length of the longest line', },
    ];
  }
  getImports(): Import[] { return []; }
  destroy(layer: Layer, _instance: unknown): void {
    const instance = this.instances.get(layer.id);
    if (instance) {
      instance.element.remove();
      this.instances.delete(layer.id);
    }
  }
  validate(layer: Layer): { valid: boolean; errors?: string[] } {
    const errors: string[] = [];
    const code = layer.code;
    if (!code || code.trim().length === 0) {
      errors.push('ASCII art content is empty');
      return { valid: false, errors };
    }
    const allowedExtendedChars = /[\u2500-\u257F\u2580-\u259F]/;
    const nonASCIIChars = new Set<string>();
    for (const char of code) {
      const codePoint = char.codePointAt(0) || 0;
      const isStandardASCII = codePoint >= 0 && codePoint <= 127;
      const isExtendedASCII = allowedExtendedChars.test(char);
      if (!isStandardASCII && !isExtendedASCII) { nonASCIIChars.add(char); }
    }
    if (nonASCIIChars.size > 0) {
      const chars = Array.from(nonASCIIChars).slice(0, 5).join(', ');
      const more = nonASCIIChars.size > 5 ? ` and ${nonASCIIChars.size - 5} more` : '';
      errors.push(`ASCII art contains non-ASCII characters: ${chars}${more}`);
    }
    return { valid: errors.length === 0, errors: errors.length > 0 ? errors : undefined, };
  }
  generateScript(layer: Layer, _settings: GlobalSettings): string {
    const escapedCode = this.escapeHTML(layer.code);
    const { zIndex, opacity } = layer.config;
    return `
<!-- ASCII Art Layer: ${layer.id} -->
<pre data-layer-id="${layer.id}" style="
  font-family: monospace, 'Courier New', Courier;
  white-space: pre;
  margin: 0;
  padding: 10px;
  z-index: ${zIndex};
  opacity: ${opacity};
">${escapedCode}</pre>`;
  }
  private escapeHTML(str: string): string {
    return str
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#039;');
  }
}
export const asciiArtAdapter = new ASCIIArtAdapter();
