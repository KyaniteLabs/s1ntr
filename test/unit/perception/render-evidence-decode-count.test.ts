import sharp from 'sharp';
import { describe, expect, it, vi } from 'vitest';

import type { RenderEvidence } from '../../../src/core/types/GenerationEvaluation.js';

// A-03: each frame of a render is decoded once per pass. The visibility analysis, the frame
// diagnostics and the glitch liveness share that decode instead of decoding the PNG again.

const decodes = vi.hoisted(() => ({ count: 0 }));

vi.mock('../../../src/render/DecodedImageVisibility.js', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../../src/render/DecodedImageVisibility.js')>();
  return {
    ...actual,
    // One decodeScreenshotFrame/analyzeScreenshotBuffer call is one PNG decode; nothing else on these paths decodes.
    decodeScreenshotFrame: vi.fn((dataBase64: string) => {
      decodes.count += 1;
      return actual.decodeScreenshotFrame(dataBase64);
    }),
    analyzeScreenshotBuffer: vi.fn((buffer: Buffer) => {
      decodes.count += 1;
      return actual.analyzeScreenshotBuffer(buffer);
    }),
  };
});

import { evaluateRenderEvidencePerception, measureRenderEvidence } from '../../../src/perception/RenderEvidencePerception.js';
import { smokeFrameProblem } from '../../../src/runtime-core/SmokeFrameCheck.js';

async function png(shift: number) {
  const width = 8;
  const height = 8;
  const data = Buffer.alloc(width * height * 4);
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const idx = (y * width + x) * 4;
      data[idx] = (x * 32 + shift) % 256;
      data[idx + 1] = (y * 32 + shift) % 256;
      data[idx + 2] = ((x + y) * 16 + shift) % 256;
      data[idx + 3] = 255;
    }
  }
  const buffer = await sharp(data, { raw: { width, height, channels: 4 } }).png().toBuffer();
  return { buffer, base64: buffer.toString('base64'), width, height };
}

describe('render frame decode count', () => {
  it('decodes the early and the late frame once across the measure and the perception pass', async () => {
    const early = await png(0);
    const late = await png(40);
    const evidence: RenderEvidence = {
      timingMs: 0,
      infraUnavailable: false,
      candidateFailure: false,
      screenshot: { mimeType: 'image/png', dataBase64: early.base64, width: 8, height: 8 },
      lateScreenshot: { mimeType: 'image/png', dataBase64: late.base64, width: 8, height: 8 },
    };
    const before = decodes.count;

    const measure = await measureRenderEvidence(evidence);
    await evaluateRenderEvidencePerception(evidence, 'p5');

    expect(measure?.brightnessStd).toBeGreaterThan(0);
    expect(decodes.count - before).toBe(2);
  });

  it('decodes each smoke frame once for the blank check and the judge measure', async () => {
    const early = await png(0);
    const late = await png(40);
    const before = decodes.count;

    const problem = await smokeFrameProblem('p5', {
      screenshot: { buffer: early.buffer, width: 8, height: 8, success: true },
      lateScreenshot: { buffer: late.buffer, width: 8, height: 8, success: true },
    });

    expect(problem).toBeNull();
    expect(decodes.count - before).toBe(2);
  });
});
