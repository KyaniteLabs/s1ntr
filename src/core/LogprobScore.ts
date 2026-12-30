import type { TokenLogprob } from '../llm/ProviderTypes.js';

export type ScoreMethod = 'logprob-expected' | 'written-integer';

export interface DigitLogprobEntry {
  readonly token: string;
  readonly logprob: number;
}

export interface ExpectedDigitResult {
  /** Expected digit in [0, 9]. */
  readonly expectedDigit: number;
  /** Normalized score in [0, 1] (`expectedDigit / 9`). */
  readonly score: number;
  /** Normalized probability mass for each digit `'0'`..`'9'`. */
  readonly distribution: Readonly<Record<string, number>>;
  /** Total raw `exp(logprob)` mass captured by digit tokens before renormalization. */
  readonly digitMass: number;
  /** Peak normalized digit probability (values near 1.0 indicate one-hot collapse). */
  readonly maxProb: number;
  /** Shannon entropy (in nats) of the normalized digit distribution. */
  readonly entropy: number;
  /** True when the distribution collapsed onto a single digit (`maxProb >= 0.999`). */
  readonly collapsed: boolean;
}

export interface LogprobScoreResult {
  readonly score: number;
  readonly scoreMethod: ScoreMethod;
  readonly distribution?: Readonly<Record<string, number>>;
  readonly expectedDigit?: number;
  readonly digitMass?: number;
  readonly entropy?: number;
  readonly collapsed?: boolean;
}

export interface TwoPassScoreResponse {
  readonly text: string;
  readonly reasoning?: string;
  readonly tokenLogprobs?: readonly TokenLogprob[];
  readonly topLogprobs?: readonly DigitLogprobEntry[];
}

export interface TwoPassEvidenceScoreParams {
  readonly observeSystemPrompt?: string;
  readonly observeUserPrompt: string;
  readonly scoreSystemPrompt?: string;
  readonly minMass?: number;
  readonly observe: (systemPrompt: string, userPrompt: string) => Promise<TwoPassScoreResponse>;
  readonly score: (systemPrompt: string, userPrompt: string) => Promise<TwoPassScoreResponse>;
}

export interface TwoPassEvidenceScoreResult extends LogprobScoreResult {
  readonly observations: string;
  readonly scrubbedObservations: string;
}

export const MIN_DIGIT_PROB_MASS = 0.05;
export const COLLAPSE_PROB_THRESHOLD = 0.999;

export const DEFAULT_OBSERVE_SYSTEM_PROMPT =
  'Describe only observable visual and/or audio evidence present in the rendered artifact. ' +
  'Cite concrete details (composition, contrast, color, motion, texture, defects, audio clarity). ' +
  'Do NOT assign, estimate, or mention any numeric score, rating, grade, or X/10 value.';

export const DEFAULT_DIGIT_SCORE_SYSTEM_PROMPT =
  'Based solely on the provided evidence observations, respond with a single integer digit from 0 to 9 ' +
  'where 0 is completely broken/blank and 9 is gallery-grade. Output only the single digit.';

