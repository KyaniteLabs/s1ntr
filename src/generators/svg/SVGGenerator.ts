import { setTimeout as delay } from 'node:timers/promises';
import { GenerationError } from '../../errors/GenerationError.js';
import { PromptBuilder } from '../../llm/PromptBuilder.js';
import { detectModelTier, trimContext } from '../../llm/ModelTier.js';
import { Logger } from '../../utils/Logger.js';
import { TierBasedGenerator, type TierBasedGeneratorOptions } from '../TierBasedGenerator.js';
import { directAttemptTimeoutMs } from '../directAttemptTimeout.js';
import { SVG_MODE_PROFILES, inferSVGMode, type SVGMode } from './SVGModeProfiles.js';
import { salvageSVG, sanitizeSVG } from './SVGSanitizer.js';
import { validateSVG } from './SVGValidator.js';

export interface SVGGeneratorOptions extends TierBasedGeneratorOptions {
  mode?: SVGMode;
}

// SVG path/transform data is extremely token-dense (every number and comma is a
// token), so a detailed illustration spends ~2200 tokens before closing </svg>
// and gets truncated — the live svg_no_raw failure class was 100% truncation
// (openSvg=true, closeSvg=false). These budgets give a complete document room to
// finish. Backoff between attempts gives an overloaded provider time to recover.
const SVG_MAX_ATTEMPTS = 3;
const SVG_RETRY_BACKOFF_BASE_MS = 1_000;
const SVG_PRIMARY_MAX_TOKENS = 8_000;
const SVG_RETRY_MAX_TOKENS = 8_000;
const SVG_MINIMAL_MAX_TOKENS = 4_000;

export class SVGGenerator extends TierBasedGenerator {
  constructor(llmOrConfig?: ConstructorParameters<typeof TierBasedGenerator>[1]) {
    super('svg', llmOrConfig);
  }

  async generate(prompt: string, options?: SVGGeneratorOptions): Promise<string> {
    options?.signal?.throwIfAborted();
    await this.resolveConfigIfNeeded();
    const mode = options?.mode ?? inferSVGMode(prompt);
    const svgPrompt = this.buildSVGPrompt(prompt, { mode });
    const builtPrompt = await this.buildTieredSVGPrompt(svgPrompt, options);
    const direct = await this.retrySVGDirect(prompt, builtPrompt, mode, options);
    if (direct.svg) return direct.svg;
    throw new GenerationError(
      `SVGGenerator: provider returned no valid SVG after ${direct.attempts} bounded direct attempt(s): ${direct.error ?? 'provider returned no valid SVG candidate'}`,
      'svg',
      { directRetryError: direct.error, attempts: direct.attempts },
    );
  }

  private async completeSVGAttempt(attempt: {
    systemPrompt: string;
    prompt: string;
    maxTokens: number;
    temperature?: number;
  }, options?: SVGGeneratorOptions): Promise<Awaited<ReturnType<typeof this.llm.complete>>> {
    const timeoutMs = directAttemptTimeoutMs(this.llm.getTimeoutOverride());
    return this.withAttemptTimeout(
      options?.signal,
      timeoutMs,
      (signal) => this.llm.complete({
        systemPrompt: attempt.systemPrompt,
        prompt: attempt.prompt,
        maxTokens: attempt.maxTokens,
        temperature: attempt.temperature ?? this.llm.getConfig().temperature,
        signal,
        providerTimeoutMs: timeoutMs,
      }),
    );
  }

  private validateCandidate(text: string, mode: SVGMode): { svg: string | null; error?: string } {
    // Deterministic salvage first: strip fences + extract first complete
    // <svg>...</svg> from prose before any rejection path runs. Truncated
    // output (no closing </svg>) is rejected by validateSVG — we never
    // fabricate closing tags.
    const salvaged = salvageSVG(text);
    const sanitized = sanitizeSVG(salvaged);
    const validation = validateSVG(sanitized, { mode });
    if (validation.valid) {
      return { svg: validation.sanitized ?? sanitized };
    }
    return { svg: null, error: validation.error };
  }

  private async buildTieredSVGPrompt(svgPrompt: string, options?: SVGGeneratorOptions): Promise<{ systemPrompt: string; userPrompt: string }> {
    await this.llm.resolveEffectiveModel().catch(() => {
      Logger.warn('SVGGenerator', 'Could not resolve the effective model. Building prompts from the configured model.');
    });
    this.tier = detectModelTier(this.llm.getConfig());
    this.promptBuilder = new PromptBuilder(this.llm.getConfig());

    const context = await PromptBuilder.loadContext(this.domain, svgPrompt);
    if (context.domainDocs) {
      const budget = options?.contextBudget ?? 8_000;
      context.domainDocs = trimContext(context.domainDocs, Math.floor(budget * 0.3));
    }

    const built = this.promptBuilder.build(context);
    return this.tier === 'tiny'
      ? { systemPrompt: '', userPrompt: built.combined || built.user }
      : { systemPrompt: built.system, userPrompt: built.user };
  }

