import { describe, expect, it, vi } from 'vitest';
import sharp from 'sharp';
import { createLiminalProductionEffects } from
  '../../../src/runtime-core/LiminalProductionEffects.js';

vi.mock('../../../src/generators/DomainTeaching.js', () => ({
  buildDomainTeaching: () => 'TEACHING_MARKER',
}));

let scoredEvidence: Record<string, unknown> | undefined;
vi.mock('../../../src/core/ScoringEngine.js', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  scoreRenderedEvidence: async (evidence: Record<string, unknown>) => {
    scoredEvidence = evidence;
    return { score: 0.8, confidence: 0.9, failureClass: 'none' };
  },
}));

async function scoredEvidenceFor(containment: Record<string, unknown>): Promise<Record<string, unknown> | undefined> {
  const frame = await sharp({ create: { width: 800, height: 600, channels: 4,
    background: { r: 200, g: 190, b: 170, alpha: 1 } } })
    .composite([{ input: await sharp({ create: { width: 300, height: 200, channels: 4,
      background: { r: 217, g: 74, b: 61, alpha: 1 } } }).png().toBuffer(), top: 200, left: 250 }])
    .png().toBuffer();
  const effects = createLiminalProductionEffects({
    generator: {} as never,
    evaluator: { getConfig: () => ({ provider: 'fake', model: 'evaluator' }), generate: vi.fn() } as never,
    renderer: {} as never, generatorIdentity: 'fake/generator',
    evaluatorIdentity: 'fake/evaluator', rendererIdentity: 'fake/renderer',
  });
  scoredEvidence = undefined;
  await effects.evaluate({ identity: 'fake/evaluator', domain: 'svg', evidenceDigest: null,
    startTransport: vi.fn(async () => 1), failTransport: vi.fn(async () => {}),
    observation: { status: 'rendered', rendererIdentity: 'fake/renderer', runtimeErrors: [],
      earlyFrame: frame, lateFrame: frame,
      earlyFrameSize: { width: 800, height: 600 }, lateFrameSize: { width: 800, height: 600 },
      audio: { relevant: false, state: 'not-applicable' }, containment } });
  return scoredEvidence;
}

describe('scoring evidence containment (#DW-05)', () => {
  it("reports the renderer's containment counters unchanged", async () => {
    const evidence = await scoredEvidenceFor({ networkIsolated: true, permissionsDenied: true, cleanupSucceeded: true,
      blockedRequests: 3, routeInstalled: false, timeoutEnforced: false, outputLimitEnforced: false,
      outputBytes: 1234, assetDigests: [], runtimeDigest: 'd'.repeat(64) });
    expect(evidence?.containment).toEqual({ networkIsolated: true, permissionsDenied: true, cleanupSucceeded: true,
      blockedRequests: 3, routeInstalled: false, timeoutEnforced: false, outputLimitEnforced: false,
      outputBytes: 1234, assetDigests: [], runtimeDigest: 'd'.repeat(64) });
  });

  it('leaves a counter the renderer did not report absent instead of inventing a value', async () => {
    const evidence = await scoredEvidenceFor({ networkIsolated: true, permissionsDenied: true, cleanupSucceeded: true });
    expect(evidence?.containment).toEqual({ networkIsolated: true, permissionsDenied: true, cleanupSucceeded: true });
  });
});
