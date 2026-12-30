import { HeadlessRenderer, RenderDomain, RenderOptions, RenderResult } from './HeadlessRenderer.js';
import { VisualScorer, VisualScoreResult, VisualScorerOptions } from './VisualScorer.js';
import { AudioScorer, AudioScoreResult, AudioScorerOptions } from './AudioScorer.js';
import { Logger } from '../utils/Logger.js';
export interface PipelineOptions {
  render?: RenderOptions;
  visual?: VisualScorerOptions;
  audio?: AudioScorerOptions;
  scoreVisual?: boolean;
  scoreAudio?: boolean;
  visualWeight?: number;
  audioWeight?: number;
  timeout?: number;
}
export interface PipelineResult {
  success: boolean;
  score: number;
  visual?: VisualScoreResult;
  audio?: AudioScoreResult;
  render?: RenderResult;
  domain: RenderDomain;
  error?: string;
  warnings?: string[];
  duration: number;
}
export interface ScoreBlendOptions { baseScore: number; renderScore: number; renderWeight?: number; mode?: 'linear' | 'adaptive'; }
const DEFAULT_PIPELINE_OPTIONS: Required<PipelineOptions> = { render: {}, visual: {}, audio: {}, scoreVisual: true, scoreAudio: true, visualWeight: 0.5, audioWeight: 0.5, timeout: 60000, };
export class RenderAndScorePipeline {
  private renderer: HeadlessRenderer;
  private visualScorer: VisualScorer;
  private audioScorer: AudioScorer;
  private options: Required<PipelineOptions>;
  constructor(options: PipelineOptions = {}) {
    this.options = { ...DEFAULT_PIPELINE_OPTIONS, ...options };
    this.renderer = HeadlessRenderer.getInstance();
    this.visualScorer = new VisualScorer(this.options.visual);
    this.audioScorer = new AudioScorer(this.options.audio);
  }
  async process(code: string, domainHint?: RenderDomain): Promise<PipelineResult> {
    const startTime = Date.now();
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), this.options.timeout);
    const deadline = new Promise<never>((_, reject) => {
      controller.signal.addEventListener('abort', () => reject(new Error(
        `PIPELINE_TIMEOUT: render and score exceeded ${this.options.timeout} ms`)), { once: true });
    });
    deadline.catch(() => undefined);
    try {
      const domain = domainHint || HeadlessRenderer.detectDomain(code);
      const shouldScoreVisual = this.options.scoreVisual && this.isVisualDomain(domain);
      const shouldScoreAudio = this.options.scoreAudio && this.isAudioDomain(domain);
      Logger.info('RenderAndScorePipeline', `Processing ${domain} code (visual: ${shouldScoreVisual}, audio: ${shouldScoreAudio})`);
      const renderResult = await Promise.race([this.renderer.render(code, {
        ...this.options.render,
        ...(shouldScoreAudio && this.options.render?.audioCaptureMs === undefined ? { audioCaptureMs: 4500 } : {}),
        hardDeadlineMs: Math.min(this.options.render?.hardDeadlineMs || this.options.timeout, this.options.timeout),
        domain: !domainHint && domain === 'blender' ? 'unknown' : domain,
      }), deadline]);
      if (!renderResult.success) { return { success: false, score: 0, domain, error: renderResult.error || 'Render failed', duration: Date.now() - startTime, }; }
      const warnings = [...renderResult.errors];
      const scoringFailures: string[] = [];
      let visualScore: VisualScoreResult | undefined;
      if (shouldScoreVisual && renderResult.screenshot?.success) {
        try {
          visualScore = await Promise.race([this.visualScorer.score(renderResult.screenshot.buffer), deadline]);
          if (visualScore.warnings?.length) { warnings.push(...visualScore.warnings); }
          if (visualScore.failed) { scoringFailures.push(visualScore.warnings?.join('; ') || 'visual scorer crashed'); }
        } catch (error) {
          if (controller.signal.aborted) throw error;
          Logger.warn('RenderAndScorePipeline', 'Visual scoring failed:', error);
          const message = `Visual scoring failed: ${error instanceof Error ? error.message : 'unknown error'}`;
          warnings.push(message);
          scoringFailures.push(message);
        }
      } else if (shouldScoreVisual) {
        const message = `Visual scoring skipped: ${renderResult.screenshot?.error || 'screenshot unavailable'}`;
        warnings.push(message);
        scoringFailures.push(message);
      }
      let audioScore: AudioScoreResult | undefined;
      if (shouldScoreAudio && renderResult.audio?.success) {
        try {
          audioScore = this.audioScorer.score(renderResult.audio.samples, renderResult.audio.sampleRate);
          if (audioScore.warnings?.length) { warnings.push(...audioScore.warnings); }
          if (audioScore.failed) { scoringFailures.push(audioScore.warnings?.join('; ') || 'audio scorer crashed'); }
        } catch (error) {
          Logger.warn('RenderAndScorePipeline', 'Audio scoring failed:', error);
          const message = `Audio scoring failed: ${error instanceof Error ? error.message : 'unknown error'}`;
          warnings.push(message);
          scoringFailures.push(message);
        }
      } else if (shouldScoreAudio) {
        const message = `Audio scoring skipped: ${renderResult.audio?.error || 'audio capture unavailable'}`;
        warnings.push(message);
        scoringFailures.push(message);
      }
      const duration = Date.now() - startTime;
      if (scoringFailures.length > 0) {
        Logger.warn('RenderAndScorePipeline', `Scoring produced no usable result: ${scoringFailures.join(' | ')}`);
        return {
          success: false,
          score: 0,
          visual: visualScore,
          audio: audioScore,
          render: renderResult,
          domain,
          error: `SCORING_FAILED: ${scoringFailures.join(' | ')}`,
          warnings: warnings.length > 0 ? warnings : undefined,
          duration,
        };
      }
      const score = this.calculateCombinedScore(visualScore, audioScore, shouldScoreVisual, shouldScoreAudio);
      Logger.info('RenderAndScorePipeline', `Completed in ${duration}ms with score ${score.toFixed(3)}`);
      return { success: true, score, visual: visualScore, audio: audioScore, render: renderResult, domain, warnings: warnings.length > 0 ? warnings : undefined, duration, };
    } catch (error) {
      const duration = Date.now() - startTime;
      Logger.error('RenderAndScorePipeline', 'Pipeline failed:', error);
      return { success: false, score: 0, domain: domainHint || 'unknown', error: error instanceof Error ? error.message : 'Pipeline failed', duration, };
    } finally {
      clearTimeout(timeout);
    }
  }
  private isVisualDomain(domain: RenderDomain): boolean {
    return ['p5', 'three', 'glsl', 'hydra', 'svg', 'html', 'dataviz', 'freeform', 'custom', 'ascii', 'kinetic', 'blender', 'nbe', 'textgen', 'hyperframes', 'revideo'].includes(domain);
  }
  private isAudioDomain(domain: RenderDomain): boolean { return ['tone', 'strudel'].includes(domain); }
  private calculateCombinedScore(
    visualScore?: VisualScoreResult, audioScore?: AudioScoreResult, hasVisual: boolean = true, hasAudio: boolean = true
  ): number {
    if (!hasVisual && !hasAudio) { return 0.5; }
    if (hasVisual && !hasAudio) { return visualScore?.score ?? 0; }
    if (!hasVisual && hasAudio) { return audioScore?.score ?? 0; }
    const visual = visualScore?.score ?? 0;
    const audio = audioScore?.score ?? 0;
    const totalWeight = this.options.visualWeight + this.options.audioWeight;
    if (totalWeight === 0) return 0;
    return (visual * this.options.visualWeight + audio * this.options.audioWeight) / totalWeight;
  }
  static blendScores(options: ScoreBlendOptions): number {
    const { baseScore, renderScore, renderWeight = 0.5, mode = 'linear' } = options;
    if (mode === 'linear') { return baseScore * (1 - renderWeight) + renderScore * renderWeight; }
    const adaptiveWeight = renderWeight * (0.5 + baseScore * 0.5);
    return baseScore * (1 - adaptiveWeight) + renderScore * adaptiveWeight;
  }
  async processBatch(codes: string[], domainHint?: RenderDomain): Promise<{ bestIndex: number; bestResult: PipelineResult; allResults: PipelineResult[]; }> {
    const results: PipelineResult[] = [];
    for (const code of codes) {
      const result = await this.process(code, domainHint);
      results.push(result);
    }
    let bestIndex = 0;
    let bestScore = results[0]?.score ?? 0;
    let bestWarningCount = results[0]?.warnings?.length ?? 0;
    for (let i = 1; i < results.length; i++) {
      const candidateScore = results[i].score;
      const candidateWarningCount = results[i].warnings?.length ?? 0;
      if (
        candidateScore > bestScore || (candidateScore === bestScore && candidateWarningCount < bestWarningCount)
      ) {
        bestScore = candidateScore;
        bestWarningCount = candidateWarningCount;
        bestIndex = i;
      }
    }
    return { bestIndex, bestResult: results[bestIndex], allResults: results, };
  }
  async close(): Promise<void> { await this.renderer.close(); }
  isReady(): boolean { return this.renderer.isInitialized(); }
}
export default RenderAndScorePipeline;
