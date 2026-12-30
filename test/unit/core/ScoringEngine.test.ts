/**
 * ScoringEngine unit tests — fully mocked, exhaustive coverage.
 *
 * Tests every public method and built-in strategy with controlled mock
 * return values, specific assertions, and error-path coverage.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { isEvaluationDegraded, isHonestFitnessScore } from '../../../src/core/fitnessHonesty.js';
import {
  ScoringEngine,
  LLMScoringStrategy,
  renderedEvidenceScoreTimeoutMs,
  isSlowEvaluatorProvider,
  scoreRenderedEvidence,
} from '../../../src/core/ScoringEngine.js';
import type { ScoringInput, ScoringStrategy, ScoringResult, FitnessInput } from '../../../src/core/ScoringEngine.js';
import { Domain } from '../../../src/types/domains.js';
import { randomBytes } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { JUDGE_PASSING_THRESHOLD, meetsQualityFloor } from '../../../src/aesthetic/qualityFloor.js';

// ---------------------------------------------------------------------------
// vi.hoisted() — all mock variables referenced in vi.mock() factories
// MUST be hoisted (project rule: vi.hoisted is mandatory)
// ---------------------------------------------------------------------------

const { mockCreativeEvaluatorAssess, mockAestheticCriticInstance, mockHeuristicScoreOutput, mockQuickScore, mockLLMClientInstance, mockLoggerWarn } = vi.hoisted(() => {
  const assess = vi.fn();
  const criticInstance = { critique: vi.fn(), setLLMClient: vi.fn() };
  const scoreOutput = vi.fn();
  const quickScoreFn = vi.fn();
  const llmInstance = { generate: vi.fn(), generateWithImages: vi.fn(), generateWithToolLoop: vi.fn(), getConfig: vi.fn(() => ({ model: 'mock-frontier', provider: 'glm', baseUrl: '' })) };
  const warn = vi.fn();
  return {
    mockCreativeEvaluatorAssess: assess,
    mockAestheticCriticInstance: criticInstance,
    mockHeuristicScoreOutput: scoreOutput,
    mockQuickScore: quickScoreFn,
    mockLLMClientInstance: llmInstance,
    mockLoggerWarn: warn,
  };
});

// ---------------------------------------------------------------------------
// Mock registrations
// ---------------------------------------------------------------------------

vi.mock('../../../src/core/CreativeEvaluator.js', () => ({
  CreativeEvaluator: {
    assess: mockCreativeEvaluatorAssess,
  },
}));

vi.mock('../../../src/aesthetic/AestheticCritic.js', () => {
  return {
    AestheticCritic: vi.fn(function (this: any) {
      this.critique = mockAestheticCriticInstance.critique;
      this.setLLMClient = mockAestheticCriticInstance.setLLMClient;
      return this;
    }),
  };
});

vi.mock('../../../src/swarm/HeuristicScorer.js', () => ({
  HeuristicScorer: {
    scoreOutput: mockHeuristicScoreOutput,
  },
}));

vi.mock('../../../src/collab/Scoring.js', () => ({
  quickScore: mockQuickScore,
}));

vi.mock('../../../src/llm/LLMClient.js', () => {
  const LLMClient = vi.fn(function (this: any, _config?: any) {
    this.generate = mockLLMClientInstance.generate;
    this.generateWithImages = mockLLMClientInstance.generateWithImages;
    this.generateWithToolLoop = mockLLMClientInstance.generateWithToolLoop;
    this.getConfig = mockLLMClientInstance.getConfig;
    return this;
  });
  // Real LLMClient exposes a static async role preloader; scoreRenderedEvidence
  // awaits it before constructing the evaluator client.
  (LLMClient as any).loadRoles = vi.fn(async () => undefined);
  return { LLMClient };
});

vi.mock('../../../src/utils/Logger.js', () => ({
  Logger: {
    debug: vi.fn(),
    info: vi.fn(),
    warn: mockLoggerWarn,
    error: vi.fn(),
  },
}));

// ---------------------------------------------------------------------------
// Fixtures — controlled, deterministic mock return values
// ---------------------------------------------------------------------------

const CREATIVE_ASSESS_RESULT = {
  passed: true,
  score: 0.78,
  issues: ['minor issue'],
  technicalScore: 0.8,
  creativeScore: 0.75,
  metrics: { codeLength: 200, hasSetup: true, hasDraw: true, usesAnimation: false, usesColor: true, hasInteractivity: false, complexity: 3, usesClasses: false, usesArrays: true },
  noveltyScore: 0.6,
  aestheticScore: 0.7,
  emergenceScore: 0.55,
  interestingnessScore: 0.65,
};

const CREATIVE_ASSESS_RESULT_MINIMAL = {
  passed: true,
  score: 0.5,
  issues: [],
  technicalScore: 0.5,
  creativeScore: 0.5,
  metrics: { codeLength: 10, hasSetup: false, hasDraw: false, usesAnimation: false, usesColor: false, hasInteractivity: false, complexity: 0, usesClasses: false, usesArrays: false },
};

const AESTHETIC_REPORT = {
  score: 0.82,
  violations: [
    { rule: 'color-contrast', severity: 'warning' as const, message: 'Low contrast detected' },
  ],
  passed: true,
  timestamp: 1712304000000,
};

const HEURISTIC_DIMS = {
  constraint: 0.7,
  novelty: 0.6,
  length: 0.8,
  vocabulary: 0.5,
  codeStructure: 0.65,
};

const INPUT_TEXT = 'function setup() { createCanvas(800, 600); }';
const DEFAULT_INPUT: ScoringInput = { output: INPUT_TEXT, domain: Domain.P5 };

// ---------------------------------------------------------------------------
// Tests
// ---------------------------------------------------------------------------

describe('ScoringEngine', () => {
  beforeEach(() => {
    vi.clearAllMocks();

    // Default mock returns
    mockCreativeEvaluatorAssess.mockReturnValue(CREATIVE_ASSESS_RESULT);
    mockAestheticCriticInstance.critique.mockReturnValue(AESTHETIC_REPORT);
    mockHeuristicScoreOutput.mockReturnValue(HEURISTIC_DIMS);
    mockQuickScore.mockReturnValue(0.65);
    mockLLMClientInstance.getConfig.mockReturnValue({ model: 'glm-5v', provider: 'glm', baseUrl: '' });
    mockLLMClientInstance.generateWithToolLoop.mockResolvedValue({
      success: true,
      content: '{"score":0.85,"technical":0.9,"creative":0.8,"novelty":0.7,"reasoning":"Strong output","suggestions":["Add comments"]}',
    });
  });

  // -------------------------------------------------------------------------
  // Constructor & built-in strategy registration
  // -------------------------------------------------------------------------
  describe('constructor', () => {
    it('registers all 7 built-in strategies plus 3 aliases', () => {
      const engine = new ScoringEngine();
      const strategies = engine.listStrategies();

      // 7 built-in strategies are registered, then:
      //   registerAlias('detailed', 'comprehensive') — adds 'detailed' (new key)
      //   registerAlias('heuristic', 'fast') — adds 'heuristic' (new key, points to FastStrategy)
      //   registerAlias('fast', 'keyword') — overwrites 'fast' with KeywordStrategy (no new key)
      // Total: 7 + 2 new aliases = 9 entries
      expect(strategies).toHaveLength(9);
      expect(strategies).toContain('comprehensive');
      expect(strategies).toContain('fast');       // alias → keyword
      expect(strategies).toContain('keyword');
      expect(strategies).toContain('fitness');
      expect(strategies).toContain('creative');
      expect(strategies).toContain('aesthetic');
      expect(strategies).toContain('llm');
      expect(strategies).toContain('detailed');   // alias → comprehensive
      expect(strategies).toContain('heuristic');  // alias → fast(alias) → keyword
    });

    it('defaults to comprehensive strategy', () => {
      const engine = new ScoringEngine();
      expect(engine.getDefault()).toBe('comprehensive');
    });

    it('accepts a custom default strategy', () => {
      const engine = new ScoringEngine('keyword');
      expect(engine.getDefault()).toBe('keyword');
    });

    it('passes LLM client to LLMScoringStrategy', async () => {
      const engine = new ScoringEngine('llm');
      const result = await engine.score(DEFAULT_INPUT);
      expect(result.score).toBe(0.85);
      expect(result.strategy).toBe('llm');
    });
  });

  // -------------------------------------------------------------------------
  // Alias mapping
  // -------------------------------------------------------------------------
  describe('alias mapping', () => {
    it('"detailed" alias maps to the comprehensive strategy', async () => {
      const engine = new ScoringEngine();
      const result = await engine.score(DEFAULT_INPUT, 'detailed');
      expect(result.strategy).toBe('comprehensive');
    });

    it('"heuristic" alias resolves to the FastStrategy object (captured before fast was overwritten)', async () => {
      const engine = new ScoringEngine();
      // Constructor order:
      //   1. register(FastStrategy) → 'fast' = FastStrategy(name='fast')
      //   2. registerAlias('heuristic', 'fast') → 'heuristic' = FastStrategy(name='fast')
      //   3. registerAlias('fast', 'keyword') → 'fast' = KeywordStrategy(name='keyword')
      // So 'heuristic' still points to the original FastStrategy.
      const strategy = engine.getStrategy('heuristic');
      expect(strategy?.name).toBe('fast');
    });

    it('"fast" alias overwrites FastStrategy, resolving to keyword', () => {
      const engine = new ScoringEngine();
      const fastStrategy = engine.getStrategy('fast');
      expect(fastStrategy?.name).toBe('keyword');
    });
  });

  // -------------------------------------------------------------------------
  // Engine management methods
  // -------------------------------------------------------------------------
  describe('register()', () => {
    it('registers a custom strategy and makes it available', async () => {
      const engine = new ScoringEngine();
      const customStrategy: ScoringStrategy = {
        name: 'custom-test',
        score: () => ({ score: 0.42, dimensions: { technical: 0.42 }, strategy: 'custom-test' }),
      };

      engine.register(customStrategy);
      expect(engine.hasStrategy('custom-test')).toBe(true);

      const result = await engine.score({ output: 'x' }, 'custom-test');
      expect(result.score).toBe(0.42);
      expect(result.strategy).toBe('custom-test');
      expect(result.dimensions.technical).toBe(0.42);
    });

    it('overwrites a strategy with the same name', async () => {
      const engine = new ScoringEngine();
      const replacement: ScoringStrategy = {
        name: 'keyword',
        score: () => ({ score: 0.99, dimensions: {}, strategy: 'keyword' }),
      };

      engine.register(replacement);
      const result = await engine.score({ output: 'x' }, 'keyword');
      expect(result.score).toBe(0.99);
    });
  });

  describe('unregister()', () => {
    it('removes a strategy and returns true', () => {
      const engine = new ScoringEngine();
      const result = engine.unregister('keyword');
      expect(result).toBe(true);
      expect(engine.hasStrategy('keyword')).toBe(false);
    });

    it('returns false for a non-existent strategy', () => {
      const engine = new ScoringEngine();
      const result = engine.unregister('does-not-exist');
      expect(result).toBe(false);
    });

    it('removing a strategy makes it unavailable for scoring', async () => {
      const engine = new ScoringEngine();
      engine.unregister('fitness');
      await expect(engine.score({ output: 'x' }, 'fitness')).rejects.toThrow('Unknown scoring strategy: "fitness"');
    });
  });

  describe('getStrategy()', () => {
    it('returns the strategy object for a known name', () => {
      const engine = new ScoringEngine();
      const strategy = engine.getStrategy('comprehensive');
      expect(strategy?.name).toBe('comprehensive');
    });

    it('returns undefined for unknown name', () => {
      const engine = new ScoringEngine();
      const strategy = engine.getStrategy('nonexistent');
      expect(strategy).toBeUndefined();
    });
  });

  describe('listStrategies()', () => {
    it('returns an array of all registered strategy names', () => {
      const engine = new ScoringEngine();
      const list = engine.listStrategies();
      expect(Array.isArray(list)).toBe(true);
      expect(list.length).toBeGreaterThanOrEqual(7);
      expect(list).toContain('comprehensive');
      expect(list).toContain('keyword');
      expect(list).toContain('fitness');
      expect(list).toContain('creative');
      expect(list).toContain('aesthetic');
      expect(list).toContain('llm');
    });

    it('includes custom strategies after registration', () => {
      const engine = new ScoringEngine();
      engine.register({ name: 'my-strat', score: () => ({ score: 0, dimensions: {}, strategy: 'my-strat' }) });
      expect(engine.listStrategies()).toContain('my-strat');
    });
  });

  describe('hasStrategy()', () => {
    it('returns true for registered strategies', () => {
      const engine = new ScoringEngine();
      expect(engine.hasStrategy('comprehensive')).toBe(true);
      expect(engine.hasStrategy('keyword')).toBe(true);
      expect(engine.hasStrategy('fitness')).toBe(true);
    });

    it('returns false for unregistered names', () => {
      const engine = new ScoringEngine();
      expect(engine.hasStrategy('nope')).toBe(false);
    });
  });

  describe('setDefault() / getDefault()', () => {
    it('sets and retrieves the default strategy name', () => {
      const engine = new ScoringEngine();
      engine.setDefault('fitness');
      expect(engine.getDefault()).toBe('fitness');
    });

    it('setDefault throws on unknown strategy name', () => {
      const engine = new ScoringEngine();
      expect(() => engine.setDefault('bogus')).toThrow('Unknown scoring strategy: "bogus"');
    });

    it('getDefault returns constructor-provided default', () => {
      const engine = new ScoringEngine('fitness');
      expect(engine.getDefault()).toBe('fitness');
    });
  });

  // -------------------------------------------------------------------------
  // score() — core scoring method
  // -------------------------------------------------------------------------
  describe('score()', () => {
    it('uses the default strategy when no name is provided', async () => {
      const engine = new ScoringEngine('comprehensive');
      const result = await engine.score(DEFAULT_INPUT);
      expect(result.strategy).toBe('comprehensive');
      expect(result.score).toBe(0.78);
    });

    it('uses the specified strategy name', async () => {
      const engine = new ScoringEngine();
      const result = await engine.score(DEFAULT_INPUT, 'keyword');
      expect(result.strategy).toBe('keyword');
    });

    it('throws with available strategies listed on unknown name', async () => {
      const engine = new ScoringEngine();
      await expect(engine.score(DEFAULT_INPUT, 'unknown')).rejects.toThrow(/Unknown scoring strategy: "unknown"/);
    });

    it('awaits async strategies', async () => {
      const engine = new ScoringEngine();
      engine.register({
        name: 'async-strat',
        async score() {
          return { score: 0.33, dimensions: {}, strategy: 'async-strat' };
        },
      });
      const result = await engine.score({ output: 'x' }, 'async-strat');
      expect(result.score).toBe(0.33);
      expect(result.strategy).toBe('async-strat');
    });

    it('returns sync strategy results directly', async () => {
      const engine = new ScoringEngine();
      engine.register({
        name: 'sync-strat',
        score() {
          return { score: 0.77, dimensions: { technical: 0.77 }, strategy: 'sync-strat' };
        },
      });
      const result = await engine.score({ output: 'x' }, 'sync-strat');
      expect(result.score).toBe(0.77);
      expect(result.dimensions.technical).toBe(0.77);
    });
  });

  // -------------------------------------------------------------------------
  // Built-in strategies (mocked)
  // -------------------------------------------------------------------------
  describe('ComprehensiveStrategy', () => {
    it('maps all optional dimension scores from assess result', async () => {
      mockCreativeEvaluatorAssess.mockReturnValue(CREATIVE_ASSESS_RESULT);
      const engine = new ScoringEngine('comprehensive');
      const result = await engine.score(DEFAULT_INPUT);

      expect(result.score).toBe(0.78);
      expect(result.dimensions.technical).toBe(0.8);
      expect(result.dimensions.creative).toBe(0.75);
      expect(result.dimensions.novelty).toBe(0.6);
      expect(result.dimensions.aesthetic).toBe(0.7);
      expect(result.dimensions.emergence).toBe(0.55);
      expect(result.dimensions.interestingness).toBe(0.65);
      expect(result.issues).toEqual(['minor issue']);
      expect(result.strategy).toBe('comprehensive');
    });

    it('omits undefined optional dimensions', async () => {
      mockCreativeEvaluatorAssess.mockReturnValue(CREATIVE_ASSESS_RESULT_MINIMAL);
      const engine = new ScoringEngine('comprehensive');
      const result = await engine.score(DEFAULT_INPUT);

      expect(result.dimensions.technical).toBe(0.5);
      expect(result.dimensions.creative).toBe(0.5);
      expect(result.dimensions.novelty).toBeUndefined();
      expect(result.dimensions.aesthetic).toBeUndefined();
      expect(result.dimensions.emergence).toBeUndefined();
      expect(result.dimensions.interestingness).toBeUndefined();
    });

    it('attaches shader domain signals while preserving aggregate score and dimensions', async () => {
      mockCreativeEvaluatorAssess.mockReturnValue(CREATIVE_ASSESS_RESULT);
      const engine = new ScoringEngine('comprehensive');
      const shader = `
        uniform float iTime;
        uniform vec2 iResolution;
        void mainImage(out vec4 fragColor, in vec2 fragCoord) {
          vec2 uv = fragCoord / iResolution.xy;
          vec3 color = 0.5 + 0.5 * cos(iTime + uv.xyx);
          fragColor = vec4(color, 1.0);
        }`;

      const result = await engine.score({ output: shader, domain: Domain.SHADER });

      expect(result.score).toBe(0.78);
      expect(result.dimensions).toMatchObject({ technical: 0.8, creative: 0.75 });
      expect(result.report).toMatchObject({
        domainEvaluation: {
          domain: Domain.SHADER,
          evaluator: 'shader-domain-evaluator',
          signals: {
            writesFragmentColor: true,
            usesUvCoordinates: true,
            outputRelevantSignalCount: 6,
          },
        },
      });
    });

    it('passes criteria and domain to CreativeEvaluator', async () => {
      mockCreativeEvaluatorAssess.mockReturnValue(CREATIVE_ASSESS_RESULT);
      const engine = new ScoringEngine('comprehensive');
      await engine.score({ output: 'code', domain: Domain.P5, criteria: ['creative', 'novelty'] });

      expect(mockCreativeEvaluatorAssess).toHaveBeenCalledWith('code', {
        evaluationCriteria: ['creative', 'novelty'],
        domain: Domain.P5,
      });
    });
  });

  describe('FastStrategy (overwritten by alias — now keyword)', () => {
    it('the "fast" name resolves to keyword strategy, not the original FastStrategy', async () => {
      const engine = new ScoringEngine();
      // Because registerAlias('fast', 'keyword') overwrites 'fast'
      const strategy = engine.getStrategy('fast');
      expect(strategy?.name).toBe('keyword');
    });
  });

  describe('KeywordStrategy', () => {
    it('wraps quickScore and clamps result to 0-1', async () => {
      mockQuickScore.mockReturnValue(0.65);
      const engine = new ScoringEngine('keyword');
      const result = await engine.score(DEFAULT_INPUT);

      expect(result.score).toBe(0.65);
      expect(result.strategy).toBe('keyword');
      expect(result.dimensions).toEqual({});
      expect(mockQuickScore).toHaveBeenCalledWith(INPUT_TEXT, Domain.P5);
    });

    it('clamps scores above 1 to 1', async () => {
      mockQuickScore.mockReturnValue(1.5);
      const engine = new ScoringEngine('keyword');
      const result = await engine.score(DEFAULT_INPUT);
      expect(result.score).toBe(1);
    });

    it('clamps negative scores to 0', async () => {
      mockQuickScore.mockReturnValue(-0.3);
      const engine = new ScoringEngine('keyword');
      const result = await engine.score(DEFAULT_INPUT);
      expect(result.score).toBe(0);
    });

    it('defaults domain to EMPTY when not provided', async () => {
      mockQuickScore.mockReturnValue(0.5);
      const engine = new ScoringEngine('keyword');
      await engine.score({ output: 'test' });
      expect(mockQuickScore).toHaveBeenCalledWith('test', Domain.EMPTY);
    });
  });

  describe('FitnessStrategy', () => {
    it('computes weighted average from dimensionScores and weights', async () => {
      const engine = new ScoringEngine('fitness');
      const input: FitnessInput = {
        output: 'code',
        dimensionScores: { technical: 0.8, creative: 0.6 },
        weights: { technical: 2, creative: 1 },
      };
      const result = await engine.score(input);

      // (0.8*2 + 0.6*1) / (2+1) = 2.2 / 3 ≈ 0.7333...
      expect(result.score).toBeCloseTo(0.7333, 3);
      expect(result.strategy).toBe('fitness');
      expect(result.dimensions.technical).toBe(0.8);
      expect(result.dimensions.creative).toBe(0.6);
    });

    it('uses weights.default for dimensions without explicit weight', async () => {
      const engine = new ScoringEngine('fitness');
      const input: FitnessInput = {
        output: 'code',
        dimensionScores: { technical: 0.5, creative: 0.9 },
        weights: { default: 0.5 },
      };
      const result = await engine.score(input);

      // Both use default weight 0.5: (0.5*0.5 + 0.9*0.5) / (0.5+0.5) = 0.7
      expect(result.score).toBeCloseTo(0.7, 3);
    });

    it('defaults weight to 1 when neither dimension nor default weight is provided', async () => {
      const engine = new ScoringEngine('fitness');
      const input: FitnessInput = {
        output: 'code',
        dimensionScores: { novelty: 0.4, length: 0.6 },
        weights: {},
      };
      const result = await engine.score(input);

      // Both weight=1: (0.4 + 0.6) / 2 = 0.5
      expect(result.score).toBe(0.5);
    });

    it('returns 0 score when dimensionScores is empty', async () => {
      const engine = new ScoringEngine('fitness');
      const input: FitnessInput = { output: 'code', dimensionScores: {}, weights: {} };
      const result = await engine.score(input);
      expect(result.score).toBe(0);
      expect(result.dimensions).toEqual({});
    });

    it('returns 0 score when dimensionScores is undefined', async () => {
      const engine = new ScoringEngine('fitness');
      const result = await engine.score({ output: 'code' });
      expect(result.score).toBe(0);
    });

    it('filters out undefined dimension values', async () => {
      const engine = new ScoringEngine('fitness');
      const input: FitnessInput = {
        output: 'code',
        dimensionScores: { technical: 0.8, creative: undefined, novelty: 0.6 },
        weights: {},
      };
      const result = await engine.score(input);

      // Only technical (0.8) and novelty (0.6) counted, weight 1 each
      expect(result.score).toBeCloseTo(0.7, 3);
      expect(Object.keys(result.dimensions)).toHaveLength(2);
      expect(result.dimensions.technical).toBe(0.8);
      expect(result.dimensions.novelty).toBe(0.6);
    });
  });

  describe('CreativeStrategy', () => {
    it('forces creative evaluation criteria and maps dimensions', async () => {
      mockCreativeEvaluatorAssess.mockReturnValue(CREATIVE_ASSESS_RESULT);
      const engine = new ScoringEngine('creative');
      const result = await engine.score(DEFAULT_INPUT);

      expect(result.score).toBe(0.78);
      expect(result.strategy).toBe('creative');
      expect(result.dimensions.creative).toBe(0.75);
      expect(result.dimensions.technical).toBe(0.8);
      expect(result.dimensions.novelty).toBe(0.6);
      expect(result.dimensions.emergence).toBe(0.55);
      expect(result.dimensions.interestingness).toBe(0.65);
      expect(result.report).toEqual({
        metrics: CREATIVE_ASSESS_RESULT.metrics,
        improvementTrajectory: undefined,
      });
    });

    it('always passes 5 specific evaluation criteria', async () => {
      mockCreativeEvaluatorAssess.mockReturnValue(CREATIVE_ASSESS_RESULT);
      const engine = new ScoringEngine('creative');
      await engine.score(DEFAULT_INPUT);

      expect(mockCreativeEvaluatorAssess).toHaveBeenCalledWith(INPUT_TEXT, {
        evaluationCriteria: ['creative', 'technical', 'novelty', 'emergence', 'interestingness'],
        domain: Domain.P5,
      });
    });
  });

  describe('AestheticStrategy', () => {
    it('wraps AestheticCritic.critique and returns score + violations', async () => {
      mockAestheticCriticInstance.critique.mockReturnValue(AESTHETIC_REPORT);
      const engine = new ScoringEngine('aesthetic');
      const result = await engine.score(DEFAULT_INPUT);

      expect(result.score).toBe(0.82);
      expect(result.strategy).toBe('aesthetic');
      expect(result.dimensions.aesthetic).toBe(0.82);
      expect(result.violations).toEqual(AESTHETIC_REPORT.violations);
      expect(result.report).toMatchObject({
        passed: true,
        timestamp: 1712304000000,
      });
    });

    it('passes criticConfig and lirContext to critique', async () => {
      mockAestheticCriticInstance.critique.mockReturnValue(AESTHETIC_REPORT);
      const engine = new ScoringEngine('aesthetic');
      const config = { strictness: 'strict' as const };
      const lirContext = { lirTokens: [] };

      await engine.score({
        output: 'code',
        criticConfig: config,
        lirContext,
      });

      expect(mockAestheticCriticInstance.critique).toHaveBeenCalledWith('code', config, lirContext);
    });

    it('handles critic returning 0 score with failed status', async () => {
      mockAestheticCriticInstance.critique.mockReturnValue({
        score: 0,
        violations: [{ rule: 'empty-output', severity: 'error', message: 'No output' }],
        passed: false,
        timestamp: 0,
      });
      const engine = new ScoringEngine('aesthetic');
      const result = await engine.score({ output: '' });

      expect(result.score).toBe(0);
      expect(result.violations).toHaveLength(1);
      expect(result.violations?.[0].severity).toBe('error');
    });
  });

  describe('LLMScoringStrategy', () => {
    it('parses LLM JSON response into ScoringResult', async () => {
      mockLLMClientInstance.generateWithToolLoop.mockResolvedValue({
        success: true,
        content: '{"score":0.85,"technical":0.9,"creative":0.8,"novelty":0.7,"reasoning":"Strong","suggestions":["Add docs"]}',
      });
      const engine = new ScoringEngine('llm');
      const result = await engine.score(DEFAULT_INPUT);

      expect(result.score).toBe(0.85);
      expect(result.strategy).toBe('llm');
      expect(result.dimensions.technical).toBe(0.9);
      expect(result.dimensions.creative).toBe(0.8);
      expect(result.dimensions.novelty).toBe(0.7);
      expect(result.issues).toEqual(['Add docs']);
      expect(result.report).toEqual({ reasoning: 'Strong' });
    });

    it('uses the full banded rubric for frontier evaluator models', async () => {
      const engine = new ScoringEngine('llm');
      await engine.score({ output: 'frontier scorer sample', domain: Domain.P5 });

      const call = mockLLMClientInstance.generateWithToolLoop.mock.calls[0][0];
      expect(call.systemPrompt).toContain('Score bands (anchor your score in a band first');
      expect(call.systemPrompt).toContain('"technical": <number 0-1>');
      expect(call.systemPrompt).not.toContain('ONE line of flat JSON only');
      expect(call.jsonMode).toBe(false);
    });

    it('uses a compact flat JSON rubric for local evaluator models', async () => {
      mockLLMClientInstance.getConfig.mockReturnValue({ model: 'qwen2.5:7b', provider: 'ollama', baseUrl: '' });
      const engine = new ScoringEngine('llm');
      await engine.score({ output: 'compact scorer sample', domain: Domain.GLSL });

      const call = mockLLMClientInstance.generateWithToolLoop.mock.calls[0][0];
      expect(call.systemPrompt).toContain('Score bands (anchor your score in a band first');
      expect(call.systemPrompt).toContain('ONE line of flat JSON only');
      expect(call.systemPrompt).toContain('"score":0.0,"technical":0.0,"creative":0.0,"novelty":0.0');
      expect(call.systemPrompt).toContain('No nested objects');
      expect(call.jsonMode).toBe(true);
    });

    it('accepts nested dimension scores from full evaluator responses', async () => {
      mockLLMClientInstance.generateWithToolLoop.mockResolvedValue({
        success: true,
        content: '{"score":0.77,"dimensions":{"technical":0.74,"creative":0.81,"novelty":0.69}}',
      });
      const engine = new ScoringEngine('llm');
      const result = await engine.score({ output: 'nested dimension sample', domain: Domain.SVG });

      expect(result.score).toBe(0.77);
      expect(result.dimensions.technical).toBe(0.74);
      expect(result.dimensions.creative).toBe(0.81);
      expect(result.dimensions.novelty).toBe(0.69);
    });

    it('returns 0.5 fallback when LLM call fails', async () => {
      mockLLMClientInstance.generateWithToolLoop.mockResolvedValue({
        success: false,
        content: null,
      });
      const engine = new ScoringEngine('llm');
      const result = await engine.score(DEFAULT_INPUT);

      expect(result.score).toBe(0.5);
      expect(result.issues).toEqual(['LLM evaluation failed: no successful response']);
    });

    it('returns 0.5 fallback when LLM response has no JSON object', async () => {
      mockLLMClientInstance.generateWithToolLoop.mockResolvedValue({
        success: true,
        content: 'No JSON here, just plain text.',
      });
      const engine = new ScoringEngine('llm');
      const result = await engine.score(DEFAULT_INPUT);

      expect(result.score).toBe(0.5);
      expect(result.issues).toEqual(['LLM evaluation failed: could not parse LLM response']);
    });

    it('returns 0.5 fallback when JSON.parse throws', async () => {
      mockLLMClientInstance.generateWithToolLoop.mockResolvedValue({
        success: true,
        content: '{invalid json}',
      });
      const engine = new ScoringEngine('llm');
      const result = await engine.score(DEFAULT_INPUT);

      expect(result.score).toBe(0.5);
      expect(result.issues).toEqual(['LLM evaluation error']);
      expect(mockLoggerWarn).toHaveBeenCalledWith('ScoringEngine', 'LLM evaluation parse failed:', expect.anything());
    });

    it('clamps LLM scores and dimensions to 0-1', async () => {
      mockLLMClientInstance.generateWithToolLoop.mockResolvedValue({
        success: true,
        content: '{"score":1.5,"technical":2.0,"creative":-0.5,"novelty":0.3}',
      });
      const engine = new ScoringEngine('llm');
      const result = await engine.score(DEFAULT_INPUT);

      expect(result.score).toBe(1);
      expect(result.dimensions.technical).toBe(1);
      expect(result.dimensions.creative).toBe(0);
      expect(result.dimensions.novelty).toBe(0.3);
    });

    it('defaults score to 0.5 when parsed.score is not a number', async () => {
      mockLLMClientInstance.generateWithToolLoop.mockResolvedValue({
        success: true,
        content: '{"score":"high","technical":0.7}',
      });
      const engine = new ScoringEngine('llm');
      const result = await engine.score(DEFAULT_INPUT);

      expect(result.score).toBe(0.5);
      expect(result.dimensions.technical).toBe(0.7);
    });

    it('defaults criteria when none provided', async () => {
      mockLLMClientInstance.generateWithToolLoop.mockResolvedValue({
        success: true,
        content: '{"score":0.6}',
      });
      const engine = new ScoringEngine('llm');
      await engine.score({ output: 'code' });

      const userPrompt = mockLLMClientInstance.generateWithToolLoop.mock.calls[0][0].userPrompt;
      expect(userPrompt).toContain('Criteria: technical quality, creativity, novelty');
    });

    it('constructs LLMClient with role evaluator if none provided', () => {
      // LLMScoringStrategy constructor calls new LLMClient() when no llm passed
      // This is tested implicitly through ScoringEngine construction
      const strategy = new LLMScoringStrategy(undefined as any);
      expect(strategy.name).toBe('llm');
    });
  });

  // -------------------------------------------------------------------------
  // Convenience methods
  // -------------------------------------------------------------------------
  describe('quick()', () => {
    it('returns the numeric score from default strategy', async () => {
      mockCreativeEvaluatorAssess.mockReturnValue(CREATIVE_ASSESS_RESULT);
      const engine = new ScoringEngine('comprehensive');
      const score = await engine.quick(INPUT_TEXT);

      expect(score).toBe(0.78);
      expect(typeof score).toBe('number');
    });

    it('works with keyword strategy', async () => {
      mockQuickScore.mockReturnValue(0.42);
      const engine = new ScoringEngine('keyword');
      const score = await engine.quick('some text');

      expect(score).toBe(0.42);
    });
  });

  describe('scoreCreative()', () => {
    it('scores with creative strategy and optional domain', async () => {
      mockCreativeEvaluatorAssess.mockReturnValue(CREATIVE_ASSESS_RESULT);
      const engine = new ScoringEngine();
      const result = await engine.scoreCreative(INPUT_TEXT, Domain.P5);

      expect(result.strategy).toBe('creative');
      expect(result.score).toBe(0.78);
      expect(mockCreativeEvaluatorAssess).toHaveBeenCalledWith(
        INPUT_TEXT,
        expect.objectContaining({ domain: Domain.P5 }),
      );
    });

    it('works without domain', async () => {
      mockCreativeEvaluatorAssess.mockReturnValue(CREATIVE_ASSESS_RESULT);
      const engine = new ScoringEngine();
      const result = await engine.scoreCreative(INPUT_TEXT);

      expect(result.strategy).toBe('creative');
    });
  });

  describe('scoreAesthetic()', () => {
    it('scores with aesthetic strategy and passes config + lirContext', async () => {
      mockAestheticCriticInstance.critique.mockReturnValue(AESTHETIC_REPORT);
      const engine = new ScoringEngine();
      const config = { strictness: 'strict' as const };
      const lirContext = { lirTokens: [] };
      const result = await engine.scoreAesthetic(INPUT_TEXT, config, lirContext);

      expect(result.strategy).toBe('aesthetic');
      expect(result.score).toBe(0.82);
      expect(mockAestheticCriticInstance.critique).toHaveBeenCalledWith(INPUT_TEXT, config, lirContext);
    });

    it('works without optional parameters', async () => {
      mockAestheticCriticInstance.critique.mockReturnValue(AESTHETIC_REPORT);
      const engine = new ScoringEngine();
      const result = await engine.scoreAesthetic(INPUT_TEXT);

      expect(result.strategy).toBe('aesthetic');
      expect(mockAestheticCriticInstance.critique).toHaveBeenCalledWith(INPUT_TEXT, undefined, undefined);
    });
  });

  // -------------------------------------------------------------------------
  // scoreReliable()
  // -------------------------------------------------------------------------
  describe('scoreReliable()', () => {
    it('returns comprehensive result when >= 6 dimensions are present', async () => {
      // CREATIVE_ASSESS_RESULT has 6 optional dims: technical, creative, novelty, aesthetic, emergence, interestingness
      mockCreativeEvaluatorAssess.mockReturnValue(CREATIVE_ASSESS_RESULT);
      const engine = new ScoringEngine();
      const result = await engine.scoreReliable(DEFAULT_INPUT);

      expect(result.strategy).toBe('comprehensive');
      expect(result.score).toBe(0.78);
      // Should NOT have called LLM
      expect(mockLLMClientInstance.generateWithToolLoop).not.toHaveBeenCalled();
    });

    it('keeps scoreReliable local by default when comprehensive has fewer than 6 dimensions', async () => {
      mockCreativeEvaluatorAssess.mockReturnValue(CREATIVE_ASSESS_RESULT_MINIMAL);

      const engine = new ScoringEngine();
      const result = await engine.scoreReliable(DEFAULT_INPUT);

      expect(result.strategy).toBe('comprehensive');
      expect(result.score).toBe(0.5);
      expect(mockLLMClientInstance.generateWithToolLoop).not.toHaveBeenCalled();
    });

    it('boosts with an explicit LLM when comprehensive has fewer than 6 dimensions', async () => {
      // Minimal result has only 2 dimensions (technical, creative)
      mockCreativeEvaluatorAssess.mockReturnValue(CREATIVE_ASSESS_RESULT_MINIMAL);
      mockLLMClientInstance.generateWithToolLoop.mockResolvedValue({
        success: true,
        content: '{"score":0.6,"technical":0.7,"creative":0.5,"novelty":0.4}',
      });

      const engine = new ScoringEngine('comprehensive', mockLLMClientInstance as any);
      const result = await engine.scoreReliable(DEFAULT_INPUT);

      expect(result.strategy).toBe('comprehensive+llm');
      expect(mockLLMClientInstance.generateWithToolLoop).toHaveBeenCalledTimes(1);
      // Dimensions should merge: comprehensive's 2 + LLM's contributions
      expect(result.dimensions.technical).toBe(0.7);
      expect(result.dimensions.creative).toBe(0.5);
      expect(result.dimensions.novelty).toBe(0.4);
    });

    it('merges issues from both comprehensive and LLM results', async () => {
      mockCreativeEvaluatorAssess.mockReturnValue({
        ...CREATIVE_ASSESS_RESULT_MINIMAL,
        issues: ['issue from comprehensive'],
      });
      mockLLMClientInstance.generateWithToolLoop.mockResolvedValue({
        success: true,
        content: '{"score":0.6,"technical":0.5,"suggestions":["LLM suggestion"]}',
      });

      const engine = new ScoringEngine('comprehensive', mockLLMClientInstance as any);
      const result = await engine.scoreReliable(DEFAULT_INPUT);

      expect(result.issues).toContain('issue from comprehensive');
      expect(result.issues).toContain('LLM suggestion');
    });

    it('returns comprehensive result if LLM strategy is not available', async () => {
      mockCreativeEvaluatorAssess.mockReturnValue(CREATIVE_ASSESS_RESULT_MINIMAL);
      const engine = new ScoringEngine();
      engine.unregister('llm');

      const result = await engine.scoreReliable(DEFAULT_INPUT);

      expect(result.strategy).toBe('comprehensive');
      expect(result.score).toBe(0.5);
    });

    it('returns comprehensive result if LLM boost throws', async () => {
      mockCreativeEvaluatorAssess.mockReturnValue(CREATIVE_ASSESS_RESULT_MINIMAL);

      const engine = new ScoringEngine('llm');
      // Replace the LLM strategy with one that throws synchronously
      engine.register({
        name: 'llm',
        score() {
          throw new Error('catastrophic LLM failure');
        },
      });

      const result = await engine.scoreReliable(DEFAULT_INPUT);

      expect(result.strategy).toBe('comprehensive');
      expect(result.score).toBe(0.5);
      expect(mockLoggerWarn).toHaveBeenCalledWith(
        'ScoringEngine',
        'LLM score boost failed, returning heuristic result:',
        'catastrophic LLM failure',
      );
    });
  });

  // -------------------------------------------------------------------------
  // Error paths
  // -------------------------------------------------------------------------
  describe('error paths', () => {
    it('score() with empty string output does not throw', async () => {
      mockCreativeEvaluatorAssess.mockReturnValue(CREATIVE_ASSESS_RESULT);
      const engine = new ScoringEngine('comprehensive');
      const result = await engine.score({ output: '' });
      expect(result.score).toBe(0.78);
    });

    it('score() with null-like domain defaults correctly', async () => {
      mockQuickScore.mockReturnValue(0.5);
      const engine = new ScoringEngine('keyword');
      const result = await engine.score({ output: 'test' });
      expect(mockQuickScore).toHaveBeenCalledWith('test', Domain.EMPTY);
      expect(result.score).toBe(0.5);
    });

    it('registering over 20 strategies works without errors', () => {
      const engine = new ScoringEngine();
      for (let i = 0; i < 20; i++) {
        engine.register({
          name: `stress-${i}`,
          score: () => ({ score: i / 20, dimensions: {}, strategy: `stress-${i}` }),
        });
      }
      expect(engine.listStrategies().length).toBeGreaterThanOrEqual(27); // 7 built-in + 3 aliases + 20
    });
  });

  // -------------------------------------------------------------------------
  // scoreRenderedEvidence()
  // -------------------------------------------------------------------------
  describe('scoreRenderedEvidence()', () => {
    it('returns infra failure when evidence.infraUnavailable is true', async () => {
      const result = await scoreRenderedEvidence(
        { timingMs: 0, infraUnavailable: true, candidateFailure: false },
        'code',
        'brief',
      );
      expect(result.score).toBe(0);
      expect(result.confidence).toBe(0);
      expect(result.failureClass).toBe('infra');
    });

    it('returns render failure when evidence.candidateFailure is true', async () => {
      const result = await scoreRenderedEvidence(
        { timingMs: 100, infraUnavailable: false, candidateFailure: true },
        'code',
        'brief',
      );
      expect(result.score).toBe(0);
      expect(result.confidence).toBe(1);
      expect(result.failureClass).toBe('render');
      expect(result.repairAdvice).toEqual({
        issue: 'Rendered output failed to produce a valid artifact (blank screen, compile error, or timeout)',
        fix: 'Fix syntax errors, ensure all required imports/libraries are loaded, and verify the code runs without runtime exceptions.',
        constraint: 'Return a complete, runnable artifact.',
      });
    });

    it('names the thrown message in the repair advice when the piece threw', async () => {
      const result = await scoreRenderedEvidence(
        { timingMs: 100, infraUnavailable: false, candidateFailure: true,
          failure: 'The page threw: gsap is not defined' },
        'code',
        'brief',
      );
      expect(result.repairAdvice?.issue).toBe('The artwork failed to render: The page threw: gsap is not defined');
    });

    it('returns fallback evaluation when no LLM is available', async () => {
      const { LLMClient } = await import('../../../src/llm/LLMClient.js');
      vi.mocked(LLMClient).mockImplementationOnce(function () {
        throw new Error('missing evaluator config');
      } as any);

      const result = await scoreRenderedEvidence(
        { timingMs: 100, infraUnavailable: false, candidateFailure: false },
        'code',
        'brief',
      );
      expect(result.score).toBe(0.5);
      expect(result.confidence).toBe(0);
      expect(result.failureClass).toBe('scorer');
      expect(result.repairAdvice).toEqual({
        issue: 'Evaluator LLM is unavailable for rendered-evidence scoring',
        fix: 'Set ANTHROPIC_API_KEY (or SINTER_LLM_BASE_URL / SINTER_LLM_MODEL for a custom endpoint), or switch to legacy evaluation mode',
        constraint: 'Evaluator LLM must be reachable for rendered-evidence scoring',
      });
    });

    it('returns render failure when runtime perception evidence is not human-perceivable', async () => {
      const fakeLLM = new (await import('../../../src/llm/LLMClient.js')).LLMClient({ role: 'evaluator' });
      const result = await scoreRenderedEvidence(
        {
          timingMs: 200,
          infraUnavailable: false,
          candidateFailure: false,
          audio: { success: false, error: 'No audio captured during render window', durationSeconds: 2 },
        },
        'setcps(1)',
        'make a Strudel pattern',
        fakeLLM,
        'strudel',
      );

      expect(result.score).toBe(0);
      expect(result.confidence).toBe(1);
      expect(result.failureClass).toBe('render');
      expect(result.repairAdvice?.issue).toContain('audio.unintended-silence');
      expect(mockLLMClientInstance.generate).not.toHaveBeenCalled();
      expect(mockLLMClientInstance.generateWithImages).not.toHaveBeenCalled();
    });

    it('fails closed with identity-preserving advice for clipped rendered evidence', async () => {
      const fakeLLM = new (await import('../../../src/llm/LLMClient.js')).LLMClient({ role: 'evaluator' });
      const result = await scoreRenderedEvidence({
        timingMs: 200,
        infraUnavailable: false,
        candidateFailure: false,
        renderMeasure: {
          verdict: 'highlight-clipped', meanLuminance: 0.467, brightFraction: 0.388,
          darkFraction: 0.147, clippedHighlightFraction: 0.186, brightnessStd: 86.39,
        },
      }, 'function setup() {}', 'preserve the composition', fakeLLM, 'p5');

      expect(result.score).toBe(0);
      expect(result.failureClass).toBe('render');
      expect(result.repairAdvice?.issue).toContain('clipped=0.186');
      expect(result.repairAdvice?.fix).toContain('preserving the existing composition');
      expect(mockLLMClientInstance.generate).not.toHaveBeenCalled();
      expect(mockLLMClientInstance.generateWithImages).not.toHaveBeenCalled();
    });

    it('never grades audio on its player-shell pixels (L3-08): a clipped shell still reaches the judge unpenalised', async () => {
      mockLLMClientInstance.generate.mockResolvedValue({
        code: '{"score":0.85,"confidence":0.9,"reasoning":"Good"}',
        success: true,
      });
      const fakeLLM = new (await import('../../../src/llm/LLMClient.js')).LLMClient({ role: 'evaluator' });
      const result = await scoreRenderedEvidence({
        timingMs: 200, infraUnavailable: false, candidateFailure: false,
        audio: { success: true, durationSeconds: 2, peakAmplitude: 0.4, rmsAmplitude: 0.1 },
        renderMeasure: { verdict: 'highlight-clipped', meanLuminance: 0.467, brightFraction: 0.388,
          darkFraction: 0.147, clippedHighlightFraction: 0.186, brightnessStd: 86.39 },
      }, 'Tone.Transport.start()', 'a slow arpeggio', fakeLLM, 'tone');
      expect(result.score).toBe(0.85);
      expect(result.failureClass).toBe('none');
    });

    it('L3-07: tells the judge how far piece time got when the arc budget ran out', async () => {
      mockLLMClientInstance.generate.mockResolvedValue({
        code: '{"score":0.7,"confidence":0.9,"reasoning":"ok"}', success: true,
      });
      const fakeLLM = new (await import('../../../src/llm/LLMClient.js')).LLMClient({ role: 'evaluator' });
      await scoreRenderedEvidence({ timingMs: 200, infraUnavailable: false, candidateFailure: false,
        arc: { horizonMs: 8000, reachedMs: 2500, wallMs: 3000 } }, 'function setup() {}', 'a sketch', fakeLLM);
      const sent = JSON.stringify(mockLLMClientInstance.generate.mock.calls.at(-1));
      expect(sent).toContain('piece time 2500 of 8000 ms');
      expect(sent).toContain('arc budget ran out');
    });

    it('uses provided LLM and parses JSON response', async () => {
      mockLLMClientInstance.generate.mockResolvedValue({
        code: '{"score":0.85,"confidence":0.9,"reasoning":"Good"}',
        success: true,
      });
      const fakeLLM = new (await import('../../../src/llm/LLMClient.js')).LLMClient({ role: 'evaluator' });
      const result = await scoreRenderedEvidence(
        { timingMs: 200, infraUnavailable: false, candidateFailure: false },
        'function setup() {}',
        'make a sketch',
        fakeLLM,
      );
      expect(result.score).toBe(0.85);
      expect(result.confidence).toBe(0.9);
      expect(result.failureClass).toBe('none');
    });

    it('accepts the first balanced JSON object when evaluator adds trailing output', async () => {
      mockLLMClientInstance.generate.mockResolvedValue({
        code: '{"score":0.81,"confidence":0.9,"reasoning":"Uses {nested} text"}\n{"trace":"ignored"}',
        success: true,
      });
      const fakeLLM = new (await import('../../../src/llm/LLMClient.js')).LLMClient({ role: 'evaluator' });
      const result = await scoreRenderedEvidence(
        { timingMs: 200, infraUnavailable: false, candidateFailure: false },
        'code', 'brief', fakeLLM,
      );
      expect(result.score).toBe(0.81);
      expect(result.reasoning).toBe('Uses {nested} text');
      expect(result.failureClass).toBe('none');
    });

    it('applies learned primordial dimensions to rendered scoring', async () => {
      mockLLMClientInstance.generate.mockResolvedValue({
        code: JSON.stringify({ score: 0.99, confidence: 0.9, dimensions: {
          cohesion: 0.9, structuralDepth: 0.8, spatialEmbodiment: 0.78, materiality: 0.75, motionPurpose: 0.7,
          composition: 0.8, palette: 0.7, finish: 0.6,
        } }),
        success: true,
      });
      const fakeLLM = new (await import('../../../src/llm/LLMClient.js')).LLMClient({ role: 'evaluator' });
      const result = await scoreRenderedEvidence(
        { timingMs: 200, infraUnavailable: false, candidateFailure: false },
        'function setup() {}',
        'make a sketch',
        fakeLLM,
      );

      expect(result.score).toBeCloseTo(0.75375, 8);
      expect(result.dimensionScores?.structuralDepth).toBe(0.8);
      expect(result.calibrationDigest).toMatch(/^[a-f0-9]{64}$/);
      expect(mockLLMClientInstance.generate.mock.calls.at(-1)?.[0])
        .toContain('motionPurpose: movement reveals form');
    });

    it('caps rendered score and emits repair feedback for measured washout', async () => {
      mockLLMClientInstance.generate.mockResolvedValue({
        code: '{"score":0.9,"confidence":0.8,"reasoning":"Looks polished"}',
        success: true,
      });
      const fakeLLM = new (await import('../../../src/llm/LLMClient.js')).LLMClient({ role: 'evaluator' });
      const result = await scoreRenderedEvidence(
        {
          timingMs: 200,
          infraUnavailable: false,
          candidateFailure: false,
          renderMeasure: { verdict: 'washout', meanLuminance: 0.88, brightFraction: 0.95, darkFraction: 0, brightnessStd: 0.04 },
        },
        'function setup() {}',
        'make a visible sketch',
        fakeLLM,
      );

      expect(result.score).toBeCloseTo(0.54, 5);
      expect(result.renderMeasure?.verdict).toBe('washout');
      expect(result.repairAdvice?.issue).toContain('verdict=washout');
      expect(result.reasoning).toContain('Measured render penalty applied');
      expect(mockLLMClientInstance.generate).toHaveBeenCalledWith(
        expect.any(String),
        expect.stringContaining('Render measure: verdict=washout, mean=0.880, bright=0.950, dark=0.000, std=0.04'),
        expect.any(AbortSignal),
        true,
        undefined,
        { jsonMode: true },
      );
    });

    it('caps a judge-praised overmixed frame and feeds painter-language repair advice back', async () => {
      mockLLMClientInstance.generate.mockResolvedValue({
        code: '{"score":0.9,"confidence":0.8,"reasoning":"Palette matches the brief"}',
        success: true,
      });
      const fakeLLM = new (await import('../../../src/llm/LLMClient.js')).LLMClient({ role: 'evaluator' });
      const result = await scoreRenderedEvidence(
        {
          timingMs: 200,
          infraUnavailable: false,
          candidateFailure: false,
          renderMeasure: {
            verdict: 'ok', meanLuminance: 0.3, brightFraction: 0.1, darkFraction: 0.2, brightnessStd: 30,
            valueStructure: { lightP98: 0.5, lightP02: 0.2, chromaP95: 0.08, muddyHueShare: 0.9, overmixed: true },
          },
        },
        'function setup() {}',
        'make a visible sketch',
        fakeLLM,
      );

      expect(result.score).toBeLessThanOrEqual(0.29);
      expect(result.repairAdvice?.issue).toContain('Overmixed / lost value structure');
      expect(result.reasoning).toContain('Overmixed / lost value structure');
    });

    it('does not cap scores for ok render measures', async () => {
      mockLLMClientInstance.generate.mockResolvedValue({
        code: '{"score":0.9,"confidence":0.8,"reasoning":"Balanced frame"}',
        success: true,
      });
      const fakeLLM = new (await import('../../../src/llm/LLMClient.js')).LLMClient({ role: 'evaluator' });
      const result = await scoreRenderedEvidence(
        {
          timingMs: 200,
          infraUnavailable: false,
          candidateFailure: false,
          renderMeasure: { verdict: 'ok', meanLuminance: 0.5, brightFraction: 0.3, darkFraction: 0.2, brightnessStd: 0.25 },
        },
        'function setup() {}',
        'make a visible sketch',
        fakeLLM,
      );

      expect(result.score).toBe(0.9);
      expect(result.repairAdvice).toBeUndefined();
      expect(result.renderMeasure?.verdict).toBe('ok');
    });

    describe('alive glitch is not broken (owner-thumbed mimo hydra pieces)', () => {
      const b64 = (name: string) => readFileSync(
        new URL(`../../fixtures/glitch-alive/${name}.png`, import.meta.url),
      ).toString('base64');
      const shot = (name: string) => ({ mimeType: 'image/png', dataBase64: b64(name), width: 640, height: 400 });
      const score = async (take: string, judged: number) => {
        const judge = {
          code: `{"score":${judged},"confidence":0.8,"reasoning":"corrupted pixel static, broken feedback chain"}`,
          success: true,
        };
        mockLLMClientInstance.generate.mockResolvedValue(judge);
        mockLLMClientInstance.generateWithImages.mockResolvedValue(judge);
        const fakeLLM = new (await import('../../../src/llm/LLMClient.js')).LLMClient({ role: 'evaluator' });
        return scoreRenderedEvidence(
          {
            timingMs: 200, infraUnavailable: false, candidateFailure: false,
            screenshot: shot(`${take}-early`), lateScreenshot: shot(`${take}-late`),
          },
          'noise().out()',
          'a hydra piece',
          fakeLLM,
        );
      };

      it('lifts hydra-organic-xhigh-r2 (judged 0.10) out of the broken band', async () => {
        const result = await score('organic-xhigh-r2-r3', 0.1);
        expect(meetsQualityFloor(result.score)).toBe(true);
        expect(result.score).toBeLessThan(JUDGE_PASSING_THRESHOLD);
        expect(result.reasoning).toContain('Alive glitch');
      });

      it('lifts hydra-feedback-high-r2 (judged 0.31) out of the broken band', async () => {
        const result = await score('feedback-high-r2-r3', 0.31);
        expect(meetsQualityFloor(result.score)).toBe(true);
      });

      it('leaves a judged score above the floor untouched', async () => {
        expect((await score('feedback-high-r2-r3', 0.72)).score).toBe(0.72);
      });

      it('still fails a real near-uniform frame from the same runs', async () => {
        const result = await score('organic-xhigh-r2-r2', 0.1);
        expect(meetsQualityFloor(result.score)).toBe(false);
        expect(result.reasoning).not.toContain('Alive glitch');
      });

      it('still fails a frozen glitch frame', async () => {
        const judge = { code: '{"score":0.1,"confidence":0.8,"reasoning":"static"}', success: true };
        mockLLMClientInstance.generate.mockResolvedValue(judge);
        mockLLMClientInstance.generateWithImages.mockResolvedValue(judge);
        const fakeLLM = new (await import('../../../src/llm/LLMClient.js')).LLMClient({ role: 'evaluator' });
        const frame = shot('organic-xhigh-r2-r3-late');
        const result = await scoreRenderedEvidence(
          { timingMs: 200, infraUnavailable: false, candidateFailure: false, screenshot: frame, lateScreenshot: frame },
          'noise().out()', 'a hydra piece', fakeLLM,
        );
        expect(meetsQualityFloor(result.score)).toBe(false);
      });
    });

    describe('judge-emitted brief difficulty', () => {
      const run = async (reply: string) => {
        mockLLMClientInstance.generate.mockResolvedValue({ code: reply, success: true });
        const fakeLLM = new (await import('../../../src/llm/LLMClient.js')).LLMClient({ role: 'evaluator' });
        return scoreRenderedEvidence(
          { timingMs: 200, infraUnavailable: false, candidateFailure: false }, 'function setup() {}', 'a hard brief', fakeLLM);
      };

      it('carries the judge\'s difficulty as a named 1-10 integer field', async () => {
        expect((await run('{"score":0.8,"confidence":0.8,"reasoning":"ok","difficulty":7}')).difficulty).toBe(7);
      });

      it('rounds and clamps to 1-10, and accepts a numeric string', async () => {
        expect((await run('{"score":0.8,"confidence":0.8,"difficulty":9.6}')).difficulty).toBe(10);
        expect((await run('{"score":0.8,"confidence":0.8,"difficulty":0}')).difficulty).toBe(1);
        expect((await run('{"score":0.8,"confidence":0.8,"difficulty":42}')).difficulty).toBe(10);
        expect((await run('{"score":0.8,"confidence":0.8,"difficulty":"4"}')).difficulty).toBe(4);
      });

      it('leaves difficulty absent when the judge gave none or a non-number, never a default', async () => {
        expect('difficulty' in (await run('{"score":0.8,"confidence":0.8}'))).toBe(false);
        expect('difficulty' in (await run('{"score":0.8,"confidence":0.8,"difficulty":"hard"}'))).toBe(false);
        expect('difficulty' in (await run('{"score":0.8,"confidence":0.8,"difficulty":null}'))).toBe(false);
      });

      it('asks for it in both judge prompts, as a rating of the brief not the artwork', async () => {
        await run('{"score":0.8,"confidence":0.8,"difficulty":3}');
        const system = String(mockLLMClientInstance.generate.mock.calls.at(-1)?.[0]);
        expect(system).toMatch(/difficulty/);
        expect(system).toMatch(/BRIEF/);
      });

      it('does not change the score', async () => {
        const a = await run('{"score":0.66,"confidence":0.8,"difficulty":9}');
        const b = await run('{"score":0.66,"confidence":0.8}');
        expect(a.score).toBe(b.score);
      });
    });

    it('does not apply a render-measure penalty when measurement is unavailable', async () => {
      mockLLMClientInstance.generate.mockResolvedValue({
        code: '{"score":0.9,"confidence":0.8,"reasoning":"Scored without pixels"}',
        success: true,
      });
      const fakeLLM = new (await import('../../../src/llm/LLMClient.js')).LLMClient({ role: 'evaluator' });
      const result = await scoreRenderedEvidence(
        { timingMs: 200, infraUnavailable: false, candidateFailure: false },
        'function setup() {}',
        'make a visible sketch',
        fakeLLM,
      );

      expect(result.score).toBe(0.9);
      expect(result.renderMeasure).toBeUndefined();
    });

    it('does not penalize when screenshot measurement cannot be decoded', async () => {
      mockLLMClientInstance.generateWithImages.mockResolvedValue({
        code: '{"score":0.9,"confidence":0.8,"reasoning":"Evaluator still judged the attachment path"}',
        success: true,
      });
      const fakeLLM = new (await import('../../../src/llm/LLMClient.js')).LLMClient({ role: 'evaluator' });
      const result = await scoreRenderedEvidence(
        {
          timingMs: 200,
          infraUnavailable: false,
          candidateFailure: false,
          screenshot: { mimeType: 'image/png', dataBase64: 'not-a-png', width: 2, height: 2 },
        },
        'function setup() {}',
        'make a visible sketch',
        fakeLLM,
      );

      expect(result.score).toBe(0.9);
      expect(result.renderMeasure).toBeUndefined();
    });

    it('sends screenshot payload through the multimodal evaluator path', async () => {
      mockLLMClientInstance.generateWithImages.mockResolvedValue({
        code: '{"score":0.9,"confidence":0.95,"reasoning":"Visible output matches the brief"}',
        success: true,
      });
      const fakeLLM = new (await import('../../../src/llm/LLMClient.js')).LLMClient({ role: 'evaluator' });
      const result = await scoreRenderedEvidence(
        {
          timingMs: 200,
          infraUnavailable: false,
          candidateFailure: false,
          screenshotRef: 'screenshot',
          screenshot: {
            mimeType: 'image/png',
            dataBase64: 'iVBORw0KGgo=',
            width: 2,
            height: 2,
          },
        },
        'function setup() {}',
        'make a visible sketch',
        fakeLLM,
      );

      expect(result.score).toBe(0.9);
      expect(mockLLMClientInstance.generate).not.toHaveBeenCalled();
      expect(mockLLMClientInstance.generateWithImages).toHaveBeenCalledWith(
        expect.stringContaining('visible rendered artifact first'),
        expect.stringContaining('Screenshot: attached image/png 2x2'),
        [{
          mimeType: 'image/png',
          dataBase64: 'iVBORw0KGgo=',
          width: 2,
          height: 2,
          label: 'rendered-artifact',
        }],
        expect.any(AbortSignal),
        true,
        { jsonMode: true },
      );
    });

    const cliEvidence = {
      timingMs: 200,
      infraUnavailable: false,
      candidateFailure: false,
      screenshot: { mimeType: 'image/png', dataBase64: 'iVBORw0KGgo=', width: 2, height: 2 },
    };

    it('sends the frames to a vision model on a Hermes seat (the gateway attaches them)', async () => {
      mockLLMClientInstance.getConfig.mockReturnValue({ model: 'claude-sonnet-5-5', provider: 'anthropic', baseUrl: 'cli://hermes/anthropic/medium' });
      mockLLMClientInstance.generateWithImages.mockResolvedValue({
        code: '{"score":0.8,"confidence":0.9,"reasoning":"Saw the frame"}', success: true,
      });
      const fakeLLM = new (await import('../../../src/llm/LLMClient.js')).LLMClient({ role: 'evaluator' });
      const result = await scoreRenderedEvidence(cliEvidence, '', 'make a visible sketch', fakeLLM);

      expect(result.score).toBe(0.8);
      expect(mockLLMClientInstance.generate).not.toHaveBeenCalled();
      expect(mockLLMClientInstance.generateWithImages.mock.calls[0][2][0].dataBase64).toBe('iVBORw0KGgo=');
    });

    it.each([
      ['a vision model behind a CLI that drops images', 'gpt-6-luna', 'cli://codex'],
      ['a text-only model on a Hermes seat', 'deepseek-v4.1-flash-1017', 'cli://hermes/deepseek/medium'],
    ])('judges text-only for %s', async (_label, model, baseUrl) => {
      mockLLMClientInstance.getConfig.mockReturnValue({ model, provider: 'cli', baseUrl });
      mockLLMClientInstance.generate.mockResolvedValue({
        code: '{"score":0.7,"confidence":0.6,"reasoning":"Judged from code and frame stats"}',
        success: true,
      });
      const fakeLLM = new (await import('../../../src/llm/LLMClient.js')).LLMClient({ role: 'evaluator' });
      const result = await scoreRenderedEvidence(cliEvidence, 'function setup() {}', 'make a visible sketch', fakeLLM);

      expect(result.score).toBe(0.7);
      expect(mockLLMClientInstance.generateWithImages).not.toHaveBeenCalled();
      expect(mockLLMClientInstance.generate).toHaveBeenCalledTimes(1);
    });

    it('sends early and late frames so motion can be judged', async () => {
      mockLLMClientInstance.generateWithImages.mockResolvedValue({
        code: '{"score":0.8,"confidence":0.9}', success: true,
      });
      const fakeLLM = new (await import('../../../src/llm/LLMClient.js')).LLMClient({ role: 'evaluator' });
      await scoreRenderedEvidence({
        timingMs: 200, infraUnavailable: false, candidateFailure: false,
        screenshot: { mimeType: 'image/png', dataBase64: 'early', width: 2, height: 2 },
        lateScreenshot: { mimeType: 'image/png', dataBase64: 'late', width: 2, height: 2 },
      }, 'code', 'brief', fakeLLM);

      const call = mockLLMClientInstance.generateWithImages.mock.calls.at(-1)!;
      expect(call[1]).toContain('Late screenshot: attached image/png 2x2');
      expect(call[2]).toEqual([
        expect.objectContaining({ dataBase64: 'early', label: 'rendered-artifact' }),
        expect.objectContaining({ dataBase64: 'late', label: 'rendered-artifact-late' }),
      ]);
    });

    it('normalizes oversized rendered frames before provider transport', async () => {
      const { default: sharp } = await import('sharp');
      const png = await sharp(randomBytes(768 * 768 * 3), {
        raw: { width: 768, height: 768, channels: 3 },
      }).png().toBuffer();
      mockLLMClientInstance.generateWithImages.mockResolvedValue({
        code: '{"score":0.8,"confidence":0.9}', success: true,
      });
      const fakeLLM = new (await import('../../../src/llm/LLMClient.js')).LLMClient({ role: 'evaluator' });

      await scoreRenderedEvidence({
        timingMs: 200, infraUnavailable: false, candidateFailure: false,
        screenshot: { mimeType: 'image/png', dataBase64: png.toString('base64'), width: 768, height: 768 },
      }, 'code', 'brief', fakeLLM);

      const image = mockLLMClientInstance.generateWithImages.mock.calls.at(-1)![2][0];
      expect(image).toMatchObject({ mimeType: 'image/jpeg', label: 'rendered-artifact-normalized' });
      expect(image.dataBase64.length).toBeLessThan(500_000);
    });

    it('bounds a hanging evaluator call and degrades to failureClass scorer', async () => {
      // Evaluator never resolves — the rendered-evidence timeout (1s in test env)
      // must convert the hang into a bounded degraded result instead of stalling
      // the loop for the full RetryManager worst case (~13min).
      mockLLMClientInstance.generateWithImages.mockImplementation(() => new Promise(() => undefined));
      const fakeLLM = new (await import('../../../src/llm/LLMClient.js')).LLMClient({ role: 'evaluator' });
      const startedAt = Date.now();
      const result = await scoreRenderedEvidence(
        {
          timingMs: 200,
          infraUnavailable: false,
          candidateFailure: false,
          screenshotRef: 'screenshot',
          screenshot: {
            mimeType: 'image/png',
            dataBase64: 'iVBORw0KGgo=',
            width: 2,
            height: 2,
          },
        },
        'function setup() {}',
        'make a visible sketch',
        fakeLLM,
      );

      expect(Date.now() - startedAt).toBeLessThan(5000);
      expect(result.score).toBe(0.5);
      expect(result.confidence).toBe(0);
      expect(result.failureClass).toBe('scorer');
    });

    it('honors an action-authorized timeout beyond the cloud default', () => {
      expect(renderedEvidenceScoreTimeoutMs(false, 300_000)).toBe(300_000);
    });

    it('gives CLI seats and local inference the long scoring budget, cloud APIs the short one', () => {
      expect(isSlowEvaluatorProvider('cli')).toBe(true);
      expect(isSlowEvaluatorProvider('Ollama')).toBe(true);
      expect(isSlowEvaluatorProvider('lmstudio')).toBe(true);
      expect(isSlowEvaluatorProvider('anthropic')).toBe(false);
      expect(isSlowEvaluatorProvider(undefined)).toBe(false);
      expect(isSlowEvaluatorProvider('')).toBe(false);
    });

    it('parses repairAdvice from LLM response when present', async () => {
      mockLLMClientInstance.generate.mockResolvedValue({
        code: '{"score":0.4,"confidence":0.8,"reasoning":"Weak","repairAdvice":{"issue":"Missing setup()","fix":"Add setup and draw functions","constraint":"Use p5.js conventions"}}',
        success: true,
      });
      const fakeLLM = new (await import('../../../src/llm/LLMClient.js')).LLMClient({ role: 'evaluator' });
      const result = await scoreRenderedEvidence(
        { timingMs: 200, infraUnavailable: false, candidateFailure: false },
        'code',
        'brief',
        fakeLLM,
      );
      expect(result.score).toBe(0.4);
      expect(result.confidence).toBe(0.8);
      expect(result.repairAdvice).toEqual({
        issue: 'Missing setup()',
        fix: 'Add setup and draw functions',
        constraint: 'Use p5.js conventions',
      });
    });

    it('gracefully ignores malformed repairAdvice from LLM response', async () => {
      mockLLMClientInstance.generate.mockResolvedValue({
        code: '{"score":0.6,"confidence":0.7,"reasoning":"OK","repairAdvice":"bad"}',
        success: true,
      });
      const fakeLLM = new (await import('../../../src/llm/LLMClient.js')).LLMClient({ role: 'evaluator' });
      const result = await scoreRenderedEvidence(
        { timingMs: 200, infraUnavailable: false, candidateFailure: false },
        'code',
        'brief',
        fakeLLM,
      );
      expect(result.score).toBe(0.6);
      expect(result.confidence).toBe(0.7);
      expect(result.repairAdvice).toBeUndefined();
    });

    it('clamps score and confidence to [0,1]', async () => {
      mockLLMClientInstance.generate.mockResolvedValue({
        code: '{"score":1.5,"confidence":-0.2}',
        success: true,
      });
      const fakeLLM = new (await import('../../../src/llm/LLMClient.js')).LLMClient({ role: 'evaluator' });
      const result = await scoreRenderedEvidence(
        { timingMs: 200, infraUnavailable: false, candidateFailure: false },
        'code',
        'brief',
        fakeLLM,
      );
      expect(result.score).toBe(1);
      expect(result.confidence).toBe(0);
      expect(result.failureClass).toBe('none');
    });

    it('returns fallback evaluation when LLM response has no JSON object', async () => {
      mockLLMClientInstance.generate.mockResolvedValue({
        code: 'No JSON here',
        success: true,
      });
      const fakeLLM = new (await import('../../../src/llm/LLMClient.js')).LLMClient({ role: 'evaluator' });
      const result = await scoreRenderedEvidence(
        { timingMs: 200, infraUnavailable: false, candidateFailure: false },
        'code',
        'brief',
        fakeLLM,
      );
      expect(result.score).toBe(0.5);
      expect(result.confidence).toBe(0);
      expect(result.failureClass).toBe('parse');
      expect(result.repairAdvice).toEqual({
        issue: 'Evaluator LLM response could not be parsed',
        fix: 'Retry the evaluation or verify the evaluator model returns the requested JSON verdict',
        constraint: 'Evaluator must return a parseable JSON object with a score and a confidence',
      });
      expect(result.scoreState).toBe('unscored');
    });

    // Sol L3-02: structurally valid JSON that carries no verdict used to become a healthy 0.5 / 0.5.
    it.each([
      ['an empty object', '{}'],
      ['string-typed score', '{"score":"high","confidence":0.9}'],
      ['a score without a confidence', '{"score":0.8}'],
      ['a truncated object', '{"score":0.8,"confid'],
    ])('leaves %s unscored, never a default grade', async (_label, reply) => {
      mockLLMClientInstance.generate.mockResolvedValue({ code: reply, success: true });
      const fakeLLM = new (await import('../../../src/llm/LLMClient.js')).LLMClient({ role: 'evaluator' });
      const result = await scoreRenderedEvidence(
        { timingMs: 200, infraUnavailable: false, candidateFailure: false },
        'code', 'brief', fakeLLM,
      );
      expect(result.scoreState).toBe('unscored');
      expect(result.confidence).toBe(0);
      expect(result.failureClass).toBe('parse');
      expect(result.unscoredReason).toMatch(/parse|verdict|JSON|score/i);
    });

    it('still grades a complete verdict as scored', async () => {
      mockLLMClientInstance.generate.mockResolvedValue({
        code: '{"score":0.8,"confidence":0.9,"reasoning":"ok"}', success: true,
      });
      const fakeLLM = new (await import('../../../src/llm/LLMClient.js')).LLMClient({ role: 'evaluator' });
      const result = await scoreRenderedEvidence(
        { timingMs: 200, infraUnavailable: false, candidateFailure: false },
        'code', 'brief', fakeLLM,
      );
      expect(result.scoreState).toBeUndefined();
      expect(result.score).toBeCloseTo(0.8, 5);
      expect(result.confidence).toBeCloseTo(0.9, 5);
    });

    it('names a slow evaluator, not the network, when scoring times out', async () => {
      mockLLMClientInstance.generate.mockReturnValue(new Promise(() => undefined));
      const fakeLLM = new (await import('../../../src/llm/LLMClient.js')).LLMClient({ role: 'evaluator' });
      const result = await scoreRenderedEvidence(
        { timingMs: 200, infraUnavailable: false, candidateFailure: false },
        'code',
        'brief',
        fakeLLM,
        undefined,
        { timeoutMs: 20 },
      );
      expect(result.failureClass).toBe('scorer');
      expect(result.confidence).toBe(0);
      expect(result.repairAdvice?.issue).toMatch(/^Evaluator \S+ did not answer within 20ms$/);
      expect(result.repairAdvice?.fix).toBe('Bind a faster evaluator seat (a flash/vision model such as glm-5.3-flash) or raise LIMINAL_RENDERED_SCORE_TIMEOUT_MS');
    });

    it('marks a timed-out evaluation unscored and says which limit fired (#709)', async () => {
      mockLLMClientInstance.generate.mockReturnValue(new Promise(() => undefined));
      const fakeLLM = new (await import('../../../src/llm/LLMClient.js')).LLMClient({ role: 'evaluator' });
      const result = await scoreRenderedEvidence(
        { timingMs: 200, infraUnavailable: false, candidateFailure: false },
        'code',
        'brief',
        fakeLLM,
        undefined,
        { timeoutMs: 20 },
      );
      expect(result.scoreState).toBe('unscored');
      expect(result.unscoredReason).toMatch(/^evaluator \S+ timed out after 20ms \(LIMINAL_RENDERED_SCORE_TIMEOUT_MS\)$/);
      expect(result.confidence).toBe(0);
      expect(isEvaluationDegraded(result.confidence, result.failureClass)).toBe(true);
      expect(isHonestFitnessScore(result.confidence, result.failureClass)).toBe(false);
    });

    it('retries a stalled evaluator once and keeps the real score', async () => {
      mockLLMClientInstance.generate.mockReset();
      mockLLMClientInstance.generate
        .mockReturnValueOnce(new Promise(() => undefined))
        .mockResolvedValueOnce({ code: '{"score":0.7,"confidence":0.9,"reasoning":"fine"}', success: true });
      const fakeLLM = new (await import('../../../src/llm/LLMClient.js')).LLMClient({ role: 'evaluator' });
      const result = await scoreRenderedEvidence(
        { timingMs: 200, infraUnavailable: false, candidateFailure: false },
        'code', 'brief', fakeLLM, undefined, { timeoutMs: 20 },
      );
      expect(mockLLMClientInstance.generate).toHaveBeenCalledTimes(2);
      expect(result.scoreState).toBeUndefined();
      expect(result.confidence).toBe(0.9);
    });

    it('gives up after the one retry when the evaluator stalls again', async () => {
      mockLLMClientInstance.generate.mockReset();
      mockLLMClientInstance.generate.mockReturnValue(new Promise(() => undefined));
      const fakeLLM = new (await import('../../../src/llm/LLMClient.js')).LLMClient({ role: 'evaluator' });
      const result = await scoreRenderedEvidence(
        { timingMs: 200, infraUnavailable: false, candidateFailure: false },
        'code', 'brief', fakeLLM, undefined, { timeoutMs: 20 },
      );
      expect(mockLLMClientInstance.generate).toHaveBeenCalledTimes(2);
      expect(result.scoreState).toBe('unscored');
    });

    it('aborts the stalled evaluator call when the attempt times out', async () => {
      const signals: AbortSignal[] = [];
      mockLLMClientInstance.generate.mockReset();
      mockLLMClientInstance.generate.mockImplementation((_system: string, _user: string, signal?: AbortSignal) => {
        signals.push(signal!);
        return new Promise(() => undefined);
      });
      const fakeLLM = new (await import('../../../src/llm/LLMClient.js')).LLMClient({ role: 'evaluator' });
      await scoreRenderedEvidence(
        { timingMs: 200, infraUnavailable: false, candidateFailure: false },
        'code', 'brief', fakeLLM, undefined, { timeoutMs: 20 },
      );

      expect(signals).toHaveLength(2);
      expect(signals.every(signal => signal.aborted)).toBe(true);
      expect(signals[0].reason.message).toMatch(/^LLM call timed out after 20ms$/);
    });

    it('does not retry a stalled evaluator when the deadline leaves less than a full attempt', async () => {
      mockLLMClientInstance.generate.mockReset();
      mockLLMClientInstance.generate.mockReturnValue(new Promise(() => undefined));
      const fakeLLM = new (await import('../../../src/llm/LLMClient.js')).LLMClient({ role: 'evaluator' });
      const result = await scoreRenderedEvidence(
        { timingMs: 200, infraUnavailable: false, candidateFailure: false },
        'code', 'brief', fakeLLM, undefined,
        { timeoutMs: 20, deadlineAt: Date.now() + 30 },
      );

      expect(mockLLMClientInstance.generate).toHaveBeenCalledTimes(1);
      expect(result.scoreState).toBe('unscored');
    });

    it('does not retry an evaluator error that is not a timeout', async () => {
      mockLLMClientInstance.generate.mockReset();
      mockLLMClientInstance.generate.mockRejectedValue(new Error('401 invalid key'));
      const fakeLLM = new (await import('../../../src/llm/LLMClient.js')).LLMClient({ role: 'evaluator' });
      await scoreRenderedEvidence(
        { timingMs: 200, infraUnavailable: false, candidateFailure: false },
        'code', 'brief', fakeLLM, undefined, { timeoutMs: 20 },
      );
      expect(mockLLMClientInstance.generate).toHaveBeenCalledTimes(1);
    });

    it('does not mark a successful evaluation unscored (#709)', async () => {
      mockLLMClientInstance.generate.mockResolvedValue({
        code: '{"score":0.7,"confidence":0.9,"reasoning":"fine"}',
        success: true,
      });
      const fakeLLM = new (await import('../../../src/llm/LLMClient.js')).LLMClient({ role: 'evaluator' });
      const result = await scoreRenderedEvidence(
        { timingMs: 200, infraUnavailable: false, candidateFailure: false },
        'code',
        'brief',
        fakeLLM,
      );
      expect(result.scoreState).toBeUndefined();
      expect(result.unscoredReason).toBeUndefined();
    });

    describe('evaluator timeout default (#709)', () => {
      afterEach(() => {
        vi.unstubAllEnvs();
      });

      it('gives a cloud evaluator 180 s, not 45 s, outside test mode', () => {
        vi.stubEnv('NODE_ENV', 'production');
        vi.stubEnv('LIMINAL_RENDERED_SCORE_TIMEOUT_MS', '');
        expect(renderedEvidenceScoreTimeoutMs(false)).toBe(180_000);
        expect(renderedEvidenceScoreTimeoutMs(true)).toBe(120_000);
      });

      it('lets LIMINAL_RENDERED_SCORE_TIMEOUT_MS and an explicit option override the default', () => {
        vi.stubEnv('NODE_ENV', 'production');
        vi.stubEnv('LIMINAL_RENDERED_SCORE_TIMEOUT_MS', '240000');
        expect(renderedEvidenceScoreTimeoutMs(false)).toBe(240_000);
        expect(renderedEvidenceScoreTimeoutMs(false, 90_000)).toBe(90_000);
      });
    });

    it('returns fallback evaluation when JSON.parse throws', async () => {
      mockLLMClientInstance.generate.mockResolvedValue({
        code: '{invalid json}',
        success: true,
      });
      const fakeLLM = new (await import('../../../src/llm/LLMClient.js')).LLMClient({ role: 'evaluator' });
      const result = await scoreRenderedEvidence(
        { timingMs: 200, infraUnavailable: false, candidateFailure: false },
        'code',
        'brief',
        fakeLLM,
      );
      expect(result.score).toBe(0.5);
      expect(result.confidence).toBe(0);
      expect(result.failureClass).toBe('scorer');
      expect(result.repairAdvice).toEqual({
        issue: 'Evaluator LLM scoring failed during execution',
        fix: 'Check network connectivity and evaluator credentials, or fall back to legacy evaluation mode',
        constraint: 'Evaluator LLM must complete successfully for rendered-evidence scoring',
      });
      expect(mockLoggerWarn).toHaveBeenCalledWith(
        'ScoringEngine',
        expect.stringMatching(/^Rendered evidence LLM scoring failed after \d+ms:$/),
        expect.anything(),
      );
    });
  });
});

describe('parseJudgeJson', () => {
  it('accepts a verdict whose notes quote ASCII-art backslashes', async () => {
    const { parseJudgeJson } = await import('../../../src/core/ScoringEngine.js');
    const raw = '{"technical":0.7,"notes":"the crucible rim /\\_/ and |\\ edge look wrong"}';
    expect(() => JSON.parse(raw)).toThrow();
    expect(parseJudgeJson(raw).technical).toBe(0.7);
  });
  it('leaves valid escapes alone and still rejects real garbage', async () => {
    const { parseJudgeJson } = await import('../../../src/core/ScoringEngine.js');
    expect(parseJudgeJson('{"a":"x\\ny\\\\z\\u00e9"}').a).toBe('x\ny\\zé');
    expect(() => parseJudgeJson('{"a":')).toThrow();
  });
});
