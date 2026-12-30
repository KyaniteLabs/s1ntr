import { TierBasedGenerator, type TierBasedGeneratorOptions } from '../TierBasedGenerator.js';
import { HTMLValidator } from '../../core/validators/HTMLValidator.js';
import { GenerationError } from '../../errors/GenerationError.js';
import { htmlBlock, splitThinking } from '../../llm/ModelOutput.js';
export interface HTMLGeneratorOptions extends TierBasedGeneratorOptions {
  title?: string;
  includeAnimations?: boolean;
  responsive?: boolean;
  darkMode?: boolean;
  attemptTimeoutMs?: number;
}
const HTML_ATTEMPT_TIMEOUT_MS = 120_000;
const HTML_MIN_ATTEMPT_TIMEOUT_MS = 5_000;
const HTML_MAX_ATTEMPT_TIMEOUT_MS = 120_000;
const HTML_LOCAL_MAX_TOKENS = 2600;
const HTML_MEDIUM_MAX_TOKENS = 8192;
const HTML_FLAGSHIP_MAX_TOKENS = 12_000;
const HTML_SECURITY_RULES = [
  'Security rules:',
  '- Do not assign dynamic values, variables, function results, or interpolated templates to innerHTML, outerHTML, or insertAdjacentHTML.',
  '- If JavaScript creates dynamic content, use document.createElement, textContent, setAttribute, appendChild, or replaceChildren.',
  '- Do not use inline HTML event handler attributes (onclick="..."); attach events in <script> with addEventListener().',
  '- Prefer static HTML in the body for layout and controls; use JavaScript only to update textContent, styles, attributes, classes, or canvas/SVG drawing state.',
].join('\n');
const HTML_DESIGN_BRIEF = [
  'Creative web-art brief:',
  '- Treat the open web (DOM, CSS layout, SVG filters, typography, light, color, and pointer or scroll choreography) as an artistic medium for beauty, curiosity, exploration, and wonder.',
  '- Never default to corporate SaaS landing pages, marketing hero sections, pricing tiers, portfolios, CRUD forms, or admin dashboards unless the user explicitly demands one.',
  '- Intent: declare your palette, spatial mood, and typographic intent in a brief CSS comment at the top of <style>.',
  '- Type scale: establish clear hierarchy (display-to-body ratio >= 2:1) with readable line-height and measure.',
  '- Palette & contrast: choose a coherent ground, surface, primary ink, and one accent suited to the brief (light, dark, editorial, or high-key — all valid when figure-ground contrast is crisp).',
  '- Spacing & negative space: use a consistent spacing rhythm with deliberate breathing room; never crowd every region.',
  '- Motion (when animated): use eased transitions/animations (cubic-bezier) with rhythm and rest, and respect prefers-reduced-motion.',
  '- Immediate stage: render the main visual field, optical chamber, canvas, SVG, or spatial scene immediately on load — never leave the viewport blank before interaction.',
].join('\n');
export class HTMLWebGenerator extends TierBasedGenerator {
  constructor(llmOrConfig?: ConstructorParameters<typeof TierBasedGenerator>[1]) { super('html', llmOrConfig); }
  private defaultMaxTokens(): number {
    if (this.tier === 'flagship') return HTML_FLAGSHIP_MAX_TOKENS;
    if (this.tier === 'medium') return HTML_MEDIUM_MAX_TOKENS;
    return HTML_LOCAL_MAX_TOKENS;
  }
  private buildOptionLines(options?: HTMLGeneratorOptions): string[] {
    const lines: string[] = [];
    if (options?.title) lines.push(`Document <title>: ${options.title}`);
    if (options?.darkMode === true) lines.push('Theme preference: dark mode palette with crisp high-contrast foregrounds.');
    if (options?.darkMode === false) lines.push('Theme preference: light mode palette with crisp high-contrast ink.');
    if (options?.responsive === true) lines.push('Layout requirement: responsive across narrow mobile and wide desktop viewports (include viewport meta).');
    if (options?.includeAnimations === true) lines.push('Motion requirement: include subtle, eased CSS/JS animations with prefers-reduced-motion support.');
    if (options?.includeAnimations === false) lines.push('Motion requirement: static layout without animations.');
    return lines;
  }
  async generate(prompt: string, options?: HTMLGeneratorOptions): Promise<string> {
    await this.resolveConfigIfNeeded();
    const compactTier = this.tier === 'local' || this.tier === 'tiny';
    const optionLines = this.buildOptionLines(options);
    const htmlPrompt = [
      'Generate a complete single-file HTML document.',
      'Start with <!DOCTYPE html> and include <html>, <head> (with <meta charset="UTF-8"> and <title>), <body>, and all closing tags through </html>.',
      'Keep it self-contained with no markdown fences, prose, external build steps, or framework scaffolding.',
      ...(compactTier ? ['Keep the file compact (under 180 lines) so it finishes cleanly in one response; avoid large data arrays.'] : []),
      HTML_DESIGN_BRIEF,
      'Put controls directly in static <body> markup; JavaScript should read existing elements and update styles, textContent, attributes, canvas, or SVG state.',
      'Ensure all JavaScript inside <script> tags is syntactically valid and free of ReferenceErrors (e.g. do not use undefined variables).',
      HTML_SECURITY_RULES,
      ...optionLines,
      '',
      `User request: ${prompt}`,
    ].join('\n');
    const direct = await this.retryHTMLDirect(htmlPrompt, prompt, options);
    if (direct.html) return direct.html;
    throw new GenerationError(
      `HTMLWebGenerator: provider did not return valid HTML within bounded attempts: ${direct.error ?? 'provider returned no valid HTML candidate'}`,
      'html',
      { directRetryError: direct.error },
    );
  }
  protected validateOutput(code: string): { valid: boolean; error?: string } {
    let html: string;
    try {
      html = this.extractHTML(code);
    } catch { return { valid: false, error: 'Generated code is not valid HTML' }; }
    const result = HTMLValidator.validate(html);
    return result.valid ? { valid: true } : { valid: false, error: result.errors.join('; ') };
  }
  private extractHTML(code: string): string {
    const block = htmlBlock(code);
    if (block) {
      const doctype = /<!DOCTYPE\s+html>/i.test(block.before) ? '<!DOCTYPE html>\n' : '';
      return `${doctype}${block.body}`;
    }
    const { answer } = splitThinking(code);
    if (answer.includes('<!DOCTYPE html>') || answer.includes('<html')) return answer.trim();
    throw new Error('HTMLWebGenerator: LLM output is not valid HTML');
  }
  private async retryHTMLDirect(htmlPrompt: string, userRequest: string, options?: HTMLGeneratorOptions): Promise<{ html: string | null; error?: string }> {
    const optionLines = this.buildOptionLines(options);
    const buildRetryPrompt = (previousError?: string): string => [
      'Return one compact complete HTML file only.',
      ...(previousError ? [`Previous attempt failed validation: ${previousError}. Fix this exact issue.`] : []),
      `User request: ${userRequest}`,
      'Start with <!DOCTYPE html> and end with </html>.',
      'Include <meta charset="UTF-8"> and a non-empty <title> in <head>.',
      'Use an intentional, high-contrast palette and render the main stage or layout immediately on load.',
      'Use static HTML for controls and addEventListener() in <script> to wire interactions.',
      'No markdown fences, prose, external assets, React, TypeScript, or build steps.',
      HTML_SECURITY_RULES,
      ...optionLines,
    ].join('\n');
    let lastError: string | undefined;
    const attemptTimeoutMs = Math.min(HTML_MAX_ATTEMPT_TIMEOUT_MS, Math.max(HTML_MIN_ATTEMPT_TIMEOUT_MS, options?.attemptTimeoutMs ?? HTML_ATTEMPT_TIMEOUT_MS),);
    const maxTokens = options?.maxTokens ?? this.defaultMaxTokens();
    for (let attempt = 0; attempt < 2; attempt++) {
      const prompt = attempt === 0 ? htmlPrompt : buildRetryPrompt(lastError);
      let result: Awaited<ReturnType<typeof this.llm.complete>>;
      try {
        result = await this.withAttemptTimeout(
          options?.signal,
          attemptTimeoutMs,
          (signal) => this.llm.complete({
            systemPrompt: 'You create complete single-file creative web artworks (net.art, CSS sculpture, interactive observatories, poetic hypertext worlds) for beauty, exploration, and wonder. Avoid SaaS landing pages, marketing heroes, and dashboards. Output raw HTML only.',
            prompt,
            maxTokens,
            temperature: this.llm.getConfig().temperature,
            signal,
          }),
        );
      } catch (error) {
        lastError = this.describeError(error);
        continue;
      }
      if (!result.success || !result.text) {
        lastError = result.error ?? 'provider returned empty HTML text';
        continue;
      }
      try {
        const html = this.extractHTML(result.text);
        const validation = this.validateOutput(html);
        if (validation.valid) return { html };
        lastError = validation.error;
      } catch (error) { lastError = this.describeError(error); }
    }
    return { html: null, error: lastError ?? 'provider returned no valid HTML candidate' };
  }
  private async withAttemptTimeout<T>(
    parentSignal: AbortSignal | undefined, timeoutMs: number, run: (signal: AbortSignal) => Promise<T>,
  ): Promise<T> {
    if (parentSignal?.aborted) { throw new Error('HTML generation aborted before provider attempt started'); }
    const controller = new AbortController();
    const timeout = setTimeout(() => {
      controller.abort(new Error(`HTML provider attempt timed out after ${timeoutMs}ms`));
    }, timeoutMs);
    const abortFromParent = () => { controller.abort(parentSignal?.reason ?? new Error('HTML generation aborted')); };
    parentSignal?.addEventListener('abort', abortFromParent, { once: true });
    try {
      return await run(controller.signal);
    } finally {
      clearTimeout(timeout);
      parentSignal?.removeEventListener('abort', abortFromParent);
    }
  }
  private describeError(error: unknown): string { return error instanceof Error ? error.message : String(error); }
}
