import { sourcePaletteFacts } from '../aesthetic/ColorExtractor.js';
import { evaluatorCall } from './EvaluatorScope.js';
import { resolvePromptTier, tiered } from '../prompts/PromptTier.js';
import { detectProviderFromUrl } from '../harness/MultiProviderConfig.js';
import { Logger } from '../utils/Logger.js';
import { firstJsonObject, boundedEvaluatorImages, parseJudgeJson } from './EvaluatorIO.js';
import { LLMClient } from '../llm/LLMClient.js';
import { CapabilityRegistry } from '../llm/CapabilityRegistry.js';
import { frameDescriptorText } from '../render/FrameDescriptor.js';
import type { DecisionImage, DecisionModelClient } from '../llm/DecisionModelClient.js';
import type { RenderEvidence, GenerationEvaluation, RenderMeasure } from './types/GenerationEvaluation.js';
import { ALIVE_GLITCH_SCORE_FLOOR, glitchLivenessSummary } from '../render/GlitchLiveness.js';
import { OVERMIXED_SCORE_CAP, overmixedRepairAdvice, valueStructureSummary } from '../render/ValueStructure.js';
import { SPARSE_COVERAGE_MIN_SHARE, frameCoverageSummary, sparseFrameRepairAdvice } from '../render/FrameCoverage.js';
import { NEAR_FLAT_MAX_STD } from '../render/LuminanceVerdict.js';
import { evaluateRenderEvidencePerception, measureRenderEvidence } from '../perception/RenderEvidencePerception.js';
import { TIMEOUT_EVALUATOR_MS } from '../constants/limits.js';
import { CREATIVE_JUDGMENT_DIMENSIONS, loadCreativeJudgmentProfile, scoreCreativeJudgment, type CreativeJudgmentProfile, type CreativeJudgmentScores, } from '../learning/CreativeJudgmentCalibration.js';
export function sourcePaletteSummary(code: string): string {
  const facts = sourcePaletteFacts(code);
  return facts ? `\nSource palette (declared hex colours): ${facts}.` : '';
}
export const RUBRIC_BANDS = `Score bands (anchor your score in a band first, then refine):
- 0.90-1.00: gallery-grade — strong composition AND deliberate palette AND evident craft; nothing broken.
- 0.75-0.89: competent — coherent and intentional, but missing one dimension (flat lighting, no focal point, sparse).
- 0.60-0.74: weak — renders something relevant but visually thin, muddled, or accidental-looking.
- 0.40-0.59: poor — barely related to the brief, severe visual defects, or mostly empty.
- 0.00-0.39: broken — blank, black, garbled, or unrelated to the brief.
Most competent work belongs in 0.75-0.89. Reserve 0.90+ for work you would exhibit.
Glitch is not broken: saturated, structured, moving datamosh, pixel-sort or feedback blow-up is alive. "Broken" means blank, near-uniform, frozen or crashed. Judge glitch on impact (motion, colour, structure) like any other piece; aliasing and pixel noise are its material, not a defect.`;
export const PRIMORDIAL_CRAFT_RUBRIC = `Score each visible dimension independently:
- cohesion: elements behave as one visual system rather than unrelated effects.
- structuralDepth: topology, occlusion, parallax, and lighting create legible spatial organization.
- spatialEmbodiment: perspective, foreshortening, occlusion, parallax, or transmission make forms occupy convincing volume rather than a flat picture plane.
- materiality: surfaces show convincing texture, thickness, transmission, refraction, or tactile response.
- motionPurpose: movement reveals form, hierarchy, or transformation rather than adding random activity.
- composition: hierarchy, focal structure, balance, and negative space are intentional.
- palette: color relationships support the form and remain controlled over time. Palette fit never outweighs impact: a frame with no real light, no clean colour and no value separation (overmixed) scores low on palette however well it matches the brief's named colours.
- finish: detail, texture, transitions, and edge treatment withstand close inspection.`;
export const PERCEPTUAL_ANTI_PROXY_RULES = `Anti-proxy rules:
- Score demonstrated pixels across both frames, never intended technique inferred from the brief or code.
- Flat overlap, alpha, or contour density alone do not demonstrate structural depth or materiality.
- Materiality above 0.70 requires visible thickness, texture, transmission, refraction, or light response.
- Palette cleanliness and smooth edges cannot compensate for absent structure, material behavior, or form-revealing motion.`;
export function reliableScoreBoostTimeoutMs(): number {
  const configured = Number.parseInt(process.env.LIMINAL_SCORING_LLM_BOOST_TIMEOUT_MS ?? '', 10);
  if (Number.isFinite(configured) && configured > 0) return configured;
  return process.env.NODE_ENV === 'test' ? 1_000 : 8_000;
}
export function renderedEvidenceScoreTimeoutMs(
  localEvaluator = false, actionTimeoutMs?: number,
): number {
  if (actionTimeoutMs !== undefined) return actionTimeoutMs;
  const configured = Number.parseInt(process.env.LIMINAL_RENDERED_SCORE_TIMEOUT_MS ?? '', 10);
  if (Number.isFinite(configured) && configured > 0) return configured;
  if (process.env.NODE_ENV === 'test') return 1_000;
  return localEvaluator ? 120_000 : TIMEOUT_EVALUATOR_MS;
}
export function isSlowEvaluatorProvider(provider: string | undefined): boolean { return ['ollama', 'lmstudio', 'cli'].includes((provider ?? '').toLowerCase()); }
export const RENDER_MEASURE_SCORE_MULTIPLIER = 0.6;
export function renderMeasureSummary(measure: RenderMeasure): string {
  const std = measure.brightnessStd === undefined ? 'n/a' : measure.brightnessStd.toFixed(2);
  const clipped = measure.clippedHighlightFraction === undefined
    ? '' : `, clipped=${measure.clippedHighlightFraction.toFixed(3)}`;
  const decay = measure.temporalDecay ? ', decays-after-capture' : '';
  const vs = measure.valueStructure ? `, ${valueStructureSummary(measure.valueStructure)}` : '';
  return `verdict=${measure.verdict}, mean=${measure.meanLuminance.toFixed(3)}, bright=${measure.brightFraction.toFixed(3)}, dark=${measure.darkFraction.toFixed(3)}${clipped}, std=${std}${decay}${vs}`;
}
export function repairAdviceForRenderMeasure(measure: RenderMeasure) {
  const issue = `Rendered frame measured ${measure.verdict}: ${renderMeasureSummary(measure)}`;
  const fix = measure.verdict === 'washout'
    ? 'Reduce additive brightness, lower lightening blends, and raise foreground/background contrast.'
    : measure.verdict === 'highlight-clipped'
      ? 'Reduce concentrated additive highlights while preserving the existing composition, palette, and structural identity.'
    : measure.verdict === 'too-dark'
      ? 'Raise subject luminance, add visible focal highlights, and avoid crushed dark backgrounds.'
      : 'Increase luminance separation between subject and background before retrying.';
  return { issue, fix, constraint: 'Rendered output must pass objective luminance measurement as well as evaluator judgment.', };
}
export function isNearFlatMeasure(measure: RenderMeasure, hasPixelScreenshot: boolean): boolean {
  return hasPixelScreenshot && measure.brightnessStd !== undefined && Number.isFinite(measure.brightnessStd) && measure.brightnessStd < NEAR_FLAT_MAX_STD;
}
export function repairAdviceForNearFlat(measure: RenderMeasure) {
  return {
    issue: `Rendered frame is blank or near-flat: ${renderMeasureSummary(measure)}`,
    fix: 'Ensure visible foreground geometry renders with clear luminance contrast against the background across the frame.',
    constraint: `Rendered output must contain visible structure (brightness stddev >= ${NEAR_FLAT_MAX_STD}) before aesthetic evaluation.`,
  };
}
export function parseBriefDifficulty(raw: unknown): number | undefined {
  const n = typeof raw === 'number' ? raw : (typeof raw === 'string' && raw.trim() !== '' ? Number(raw) : NaN);
  if (!Number.isFinite(n)) return undefined;
  return Math.max(1, Math.min(10, Math.round(n)));
}
export function unscoredVerdict(
  measure: RenderMeasure | undefined, failureClass: 'parse' | 'scorer', unscoredReason: string, issue: string,
): GenerationEvaluation {
  return applyRenderMeasurePenalty({
    score: 0.5,
    confidence: 0,
    failureClass,
    scoreState: 'unscored',
    unscoredReason,
    repairAdvice: {
      issue,
      fix: 'Retry the evaluation or verify the evaluator model returns the requested JSON verdict',
      constraint: 'Evaluator must return a parseable JSON object with a score and a confidence',
    },
  }, measure);
}
export function arcNote(evidence: RenderEvidence): string {
  const arc = evidence.arc;
  if (!arc) return '';
  const short = arc.reachedMs < arc.horizonMs;
  return ` Late frame at piece time ${Math.round(arc.reachedMs)} of ${Math.round(arc.horizonMs)} ms${short ? ' (the arc budget ran out before the horizon: judge only what was seen)' : ''}.`;
}
export function applyRenderMeasurePenalty(result: GenerationEvaluation, measure: RenderMeasure | undefined): GenerationEvaluation {
  if (!measure) return result;
  if (result.scoreState === 'unscored') return { ...result, renderMeasure: measure };
  if (measure.verdict === 'ok') {
    const vs = measure.valueStructure;
    if (!vs?.overmixed && !vs?.muddyFrame) {
      const live = measure.glitchLiveness;
      if (live?.alive && result.score < ALIVE_GLITCH_SCORE_FLOOR) {
        return {
          ...result,
          score: ALIVE_GLITCH_SCORE_FLOOR,
          reasoning: [result.reasoning, `Alive glitch (${glitchLivenessSummary(live)}): saturated, structured and moving is not broken; score lifted from ${result.score.toFixed(2)} to the ${ALIVE_GLITCH_SCORE_FLOOR} broken-band line.`].filter(Boolean).join(' '),
          renderMeasure: measure,
        };
      }
      const fc = measure.frameCoverage;
      if (fc?.sparse) { return { ...result, repairAdvice: result.repairAdvice ?? sparseFrameRepairAdvice(fc), renderMeasure: measure, }; }
      return { ...result, renderMeasure: measure };
    }
    return {
      ...result,
      score: Math.min(result.score, OVERMIXED_SCORE_CAP),
      repairAdvice: overmixedRepairAdvice(vs),
      reasoning: [result.reasoning, `Overmixed / lost value structure (${valueStructureSummary(vs)}); score capped at ${OVERMIXED_SCORE_CAP}.`].filter(Boolean).join(' '),
      renderMeasure: measure,
    };
  }
  const measuredLine = `Measured render penalty applied: ${renderMeasureSummary(measure)}.`;
  const penalized = Math.max(0, Math.min(1, result.score * RENDER_MEASURE_SCORE_MULTIPLIER));
  const muddy = Boolean(measure.valueStructure?.overmixed || measure.valueStructure?.muddyFrame);
  return {
    ...result,
    score: muddy ? Math.min(penalized, OVERMIXED_SCORE_CAP) : penalized,
    repairAdvice: repairAdviceForRenderMeasure(measure),
    reasoning: [result.reasoning, measuredLine].filter(Boolean).join(' '),
    renderMeasure: measure,
  };
}
export function createTimeoutController(parent: AbortSignal | undefined, timeoutMs: number): { signal?: AbortSignal; cleanup: () => void } {
  if (!Number.isFinite(timeoutMs) || timeoutMs <= 0) { return { signal: parent, cleanup: () => undefined }; }
  const controller = new AbortController();
  let cleaned = false;
  const onParentAbort = () => { controller.abort(parent?.reason ?? new Error('Scoring aborted')); };
  const timer = setTimeout(() => {
    controller.abort(new Error(`LLM call timed out after ${timeoutMs}ms`));
  }, timeoutMs);
  const cleanup = () => { if (cleaned) return; cleaned = true; clearTimeout(timer); parent?.removeEventListener('abort', onParentAbort); };
  if (parent?.aborted) { onParentAbort(); } else { parent?.addEventListener('abort', onParentAbort, { once: true }); }
  return { signal: controller.signal, cleanup };
}
export async function callWithOneTimeoutRetry<T>(
  call: (signal?: AbortSignal) => Promise<T>, attemptTimeoutMs: number, deadlineAt?: number,
): Promise<T> {
  for (let attempt = 1; ; attempt++) {
    const timeoutMs = deadlineAt === undefined ? attemptTimeoutMs : Math.min(attemptTimeoutMs, deadlineAt - Date.now());
    if (timeoutMs <= 0) throw new Error('Rendered evidence evaluation deadline already spent');
    const controller = createTimeoutController(undefined, timeoutMs);
    try {
      const pending = call(controller.signal);
      void pending.catch(() => undefined);
      return await withScoringTimeout(pending, timeoutMs);
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      const fullAttemptLeft = deadlineAt === undefined || deadlineAt - Date.now() >= timeoutMs;
      if (attempt >= 2 || !/timed out after \d+ms/.test(message) || !fullAttemptLeft) throw error;
      Logger.warn('ScoringEngine', `Evaluator timed out after ${timeoutMs}ms; retrying once`);
    } finally {
      controller.cleanup();
    }
  }
}
export async function withScoringTimeout<T>(operation: Promise<T>, timeoutMs: number): Promise<T> {
  if (!Number.isFinite(timeoutMs) || timeoutMs <= 0) return operation;
  let timeout: NodeJS.Timeout | undefined;
  try {
    return await Promise.race([
      operation,
      new Promise<T>((_, reject) => {
        timeout = setTimeout(() => reject(new Error(`LLM call timed out after ${timeoutMs}ms`)), timeoutMs);
      }),
    ]);
  } finally {
    if (timeout) clearTimeout(timeout);
  }
}
export async function gateRenderedEvidence(evidence: RenderEvidence, domain?: string): Promise<{ readonly verdict?: GenerationEvaluation; readonly renderMeasure?: RenderMeasure; }> {
  if (evidence.rendered === false || (domain === 'revideo' && evidence.rendered !== true)) {
    return { verdict: { score: 0, confidence: 0, failureClass: 'render', reasoning: 'Revideo scene not rendered; visual scoring excluded.' } };
  }
  if (evidence.infraUnavailable) { return { verdict: { score: 0, confidence: 0, failureClass: 'infra' } }; }
  if (evidence.candidateFailure) {
    return { verdict: {
      score: 0,
      confidence: 1,
      failureClass: 'render',
      repairAdvice: {
        issue: evidence.failure
          ? `The artwork failed to render: ${evidence.failure.slice(0, 500)}`
          : 'Rendered output failed to produce a valid artifact (blank screen, compile error, or timeout)',
        fix: 'Fix syntax errors, ensure all required imports/libraries are loaded, and verify the code runs without runtime exceptions.',
        constraint: 'Return a complete, runnable artifact.',
      },
    } };
  }
  const hasPixelScreenshot = Boolean(evidence.screenshot || evidence.lateScreenshot);
  const renderMeasure = domain === 'tone' || domain === 'strudel' ? undefined : await measureRenderEvidence(evidence);
  const perceptionReport = domain ? await evaluateRenderEvidencePerception(evidence, domain) : undefined;
  if (perceptionReport && !perceptionReport.passed) {
    const issueIds = perceptionReport.issues.map(issue => issue.id).join(', ');
    const measuredAdvice = renderMeasure && renderMeasure.verdict !== 'ok'
      ? repairAdviceForRenderMeasure(renderMeasure)
      : (renderMeasure && isNearFlatMeasure(renderMeasure, hasPixelScreenshot) ? repairAdviceForNearFlat(renderMeasure) : undefined);
    return { renderMeasure, verdict: {
      score: 0,
      confidence: 1,
      failureClass: 'render',
      repairAdvice: measuredAdvice ?? {
        issue: `Rendered output failed human perception checks: ${issueIds}`,
        fix: 'Revise the artifact so the rendered output is visible, audible, readable, or viewable for humans as appropriate for the domain.',
        constraint: 'Runtime evidence must satisfy human perception ergonomics before aesthetic evaluation.',
      },
      reasoning: perceptionReport.issues.map(issue => issue.message).join(' '),
      renderMeasure,
    } };
  }
  if (renderMeasure && renderMeasure.verdict === 'too-dark') {
    return { renderMeasure, verdict: {
      score: 0,
      confidence: 1,
      failureClass: 'render',
      repairAdvice: repairAdviceForRenderMeasure(renderMeasure),
      reasoning: `Rendered frame is near-black / too dark (${renderMeasureSummary(renderMeasure)}).`,
      renderMeasure,
    } };
  }
  if (renderMeasure && isNearFlatMeasure(renderMeasure, hasPixelScreenshot)) {
    return { renderMeasure, verdict: {
      score: 0,
      confidence: 1,
      failureClass: 'render',
      repairAdvice: repairAdviceForNearFlat(renderMeasure),
      reasoning: `Rendered frame is blank or near-flat (std=${renderMeasure.brightnessStd!.toFixed(2)} < ${NEAR_FLAT_MAX_STD}): ${renderMeasureSummary(renderMeasure)}.`,
      renderMeasure,
    } };
  }
  return { renderMeasure };
}
export async function defaultEvaluatorClient(): Promise<LLMClient | undefined> {
  try {
    await LLMClient.loadRoles();
    return new LLMClient({ role: 'evaluator' });
  } catch { return undefined; }
}
export async function scoreRenderedEvidence(
  evidence: RenderEvidence,
  code: string,
  brief: string,
  llmClient?: LLMClient,
  domain?: string,
  options: { readonly judgmentProfile?: CreativeJudgmentProfile; readonly timeoutMs?: number; readonly deadlineAt?: number; readonly decisionModel?: DecisionModelClient; } = {},
): Promise<GenerationEvaluation> {
  if (options.decisionModel) { return scoreRenderedEvidenceWithDecisionModel(evidence, brief, options.decisionModel, domain); }
  const gate = await gateRenderedEvidence(evidence, domain);
  if (gate.verdict) return gate.verdict;
  const renderMeasure = gate.renderMeasure;
  const llm = llmClient ?? await defaultEvaluatorClient();
  if (!llm) {
    return applyRenderMeasurePenalty({ score: 0.5, confidence: 0, failureClass: 'scorer', scoreState: 'unscored', unscoredReason: 'no evaluator LLM is available for rendered-evidence scoring', repairAdvice: { issue: 'Evaluator LLM is unavailable for rendered-evidence scoring', fix: 'Set ANTHROPIC_API_KEY (or SINTER_LLM_BASE_URL / SINTER_LLM_MODEL for a custom endpoint), or switch to legacy evaluation mode', constraint: 'Evaluator LLM must be reachable for rendered-evidence scoring', }, }, renderMeasure);
  }
  const evalConfig = llm.getConfig();
  const evalProvider = evalConfig.provider ?? (evalConfig.baseUrl ? detectProviderFromUrl(evalConfig.baseUrl) : undefined);
  const promptTier = resolvePromptTier(evalConfig.model, evalProvider);
  const judgmentProfile = options.judgmentProfile ?? loadCreativeJudgmentProfile();
  const judgmentWeights = CREATIVE_JUDGMENT_DIMENSIONS
    .map(dimension => `${dimension}=${judgmentProfile.weights[dimension].toFixed(4)}`)
    .join(', ');
  const learnedGuidance = judgmentProfile.guidance.join('\n- ');
  const systemPrompt = tiered({
    full: `You are an expert creative artifact evaluator. Evaluate the rendered output of the provided code against the brief.
${RUBRIC_BANDS}
${PRIMORDIAL_CRAFT_RUBRIC}
${PERCEPTUAL_ANTI_PROXY_RULES}
Active learned weights: ${judgmentWeights}
Learned hierarchy guidance: ${learnedGuidance || 'none'}
Return ONLY a JSON object with this exact structure:
{
  "score": <number 0-1>,
  "confidence": <number 0-1>,
  "dimensions": {"cohesion":0.0,"structuralDepth":0.0,"spatialEmbodiment":0.0,"materiality":0.0,"motionPurpose":0.0,"composition":0.0,"palette":0.0,"finish":0.0},
  "reasoning": "<brief explanation>",
  "difficulty": <integer 1-10>,
  "repairAdvice": {
    "issue": "<one-sentence description of the problem>",
    "fix": "<one-sentence instruction for how to fix it>",
    "constraint": "<one-sentence boundary condition>"
  }
}
"difficulty" rates the BRIEF, not the artwork: how hard it is to realise well in this medium (1 = trivial, 5 = needs real craft, 10 = at the edge of what the medium can do). Rate it the same whether this attempt succeeded or failed.
Include repairAdvice whenever score is below 0.9. Below 0.7 it is a repair (what is broken).
For 0.7-0.89 it is an ELEVATION: issue names the single weakest craft dimension (composition, depth, light/value, palette, motion, negative space, or finish) and fix gives one concrete change that would lift the work into the 0.90 band.
If score is 0.9 or above, omit repairAdvice or set it to null.
If an image is attached, evaluate the visible rendered artifact first and use the code only to diagnose repair advice.`,
    compact: `Score the rendered artifact (image attached) against the brief.
${RUBRIC_BANDS}
${PRIMORDIAL_CRAFT_RUBRIC}
${PERCEPTUAL_ANTI_PROXY_RULES}
Active learned weights: ${judgmentWeights}
Learned hierarchy guidance: ${learnedGuidance || 'none'}
Reply with ONE line of flat JSON, nothing else:
{"score":0.0,"confidence":0.0,"cohesion":0.0,"structuralDepth":0.0,"spatialEmbodiment":0.0,"materiality":0.0,"motionPurpose":0.0,"composition":0.0,"palette":0.0,"finish":0.0,"reasoning":"...","difficulty":5,"issue":"...","fix":"..."}
difficulty is an integer 1-10 rating the BRIEF (not the artwork): how hard it is to realise well in this medium; 1 trivial, 10 at the edge of the medium. Rate it the same whether this attempt succeeded or failed.
issue and fix whenever score < 0.9: name the weakest craft dimension (composition, depth, light, palette, motion, space, finish) and one concrete change to lift it. No nested objects. No markdown.`,
  }, promptTier);
  const evalBaseUrl = String(evalConfig.baseUrl ?? '');
  const evalVisionCapable = CapabilityRegistry.supportsVision(String(evalConfig.model ?? ''))
    && (!evalBaseUrl.startsWith('cli://') || evalBaseUrl.startsWith('cli://hermes/'));
  const textOnlyJudge = !evalVisionCapable;
  let frameDescriptorNote = '';
  if (textOnlyJudge && evidence.screenshot) {
    const frameParts: string[] = [];
    try {
      frameParts.push(`Early frame:\n${await frameDescriptorText(Buffer.from(evidence.screenshot.dataBase64, 'base64'))}`);
    } catch { /* descriptor stays absent rather than guessed */ }
    if (evidence.lateScreenshot) {
      try {
        frameParts.push(`Late frame:\n${await frameDescriptorText(Buffer.from(evidence.lateScreenshot.dataBase64, 'base64'))}`);
      } catch { /* ditto */ }
    }
    if (frameParts.length > 0) {
      frameDescriptorNote = `\nMEASURED FRAME DESCRIPTOR (deterministic pixel statistics of the rendered frames — the screenshots themselves are NOT visible to a text-only judge):\n${frameParts.join('\n\n')}`;
    }
  }
  const notVisibleNote = '\nScreenshot: NOT visible to this text-only judge (image input withheld).';
  const screenshotNote = evidence.screenshot
    ? (textOnlyJudge ? notVisibleNote : `\nScreenshot: attached ${evidence.screenshot.mimeType}${evidence.screenshot.width && evidence.screenshot.height ? ` ${evidence.screenshot.width}x${evidence.screenshot.height}` : ''}`)
    : '\nScreenshot: not available; evaluate from code and timing only.';
  const lateScreenshotNote = evidence.lateScreenshot
    ? (textOnlyJudge ? notVisibleNote.replace('Screenshot', 'Late screenshot') : `\nLate screenshot: attached ${evidence.lateScreenshot.mimeType}${evidence.lateScreenshot.width && evidence.lateScreenshot.height ? ` ${evidence.lateScreenshot.width}x${evidence.lateScreenshot.height}` : ''}`)
    : '\nLate screenshot: not available.';
  const renderMeasureNote = renderMeasure
    ? `\nRender measure: ${renderMeasureSummary(renderMeasure)}${renderMeasure.glitchLiveness?.alive ? `\nMeasured alive glitch (${glitchLivenessSummary(renderMeasure.glitchLiveness)}): saturated, structured and moving; do not call it broken.` : ''}${renderMeasure.frameCoverage?.sparse ? `\nMeasured sparse frame coverage (${frameCoverageSummary(renderMeasure.frameCoverage)}): visible subject covers under ${(SPARSE_COVERAGE_MIN_SHARE * 100).toFixed(0)}% of the canvas.` : ''}`
    : '';
  const audioExtras: string[] = [];
  if (typeof evidence.audio?.silentShare === 'number' && Number.isFinite(evidence.audio.silentShare)) {
    audioExtras.push(`silentShare ${evidence.audio.silentShare.toFixed(3)}`);
  }
  if (typeof evidence.audio?.noisiness === 'number' && Number.isFinite(evidence.audio.noisiness)) {
    audioExtras.push(`noisiness ${evidence.audio.noisiness.toFixed(3)}`);
  }
  if (typeof evidence.audio?.spectralChange === 'number' && Number.isFinite(evidence.audio.spectralChange)) {
    audioExtras.push(`spectralChange ${evidence.audio.spectralChange.toFixed(3)}`);
  }
  const audioNote = evidence.audio
    ? `\nMeasured audio: ${evidence.audio.success ? 'audible' : 'inaudible'}; peak ${evidence.audio.peakAmplitude ?? 'n/a'}; rms ${evidence.audio.rmsAmplitude ?? 'n/a'}${(evidence.audio.peakAmplitude ?? 0) > 1 ? ' (peak above 1.0: clipping)' : ''}${audioExtras.length > 0 ? `; ${audioExtras.join('; ')}` : ''}`
    : '';
  const sourcePaletteNote = sourcePaletteSummary(code);
  const userPrompt = `Brief: ${brief}\nCode:\n${code}\nTiming: ${evidence.timingMs}ms${arcNote(evidence)}${audioNote}${screenshotNote}${lateScreenshotNote}${renderMeasureNote}${sourcePaletteNote}${frameDescriptorNote}`;
  const localEvaluator = isSlowEvaluatorProvider(evalProvider);
  const scoreTimeoutMs = renderedEvidenceScoreTimeoutMs(localEvaluator, options.timeoutMs);
  const scoreStartedAt = Date.now();
  try {
    const evaluatorImages = evidence.screenshot && !textOnlyJudge
      ? await boundedEvaluatorImages([{
          mimeType: evidence.screenshot.mimeType,
          dataBase64: evidence.screenshot.dataBase64,
          width: evidence.screenshot.width,
          height: evidence.screenshot.height,
          label: 'rendered-artifact',
        }, ...(evidence.lateScreenshot ? [{
          mimeType: evidence.lateScreenshot.mimeType,
          dataBase64: evidence.lateScreenshot.dataBase64,
          width: evidence.lateScreenshot.width,
          height: evidence.lateScreenshot.height,
          label: 'rendered-artifact-late',
        }] : [])])
      : [];
    const response = await callWithOneTimeoutRetry((signal) => (evaluatorImages.length > 0
      ? evaluatorCall(() => llm.generateWithImages(systemPrompt, userPrompt, evaluatorImages, signal, true, { jsonMode: true }))
      : evaluatorCall(() => llm.generate(systemPrompt, userPrompt, signal, true, undefined, { jsonMode: true }))), scoreTimeoutMs, options.deadlineAt);
    Logger.info(
      'ScoringEngine',
      `[stage-timing] rendered-evidence-score: ${Date.now() - scoreStartedAt}ms (screenshot: ${evidence.screenshot ? `${Math.round(evidence.screenshot.dataBase64.length / 1024)}KB` : 'none'})`,
    );
    if (response.success === false) {
      return unscoredVerdict(renderMeasure, 'scorer',
        `evaluator ${String(evalConfig.model ?? 'model')} reply was unsuccessful${response.error ? `: ${response.error}` : ''}`,
        'Evaluator reply was incomplete or failed at the transport');
    }
    const jsonObject = firstJsonObject(response.code);
    if (!jsonObject) {
      return unscoredVerdict(renderMeasure, 'parse',
        `evaluator ${String(evalConfig.model ?? 'model')} reply held no JSON object`,
        'Evaluator LLM response could not be parsed');
    }
    const parsed = parseJudgeJson(jsonObject);
    const rawDimensions = parsed.dimensions && typeof parsed.dimensions === 'object' ? parsed.dimensions as Record<string, unknown> : parsed as Record<string, unknown>;
    const dimensionEntries = CREATIVE_JUDGMENT_DIMENSIONS.map(dimension => (
      [dimension, typeof rawDimensions[dimension] === 'number' && Number.isFinite(rawDimensions[dimension]) ? Math.max(0, Math.min(1, rawDimensions[dimension] as number)) : undefined]
    ));
    const hasAllDimensions = dimensionEntries.every(([, value]) => value !== undefined);
    const dimensionScores = hasAllDimensions ? Object.fromEntries(dimensionEntries) as CreativeJudgmentScores : undefined;
    const hasAggregate = typeof parsed.score === 'number' && Number.isFinite(parsed.score);
    if ((!hasAggregate && !dimensionScores) || typeof parsed.confidence !== 'number' || !Number.isFinite(parsed.confidence)) {
      return unscoredVerdict(renderMeasure, 'parse',
        `evaluator ${String(evalConfig.model ?? 'model')} returned JSON without a usable ${hasAggregate || dimensionScores ? 'confidence' : 'score'}`,
        'Evaluator reply was valid JSON but carried no verdict');
    }
    const rawScore = hasAggregate ? Math.max(0, Math.min(1, parsed.score as number)) : 0;
    const score = dimensionScores ? scoreCreativeJudgment(dimensionScores, judgmentProfile) : rawScore;
    const confidence = Math.max(0, Math.min(1, parsed.confidence));
    const rawAdvice = parsed.repairAdvice
      ?? ((typeof parsed.issue === 'string' || typeof parsed.fix === 'string')
        ? { issue: parsed.issue, fix: parsed.fix, constraint: undefined }
        : undefined);
    const advice = rawAdvice && typeof rawAdvice === 'object' && rawAdvice !== null
      ? rawAdvice as { issue?: unknown; fix?: unknown; constraint?: unknown }
      : undefined;
    const repairAdvice = advice
      ? {
          issue: typeof advice.issue === 'string' ? advice.issue : 'The artifact did not meet the brief.',
          fix: typeof advice.fix === 'string' ? advice.fix : 'Revise the code to better match the brief.',
          constraint: typeof advice.constraint === 'string' ? advice.constraint : 'Return a complete, runnable artifact.',
        }
      : undefined;
    return applyRenderMeasurePenalty({
      score,
      confidence,
      failureClass: 'none',
      repairAdvice,
      reasoning: typeof parsed.reasoning === 'string' ? parsed.reasoning : undefined,
      ...(parseBriefDifficulty(parsed.difficulty) !== undefined ? { difficulty: parseBriefDifficulty(parsed.difficulty) } : {}),
      dimensionScores,
      calibrationDigest: dimensionScores ? judgmentProfile.profileDigest : undefined,
    }, renderMeasure);
  } catch (error) {
    Logger.warn('ScoringEngine', `Rendered evidence LLM scoring failed after ${Date.now() - scoreStartedAt}ms:`, error instanceof Error ? error.message : error);
    const message = error instanceof Error ? error.message : String(error);
    if (/timed out after \d+ms/.test(message)) {
      return applyRenderMeasurePenalty({
        score: 0.5,
        confidence: 0,
        failureClass: 'scorer',
        scoreState: 'unscored',
        unscoredReason: `evaluator ${String(evalConfig.model ?? 'model')} timed out after ${scoreTimeoutMs}ms (LIMINAL_RENDERED_SCORE_TIMEOUT_MS)`,
        repairAdvice: {
          issue: `Evaluator ${String(evalConfig.model ?? 'model')} did not answer within ${scoreTimeoutMs}ms`,
          fix: 'Bind a faster evaluator seat (a flash/vision model such as glm-5.3-flash) or raise LIMINAL_RENDERED_SCORE_TIMEOUT_MS',
          constraint: 'Evaluator LLM must complete successfully for rendered-evidence scoring',
        },
      }, renderMeasure);
    }
    return applyRenderMeasurePenalty({
      score: 0.5,
      confidence: 0,
      failureClass: 'scorer',
      scoreState: 'unscored',
      unscoredReason: `evaluator call failed: ${message.slice(0, 200)}`,
      repairAdvice: { issue: 'Evaluator LLM scoring failed during execution', fix: 'Check network connectivity and evaluator credentials, or fall back to legacy evaluation mode', constraint: 'Evaluator LLM must complete successfully for rendered-evidence scoring', },
    }, renderMeasure);
  }
}
export const DECISION_QUALITY_LABELS = Object.freeze(['broken or blank', 'weak', 'competent', 'strong', 'gallery-grade',] as const);
export const DECISION_VALIDITY_THRESHOLD = 0.5;
export const DECISION_PANEL = Object.freeze({ width: 400, height: 300 });
export async function composeDecisionFrames(frames: readonly DecisionImage[]): Promise<DecisionImage> {
  const sharp = (await import('sharp').catch(() => null))?.default;
  if (!sharp) throw new Error('DECISION_FRAMES_UNCOMPOSABLE: sharp is not installed; two frames exceed the decision batch');
  const { width, height } = DECISION_PANEL;
  const panels = await Promise.all(frames.map(async frame => (await sharp(frame.data) .resize({ width, height, fit: 'contain', background: '#000000' }) .png().toBuffer({ resolveWithObject: true })).data));
  const { data } = await sharp({ create: { width: width * panels.length, height, channels: 3, background: '#000000' } }) .composite(panels.map((input, i) => ({ input, left: i * width, top: 0 }))) .png().toBuffer({ resolveWithObject: true });
  return { mimeType: 'image/png', data };
}
export async function scoreRenderedEvidenceWithDecisionModel(
  evidence: RenderEvidence, brief: string, decision: DecisionModelClient, domain?: string,
): Promise<GenerationEvaluation> {
  const gate = await gateRenderedEvidence(evidence, domain);
  if (gate.verdict) return gate.verdict;
  const frames = [evidence.screenshot, evidence.lateScreenshot] .filter((shot): shot is NonNullable<typeof shot> => Boolean(shot))
    .map(shot => ({ mimeType: shot.mimeType, data: Buffer.from(shot.dataBase64, 'base64') }));
  const images: DecisionImage[] = frames.length > 1 ? [await composeDecisionFrames(frames)] : frames;
  const attached = frames.length > 1
    ? `Attached: one image, early frame (left) and late frame (right).`
    : frames.length === 1 ? 'Attached: 1 rendered frame.' : 'No frames were captured.';
  const state = [
    `Domain: ${domain ?? 'unknown'}.`,
    `Brief: ${brief || 'none'}.`,
    attached,
    `Render time: ${evidence.timingMs} ms.${arcNote(evidence)} Runtime errors: ${evidence.errors?.length ?? 0}.`,
  ].join('\n');
  const result = await decision.decide({
    state,
    images,
    questions: {
      coherent: { type: 'noul', instructions: 'Do the frames show a coherent, intentional artwork (not blank, not an error or placeholder screen)?' },
      quality: { type: 'score', instructions: 'Rate the visual craft of the artwork: composition, depth, palette, motion, finish.', criteria: [...DECISION_QUALITY_LABELS] },
    },
  });
  const coherent = result.answers.coherent;
  const quality = result.answers.quality;
  if (coherent?.type !== 'noul' || quality?.type !== 'score') { throw new Error('DECISION_ANSWER_INVALID: decision scorer answers have the wrong types'); }
  const top = DECISION_QUALITY_LABELS.length - 1;
  const reasoning = `decision model ${result.model}: P(coherent)=${coherent.probability.toFixed(3)}, quality=${quality.label} (${quality.score.toFixed(2)}/${top})`;
  if (coherent.probability < DECISION_VALIDITY_THRESHOLD) {
    return applyRenderMeasurePenalty({
      score: 0,
      confidence: 1 - coherent.probability,
      failureClass: 'render',
      reasoning,
      repairAdvice: { issue: 'The decision model judged the rendered frames not to be a coherent artwork', fix: 'Make the artwork visibly render intentional form: no blank canvas, error text or placeholder.', constraint: 'Runtime evidence must show a coherent artwork before quality is scored.', },
    }, gate.renderMeasure);
  }
  return applyRenderMeasurePenalty({ score: Math.min(1, Math.max(0, quality.score / top)), confidence: coherent.probability, failureClass: 'none', reasoning, }, gate.renderMeasure);
}
