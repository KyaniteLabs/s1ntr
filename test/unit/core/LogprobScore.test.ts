import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  expectedDigitScoreFromLogprobs,
  findScoreDigitTopLogprobs,
  parseWrittenDigitScore,
  scoreFromLogprobsOrFallback,
  scoreTwoPassEvidenceToDigit,
  stripScoreStatementsFromReasoning,
} from '../../../src/core/LogprobScore.js';
import { scoreRenderedEvidence } from '../../../src/core/renderedEvidenceScoring.js';
import { resolveHillClimbTwoStageJudge } from '../../../src/cli/HillClimbLive.js';
import { CapabilityRegistry } from '../../../src/llm/CapabilityRegistry.js';
import { DecisionModelClient } from '../../../src/llm/DecisionModelClient.js';
import { OpenAIProvider } from '../../../src/llm/providers/OpenAIProvider.js';
import { LLMClient } from '../../../src/llm/LLMClient.js';
import type { TokenLogprob } from '../../../src/llm/ProviderTypes.js';

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe('stripScoreStatementsFromReasoning (#1627)', () => {
  it('removes JSON, line-level, and inline score commitments while preserving observations', () => {
    const raw = [
      'Strong focal silhouette with warm rim lighting and steady motion.',
      '"score": 8, "rating": 0.9',
      'Final score: 8/10',
      'I would rate this 7 out of 10 because contrast drops on the left edge.',
      'Texture feels tactile and edges stay crisp.',
    ].join('\n');

    const scrubbed = stripScoreStatementsFromReasoning(raw);
    expect(scrubbed).toContain('Strong focal silhouette with warm rim lighting and steady motion.');
    expect(scrubbed).toContain('Texture feels tactile and edges stay crisp.');
    expect(scrubbed).not.toMatch(/"score"\s*:\s*8/);
    expect(scrubbed).not.toMatch(/Final score/i);
    expect(scrubbed).not.toMatch(/\b7\s+out\s+of\s+10\b/i);
    expect(scrubbed).not.toMatch(/\b8\/10\b/);
  });

  it('handles empty and non-score strings safely', () => {
    expect(stripScoreStatementsFromReasoning('')).toBe('');
    expect(stripScoreStatementsFromReasoning('Blue gradient fills the upper third.')).toBe(
      'Blue gradient fills the upper third.',
    );
  });

  it('strips natural-language commitments embedded in a sentence and X/9 punctuation-only lines', () => {
    const scrubbed = stripScoreStatementsFromReasoning('Motion is smooth; deserves a 9/10 for finish.');
    expect(scrubbed).toContain('Motion is smooth');
    expect(scrubbed).not.toMatch(/deserves a 9\/10/i);

    const withNine = stripScoreStatementsFromReasoning('Crisp silhouette.\n7/9\nScore: 8/10.\nBalanced edges.');
    expect(withNine).toBe('Crisp silhouette.\nBalanced edges.');

    const extraForms = stripScoreStatementsFromReasoning([
      'Bold outline reads well at small size.',
      'I rate this an 8.',
      'I would give this a 7.',
      'Grade: 7',
      'Grade is 8.',
      'Deserves a 9.',
      '{"grade": 8, "note": "clean"}',
    ].join('\n'));
    expect(extraForms).toContain('Bold outline reads well at small size.');
    expect(extraForms).not.toMatch(/\b(?:8|7|9)\b/);
  });
});

