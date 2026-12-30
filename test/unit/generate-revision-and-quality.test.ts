import { createHash } from 'node:crypto';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { describe, expect, it, vi } from 'vitest';
import {
  assertGovernedCliCompatibility,
  DEFAULT_REVISION_TARGET_SCORE,
  evaluateRevisionNeed,
  loadDomainTeachingLessons,
  MAX_GOVERNED_ITERATIONS,
  runProductionCliGenerate,
  selectBetterCandidate,
} from '../../src/cli/LiminalProductionGenerate.js';
import { AuthoredCreativeDoctrineStore } from '../../src/runtime-core/AuthoredCreativeDoctrine.js';
import { GovernedCreativeTeachingCompiler } from '../../src/runtime-core/GovernedCreativeTeachingCompiler.js';
import {
  buildGovernedRevisionPrompt,
  commandFactory,
  reviseCommandFactory,
} from '../../src/runtime-core/ProductionLiminalRuntime.js';
import {
  CRAFT_CONTRACT,
  CRAFT_CONTRACT_COMPACT,
  HYDRA_CRAFT_CONTRACT,
  HYDRA_CRAFT_CONTRACT_COMPACT,
  P5_CRAFT_CONTRACT,
  P5_CRAFT_CONTRACT_COMPACT,
  THREE_CRAFT_CONTRACT,
  THREE_CRAFT_CONTRACT_COMPACT,
} from '../../src/prompts/CraftContract.js';
import { PromptBuilder } from '../../src/llm/PromptBuilder.js';
import { NBE_SETTINGS_SPEC } from '../../src/generators/nbe/NbeSettings.js';
import {
  analyzeWithLLMJudge,
  FRAMING_COMPLETENESS_RUBRIC,
  FRAMING_COMPLETENESS_RUBRIC_COMPACT,
  type LLMClientLike,
} from '../../src/aesthetic/critics/LLMJudgeCritic.js';
import { DEFAULT_DESIGN_CONSTRAINTS } from '../../src/aesthetic/types.js';
import type { LiminalCommandResult } from '../../src/runtime-core/LiminalCommandService.js';

function makeResult(overrides: {
  operationId: string;
  score: number;
  admissionEligible?: boolean;
  renderStatus?: 'rendered' | 'failed' | 'degraded' | 'missing';
  runtimeErrors?: string[];
  reasoning?: string;
  rejectionReasons?: string[];
  attemptsConsumed?: number;
  attemptsMaximum?: number;
  repairAdvice?: string;
  renderVerdict?: string;
}): LiminalCommandResult {
  return {
    operationId: overrides.operationId,
    lineageId: `lineage:${overrides.operationId}`,
    domain: 'hydra',
    roles: { generator: 'test/gen', evaluator: 'test/eval', harness: 'test/h', studio: 'test/s' },
    artifacts: {
      sourceDigest: 'a'.repeat(64),
      playableDigest: 'b'.repeat(64),
      provenanceDigest: 'c'.repeat(64),
    },
    evidence: {
      status: overrides.renderStatus ?? 'rendered',
      rendererIdentity: 'test/renderer',
      earlyFrameDigest: 'd'.repeat(64),
      lateFrameDigest: 'e'.repeat(64),
      runtimeErrors: overrides.runtimeErrors ?? [],
      audio: { relevant: false, state: 'not-applicable' },
      evidenceDigest: 'f'.repeat(64),
      ...(overrides.renderVerdict ? { renderVerdict: overrides.renderVerdict } : {}),
    },
    evaluation: {
      score: overrides.score,
      degraded: false,
      identityValid: true,
      evaluatorIdentity: 'test/eval',
      evidenceDigest: 'f'.repeat(64),
      admissionEligible: overrides.admissionEligible ?? true,
      rejectionReasons: overrides.rejectionReasons ?? [],
      reasoning: overrides.reasoning ?? '',
      ...(overrides.repairAdvice ? { repairAdvice: overrides.repairAdvice } : {}),
    },
    attempts: {
      consumed: overrides.attemptsConsumed ?? 2,
      maximum: overrides.attemptsMaximum ?? 2,
    },
    receipt: {
      schema: 'sinter.liminal-authority-receipt',
      schemaVersion: 1,
      authorityTier: 'test-proof',
      authorityKeyDigest: '1'.repeat(64),
      operationId: overrides.operationId,
      lineageId: `lineage:${overrides.operationId}`,
      commandDigest: '2'.repeat(64),
      providerInputDigest: '3'.repeat(64),
      artifactDigest: '4'.repeat(64),
      evidenceDigest: 'f'.repeat(64),
      operationTraceDigest: '5'.repeat(64),
      disabledTeachingReaders: [],
      empiricalContextDigests: [],
      learningEligible: true,
      signature: '6'.repeat(64),
    },
  } as unknown as LiminalCommandResult;
}

