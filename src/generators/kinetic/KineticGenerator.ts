import { TierBasedGenerator, type TierBasedGeneratorOptions } from '../TierBasedGenerator.js';
import type { LLMClient, LLMResponse } from '../../llm/LLMClient.js';
import { CodeValidator } from '../../core/CodeValidator.js';
import { KINETIC_SYSTEM_PROMPT, buildKineticPrompt } from './kineticPrompt.js';
import { KineticWrapper } from './KineticWrapper.js';
import { Logger } from '../../utils/Logger.js';
import { GenerationError } from '../../errors/GenerationError.js';
import { answerCode } from '../../llm/ModelOutput.js';
import { directAttemptTimeoutMs } from '../directAttemptTimeout.js';
import { readHtmlAttributeSpans, stripLeadingHtmlComments, stripToMarkup, walkMarkup } from '../../core/validators/types.js';
export type KineticGeneratorOptions = TierBasedGeneratorOptions;
function extractOrphanKeyframes(body: string): { cleanedBody: string; blocks: string[] } {
  const blocks: string[] = [];
  const ranges: Array<[number, number]> = [];
  const re = /@keyframes\s+[A-Za-z0-9_-]+\s*\{/gi;
  let m: RegExpExecArray | null;
  while ((m = re.exec(body)) !== null) {
    const start = m.index;
    let i = m.index + m[0].length;
    let depth = 1;
    while (i < body.length && depth > 0) {
      const ch = body[i]!;
      if (ch === '/' && body[i + 1] === '*') {
        const end = body.indexOf('*/', i + 2);
        i = end === -1 ? body.length : end + 2;
        continue;
      }
      if (ch === '"' || ch === "'") {
        const q = ch;
        i += 1;
        while (i < body.length && body[i] !== q) {
          if (body[i] === '\\' && i + 1 < body.length) i += 2;
          else i += 1;
        }
        i += 1;
        continue;
      }
      if (ch === '<') break;
      if (ch === '{') depth += 1;
      else if (ch === '}') depth -= 1;
      i += 1;
    }
    if (depth === 0) {
      blocks.push(body.slice(start, i));
      ranges.push([start, i]);
      re.lastIndex = i;
    }
  }
  if (ranges.length === 0) return { cleanedBody: body, blocks: [] };
  let cleanedBody = '';
  let cursor = 0;
  for (const [s, e] of ranges) {
    cleanedBody += body.slice(cursor, s);
    cursor = e;
  }
  cleanedBody += body.slice(cursor);
  return { cleanedBody, blocks };
}
export class KineticGenerator extends TierBasedGenerator {
  constructor(llmOrConfig?: ConstructorParameters<typeof TierBasedGenerator>[1]) { super('kinetic', llmOrConfig); }
  async generate(prompt: string, options?: KineticGeneratorOptions): Promise<string> {
    const response = await this.generateFull(prompt, options);
    if (!response.success || !response.code?.trim()) {
      throw new GenerationError(`KineticGenerator: ${response.error ?? 'generation failed'}`, 'kinetic', { generatedCode: response.code, });
    }
    this.captureFitnessMetadata(response);
    return response.code;
  }
  async generateFull(prompt: string, options?: KineticGeneratorOptions): Promise<LLMResponse> {
    if (!this.llm) { throw new Error('KineticGenerator: LLM not initialized'); }
    Logger.info('KineticGenerator', 'Generating CSS-kinetic artwork');
    let response = await this.tryCompactDirect(prompt, options);
    if (!response) {
      if (this.usesMiniMaxAnthropic()) {
        return this.buildFailedKineticResponse('MiniMax direct attempt did not return valid CSS kinetic HTML inside the bounded live-journey budget');
      }
      try {
        response = await this.llm.generate(KINETIC_SYSTEM_PROMPT, buildKineticPrompt(prompt), options?.signal, options?.bypassCache);
      } catch (error) { return this.buildFailedKineticResponse(this.describeError(error)); }
    }
    if (!response.code || response.code.trim().length === 0) { return this.buildFailedKineticResponse('LLM returned empty CSS kinetic HTML'); }
    response.code = this.normalizeKineticHtml(response.code);
    const validated = this.validateOutput(response.code);
    if (!validated.valid) {
      try {
        response = await this.llm.generate(KINETIC_SYSTEM_PROMPT, this.buildRetryPrompt(prompt, response.code, validated.error ?? 'Validation failed'), options?.signal, true);
      } catch (error) {
        return this.buildFailedKineticResponse(`Validation retry failed after ${validated.error}: ${this.describeError(error)}`, response.code);
      }
      response.code = this.normalizeKineticHtml(response.code ?? '');
      const revalidated = this.validateOutput(response.code);
      if (!revalidated.valid) {
        if (process.env.KINETIC_DIAGNOSE) {
          const c = (response.code ?? '').trim();
          const headOpen = (c.match(/<head\b/gi) || []).length;
          const headClose = (c.match(/<\/head>/gi) || []).length;
          const bodyOpen = (c.match(/<body\b/gi) || []).length;
          Logger.error('KineticGenerator', `[kinetic-diagnose] len=${c.length} headOpen=${headOpen} headClose=${headClose} bodyOpen=${bodyOpen} hasCloseHtml=${/<\/html>/i.test(c)} err="${revalidated.error}"`);
        }
        return this.buildFailedKineticResponse(`Validation retry returned invalid CSS kinetic HTML: ${revalidated.error}`, response.code);
      }
    }
    return response;
  }
  private buildFailedKineticResponse(reason: string, code = ''): LLMResponse { return { code, success: false, error: reason, }; }
  private describeError(error: unknown): string { return error instanceof Error ? error.message : String(error); }
  private async tryCompactDirect(prompt: string, options?: KineticGeneratorOptions): Promise<LLMResponse | null> {
    await this.resolveConfigIfNeeded();
    const attemptTimeoutMs = KineticGenerator.directAttemptTimeoutMs(this.llm.getTimeoutOverride());
    const result = await this.completeWithAttemptTimeout({
      systemPrompt: 'You are a deterministic source-code printer. Do not reason. Do not explain. Output only the requested source file.',
      prompt: [
        'Print one complete HTML file only.',
        'The first characters must be <!DOCTYPE html> and the final characters must be </html>.',
        `Create CSS kinetic typography for: ${prompt}`,
        'Requirements: no JavaScript; include <style>, @keyframes, animation:, and visible text elements in <body>.',
        'Ground is a choice: dark stage with luminous type, or light paper with ink type. Keep text and ground at least 4.5:1 contrast. Neither ground is the default.',
        'If you use CSS variables, --bg and the text color must resolve to opposite ends of the value scale.',
        'Keep it compact enough to finish in one response.',
      ].join('\n'),
      maxTokens: Math.min(options?.maxTokens ?? 4000, 4500),
      temperature: 0.1,
      preferMiniMaxOpenAI: this.tier !== 'flagship' && this.tier !== 'medium',
    }, options?.signal, attemptTimeoutMs);
    if (!result.success || !result.text) return null;
    const extracted = this.extractKineticHtml(result.text);
    if (!extracted) return null;
    const code = this.normalizeKineticHtml(extracted);
    const validated = this.validateOutput(code);
    return { code, explanation: result.text, success: true, error: validated.valid ? result.error : validated.error, provenance: result.provenance, };
  }
  private async completeWithAttemptTimeout(
    request: Parameters<LLMClient['complete']>[0], parentSignal: AbortSignal | undefined, timeoutMs: number,
  ): Promise<Awaited<ReturnType<LLMClient['complete']>>> {
    if (parentSignal?.aborted) { return { text: '', success: false, error: 'Parent signal already aborted' }; }
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), timeoutMs);
    const abortFromParent = () => controller.abort(parentSignal?.reason);
    parentSignal?.addEventListener('abort', abortFromParent, { once: true });
    try {
      return await this.llm.complete({ ...request, signal: controller.signal, providerTimeoutMs: timeoutMs });
    } finally {
      clearTimeout(timeout);
      parentSignal?.removeEventListener('abort', abortFromParent);
    }
  }
  static directAttemptTimeoutMs(configuredTimeout?: number): number { return directAttemptTimeoutMs(configuredTimeout); }
  private usesMiniMaxAnthropic(): boolean {
    return /api\.minimax\.io\/anthropic/i.test(this.llm.getConfig().baseUrl);
  }
  private extractKineticHtml(text: string): string | null {
    const candidate = answerCode(text, ['html']).trim();
    const start = candidate.search(/<!DOCTYPE\s+html|<html\b/i);
    if (start < 0) return null;
    const fromHtml = candidate.slice(start);
    const end = fromHtml.search(/<\/html>/i);
    return end >= 0 ? fromHtml.slice(0, end + '</html>'.length) : fromHtml;
  }
  private buildRetryPrompt(prompt: string, failedCode: string, error: string): string {
    return `${buildKineticPrompt(prompt)}

The previous output failed validation.
Validation error: ${error}

Previous output:
\`\`\`html
${failedCode}
\`\`\`

Regenerate a complete CSS-kinetic artwork:
- include <!DOCTYPE html>, <html>, <head>, and <body>
- include visible elements inside <body> such as div/span/svg elements
- include at least one CSS @keyframes block
- use animation: ... infinite on visible elements
- use either a dark stage with luminous type or light paper with ink type
- keep text and ground at least 4.5:1 contrast; neither ground is the default
- do not include JavaScript or <script>
- output raw HTML only`;
  }
  protected validateOutput(code: string): { valid: boolean; error?: string } {
    const validation = CodeValidator.validate(code, 'kinetic');
    if (!validation.valid) { return { valid: false, error: validation.errors.join('; ') }; }
    if (!this.hasVisibleBodyContent(code)) { return { valid: false, error: 'Kinetic HTML must include visible elements inside <body>, not just CSS', }; }
    return { valid: true };
  }
  private hasVisibleBodyContent(code: string): boolean {
    const bodyMatch = code.match(/<body\b[^>]*>([\s\S]*?)<\/body>/i);
    const body = bodyMatch?.[1] ?? code;
    const visibleElementPattern = /<(div|span|section|article|main|p|h[1-6]|svg|canvas|ul|ol|li)\b[^>]*>/i;
    return visibleElementPattern.test(stripToMarkup(body));
  }
  private normalizeKineticHtml(code: string): string {
    const raw = answerCode(code, ['html']).trim();
    const walk = walkMarkup(raw);
    const shieldSpans: Array<[number, number]> = [...walk.opaque];
    for (const tag of walk.tags) {
      if (tag.foreign && tag.name === 'style' && !tag.selfClosing) {
        const closeTag = walk.closingTags.find((c) => c.name === 'style' && c.start >= tag.end);
        const enclosingEnd = walk.closingTags.find((c) => (c.name === 'svg' || c.name === 'math') && c.start >= tag.end);
        const spanEnd = closeTag && (!enclosingEnd || closeTag.start < enclosingEnd.start)
          ? closeTag.end
          : enclosingEnd
            ? enclosingEnd.start
            : raw.length;
        shieldSpans.push([tag.start, spanEnd]);
        continue;
      }
      const spans = readHtmlAttributeSpans(raw, tag.start + 1 + tag.name.length);
      if (spans && spans.end > tag.start + 1 + tag.name.length) {
        shieldSpans.push([tag.start + 1 + tag.name.length, spans.end]);
      }
    }
    shieldSpans.sort((a, b) => a[0] - b[0] || b[1] - a[1]);
    const merged: Array<[number, number]> = [];
    for (const [s, e] of shieldSpans) {
      if (e <= s) continue;
      const last = merged[merged.length - 1];
      if (!last || s >= last[1]) merged.push([s, e]);
    }
    let salt = 0;
    while (raw.includes(`@@SINTER_KSHIELD_${salt}_`)) salt += 1;
    const shieldPrefix = `@@SINTER_KSHIELD_${salt}_`;
    const tokens: string[] = [];
    let cleaned = '';
    let cursor = 0;
    for (const [s, e] of merged) {
      cleaned += raw.slice(cursor, s);
      const token = `${shieldPrefix}${tokens.length}@@`;
      tokens.push(raw.slice(s, e));
      cleaned += token;
      cursor = e;
    }
    cleaned += raw.slice(cursor);
    const afterLeadingComments = stripLeadingHtmlComments(raw);
    const hasLeadingDoctype = /^<!DOCTYPE\b/i.test(afterLeadingComments);
    if (!/<html\b/i.test(cleaned)) {
      if (hasLeadingDoctype) {
        const dtMatch = /^<!DOCTYPE\b[^>]*>/i.exec(afterLeadingComments);
        const dtIdx = dtMatch ? tokens.findIndex((tok) => tok === dtMatch[0]) : -1;
        if (dtIdx >= 0) {
          const dtToken = `${shieldPrefix}${dtIdx}@@`;
          cleaned = cleaned.replace(dtToken, () => `${dtToken}\n<html>`);
        } else {
          cleaned = `<html>\n${cleaned}`;
        }
      } else {
        const leadWalk = new RegExp(`${shieldPrefix}(\\d+)@@`, 'g');
        let pos = 0;
        while (pos < cleaned.length) {
          const ws = /^\s+/.exec(cleaned.slice(pos));
          if (ws) { pos += ws[0].length; continue; }
          leadWalk.lastIndex = pos;
          const m = leadWalk.exec(cleaned);
          if (m && m.index === pos && (tokens[Number(m[1])] ?? '').startsWith('<!--')) {
            pos += m[0].length;
            continue;
          }
          break;
        }
        cleaned = `${cleaned.slice(0, pos)}<!DOCTYPE html>\n<html>\n${cleaned.slice(pos)}`;
      }
    } else if (!hasLeadingDoctype) {
      cleaned = `<!DOCTYPE html>\n${cleaned}`;
    }
    if (/<head\b/i.test(cleaned) && !/<\/head>/i.test(cleaned)) {
      cleaned = cleaned.replace(/<body\b/i, (m) => `</head>\n${m}`);
      if (!/<\/head>/i.test(cleaned)) {
        cleaned = cleaned.replace(/<\/html>/i, () => '</head>\n</html>');
      }
    }
    const headContents: string[] = [];
    cleaned = cleaned.replace(/<head\b[^>]*>([\s\S]*?)<\/head>/gi, (_m, inner: string) => {
      headContents.push(inner);
      return '';
    });
    cleaned = cleaned.replace(/<\/?head\b[^>]*>/gi, '');
    const headBlock = headContents.length > 0 ? headContents.join('\n') : '<meta charset="utf-8">';
    cleaned = cleaned.replace(/<html\b[^>]*>/i, (m) => `${m}\n<head>${headBlock}</head>`);
    if (!/<body\b/i.test(cleaned)) {
      cleaned = cleaned.replace(/<\/head>/i, () => '</head>\n<body>');
      if (!/<body\b/i.test(cleaned)) {
        cleaned = cleaned.replace(/<html\b[^>]*>/i, (m) => `${m}\n<body>`);
      }
    }
    if (!/<\/body>/i.test(cleaned)) { cleaned += '\n</body>'; }
    if (!/<\/html>/i.test(cleaned)) { cleaned += '\n</html>'; }
    const bodyMatch = /<body\b[^>]*>/i.exec(cleaned);
    if (bodyMatch) {
      const bodyStart = bodyMatch.index + bodyMatch[0].length;
      let beforeBody = cleaned.slice(0, bodyStart);
      let body = cleaned.slice(bodyStart);
      const hoistedStyles: string[] = [];
      body = body.replace(/<style\b[^>]*>[\s\S]*?<\/style\s*>/gi, (block) => {
        hoistedStyles.push(block);
        return '';
      });
      body = body
        .replace(/<\/?head[^>]*>/gi, '')
        .replace(/<body\b[^>]*>/gi, '')
        .replace(/<\/body>/gi, '')
        .replace(/<\/html>/gi, '');
      if (hoistedStyles.length > 0 && /<\/head>/i.test(beforeBody)) {
        beforeBody = beforeBody.replace(/<\/head>/i, () => `\n${hoistedStyles.join('\n')}\n</head>`);
      }
      const { cleanedBody, blocks: orphanKeyframes } = extractOrphanKeyframes(body);
      if (orphanKeyframes.length > 0) {
        const headClose = beforeBody.search(/<\/head>/i);
        const headSlice = headClose >= 0 ? beforeBody.slice(0, headClose) : beforeBody;
        const headStyleCloses = [...headSlice.matchAll(/<\/style\s*>/gi)];
        const lastClose = headStyleCloses[headStyleCloses.length - 1];
        if (lastClose && lastClose.index !== undefined) {
          beforeBody = `${beforeBody.slice(0, lastClose.index)}\n${orphanKeyframes.join('\n')}\n${beforeBody.slice(lastClose.index)}`;
        } else if (headClose >= 0) {
          beforeBody = `${beforeBody.slice(0, headClose)}\n<style>\n${orphanKeyframes.join('\n')}\n</style>\n${beforeBody.slice(headClose)}`;
        }
        body = cleanedBody;
      }
      cleaned = `${beforeBody}${body}\n</body>\n</html>`;
    }
    return cleaned.replace(new RegExp(`${shieldPrefix}(\\d+)@@`, 'g'), (_m, idx: string) => tokens[Number(idx)] ?? '');
  }
  wrapForGallery(code: string): string { return KineticWrapper.wrap(code, { title: 'Kinetic Artwork' }); }
}
