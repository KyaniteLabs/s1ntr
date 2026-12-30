/**
 * HydraAdapter - Adapter for Hydra video synthesis layers.
 *
 * Renders Hydra video synthesis in a container and exposes
 * synth outputs and frame data for cross-layer communication.
 *
 * SECURITY: generated Hydra code is untrusted. It never runs in the host
 * realm: it is mounted in a sandboxed iframe (see sandboxFrame.ts, #1533).
 * GeneratedCodeGuard and the pattern list below are pre-checks that refuse to
 * mount; the iframe is the boundary.
 */
import type { Layer, GlobalSettings } from '../types.js';
import type { LayerAdapter, Export, Import } from './index.js';
import type { RenderContext } from '../CompositionEngine.js';
import { VENDOR_ASSETS, sourceOfferComment } from '../../utils/vendorAssets.js';
import { Logger } from '../../utils/Logger.js';
import { findGeneratedCodeViolations } from '../../guardrails/GeneratedCodeGuard.js';
import { findDangerousSandboxCodePatterns, importsPrelude, loadSandboxLib, mountGuardedFrame, type SandboxedInstance } from './sandboxFrame.js';
import { scriptSafe } from '../../utils/scriptEmbed.js';
const findDangerousHydraCodePatterns = (code: string): string[] => findDangerousSandboxCodePatterns(code);
export class HydraAdapter implements LayerAdapter {
  private hydraSource?: string;
  private instances = new Map<string, SandboxedInstance>();
  async initialize(): Promise<void> {
    if (!this.hydraSource) this.hydraSource = await loadSandboxLib(VENDOR_ASSETS.hydra);
  }
  render(layer: Layer, container: HTMLElement, context?: RenderContext): SandboxedInstance {
    const hydraSource = this.hydraSource;
    if (!hydraSource) { throw new Error('Hydra not loaded. Call async initialize() first.'); }
    const settings = context?.settings;
    const width = settings?.width || 800;
    const height = settings?.height || 600;
    const violations = [...findGeneratedCodeViolations(layer.code), ...findDangerousHydraCodePatterns(layer.code),];
    if (violations.length > 0) {
      Logger.warn('HydraAdapter', `Blocked unsafe Hydra layer code: ${violations.join(', ')}`);
    }
    const imports = context?.state.get<Record<string, unknown>>(`__imports_${layer.id}`);
    const script = `${importsPrelude(imports)}
(function () {
  var canvas = document.createElement('canvas');
  canvas.width = ${width}; canvas.height = ${height};
  canvas.style.width = '100%'; canvas.style.height = '100%';
  document.body.appendChild(canvas);
  var hydra = new Hydra({ canvas: canvas, autoLoop: true, makeGlobal: true, detectAudio: false, width: ${width}, height: ${height} });
  window.__s1ntrReport({ width: ${width}, height: ${height} });
${layer.code}
})();`;
    const instance = mountGuardedFrame(container, violations, {
      libs: [hydraSource],
      script,
      width,
      height,
      transparent: layer.config.transparentBackground,
      title: `Hydra layer ${layer.id}`,
    });
    this.instances.get(layer.id)?.destroy();
    this.instances.set(layer.id, instance);
    return instance;
  }
  getExports(layer: Layer): Export[] {
    const instance = this.instances.get(layer.id);
    if (!instance) return [];
    const read = (key: string) => () => instance.state[key];
    return [{ name: 'width', type: 'number', getter: read('width'), description: 'Canvas width' }, { name: 'height', type: 'number', getter: read('height'), description: 'Canvas height' },];
  }
  getImports(): Import[] {
    return [{ from: 'p5', name: 'canvas', as: 'p5Canvas', required: false, }, { from: 'three', name: 'canvas', as: 'threeCanvas', required: false, },];
  }
  destroy(layer: Layer, _instance: unknown): void {
    const instance = this.instances.get(layer.id);
    if (instance) {
      instance.destroy();
      this.instances.delete(layer.id);
    }
  }
  validate(layer: Layer): { valid: boolean; errors?: string[] } {
    const errors: string[] = [];
    const code = layer.code;
    if (!code || code.trim().length === 0) {
      errors.push('Code is empty');
      return { valid: false, errors };
    }
    if (!code.includes('.out(') && !code.includes('.out()')) { errors.push('Hydra code MUST end with .out() to render'); }
    const sourceFunctions = ['osc(', 'src(', 'noise(', 'shape(', 'gradient(', 'solid(', 'voronoi('];
    const hasSource = sourceFunctions.some(fn => code.includes(fn));
    if (!hasSource) { errors.push('Hydra code should use a source function: osc(), src(), noise(), shape(), gradient(), solid(), voronoi()'); }
    const invalidMethods = ['.sin(', '.cos(', '.tan('];
    for (const method of invalidMethods) {
      if (code.includes(method)) {
        errors.push(`Hydra code contains invalid method: ${method} - use math functions differently in Hydra`);
      }
    }
    return { valid: errors.length === 0, errors: errors.length > 0 ? errors : undefined, };
  }
  generateScript(layer: Layer, _settings: GlobalSettings): string {
    return `
<!-- Hydra -->
${sourceOfferComment(VENDOR_ASSETS.hydra)}
<script src="${VENDOR_ASSETS.hydra}"></script>
<script>
(function() {
  const container = document.createElement('div');
  container.className = 'layer';
  container.style.zIndex = ${layer.config.zIndex};
  document.getElementById('composition').appendChild(container);
  
  const canvas = document.createElement('canvas');
  canvas.style.width = '100%';
  canvas.style.height = '100%';
  container.appendChild(canvas);
  
  const hydra = new Hydra({
    canvas: canvas,
    autoLoop: true,
    makeGlobal: true
  });
  
${scriptSafe(layer.code).split('\n').map(line => '  ' + line).join('\n')}
})();
</script>`;
  }
}
export const hydraAdapter = new HydraAdapter();