describe('#1909 — governed generate revision loop', () => {
  it('accepts --max-iterations 1..5 and rejects out-of-range or non-integer values', () => {
    expect(MAX_GOVERNED_ITERATIONS).toBe(5);
    expect(DEFAULT_REVISION_TARGET_SCORE).toBe(0.72);
    for (const valid of [1, 2, 3, 4, 5]) {
      expect(() => assertGovernedCliCompatibility({ explicitMaxIterations: valid })).not.toThrow();
    }
    for (const invalid of [0, -1, 6, 2.5]) {
      expect(() => assertGovernedCliCompatibility({ explicitMaxIterations: invalid }))
        .toThrow('GOVERNED_GENERATE_FLAGS_UNSUPPORTED:--max-iterations must be an integer between 1 and 5');
    }
  });

  it('triggers revision on low score, non-ok render verdict, failed render, or concrete repairAdvice', () => {
    const clean = evaluateRevisionNeed(makeResult({ operationId: 'op:clean', score: 0.84 }));
    expect(clean.needsRevision).toBe(false);
    expect(clean.reasons).toEqual([]);

    const lowScore = evaluateRevisionNeed(makeResult({ operationId: 'op:low', score: 0.61 }));
    expect(lowScore.needsRevision).toBe(true);
    expect(lowScore.reasons.some(r => r.startsWith('score-below-target:'))).toBe(true);

    const darkVerdict = evaluateRevisionNeed(makeResult({
      operationId: 'op:dark',
      score: 0.80,
      renderVerdict: 'dark',
    }));
    expect(darkVerdict.needsRevision).toBe(true);
    expect(darkVerdict.reasons).toContain('render-verdict:dark');

    const withAdvice = evaluateRevisionNeed(makeResult({
      operationId: 'op:advice',
      score: 0.78,
      repairAdvice: 'Lift exposure and center the focal silhouette.',
    }));
    expect(withAdvice.needsRevision).toBe(true);
    expect(withAdvice.reasons).toContain('repair-advice-present');

    const failedRender = evaluateRevisionNeed(makeResult({
      operationId: 'op:fail',
      score: 0.85,
      renderStatus: 'failed',
      admissionEligible: false,
    }));
    expect(failedRender.needsRevision).toBe(true);
    expect(failedRender.reasons).toContain('render-status:failed');
  });

  it('keeps the best-scoring valid candidate when a revision pass regresses or fails render', async () => {
    const out = mkdtempSync(path.join(tmpdir(), 'sinter-revise-best-'));
    try {
      const writeSrc = (opId: string, source: string) => {
        const dir = path.join(out, 'artifacts', createHash('sha256').update(opId).digest('hex'));
        mkdirSync(dir, { recursive: true });
        writeFileSync(path.join(dir, 'source.txt'), source);
      };
      const createCommand = vi.fn((args: Record<string, unknown>) => ({ idempotencyKey: 'c1', ...args }) as never);
      const reviseCommand = vi.fn((args: { iteration: number }) => ({ idempotencyKey: `c${args.iteration}`, ...args }) as never);
      const submitCreate = vi.fn(async (_surface: string, cmd: { idempotencyKey: string }) => {
        if (cmd.idempotencyKey === 'c1') {
          writeSrc('op:1', 'osc(6).color(0.7, 0.5, 0.2).out(o0); render(o0);');
          return {
            kind: 'create' as const,
            result: makeResult({
              operationId: 'op:1',
              score: 0.66,
              reasoning: 'Needs cleaner highlight contrast.',
            }),
          };
        }
        if (cmd.idempotencyKey === 'c2') {
          writeSrc('op:2', 'osc(6).color(0.2, 0.2, 0.2).out(o0); render(o0);');
          return {
            kind: 'create' as const,
            result: makeResult({
              operationId: 'op:2',
              score: 0.48,
              reasoning: 'Regressed into dark mud.',
            }),
          };
        }
        writeSrc('op:3', 'solid(0.05,0.1,0.2).layer(osc(10,0.05,1.4).color(0.95,0.6,0.15).mask(shape(4,0.5))).contrast(1.5).out(o0); render(o0);');
        return {
          kind: 'create' as const,
          result: makeResult({
            operationId: 'op:3',
            score: 0.91,
            admissionEligible: false,
            renderStatus: 'failed',
            reasoning: 'Render crashed despite high heuristic score.',
          }),
        };
      });
      const factory = vi.fn(async () => ({
        root: out,
        createCommand,
        reviseCommand,
        port: { submitCreate },
        close: vi.fn(async () => undefined),
      }) as never);

      const generated = await runProductionCliGenerate({
        prompt: 'geometric prism',
        domain: 'hydra',
        outputRoot: out,
        maxIterations: 3,
      }, factory);

      expect(submitCreate).toHaveBeenCalledTimes(3);
      expect(generated.result.operationId).toBe('op:1');
      expect(generated.revisionSummary?.selectedIteration).toBe(1);
      expect(generated.revisionSummary?.stoppedReason).toBe('max-iterations');
      expect(generated.revisionSummary?.attempts.map(a => a.selected)).toEqual([true, false, false]);
    } finally {
      rmSync(out, { recursive: true, force: true });
    }
  });

  it('respects remaining transport budget and halts before exceeding maxTransportAttempts', async () => {
    const out = mkdtempSync(path.join(tmpdir(), 'sinter-revise-budget-'));
    try {
      const dir = path.join(out, 'artifacts', createHash('sha256').update('op:b1').digest('hex'));
      mkdirSync(dir, { recursive: true });
      writeFileSync(path.join(dir, 'source.txt'), 'function setup(){ createCanvas(400,400); } function draw(){}');
      const reviseCommand = vi.fn();
      const submitCreate = vi.fn(async () => ({
        kind: 'create' as const,
        result: makeResult({ operationId: 'op:b1', score: 0.50, attemptsConsumed: 2, attemptsMaximum: 2 }),
      }));
      const factory = vi.fn(async () => ({
        root: out,
        createCommand: vi.fn(() => ({ idempotencyKey: 'b1' }) as never),
        reviseCommand,
        port: { submitCreate },
        close: vi.fn(async () => undefined),
      }) as never);

      const generated = await runProductionCliGenerate({
        prompt: 'budget test',
        domain: 'p5',
        outputRoot: out,
        maxIterations: 3,
        maxTransportAttempts: 3,
      }, factory);

      expect(submitCreate).toHaveBeenCalledTimes(1);
      expect(reviseCommand).toHaveBeenCalledTimes(0);
      expect(generated.revisionSummary?.stoppedReason).toBe('budget-exhausted');
      expect(generated.revisionSummary?.iterationsRun).toBe(1);
    } finally {
      rmSync(out, { recursive: true, force: true });
    }
  });

  it('reviseCommandFactory builds distinct governed revision commands embedding judge reasoning, repairAdvice, and weaknesses', () => {
    const refs = {
      sourceHeadSha: 'a'.repeat(40),
      canonicalMainSha: 'b'.repeat(40),
      sourceKind: 'explicit' as const,
      sourceHeadSource: 'caller' as const,
      canonicalMainSource: 'caller' as const,
    };
    const ids = {
      generator: 'test/gen',
      evaluator: 'test/eval',
      harness: 'test/h',
      studio: 'test/s',
      renderer: 'test/r',
    };
    const createCmd = commandFactory(refs, ids);
    const reviseCmd = reviseCommandFactory(createCmd);
    const base = createCmd({ prompt: 'cobalt coral prism', domain: 'hydra', maxTransportAttempts: 2 });
    const revised = reviseCmd({
      prompt: 'cobalt coral prism',
      domain: 'hydra',
      priorSource: 'osc(5).color(0.4, 0.45, 0.35).out(o0); render(o0);',
      priorScore: 0.58,
      reasoning: 'Olive mud wash across the frame.',
      repairAdvice: 'Separate cobalt ground from coral focal geometry using .mask().',
      weaknesses: ['muddy color averaging', 'weak figure-ground separation'],
      iteration: 2,
      maxIterations: 3,
      maxTransportAttempts: 2,
    });

    expect(revised.idempotencyKey).not.toBe(base.idempotencyKey);
    expect(revised.prompt).toContain('=== S1NTR REVISION BRIEF ===');
    expect(revised.prompt).toContain('Olive mud wash across the frame.');
    expect(revised.prompt).toContain('Separate cobalt ground from coral focal geometry using .mask().');
    expect(revised.prompt).toContain('muddy color averaging');
    expect(buildGovernedRevisionPrompt({
      prompt: 'cobalt coral prism',
      domain: 'hydra',
      priorSource: 'osc(5).out(o0); render(o0);',
      priorScore: 0.58,
      iteration: 2,
      maxIterations: 2,
    })).toContain('S1NTR-REVISION-META');

    const best = selectBetterCandidate(
      { result: makeResult({ operationId: 'op:a', score: 0.70 }), iteration: 1, artifactsPresent: true },
      { result: makeResult({ operationId: 'op:b', score: 0.82 }), iteration: 2, artifactsPresent: true },
    );
    expect(best.iteration).toBe(2);
  });
});

