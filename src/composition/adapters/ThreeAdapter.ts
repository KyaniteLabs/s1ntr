/**
 * ThreeAdapter - Adapter for Three.js 3D layers.
 *
 * Renders Three.js scenes in a container and exposes 3D scene properties
 * for cross-layer communication. Supports camera position exports and
 * mouse coordinate imports from p5 for camera control.
 *
 * SECURITY: generated Three.js code is untrusted. It never runs in the host
 * realm: it is mounted in a sandboxed iframe (see sandboxFrame.ts, #1533).
 * GeneratedCodeGuard and the pattern list below are pre-checks that refuse to
 * mount; the iframe is the boundary.
 *
 * @example
 * ```typescript
 * const adapter = new ThreeAdapter();
 * await adapter.initialize();
 * const instance = adapter.render(layer, container, context);
 * const exports = adapter.getExports(layer);
 * adapter.destroy(layer, instance);
 * ```
 */
import type { Layer, GlobalSettings } from '../types.js';
import type { LayerAdapter, Export, Import } from './index.js';
import type { RenderContext } from '../CompositionEngine.js';
import { VENDOR_ASSETS } from '../../utils/vendorAssets.js';
import { findGeneratedCodeViolations } from '../../guardrails/GeneratedCodeGuard.js';
import { findDangerousSandboxCodePatterns, importsPrelude, loadSandboxLib, mountGuardedFrame, type SandboxedInstance } from './sandboxFrame.js';
import { scriptSafe } from '../../utils/scriptEmbed.js';
const findDangerousThreeCodePatterns = (code: string): string[] => findDangerousSandboxCodePatterns(code);
export class ThreeAdapter implements LayerAdapter {
  private threeSource?: string;
  private instances = new Map<string, SandboxedInstance>();
  async initialize(): Promise<void> {
    if (!this.threeSource) this.threeSource = await loadSandboxLib(VENDOR_ASSETS.threeGlobal);
  }
  render(layer: Layer, container: HTMLElement, context?: RenderContext): SandboxedInstance {
    const threeSource = this.threeSource;
    if (!threeSource) { throw new Error('Three.js not loaded. Call initialize() first.'); }
    const settings = context?.settings;
    const width = settings?.width || 800;
    const height = settings?.height || 600;
    const isTransparent = Boolean(layer.config.transparentBackground);
    const violations = [...findGeneratedCodeViolations(layer.code), ...findDangerousThreeCodePatterns(layer.code),];
    if (violations.length > 0) {
      throw new Error(`Blocked unsafe Three.js layer code: ${violations.join(', ')}`);
    }
    const imports = context?.state.get<Record<string, unknown>>(`__imports_${layer.id}`);
    const createsOwnRenderer = /\bnew\s+THREE\.WebGLRenderer\b/.test(layer.code);
    const adaptedUserCode = layer.code
      .replace(/\bwindow\.innerWidth\b/g, '(container.clientWidth || width)')
      .replace(/\bwindow\.innerHeight\b/g, '(container.clientHeight || height)')
      .replace(/\bdocument\.body\.appendChild\s*\(\s*renderer\.domElement\s*\)/g, 'container.appendChild(renderer.domElement)');
    const defaultRenderer = createsOwnRenderer ? '' : `
  renderer = new THREE.WebGLRenderer({ alpha: ${isTransparent} });
  renderer.setSize(width, height);
  ${isTransparent ? 'renderer.setClearColor(0x000000, 0);' : ''}
  container.appendChild(renderer.domElement);`;
    const script = `${importsPrelude(imports)}
(function () {
  var width = ${width}, height = ${height};
  var container = document.createElement('div');
  container.style.width = width + 'px';
  container.style.height = height + 'px';
  document.body.appendChild(container);
  var scene = new THREE.Scene();
  var camera = new THREE.PerspectiveCamera(75, width / height, 0.1, 1000);
  var renderer;
  var objects = [];
  var RealMesh = THREE.Mesh;
  var TrackedMesh = function (geometry, material) { var m = new RealMesh(geometry, material); objects.push(m); return m; };
  TrackedMesh.prototype = RealMesh.prototype;
  var RealScene = THREE.Scene;
  var TrackedScene = function () { var s = new RealScene(); if (${createsOwnRenderer}) scene = s; return s; };
  TrackedScene.prototype = RealScene.prototype;
  var RealCamera = THREE.PerspectiveCamera;
  var TrackedCamera = function () { var args = Array.prototype.slice.call(arguments); var c = new (Function.prototype.bind.apply(RealCamera, [null].concat(args)))(); if (${createsOwnRenderer}) camera = c; return c; };
  TrackedCamera.prototype = RealCamera.prototype;
  var RealRenderer = THREE.WebGLRenderer;
  var TrackedRenderer = function () { var args = Array.prototype.slice.call(arguments); var r = new (Function.prototype.bind.apply(RealRenderer, [null].concat(args)))(); if (${createsOwnRenderer}) renderer = r; return r; };
  TrackedRenderer.prototype = RealRenderer.prototype;
  var trackedThree = Object.assign({}, THREE, { Mesh: TrackedMesh, Scene: TrackedScene, PerspectiveCamera: TrackedCamera, WebGLRenderer: TrackedRenderer });${defaultRenderer}
  (function (THREE, scene, camera, renderer, objects, width, height) {
${adaptedUserCode}
  })(trackedThree, scene, camera, renderer, objects, width, height);
  function frame() {
    if (renderer && scene && camera) renderer.render(scene, camera);
    window.__s1ntrReport({
      cameraX: camera ? camera.position.x : undefined, cameraY: camera ? camera.position.y : undefined, cameraZ: camera ? camera.position.z : undefined,
      sceneObjects: scene ? scene.children.map(function (c) { return c.type || 'Object3D'; }) : []
    });
    requestAnimationFrame(frame);
  }
  frame();
})();`;
    const instance = mountGuardedFrame(container, violations, {
      libs: [threeSource],
      script,
      width,
      height,
      transparent: isTransparent,
      title: `Three.js layer ${layer.id}`,
    });
    const previous = this.instances.get(layer.id);
    if (!previous) {
      this.instances.set(layer.id, instance);
      return instance;
    }
    if (instance.iframe) instance.iframe.style.visibility = 'hidden';
    instance.whenSettled((ok) => {
      if (this.instances.get(layer.id) !== previous) { instance.destroy(); return; }
      if (ok) {
        if (instance.iframe) instance.iframe.style.visibility = '';
        previous.destroy();
        this.instances.set(layer.id, instance);
      } else { instance.destroy(); }
    });
    return instance;
  }
  getExports(layer: Layer): Export[] {
    const instance = this.instances.get(layer.id);
    if (!instance) return [];
    const read = (key: string) => () => instance.state[key];
    return [
      { name: 'cameraX', type: 'number', getter: read('cameraX'), description: 'Camera X position' },
      { name: 'cameraY', type: 'number', getter: read('cameraY'), description: 'Camera Y position' },
      { name: 'cameraZ', type: 'number', getter: read('cameraZ'), description: 'Camera Z position' },
      { name: 'sceneObjects', type: 'object', getter: read('sceneObjects'), description: 'Types of the objects in the scene' },
    ];
  }
  getImports(_layer: Layer): Import[] {
    return [{ from: 'p5', name: 'mouseX', as: 'cameraControlX', required: false, }, { from: 'p5', name: 'mouseY', as: 'cameraControlY', required: false, },];
  }
  destroy(layer: Layer, _instance?: unknown): void {
    const instance = this.instances.get(layer.id);
    if (instance) {
      instance.destroy();
      this.instances.delete(layer.id);
    }
  }
  validate(layer: Layer): { valid: boolean; errors?: string[] } {
    const errors: string[] = [];
    if (!layer.code.includes('THREE.Scene')) { errors.push('Missing THREE.Scene creation'); }
    if (!layer.code.includes('THREE.PerspectiveCamera')) { errors.push('Missing THREE.PerspectiveCamera creation'); }
    if (!layer.code.includes('THREE.WebGLRenderer')) { errors.push('Missing THREE.WebGLRenderer creation'); }
    return { valid: errors.length === 0, errors: errors.length > 0 ? errors : undefined, };
  }
  generateScript(layer: Layer, _settings: GlobalSettings): string {
    const transparentStyle = layer.config.transparentBackground
      ? "  container.style.background = 'transparent';\n"
      : '';
    const blendStyle = layer.config.blendMode !== 'normal'
      ? `  container.style.mixBlendMode = '${layer.config.blendMode}';\n`
      : '';
    const adapted = scriptSafe(layer.code)
      .replace(/\bwindow\.innerWidth\b/g, '(container.clientWidth || 1)')
      .replace(/\bwindow\.innerHeight\b/g, '(container.clientHeight || 1)')
      .replace(/\bdocument\.body\.appendChild\s*\(\s*renderer\.domElement\s*\)/g, 'container.appendChild(renderer.domElement)');
    return `
<!-- Three.js -->
<script src="${VENDOR_ASSETS.threeGlobal}"></script>
<script>
(function() {
  const container = document.createElement('div');
  container.className = 'layer';
  container.style.zIndex = ${layer.config.zIndex};
  container.style.opacity = ${layer.config.opacity};
${transparentStyle}${blendStyle}  document.getElementById('composition').appendChild(container);

${adapted.split('\n').map(line => '  ' + line).join('\n')}
})();
</script>`;
  }
}
export const threeAdapter = new ThreeAdapter();
