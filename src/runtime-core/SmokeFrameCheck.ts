import { analyzeScreenshotBuffer, type PixelVisibilityAnalysis } from '../render/DecodedImageVisibility.js';
import { measureRenderedIntricacy, renderedIntricacyProblem } from '../render/RenderedIntricacy.js';
import type { RenderResult } from '../render/HeadlessRenderer.js';
import { verdictFromMeasure } from '../render/LuminanceVerdict.js';
import type { RenderMeasure } from '../core/types/GenerationEvaluation.js';
const FRAME_DOMAINS: ReadonlySet<string> = new Set(['p5', 'three', 'shader', 'glsl', 'hydra', 'svg', 'html', 'dataviz', 'freeform', 'custom', 'meta', 'ascii', 'kinetic', 'hyperframes', 'textgen', 'nbe', 'cinema',]);
const ANIMATED_DOMAINS: ReadonlySet<string> = new Set(['p5', 'three', 'shader', 'glsl', 'hydra', 'html', 'freeform', 'custom', 'meta', 'kinetic', 'hyperframes', 'nbe', 'cinema',]);
const BLANK_REASON = /transparent|blank or solid/;
function measureFromVisibility(visibility: PixelVisibilityAnalysis): RenderMeasure | undefined {
  if (visibility.sampledPixels === 0 || visibility.reason?.startsWith('decoded image data unavailable')) return undefined;
  return {
    verdict: verdictFromMeasure(visibility),
    meanLuminance: visibility.meanLuminance,
    brightFraction: visibility.brightFraction,
    darkFraction: visibility.darkFraction,
    clippedHighlightFraction: visibility.clippedHighlightFraction,
    clippedBoundsFill: visibility.clippedBoundsFill,
    brightnessStd: visibility.brightnessStd,
  };
}
export async function smokeFrameProblem(domain: string, smoke: Pick<RenderResult, 'screenshot' | 'lateScreenshot'>): Promise<string | null> {
  if (!FRAME_DOMAINS.has(domain)) return null;
  const early = smoke.screenshot?.success && smoke.screenshot.buffer.length > 0 ? smoke.screenshot : undefined;
  const late = smoke.lateScreenshot?.success && smoke.lateScreenshot.buffer.length > 0 ? smoke.lateScreenshot : undefined;
  const target = late ?? early;
  if (!target) return null;
  const analysis = await analyzeScreenshotBuffer(target.buffer);
  if (!analysis.hasVisibleContent && BLANK_REASON.test(analysis.reason ?? '')) {
    return 'your frame is blank: the page ran without errors but drew nothing visible (a single flat colour). Draw visible content from the first frame and keep it drawing.';
  }
  if (ANIMATED_DOMAINS.has(domain) && early && late && early.buffer.equals(late.buffer)) {
    return 'your frame is static: the first frame and the frame a minute later are identical, so nothing animates. Make the piece change over time (drive it from the clock or the frame count) and keep it moving.';
  }
  const primary = early ?? late!;
  const primaryAnalysis = primary === target ? analysis : await analyzeScreenshotBuffer(primary.buffer);
  const measure = measureFromVisibility(primaryAnalysis);
  if (!measure) return null;
  if (early && late) {
    const lateMeasure = measureFromVisibility(analysis);
    if (lateMeasure) {
      if (lateMeasure.verdict !== 'ok' && measure.verdict === 'ok') { lateMeasure.temporalDecay = true; }
      const lumProblem = luminanceProblem(lateMeasure);
      if (lumProblem !== null) return lumProblem;
      if (analysis.width >= 240 && analysis.height >= 240) {
        return renderedIntricacyProblem(domain, await measureRenderedIntricacy(early.buffer, late.buffer));
      }
      return null;
    }
  }
  const lumProblem = luminanceProblem(measure);
  if (lumProblem !== null) return lumProblem;
  if (primaryAnalysis.width >= 240 && primaryAnalysis.height >= 240) {
    return renderedIntricacyProblem(domain, await measureRenderedIntricacy(primary.buffer));
  }
  return null;
}
export function luminanceProblem(measure: RenderMeasure | undefined): string | null {
  if (!measure || measure.verdict === 'ok') return null;
  const decay = measure.temporalDecay ? ' The first frame was fine; the piece decays into this after it starts, so keep the steady state lit.' : '';
  const stats = `mean luminance ${measure.meanLuminance.toFixed(3)}, ${(measure.darkFraction * 100).toFixed(0)}% dark pixels, ${(measure.brightFraction * 100).toFixed(1)}% bright pixels`;
  switch (measure.verdict) {
    case 'too-dark':
      return `your frame is too dark (${stats}): the judge's measurement cuts the score of a frame like this by 40%. Raise subject luminance, add visible focal highlights and lit areas across the frame, and avoid crushed black backgrounds; keep the composition and the idea.${decay}`;
    case 'washout':
      return `your frame is washed out (${stats}): the judge's measurement cuts the score of a frame like this by 40%. Reduce additive brightness and lightening blends, and restore dark anchors and contrast between subject and background.${decay}`;
    case 'highlight-clipped':
      return `your frame has large clipped highlights (${stats}): the judge's measurement cuts the score of a frame like this by 40%. Reduce concentrated additive highlights while keeping the composition, palette and structure.${decay}`;
    case 'low-contrast':
      return `your frame has low contrast (${stats}): the judge's measurement cuts the score of a frame like this by 40%. Separate subject and background values with deeper dark anchors, cleaner midtones, and reserved bright highlights instead of flat muddy midtones.${decay}`;
    default:
      return `your frame measured ${measure.verdict} (${stats}): the judge's measurement cuts the score of a frame like this by 40%. Increase luminance separation between subject and background.${decay}`;
  }
}
const BLENDER_ENVIRONMENT_KINDS: ReadonlySet<string> = new Set(['binary-missing', 'sandbox-unavailable']);
const BLENDER_SCRIPT_KINDS: ReadonlySet<string> = new Set(['script', 'no-output']);
type SmokeErrors = Pick<RenderResult, 'success' | 'errors' | 'pageErrors' | 'failureKind' | 'error'>;
export function smokeEnvironmentFailure(smoke: SmokeErrors): string | null {
  if (smoke.success || !smoke.failureKind || !BLENDER_ENVIRONMENT_KINDS.has(smoke.failureKind)) return null;
  return smoke.error ?? smoke.errors[0] ?? `Blender unavailable (${smoke.failureKind})`;
}
export function smokeRuntimeErrors(smoke: SmokeErrors): string[] {
  if (smoke.success) return [...smoke.errors];
  if (smoke.failureKind && BLENDER_SCRIPT_KINDS.has(smoke.failureKind)) return [...new Set(smoke.errors)];
  const thrown = smoke.pageErrors ?? [];
  if (thrown.length === 0) return [];
  return [...new Set([...thrown, ...smoke.errors])];
}