describe('#1779 — governed learning teaching compilation', () => {
  it('automatically compiles domain teaching lessons present in stateRoot into GovernedCreativeTeachingCompiler', async () => {
    const stateRoot = mkdtempSync(path.join(tmpdir(), 'sinter-state-lessons-'));
    const outputRoot = mkdtempSync(path.join(tmpdir(), 'sinter-out-lessons-'));
    try {
      mkdirSync(path.join(stateRoot, 'lessons'), { recursive: true });
      writeFileSync(
        path.join(stateRoot, 'lessons', 'shader.json'),
        JSON.stringify({
          principles: ['Apply gamma correction pow(col, vec3(1.0/2.2)) to prevent underexposed murk.'],
          promptContracts: ['Keep procedural hero silhouette completely inside normalized UV bounds.'],
          vocabulary: ['glsl', 'gamma', 'exposure'],
        }),
      );

      const loaded = loadDomainTeachingLessons(stateRoot, 'shader');
      expect(loaded?.principles).toContain('Apply gamma correction pow(col, vec3(1.0/2.2)) to prevent underexposed murk.');
      expect(loaded?.sourceDigest).toMatch(/^[a-f0-9]{64}$/);

      const doctrineStore = new AuthoredCreativeDoctrineStore();
      const createCommand = vi.fn((args: Record<string, unknown>) => ({ idempotencyKey: 'taught-shader', ...args }) as never);
      const factory = vi.fn(async () => ({
        root: stateRoot,
        doctrine: doctrineStore,
        createCommand,
        port: { submitCreate: vi.fn(async () => ({ kind: 'create', result: { operationId: 'op:taught-shader' } })) },
        close: vi.fn(async () => undefined),
      }) as never);

      const generated = await runProductionCliGenerate({
        prompt: 'crystal cathedral refraction',
        domain: 'shader',
        stateRoot,
        outputRoot,
        maxTransportAttempts: 2,
      }, factory);

      expect(createCommand).toHaveBeenCalledTimes(1);
      const passedTeaching = (createCommand.mock.calls[0]?.[0] as {
        teaching?: { targetScope?: string; doctrineDigest?: string };
      }).teaching;
      expect(passedTeaching?.targetScope).toBe('visual');
      expect(passedTeaching?.doctrineDigest).toMatch(/^[a-f0-9]{64}$/);
      expect(doctrineStore.read(passedTeaching!.doctrineDigest!)?.principles)
        .toContain('Apply gamma correction pow(col, vec3(1.0/2.2)) to prevent underexposed murk.');
      expect(generated.teachingReceipt?.doctrine?.doctrineDigest).toBe(passedTeaching?.doctrineDigest);

      // Verify the registered doctrine compiles cleanly through GovernedCreativeTeachingCompiler directly.
      const compiled = await new GovernedCreativeTeachingCompiler(undefined, doctrineStore).compile({
        schema: 'sinter.liminal-command',
        schemaVersion: 1,
        kind: 'generate-candidate',
        idempotencyKey: 'direct-verify',
        prompt: 'crystal cathedral refraction',
        domain: 'shader',
        layers: ['shader-composition'],
        canonicalMainSha: '0'.repeat(40),
        authorityPackageDigest: '0'.repeat(64),
        maxTransportAttempts: 2,
        evalMode: 'strict-browser',
        safeMode: 'governed-production',
        roles: { generator: 'g', evaluator: 'e', harness: 'h', studio: 's' },
        rendererIdentity: 'r',
        renderAuthorization: 'isolated-playwright',
        teaching: { targetScope: 'visual', doctrineDigest: passedTeaching!.doctrineDigest! },
      });
      expect(compiled.command.prompt).toContain('Authored creative doctrine:');
      expect(compiled.command.prompt).toContain('pow(col, vec3(1.0/2.2))');
    } finally {
      rmSync(stateRoot, { recursive: true, force: true });
      rmSync(outputRoot, { recursive: true, force: true });
    }
  });

  it('--learn compiles baseline domain teaching even when stateRoot has no pre-seeded lesson JSON', async () => {
    const out = mkdtempSync(path.join(tmpdir(), 'sinter-learn-baseline-'));
    try {
      const doctrineStore = new AuthoredCreativeDoctrineStore();
      const createCommand = vi.fn((args: Record<string, unknown>) => ({ idempotencyKey: 'learn-base', ...args }) as never);
      const factory = vi.fn(async () => ({
        root: out,
        doctrine: doctrineStore,
        createCommand,
        port: { submitCreate: vi.fn(async () => ({ kind: 'create', result: { operationId: 'op:learn-base' } })) },
        close: vi.fn(async () => undefined),
      }) as never);

      const generated = await runProductionCliGenerate({
        prompt: 'luminous glass wave',
        domain: 'hydra',
        outputRoot: out,
        learn: true,
      }, factory);

      const passedTeaching = (createCommand.mock.calls[0]?.[0] as {
        teaching?: { targetScope?: string; doctrineDigest?: string };
      }).teaching;
      expect(passedTeaching?.targetScope).toBe('visual');
      expect(passedTeaching?.doctrineDigest).toMatch(/^[a-f0-9]{64}$/);
      expect(generated.teachingReceipt?.doctrine?.doctrineDigest).toBe(passedTeaching?.doctrineDigest);
      const registered = doctrineStore.read(passedTeaching!.doctrineDigest!);
      expect(registered?.principles.join(' ')).toContain('mud');
    } finally {
      rmSync(out, { recursive: true, force: true });
    }
  });
});