describe('expectedDigitScoreFromLogprobs (#1627)', () => {
  it('computes normalized softmax expectation across digits 0..9', () => {
    // Equal probability on digits 6 and 8 -> expected digit = 7, score = 7/9
    const result = expectedDigitScoreFromLogprobs([
      { token: '6', logprob: Math.log(0.4) },
      { token: '8', logprob: Math.log(0.4) },
      { token: '{', logprob: Math.log(0.2) },
    ]);
    expect(result).toMatchObject({ collapsed: false });
    expect(result!.expectedDigit).toBeCloseTo(7, 6);
    expect(result!.score).toBeCloseTo(7 / 9, 6);
    expect(result!.digitMass).toBeCloseTo(0.8, 6);
    expect(result!.distribution['6']).toBeCloseTo(0.5, 6);
    expect(result!.distribution['8']).toBeCloseTo(0.5, 6);
    expect(result!.distribution['0']).toBe(0);
    expect(result!.entropy).toBeCloseTo(Math.LN2, 6);
    expect(result!.collapsed).toBe(false);
  });

  it('aggregates duplicate tokens mapping to the same digit in log-space', () => {
    const result = expectedDigitScoreFromLogprobs([
      { token: '7', logprob: Math.log(0.25) },
      { token: ' 7', logprob: Math.log(0.25) },
      { token: '9', logprob: Math.log(0.5) },
    ]);
    expect(result).toMatchObject({ collapsed: false });
    expect(result!.distribution['7']).toBeCloseTo(0.5, 6);
    expect(result!.distribution['9']).toBeCloseTo(0.5, 6);
    expect(result!.expectedDigit).toBeCloseTo(8, 6);
  });

  it('flags collapsed one-hot distributions', () => {
    const result = expectedDigitScoreFromLogprobs([
      { token: '8', logprob: Math.log(0.9999) },
      { token: '7', logprob: Math.log(0.0001) },
    ]);
    expect(result).toMatchObject({ collapsed: true });
    expect(result!.expectedDigit).toBeCloseTo(7.9999, 4);
  });

  it('returns null on empty input, non-digit tokens, non-finite values, logprob > 0, underflow, unnormalized mass > 1, or mass below threshold', () => {
    expect(expectedDigitScoreFromLogprobs(undefined)).toBeNull();
    expect(expectedDigitScoreFromLogprobs([])).toBeNull();
    expect(expectedDigitScoreFromLogprobs([{ token: 'abc', logprob: 0 }])).toBeNull();
    expect(expectedDigitScoreFromLogprobs([{ token: '5', logprob: Number.NaN }])).toBeNull();
    expect(expectedDigitScoreFromLogprobs([{ token: '5', logprob: 0.2 }])).toBeNull();
    expect(expectedDigitScoreFromLogprobs([{ token: '5', logprob: -1000 }], 0)).toBeNull();
    expect(expectedDigitScoreFromLogprobs([{ token: '5', logprob: Math.log(0.01) }], 0.05)).toBeNull();
    expect(expectedDigitScoreFromLogprobs([
      { token: '7', logprob: Math.log(0.7) },
      { token: ' 7', logprob: Math.log(0.7) },
    ])).toBeNull();
  });
});

describe('findScoreDigitTopLogprobs & parseWrittenDigitScore', () => {
  it('locates the digit token immediately after a score key', () => {
    const tokens: TokenLogprob[] = [
      { token: '{', logprob: -0.01 },
      { token: '"score"', logprob: -0.02 },
      { token: ':', logprob: -0.01 },
      { token: ' ', logprob: -0.01 },
      {
        token: '7',
        logprob: -0.5,
        topLogprobs: [
          { token: '7', logprob: Math.log(0.6) },
          { token: '6', logprob: Math.log(0.4) },
        ],
      },
    ];
    expect(findScoreDigitTopLogprobs(tokens)).toEqual(tokens[4].topLogprobs);
  });

  it('falls back to the first token with >=2 distinct digit candidates', () => {
    const tokens: TokenLogprob[] = [
      { token: 'ok', logprob: -0.1 },
      {
        token: '8',
        logprob: -0.4,
        topLogprobs: [
          { token: '8', logprob: Math.log(0.7) },
          { token: '9', logprob: Math.log(0.3) },
        ],
      },
    ];
    expect(findScoreDigitTopLogprobs(tokens)).toEqual(tokens[1].topLogprobs);
    expect(findScoreDigitTopLogprobs(undefined)).toBeUndefined();
    // Malformed entries without string tokens are skipped safely without throwing.
    const malformed = [
      null,
      { token: 123, logprob: -0.1, topLogprobs: [{ token: '5', logprob: -0.1 }] },
      { token: 'score', logprob: -0.1 },
      { token: '7', logprob: -0.2, topLogprobs: [null, { token: 7, logprob: -0.2 }, { token: '7', logprob: -0.2 }] },
    ] as unknown as TokenLogprob[];
    expect(findScoreDigitTopLogprobs(malformed)).toEqual([null, { token: 7, logprob: -0.2 }, { token: '7', logprob: -0.2 }]);
  });

  it('parses single digits, JSON scores, decimals, and rejects prose or out-of-range values', () => {
    expect(parseWrittenDigitScore('9')).toBeCloseTo(1, 6);
    expect(parseWrittenDigitScore('0')).toBe(0);
    expect(parseWrittenDigitScore('{"score": 6}')).toBeCloseTo(6 / 9, 6);
    expect(parseWrittenDigitScore('{"score": 0.72}')).toBeCloseTo(0.72, 6);
    expect(parseWrittenDigitScore('{"score": 1.5}')).toBeNull();
    expect(parseWrittenDigitScore('{"score": 12}')).toBeNull();
    expect(parseWrittenDigitScore('{"score": -0.2}')).toBeNull();
    expect(parseWrittenDigitScore('0.65')).toBeCloseTo(0.65, 6);
    expect(parseWrittenDigitScore('12.3')).toBeNull();
    expect(parseWrittenDigitScore('version 2 failed')).toBeNull();
    expect(parseWrittenDigitScore('  ')).toBeNull();
    expect(parseWrittenDigitScore('no number here')).toBeNull();
  });
});