  protected validateOutput(code: string): { valid: boolean; error?: string } {
    const result = validateSVG(code, { mode: 'generative-art' });
    return result.valid ? { valid: true } : { valid: false, error: result.error };
  }

  private buildSVGPrompt(prompt: string, options: { mode?: SVGMode } = {}): string {
    const mode = options.mode ?? inferSVGMode(prompt);
    const profile = SVG_MODE_PROFILES[mode];
    return [
      'Generate raw SVG only.',
      `Mode: ${mode}`,
      `Mode label: ${profile.label}`,
      'Return exactly one complete <svg>...</svg> document.',
      'Include xmlns="http://www.w3.org/2000/svg" and a valid viewBox.',
      'Do not return markdown fences, prose, HTML wrappers, scripts, event handlers, foreignObject, external images, external fonts, or remote hrefs.',
      'Use self-contained vector geometry only.',
      'Keep the SVG compact: no comments, no repeated decorative boilerplate, and prefer 6-18 purposeful visible elements.',
      'Completion is mandatory: finish the entire document and close </svg>. A complete, simpler SVG is far better than an unfinished ornate one — if you are running long, reduce detail (fewer path nodes, fewer elements) rather than truncate. Keep the whole document under ~6000 characters.',
      'End with </svg>.',
      this.transparentBackgroundGuidance(prompt),
      ...profile.promptGuidance,
      profile.allowGradients ? 'Gradients may be used only when they remain self-contained and safe.' : 'Do not use gradients, masks, patterns, or paint-server URLs.',
      profile.allowFilters ? 'Filters may be used only when they remain self-contained and safe.' : 'Do not use filters.',
      profile.allowText ? 'Text elements may be used when useful and readable.' : 'Do not use text elements; convert concepts into vector shapes.',
      profile.requireClosedPaths ? 'Any <path> used for cutting must end with Z/z so it is closed.' : '',
      '',
      `User request: ${prompt}`,
    ].filter(Boolean).join('\n');
  }

  private isTimeoutError(error: unknown): boolean {
    const message = error instanceof Error ? error.message : String(error);
    return /timed out|timeout|ETIMEDOUT|ECONNRESET/i.test(message);
  }

  private emitProviderTimeoutEvent(attemptIndex: number, error: unknown): void {
    try {
      Logger.warn('SVGGenerator', `svg.provider_timeout attempt=${attemptIndex + 1} error="${this.describeError(error)}"`);
      // Future: push to a metrics sink (PostHog, telemetry file, etc.)
    } catch {
      // Telemetry must never fail the generation.
    }
  }

