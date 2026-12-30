import { VALIDATOR_CACHE_MAX_BYTES, VALIDATOR_RESULT_CACHE_MAX_ENTRIES, extractInlineJsScriptBodies, parseJsFast, validatorCacheKey, validatorLruGet, validatorLruSet, } from './types.js';
import { HTMLValidator } from './HTMLValidator.js';
export interface KineticValidationResult { valid: boolean; errors: string[]; }
export class KineticValidator {
  private static readonly validationCache = new Map<string, KineticValidationResult>();
  static validate(code: string): KineticValidationResult {
    const canCache = code.length <= VALIDATOR_CACHE_MAX_BYTES;
    const cacheKey = canCache ? validatorCacheKey(code) : null;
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
    errors.push(...HTMLValidator.validate(trimmed).errors);
    errors.push(...this.validateSize(trimmed));
    errors.push(...this.validateCssSyntax(trimmed));
    errors.push(...this.validateProofBrightness(trimmed));
    errors.push(...this.validateJavaScriptSyntax(trimmed));
    errors.push(...this.validateVisibleSurface(trimmed));
    errors.push(...this.validateMotion(trimmed));
    const result: KineticValidationResult = { valid: errors.length === 0, errors, };
    if (cacheKey !== null) { validatorLruSet(this.validationCache, cacheKey, { valid: result.valid, errors: [...result.errors] }, VALIDATOR_RESULT_CACHE_MAX_ENTRIES); }
    return result;
  }
  static getMinSize(): number { return 320; }
  private static validateSize(code: string): string[] {
    if (code.length < this.getMinSize()) { return ['Kinetic HTML is too small to be a substantive kinetic artwork']; }
    return [];
  }
  private static validateVisibleSurface(code: string): string[] {
    const body = this.extractBody(code);
    const visibleBody = this.stripNonSurfaceContent(body);
    const hasDomSurface = /<(?:main|section|article|div|span|p|h[1-6]|ul|ol|li)\b[^>]*>/i.test(visibleBody);
    const hasSvgSurface = /<svg\b/i.test(visibleBody) && /<(?:text|path|circle|ellipse|rect|line|polyline|polygon)\b/i.test(visibleBody);
    const hasCanvasSurface = /<canvas\b/i.test(visibleBody);
    if (!hasDomSurface && !hasSvgSurface && !hasCanvasSurface) { return ['Kinetic artwork must include a visible DOM, SVG, or canvas surface']; }
    return [];
  }
  private static validateMotion(code: string): string[] {
    const css = this.extractTagContents(code, 'style').join('\n');
    const scripts = this.extractJavaScriptContents(code).join('\n');
    const hasCssAnimation = /@keyframes\s+[-_a-zA-Z][-_a-zA-Z0-9]*/.test(css) &&
      /\banimation(?:-name)?\s*:/.test(css);
    const hasSvgAnimation = /<(?:animate|animateTransform|animateMotion)\b/i.test(code);
    const hasCanvasOrDomLoop = /\b(?:requestAnimationFrame|setInterval)\s*\(/.test(scripts) &&
      /(?:\.style\.(?:transform|opacity|left|top)|\.animate\s*\(|classList\.|getContext\s*\(|ctx\.)/.test(scripts);
    if (!hasCssAnimation && !hasSvgAnimation && !hasCanvasOrDomLoop) { return ['Kinetic artwork must define animation or time-based motion']; }
    return [];
  }
  private static validateCssSyntax(code: string): string[] {
    const errors: string[] = [];
    for (const css of this.extractTagContents(code, 'style')) {
      const sanitized = this.stripCssCommentsAndStrings(css);
      let depth = 0;
      for (const char of sanitized) {
        if (char === '{') depth++;
        if (char === '}') depth--;
        if (depth < 0) {
          errors.push('Kinetic CSS has invalid block syntax: unexpected closing brace');
          break;
        }
      }
      if (depth > 0) { errors.push('Kinetic CSS has invalid block syntax: unclosed block'); }
    }
    return errors;
  }
  private static validateProofBrightness(code: string): string[] {
    const backgrounds = this.extractProofSurfaceBackgrounds(code);
    const foregrounds = this.extractProofTextColors(code);
    if (backgrounds.length === 0 || foregrounds.length === 0) return [];
    let best = 0;
    let pair = '';
    for (const background of backgrounds) {
      for (const foreground of foregrounds) {
        const ratio = this.contrastRatio(foreground, background);
        if (ratio > best) {
          best = ratio;
          pair = `${foreground} on ${background}`;
        }
      }
    }
    if (best >= 4.5) return [];
    return [
      `Kinetic text/ground contrast ${pair} is ${best.toFixed(2)}:1, below the 4.5:1 floor. Use a dark stage with luminous type or light paper with ink type.`,
    ];
  }
  private static extractProofTextColors(code: string): string[] {
    const colors: string[] = [];
    const css = this.extractTagContents(code, 'style').join('\n');
    const variables = this.extractCssVariables(css);
    const rulePattern = /([^{}]+)\{([^{}]*)\}/g;
    for (const match of css.matchAll(rulePattern)) {
      const selector = match[1] ?? '';
      if (!this.isProofTextSelector(selector)) continue;
      colors.push(...this.extractTextHexColors(match[2] ?? '', variables));
    }
    return colors;
  }
  private static isProofTextSelector(selector: string): boolean {
    return /\b(?:html|body|h1|p|span|text)\b/i.test(selector)
      || /\.(?:word|title|label|glyph|letter|type)\b/i.test(selector);
  }
  private static extractTextHexColors(declarations: string, variables: Map<string, string>): string[] {
    const colors: string[] = [];
    for (const match of declarations.matchAll(/(?<![\w-])color\s*:\s*([^;}]+)/gi)) { colors.push(...this.extractHexColors(match[1] ?? '', variables)); }
    return colors;
  }
  private static contrastRatio(foreground: string, background: string): number {
    const fg = this.relativeLuminance(foreground);
    const bg = this.relativeLuminance(background);
    if (fg === null || bg === null) return 0;
    const lighter = Math.max(fg, bg);
    const darker = Math.min(fg, bg);
    return (lighter + 0.05) / (darker + 0.05);
  }
  private static relativeLuminance(color: string): number | null {
    const hex = color.replace('#', '');
    const expanded = hex.length === 3 ? hex.split('').map((c) => c + c).join('') : hex;
    if (!/^[0-9a-f]{6}$/i.test(expanded)) return null;
    const value = Number.parseInt(expanded, 16);
    const channel = (shift: number) => {
      const srgb = ((value >> shift) & 255) / 255;
      return srgb <= 0.04045 ? srgb / 12.92 : ((srgb + 0.055) / 1.055) ** 2.4;
    };
    const r = channel(16);
    const g = channel(8);
    const b = channel(0);
    return 0.2126 * r + 0.7152 * g + 0.0722 * b;
  }
  private static extractProofSurfaceBackgrounds(code: string): string[] {
    const colors: string[] = [];
    const css = this.extractTagContents(code, 'style').join('\n');
    const variables = this.extractCssVariables(css);
    const rulePattern = /([^{}]+)\{([^{}]*)\}/g;
    for (const match of css.matchAll(rulePattern)) {
      const selector = match[1] ?? '';
      if (!this.isProofSurfaceSelector(selector)) continue;
      colors.push(...this.extractBackgroundHexColors(match[2] ?? '', variables));
    }
    const inlinePattern = /<(html|body|main|section|article|div|svg)\b([^>]*)>/gi;
    for (const match of code.matchAll(inlinePattern)) {
      const tag = match[1] ?? '';
      const attrs = match[2] ?? '';
      if (tag.toLowerCase() !== 'html' && tag.toLowerCase() !== 'body' && !this.isProofSurfaceSelector(attrs)) { continue; }
      const style = attrs.match(/\bstyle\s*=\s*["']([^"']*)["']/i)?.[1] ?? '';
      colors.push(...this.extractBackgroundHexColors(style, variables));
    }
    return colors;
  }
  private static extractCssVariables(css: string): Map<string, string> {
    const variables = new Map<string, string>();
    for (const match of css.matchAll(/(--[-_a-zA-Z0-9]+)\s*:\s*([^;{}]+)/g)) { variables.set(match[1] ?? '', match[2]?.trim() ?? ''); }
    return variables;
  }
  private static isProofSurfaceSelector(selector: string): boolean {
    return /\b(?:html|body|main|section|article)\b/i.test(selector) ||
      /\.(?:scene|stage|canvas|kinetic|field|composition|viewport|art|poster|backdrop)\b/i.test(selector) ||
      /#(?:app|root|scene|stage|canvas|kinetic)\b/i.test(selector);
  }
  private static extractBackgroundHexColors(declarations: string, variables: Map<string, string>): string[] {
    const colors: string[] = [];
    for (const match of declarations.matchAll(/\bbackground(?:-color)?\s*:\s*([^;}]+)/gi)) {
      const value = match[1] ?? '';
      colors.push(...this.extractHexColors(value, variables));
    }
    return colors;
  }
  private static extractHexColors(value: string, variables: Map<string, string>, seen = new Set<string>()): string[] {
    const colors = Array.from(value.matchAll(/#(?:[0-9a-f]{6}|[0-9a-f]{3})\b/gi), (match) => match[0]);
    for (const match of value.matchAll(/var\(\s*(--[-_a-zA-Z0-9]+)(?:\s*,\s*([^)]+))?\s*\)/g)) {
      const name = match[1] ?? '';
      if (seen.has(name)) continue;
      seen.add(name);
      const resolved = variables.get(name) ?? match[2] ?? '';
      colors.push(...this.extractHexColors(resolved, variables, seen));
    }
    return colors;
  }
  private static validateJavaScriptSyntax(code: string): string[] {
    const errors: string[] = [];
    for (const { body, sourceType } of extractInlineJsScriptBodies(code)) {
      if (!body.trim()) continue;
      try {
        parseJsFast(body, { sourceType, allowReturnOutsideFunction: false, plugins: ['jsx'], });
      } catch (error) {
        errors.push(`Kinetic JavaScript has invalid syntax: ${this.formatParseError(error)}`);
      }
    }
    return errors;
  }
  private static extractBody(code: string): string {
    return code.match(/<body\b[^>]*>([\s\S]*?)<\/body>/i)?.[1] ?? '';
  }
  private static stripNonSurfaceContent(code: string): string {
    return code
      .replace(/<style\b[\s\S]*?<\/style>/gi, '')
      .replace(/<script\b[\s\S]*?<\/script>/gi, '')
      .replace(/<!--[\s\S]*?-->/g, '');
  }
  private static extractTagContents(code: string, tag: string): string[] {
    const pattern = new RegExp(`<${tag}\\b[^>]*>([\\s\\S]*?)<\\/${tag}>`, 'gi');
    return Array.from(code.matchAll(pattern), (match) => match[1] ?? '');
  }
  private static extractJavaScriptContents(code: string): string[] {
    const scripts: string[] = [];
    const pattern = /<script\b([^>]*)>([\s\S]*?)<\/script>/gi;
    for (const match of code.matchAll(pattern)) {
      const attrs = match[1] ?? '';
      if (/\bsrc\s*=/i.test(attrs)) continue;
      const type = attrs.match(/\btype\s*=\s*["']([^"']+)["']/i)?.[1]?.toLowerCase();
      if (type && !['module', 'text/javascript', 'application/javascript'].includes(type)) continue;
      scripts.push(match[2] ?? '');
    }
    return scripts;
  }
  private static stripCssCommentsAndStrings(css: string): string {
    const out: string[] = [];
    let i = 0;
    const len = css.length;
    const unclosed = new Set<string>();
    while (i < len) {
      const ch = css[i];
      if (ch === '/' && css[i + 1] === '*') {
        i += 2;
        while (i < len && !(css[i] === '*' && css[i + 1] === '/')) i += 1;
        if (i < len) i += 2;
        continue;
      }
      if ((ch === "'" || ch === '"') && !unclosed.has(ch)) {
        const quote = ch;
        let end = i + 1;
        while (end < len) {
          const c = css[end];
          if (c === '\\' && end + 1 < len) { end += 2; continue; }
          if (c === quote) break;
          end += 1;
        }
        if (end < len) {
          out.push('""');
          i = end + 1;
          continue;
        }
        unclosed.add(quote);
        out.push(ch);
        i += 1;
        continue;
      }
      out.push(ch);
      i += 1;
    }
    return out.join('');
  }
  private static formatParseError(error: unknown): string {
    if (error instanceof Error) return error.message;
    return String(error);
  }
}