describe('scoreFromLogprobsOrFallback & scoreTwoPassEvidenceToDigit', () => {
  it('prefers logprob expectation and falls back to clamped written score when absent', () => {
    const lp = scoreFromLogprobsOrFallback({
      topLogprobs: [
        { token: '9', logprob: Math.log(0.7) },
        { token: '6', logprob: Math.log(0.3) },
      ],
      writtenScore: 0.2,
    });
    expect(lp.scoreMethod).toBe('logprob-expected');
    expect(lp.expectedDigit).toBeCloseTo(8.1, 6);
    expect(lp.score).toBeCloseTo(0.9, 6);

    const fb = scoreFromLogprobsOrFallback({ writtenScore: 1.4 });
    expect(fb).toEqual({ score: 1, scoreMethod: 'written-integer' });
  });

  it('runs two-pass observe -> scrub -> score and reports provenance', async () => {
    let seenScorePrompt = '';
    const res = await scoreTwoPassEvidenceToDigit({
      observeUserPrompt: 'Describe the artwork.',
      observe: async () => ({
        text: 'Crisp layered rings with balanced negative space. "score": 9',
        reasoning: 'Overall score: 9/10. Strong depth cues.',
      }),
      score: async (_sys, user) => {
        seenScorePrompt = user;
        return {
          text: '8',
          topLogprobs: [
            { token: '8', logprob: Math.log(0.75) },
            { token: '7', logprob: Math.log(0.25) },
          ],
        };
      },
    });
    expect(seenScorePrompt).toContain('Crisp layered rings');
    expect(seenScorePrompt).toContain('Strong depth cues');
    expect(seenScorePrompt).not.toMatch(/"score"\s*:\s*9|Overall score|9\/10/i);
    expect(res.scoreMethod).toBe('logprob-expected');
    expect(res.expectedDigit).toBeCloseTo(7.75, 6);
    expect(res.score).toBeCloseTo(7.75 / 9, 6);
  });

  it('falls back to written-integer when pass 2 has no logprobs, and throws on empty/unparseable passes', async () => {
    const fb = await scoreTwoPassEvidenceToDigit({
      observeUserPrompt: 'Describe',
      observe: async () => ({ text: 'Sparse gray shapes.' }),
      score: async () => ({ text: '3' }),
    });
    expect(fb.scoreMethod).toBe('written-integer');
    expect(fb.score).toBeCloseTo(3 / 9, 6);

    await expect(scoreTwoPassEvidenceToDigit({
      observeUserPrompt: 'Describe',
      observe: async () => ({ text: 'Score: 8/10' }),
      score: async () => ({ text: '8' }),
    })).rejects.toThrow(/LOGPROB_TWO_PASS_EMPTY_OBSERVATIONS/);

    await expect(scoreTwoPassEvidenceToDigit({
      observeUserPrompt: 'Describe',
      observe: async () => ({ text: 'Clear shapes.' }),
      score: async () => ({ text: 'unclear' }),
    })).rejects.toThrow(/LOGPROB_TWO_PASS_NO_SCORE/);
  });
});