  private async retrySVGDirect(prompt: string, primaryPrompt: { systemPrompt: string; userPrompt: string }, mode: SVGMode, options?: SVGGeneratorOptions): Promise<{ svg: string | null; error?: string; attempts: number }> {
    let lastError: string | undefined;
    let timeoutCount = 0;
    const prompts: Array<{ systemPrompt: string; prompt: string; maxTokens: number; temperature?: number; isMinimal?: boolean }> = [
      { systemPrompt: primaryPrompt.systemPrompt, prompt: primaryPrompt.userPrompt, maxTokens: options?.maxTokens ?? SVG_PRIMARY_MAX_TOKENS },
      {
        systemPrompt: this.buildEmptyCodeRetrySystemPrompt(primaryPrompt.systemPrompt),
        prompt: this.buildEmptyCodeRetryPrompt(prompt, primaryPrompt.userPrompt),
        maxTokens: options?.maxTokens ?? SVG_RETRY_MAX_TOKENS,
      },
      {
        systemPrompt: this.buildMinimalRetrySystemPrompt(),
        prompt: this.buildMinimalRetryPrompt(prompt),
        maxTokens: SVG_MINIMAL_MAX_TOKENS,
        isMinimal: true,
      },
    ];

    for (let attemptIndex = 0; attemptIndex < Math.min(prompts.length, SVG_MAX_ATTEMPTS); attemptIndex += 1) {
      options?.signal?.throwIfAborted();
      const attempt = prompts[attemptIndex];
      if (attemptIndex > 0) {
        const backoff = SVG_RETRY_BACKOFF_BASE_MS * (2 ** (attemptIndex - 1));
        await delay(backoff, undefined, { signal: options?.signal }).catch(error => {
          options?.signal?.throwIfAborted();
          throw error;
        });
      }
      let result: Awaited<ReturnType<typeof this.llm.complete>>;
      try {
        result = await this.completeSVGAttempt(attempt, options);
      } catch (error) {
        options?.signal?.throwIfAborted();
        lastError = this.describeError(error);
        if (this.isTimeoutError(error)) {
          timeoutCount += 1;
          this.emitProviderTimeoutEvent(attemptIndex, error);
        }
        continue;
      }
      if (!result.success || !result.text) {
        lastError = result.error ?? 'provider returned empty SVG text';
        continue;
      }
      const candidate = this.validateCandidate(result.text, mode);
      if (candidate.svg) return { svg: candidate.svg, attempts: attemptIndex + 1 };
      lastError = candidate.error;
      if (process.env.SVG_DIAGNOSE) {
        const t = (result.text ?? '').trim();
        Logger.error('SVGGenerator', `[svg-diagnose] maxTokens=${attempt.maxTokens} len=${t.length} openSvg=${/<svg\b/i.test(t)} closeSvg=${/<\/svg>\s*$/i.test(t)} err="${candidate.error}" tail=${JSON.stringify(t.slice(-70))}`);
      }
      // If the provider returned content but it was invalid, don't count it as a
      // timeout; keep the stricter prompt for the next attempt unless this was
      // already the minimal fallback.
      if (attempt.isMinimal) {
        return { svg: null, error: lastError, attempts: attemptIndex + 1 };
      }
    }

    const errorPrefix = timeoutCount > 0
      ? `SVG provider timed out ${timeoutCount} time(s). `
      : '';
    return { svg: null, error: `${errorPrefix}${lastError ?? 'provider returned no valid SVG candidate'}`, attempts: SVG_MAX_ATTEMPTS };
  }

  private buildMinimalRetrySystemPrompt(): string {
    return [
      'Generate raw SVG only.',
      'Return exactly one complete <svg>...</svg> document with xmlns and viewBox.',
      'Use at most 4 simple vector shapes (rect, circle, path).',
      'No gradients, filters, masks, patterns, text, scripts, or external references.',
      'End with </svg>.',
      'Do not include markdown fences or prose.',
    ].join('\n');
  }

  private buildMinimalRetryPrompt(prompt: string): string {
    return [
      `User request: ${prompt}`,
      '',
      'The previous attempts failed (provider overloaded or output was invalid).',
      'Produce the simplest possible valid SVG that still captures the request.',
      'A complete, minimal SVG is far better than an incomplete ornate one.',
    ].join('\n');
  }

  private transparentBackgroundGuidance(prompt: string): string {
    return /\btransparent\b|\bno background\b|\bwithout background\b/i.test(prompt)
      ? 'Transparent background requested: do not draw a full-canvas background rect, backdrop, or opaque root-sized shape; keep only foreground logo/vector elements.'
      : '';
  }

  private async withAttemptTimeout<T>(
    parentSignal: AbortSignal | undefined,
    timeoutMs: number,
    run: (signal: AbortSignal) => Promise<T>,
  ): Promise<T> {
    if (parentSignal?.aborted) {
      throw new Error('SVG generation aborted before provider attempt started');
    }

    const controller = new AbortController();
    const timeout = setTimeout(() => {
      controller.abort(new Error(`SVG provider attempt timed out after ${timeoutMs}ms`));
    }, timeoutMs);
    const abortFromParent = () => {
      controller.abort(parentSignal?.reason ?? new Error('SVG generation aborted'));
    };
    parentSignal?.addEventListener('abort', abortFromParent, { once: true });

    try {
      const response = await run(controller.signal);
      controller.signal.throwIfAborted();
      return response;
    } finally {
      clearTimeout(timeout);
      parentSignal?.removeEventListener('abort', abortFromParent);
    }
  }

  private describeError(error: unknown): string {
    return error instanceof Error ? error.message : String(error);
  }

  wrapForGallery(code: string): string {
    const svg = sanitizeSVG(code);
    return `<!DOCTYPE html>
<html>
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>SVG Preview</title>
<style>
*{box-sizing:border-box}
html,body{margin:0;min-height:100%;background:#f8fafc}
body{display:grid;place-items:center;padding:24px}
.svg-stage{width:min(92vw,960px);height:min(82vh,720px);display:grid;place-items:center;background:white;border:1px solid #cbd5e1;contain: content}
.svg-stage>svg{max-width:100%;max-height:100%;width:100%;height:100%}
</style>
</head>
<body>
<div class="svg-stage">
${svg}
</div>
</body>
</html>`;
  }
}
