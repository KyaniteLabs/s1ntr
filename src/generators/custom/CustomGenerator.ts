import { TierBasedGenerator, type TierBasedGeneratorOptions } from '../TierBasedGenerator.js';
import { HTMLValidator } from '../../core/validators/HTMLValidator.js';
import { stripLeadingMetaDescriptor } from '../../core/validators/MetaDescriptor.js';
import { GenerationError } from '../../errors/GenerationError.js';
import { htmlBlock, splitThinking } from '../../llm/ModelOutput.js';
export { stripLeadingMetaDescriptor } from '../../core/validators/MetaDescriptor.js';
export interface CustomGeneratorOptions extends TierBasedGeneratorOptions { title?: string; }
export interface MetaDomainDescriptor { name: string; runtime: string; libraries: string[]; renderTarget: string; notes: string; }
const META_ATTEMPT_TIMEOUT_MS = 120_000;
const META_DEFAULT_MAX_TOKENS = 12_000;
const DESCRIPTOR_OPEN = '<!--SINTER-META-DESCRIPTOR';
const DESCRIPTOR_CLOSE = '-->';
const META_RULES = [
  'You are generating a creative artifact in a CUSTOM medium the user describes — a medium OUTSIDE the fixed set (not p5, three.js, GLSL, hydra, svg, plain html, ascii, kinetic, textgen, tone, strudel, or D3 dataviz).',
  '',
  'STEP 1 — Infer a custom domain DESCRIPTOR for the requested medium and emit it FIRST as a single HTML comment on its own line, exactly in this form (compact JSON, no line breaks inside):',
  `${DESCRIPTOR_OPEN} {"name":"<slug>","runtime":"<canvas|svg|webgl|audio|dom|...>","libraries":["<cdn-url-or-name>", "..."],"renderTarget":"<#mount-id or canvas/svg/...>","notes":"<one-line description of the technique>"} ${DESCRIPTOR_CLOSE}`,
  '  - name: a short kebab/slug identifier for the medium (e.g. "reaction-diffusion", "lsystem-fern", "webgl-fluid").',
  '  - runtime: the rendering substrate you will actually use (canvas, svg, webgl, audio, dom, ...).',
  '  - libraries: external script URLs you load; prefer vanilla JS/CSS with [] when possible (offline sandbox blocks uncached CDN fetches). Vendored offline libraries are available if needed (p5, three, d3, gsap, hydra-synth, Tone, strudel); if you declare an https CDN URL in libraries, you must load that exact URL in <head>.',
  '  - renderTarget: the mount the piece draws into (e.g. "#stage", "canvas", "svg").',
  '  - notes: one human-readable line describing the technique.',
  '',
  'STEP 2 — Immediately after the descriptor comment, emit ONE complete, self-contained HTML document that renders the piece:',
  '  - Start with <!DOCTYPE html> and include <html>, <head> (with <meta charset="utf-8"> and a non-empty <title>), <body>, and all closing tags through </html>.',
  '  - For every library named in descriptor.libraries, load it via a <script src="https://..."></script> (or <link>) tag in <head>. If libraries is empty, write the medium in vanilla JS/CSS with no external script.',
  '  - Include the render mount declared in descriptor.renderTarget (a <canvas>, <svg>, WebGL canvas, audio context host, or the matching #id/.class DOM element) and draw/animate the piece into it immediately on load — no button required to start the first frame.',
  '  - Craft bar: fill the viewport intentionally with one clear focal structure, crisp figure-ground contrast, an intentional palette (3 hues + 1 accent), and eased purposeful motion if animated.',
  '  - Embed any sample parameters/data inline; do NOT fetch from a network URL or read a local file beyond the declared library tags.',
  '  - Keep all JavaScript syntactically valid and free of ReferenceErrors; attach DOM events with addEventListener() (never inline onclick attributes) and avoid dynamic innerHTML assignments.',
  '',
  'Output ONLY the descriptor comment followed by the HTML document. No markdown fences, no prose, no build step, no bundler, no framework scaffolding — one self-contained .html file.',
].join('\n');
export class CustomGenerator extends TierBasedGenerator {
  private lastDescriptor: MetaDomainDescriptor | null = null;
  constructor(llmOrConfig?: ConstructorParameters<typeof TierBasedGenerator>[1]) { super('custom', llmOrConfig); }
  async generate(prompt: string, options?: CustomGeneratorOptions): Promise<string> {
    await this.resolveConfigIfNeeded();
    const direct = await this.retryMetaDirect(prompt, options);
    if (direct.html) {
      this.lastDescriptor = direct.descriptor ?? null;
      return direct.html;
    }
    throw new GenerationError(
      `CustomGenerator: provider did not return a valid custom-medium artifact within bounded attempts: ${direct.error ?? 'provider returned no valid custom candidate'}`,
      'custom',
      { directRetryError: direct.error },
    );
  }
  getLastDescriptor(): MetaDomainDescriptor | null { return this.lastDescriptor; }
  protected validateOutput(code: string): { valid: boolean; error?: string; descriptor?: MetaDomainDescriptor } {
    let html: string;
    try {
      html = this.extractHTML(code);
    } catch { return { valid: false, error: 'Generated custom output is not a valid HTML document' }; }
    const descriptor = this.parseDescriptor(html);
    if (!descriptor) { return { valid: false, error: 'custom output is missing a parseable SINTER-META-DESCRIPTOR comment' }; }
    const structural = HTMLValidator.validate(stripLeadingMetaDescriptor(html));
    if (!structural.valid) { return { valid: false, error: structural.errors.join('; ') }; }
    if (!this.hasRenderMount(html, descriptor)) { return { valid: false, error: 'custom output has no <canvas>, <svg>, WebGL, or mount element to render into' }; }
    const missingLib = this.firstUndeclaredLibrary(html, descriptor);
    if (missingLib) {
      return { valid: false, error: `custom descriptor declares library "${missingLib}" but the page never loads it via a script/link tag` };
    }
    return { valid: true, descriptor };
  }
  private parseDescriptor(html: string): MetaDomainDescriptor | null {
    const open = html.indexOf(DESCRIPTOR_OPEN);
    if (open === -1) return null;
    const close = html.indexOf(DESCRIPTOR_CLOSE, open + DESCRIPTOR_OPEN.length);
    if (close === -1) return null;
    const raw = html.slice(open + DESCRIPTOR_OPEN.length, close).trim();
    let parsed: unknown;
    try {
      parsed = JSON.parse(raw);
    } catch { return null; }
    if (!parsed || typeof parsed !== 'object') return null;
    const obj = parsed as Record<string, unknown>;
    const name = typeof obj.name === 'string' ? obj.name.trim() : '';
    const runtime = typeof obj.runtime === 'string' ? obj.runtime.trim() : '';
    const renderTarget = typeof obj.renderTarget === 'string' ? obj.renderTarget.trim() : '';
    const notes = typeof obj.notes === 'string' ? obj.notes.trim() : '';
    const libraries = Array.isArray(obj.libraries) ? obj.libraries.filter((l): l is string => typeof l === 'string').map((l) => l.trim()).filter(Boolean) : [];
    if (!name || !runtime || !renderTarget) return null;
    return { name, runtime, libraries, renderTarget, notes };
  }
  private hasRenderMount(html: string, descriptor?: MetaDomainDescriptor): boolean {
    if (/<canvas\b/i.test(html) || /<svg\b/i.test(html)) return true;
    if (/getContext\s*\(\s*["'](?:webgl2?|2d)["']/i.test(html)) return true;
    if (/\.append\s*\(\s*["'](?:svg|canvas)["']\s*\)/i.test(html)) return true;
    if (/createElement\s*\(\s*["'](?:canvas|svg)["']\s*\)/i.test(html)) return true;
    if (!descriptor) return false;
    const document = stripLeadingMetaDescriptor(html);
    const runtime = descriptor.runtime.toLowerCase();
    if (runtime === 'audio' && /\b(?:AudioContext|webkitAudioContext|Tone\.)\b/.test(document)) { return true; }
    if (runtime === 'dom' || runtime === 'html' || runtime === 'css') {
      const target = descriptor.renderTarget.trim();
      if (target.startsWith('#') && target.length > 1) {
        const escapedId = target.slice(1).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
        if (new RegExp(`\\bid\\s*=\\s*["']${escapedId}["']`, 'i').test(document)) return true;
      } else if (target.startsWith('.') && target.length > 1) {
        const escapedClass = target.slice(1).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
        if (new RegExp(`\\bclass\\s*=\\s*["'][^"']*\\b${escapedClass}\\b[^"']*["']`, 'i').test(document)) return true;
      }
    }
    return false;
  }
  private firstUndeclaredLibrary(html: string, descriptor: MetaDomainDescriptor): string | null {
    const document = stripLeadingMetaDescriptor(html);
    const loaded = [...document.matchAll(/(?:src|href)\s*=\s*["']([^"']+)["']/gi)].map((m) => m[1]);
    for (const lib of descriptor.libraries) {
      if (!/^https?:\/\//i.test(lib)) continue;
      const prefix = lib.split('#')[0].replace(/\/+$/, '');
      const isLoaded = loaded.some((url) => url.includes(prefix) || prefix.includes(url));
      if (!isLoaded) return lib;
    }
    return null;
  }
  private extractHTML(code: string): string {
    const block = htmlBlock(code);
    if (block) {
      return `${this.sliceDescriptorComment(block.before)}${block.body}`;
    }
    const { answer } = splitThinking(code);
    if (answer.includes(DESCRIPTOR_OPEN) || answer.includes('<!DOCTYPE html>') || /<html[\s>]/i.test(answer)) {
      let cleaned = answer.trim();
      const descIdx = cleaned.indexOf(DESCRIPTOR_OPEN);
      const docIdx = cleaned.search(/<!DOCTYPE html>|<html[\s>]/i);
      const start = [descIdx, docIdx].filter((i) => i >= 0).sort((a, b) => a - b)[0];
      if (typeof start === 'number' && start > 0) cleaned = cleaned.slice(start);
      return cleaned.trim();
    }
    throw new Error('CustomGenerator: LLM output is not a valid HTML document');
  }
  private sliceDescriptorComment(text: string): string {
    const open = text.indexOf(DESCRIPTOR_OPEN);
    if (open === -1) return '';
    const close = text.indexOf(DESCRIPTOR_CLOSE, open + DESCRIPTOR_OPEN.length);
    if (close === -1) return '';
    return `${text.slice(open, close + DESCRIPTOR_CLOSE.length).trim()}\n`;
  }
  private async retryMetaDirect(
    prompt: string, options?: CustomGeneratorOptions,
  ): Promise<{ html: string | null; descriptor?: MetaDomainDescriptor; error?: string }> {
    const titleLine = options?.title ? `Document <title>: ${options.title}` : null;
    const primaryPrompt = [
      META_RULES,
      ...(titleLine ? ['', titleLine] : []),
      '',
      `User request (the custom medium to create): ${prompt}`,
    ].join('\n');
    const buildRetryPrompt = (previousError?: string): string => [
      'The previous attempt did not return a valid self-contained custom-medium artifact.',
      ...(previousError ? [`Previous attempt failed validation: ${previousError}. Fix this exact issue.`] : []),
      `Return ONLY a ${DESCRIPTOR_OPEN} ... ${DESCRIPTOR_CLOSE} comment followed by ONE complete HTML file — no fences, no prose.`,
      'The descriptor JSON must have name, runtime, libraries (array, may be empty), renderTarget, and notes.',
      'Start the HTML with <!DOCTYPE html>, include <meta charset="utf-8"> and a non-empty <title>, load every descriptor https library via a <script>/<link>, include the declared render mount, and end with </html>.',
      'Render something visibly non-trivial for the described medium on load.',
      ...(titleLine ? [titleLine] : []),
      `User request (the custom medium to create): ${prompt}`,
    ].join('\n');
    let lastError: string | undefined;
    for (let attempt = 0; attempt < 2; attempt++) {
      const userPrompt = attempt === 0 ? primaryPrompt : buildRetryPrompt(lastError);
      let result: Awaited<ReturnType<typeof this.llm.complete>>;
      try {
        result = await this.withAttemptTimeout(
          options?.signal,
          META_ATTEMPT_TIMEOUT_MS,
          (signal) => this.llm.complete({
            systemPrompt: 'You create complete single-file HTML pages that render creative artifacts in ANY custom medium the user describes. You first emit a SINTER-META-DESCRIPTOR comment describing the inferred custom domain, then the self-contained HTML. Output raw HTML only.',
            prompt: userPrompt,
            maxTokens: options?.maxTokens ?? META_DEFAULT_MAX_TOKENS,
            temperature: this.llm.getConfig().temperature,
            signal,
          }),
        );
      } catch (error) {
        lastError = this.describeError(error);
        continue;
      }
      if (!result.success || !result.text) {
        lastError = result.error ?? 'provider returned empty custom text';
        continue;
      }
      try {
        const html = this.extractHTML(result.text);
        const validation = this.validateOutput(html);
        if (validation.valid) return { html, descriptor: validation.descriptor };
        lastError = validation.error;
      } catch (error) { lastError = this.describeError(error); }
    }
    return { html: null, error: lastError ?? 'provider returned no valid custom candidate' };
  }
  private async withAttemptTimeout<T>(
    parentSignal: AbortSignal | undefined, timeoutMs: number, run: (signal: AbortSignal) => Promise<T>,
  ): Promise<T> {
    if (parentSignal?.aborted) { throw new Error('Meta generation aborted before provider attempt started'); }
    const controller = new AbortController();
    const timeout = setTimeout(() => {
      controller.abort(new Error(`Meta provider attempt timed out after ${timeoutMs}ms`));
    }, timeoutMs);
    const abortFromParent = () => { controller.abort(parentSignal?.reason ?? new Error('Meta generation aborted')); };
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
export function parseMetaDescriptorFromHtml(html: string): MetaDomainDescriptor | null {
  const open = html.indexOf(DESCRIPTOR_OPEN);
  if (open === -1) return null;
  const close = html.indexOf(DESCRIPTOR_CLOSE, open + DESCRIPTOR_OPEN.length);
  if (close === -1) return null;
  const raw = html.slice(open + DESCRIPTOR_OPEN.length, close).trim();
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch { return null; }
  if (!parsed || typeof parsed !== 'object') return null;
  const obj = parsed as Record<string, unknown>;
  const name = typeof obj.name === 'string' ? obj.name.trim() : '';
  const runtime = typeof obj.runtime === 'string' ? obj.runtime.trim() : '';
  const renderTarget = typeof obj.renderTarget === 'string' ? obj.renderTarget.trim() : '';
  const notes = typeof obj.notes === 'string' ? obj.notes.trim() : '';
  const libraries = Array.isArray(obj.libraries) ? obj.libraries.filter((l): l is string => typeof l === 'string').map((l) => l.trim()).filter(Boolean) : [];
  if (!name || !runtime || !renderTarget) return null;
  return { name, runtime, libraries, renderTarget, notes };
}
