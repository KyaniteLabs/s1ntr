import type { RenderEvidence, RenderMeasure } from '../core/types/GenerationEvaluation.js';
import { evaluateAudioPerception, evaluateTextPerception, evaluateVideoPerception, evaluateVisualPerception, } from './HumanPerceptionGuardrails.js';
import type { PerceptionCheckResult } from './types.js';
import { analyzeDecodedScreenshot, decodeScreenshotFrame, type DecodedImagePixels, type PixelVisibilityAnalysis, } from '../render/DecodedImageVisibility.js';
import { measureValueStructure } from '../render/ValueStructure.js';
import { measureGlitchLiveness } from '../render/GlitchLiveness.js';
import { measureFrameCoverage } from '../render/FrameCoverage.js';
import { NEAR_FLAT_MAX_STD, verdictFromMeasure } from '../render/LuminanceVerdict.js';
interface DecodedFrame { dataBase64: string; decoded: Promise<DecodedImagePixels>; }
const earlyFrames = new WeakMap<RenderEvidence, DecodedFrame>();
const lateFrames = new WeakMap<RenderEvidence, DecodedFrame>();
function decodedFrame(cache: WeakMap<RenderEvidence, DecodedFrame>, evidence: RenderEvidence, dataBase64: string): Promise<DecodedImagePixels> {
  const cached = cache.get(evidence);
  if (cached?.dataBase64 === dataBase64) return cached.decoded;
  const decoded = decodeScreenshotFrame(dataBase64);
  decoded.catch(() => undefined);
  cache.set(evidence, { dataBase64, decoded });
  return decoded;
}
function analyzeEarlyScreenshot(evidence: RenderEvidence): Promise<PixelVisibilityAnalysis> {
  const dataBase64 = evidence.screenshot?.dataBase64 ?? '';
  return analyzeDecodedScreenshot(decodedFrame(earlyFrames, evidence, dataBase64), dataBase64);
}
function analyzeLateScreenshot(evidence: RenderEvidence): Promise<PixelVisibilityAnalysis> {
  const dataBase64 = evidence.lateScreenshot?.dataBase64 ?? '';
  return analyzeDecodedScreenshot(decodedFrame(lateFrames, evidence, dataBase64), dataBase64);
}
export function analyzeScreenshotFrame(evidence: RenderEvidence, frame: 'early' | 'late'): Promise<PixelVisibilityAnalysis> { return frame === 'late' ? analyzeLateScreenshot(evidence) : analyzeEarlyScreenshot(evidence); }
function isAudioDomain(domain: string): boolean {
  return /audio|music|tone|strudel/i.test(domain);
}
function isVideoDomain(domain: string): boolean {
  return /video|revideo|hyperframes|cinematic/i.test(domain);
}
function isTextDomain(domain: string): boolean {
  return /text|ascii|caption|creative-writing/i.test(domain);
}
function cacheRenderMeasure(evidence: RenderEvidence, measure: RenderMeasure): RenderMeasure {
  evidence.renderMeasure = measure;
  return measure;
}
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
export async function measureRenderEvidence(evidence: RenderEvidence): Promise<RenderMeasure | undefined> {
  if (evidence.renderMeasure) return evidence.renderMeasure;
  if (!evidence.screenshot || (evidence.screenshot.width ?? 0) <= 0 || (evidence.screenshot.height ?? 0) <= 0) { return undefined; }
  const earlyBase64 = evidence.screenshot.dataBase64;
  const visibility = await analyzeEarlyScreenshot(evidence);
  const measure = measureFromVisibility(visibility);
  if (!measure) return undefined;
  if (evidence.lateScreenshot && (evidence.lateScreenshot.width ?? 0) > 0 && (evidence.lateScreenshot.height ?? 0) > 0) {
    const lateDecoded = decodedFrame(lateFrames, evidence, evidence.lateScreenshot.dataBase64);
    const lateMeasure = measureFromVisibility(await analyzeDecodedScreenshot(lateDecoded, evidence.lateScreenshot.dataBase64));
    if (lateMeasure) {
      if (lateMeasure.verdict !== 'ok' && measure.verdict === 'ok') { lateMeasure.temporalDecay = true; }
      return cacheRenderMeasure(evidence, await withGlitchLiveness(await withFrameDiagnostics(lateMeasure, lateDecoded), decodedFrame(earlyFrames, evidence, earlyBase64), lateDecoded,));
    }
  }
  return cacheRenderMeasure(evidence, await withFrameDiagnostics(measure, decodedFrame(earlyFrames, evidence, earlyBase64)));
}
async function withFrameDiagnostics(measure: RenderMeasure, decoded: Promise<DecodedImagePixels>): Promise<RenderMeasure> {
  try {
    const pixels = await decoded;
    return withFrameCoverage(withValueStructure(measure, pixels), pixels);
  } catch { return measure; }
}
function withValueStructure(measure: RenderMeasure, decoded: DecodedImagePixels): RenderMeasure {
  const valueStructure = measureValueStructure(decoded);
  return valueStructure ? { ...measure, valueStructure } : measure;
}
function withFrameCoverage(measure: RenderMeasure, decoded: DecodedImagePixels): RenderMeasure {
  const frameCoverage = measureFrameCoverage(decoded);
  return frameCoverage ? { ...measure, frameCoverage } : measure;
}
async function withGlitchLiveness(
  measure: RenderMeasure, early: Promise<DecodedImagePixels>, late: Promise<DecodedImagePixels>,
): Promise<RenderMeasure> {
  try {
    const glitchLiveness = measureGlitchLiveness(await early, await late);
    return glitchLiveness ? { ...measure, glitchLiveness } : measure;
  } catch { return measure; }
}
async function hasVisibleScreenshot(evidence: RenderEvidence): Promise<boolean> {
  if (!evidence.screenshot || (evidence.screenshot.width ?? 0) <= 0 || (evidence.screenshot.height ?? 0) <= 0) { return false; }
  const visibility = await analyzeEarlyScreenshot(evidence);
  const measure = measureFromVisibility(visibility);
  if (measure && !evidence.renderMeasure) cacheRenderMeasure(evidence, measure);
  const late = evidence.lateScreenshot;
  if (late && (late.width ?? 0) > 0 && (late.height ?? 0) > 0) {
    try {
      return (await analyzeLateScreenshot(evidence)).hasVisibleContent;
    } catch { return false; }
  }
  return visibility.hasVisibleContent;
}
export async function evaluateRenderEvidencePerception(
  evidence: RenderEvidence, domain: string,
): Promise<PerceptionCheckResult> {
  if (isAudioDomain(domain)) {
    return evaluateAudioPerception({ kind: 'audio', isSilent: evidence.audio ? !evidence.audio.success || (evidence.audio.rmsAmplitude ?? 0) === 0 : true, peakAmplitude: evidence.audio?.peakAmplitude, });
  }
  if (isVideoDomain(domain)) {
    return evaluateVideoPerception({ kind: 'video', hasVisibleFrames: await hasVisibleScreenshot(evidence), fps: evidence.video?.fps, durationSeconds: evidence.video?.durationSeconds, });
  }
  if (isTextDomain(domain)) {
    const text = evaluateTextPerception({ kind: 'text' });
    if (await hasVisibleScreenshot(evidence)) return text;
    return {
      ...text,
      passed: false,
      issues: [...text.issues, { id: 'text.no-visible-render', message: 'Text output should render visible content; the captured frame is blank or missing.', severity: 'error', domain: 'text', metric: 'hasVisibleContent', value: false, }],
    };
  }
  const measure = await measureRenderEvidence(evidence);
  const visual = evaluateVisualPerception({ kind: 'visual', hasVisibleContent: await hasVisibleScreenshot(evidence), });
  const issues = [...visual.issues];
  if (measure?.verdict === 'highlight-clipped') {
    issues.push({
      id: 'visual.highlight-clipped',
      message: 'Concentrated clipped highlights erase visible structure in a darker frame.',
      severity: 'error',
      domain: 'visual',
      metric: 'clippedHighlightFraction',
      value: measure.clippedHighlightFraction ?? 0,
    });
  }
  if (measure?.verdict === 'too-dark' && !issues.some(issue => issue.id === 'visual.no-visible-content')) {
    issues.push({
      id: 'visual.too-dark',
      message: 'Rendered frame is near-black / too dark to perceive visible structure.',
      severity: 'error',
      domain: 'visual',
      metric: 'meanLuminance',
      value: measure.meanLuminance,
    });
  }
  const hasScreenshot = Boolean(evidence.screenshot || evidence.lateScreenshot);
  if (
    hasScreenshot && measure?.brightnessStd !== undefined && Number.isFinite(measure.brightnessStd) && measure.brightnessStd < NEAR_FLAT_MAX_STD
    && !issues.some(issue => issue.id === 'visual.no-visible-content' || issue.id === 'visual.too-dark')
  ) {
    issues.push({
      id: 'visual.near-flat',
      message: `Rendered frame is blank or near-flat (brightnessStd=${measure.brightnessStd.toFixed(2)} < ${NEAR_FLAT_MAX_STD}).`,
      severity: 'error',
      domain: 'visual',
      metric: 'brightnessStd',
      value: measure.brightnessStd,
    });
  }
  if (issues.length === visual.issues.length) return visual;
  return { ...visual, passed: false, issues, };
}
