import type { Layer, GlobalSettings } from '../types.js';
import type { LayerAdapter, Export, Import } from './index.js';
import type { RenderContext } from '../CompositionEngine.js';
import { getWebGLBlendFunc } from '../utils/blendModes.js';
import { scriptString } from '../../utils/scriptEmbed.js';
interface ShaderInstance {
  canvas: HTMLCanvasElement;
  gl: WebGLRenderingContext;
  program: WebGLProgram;
  vertexShader: WebGLShader;
  fragmentShader: WebGLShader;
  positionBuffer: WebGLBuffer;
  uniforms: Map<string, WebGLUniformLocation>;
  startTime: number;
  animationId?: number;
  currentTime: number;
  pointerCleanup?: () => void;
}
const DEFAULT_VERTEX_SHADER = `
attribute vec2 a_position;
void main() {
  gl_Position = vec4(a_position, 0.0, 1.0);
}
`;
const DEFAULT_FRAGMENT_SHADER = `
precision mediump float;
uniform float u_time;
uniform vec2 u_resolution;
void main() {
  vec2 uv = gl_FragCoord.xy / u_resolution;
  gl_FragColor = vec4(uv, 0.5, 1.0);
}
`;
export class ShaderAdapter implements LayerAdapter {
  private instances = new Map<string, ShaderInstance>();
  render(layer: Layer, container: HTMLElement, context?: RenderContext): ShaderInstance {
    const width = context?.settings.width || 800;
    const height = context?.settings.height || 600;
    const canvas = document.createElement('canvas');
    canvas.width = width;
    canvas.height = height;
    canvas.style.width = '100%';
    canvas.style.height = '100%';
    container.appendChild(canvas);
    const cleanup: Array<() => void> = [() => canvas.remove()];
    try {
      const gl = canvas.getContext('webgl');
      if (!gl) { throw new Error('WebGL not supported'); }
      const { vertexSource, fragmentSource } = this.parseShaders(layer.code);
      const vertexShader = this.compileShader(gl, gl.VERTEX_SHADER, vertexSource);
      cleanup.push(() => gl.deleteShader(vertexShader));
      const fragmentShader = this.compileShader(gl, gl.FRAGMENT_SHADER, fragmentSource);
      cleanup.push(() => gl.deleteShader(fragmentShader));
      const program = this.createProgram(gl, vertexShader, fragmentShader);
      cleanup.push(() => gl.deleteProgram(program));
      const positionBuffer = this.createQuadBuffer(gl, program);
      cleanup.push(() => gl.deleteBuffer(positionBuffer));
      const uniforms = this.getUniformLocations(gl, program);
      if (layer.config.blendMode !== 'normal') {
        const { src, dst } = getWebGLBlendFunc(layer.config.blendMode);
        gl.enable(gl.BLEND);
        gl.blendFunc(src, dst);
      }
      const instance: ShaderInstance = { canvas, gl, program, vertexShader, fragmentShader, positionBuffer, uniforms, startTime: Date.now(), currentTime: 0, };
      cleanup.push(() => { if (instance.animationId !== undefined) cancelAnimationFrame(instance.animationId); instance.pointerCleanup?.(); });
      this.startRenderLoop(layer, instance);
      this.destroy(layer);
      this.instances.set(layer.id, instance);
      return instance;
    } catch (error) {
      for (const release of cleanup.reverse()) release();
      throw error;
    }
  }
  private parseShaders(code: string): { vertexSource: string; fragmentSource: string } {
    let vertexSource = '';
    let fragmentSource = '';
    const vertexMatch = code.match(/(?:\/\/\s*Vertex\s*Shader|attribute|void\s+main\s*\([^)]*\)\s*\{[\s\S]*?gl_Position)/i);
    const fragmentMatch = code.match(/(?:\/\/\s*Fragment\s*Shader|precision|gl_FragColor)/i);
    if (code.includes('// Vertex Shader') && code.includes('// Fragment Shader')) {
      const parts = code.split(/\/\/\s*Fragment\s*Shader/i);
      if (parts.length >= 2) {
        vertexSource = parts[0].replace(/\/\/\s*Vertex\s*Shader/i, '').trim();
        fragmentSource = '// Fragment Shader' + parts[1];
      }
    } else if (vertexMatch && !fragmentMatch) {
      vertexSource = code;
      fragmentSource = DEFAULT_FRAGMENT_SHADER;
    } else if (!vertexMatch && fragmentMatch) {
      vertexSource = DEFAULT_VERTEX_SHADER;
      fragmentSource = code;
    } else if (vertexMatch && fragmentMatch) {
      const vertexIndex = vertexMatch.index || 0;
      const fragmentIndex = fragmentMatch.index || code.length;
      if (vertexIndex < fragmentIndex) {
        vertexSource = code.substring(vertexIndex, fragmentIndex).trim();
        fragmentSource = code.substring(fragmentIndex).trim();
      } else {
        fragmentSource = code.substring(fragmentIndex, vertexIndex).trim();
        vertexSource = code.substring(vertexIndex).trim();
      }
    } else {
      vertexSource = DEFAULT_VERTEX_SHADER;
      fragmentSource = DEFAULT_FRAGMENT_SHADER;
    }
    if (fragmentSource && !fragmentSource.includes('precision')) { fragmentSource = 'precision mediump float;\n' + fragmentSource; }
    return { vertexSource, fragmentSource };
  }
  private compileShader(gl: WebGLRenderingContext, type: number, source: string): WebGLShader {
    const shader = gl.createShader(type);
    if (!shader) { throw new Error('Failed to create shader'); }
    gl.shaderSource(shader, source);
    gl.compileShader(shader);
    if (!gl.getShaderParameter(shader, gl.COMPILE_STATUS)) {
      const infoLog = gl.getShaderInfoLog(shader);
      gl.deleteShader(shader);
      const typeName = type === gl.VERTEX_SHADER ? 'Vertex' : 'Fragment';
      throw new Error(`${typeName} shader compilation failed: ${infoLog}`);
    }
    return shader;
  }
  private createProgram(
    gl: WebGLRenderingContext, vertexShader: WebGLShader, fragmentShader: WebGLShader
  ): WebGLProgram {
    const program = gl.createProgram();
    if (!program) { throw new Error('Failed to create program'); }
    gl.attachShader(program, vertexShader);
    gl.attachShader(program, fragmentShader);
    gl.linkProgram(program);
    if (!gl.getProgramParameter(program, gl.LINK_STATUS)) {
      const infoLog = gl.getProgramInfoLog(program);
      gl.deleteProgram(program);
      throw new Error(`Program linking failed: ${infoLog}`);
    }
    return program;
  }
  private createQuadBuffer(gl: WebGLRenderingContext, program: WebGLProgram): WebGLBuffer {
    const positions = new Float32Array([
      -1, -1, // Bottom-left
      1, -1, // Bottom-right
      -1, 1, // Top-left
      -1, 1, // Top-left
      1, -1, // Bottom-right
      1, 1, // Top-right
    ]);
    const buffer = gl.createBuffer();
    if (!buffer) { throw new Error('Failed to create buffer'); }
    gl.bindBuffer(gl.ARRAY_BUFFER, buffer);
    gl.bufferData(gl.ARRAY_BUFFER, positions, gl.STATIC_DRAW);
    const positionLocation = gl.getAttribLocation(program, 'a_position');
    if (positionLocation >= 0) {
      gl.enableVertexAttribArray(positionLocation);
      gl.vertexAttribPointer(positionLocation, 2, gl.FLOAT, false, 0, 0);
    }
    return buffer;
  }
  private getUniformLocations(gl: WebGLRenderingContext, program: WebGLProgram): Map<string, WebGLUniformLocation> {
    const uniforms = new Map<string, WebGLUniformLocation>();
    const uniformNames = ['u_time', 'u_resolution', 'u_mouse'];
    for (const name of uniformNames) {
      const location = gl.getUniformLocation(program, name);
      if (location) { uniforms.set(name, location); }
    }
    return uniforms;
  }
  private startRenderLoop(layer: Layer, instance: ShaderInstance): void {
    const mouse = { x: instance.canvas.width / 2, y: instance.canvas.height / 2 };
    const onPointerMove = (event: PointerEvent) => {
      const rect = instance.canvas.getBoundingClientRect();
      const sx = instance.canvas.width / Math.max(1, rect.width);
      const sy = instance.canvas.height / Math.max(1, rect.height);
      mouse.x = (event.clientX - rect.left) * sx;
      mouse.y = instance.canvas.height - (event.clientY - rect.top) * sy;
    };
    window.addEventListener('pointermove', onPointerMove);
    instance.pointerCleanup = () => window.removeEventListener('pointermove', onPointerMove);
    const draw = () => {
      const gl = instance.gl;
      const program = instance.program;
      const time = (Date.now() - instance.startTime) / 1000;
      instance.currentTime = time;
      gl.viewport(0, 0, instance.canvas.width, instance.canvas.height);
      gl.clearColor(0, 0, 0, 1);
      gl.clear(gl.COLOR_BUFFER_BIT);
      gl.useProgram(program);
      const timeLocation = instance.uniforms.get('u_time');
      if (timeLocation) { gl.uniform1f(timeLocation, time); }
      const resolutionLocation = instance.uniforms.get('u_resolution');
      if (resolutionLocation) { gl.uniform2f(resolutionLocation, instance.canvas.width, instance.canvas.height); }
      const mouseLocation = instance.uniforms.get('u_mouse');
      if (mouseLocation) { gl.uniform2f(mouseLocation, mouse.x, mouse.y); }
      gl.drawArrays(gl.TRIANGLES, 0, 6);
    };
    const render = () => {
      if (this.instances.get(layer.id) !== instance) return;
      try {
        draw();
        instance.animationId = requestAnimationFrame(render);
      } catch (error) {
        this.destroy(layer);
        throw error;
      }
    };
    draw();
    instance.animationId = requestAnimationFrame(render);
  }
  getExports(layer: Layer): Export[] {
    const instance = this.instances.get(layer.id);
    if (!instance) { return []; }
    return [
      { name: 'u_time', type: 'number', getter: () => instance.currentTime, description: 'Current shader time in seconds', },
      { name: 'u_resolution', type: 'object', getter: () => ({ x: instance.canvas.width, y: instance.canvas.height }), description: 'Canvas resolution', },
      { name: 'canvas', type: 'canvas', getter: () => instance.canvas, description: 'WebGL canvas element', },
      { name: 'gl', type: 'object', getter: () => instance.gl, description: 'WebGL rendering context', },
    ];
  }
  getImports(_layer: Layer): Import[] { return []; }
  validate(layer: Layer): { valid: boolean; errors?: string[] } {
    const errors: string[] = [];
    if (!layer.code || layer.code.trim().length === 0) {
      errors.push('Shader code is empty');
      return { valid: false, errors };
    }
    const code = layer.code;
    const hasVertexShader =
      code.includes('attribute') || code.includes('gl_Position') ||
      code.includes('// Vertex Shader');
    const hasFragmentShader =
      code.includes('gl_FragColor') || code.includes('precision') ||
      code.includes('// Fragment Shader');
    if (code.includes('// Vertex Shader') && code.includes('// Fragment Shader')) {
      const vertexPart = code.split(/\/\/\s*Fragment\s*Shader/i)[0];
      const fragmentPart = code.split(/\/\/\s*Fragment\s*Shader/i)[1] || '';
      if (!vertexPart.includes('void main')) { errors.push('Vertex shader missing main function'); }
      if (!fragmentPart.includes('void main')) { errors.push('Fragment shader missing main function'); }
    } else if (!hasVertexShader && !hasFragmentShader) {
      if (!code.includes('void main')) { errors.push('Shader must have a main function'); }
    } else {
      if (!hasVertexShader) { errors.push('Missing vertex shader (no attribute or gl_Position found)'); }
      if (!hasFragmentShader) { errors.push('Missing fragment shader (no gl_FragColor found)'); }
    }
    return { valid: errors.length === 0, errors: errors.length > 0 ? errors : undefined, };
  }
  generateScript(layer: Layer, settings: GlobalSettings): string {
    const { vertexSource, fragmentSource } = this.parseShaders(layer.code);
    const width = settings.width;
    const height = settings.height;
    const isTransparent = layer.config.transparentBackground;
    const clearColor = isTransparent ? '0, 0, 0, 0' : '0, 0, 0, 1';
    const canvasStyles = [
      'position: absolute',
      'top: 0',
      'left: 0',
      'width: 100%',
      'height: 100%',
      `z-index: ${layer.config.zIndex}`,
      `opacity: ${layer.config.opacity}`,
    ];
    if (layer.config.blendMode !== 'normal') {
      canvasStyles.push(`mix-blend-mode: ${layer.config.blendMode}`);
    }
    if (isTransparent) { canvasStyles.push("background: transparent"); }
    return `
<!-- Shader Layer: ${layer.id} -->
<canvas id="shader-${layer.id}" width="${width}" height="${height}" style="${canvasStyles.join('; ')}"></canvas>
<script>
(function() {
  const canvas = document.getElementById('shader-${layer.id}');
  const gl = canvas.getContext('webgl', { alpha: ${isTransparent}, premultipliedAlpha: false });
  if (!gl) {
    console.error('WebGL not supported');
    return;
  }

  // Vertex Shader
  const vertexSource = ${scriptString(vertexSource)};

  // Fragment Shader
  const fragmentSource = ${scriptString(`precision mediump float;\n${fragmentSource}`)};

  // Compile shaders
  function compileShader(gl, type, source) {
    const shader = gl.createShader(type);
    gl.shaderSource(shader, source);
    gl.compileShader(shader);
    if (!gl.getShaderParameter(shader, gl.COMPILE_STATUS)) {
      console.error('Shader compile error:', gl.getShaderInfoLog(shader));
      gl.deleteShader(shader);
      return null;
    }
    return shader;
  }

  const vertexShader = compileShader(gl, gl.VERTEX_SHADER, vertexSource);
  const fragmentShader = compileShader(gl, gl.FRAGMENT_SHADER, fragmentSource);

  if (!vertexShader || !fragmentShader) return;

  // Create program
  const program = gl.createProgram();
  gl.attachShader(program, vertexShader);
  gl.attachShader(program, fragmentShader);
  gl.linkProgram(program);

  if (!gl.getProgramParameter(program, gl.LINK_STATUS)) {
    console.error('Program link error:', gl.getProgramInfoLog(program));
    return;
  }

  gl.useProgram(program);

  // Set up geometry
  const positions = new Float32Array([-1, -1, 1, -1, -1, 1, -1, 1, 1, -1, 1, 1]);
  const buffer = gl.createBuffer();
  gl.bindBuffer(gl.ARRAY_BUFFER, buffer);
  gl.bufferData(gl.ARRAY_BUFFER, positions, gl.STATIC_DRAW);

  const positionLocation = gl.getAttribLocation(program, 'a_position');
  gl.enableVertexAttribArray(positionLocation);
  gl.vertexAttribPointer(positionLocation, 2, gl.FLOAT, false, 0, 0);

  // Get uniform locations
  const timeLocation = gl.getUniformLocation(program, 'u_time');
  const resolutionLocation = gl.getUniformLocation(program, 'u_resolution');
  const mouseLocation = gl.getUniformLocation(program, 'u_mouse');

  // Track pointer for the u_mouse contract uniform (pixel coords, origin bottom-left)
  let mouseX = ${width / 2}, mouseY = ${height / 2};
  window.addEventListener('pointermove', function (e) {
    const rect = canvas.getBoundingClientRect();
    mouseX = (e.clientX - rect.left) * (${width} / Math.max(1, rect.width));
    mouseY = ${height} - (e.clientY - rect.top) * (${height} / Math.max(1, rect.height));
  });

  // Animation loop
  const startTime = Date.now();
  function render() {
    const time = (Date.now() - startTime) / 1000;

    gl.viewport(0, 0, ${width}, ${height});
    gl.clearColor(${clearColor});
    gl.clear(gl.COLOR_BUFFER_BIT);

    if (timeLocation) gl.uniform1f(timeLocation, time);
    if (resolutionLocation) gl.uniform2f(resolutionLocation, ${width}, ${height});
    if (mouseLocation) gl.uniform2f(mouseLocation, mouseX, mouseY);

    gl.drawArrays(gl.TRIANGLES, 0, 6);
    requestAnimationFrame(render);
  }

  render();
})();
</script>`;
  }
  destroy(layer: Layer, _instance?: unknown): void {
    const shaderInstance = this.instances.get(layer.id);
    if (!shaderInstance) { return; }
    const { gl, program, vertexShader, fragmentShader, positionBuffer, animationId, pointerCleanup, canvas } = shaderInstance;
    if (animationId !== undefined) { cancelAnimationFrame(animationId); }
    pointerCleanup?.();
    gl.deleteBuffer(positionBuffer);
    gl.deleteProgram(program);
    gl.deleteShader(vertexShader);
    gl.deleteShader(fragmentShader);
    canvas.remove();
    this.instances.delete(layer.id);
  }
}
export const shaderAdapter = new ShaderAdapter();