describe('OpenAIProvider logprobs plumbing (#1627)', () => {
  it('forwards logprobs/top_logprobs and parses choice.logprobs.content into tokenLogprobs', async () => {
    let sentBody: Record<string, unknown> = {};
    vi.stubGlobal('fetch', vi.fn<typeof fetch>(async (_url, init) => {
      sentBody = JSON.parse(String(init?.body));
      return Response.json({
        model: 'gpt-4o-mini',
        choices: [{
          finish_reason: 'stop',
          message: { content: '8' },
          logprobs: {
            content: [{
              token: '8',
              logprob: -0.2,
              bytes: [56],
              top_logprobs: [
                { token: '8', logprob: Math.log(0.8), bytes: [56] },
                { token: '7', logprob: Math.log(0.2), bytes: [55] },
              ],
            }],
          },
        }],
      });
    }));

    const provider = new OpenAIProvider({ baseUrl: 'http://127.0.0.1:47851/v1', model: 'gpt-4o-mini' });
    const res = await provider.generate({
      systemPrompt: 'Score 0-9',
      userPrompt: 'evidence',
      topLogprobs: 10,
      maxTokens: 1,
    });

    expect(sentBody.logprobs).toBe(true);
    expect(sentBody.top_logprobs).toBe(10);
    expect(res.isOk()).toBe(true);
    if (res.isOk()) {
      expect(res.value.tokenLogprobs).toHaveLength(1);
      expect(res.value.tokenLogprobs![0].token).toBe('8');
      expect(res.value.tokenLogprobs![0].topLogprobs).toHaveLength(2);
    }
  });

  it('does not send top_logprobs when logprobs is explicitly false and filters non-finite bytes', async () => {
    let sentBody: Record<string, unknown> = {};
    vi.stubGlobal('fetch', vi.fn<typeof fetch>(async (_url, init) => {
      sentBody = JSON.parse(String(init?.body));
      return Response.json({
        model: 'gpt-4o-mini',
        choices: [{
          finish_reason: 'stop',
          message: { content: '8' },
          logprobs: {
            content: [{
              token: '8',
              logprob: -0.2,
              bytes: [56, null, 'bad', Number.POSITIVE_INFINITY],
              top_logprobs: [{ token: '8', logprob: -0.2, bytes: [56, Number.NaN] }],
            }],
          },
        }],
      });
    }));

    const provider = new OpenAIProvider({ baseUrl: 'http://127.0.0.1:47851/v1', model: 'gpt-4o-mini' });
    const res = await provider.generate({
      systemPrompt: 'Score 0-9',
      userPrompt: 'evidence',
      logprobs: false,
      topLogprobs: 5,
    });
    expect(sentBody.logprobs).toBe(false);
    expect('top_logprobs' in sentBody).toBe(false);
    expect(res.isOk()).toBe(true);
    if (res.isOk()) {
      expect(res.value.tokenLogprobs?.[0].bytes).toEqual([56]);
      expect(res.value.tokenLogprobs?.[0].topLogprobs?.[0].bytes).toEqual([56]);
    }
  });

  it('flows logprobs/topLogprobs and tokenLogprobs end-to-end through LLMClient -> OpenAIProvider', async () => {
    let sentBody: Record<string, unknown> = {};
    vi.stubGlobal('fetch', vi.fn<typeof fetch>(async (_url, init) => {
      sentBody = JSON.parse(String(init?.body));
      return Response.json({
        model: 'gpt-4o-mini',
        choices: [{
          finish_reason: 'stop',
          message: { content: '7' },
          logprobs: {
            content: [{
              token: '7',
              logprob: Math.log(0.7),
              top_logprobs: [
                { token: '7', logprob: Math.log(0.7) },
                { token: '8', logprob: Math.log(0.3) },
              ],
            }],
          },
        }],
      });
    }));

    const prevAllowLocal = process.env.LIMINAL_ALLOW_LOCALHOST_LLM;
    process.env.LIMINAL_ALLOW_LOCALHOST_LLM = 'true';
    try {
      const client = new LLMClient({
        baseUrl: 'http://127.0.0.1:47851/v1',
        model: 'gpt-4o-mini',
        apiKey: 'test-key',
        provider: 'openai',
        explicitTransportOnly: true,
      });
      const res = await client.generate('Score 0-9', 'evidence', undefined, true, undefined, {
        logprobs: true,
        topLogprobs: 10,
        maxTokens: 16,
      });

      expect(sentBody.logprobs).toBe(true);
      expect(sentBody.top_logprobs).toBe(10);
      expect(res.success).toBe(true);
      expect(res.code).toBe('7');
      expect(res.tokenLogprobs).toHaveLength(1);
      expect(res.tokenLogprobs?.[0].topLogprobs).toEqual([
        { token: '7', logprob: Math.log(0.7) },
        { token: '8', logprob: Math.log(0.3) },
      ]);
    } finally {
      if (prevAllowLocal === undefined) delete process.env.LIMINAL_ALLOW_LOCALHOST_LLM;
      else process.env.LIMINAL_ALLOW_LOCALHOST_LLM = prevAllowLocal;
    }
  });
});

