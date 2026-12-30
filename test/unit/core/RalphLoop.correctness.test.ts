/**
 * Correctness tests for two RalphLoop honesty fixes:
 *
 *  - D13: the aesthetic penalty must scale with the THRESHOLD GAP. A candidate
 *    further below the threshold must receive a LARGER penalty (smaller factor).
 *    The old code multiplied by the raw aesthetic score, which did not track the
 *    gap honestly.
 *
 *  - D10: the GLSL runtime-output check must accept the GLSL ES 3.0
 *    `out vec4 <name>;` fragment output, not only the legacy gl_FragColor
 *    builtin, so a valid `#version 300 es` shader is judged runtime-valid.
 *
 * Both are tested via the pure, exported helpers so the assertions check real
 * returned values rather than internal call wiring.
 */

import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, it, expect, vi } from 'vitest';
import { RalphLoop, aestheticPenaltyFactor, glslHasRuntimeOutput } from '../../../src/core/RalphLoop.js';
import * as ScoringEngineMod from '../../../src/core/ScoringEngine.js';
import { HeadlessRenderer } from '../../../src/render/HeadlessRenderer.js';
import { SinterFS } from '../../../src/fs/SinterFS.js';
import { generatorRegistry } from '../../../src/generators/GeneratorRegistry.js';

describe('aestheticPenaltyFactor — honest threshold-gap penalty (D13)', () => {
  const THRESHOLD = 0.7;

  it('gives a candidate further below threshold the LARGER penalty', () => {
    // 0.3 is further below 0.7 than 0.6 is, so it must be penalized more (smaller factor).
    const worseFactor = aestheticPenaltyFactor(0.3, THRESHOLD);
    const betterFactor = aestheticPenaltyFactor(0.6, THRESHOLD);
    expect(worseFactor).toBeLessThan(betterFactor);
  });

  it('computes the exact gap-proportional factor', () => {
    // factor = 1 - (threshold - score) / threshold
    // score 0.3, threshold 0.7 -> 1 - 0.4/0.7 = 0.428571...
    expect(aestheticPenaltyFactor(0.3, 0.7)).toBeCloseTo(0.42857, 4);
    // score 0.6, threshold 0.7 -> 1 - 0.1/0.7 = 0.857142...
    expect(aestheticPenaltyFactor(0.6, 0.7)).toBeCloseTo(0.85714, 4);
  });

  it('applies the larger penalty to a base score end-to-end', () => {
    const base = 0.8;
    const penalizedWorse = base * aestheticPenaltyFactor(0.3, THRESHOLD);
    const penalizedBetter = base * aestheticPenaltyFactor(0.6, THRESHOLD);
    // The 0.3-aesthetic candidate ends up with the lower final score.
    expect(penalizedWorse).toBeLessThan(penalizedBetter);
    expect(penalizedWorse).toBeCloseTo(0.34286, 4);
    expect(penalizedBetter).toBeCloseTo(0.68571, 4);
  });

  it('applies no penalty (factor 1) at or above threshold', () => {
    expect(aestheticPenaltyFactor(0.7, 0.7)).toBe(1);
    expect(aestheticPenaltyFactor(0.95, 0.7)).toBe(1);
  });

  it('drives the factor to 0 as the score approaches 0', () => {
    expect(aestheticPenaltyFactor(0, 0.7)).toBe(0);
  });

  it('handles a non-positive threshold by not penalizing', () => {
    expect(aestheticPenaltyFactor(0.1, 0)).toBe(1);
  });
});

describe('glslHasRuntimeOutput — accepts ES 3.0 output marker (D10)', () => {
  it('judges an `out vec4 fragColor` shader runtime-valid', () => {
    const es300Shader = [
      '#version 300 es',
      'precision highp float;',
      'out vec4 fragColor;',
      'void main() {',
      '  fragColor = vec4(1.0, 0.0, 0.0, 1.0);',
      '}',
    ].join('\n');
    expect(glslHasRuntimeOutput(es300Shader)).toBe(true);
  });

  it('still accepts the legacy gl_FragColor shader', () => {
    const legacyShader = 'precision highp float;\nvoid main() { gl_FragColor = vec4(0.2, 0.4, 0.8, 1.0); }';
    expect(glslHasRuntimeOutput(legacyShader)).toBe(true);
  });

  it('rejects a shader with no main() entry point', () => {
    const noMain = 'out vec4 fragColor;\nfloat noise(vec2 p) { return fract(sin(p.x)); }';
    expect(glslHasRuntimeOutput(noMain)).toBe(false);
  });

  it('rejects a shader with main() but no fragment output marker', () => {
    const noOutput = 'void main() {\n  float x = 1.0;\n}';
    expect(glslHasRuntimeOutput(noOutput)).toBe(false);
  });

  it('accepts a precision-qualified output declaration', () => {
    const qualified = 'void main() { color = vec4(1.0); }\nout mediump vec4 color;';
    expect(glslHasRuntimeOutput(qualified)).toBe(true);
  });
});