describe('#1852, #1868, #1854 — exposure, Hydra anti-mud, and framing/completeness rubric', () => {
  it('domain craft contracts and PromptBuilder enforce crisp exposure, Hydra anti-mud, and in-frame composition', () => {
    expect(CRAFT_CONTRACT).toContain('crisp, balanced exposure');
    expect(CRAFT_CONTRACT).toContain('figure-ground value separation');
    expect(CRAFT_CONTRACT).toContain('completely in frame');
    expect(CRAFT_CONTRACT_COMPACT.length).toBeLessThan(CRAFT_CONTRACT.length / 3 + 50);

    expect(HYDRA_CRAFT_CONTRACT).toContain('ANTI-MUD CAMO');
    expect(HYDRA_CRAFT_CONTRACT).toContain('.mask(');
    expect(HYDRA_CRAFT_CONTRACT).toContain('.saturate(1.2-1.6)');
    expect(HYDRA_CRAFT_CONTRACT_COMPACT).toContain('AVOID MUD CAMO');
    expect(HYDRA_CRAFT_CONTRACT_COMPACT.length).toBeLessThan(HYDRA_CRAFT_CONTRACT.length);

    expect(THREE_CRAFT_CONTRACT).toContain('1.0-1.25');
    expect(THREE_CRAFT_CONTRACT).toContain('completely in frame');
    expect(THREE_CRAFT_CONTRACT_COMPACT).toContain('figure-ground separation');

    expect(P5_CRAFT_CONTRACT).toContain('EXPOSURE & LUMINOSITY');
    expect(P5_CRAFT_CONTRACT).toContain('figure-ground value separation');
    expect(P5_CRAFT_CONTRACT_COMPACT).toContain('in-frame composition');

    expect(NBE_SETTINGS_SPEC.palette.about).toContain('avoid muddy olive/grey midtones');
    expect(NBE_SETTINGS_SPEC.glow.about).toContain('crisp, readable exposure');

    const builder = new PromptBuilder({ baseUrl: '', model: 'claude-opus-4-5' });
    const hydraBuilt = builder.build({ userRequest: 'glass kelp currents', domain: 'hydra' });
    expect(hydraBuilt.user).toContain('Hydra anti-mud discipline');
    expect(hydraBuilt.user).toContain('complete in-frame composition');

    const shaderBuilt = builder.build({ userRequest: 'refractive crystal', domain: 'shader' });
    expect(shaderBuilt.user).toContain('pow(col, vec3(1.0/2.2))');
    expect(shaderBuilt.user).toContain('figure-ground value separation');
  });

  it('LLMJudgeCritic includes explicit framing, exposure, and completeness rubric in both full and compact vision prompts', async () => {
    expect(FRAMING_COMPLETENESS_RUBRIC).toContain('Subject fully in frame');
    expect(FRAMING_COMPLETENESS_RUBRIC).toContain('Level & intentional framing');
    expect(FRAMING_COMPLETENESS_RUBRIC).toContain('Balanced exposure');
    expect(FRAMING_COMPLETENESS_RUBRIC).toContain('Finished detail');
    expect(FRAMING_COMPLETENESS_RUBRIC_COMPACT).toContain('subject fully in frame');

    const captured: Array<{ system: string; user: string }> = [];
    const mockLlm: LLMClientLike = {
      async generate(systemPrompt, userPrompt) {
        captured.push({ system: systemPrompt, user: userPrompt });
        return {
          success: true,
          code: JSON.stringify({
            score: 0.86,
            color: 0.88,
            composition: 0.85,
            creativity: 0.84,
            coherence: 0.87,
            framing: 0.9,
            completeness: 0.88,
            exposure: 0.86,
            reasoning: 'Subject fully in frame with balanced exposure and finished detail.',
            violations: [],
          }),
        };
      },
      getConfig: () => ({ model: 'claude-sonnet-4-5', provider: 'anthropic' }),
    };

    const judged = await analyzeWithLLMJudge(
      'function setup(){ createCanvas(800,800); } function draw(){ background(240); }',
      'p5',
      mockLlm,
      DEFAULT_DESIGN_CONSTRAINTS,
      {},
      [{ mimeType: 'image/png', dataBase64: 'AAAA', width: 800, height: 600 }],
    );

    expect(captured.length).toBe(1);
    expect(captured[0].system).toContain('Subject fully in frame');
    expect(captured[0].system).toContain('Balanced exposure');
    expect(captured[0].system).toContain('Finished detail');
    expect(captured[0].user).toContain('subject is fully in frame');
    expect(captured[0].user).toContain('level and intentional');
    expect(judged.passed).toBe(true);
    expect(judged.score).toBe(0.86);
    expect(judged.dimensionScores?.framing).toBe(0.9);
    expect(judged.dimensionScores?.completeness).toBe(0.88);
    expect(judged.dimensionScores?.exposure).toBe(0.86);
  });
});