describe('CapabilityRegistry qwen4 vision (#1731)', () => {
  it('recognizes qwen/qwen4-max:free and qwen4 models as vision-capable', () => {
    expect(CapabilityRegistry.supportsVision('qwen/qwen4-max:free')).toBe(true);
    expect(CapabilityRegistry.supportsVision('qwen4-35b-a3b')).toBe(true);
  });
});

describe('DecisionModelClient HTTP error body (#1668)', () => {
  it('includes a sanitized bounded snippet of non-OK HTTP error bodies', async () => {
    const fetchImpl = vi.fn().mockResolvedValue(
      new Response(`upstream crash Bearer secret-token-123 ${'x'.repeat(600)}`, { status: 500 }),
    );
    const client = new DecisionModelClient({
      baseUrl: 'http://127.0.0.1:9931',
      model: 'LiquidAI/d1-2B',
      retries: 0,
      fetchImpl: fetchImpl as unknown as typeof fetch,
    });

    await expect(client.decide({
      state: 'frame ok',
      questions: { q: { type: 'noul', instructions: 'coherent?' } },
    })).rejects.toThrow(/DECISION_TRANSPORT_FAILED: HTTP 500: upstream crash Bearer \[REDACTED\]/);
  });

  it('truncates long error bodies and omits colon when body is empty', async () => {
    const longClient = new DecisionModelClient({
      baseUrl: 'http://127.0.0.1:9931',
      model: 'LiquidAI/d1-2B',
      retries: 0,
      fetchImpl: vi.fn().mockResolvedValue(new Response('e'.repeat(900), { status: 422 })) as unknown as typeof fetch,
    });
    let message = '';
    try {
      await longClient.decide({ state: 'ok', questions: { q: { type: 'noul', instructions: 'ok?' } } });
    } catch (e) {
      message = (e as Error).message;
    }
    expect(message.length).toBeLessThan(460);

    const emptyClient = new DecisionModelClient({
      baseUrl: 'http://127.0.0.1:9931',
      model: 'LiquidAI/d1-2B',
      retries: 0,
      fetchImpl: vi.fn().mockResolvedValue(new Response('', { status: 502 })) as unknown as typeof fetch,
    });
    await expect(emptyClient.decide({
      state: 'ok',
      questions: { q: { type: 'noul', instructions: 'ok?' } },
    })).rejects.toThrow(/^DECISION_TRANSPORT_FAILED: HTTP 502$/);
  });

  it('redacts URL query secrets and plain-text auth headers and bounds streamed body reads', async () => {
    const bodyText = 'upstream https://api.example/v1?api_key=sk-live-123&token=tok-456 Authorization: Basic dXNlcjpwYXNz x-api-key: xk-789 api-key: ak-012 failed';
    const queryClient = new DecisionModelClient({
      baseUrl: 'http://127.0.0.1:9931',
      model: 'LiquidAI/d1-2B',
      retries: 0,
      fetchImpl: vi.fn().mockResolvedValue(new Response(bodyText, { status: 500 })) as unknown as typeof fetch,
    });
    let errMsg = '';
    try {
      await queryClient.decide({ state: 'ok', questions: { q: { type: 'noul', instructions: 'ok?' } } });
    } catch (e) {
      errMsg = (e as Error).message;
    }
    expect(errMsg).not.toContain('sk-live-123');
    expect(errMsg).not.toContain('tok-456');
    expect(errMsg).not.toContain('dXNlcjpwYXNz');
    expect(errMsg).not.toContain('xk-789');
    expect(errMsg).not.toContain('ak-012');
    expect(errMsg).toContain('api_key=[REDACTED]');
    expect(errMsg).toContain('token=[REDACTED]');
    expect(errMsg).toContain('Authorization: Basic [REDACTED]');
    expect(errMsg).toContain('x-api-key: [REDACTED]');
    expect(errMsg).toContain('api-key: [REDACTED]');

    let cancelled = false;
    const hugeStream = new ReadableStream<Uint8Array>({
      pull(controller) {
        controller.enqueue(new Uint8Array(4096).fill(65));
      },
      cancel() {
        cancelled = true;
      },
    });
    const streamClient = new DecisionModelClient({
      baseUrl: 'http://127.0.0.1:9931',
      model: 'LiquidAI/d1-2B',
      retries: 0,
      fetchImpl: vi.fn().mockResolvedValue(new Response(hugeStream, { status: 500 })) as unknown as typeof fetch,
    });
    await expect(streamClient.decide({ state: 'ok', questions: { q: { type: 'noul', instructions: 'ok?' } } }))
      .rejects.toThrow(/DECISION_TRANSPORT_FAILED: HTTP 500: A+/);
    expect(cancelled).toBe(true);
  });
});

