import { describe, it, expect } from 'vitest';
import {
  ALL_FAILURE_LOCI,
  ALL_RECOVERY_TIERS,
  detectQuantCollapse,
  detectDegenerateJudgeOutput,
  classifyFailure,
  shouldBenchLane,
  LaneHealthTracker,
} from '../../../src/telemetry/FailureTaxonomy.js';

describe('FailureTaxonomy (8-Locus × 5-Tier MECE)', () => {
  it('exposes exactly 8 loci and 5 tiers', () => {
    expect(ALL_FAILURE_LOCI).toHaveLength(8);
    expect(ALL_RECOVERY_TIERS).toHaveLength(5);
  });

  it('detects Qwen4-IQ2XXS tag repetition loops and invented namespaces (F2a)', () => {
    const sample = `<svg xmlns="http://www.chf1" width="1024" height="1024" version="1.1">\n${'<polygon>\n'.repeat(20)}</svg>`;
    const report = detectQuantCollapse(sample, 'svg');
    expect(report.collapsed).toBe(true);
    expect(report.signals).toContain('invented_namespace');
    expect(report.signals).toContain('tag_repetition_loop');
  });

  it('detects attribute repetition loops from Wave-1 turn-008', () => {
    const sample = '<html lang="html5"="html5" dir="html5" lang="html5" dir="html5" lang="html5">';
    const report = detectQuantCollapse(sample, 'glsl');
    expect(report.collapsed).toBe(true);
    expect(report.signals).toContain('attribute_repetition_loop');
  });

  it('detects invented DOM/Canvas APIs from Wave-1 turn-006', () => {
    const sample = 'include(gfx); const c = gfx.createCanvas(512,512); const ctx = c.getContext("canvas2d"); ctx.endCircle();';
    const report = detectQuantCollapse(sample, 'canvas2d');
    expect(report.collapsed).toBe(true);
    expect(report.signals).toContain('invented_dom_api');
  });

  it('detects placeholder SVG stub bodies and 1D path collapse', () => {
    expect(detectQuantCollapse('<svg viewBox="0 0 100 100">...</svg>', 'svg').signals).toContain('placeholder_stub_body');
    const flatPath = '<svg><path d="M 10 50 L 20 50 L 30 50 L 40 50 L 50 50 L 60 50 L 70 50"/></svg>';
    expect(detectQuantCollapse(flatPath, 'svg').signals).toContain('coord_1d_collapse');
  });

  it('detects unclosed <canvas> swallowing <script> (F2b) without collapsing healthy code', () => {
    const bad = '<!DOCTYPE html><html><body><canvas id="c" width="512" height="512"><script>var ctx = 1;</script></body></html>';
    const report = detectQuantCollapse(bad, 'canvas2d');
    expect(report.signals).toContain('unclosed_canvas_before_script');
    expect(report.collapsed).toBe(false);

    const good = '<!DOCTYPE html><html><body><canvas id="c" width="512" height="512"></canvas><script>const ctx = c.getContext("2d");</script></body></html>';
    expect(detectQuantCollapse(good, 'canvas2d').signals).toEqual([]);
  });

  it('detects rubber-stamped all-zero judge vectors and placeholder echoes (F1b/F1c)', () => {
    expect(detectDegenerateJudgeOutput({ judgeAxes: { D: 0, A: 0, R: 0, N: 0, S: 0, C: 0, V: 0, B: 0 } }).collapsed).toBe(true);
    expect(detectDegenerateJudgeOutput({ judgeAxes: { D: 0, A: 0, R: 0, N: 0, S: 0, C: 0, V: 0, B: 0 }, physicsOk: false, activeRatio: 0 }).collapsed).toBe(false);
    expect(detectDegenerateJudgeOutput({ judgeAxes: { D: 0, A: 0, R: 0, N: 0, S: 0, C: 0, V: 0, B: 0 }, activeRatio: 0.0011 }).collapsed).toBe(false);
    expect(detectDegenerateJudgeOutput({ judgeDirectives: ['edit 1', 'edit 2'], judgeRationale: 'short' }).collapsed).toBe(true);
    expect(detectDegenerateJudgeOutput({ judgeAxes: { D: 7, A: 6, R: 8, N: 5 }, judgeDirectives: ['Thicken outer contour'], judgeRationale: 'Crisp kiln silhouette.' }).collapsed).toBe(false);
  });

  it('classifies thinking starvation, invalid judge JSON, infra quotas, and physics errors', () => {
    const starved = classifyFailure({
      stage: 'judge',
      finishReason: 'length',
      hasReasoningContent: true,
      contentLength: 0,
      rawOutput: '',
    });
    expect(starved.locus).toBe('wire_protocol_budget');
    expect(starved.tier).toBe('T3_judge_recalibration');
    expect(starved.code).toBe('thinking_starvation');
    expect(starved.retryable).toBe(true);

    const truncatedPartial = classifyFailure({
      stage: 'generate',
      finishReason: 'length',
      hasReasoningContent: false,
      contentLength: 120,
      rawOutput: '<!doctype html><html><body>partial',
    });
    expect(truncatedPartial.locus).toBe('wire_protocol_budget');
    expect(truncatedPartial.tier).toBe('T2_bounded_ralph_reheal');
    expect(truncatedPartial.code).toBe('output_truncated');
    expect(truncatedPartial.retryable).toBe(true);

    const truncatedEmpty = classifyFailure({
      stage: 'generate',
      finishReason: 'length',
      hasReasoningContent: false,
      contentLength: 0,
      rawOutput: '',
    });
    expect(truncatedEmpty.locus).toBe('wire_protocol_budget');
    expect(truncatedEmpty.tier).toBe('T2_bounded_ralph_reheal');
    expect(truncatedEmpty.code).toBe('output_truncated');
    expect(truncatedEmpty.retryable).toBe(true);

    const quota = classifyFailure({ httpStatus: 429, error: 'Rate limited' });
    expect(quota.locus).toBe('operator_infra_quota');
    expect(quota.tier).toBe('T4_lane_quarantine');

    const physics = classifyFailure({
      domain: 'glsl',
      pageErrors: ["Failed to execute 'arc' on 'CanvasRenderingContext2D': The radius provided (-45) is negative."],
    });
    expect(physics.locus).toBe('domain_physics_render');
    expect(physics.tier).toBe('T2_bounded_ralph_reheal');

    const invalidJson = classifyFailure({ stage: 'judge', error: 'Invalid judge JSON from cascade-3-30b-a3b' });
    expect(invalidJson.locus).toBe('evaluator_judge');
    expect(invalidJson.tier).toBe('T1_deterministic_format_strip');

    const truncatedJudgeJson = classifyFailure({
      stage: 'judge',
      finishReason: 'length',
      contentLength: 48,
      rawOutput: '{"DARN":{"D":7',
      error: 'Invalid judge JSON from cascade-3-30b-a3b',
    });
    expect(truncatedJudgeJson.locus).toBe('evaluator_judge');
    expect(truncatedJudgeJson.tier).toBe('T3_judge_recalibration');
    expect(truncatedJudgeJson.code).toBe('invalid_judge_json');
    expect(truncatedJudgeJson.retryable).toBe(true);
  });

  it('quarantines a lane after 2 quant collapses or 3 consecutive T4/T5 failures', () => {
    const tracker = new LaneHealthTracker();
    const collapse = classifyFailure({ rawOutput: '<svg xmlns="http://www.chf1"><circle/></svg>', domain: 'svg' });
    expect(tracker.record({ lane: 'qwen4-iq2xxs', ok: false, classification: collapse }).bench).toBe(false);
    const second = tracker.record({ lane: 'qwen4-iq2xxs', ok: false, classification: collapse });
    expect(second.bench).toBe(true);
    expect(tracker.isQuarantined('qwen4-iq2xxs')).toBe(true);

    expect(tracker.record({ lane: 'cascade-3', ok: true }).bench).toBe(false);
    expect(tracker.isQuarantined('cascade-3')).toBe(false);

    const matrix = tracker.matrix();
    expect(matrix.model_weights_quant.T4_lane_quarantine).toBe(2);

    const streak = shouldBenchLane('flaky', [
      { lane: 'flaky', ok: false, classification: { locus: 'operator_infra_quota', tier: 'T4_lane_quarantine', code: 'x', reason: 'x', retryable: true } },
      { lane: 'flaky', ok: false, classification: { locus: 'operator_infra_quota', tier: 'T4_lane_quarantine', code: 'x', reason: 'x', retryable: true } },
      { lane: 'flaky', ok: false, classification: { locus: 'sinter_harness_core', tier: 'T5_unrecoverable_halt', code: 'x', reason: 'x', retryable: false } },
    ]);
    expect(streak.bench).toBe(true);
  });
});
