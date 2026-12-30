import { beforeAll, describe, expect, it, vi } from 'vitest';
import sharp from 'sharp';
import { createHash } from 'node:crypto';
import { createLiminalProductionEffects } from
  '../../../src/runtime-core/LiminalProductionEffects.js';
import {
  InMemoryLiminalArtifactStore,
  InMemoryLiminalOperationJournal,
  LiminalCommandService,
  createTestReceiptAuthority,
  type LiminalCommandEffects,
  type RenderedObservation,
} from '../../../src/runtime-core/LiminalCommandService.js';

const sha256 = (value: string) => createHash('sha256').update(value).digest('hex');

// Both pass static checks; the renderer double decides which one throws.
const sketch = (fill: number) => `function setup() {\n  createCanvas(400, 400);\n}\nfunction draw() {\n  background(0);\n  fill(${fill});\n  ellipse(200, 200, 50 + sin(frameCount * 0.05) * 20, 50);\n}`;
const broken = sketch(120);
const fixed = sketch(240);

let early: Buffer;
let late: Buffer;

/** A bright page whose shape moves between the frames, so the smoke frame check finds nothing. */
async function frame(left: number): Promise<Buffer> {
  return sharp({ create: { width: 64, height: 64, channels: 4,
    background: { r: 235, g: 235, b: 235, alpha: 1 } } })
    .composite([{ input: await sharp({ create: { width: 24, height: 24, channels: 4,
      background: { r: 217, g: 74, b: 61, alpha: 1 } } }).png().toBuffer(), top: 20, left }])
    .png().toBuffer();
}

type RenderResultDouble = Record<string, unknown> & { success: boolean; errors: string[] };

function cleanResult(overrides: Record<string, unknown> = {}): RenderResultDouble {
  const shot = (buffer: Buffer) => ({ buffer, width: 64, height: 64, success: true });
  return { success: true, errors: [], logs: [], screenshot: shot(early), lateScreenshot: shot(late),
    containment: { networkIsolated: true, permissionsDenied: true, cleanupSucceeded: true },
    arc: { horizonMs: 60_000, reachedMs: 60_000, wallMs: 15_000 },
    rendererEnvironmentDigest: 'a'.repeat(64), ...overrides };
}

/** A contained renderer double: renders answer from `results` in order, the last one repeating. */
function rendererDouble(results: RenderResultDouble[]) {
  const render = vi.fn(async (_code: string) => (results.length > 1 ? results.shift() : results[0]));
  return { render, renderer: {
    preflightSandbox: (code: string) => ({ sourceDigest: sha256(code), networkPolicy: 'isolated' as const,
      realtimeTransportsDenied: true as const, outputLimitEnforced: true as const }),
    render, close: vi.fn(async () => {}),
  } };
}

function effectsWith(renderer: unknown, replies: string[]) {
  const generate = vi.fn();
  for (const code of replies) generate.mockResolvedValueOnce({ success: true, code });
  return { generate, effects: createLiminalProductionEffects({
    generator: { getConfig: () => ({ provider: 'fake', model: 'generator' }), generate } as never,
    evaluator: {} as never, renderer: renderer as never,
    generatorIdentity: 'fake/generator', evaluatorIdentity: 'fake/evaluator', rendererIdentity: 'fake/renderer',
  }) };
}

const generate = (effects: LiminalCommandEffects) => effects.generate({ identity: 'fake/generator', domain: 'p5',
  prompt: 'A pulsing circle', startTransport: vi.fn(async () => 1), failTransport: vi.fn(async () => {}) });