const SCORE_LINE_PATTERNS: readonly RegExp[] = [
  /^\s*(?:[-*]\s*)?(?:final|overall|total|estimated|proposed|my)?\s*(?:score|rating|grade)\s*[:=]\s*-?\d+(?:\.\d+)?(?:\s*(?:\/|out\s+of)\s*(?:10|9|5|1))?\s*\.?\s*$/gim,
  /^\s*(?:i(?:\s+would|'d)?\s+)?(?:score|rate|give)\s+(?:this|it)(?:\s+an?)?\s+\d+(?:\.\d+)?(?:\s*(?:\/|out\s+of)\s*(?:10|9|5|1))?\s*\.?\s*$/gim,
];

const INLINE_SCORE_PATTERNS: readonly RegExp[] = [
  /"(?:score|rating|grade)"\s*:\s*-?\d+(?:\.\d+)?/gi,
  /\b(?:(?:final|overall|total|estimated|proposed|my)\s+)?(?:score|rating|grade)\s*(?:is|of|[:=])\s*(?:an?\s+)?-?\d+(?:\.\d+)?(?:\s*(?:\/|out\s+of)\s*(?:10|9|5|1))?/gi,
  /\b(?:i(?:\s+would|'d)?\s+)?(?:score|rate|give)\s+(?:this|it)(?:\s+an?)?\s+-?\d+(?:\.\d+)?(?:\s*(?:\/|out\s+of)\s*(?:10|9|5|1))?/gi,
  /\bdeserves\s+(?:an?\s+)?-?\d+(?:\.\d+)?(?:\s*(?:\/|out\s+of)\s*(?:10|9|5|1))?/gi,
  /\b\d+(?:\.\d+)?\s*(?:\/|out\s+of)\s*(?:10|9)\b/gi,
];

/**
 * Removes leaked numeric score/rating commitments from reasoning or observation text
 * so thinking-ON models do not copy their own pre-committed integer during digit scoring
 * (Forgejo #1627 comment 28744).
 */
export function stripScoreStatementsFromReasoning(text: string): string {
  if (typeof text !== 'string' || text.length === 0) return '';
  let scrubbed = text;
  for (const pattern of SCORE_LINE_PATTERNS) {
    scrubbed = scrubbed.replace(pattern, '');
  }
  for (const pattern of INLINE_SCORE_PATTERNS) {
    scrubbed = scrubbed.replace(pattern, '[score-removed]');
  }
  return scrubbed
    .split('\n')
    .map(line => line.replace(/[ \t]{2,}/g, ' ').trim())
    .filter(line => line.length > 0 && !/^(?:\[score-removed\]|[\s.,;:!?()[\]-])*$/.test(line))
    .join('\n')
    .trim();
}

/**
 * Computes the expected digit score (0..9, normalized to [0, 1]) by softmaxing
 * log-probabilities across single-digit tokens `'0'`..`'9'`.
 *
 * Returns `null` when no finite digit tokens are present or total digit probability
 * mass falls below `minMass`.
 */
export function expectedDigitScoreFromLogprobs(
  topLogprobs: readonly DigitLogprobEntry[] | undefined,
  minMass: number = MIN_DIGIT_PROB_MASS,
): ExpectedDigitResult | null {
  if (!Array.isArray(topLogprobs) || topLogprobs.length === 0) return null;

  // Aggregate duplicate tokens mapping to the same digit (e.g. "7" and " 7") in log-space.
  const digitLogprobs = new Map<number, number>();
  for (const entry of topLogprobs) {
    if (!entry || typeof entry.token !== 'string') continue;
    if (typeof entry.logprob !== 'number' || !Number.isFinite(entry.logprob) || entry.logprob > 0) continue;
    const trimmed = entry.token.trim();
    if (!/^[0-9]$/.test(trimmed)) continue;
    const digit = Number(trimmed);
    const prev = digitLogprobs.get(digit);
    if (prev === undefined) {
      digitLogprobs.set(digit, entry.logprob);
    } else {
      const m = Math.max(prev, entry.logprob);
      digitLogprobs.set(digit, m + Math.log(Math.exp(prev - m) + Math.exp(entry.logprob - m)));
    }
  }

  if (digitLogprobs.size === 0) return null;

  let digitMass = 0;
  let maxLogprob = -Infinity;
  for (const lp of digitLogprobs.values()) {
    digitMass += Math.exp(lp);
    if (lp > maxLogprob) maxLogprob = lp;
  }

  const threshold = Number.isFinite(minMass) && minMass >= 0 ? minMass : MIN_DIGIT_PROB_MASS;
  if (digitMass <= 0 || digitMass < threshold || !Number.isFinite(digitMass) || digitMass > 1 + 1e-6) return null;

  const weights = new Map<number, number>();
  let weightSum = 0;
  for (const [digit, lp] of digitLogprobs.entries()) {
    const w = Math.exp(lp - maxLogprob);
    weights.set(digit, w);
    weightSum += w;
  }
  if (weightSum <= 0 || !Number.isFinite(weightSum)) return null;

  const distribution: Record<string, number> = {};
  let expectedDigit = 0;
  let maxProb = 0;
  let entropy = 0;
  for (let d = 0; d <= 9; d++) {
    const p = (weights.get(d) ?? 0) / weightSum;
    distribution[String(d)] = p;
    expectedDigit += d * p;
    if (p > maxProb) maxProb = p;
    if (p > 0) entropy -= p * Math.log(p);
  }

  return {
    expectedDigit,
    score: Math.max(0, Math.min(1, expectedDigit / 9)),
    distribution,
    digitMass,
    maxProb,
    entropy,
    collapsed: maxProb >= COLLAPSE_PROB_THRESHOLD,
  };
}

/**
 * Extracts the `topLogprobs` candidate list most likely to represent the score digit
 * from an OpenAI-compatible `tokenLogprobs` array.
 */
export function findScoreDigitTopLogprobs(
  tokenLogprobs: readonly TokenLogprob[] | undefined,
): readonly DigitLogprobEntry[] | undefined {
  if (!Array.isArray(tokenLogprobs) || tokenLogprobs.length === 0) return undefined;

  // Prefer the digit token immediately following a "score" key and colon.
  for (let i = 0; i < tokenLogprobs.length; i++) {
    const pos = tokenLogprobs[i];
    if (!pos || typeof pos.token !== 'string') continue;
    const tok = pos.token.trim().toLowerCase();
    if (tok === 'score' || tok === '"score"') {
      for (let j = i + 1; j < Math.min(tokenLogprobs.length, i + 6); j++) {
        const candidate = tokenLogprobs[j];
        if (!candidate || typeof candidate.token !== 'string') continue;
        if (/^[0-9]$/.test(candidate.token.trim()) && Array.isArray(candidate.topLogprobs) && candidate.topLogprobs.length > 0) {
          return candidate.topLogprobs;
        }
      }
    }
  }

  // Fallback: first token position whose topLogprobs holds >= 2 distinct digits.
  for (const pos of tokenLogprobs) {
    if (!pos || typeof pos.token !== 'string') continue;
    const entries = pos.topLogprobs;
    if (!Array.isArray(entries) || entries.length === 0) continue;
    const digits = new Set<string>();
    for (const entry of entries) {
      if (!entry || typeof entry.token !== 'string') continue;
      const trimmed = entry.token.trim();
      if (/^[0-9]$/.test(trimmed)) digits.add(trimmed);
    }
    if (digits.size >= 2) return entries;
  }

  // Last resort: first single-digit token with topLogprobs (e.g. single-digit response).
  const firstDigit = tokenLogprobs.find(
    (pos: TokenLogprob) => Boolean(pos) && typeof pos.token === 'string'
      && /^[0-9]$/.test(pos.token.trim()) && Array.isArray(pos.topLogprobs) && pos.topLogprobs.length > 0,
  );
  return firstDigit?.topLogprobs;
}

/**
 * Parses a written digit (`0..9`) or normalized score (`0..1`) from a short scorer reply.
 * Single integer digits `0..9` are scaled by `/ 9`; decimals like `0.75` stay in `[0, 1]`.
 */
export function parseWrittenDigitScore(text: string): number | null {
  if (typeof text !== 'string') return null;
  const trimmed = text.trim();
  if (!trimmed) return null;

  const exactDigit = trimmed.match(/^([0-9])$/);
  if (exactDigit) return Number(exactDigit[1]) / 9;

  const jsonScore = trimmed.match(/"score"\s*:\s*(-?\d+(?:\.\d+)?)/i);
  if (jsonScore) {
    const rawNum = jsonScore[1];
    const val = Number(rawNum);
    if (!Number.isFinite(val)) return null;
    if (rawNum.includes('.')) {
      return val >= 0 && val <= 1 ? val : null;
    }
    return val >= 0 && val <= 9 ? val / 9 : null;
  }

  const decimal = trimmed.match(/^(0(?:\.\d+)?|1(?:\.0+)?)$/);
  if (decimal) {
    const val = Number(decimal[1]);
    if (Number.isFinite(val) && val >= 0 && val <= 1) return val;
  }

  return null;
}

/**
 * Uses expected digit value from `topLogprobs` when valid, otherwise falls back to
 * `writtenScore` clamped to `[0, 1]` with explicit `scoreMethod` provenance.
 */
export function scoreFromLogprobsOrFallback(params: {
  readonly topLogprobs?: readonly DigitLogprobEntry[];
  readonly writtenScore: number;
  readonly minMass?: number;
}): LogprobScoreResult {
  const expected = expectedDigitScoreFromLogprobs(params.topLogprobs, params.minMass);
  if (expected) {
    return {
      score: expected.score,
      scoreMethod: 'logprob-expected',
      distribution: expected.distribution,
      expectedDigit: expected.expectedDigit,
      digitMass: expected.digitMass,
      entropy: expected.entropy,
      collapsed: expected.collapsed,
    };
  }
  const fallback = Number.isFinite(params.writtenScore) ? Math.max(0, Math.min(1, params.writtenScore)) : 0;
  return {
    score: fallback,
    scoreMethod: 'written-integer',
  };
}

/**
 * Two-pass evidence → score helper for thinking-ON judges (e.g. LFM3 with `#1677` always-think).
 * Pass 1 collects visual/audio observations without disabling thinking.
 * Pass 1 text is scrubbed via `stripScoreStatementsFromReasoning()` before Pass 2 scores
 * a single digit `0..9` from `topLogprobs` (falling back to the written integer when absent).
 */
export async function scoreTwoPassEvidenceToDigit(
  params: TwoPassEvidenceScoreParams,
): Promise<TwoPassEvidenceScoreResult> {
  const observeSys = params.observeSystemPrompt ?? DEFAULT_OBSERVE_SYSTEM_PROMPT;
  const scoreSys = params.scoreSystemPrompt ?? DEFAULT_DIGIT_SCORE_SYSTEM_PROMPT;

  const obsReply = await params.observe(observeSys, params.observeUserPrompt);
  const rawObservations = [obsReply.text, obsReply.reasoning].filter((s): s is string => typeof s === 'string' && s.trim().length > 0).join('\n');
  const scrubbedObservations = stripScoreStatementsFromReasoning(rawObservations);
  if (!scrubbedObservations) {
    throw new Error('LOGPROB_TWO_PASS_EMPTY_OBSERVATIONS: pass 1 produced no usable evidence text');
  }

  const scoreUserPrompt = `Evidence observations:\n${scrubbedObservations}`;
  const scoreReply = await params.score(scoreSys, scoreUserPrompt);

  const topLogprobs = scoreReply.topLogprobs ?? findScoreDigitTopLogprobs(scoreReply.tokenLogprobs);
  const expected = expectedDigitScoreFromLogprobs(topLogprobs, params.minMass);
  if (expected) {
    return {
      score: expected.score,
      scoreMethod: 'logprob-expected',
      distribution: expected.distribution,
      expectedDigit: expected.expectedDigit,
      digitMass: expected.digitMass,
      entropy: expected.entropy,
      collapsed: expected.collapsed,
      observations: obsReply.text,
      scrubbedObservations,
    };
  }

  const written = parseWrittenDigitScore(scoreReply.text);
  if (written === null) {
    throw new Error('LOGPROB_TWO_PASS_NO_SCORE: pass 2 returned neither valid digit logprobs nor a parseable score');
  }
  return {
    score: written,
    scoreMethod: 'written-integer',
    observations: obsReply.text,
    scrubbedObservations,
  };
}
