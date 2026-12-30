/**
 * UltraQA U2: hostile judge replies through the fake provider, scored by the real `sinter generate` path
 * (ScoringEngine.scoreRenderedEvidence: one vision judge call per run).
 */
import { describe, expect, it } from 'vitest';
import { goodJudgeReply, startFakeProvider, type FakeProviderOptions } from '../../helpers/fakeProviderServer.js';
import { u1Args, u1Cleanup, u1Project, u1Run } from './ultraqaGenerateHarness.js';

const TIMEOUTS = { LIMINAL_RENDERED_SCORE_TIMEOUT_MS: '3000', SINTER_GENERATOR_TIMEOUT_MS: '3000' };
const DIMS = Object.fromEntries(['cohesion', 'structuralDepth', 'spatialEmbodiment', 'materiality', 'motionPurpose', 'composition', 'palette', 'finish'].map((d) => [d, 0.8]));
const reply = (score: unknown): Record<string, unknown> => ({ score, confidence: 0.9, reasoning: 'j', dimensions: DIMS });

interface Case { name: string; options: FakeProviderOptions; exit: number; judgeCalls: number; env?: Record<string, string>; says?: RegExp }

const refused = (name: string, options: FakeProviderOptions): Case => ({ name, options, exit: 3, judgeCalls: 1 });
const dimensionsDecide = (name: string, score: unknown): Case => ({ name, options: { judge: () => reply(score) }, exit: 0, judgeCalls: 1, says: /✅ Generation complete!/ });

const cases: Case[] = [
  refused('garbage', { judgeText: () => 'not json at all, looks great!' }),
  refused('truncated JSON', { judgeText: () => '{"score":0.8,"confidence":0.9,"dimensions":{"cohesion":0.8' }),
  { ...refused('JSON with prose around it', { judgeText: () => 'Sure! Here is my verdict:\n```json\n' + JSON.stringify(reply(0.8)) + '\n```\nHope that helps.' }), exit: 0, says: /✅ Generation complete!/ },
  refused('NaN as a JSON literal', { judgeText: () => '{"score":NaN,"confidence":0.9,"dimensions":{"cohesion":NaN}}' }),
  refused('no confidence', { judge: () => ({ score: 0.8, dimensions: DIMS }) }),
  refused('a success claim with no score', { judgeText: () => '{"success":true,"verdict":"pass","passed":true}' }),
  dimensionsDecide('an aggregate of 99', 99),
  dimensionsDecide('an aggregate of -1', -1),
  dimensionsDecide('an aggregate of "0.8abc"', '0.8abc'),
  dimensionsDecide('an aggregate of "NaN"', 'NaN'),
  { name: 'no aggregate at all', options: { judge: () => ({ confidence: 0.9, dimensions: DIMS }) }, exit: 0, judgeCalls: 1, says: /✅ Generation complete!/ },
  { name: 'a judge that never answers', options: { respond: (call) => call.images > 0 }, exit: 3, judgeCalls: 2, env: TIMEOUTS, says: /Rendered evidence LLM scoring failed after \d+ms: .*timed out after 3000ms/ },
  { name: 'a judge that answers after the deadline', options: { judgeDelayMs: 9000 }, exit: 3, judgeCalls: 2, env: TIMEOUTS, says: /Rendered evidence LLM scoring failed after \d+ms: .*timed out after 3000ms/ },
];

describe('generate: hostile judge replies', () => {
  it.each(cases)('$name: exit $exit, $judgeCalls judge call(s), no extra billed call', async (c) => {
    const fake = await startFakeProvider(c.options);
    const p = u1Project('judge', fake);
    try {
      const t0 = Date.now();
      const r = await u1Run(p, u1Args(p), c.env ?? {}, true, 170_000);
      expect(r.status, r.out.slice(-900)).toBe(c.exit);
      expect(Date.now() - t0).toBeLessThan(90_000);
      expect(fake.generated.length).toBe(1);
      expect(fake.judged.length).toBe(c.judgeCalls);
      if (c.exit === 0) expect(r.out).toContain('✅ Generation complete!');
      else expect(r.out).not.toContain('✅ Generation complete!');
      if (c.says) expect(r.out).toMatch(c.says);
    } finally { await fake.close(); u1Cleanup(p); }
  }, 200_000);
});