describe('RalphLoop — candidate error isolation & best-artifact persistence', () => {
  it('persists reported bestCode (not degraded last currentCode) to SinterFS runArtifact', async () => {
    const projectRoot = mkdtempSync(join(tmpdir(), 'ralph-best-artifact-'));
    const galleryDir = mkdtempSync(join(tmpdir(), 'ralph-best-gallery-'));
    const origCwd = process.cwd;
    const origRoot = process.env.SINTER_PROJECT_ROOT;
    const origKey = process.env.OPENAI_API_KEY;
    const codeV1 = 'function setup() { createCanvas(400, 400); noLoop(); } function draw() { background(10); fill(255, 0, 0); circle(200, 200, 80); }';
    const codeV2 = 'function setup() { createCanvas(400, 400); noLoop(); } function draw() { background(200); fill(0, 0, 255); rect(100, 100, 50, 50); }';
    let callNum = 0;
    const renderSpy = vi.spyOn(HeadlessRenderer, 'getInstance').mockReturnValue({
      renderWithEvidence: vi.fn(async () => ({
        success: true,
        screenshot: { success: true, buffer: Buffer.from('a'), width: 400, height: 400 },
        lateScreenshot: { success: true, buffer: Buffer.from('b'), width: 400, height: 400 },
        measurements: { nonBlank: true, uniqueColors: 12 },
      })),
    } as never);
    const scoreSpy = vi.spyOn(ScoringEngineMod, 'scoreRenderedEvidence').mockImplementation(async (_ev, code: string) => ({
      score: code.includes('circle(200, 200, 80)') ? 0.82 : 0.4,
      confidence: 1,
      failureClass: 'none' as const,
      issues: [],
      dimensions: { technical: 0.8, creative: 0.8, novelty: 0.8, aesthetic: 0.8, emergence: 0.8, interestingness: 0.8 },
    }));
    try {
      mkdirSync(join(projectRoot, 'config'), { recursive: true });
      writeFileSync(
        join(projectRoot, 'config', 'liminal.json'),
        JSON.stringify({ llm: { provider: 'lmstudio', baseUrl: 'http://localhost:1234/v1', model: 'test-model' } }),
      );
      process.cwd = () => projectRoot;
      process.env.SINTER_PROJECT_ROOT = projectRoot;
      process.env.OPENAI_API_KEY = 'fake-api-key-for-tests';
      generatorRegistry.clear();
      generatorRegistry.register({
        name: 'p5',
        canHandle: () => 1,
        generate: async () => {
          callNum += 1;
          return { code: callNum === 1 ? codeV1 : codeV2 };
        },
      });
      const result = await RalphLoop.run('draw a bold geometric study', {
        maxIterations: 2,
        targetScore: 0.99,
        numCandidates: 1,
        evalMode: 'auto',
        collabDomain: 'p5',
        galleryDir,
        project: 'best-check',
        useSwarm: false,
        useEntropy: false,
      });
      expect(result.code).toBe(codeV1);
      const fs = SinterFS.open(projectRoot);
      try {
        const eventStore = fs.getProjectStore().getEventStore();
        const runs = eventStore.queryEvents({ type: 'run_record', limit: 10 });
        const finalRun = runs.find((r: { payload: { status?: string; artifacts?: Array<{ kind: string; uri: string; hash?: string }>; metadata?: { finalScore?: number } } }) => r.payload.status !== 'started');
        expect(finalRun).toMatchObject({ payload: { status: 'suspended', metadata: { finalScore: 0.82 } } });
        expect(finalRun!.payload.artifacts).toHaveLength(1);
        const saved = fs.readArtifact(finalRun!.payload.artifacts![0] as never)?.toString('utf-8');
        expect(saved).toBe(codeV1);
      } finally {
        fs.close();
      }
    } finally {
      RalphLoop.reset();
      generatorRegistry.clear();
      scoreSpy.mockRestore();
      renderSpy.mockRestore();
      process.cwd = origCwd;
      if (origRoot !== undefined) process.env.SINTER_PROJECT_ROOT = origRoot;
      else delete process.env.SINTER_PROJECT_ROOT;
      if (origKey !== undefined) process.env.OPENAI_API_KEY = origKey;
      else delete process.env.OPENAI_API_KEY;
      rmSync(projectRoot, { recursive: true, force: true });
      rmSync(galleryDir, { recursive: true, force: true });
    }
  });
});
