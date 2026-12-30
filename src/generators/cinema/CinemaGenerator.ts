import { TierBasedGenerator, type TierBasedGeneratorOptions } from '../TierBasedGenerator.js';
import { CinemaValidator } from '../../core/validators/CinemaValidator.js';
import { analyzeCodeIntricacy } from '../../core/IntricacyAnalysis.js';
import { deriveCinemaDirection } from './CinemaStyleCatalog.js';
import { buildCinemaDirectionCard, buildCinemaPromptCard } from './CinemaPromptCard.js';
import { GenerationError } from '../../errors/GenerationError.js';
import { answerCode } from '../../llm/ModelOutput.js';
import { Logger } from '../../utils/Logger.js';

export { buildCinemaPromptCard };

export interface CinemaGeneratorOptions extends TierBasedGeneratorOptions {
  readonly duration?: number;
  readonly fps?: number;
  readonly width?: number;
  readonly height?: number;
  readonly style?: string;
}

const CINEMA_DEFAULT_MAX_TOKENS = 8192;

export class CinemaGenerator extends TierBasedGenerator {
  constructor(llmOrConfig?: ConstructorParameters<typeof TierBasedGenerator>[1]) {
    super('cinema', llmOrConfig);
  }

  async generate(prompt: string, options?: CinemaGeneratorOptions): Promise<string> {
    await this.resolveConfigIfNeeded();
    const direction = deriveCinemaDirection(prompt, { style: options?.style });
    const systemPrompt = buildCinemaDirectionCard(direction, options ?? {});
    const maxTokens = Math.max(options?.maxTokens ?? 0, this.llm.getConfig().maxTokens ?? 0, CINEMA_DEFAULT_MAX_TOKENS);
    const temperature = this.llm.getConfig().temperature;

    let bestValid: { code: string; score: number } | null = null;
    let lastError = 'no candidate returned';

    const firstPrompt = [
      `Create a complete, intricate, exhibition-grade code-cinema film for this request:`,
      prompt,
      '',
      'Start with // BLUEPRINT and return ONLY runnable JavaScript calling SinterCinema.create(...), 3+ stage.act(...) calls, and stage.score(...).',
    ].join('\n');

    const draft = await this.invokeModel(systemPrompt, firstPrompt, maxTokens, temperature, options?.signal);
    const draftCode = draft.code;
    if (draftCode) {
      const check = CinemaValidator.validate(draftCode);
      if (check.valid) {
        const intricacy = analyzeCodeIntricacy(draftCode, 'cinema');
        bestValid = { code: draftCode, score: intricacy.score };
        if (intricacy.passed) {
          this.captureFitnessMetadata({ code: draftCode, success: true }, []);
          return draftCode;
        }
        Logger.info('CinemaGenerator', `Initial draft below intricacy floor (${intricacy.score} < ${intricacy.threshold}); running craft-elevation pass`);
        const elevatePrompt = [
          `Elevate this valid ${direction.styleId} code-cinema script to elite multi-scale craftsmanship WITHOUT dropping working acts or breaking syntax.`,
          intricacy.elevationDirective,
          'Add richer Macro/Meso/Micro geometry, populate all 4 layers (s.layers.bg, s.layers.mid, s.layers.fg, s.layers.hud) in every act, ensure 3+ acts with transitions, use state.rng (never Math.random()), and keep stage.score(...).',
          `Original request: ${prompt}`,
          '',
          'CURRENT SCRIPT:',
          draftCode,
          '',
          'Return ONLY the improved complete JavaScript.',
        ].join('\n');
        const elevated = await this.invokeModel(systemPrompt, elevatePrompt, maxTokens, temperature, options?.signal);
        if (elevated.code) {
          const elevCheck = CinemaValidator.validate(elevated.code);
          if (elevCheck.valid) {
            const elevIntricacy = analyzeCodeIntricacy(elevated.code, 'cinema');
            if (elevIntricacy.score >= bestValid.score) {
              bestValid = { code: elevated.code, score: elevIntricacy.score };
            }
          }
        }
        return bestValid.code;
      }
      lastError = check.errors.join('; ');
    } else if (draft.error) {
      lastError = draft.error;
    }

    // One bounded repair pass when the first draft failed validation.
    const repairPrompt = [
      `Your previous cinema script failed validation: ${lastError}.`,
      'Fix every error directly. Keep it raw executable JavaScript (no markdown, no HTML), call SinterCinema.create(...), define 3 distinct stage.act(...) scenes using s.layers.bg/mid/fg/hud and s.draw.*, never call Math.random(), and call stage.score(...).',
      `Original request: ${prompt}`,
      draftCode ? `\nPREVIOUS SCRIPT:\n${draftCode}` : '',
    ].join('\n');
    const repaired = await this.invokeModel(systemPrompt, repairPrompt, maxTokens, temperature, options?.signal);
    if (repaired.code) {
      const repairCheck = CinemaValidator.validate(repaired.code);
      if (repairCheck.valid) return repaired.code;
      lastError = repairCheck.errors.join('; ');
    } else if (repaired.error) {
      lastError = repaired.error;
    }

    throw new GenerationError(`CinemaGenerator: failed to produce a valid cinema script (${lastError})`, 'cinema', { validationError: lastError });
  }

  protected validateOutput(code: string): { valid: boolean; error?: string } {
    const res = CinemaValidator.validate(code);
    return { valid: res.valid, error: res.errors.join('; ') || undefined };
  }

  private async invokeModel(
    systemPrompt: string,
    prompt: string,
    maxTokens: number,
    temperature: number | undefined,
    signal: AbortSignal | undefined,
  ): Promise<{ code: string; error?: string }> {
    const res = await this.llm.complete({ systemPrompt, prompt, maxTokens, temperature, signal });
    if (!res.success) return { code: '', error: res.error || 'LLM transport failed' };
    if (!res.text) return { code: '', error: 'LLM returned empty response' };
    return { code: answerCode(res.text, ['js', 'javascript', 'ts', 'typescript']).trim() };
  }
}