describe('renderedEvidenceScoring audio-floor summary (#1627)', () => {
  it('appends silentShare, noisiness, and spectralChange when present', async () => {
    const prompts: string[] = [];
    const fakeLLM = {
      getConfig: () => ({ model: 'glm-5.3-flash', provider: 'glm', baseUrl: 'https://example.test/v1' }),
      generate: vi.fn(async (_sys: string, user: string) => {
        prompts.push(user);
        return {
          success: true,
          code: JSON.stringify({
            score: 0.7,
            confidence: 0.8,
            reasoning: 'clean audio',
          }),
        };
      }),
      generateWithImages: vi.fn(),
    } as unknown as LLMClient;

    await scoreRenderedEvidence(
      {
        rendered: true,
        timingMs: 50,
        infraUnavailable: false,
        candidateFailure: false,
        audio: {
          success: true,
          peakAmplitude: 0.85,
          rmsAmplitude: 0.25,
          silentShare: 0.125,
          noisiness: 0.22,
          spectralChange: 0.34,
        },
      },
      'Synth()',
      'ambient pad',
      fakeLLM,
      'tone',
    );

    expect(prompts[0]).toContain(
      'Measured audio: audible; peak 0.85; rms 0.25; silentShare 0.125; noisiness 0.220; spectralChange 0.340',
    );
  });
});

describe('resolveHillClimbTwoStageJudge (#1731)', () => {
  const evaluator = { getConfig: () => ({ provider: 'glm', model: 'glm-5.3-flash' }) } as unknown as LLMClient;

  it('keeps single-stage default, enables via env, prefers injected options, and rejects invalid dials', () => {
    expect(resolveHillClimbTwoStageJudge(evaluator, undefined, {})).toBeUndefined();

    const fromEnv = resolveHillClimbTwoStageJudge(evaluator, undefined, {
      SINTER_TWO_STAGE_JUDGE: '1',
      SINTER_JUDGE_REASONING: 'xhigh',
      SINTER_JUDGE_STRICTNESS: 'harsh',
    });
    expect(fromEnv).toMatchObject({
      auditor: { client: evaluator, reasoning: 'xhigh', strictness: 'harsh' },
      vision: { client: evaluator, reasoning: 'xhigh', strictness: 'harsh' },
    });

    const injected = {
      auditor: { client: evaluator, reasoning: 'medium' as const, strictness: 'lenient' as const },
      vision: { client: evaluator, reasoning: 'high' as const, strictness: 'standard' as const },
    };
    expect(resolveHillClimbTwoStageJudge(evaluator, injected, {})).toBe(injected);

    expect(() => resolveHillClimbTwoStageJudge(evaluator, undefined, {
      SINTER_TWO_STAGE_JUDGE: '1',
      SINTER_JUDGE_REASONING: 'turbo',
    })).toThrow(/SINTER_JUDGE_REASONING/);
    expect(() => resolveHillClimbTwoStageJudge(evaluator, undefined, {
      SINTER_TWO_STAGE_JUDGE: '1',
      SINTER_JUDGE_STRICTNESS: 'brutal',
    })).toThrow(/SINTER_JUDGE_STRICTNESS/);
  });
});
