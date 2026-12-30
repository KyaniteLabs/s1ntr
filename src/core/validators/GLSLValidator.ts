import { expandShaderChunks } from '../../generators/glsl/ShaderChunks.js';
export interface GLSLValidationResult { valid: boolean; errors: string[]; warnings: string[]; }
export class GLSLValidator {
  static validate(code: string): GLSLValidationResult {
    const errors: string[] = [];
    const trimmed = expandShaderChunks(code.trim());
    if (!trimmed) {
      errors.push('Code is empty');
      return { valid: false, errors, warnings: [] };
    }
    errors.push(...this.validateStructure(trimmed));
    errors.push(...this.validatePreprocessor(trimmed));
    const quality = this.validateQuality(trimmed);
    errors.push(...quality.errors);
    const warnings = quality.warnings;
    errors.push(...this.validateGLSLSemantics(trimmed));
    return { valid: errors.length === 0, errors, warnings, };
  }
  private static validateStructure(code: string): string[] {
    const errors: string[] = [];
    const hasMain = /void\s+main\s*\(/.test(code);
    const hasFrag = /gl_FragColor|fragColor/.test(code);
    const hasGLPos = /gl_Position|gl_FragCoord/.test(code);
    const hasOutVec4 = /\bout\s+(?:(?:lowp|mediump|highp)\s+)?vec4\s+\w+\s*;/.test(code);
    if (!hasMain && !hasFrag && !hasGLPos && !hasOutVec4) { errors.push('GLSL shader must contain void main(), gl_FragColor/fragColor, gl_Position/gl_FragCoord, or an out vec4 fragment output'); }
    return errors;
  }
  private static validatePreprocessor(code: string): string[] {
    let depth = 0;
    for (const rawLine of code.split('\n')) {
      const line = rawLine.trim();
      if (/^#\s*(?:if|ifdef|ifndef)\b/.test(line)) { depth++; } else if (/^#\s*(?:else|elif)\b/.test(line)) {
        if (depth === 0) return ['GLSL preprocessor: #else/#elif without a matching #if'];
      } else if (/^#\s*endif\b/.test(line)) {
        if (depth === 0) return ['GLSL preprocessor: #endif without a matching #if'];
        depth--;
      }
    }
    return depth > 0 ? ['GLSL preprocessor: #if/#ifdef without a matching #endif'] : [];
  }
  static balancePreprocessor(code: string): string {
    const out: string[] = [];
    let depth = 0;
    for (const line of code.split('\n')) {
      const t = line.trim();
      if (/^#\s*if(?:n?def)?\b/.test(t)) {
        depth++;
        out.push(line);
      } else if (/^#\s*(?:else|elif)\b/.test(t)) {
        if (depth === 0) continue;
        out.push(line);
      } else if (/^#\s*endif\b/.test(t)) {
        if (depth === 0) continue;
        depth--;
        out.push(line);
      } else { out.push(line); }
    }
    while (depth > 0) { // close any unclosed conditional
      out.push('#endif');
      depth--;
    }
    return out.join('\n');
  }
  private static validateQuality(code: string): { errors: string[]; warnings: string[] } {
    const errors: string[] = [];
    const warnings: string[] = [];
    const uncommented = this.stripComments(code);
    const hasNoise = /noise|hash|fbm|snoise|voronoi/.test(uncommented);
    const hasAnimation = /\bu_time\b/.test(uncommented);
    const vec3Constructors = (uncommented.match(/\bvec3\s*\(/g) ?? []).length;
    const hasMultipleColors = vec3Constructors >= 2 ||
      /vec3\s+\w+\s*=[\s\S]*vec3\s*\([\s\S]*?,[\s\S]*?,[\s\S]*?\)/.test(uncommented);
    if (!hasNoise && !hasMultipleColors) { warnings.push('GLSL shader should use noise functions or multiple colors for complexity'); }
    if (!hasAnimation) {
      errors.push(
        'GLSL shader should animate using u_time — declare exactly "uniform float u_time;" and read it in main(). '
        + 'The host wrapper sets only u_time, u_resolution and u_mouse (lowercase, with underscores); '
        + 'uTime, U_Time, time and iTime are never set.',
      );
    }
    return { errors, warnings };
  }
  private static validateGLSLSemantics(code: string): string[] {
    const errors: string[] = [];
    const trimmed = this.stripComments(code).trim();
    const returnTypes = '(?:float|vec2|vec3|vec4|int|void|mat2|mat3|mat4)';
    const functionDefs = new Set<string>();
    const functionDeclarationIndex = new Map<string, number>();
    const functionDeclarationNameIndexes = new Set<number>();
    const funcDefMatches = trimmed.matchAll(new RegExp(`\\b${returnTypes}\\s+(\\w+)\\s*\\([^)]*\\)\\s*(?:\\{|;)`, 'g'));
    for (const match of funcDefMatches) {
      const index = match.index ?? 0;
      functionDefs.add(match[1]);
      const currentIndex = functionDeclarationIndex.get(match[1]);
      if (currentIndex === undefined || index < currentIndex) { functionDeclarationIndex.set(match[1], index); }
      const nameOffset = match[0].indexOf(match[1]);
      if (nameOffset >= 0) functionDeclarationNameIndexes.add(index + nameOffset);
    }
    const builtInFunctions = new Set([
      'radians', 'degrees',
      'sin', 'cos', 'tan', 'asin', 'acos', 'atan',
      'sinh', 'cosh', 'tanh', 'asinh', 'acosh', 'atanh',
      'pow', 'exp', 'log', 'exp2', 'log2', 'sqrt', 'inversesqrt',
      'abs', 'sign', 'floor', 'ceil', 'fract', 'mod', 'modf', 'min', 'max',
      'clamp', 'mix', 'step', 'smoothstep',
      'round', 'roundEven', 'trunc', 'isnan', 'isinf',
      'floatBitsToInt', 'floatBitsToUint', 'intBitsToFloat', 'uintBitsToFloat',
      'length', 'distance', 'dot', 'cross', 'normalize', 'faceforward', 'reflect', 'refract',
      'matrixCompMult', 'outerProduct', 'transpose', 'determinant', 'inverse',
      'lessThan', 'lessThanEqual', 'greaterThan', 'greaterThanEqual',
      'equal', 'notEqual', 'any', 'all', 'not',
      'dFdx', 'dFdy', 'fwidth',
      'texture2D', 'texture2DProj', 'texture2DLod', 'textureCube', 'textureCubeLod',
      'texture', 'textureProj', 'textureLod', 'textureGrad', 'textureProjLod',
      'textureOffset', 'texelFetch', 'textureSize',
      'vec2', 'vec3', 'vec4', 'ivec2', 'ivec3', 'ivec4',
      'uvec2', 'uvec3', 'uvec4', 'bvec2', 'bvec3', 'bvec4',
      'mat2', 'mat3', 'mat4', 'int', 'uint', 'float', 'bool'
    ]);
    const funcCallPattern = /\b(?!(?:void|float|vec2|vec3|vec4|int|bool|return|if|for|while|switch|case|default)\b)(\w+)\s*(?=\()/g;
    const funcCallMatches = trimmed.matchAll(funcCallPattern);
    const forwardCallErrors = new Set<string>();
    for (const match of funcCallMatches) {
      const funcName = match[1];
      const callIndex = match.index ?? 0;
      if (functionDeclarationNameIndexes.has(callIndex)) continue;
      if (!functionDefs.has(funcName) && !builtInFunctions.has(funcName)) {
        errors.push(`GLSL: Undefined function '${funcName}()' - must be defined before use or is a built-in`);
        continue;
      }
      const declarationIndex = functionDeclarationIndex.get(funcName);
      if (declarationIndex !== undefined && declarationIndex > callIndex && !builtInFunctions.has(funcName)) {
        forwardCallErrors.add(`GLSL: function '${funcName}()' is called before declaration`);
      }
    }
    errors.push(...forwardCallErrors);
    const lines = trimmed.split('\n');
    for (let i = 0; i < lines.length; i++) {
      const line = lines[i];
      const cleanLine = line.replace(/\/\/.*$/, '').replace(/\/\*[\s\S]*?\*\//, '');
      if (/[%]\s*[\d.]/.test(cleanLine)) {
        errors.push(`GLSL Line ${i + 1}: Invalid '%' operator - GLSL uses mod(x, y) instead of x % y`);
      }
    }
    if (/texture2D\s*\(/.test(trimmed) && !/sampler2D\s+\w+/.test(trimmed)) { errors.push('GLSL: texture2D() used but no sampler2D uniform declared'); }
    const declaredUniforms = new Set<string>();
    for (const match of trimmed.matchAll(/\buniform\s+(?:(?:lowp|mediump|highp)\s+)?\w+\s+([^;]+);/g)) {
      for (const part of match[1].split(',')) {
        const name = part.trim().split(/[\s[=]/)[0];
        if (name && /^[A-Za-z_]\w*$/.test(name)) declaredUniforms.add(name);
      }
    }
    const usedUniformLike = new Set<string>();
    for (const match of trimmed.matchAll(/\b(u_[A-Za-z_]\w*)\b/g)) { usedUniformLike.add(match[1]); }
    for (const name of usedUniformLike) {
      if (!declaredUniforms.has(name)) {
        errors.push(`GLSL: '${name}' is used but never declared as a uniform — declare it (uniform float ${name};) or drop it`);
      }
    }
    const hasGlobalUv = /\b(?:varying|in)\s+(?:(?:lowp|mediump|highp)\s+)?vec2\s+uv\s*;/.test(trimmed);
    for (const match of trimmed.matchAll(/\b(?:float|int|uint|bool|vec2|vec3|vec4|ivec2|ivec3|ivec4|bvec2|bvec3|bvec4)\s+(\w+)\s*\(([^)]*)\)\s*\{([\s\S]*?)\}/g)) {
      const [, funcName, params, body] = match;
      const receivesUv = /\bvec2\s+uv\b/.test(params);
      const declaresUv = /\bvec2\s+uv\b/.test(body);
      if (!hasGlobalUv && funcName !== 'mainImage' && funcName !== 'main' && /\buv\b/.test(body) && !receivesUv && !declaresUv) {
        errors.push(`GLSL: helper function '${funcName}' references uv without receiving or declaring it`);
      }
    }
    for (const match of trimmed.matchAll(/\b(?:const\s+)?(?:lowp\s+|mediump\s+|highp\s+)?(?:float|vec2|vec3|vec4|int|bool|mat2|mat3|mat4)\s+([A-Za-z_]\w*)\s*=\s*([^;{}]+);/g)) {
      const [, variable, initializer] = match;
      if (new RegExp(`\\b${variable}\\b`).test(initializer)) {
        errors.push(`GLSL: variable '${variable}' is used in its own initializer`);
      }
    }
    const floatNames = new Set<string>();
    for (const match of trimmed.matchAll(/\b(?:uniform\s+)?float\s+(\w+)\b/g)) { floatNames.add(match[1]); }
    for (const name of floatNames) {
      if (new RegExp(`\\b${name}\\.(?:xy|yx|rg|st)\\b`).test(trimmed)) {
        errors.push(`GLSL: float '${name}' cannot use vector field selection like .xy`);
      }
    }
    const vec3Variables = new Set<string>();
    for (const match of trimmed.matchAll(/\bvec3\s+(\w+)\s*=/g)) { vec3Variables.add(match[1]); }
    for (const variable of vec3Variables) {
      const directFragAssign = new RegExp(`\\b(?:gl_FragColor|fragColor)\\s*=\\s*${variable}\\s*;`);
      if (directFragAssign.test(trimmed)) {
        errors.push(`GLSL: Fragment output must be vec4; wrap vec3 '${variable}' as vec4(${variable}, 1.0)`);
      }
    }
    const vec2ToFloatPattern = /\bfloat\s+(\w+)\s*=\s*smoothstep\([^;]*\babs\s*\([^;]*\.(?:xy|yx|rg|st)\b[^;]*\)\s*[^;]*;/g;
    for (const match of trimmed.matchAll(vec2ToFloatPattern)) {
      errors.push(`GLSL: float '${match[1]}' is assigned a vec2 expression; reduce it with length(), .x, or .y`);
    }
    const vec2Vec3MultiplyPattern = /\b(\w+)\s*\+=\s*sin\([^;]*\buv\b[^;]*\)\s*\*\s*vec3\s*\(/g;
    for (const match of trimmed.matchAll(vec2Vec3MultiplyPattern)) {
      errors.push(`GLSL: '${match[1]}' adds a vec2 expression multiplied by vec3; convert the sine result to vec3 first`);
    }
    return errors;
  }
  private static stripComments(code: string): string {
    return code
      .replace(/\/\*[\s\S]*?\*\//g, '')
      .replace(/\/\/.*$/gm, '');
  }
  static validateHTMLWrapped(code: string): string[] {
    const errors: string[] = [];
    if (!/getContext\s*\(\s*['"](?:webgl2?|experimental-webgl)/i.test(code) || !/<canvas\b/i.test(code)) { errors.push('HTML-wrapped GLSL must include <canvas> and webgl context'); }
    return errors;
  }
  static getMinSize(): number { return 300; }
  static async compileCheck(fragmentShader: string): Promise<{ success: boolean; status?: 'pass' | 'compile-error' | 'infra-unavailable'; error?: string }> {
    const { glslCompileCheck } = await import('../../utils/glsl-compile-check.js');
    return glslCompileCheck(fragmentShader);
  }
}
