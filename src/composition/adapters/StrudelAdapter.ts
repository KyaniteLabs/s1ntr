import type { Layer, GlobalSettings } from '../types.js';
import type { LayerAdapter, Export, Import } from './index.js';
import type { RenderContext } from '../CompositionEngine.js';
import { Logger } from '../../utils/Logger.js';
import { VENDOR_ASSETS, sourceOfferComment } from '../../utils/vendorAssets.js';
import { hasStrudelPattern } from '../../core/validators/StrudelValidator.js';
import { scriptString } from '../../utils/scriptEmbed.js';
interface StrudelRepl {
  evaluate: (code: string) => Promise<{ pattern: StrudelPattern }>;
  stop: () => void;
  getPattern: () => StrudelPattern | null;
  getBpm: () => number;
  getCycle: () => number;
}
interface StrudelPattern { query: (state: unknown) => unknown[]; }
interface StrudelModule { repl: StrudelRepl; Pattern: unknown; }
interface WindowWithStrudel extends Window { strudel?: StrudelModule; }
interface StrudelInstance { pattern: StrudelPattern | null; repl: StrudelRepl; startTime: number; bpm: number; isPlaying: boolean; }
export class StrudelAdapter implements LayerAdapter {
  private strudelModule?: StrudelModule;
  private instances = new Map<string, StrudelInstance>();
  initialize(): void {
    if (!this.strudelModule) {
      if (typeof window !== 'undefined' && (window as WindowWithStrudel).strudel) { this.strudelModule = (window as WindowWithStrudel).strudel; }
      // Note: Strudel is browser-only, no Node.js import
    }
  }
  render(layer: Layer, container: HTMLElement, context?: RenderContext): StrudelInstance {
    const strudel = this.strudelModule;
    if (!strudel) { throw new Error('Strudel not loaded. Call async initialize() first.'); }
    const controls = document.createElement('div');
    controls.style.position = 'absolute';
    controls.style.bottom = '10px';
    controls.style.left = '10px';
    controls.style.zIndex = '1000';
    controls.innerHTML = `
      <button id="strudel-start-${layer.id}">Start Pattern</button>
      <button id="strudel-stop-${layer.id}">Stop</button>
    `;
    container.appendChild(controls);
    if (context) {
      const imports = context.state.get<Record<string, unknown>>(`__imports_${layer.id}`);
      if (imports && typeof window !== 'undefined') {
        Object.entries(imports).forEach(([key, value]) => {
          (window as unknown as Record<string, unknown>)[`__import_${key}`] = value;
        });
      }
    }
    const bpmMatch = layer.code.match(/bpm\s*\(\s*(\d+)\s*\)/);
    const bpm = bpmMatch ? parseInt(bpmMatch[1], 10) : 120;
    const startTime = Date.now();
    const instanceInfo: StrudelInstance = { pattern: null, repl: strudel.repl, startTime, bpm, isPlaying: false, };
    this.instances.set(layer.id, instanceInfo);
    try {
      strudel.repl.evaluate(layer.code).then((result) => { instanceInfo.pattern = result.pattern; }).catch((err) => { Logger.error('StrudelAdapter', 'Pattern evaluation failed:', err); });
    } catch (error) { Logger.error('StrudelAdapter', 'Error executing Strudel code:', error); }
    const startBtn = document.getElementById(`strudel-start-${layer.id}`);
    const stopBtn = document.getElementById(`strudel-stop-${layer.id}`);
    startBtn?.addEventListener('click', () => { instanceInfo.isPlaying = true; void strudel.repl.evaluate(layer.code); });
    stopBtn?.addEventListener('click', () => { instanceInfo.isPlaying = false; strudel.repl.stop(); });
    return instanceInfo;
  }
  getExports(layer: Layer): Export[] {
    const instance = this.instances.get(layer.id);
    if (!instance) return [];
    return [
      { name: 'pattern', type: 'object', getter: () => instance.pattern, description: 'Current Strudel pattern object', },
      { name: 'bpm', type: 'number', getter: () => instance.bpm, description: 'Current BPM (beats per minute)', },
      { name: 'cyclePosition', type: 'number', getter: () => instance.repl.getCycle(), description: 'Position within current cycle (0-1)', },
      { name: 'isPlaying', type: 'boolean', getter: () => instance.isPlaying, description: 'Whether the pattern is currently playing', },
      { name: 'elapsedTime', type: 'number', getter: () => (Date.now() - instance.startTime) / 1000, description: 'Time since layer started (seconds)', },
    ];
  }
  getImports(_layer: Layer): Import[] {
    return [ { from: 'tone', name: 'bpm', as: 'syncBpm', required: false, }, { from: 'tone', name: 'isPlaying', as: 'tonePlaying', required: false, }, { from: 'p5', name: 'frameCount', as: 'syncFrame', required: false, }, { from: 'p5', name: 'mouseX', as: 'modulationX', required: false, }, { from: 'p5', name: 'mouseY', as: 'modulationY', required: false, }, ];
  }
  destroy(layer: Layer, _instance: unknown): void {
    const instance = this.instances.get(layer.id);
    if (instance) {
      instance.repl.stop();
      instance.isPlaying = false;
      this.instances.delete(layer.id);
    }
  }
  validate(layer: Layer): { valid: boolean; errors?: string[] } {
    const errors: string[] = [];
    const code = layer.code.trim();
    if (!code) {
      errors.push('Code is empty');
      return { valid: false, errors };
    }
    if (!hasStrudelPattern(code)) { errors.push('Strudel code must contain pattern functions: s(), note(), stack(), or sound()'); }
    // eslint-disable-next-line no-control-regex -- the gate exists to detect non-ASCII
    if (/[^\x00-\x7F]/.test(code)) { errors.push('Strudel code contains non-ASCII characters'); }
    const openParens = (code.match(/\(/g) || []).length;
    const closeParens = (code.match(/\)/g) || []).length;
    if (openParens !== closeParens) {
      errors.push(`Strudel code has unmatched parentheses: ${openParens} opening, ${closeParens} closing`);
    }
    return { valid: errors.length === 0, errors: errors.length > 0 ? errors : undefined, };
  }
  generateScript(layer: Layer, _settings: GlobalSettings): string {
    return `
<!-- Strudel (vendored bundle) -->
${sourceOfferComment(VENDOR_ASSETS.strudel)}
<script src="${VENDOR_ASSETS.strudel}"></script>
<script>
(function() {
  strudel.initStrudel().then(function () {
    strudel.evaluate(${scriptString(layer.code)});
  });
})();
</script>`;
  }
}
export const strudelAdapter = new StrudelAdapter();
