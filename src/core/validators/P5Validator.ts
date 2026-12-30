import traverseModule from '@babel/traverse';
import { P5_GENERATED_GLOBALS } from './p5Globals.generated.js';
import { VALIDATOR_CACHE_MAX_BYTES, VALIDATOR_RESULT_CACHE_MAX_ENTRIES, blankJsCommentsAndStrings, extractInlineJsScriptBodies, hasFunctionOption, isAlreadyWrapped, parseJsFast, validatorCacheKey, validatorLruGet, validatorLruSet, walkMarkup, } from './types.js';
export interface P5ValidationResult { valid: boolean; errors: string[]; }
export class P5Validator {
  private static readonly P5_GLOBALS = new Set<string>([
    ...P5_GENERATED_GLOBALS,
    'Array', 'Boolean', 'Date', 'Error', 'JSON', 'Map', 'Math', 'Number', 'Object', 'Promise', 'Set', 'String',
    'console', 'document', 'p5', 'window',
    'FOUR_PI', 'THREE_PI', 'THREE_PI_2', 'THREE_QUARTERS_PI',
    'draw', 'drawingContext', 'setup',
    'isNaN', 'isFinite', 'parseInt', 'parseFloat', 'Infinity', 'NaN', 'undefined',
    'globalThis', 'RegExp', 'Uint8ClampedArray', 'ImageData',
    'AudioContext', 'OscillatorNode', 'AnalyserNode', 'GainNode',
    'Float32Array', 'Float64Array', 'Int32Array', 'Uint8Array', 'Uint32Array', 'ArrayBuffer',
    'navigator', 'setTimeout', 'setInterval', 'clearTimeout', 'clearInterval', 'requestAnimationFrame',
    'performance', 'localStorage', 'devicePixelRatio', 'location', 'URL', 'fetch',
    'windowResized',
    'mouseClicked', 'mousePressed', 'mouseReleased', 'mouseMoved', 'mouseDragged', 'mouseWheel',
    'doubleClicked', 'keyPressed', 'keyReleased', 'keyTyped', 'touchStarted',
    'touchMoved', 'touchEnded',
  ]);
  private static readonly P5_CALLABLE_GLOBALS = new Set([
    'background', 'beginShape', 'bezier', 'bezierVertex', 'bezierPoint', 'bezierTangent', 'blendMode',
    'circle', 'color', 'colorMode', 'constrain', 'cos', 'createCanvas', 'createGraphics', 'createVector',
    'curveVertex', 'curvePoint', 'curveTangent', 'dist', 'ellipse', 'endShape', 'fill', 'image', 'lerp',
    'lerpColor', 'line', 'map', 'max', 'millis', 'min', 'nf', 'noise', 'noFill', 'noLoop', 'noStroke',
    'pixelDensity', 'point', 'pop', 'push', 'quadraticVertex', 'radians', 'random', 'rect', 'rectMode',
    'resizeCanvas', 'rotate', 'scale', 'sin', 'stroke', 'strokeWeight', 'text', 'textAlign', 'textFont',
    'textSize', 'textStyle', 'translate', 'triangle', 'vertex',
  ]);
  private static readonly COLOR_FUNCTIONS = new Set(['fill', 'stroke', 'background', 'color', 'colorMode', 'tint', 'ambientLight', 'specularColor', 'lerpColor',]);
  private static readonly traverseAst = (
    typeof traverseModule === 'function' ? traverseModule : (traverseModule as unknown as { default: typeof traverseModule }).default
  ) as typeof traverseModule;
  private static readonly validationCache = new Map<string, P5ValidationResult>();
  static validate(code: string, options?: { sanitizeNonAscii?: boolean }): P5ValidationResult {
    const sanitizeNonAscii = options?.sanitizeNonAscii ?? true;
    const canCache = code.length <= VALIDATOR_CACHE_MAX_BYTES && !hasFunctionOption(options);
    const cacheKey = canCache ? validatorCacheKey(code, sanitizeNonAscii ? '1' : '0') : null;
    if (cacheKey !== null) {
      const cached = validatorLruGet(this.validationCache, cacheKey);
      if (cached !== undefined) return { valid: cached.valid, errors: [...cached.errors] };
    }
    const errors: string[] = [];
    const trimmed = code.trim();
    if (!trimmed) {
      errors.push('Code is empty');
      if (cacheKey !== null) { validatorLruSet(this.validationCache, cacheKey, { valid: false, errors: ['Code is empty'] }, VALIDATOR_RESULT_CACHE_MAX_ENTRIES); }
      return { valid: false, errors };
    }
    const sanitized = sanitizeNonAscii ? this.sanitizeNonAsciiOperators(trimmed) : trimmed;
    const isHTMLWrapped = this.isAlreadyWrapped(sanitized);
    if (isHTMLWrapped) { errors.push(...this.validateHTMLWrapped(sanitized, sanitizeNonAscii)); } else { errors.push(...this.validateRawJS(sanitized, sanitizeNonAscii)); }
    const result: P5ValidationResult = { valid: errors.length === 0, errors };
    if (cacheKey !== null) {
      validatorLruSet(this.validationCache, cacheKey, { valid: result.valid, errors: [...result.errors] }, VALIDATOR_RESULT_CACHE_MAX_ENTRIES);
    }
    return result;
  }
  private static isAlreadyWrapped(code: string): boolean {
    return isAlreadyWrapped(code);
  }
  private static validateRawJS(code: string, sanitizeNonAscii: boolean = true): string[] {
    const errors: string[] = [];
    errors.push(...this.validateJavaScriptSyntax(code, sanitizeNonAscii));
    if (errors.length === 0) {
      errors.push(...this.validateReferencedIdentifiers(code));
      errors.push(...this.validateColorArgs(code));
    }
    const surface = blankJsCommentsAndStrings(code);
    const hasSetup = /function\s+setup\s*\(/.test(surface);
    const hasArrowSetup = /(?:const|let|var)\s+setup\s*=\s*(?:\([^)]*\)|\w+)\s*=>/.test(surface);
    const hasDraw = /function\s+draw\s*\(/.test(surface);
    const hasArrowDraw = /(?:const|let|var)\s+draw\s*=\s*(?:\([^)]*\)|\w+)\s*=>/.test(surface);
    const hasCreateCanvas = /createCanvas\s*\(/.test(surface);
    if (!hasSetup && !hasArrowSetup && !hasDraw && !hasArrowDraw && !hasCreateCanvas) {
      errors.push('p5.js code must contain at least one of: function setup(), const setup = () =>..., function draw(), const draw = () =>..., or createCanvas()');
    }
    if (isAlreadyWrapped(code)) { errors.push('p5.js code looks like HTML but was detected as raw JS — unexpected'); }
    errors.push(...this.validateParticleLuminosity(surface));
    return errors;
  }
  private static validateHTMLWrapped(code: string, sanitizeNonAscii: boolean = true): string[] {
    const errors: string[] = [];
    if (!/p5\.js|p5\.min\.js/.test(code)) { errors.push('HTML-wrapped p5.js must include p5.js CDN'); }
    const scriptBodies = extractInlineJsScriptBodies(code);
    if (!/<script\b/i.test(code)) { errors.push('HTML-wrapped p5.js should contain a <script> tag with the sketch code'); }
    const inlineScripts = scriptBodies .filter((s) => s.body.trim().length > 0) .map((s) => s.body.trim());
    for (const scriptBody of inlineScripts) {
      const syntaxErrors = this.validateJavaScriptSyntax(scriptBody, sanitizeNonAscii);
      errors.push(...syntaxErrors);
      if (syntaxErrors.length === 0) {
        try {
          errors.push(...this.validateReferencedIdentifiers(scriptBody));
        } catch { /* unparseable despite the syntax gate — treated as invalid */ }
        errors.push(...this.validateColorArgs(scriptBody));
      }
    }
    return errors;
  }
  private static validateJavaScriptSyntax(code: string, sanitizeNonAscii: boolean = true): string[] {
    const sanitized = sanitizeNonAscii ? this.sanitizeNonAsciiOperators(code) : code;
    try {
      parseJsFast(sanitized, { sourceType: 'script', allowReturnOutsideFunction: false, plugins: ['jsx'] });
      return [];
    } catch (error) {
      return [`p5.js code has invalid JavaScript syntax: ${this.formatParseError(error)}`];
    }
  }
  static sanitizeNonAsciiOperators(code: string): string {
    // eslint-disable-next-line no-control-regex
    if (!/[^\x00-\x7f]/.test(code)) return code;
    const sanitizeJsSegment = (segment: string): string => {
      // eslint-disable-next-line no-control-regex
      if (!/[^\x00-\x7f]/.test(segment)) return segment;
      const masked = blankJsCommentsAndStrings(segment);
      let out = '';
      for (let i = 0; i < segment.length; i += 1) {
        const ch = segment[i];
        out += (ch.codePointAt(0) ?? 0) > 0x7f && masked[i] === ch ? ' ' : ch;
      }
      return out;
    };
    if (!isAlreadyWrapped(code)) return sanitizeJsSegment(code);
    const walk = walkMarkup(code);
    const scriptSpans = walk.scripts.filter((s) => s.kind !== 'data' && !s.foreign);
    if (scriptSpans.length === 0) return code;
    let out = '';
    let copied = 0;
    for (const s of scriptSpans) {
      if (s.bodyStart < copied) continue;
      out += code.slice(copied, s.bodyStart) + sanitizeJsSegment(code.slice(s.bodyStart, s.bodyEnd));
      copied = s.bodyEnd;
    }
    return out + code.slice(copied);
  }
  private static validateColorArgs(code: string): string[] {
    let ast: ReturnType<typeof parseJsFast>;
    try {
      ast = parseJsFast(code, { sourceType: 'script', allowReturnOutsideFunction: false, plugins: ['jsx'] });
    } catch { return []; }
    const colorFns = this.COLOR_FUNCTIONS;
    const offenders = new Set<string>();
    this.traverseAst(ast, {
      CallExpression(path) {
        const callee = path.node.callee;
        const name = callee.type === 'Identifier'
          ? callee.name
          : callee.type === 'MemberExpression' && !callee.computed && callee.property.type === 'Identifier' ? callee.property.name : null;
        if (!name || !colorFns.has(name)) return;
        const first = path.node.arguments[0];
        if (first && first.type === 'Identifier' && first.name === 'arguments') { offenders.add(name); }
      },
    });
    if (offenders.size === 0) return [];
    return [
      `p5.js color function(s) called with the \`arguments\` object (${Array.from(offenders).sort().join(', ')}) — use \`...arguments\` (spread) or explicit values; passing \`arguments\` throws "[object Arguments] is not a valid color representation" at runtime`,
    ];
  }
  private static validateReferencedIdentifiers(code: string): string[] {
    const ast = parseJsFast(code, { sourceType: 'script', allowReturnOutsideFunction: false, plugins: ['jsx'], });
    const missing = new Set<string>();
    const assignedGlobals = new Set<string>();
    const shadowedCalls = new Set<string>();
    this.traverseAst(ast, { AssignmentExpression(path) { const left = path.node.left; if (left.type === 'Identifier' && !path.scope.hasBinding(left.name)) { assignedGlobals.add(left.name); } }, });
    this.traverseAst(ast, {
      CallExpression(path) {
        const callee = path.node.callee;
        if (callee.type !== 'Identifier' || !P5Validator.P5_CALLABLE_GLOBALS.has(callee.name)) return;
        const binding = path.scope.getBinding(callee.name);
        if (binding) { shadowedCalls.add(callee.name); }
      },
      ReferencedIdentifier(path) {
        const name = path.node.name;
        if (!path.scope.hasBinding(name) && !P5Validator.P5_GLOBALS.has(name) && !assignedGlobals.has(name)) { missing.add(name); }
      },
    });
    return [
      ...Array.from(missing) .sort()
        .map((name) => `p5.js code references undeclared identifier: ${name}`),
      ...Array.from(shadowedCalls) .sort()
        .map((name) => `p5.js code declares local ${name} and then calls ${name}(), shadowing the p5.js function`),
    ];
  }
  private static formatParseError(error: unknown): string {
    if (error instanceof Error) { return error.message; }
    return String(error);
  }
  private static validateParticleLuminosity(code: string): string[] {
    const isParticleSystem =
      /class\s+Particle\b/.test(code)
      || /new\s+Particle\b/.test(code)
      || /\bNUM_PARTICLES\b/.test(code)
      || /\bPARTICLE_COUNT\b/.test(code);
    if (!isParticleSystem) return [];
    if (!this.hasNearBlackBackground(code)) return [];
    const errors: string[] = [];
    const countMatch = code.match(
      /(?:\bNUM_PARTICLES\b|\bPARTICLE_COUNT\b|\bconst\s+NUM\b)\s*=\s*(\d+)/,
    );
    if (countMatch) {
      const count = Number(countMatch[1]);
      if (Number.isFinite(count) && count < 100) {
        errors.push(
          `p5 particle system count ${count} is too sparse for a near-black canvas; use ≥100 particles (preferably ≥120) with readable size and soft glow so the frame fills`,
        );
      }
    }
    if (!this.hasParticleLuminosityTechnique(code)) {
      errors.push(
        'p5 particle system on a near-black background has no soft glow / high-alpha luminosity technique — will read as dim sparse points; add soft halo ellipses (size*2 at low alpha), blendMode(ADD), shadowBlur, or an alpha floor ≥140 with bright cores',
      );
    }
    const lifeAlphaCeiling = this.findLifeAlphaCeiling(code);
    if (lifeAlphaCeiling !== null && lifeAlphaCeiling < 100) {
      errors.push(
        `p5 particle life alpha ceiling ${lifeAlphaCeiling} is too low for a near-black canvas — particles stay dim/translucent; raise the alpha floor (RGB ≥140 or HSB alpha ≥70) and keep soft glow so the field reads luminous`,
      );
    }
    return errors;
  }
  private static hasNearBlackBackground(code: string): boolean {
    if (/\bbackground\s*\(\s*0\s*\)/.test(code)) return true;
    if (/\bbackground\s*\(\s*([0-9]|1[0-9]|2[0-4])\s*\)/.test(code)) return true;
    for (const match of code.matchAll(/\bbackground\s*\(\s*(\d+)\s*,\s*(\d+)\s*,\s*(\d+)\s*(?:,\s*[\d.]+\s*)?\)/g)) {
      const r = Number(match[1]);
      const g = Number(match[2]);
      const b = Number(match[3]);
      if (r <= 24 && g <= 24 && b <= 30) return true;
    }
    if (/\bcolorMode\s*\(\s*HSB\b/.test(code)) {
      for (const match of code.matchAll(/\bbackground\s*\(\s*[\d.]+\s*,\s*[\d.]+\s*,\s*([\d.]+)\s*(?:,\s*[\d.]+\s*)?\)/g)) {
        if (Number(match[1]) < 12) return true;
      }
    }
    if (/background\s*\(\s*(?:PALETTE\.)?bg\s*\)/.test(code) || /background\s*\(\s*BG\s*\)/.test(code)) {
      if (/bg\s*:\s*\[\s*(\d+)\s*,\s*(\d+)\s*,\s*(\d+)\s*\]/.test(code)
        || /(?:const|let)\s+BG\s*=\s*\[\s*(\d+)\s*,\s*(\d+)\s*,\s*(\d+)\s*\]/.test(code)) {
        const paletteBg = code.match(/(?:bg\s*:\s*|BG\s*=\s*)\[\s*(\d+)\s*,\s*(\d+)\s*,\s*(\d+)\s*\]/);
        if (paletteBg) {
          const r = Number(paletteBg[1]);
          const g = Number(paletteBg[2]);
          const b = Number(paletteBg[3]);
          if (r <= 24 && g <= 24 && b <= 30) return true;
        }
      }
    }
    if (/background\s*\(\s*\.\.\.(?:PALETTE\.)?bg\s*\)/.test(code)
      || /background\s*\(\s*\.\.\.BG\s*\)/.test(code)
      || /background\s*\(\s*BG\[\s*0\s*\]\s*,\s*BG\[\s*1\s*\]\s*,\s*BG\[\s*2\s*\]\s*\)/.test(code)
      || /background\s*\(\s*PALETTE\.bg\[\s*0\s*\]/.test(code)) {
      const paletteBg = code.match(/(?:bg\s*:\s*|BG\s*=\s*)\[\s*(\d+)\s*,\s*(\d+)\s*,\s*(\d+)\s*\]/);
      if (paletteBg) {
        const r = Number(paletteBg[1]);
        const g = Number(paletteBg[2]);
        const b = Number(paletteBg[3]);
        if (r <= 24 && g <= 24 && b <= 30) return true;
      }
    }
    return false;
  }
  private static hasParticleLuminosityTechnique(code: string): boolean {
    if (/\bblendMode\s*\(\s*ADD\s*\)/.test(code)) return true;
    if (/\bshadowBlur\b/.test(code)) return true;
    if (/\bfilter\s*\(\s*BLUR\b/.test(code)) return true;
    if (/\b(?:ellipse|circle)\s*\([^;]*\*\s*(?:1\.[5-9]\d*|[2-9](?:\.\d+)?)\s*[,)]/.test(code)) return true;
    if (/\balpha\s*=\s*map\s*\([^)]*?,\s*(?:1[4-9]\d|[2-9]\d{2})\s*,/.test(code)) return true;
    if (/\bthis\.alpha\s*=\s*(?:1[4-9]\d|[2-9]\d{2})\b/.test(code)) return true;
    return false;
  }
  private static findLifeAlphaCeiling(code: string): number | null {
    const match = code.match(
      /\bmap\s*\(\s*(?:this\.)?life\b\s*,\s*[^,]+,\s*[^,]+,\s*0\s*,\s*(\d+(?:\.\d+)?)\s*\)/,
    );
    if (!match) return null;
    const ceiling = Number(match[1]);
    return Number.isFinite(ceiling) ? ceiling : null;
  }
  static getMinSize(): number { return 120; }
}