describe('the render effect reuses generate()\'s smoke render (#A-01)', () => {
  beforeAll(async () => { early = await frame(8); late = await frame(32); });

  it('renders a pass once and gives the judge the smoke observation of that playable', async () => {
    const { render, renderer } = rendererDouble([cleanResult()]);
    const { effects } = effectsWith(renderer, [fixed]);
    const artifact = await generate(effects);
    expect(render).toHaveBeenCalledTimes(1);
    const observation = await effects.render({ playable: artifact.playable, domain: 'p5', prior: artifact.smoke });
    expect(render).toHaveBeenCalledTimes(1);
    expect(observation).toBe(artifact.smoke?.observation);
    expect(artifact.smoke?.playableDigest).toBe(sha256(artifact.playable));
    // The judge's evidence is what the standalone render of that result returns, apart from the wall time it reports.
    const standalone = await effects.render({ playable: artifact.playable, domain: 'p5' });
    const { timingMs: reusedMs, ...reused } = observation;
    const { timingMs: standaloneMs, ...fresh } = standalone;
    expect(reused).toEqual(fresh);
    expect(typeof reusedMs).toBe('number');
    expect(typeof standaloneMs).toBe('number');
  });

  it('renders again when the playable is not the one the smoke render saw', async () => {
    const { render, renderer } = rendererDouble([cleanResult()]);
    const { effects } = effectsWith(renderer, [fixed]);
    const artifact = await generate(effects);
    const observation = await effects.render({ playable: `${artifact.playable}\n`, domain: 'p5', prior: artifact.smoke });
    expect(render).toHaveBeenCalledTimes(2);
    expect(observation).not.toBe(artifact.smoke?.observation);
  });

  it.each(['playableDigest', 'optionsDigest', 'domain'] as const)('renders again when the handoff\'s %s does not match',
    async (field) => {
      const { render, renderer } = rendererDouble([cleanResult()]);
      const { effects } = effectsWith(renderer, [fixed]);
      const artifact = await generate(effects);
      const tampered = { ...artifact.smoke!, [field]: field === 'domain' ? 'three' : 'f'.repeat(64) };
      await effects.render({ playable: artifact.playable, domain: 'p5', prior: tampered });
      expect(render).toHaveBeenCalledTimes(2);
    });

  it('renders again when the pass carries no smoke render (a replayed generation)', async () => {
    const { render, renderer } = rendererDouble([cleanResult()]);
    const { effects } = effectsWith(renderer, [fixed]);
    const artifact = await generate(effects);
    const observation = await effects.render({ playable: artifact.playable, domain: 'p5' });
    expect(render).toHaveBeenCalledTimes(2);
    expect(observation.status).toBe('rendered');
  });

  it('hands the judge the clean recheck when a runtime repair is kept', async () => {
    const { render, renderer } = rendererDouble([
      cleanResult({ errors: ['ReferenceError: undefinedThing is not defined\n    at draw'] }), cleanResult()]);
    const { effects } = effectsWith(renderer, [broken, fixed]);
    const artifact = await generate(effects);
    expect(artifact.source).toBe(fixed);
    expect(render).toHaveBeenCalledTimes(2);
    await effects.render({ playable: artifact.playable, domain: 'p5', prior: artifact.smoke });
    expect(render).toHaveBeenCalledTimes(2);
    expect(artifact.smoke?.playableDigest).toBe(sha256(artifact.playable));
    expect(artifact.smoke?.observation.status).toBe('rendered');
  });

  it('renders again when the smoke render still errors and no repair is kept', async () => {
    const erroring = cleanResult({ errors: ['ReferenceError: undefinedThing is not defined\n    at draw'] });
    const { render, renderer } = rendererDouble([erroring, erroring, cleanResult()]);
    const { effects } = effectsWith(renderer, [broken, fixed]);
    const artifact = await generate(effects);
    expect(artifact.source).toBe(broken);
    expect(render).toHaveBeenCalledTimes(2);
    const observation = await effects.render({ playable: artifact.playable, domain: 'p5', prior: artifact.smoke });
    expect(render).toHaveBeenCalledTimes(3);
    expect(observation.status).toBe('rendered');
  });

  it('renders again when the smoke render was degraded', async () => {
    const degraded = cleanResult({ containment: { networkIsolated: false, permissionsDenied: true, cleanupSucceeded: true } });
    const { render, renderer } = rendererDouble([degraded, cleanResult()]);
    const { effects } = effectsWith(renderer, [fixed]);
    const artifact = await generate(effects);
    expect(artifact.smoke?.observation.status).toBe('degraded');
    const observation = await effects.render({ playable: artifact.playable, domain: 'p5', prior: artifact.smoke });
    expect(render).toHaveBeenCalledTimes(2);
    expect(observation.status).toBe('rendered');
  });
});

describe('the command seam for the smoke handoff', () => {
  const rendered = (): RenderedObservation => ({ status: 'rendered', rendererIdentity: 'fake-renderer/v1',
    earlyFrame: Buffer.from('early-frame'), lateFrame: Buffer.from('late-frame'),
    runtimeErrors: [], audio: { relevant: false, state: 'not-applicable' } });
  const command = {
    schema: 'sinter.liminal-command' as const, schemaVersion: 1 as const, kind: 'generate-candidate' as const,
    idempotencyKey: 'render-reuse', prompt: 'A bounded temporal composition', domain: 'p5',
    layers: ['temporal-field'], canonicalMainSha: '7'.repeat(40), authorityPackageDigest: '8'.repeat(64),
    maxTransportAttempts: 2, evalMode: 'strict-browser' as const, safeMode: 'c0-no-empirical-teaching' as const,
    rendererIdentity: 'fake-renderer/v1', renderAuthorization: 'test-fake' as const,
    roles: { generator: 'fake/generator', evaluator: 'fake/evaluator', harness: 'fake/harness', studio: 'fake/studio' },
    generatorOverride: 'fake/generator-override',
  };

  it('execute() hands the smoke render to the render effect and journals only the artifact triple', async () => {
    const smoke = { playableDigest: sha256('<canvas/>'), domain: 'p5', optionsDigest: 'b'.repeat(64), observation: rendered() };
    const effects: LiminalCommandEffects = {
      generate: vi.fn(async input => { await input.startTransport();
        return { source: 's', playable: '<canvas/>', provenance: 'p', smoke }; }),
      render: vi.fn(async () => rendered()),
      evaluate: vi.fn(async input => ({ score: 0.8, degraded: false, identityValid: true,
        evaluatorIdentity: 'fake/evaluator', evidenceDigest: input.evidenceDigest })),
    };
    const journal = new InMemoryLiminalOperationJournal();
    const service = new LiminalCommandService({ effects, artifacts: new InMemoryLiminalArtifactStore(), journal,
      authority: createTestReceiptAuthority('render-reuse-secret') });
    const result = await service.execute(command);
    expect(effects.render).toHaveBeenCalledWith({ playable: '<canvas/>', domain: 'p5', prior: smoke });
    expect(await journal.completedEffect(result.operationId, 'generation'))
      .toEqual({ source: 's', playable: '<canvas/>', provenance: 'p' });
    expect(await service.readVerifiedArtifact(result)).toEqual({ source: 's', playable: '<canvas/>', provenance: 'p' });
  });
});
