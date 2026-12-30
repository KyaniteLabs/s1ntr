import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { JUDGE_PASSING_THRESHOLD, meetsQualityFloor } from '../../../src/aesthetic/qualityFloor.js';
import { applyRenderMeasurePenalty } from '../../../src/core/renderedEvidenceScoring.js';
import { decodeImagePixels } from '../../../src/render/DecodedImageVisibility.js';
import { measureValueStructure, OVERMIXED_SCORE_CAP } from '../../../src/render/ValueStructure.js';
import {
  RenderedAdmissionAuthority,
  type BoundRenderedEvidence,
  type EvaluatorResult,
} from '../../../src/runtime-core/LiminalCommandService.js';

const cleanEvidence: BoundRenderedEvidence = {
  status: 'rendered',
  rendererIdentity: 'renderer',
  earlyFrameDigest: 'a',
  lateFrameDigest: 'b',
  runtimeErrors: [],
  audio: { relevant: false } as BoundRenderedEvidence['audio'],
  evidenceDigest: 'd',
};

const decide = (evaluation: EvaluatorResult) => new RenderedAdmissionAuthority().decide({
  mode: 'strict-browser',
  evidence: cleanEvidence,
  evaluation,
  expectedRenderer: 'renderer',
  expectedEvaluator: 'judge',
  renderAuthorization: 'test-fake',
});

describe('mud-camo admission and quality floor (#1777)', () => {
  it('caps a real mud-camo poster below the admission floor and rejects it with below-quality-floor', async () => {
    const pixels = await decodeImagePixels(readFileSync(new URL('../../fixtures/mud-camo/down0.png', import.meta.url)));
    const valueStructure = measureValueStructure(pixels);
    expect(valueStructure?.overmixed).toBe(true);
    expect(valueStructure?.muddyFrame).toBe(true);

    const capped = applyRenderMeasurePenalty(
      { score: 0.78, confidence: 0.9, failureClass: 'none', reasoning: 'Looks organic' },
      { verdict: 'ok', meanLuminance: 0.25, brightFraction: 0.0, darkFraction: 0.4, brightnessStd: 0.08, valueStructure },
    );
    expect(capped.score).toBe(OVERMIXED_SCORE_CAP);

    const admission = decide({
      score: capped.score,
      degraded: false,
      identityValid: true,
      evaluatorIdentity: 'judge',
      evidenceDigest: 'd',
    });
    expect(admission.admissionEligible).toBe(false);
    expect(admission.rejectionReasons).toEqual(['below-quality-floor']);
  });

  it('caps a non-olive muddyFrame below the admission floor and rejects it with below-quality-floor', async () => {
    const pixels = await decodeImagePixels(
      readFileSync(new URL('../../fixtures/overrides/hydra-feedback-high-r2-r1.late.png', import.meta.url)),
    );
    const valueStructure = measureValueStructure(pixels);
    expect(valueStructure?.overmixed).toBe(false);
    expect(valueStructure?.muddyFrame).toBe(true);

    const capped = applyRenderMeasurePenalty(
      { score: 0.78, confidence: 0.9, failureClass: 'none', reasoning: 'Soft hazy wash' },
      { verdict: 'ok', meanLuminance: 0.3, brightFraction: 0.0, darkFraction: 0.1, brightnessStd: 0.05, valueStructure },
    );
    expect(capped.score).toBe(OVERMIXED_SCORE_CAP);

    const admission = decide({
      score: capped.score,
      degraded: false,
      identityValid: true,
      evaluatorIdentity: 'judge',
      evidenceDigest: 'd',
    });
    expect(admission.admissionEligible).toBe(false);
    expect(admission.rejectionReasons).toEqual(['below-quality-floor']);
  });

  it('keeps a clean thumbed-up frame uncapped and eligible for admission', async () => {
    const pixels = await decodeImagePixels(readFileSync(new URL('../../fixtures/mud-camo/up0.png', import.meta.url)));
    const valueStructure = measureValueStructure(pixels);
    expect(valueStructure?.muddyFrame).toBe(false);

    const scored = applyRenderMeasurePenalty(
      { score: 0.78, confidence: 0.9, failureClass: 'none', reasoning: 'Crisp light' },
      { verdict: 'ok', meanLuminance: 0.55, brightFraction: 0.2, darkFraction: 0.1, brightnessStd: 0.22, valueStructure },
    );
    expect(scored.score).toBe(0.78);

    const admission = decide({
      score: scored.score,
      degraded: false,
      identityValid: true,
      evaluatorIdentity: 'judge',
      evidenceDigest: 'd',
    });
    expect(admission.admissionEligible).toBe(true);
    expect(admission.rejectionReasons).toEqual([]);
  });

  it('rejects a 0.50 score against the 0.60 judge passing floor and surfaces degraded errors cleanly', () => {
    expect(meetsQualityFloor(0.5, JUDGE_PASSING_THRESHOLD)).toBe(false);
    expect(meetsQualityFloor(0.6, JUDGE_PASSING_THRESHOLD)).toBe(true);
    expect(meetsQualityFloor(Number.NaN, JUDGE_PASSING_THRESHOLD)).toBe(false);
    expect(decide({
      score: 0.5,
      degraded: true,
      identityValid: true,
      evaluatorIdentity: 'judge',
      evidenceDigest: 'd',
    }).rejectionReasons).toEqual(['evaluation-degraded']);
  });
});
