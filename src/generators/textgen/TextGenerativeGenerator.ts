import { TierBasedGenerator, type TierBasedGeneratorOptions } from '../TierBasedGenerator.js';
import { answerCode } from '../../llm/ModelOutput.js';
export type TextGenForm = | 'concrete' | 'cascade' | 'radial' | 'interwoven' | 'typographic' | 'ascii-poem' | 'freeform';
export type TextGenStyle = | 'minimal' | 'dense' | 'chaotic' | 'meditative' | 'punk' | 'ethereal';
export interface TextGenOptions extends TierBasedGeneratorOptions {
  form?: TextGenForm;
  style?: TextGenStyle;
  maxLines?: number;
  maxWidth?: number;
  unicode?: boolean;
  repeating?: boolean;
}
export class TextGenerativeGenerator extends TierBasedGenerator {
  constructor(llmOrConfig?: ConstructorParameters<typeof TierBasedGenerator>[1]) { super('textgen', llmOrConfig); }
  async generate(prompt: string, options?: TextGenOptions): Promise<string> {
    const defaults = this.getDefaultOptions();
    const form = options?.form ?? defaults.form ?? 'freeform';
    const style = options?.style ?? defaults.style ?? 'ethereal';
    const maxLines = options?.maxLines ?? 40;
    const maxWidth = options?.maxWidth ?? 80;
    const unicodeAllowed = options?.unicode ?? defaults.unicode ?? true;
    const textPrompt = [
      prompt,
      '',
      'Return text art only: concrete poetry, word arrangement, typography, or ASCII-poem text.',
      `Canvas contract: up to ${maxLines} lines x ${maxWidth} monospace columns; keep every line within ${maxWidth} characters.`,
      `Compositional form: ${form}. Stylistic register: ${style}.`,
      unicodeAllowed
        ? 'Character palette: monospace-safe ASCII and clean Unicode box-drawing/geometric glyphs (avoid double-width emoji that break column alignment).'
        : 'Character palette: strict printable ASCII only (no Unicode or emoji).',
      'Do not return HTML, SVG, CSS, JavaScript, markdown fences, placeholder comments, or DOM structure.',
      'Use plain text lines that can be shown inside a <pre> element.',
      'Compose a visible silhouette: vary line lengths or indentation deliberately (e.g., tapering, cascading, stepped, pyramidal, or radial) so the arrangement reads as a shape, not a flat list.',
      'Use whitespace as a compositional element — leading spaces, short lines, and varying indentation are part of the artwork.',
    ].join('\n');
    const raw = await super.generate(textPrompt, { ...options, useGeneratorTools: options?.useGeneratorTools ?? false, });
    const validation = this.validateOutput(raw);
    if (!validation.valid) { throw new Error(validation.error); }
    return this.formatOutput(raw, options);
  }
  protected buildEmptyCodeRetrySystemPrompt(systemPrompt: string): string {
    return [ systemPrompt, '', 'TextGen contract: output raw text art, never program source.', 'Return only plain text lines suitable for a <pre> element.', 'No HTML, SVG, CSS, JavaScript, markdown fences, comments, explanations, or DOM structure.', ].join('\n');
  }
  protected buildEmptyCodeRetryPrompt(originalPrompt: string, userPrompt: string): string {
    return [
      userPrompt,
      '',
      'The previous TextGen attempt returned empty output or failed validation.',
      'Regenerate from scratch as raw text art only.',
      'Use plain text lines with visible spatial arrangement: indentation, line-length variation, repetition, tapering, cascading, or radial placement.',
      'Do not return source code, HTML, SVG, CSS, JavaScript, markdown fences, placeholder comments, or explanations.',
      `Original request: ${originalPrompt}`,
    ].join('\n');
  }
  protected validateOutput(code: string): { valid: boolean; error?: string } {
    const stripped = answerCode(code) .split('\n')
      .filter(line => !line.startsWith('//'))
      .join('\n')
      .trim();
    if (!stripped || stripped.length === 0) { return { valid: false, error: 'Empty output' }; }
    if (/<\/?(?:!doctype|html|head|body|script|style|div|canvas|svg|path|textpath|defs)\b/i.test(stripped) ||
        /\/\*\s*CSS here\s*\*\//i.test(stripped) ||
        /\/\/\s*JS here/i.test(stripped)) { return { valid: false, error: 'Output appears to be HTML/code placeholder, not text art' }; }
    const hasCodeSyntax = [
      /\bfunction\s+[A-Za-z_$][\w$]*\s*\(/,
      /\bclass\s+[A-Za-z_$][\w$]*(?:\s+extends\s+[A-Za-z_$][\w$]*)?\s*\{/,
      /\b(?:const|let|var)\s+[A-Za-z_$][\w$]*\s*=\s*(?:['"`\d[{]|new\s|function\b|[A-Za-z_$][\w$]*\s*\(|true\b|false\b|null\b)/,
      /\breturn\b[^\n;{}]*[;}]/,
      /\b(?:if|for|while)\s*\([^\n)]*\)\s*\{\s*\n\s*(?:return|const|let|var|[A-Za-z_$][\w$]*(?:\.|\())/,
      /\b(?:import|export)\s+.+\bfrom\b/,
      /\b[A-Za-z_$][\w$]*\.[A-Za-z_$][\w$]*\s*\(/,
      /\b[A-Za-z_$][\w$]*\s*\([^)\n]*\)\s*;/,
    ].some(pattern => pattern.test(stripped));
    if (hasCodeSyntax) { return { valid: false, error: 'Output appears to be code, not text art' }; }
    return { valid: true };
  }
  private formatOutput(raw: string, options?: TextGenOptions): string {
    let lines = answerCode(raw) .split('\n') .map(line => line.trimEnd())
      .filter(line => !line.startsWith('//') && line.trim().length > 0);
    const maxLines = options?.maxLines || 40;
    lines = lines.slice(0, maxLines);
    const maxWidth = options?.maxWidth || 80;
    lines = lines.map(line => line.slice(0, maxWidth));
    if (options?.unicode === false) {
      lines = lines.map(line => line.replace(/[\u0080-\uFFFF]/g, '').replace(/\0/g, ''));
    }
    return lines.join('\n');
  }
  protected getDefaultOptions(): Partial<TextGenOptions> {
    if (this.tier === 'tiny') { return { form: 'concrete', style: 'minimal', maxLines: 20, maxWidth: 40, unicode: false, }; }
    if (this.tier === 'local') { return { form: 'freeform', style: 'minimal', maxLines: 30, maxWidth: 60, unicode: true, }; }
    return { form: 'freeform', style: 'ethereal', maxLines: 40, maxWidth: 80, unicode: true, };
  }
}
export default TextGenerativeGenerator;
