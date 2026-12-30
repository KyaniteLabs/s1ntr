import { scoreRenderedEvidence } from './ScoringEngine.js';
import { renderMeasureSummary } from './renderedEvidenceScoring.js';
import { CapabilityRegistry } from '../llm/CapabilityRegistry.js';
import { boundedEvaluatorImages, firstJsonObject, parseJudgeJson } from './EvaluatorIO.js';
import { createCreativeJudgmentProfile } from '../learning/CreativeJudgmentCalibration.js';
import type { RenderEvidence, GenerationEvaluation } from './types/GenerationEvaluation.js';
import type { LLMClient } from '../llm/LLMClient.js';
import type { ThinkingConfig } from '../llm/ProviderTypes.js';
import { measureRenderEvidence } from '../perception/RenderEvidencePerception.js';
import { ALIVE_GLITCH_SCORE_FLOOR } from '../render/GlitchLiveness.js';
import {
  scoreTwoPassEvidenceToDigit,
  type ScoreMethod,
} from './LogprobScore.js';
export type JudgeReasoning = 'medium' | 'high' | 'xhigh';
export type JudgeStrictness = 'lenient' | 'standard' | 'harsh';
export type FindingSeverity = 'crash' | 'wrong-per-brief' | 'perf' | 'dead-code';
export const JUDGE_REASONING_LEVELS: readonly JudgeReasoning[] = ['medium', 'high', 'xhigh'];
export const JUDGE_STRICTNESS_LEVELS: readonly JudgeStrictness[] = ['lenient', 'standard', 'harsh'];
export function thinkingForReasoning(level: JudgeReasoning): ThinkingConfig {
  const budgetTokens = { medium: 8_000, high: 16_000, xhigh: 32_000 }[level];
  return { enabled: true, budgetTokens, effort: level };
}
export const DEFECT_SCORE_CAP = 0.25;
export const BLEND_WEIGHTS = Object.freeze({ aesthetics: 0.6, code: 0.4 });
export class JudgeSeatMissingError extends Error {
  constructor(seat: string) {
    super(`JUDGE_SEAT_MISSING: the two-stage judge needs a ${seat} seat; refusing to score without it`);
    this.name = 'JudgeSeatMissingError';
  }
}
export class JudgeStageReplyError extends Error {
  constructor(readonly stage: string, detail: string) {
    super(`JUDGE_STAGE_REPLY_INVALID:${stage}: ${detail}`);
    this.name = 'JudgeStageReplyError';
  }
}
export interface JudgeBonus { readonly creativity: number; readonly coding: number; readonly technical: number; }
export interface JudgeSeat { readonly client: LLMClient; readonly reasoning: JudgeReasoning; readonly strictness: JudgeStrictness; }
export interface CodeFinding { readonly severity: FindingSeverity; readonly line?: number; readonly note: string; }
export interface AuditStageResult {
  readonly findings: readonly CodeFinding[];
  readonly score: number;
  readonly raw: string;
  readonly difficulty?: number;
  readonly bonus?: JudgeBonus;
  readonly bonus_why?: string;
}
export interface BugStageResult {
  readonly pass: boolean;
  readonly bugs: readonly string[];
  readonly raw: string;
  readonly difficultyConfirmed?: boolean;
  readonly bonusConfirmed?: boolean;
}
export interface StageReceipt {
  readonly stage: 'audit' | 'visual-bugs' | 'aesthetics';
  readonly model: string;
  readonly reasoning: JudgeReasoning;
  readonly strictness: JudgeStrictness;
  readonly ran: boolean;
  readonly raw?: string;
  readonly scoreMethod?: ScoreMethod;
}
export interface TwoStageReceipt {
  readonly schema: 'sinter.two-stage-judge-receipt';
  readonly schemaVersion: 1;
  readonly stages: readonly StageReceipt[];
  readonly rule: string;
  readonly audit: {
    readonly score: number;
    readonly findings: readonly CodeFinding[];
    readonly difficulty?: number;
    readonly bonus?: JudgeBonus;
    readonly bonus_why?: string;
  };
  readonly visualBugs: {
    readonly pass: boolean;
    readonly bugs: readonly string[];
    readonly difficultyConfirmed?: boolean;
    readonly bonusConfirmed?: boolean;
  };
  readonly aesthetics: {
    readonly score: number;
    readonly scoreMethod: ScoreMethod;
    readonly distribution?: Readonly<Record<string, number>>;
    readonly collapsed?: boolean;
  } | null;
  readonly difficulty?: number;
  readonly bonus?: JudgeBonus;
  readonly bonus_why?: string;
  readonly bonusConfirmed?: boolean;
  readonly capped: boolean;
  readonly finalScore: number;
}
export interface TwoStageInput {
  readonly evidence: RenderEvidence;
  readonly source: string;
  readonly brief: string;
  readonly domain: string;
  readonly runtimeErrors?: readonly string[];
  readonly timeoutMs?: number;
}
export interface TwoStageOptions {
  readonly auditor: JudgeSeat | undefined;
  readonly vision: JudgeSeat;
  /** Stage B2 scoring mode: `'two-pass'` runs #1627 evidence→digit logprob protocol without disabling thinking. */
  readonly logprobScoring?: 'auto' | 'two-pass' | 'off';
}
export interface TwoStageResult { readonly evaluation: GenerationEvaluation; readonly receipt: TwoStageReceipt; }
const STRICTNESS_ANCHORS: Record<JudgeStrictness, string> = {
  lenient: 'Strictness LENIENT: report only defects a viewer would notice at once. Mark crash only for an uncaught exception or a blank result. A stylistic choice you dislike is not a finding.',
  standard: 'Strictness STANDARD: report every defect that changes what a viewer sees or hears, and every place the code contradicts the brief. A defect that only shows under unusual input is not a finding.',
  harsh: 'Strictness HARSH: report every contradiction of the brief, every hard-coded constant that ignores a number in the brief, every silently swallowed error, and every defect a careful reviewer would reject. Anchor: a zoom that shrinks when the brief says it moves inward is a wrong-per-brief finding even if the picture looks fine.',
};
function clamp01(value: unknown): number | undefined { return typeof value === 'number' && Number.isFinite(value) ? Math.max(0, Math.min(1, value)) : undefined; }
function clampInt(value: unknown, min: number, max: number): number | undefined {
  return typeof value === 'number' && Number.isFinite(value) ? Math.max(min, Math.min(max, Math.round(value))) : undefined;
}
function parseBonus(value: unknown): JudgeBonus | undefined {
  if (!value || typeof value !== 'object') return undefined;
  const raw = value as Record<string, unknown>;
  const creativity = clampInt(raw.creativity, 0, 3);
  const coding = clampInt(raw.coding, 0, 3);
  const technical = clampInt(raw.technical, 0, 3);
  if (creativity === undefined || coding === undefined || technical === undefined) return undefined;
  return { creativity, coding, technical };
}
export function buildAuditorSystemPrompt(strictness: JudgeStrictness): string {
  return `You are a senior code auditor for generative art. You read the full source and judge whether it does what the brief says. You cannot see the rendering; do not guess about looks.
${STRICTNESS_ANCHORS[strictness]}
Look for what a screenshot cannot show: direction errors (a zoom, pan or easing that goes the wrong way for the brief), hard-coded constants that ignore the brief's duration or counts, type errors a fallback path hides, work done every frame that should be done once, and dead code.
Severity per finding: "crash" (throws, fails to compile, or renders nothing), "wrong-per-brief" (runs but contradicts the brief), "perf" (cost that will stall a real viewer), "dead-code".
Also estimate achieved technical difficulty (1-10) demonstrated by the source code, and optional beyond-baseline bonus points (0-3 each for creativity, coding, technical) with a brief bonus_why string.
Return ONLY JSON: {"findings":[{"severity":"crash|wrong-per-brief|perf|dead-code","line":<1-based line or null>,"note":"<what is wrong and why>"}],"score":<0-1 code quality; 1 means no findings>,"difficulty":<integer 1-10>,"bonus":{"creativity":<0-3>,"coding":<0-3>,"technical":<0-3>},"bonus_why":"<short justification>"}`;
}
export function buildBugsSystemPrompt(strictness: JudgeStrictness): string {
  return `You check rendered frames for visual defects only. You do not judge taste.
${STRICTNESS_ANCHORS[strictness]}
Defects to look for: blank or black frames, clipped layout, NaN speckle, banding, a frozen animation (the early and late frames are identical when the brief calls for motion), a palette that does not match the brief's colour count, washed-out output.
Also report whether the visible rendered frames confirm high technical difficulty ("difficultyConfirmed") and standout visible craft/creativity ("bonusConfirmed").
Return ONLY JSON: {"pass":<true when no defect above is present>,"bugs":["<one line per defect>"],"difficultyConfirmed":<true|false>,"bonusConfirmed":<true|false>}`;
}
function strictnessBrief(strictness: JudgeStrictness): string {
  return `Judge aesthetics at ${strictness} strictness: ${{ lenient: 'give credit for clear intent; a competent piece may score in the upper-middle band.', standard: 'use the rubric bands as written.', harsh: 'score as a gallery curator would: competent is mid-band, only distinctive work scores high.', }[strictness]}`;
}
export function parseAuditorReply(raw: string): AuditStageResult {
  const json = firstJsonObject(raw);
  if (!json) throw new JudgeStageReplyError('audit', 'no JSON object in reply');
  let parsed: { findings?: unknown; score?: unknown; difficulty?: unknown; bonus?: unknown; bonus_why?: unknown };
  try { parsed = parseJudgeJson(json); } catch { throw new JudgeStageReplyError('audit', 'reply JSON did not parse'); }
  if (!Array.isArray(parsed.findings)) throw new JudgeStageReplyError('audit', 'findings must be an array');
  const findings: CodeFinding[] = parsed.findings.map((entry: unknown) => {
    const item = entry as { severity?: unknown; line?: unknown; note?: unknown };
    const severities: FindingSeverity[] = ['crash', 'wrong-per-brief', 'perf', 'dead-code'];
    if (!severities.includes(item.severity as FindingSeverity) || typeof item.note !== 'string') { throw new JudgeStageReplyError('audit', 'a finding needs a known severity and a note'); }
    return { severity: item.severity as FindingSeverity, note: item.note, ...(typeof item.line === 'number' && Number.isInteger(item.line) && item.line > 0 ? { line: item.line } : {}) };
  });
  const score = clamp01(parsed.score);
  if (score === undefined) throw new JudgeStageReplyError('audit', 'score must be a number');
  const difficulty = clampInt(parsed.difficulty, 1, 10);
  const bonus = parseBonus(parsed.bonus);
  const bonusWhy = typeof parsed.bonus_why === 'string' && parsed.bonus_why.trim().length > 0 ? parsed.bonus_why.trim() : undefined;
  return {
    findings,
    score,
    raw,
    ...(difficulty !== undefined ? { difficulty } : {}),
    ...(bonus !== undefined ? { bonus } : {}),
    ...(bonusWhy !== undefined ? { bonus_why: bonusWhy } : {}),
  };
}
export function parseBugsReply(raw: string): BugStageResult {
  const json = firstJsonObject(raw);
  if (!json) throw new JudgeStageReplyError('visual-bugs', 'no JSON object in reply');
  let parsed: { pass?: unknown; bugs?: unknown; difficultyConfirmed?: unknown; bonusConfirmed?: unknown };
  try { parsed = parseJudgeJson(json); } catch { throw new JudgeStageReplyError('visual-bugs', 'reply JSON did not parse'); }
  if (typeof parsed.pass !== 'boolean' || !Array.isArray(parsed.bugs) || parsed.bugs.some(bug => typeof bug !== 'string')) { throw new JudgeStageReplyError('visual-bugs', 'pass must be boolean and bugs a string array'); }
  const bugs = parsed.bugs as string[];
  return {
    pass: parsed.pass && bugs.length === 0,
    bugs,
    raw,
    ...(typeof parsed.difficultyConfirmed === 'boolean' ? { difficultyConfirmed: parsed.difficultyConfirmed } : {}),
    ...(typeof parsed.bonusConfirmed === 'boolean' ? { bonusConfirmed: parsed.bonusConfirmed } : {}),
  };
}
export function combineVerdict(input: { audit: AuditStageResult; bugs: BugStageResult; aesthetics: number | null; alive?: boolean; }): { score: number; capped: boolean; rule: string } {
  const crash = input.audit.findings.some(finding => finding.severity === 'crash');
  const alive = input.alive === true;
  const rule = `crash finding${alive ? '' : ' or visual-bug fail'} caps the score at ${DEFECT_SCORE_CAP}; otherwise ${BLEND_WEIGHTS.aesthetics} aesthetics + ${BLEND_WEIGHTS.code} code audit, never above the aesthetics score${alive ? `; an alive glitch is not scored below ${ALIVE_GLITCH_SCORE_FLOOR} for its look` : ''}`;
  if (input.aesthetics === null || crash || (!input.bugs.pass && !alive)) {
    const base = input.aesthetics === null
      ? input.audit.score
      : Math.min(input.aesthetics, BLEND_WEIGHTS.aesthetics * input.aesthetics + BLEND_WEIGHTS.code * input.audit.score);
    return { score: Math.min(DEFECT_SCORE_CAP, base), capped: true, rule };
  }
  const blend = BLEND_WEIGHTS.aesthetics * input.aesthetics + BLEND_WEIGHTS.code * input.audit.score;
  let score = Math.min(input.aesthetics, blend);
  if (alive) score = Math.max(score, Math.min(input.aesthetics, ALIVE_GLITCH_SCORE_FLOOR));
  return { score, capped: false, rule };
}
export function withReasoning(client: LLMClient, level: JudgeReasoning): LLMClient {
  const thinking = thinkingForReasoning(level);
  return new Proxy(client, {
    get(target, prop, receiver) {
      if (prop === 'generate') {
        return (sys: string, user: string, signal?: AbortSignal, bypass?: boolean, images?: unknown, opts?: object) =>
          (target.generate as (...a: unknown[]) => unknown).call(target, sys, user, signal, bypass, images, { thinking, ...opts });
      }
      if (prop === 'generateWithImages') {
        return (sys: string, user: string, images: unknown, signal?: AbortSignal, bypass?: boolean, opts?: object) =>
          (target.generateWithImages as (...a: unknown[]) => unknown).call(target, sys, user, images, signal, bypass, { thinking, ...opts });
      }
      const value = Reflect.get(target, prop, receiver);
      return typeof value === 'function' ? value.bind(target) : value;
    },
  });
}
function seatModel(seat: JudgeSeat): string {
  const config = seat.client.getConfig();
  return `${config.provider ?? 'configured'}/${config.model}`;
}
async function frames(evidence: RenderEvidence) {
  const shots = [evidence.screenshot && { ...evidence.screenshot, label: 'rendered-artifact' }, evidence.lateScreenshot && { ...evidence.lateScreenshot, label: 'rendered-artifact-late' }]
    .filter((shot): shot is NonNullable<typeof shot> => Boolean(shot));
  return boundedEvaluatorImages(shots);
}
async function runAudit(input: TwoStageInput, seat: JudgeSeat, signal?: AbortSignal): Promise<AuditStageResult> {
  const numbered = input.source.split('\n').map((line, index) => `${index + 1}: ${line}`).join('\n');
  const errors = (input.runtimeErrors ?? []).length > 0
    ? `\nRenderer runtime errors and console:\n${(input.runtimeErrors ?? []).join('\n')}` : '';
  const user = `Brief: ${input.brief}\nDomain: ${input.domain}\nSource (line-numbered):\n${numbered}${errors}`;
  const response = await seat.client.generate(buildAuditorSystemPrompt(seat.strictness), user, signal, true, undefined, { jsonMode: true });
  if (!response.success) throw new JudgeStageReplyError('audit', `transport failed: ${String(response.error ?? 'unknown')}`);
  return parseAuditorReply(response.code);
}
export function seatCanSee(seat: JudgeSeat): boolean {
  const config = seat.client.getConfig();
  const baseUrl = String(config.baseUrl ?? '');
  return CapabilityRegistry.supportsVision(String(config.model ?? ''))
    && (!baseUrl.startsWith('cli://') || baseUrl.startsWith('cli://hermes/'));
}
async function runBugs(input: TwoStageInput, seat: JudgeSeat, signal?: AbortSignal): Promise<BugStageResult> {
  const images = await frames(input.evidence);
  if (images.length === 0) { return { pass: false, bugs: ['no rendered frame was captured'], raw: '' }; }
  const user = `Brief: ${input.brief}\nDomain: ${input.domain}\nFrames attached: ${images.length} (early, then late).`;
  const response = await seat.client.generateWithImages(buildBugsSystemPrompt(seat.strictness), user, images, signal, true, { jsonMode: true, requireVision: true });
  if (!response.success) throw new JudgeStageReplyError('visual-bugs', `transport failed: ${String(response.error ?? 'unknown')}`);
  return parseBugsReply(response.code);
}
export async function judgeTwoStage(input: TwoStageInput, options: TwoStageOptions): Promise<TwoStageResult> {
  if (!options.auditor) throw new JudgeSeatMissingError('auditor');
  const deadline = input.timeoutMs && input.timeoutMs > 0 ? Date.now() + input.timeoutMs : undefined;
  const remaining = () => deadline === undefined ? undefined : deadline - Date.now();
  const stageSignal = () => {
    const left = remaining();
    if (left === undefined) return undefined;
    if (left <= 0) throw new JudgeStageReplyError('deadline', `action budget of ${input.timeoutMs}ms is spent`);
    return AbortSignal.timeout(left);
  };
  const auditor = { ...options.auditor, client: withReasoning(options.auditor.client, options.auditor.reasoning) };
  const vision = { ...options.vision, client: withReasoning(options.vision.client, options.vision.reasoning) };
  if (!seatCanSee(options.vision)) throw new JudgeSeatMissingError(`vision-capable (got ${seatModel(options.vision)})`);
  const [audit, bugsStage] = await Promise.all([runAudit(input, auditor, stageSignal()), runBugs(input, vision, stageSignal())]);
  const measure = await measureRenderEvidence(input.evidence).catch(() => undefined);
  const alive = measure?.glitchLiveness?.alive === true;
  let bugs = bugsStage;
  let aesthetics: GenerationEvaluation | null = null;
  let gate: GenerationEvaluation | null = null;
  let aestheticsLogprob: {
    scoreMethod: ScoreMethod;
    distribution?: Readonly<Record<string, number>>;
    collapsed?: boolean;
  } | null = null;
  const logprobMode = options.logprobScoring ?? 'auto';
  if (bugs.pass || alive) {
    stageSignal();
    const told = `${input.brief}\n${bugs.pass ? 'Visual-bug check found nothing blocking.' : 'Visual-bug check raised look findings; the frame is measured alive (saturated, structured, moving), so judge its impact, not its glitch.'} ${strictnessBrief(vision.strictness)}`;
    const b2Source = input.domain === 'tone' || input.domain === 'strudel' || input.domain === 'ascii' ? input.source : '';
    if (logprobMode === 'two-pass') {
      const images = await frames(input.evidence);
      const audioExtras: string[] = [];
      if (typeof input.evidence.audio?.silentShare === 'number' && Number.isFinite(input.evidence.audio.silentShare)) {
        audioExtras.push(`silentShare ${input.evidence.audio.silentShare.toFixed(3)}`);
      }
      if (typeof input.evidence.audio?.noisiness === 'number' && Number.isFinite(input.evidence.audio.noisiness)) {
        audioExtras.push(`noisiness ${input.evidence.audio.noisiness.toFixed(3)}`);
      }
      if (typeof input.evidence.audio?.spectralChange === 'number' && Number.isFinite(input.evidence.audio.spectralChange)) {
        audioExtras.push(`spectralChange ${input.evidence.audio.spectralChange.toFixed(3)}`);
      }
      if (typeof input.evidence.audio?.durationSeconds === 'number' && Number.isFinite(input.evidence.audio.durationSeconds)) {
        audioExtras.push(`duration ${input.evidence.audio.durationSeconds.toFixed(2)}s`);
      }
      if (input.evidence.audio?.floorFailure) {
        audioExtras.push(`floorFailure ${input.evidence.audio.floorFailure}`);
      }
      const audioSummary = input.evidence.audio
        ? `\nMeasured audio: ${input.evidence.audio.success ? 'audible' : 'inaudible'}; peak ${input.evidence.audio.peakAmplitude ?? 'n/a'}; rms ${input.evidence.audio.rmsAmplitude ?? 'n/a'}${audioExtras.length > 0 ? `; ${audioExtras.join('; ')}` : ''}`
        : '';
      const renderMeasureSummaryLine = measure ? `\nRender measure: ${renderMeasureSummary(measure)}` : '';
      const callVision = async (sys: string, usr: string, opts?: { logprobs?: boolean; topLogprobs?: number; maxTokens?: number }) => {
        const res = images.length > 0
          ? await vision.client.generateWithImages(sys, usr, images, stageSignal(), true, { requireVision: true, ...opts })
          : await vision.client.generate(sys, usr, stageSignal(), true, undefined, opts);
        if (!res.success) throw new JudgeStageReplyError('aesthetics', `transport failed: ${String(res.error ?? 'unknown')}`);
        return {
          text: res.code,
          reasoning: res.thinking ?? res.reasoning,
          tokenLogprobs: res.tokenLogprobs,
        };
      };
      let twoPass;
      try {
        twoPass = await scoreTwoPassEvidenceToDigit({
          observeUserPrompt: `Brief: ${told}\nDomain: ${input.domain}${audioSummary}${renderMeasureSummaryLine}${b2Source ? `\nSource:\n${b2Source}` : ''}`,
          observe: (sys, usr) => callVision(sys, usr),
          score: (sys, usr) => callVision(sys, usr, { logprobs: true, topLogprobs: 10, maxTokens: 16 }),
        });
      } catch (error) {
        if (error instanceof Error && /^LOGPROB_TWO_PASS_(?:EMPTY_OBSERVATIONS|NO_SCORE):/.test(error.message)) {
          throw new JudgeStageReplyError('aesthetics', error.message);
        }
        throw error;
      }
      aestheticsLogprob = {
        scoreMethod: twoPass.scoreMethod,
        ...(twoPass.distribution ? { distribution: twoPass.distribution } : {}),
        ...(twoPass.collapsed !== undefined ? { collapsed: twoPass.collapsed } : {}),
      };
      aesthetics = {
        score: twoPass.score,
        confidence: twoPass.scoreMethod === 'logprob-expected' ? 0.9 : 0.75,
        failureClass: 'none',
        reasoning: `${twoPass.scrubbedObservations} [${twoPass.scoreMethod}]`,
      };
    } else {
      aesthetics = await scoreRenderedEvidence(input.evidence, b2Source, told, vision.client, input.domain, { judgmentProfile: createCreativeJudgmentProfile(), deadlineAt: deadline });
      if (aesthetics.failureClass === 'render' || aesthetics.failureClass === 'infra') {
        gate = aesthetics;
        bugs = { ...bugs, pass: false, bugs: [...bugs.bugs, `render gate: ${aesthetics.reasoning ?? aesthetics.failureClass}`] };
        aesthetics = null;
      } else if (aesthetics.failureClass !== 'none' || aesthetics.confidence <= 0) {
        throw new JudgeStageReplyError('aesthetics', `scorer did not produce a verdict (${aesthetics.failureClass})`);
      } else {
        // Keep scoreRenderedEvidence()'s native [0, 1] score in auto/off modes;
        // single-digit 0..9 logprob-expected scoring runs exclusively in two-pass mode.
        aestheticsLogprob = { scoreMethod: 'written-integer' };
      }
    }
  }
  const confirmedDifficulty = audit.difficulty !== undefined
    ? (bugs.difficultyConfirmed === true ? audit.difficulty : undefined)
    : aesthetics?.difficulty;
  const effectiveDifficulty = confirmedDifficulty ?? aesthetics?.difficulty;
  const bonusConfirmed = bugs.bonusConfirmed === true && (bugs.pass || alive);
  const confirmedBonus: JudgeBonus | undefined = audit.bonus !== undefined
    ? (bonusConfirmed ? audit.bonus : { creativity: 0, coding: 0, technical: 0 })
    : undefined;
  const confirmedBonusWhy = bonusConfirmed ? audit.bonus_why : undefined;
  const verdict = combineVerdict({ audit, bugs, aesthetics: aesthetics ? aesthetics.score : null, alive });
  const stage = (name: StageReceipt['stage'], seat: JudgeSeat, ran: boolean, raw?: string, scoreMethod?: ScoreMethod): StageReceipt =>
    ({ stage: name, model: seatModel(seat), reasoning: seat.reasoning, strictness: seat.strictness, ran, ...(raw !== undefined ? { raw } : {}), ...(scoreMethod !== undefined ? { scoreMethod } : {}) });
  const receipt: TwoStageReceipt = {
    schema: 'sinter.two-stage-judge-receipt', schemaVersion: 1,
    stages: [
      stage('audit', auditor, true, audit.raw),
      stage('visual-bugs', vision, true, bugs.raw),
      stage('aesthetics', vision, aesthetics !== null || gate !== null, (aesthetics ?? gate)?.reasoning, aestheticsLogprob?.scoreMethod),
    ],
    rule: verdict.rule,
    audit: {
      score: audit.score,
      findings: audit.findings,
      ...(audit.difficulty !== undefined ? { difficulty: audit.difficulty } : {}),
      ...(audit.bonus !== undefined ? { bonus: audit.bonus } : {}),
      ...(audit.bonus_why !== undefined ? { bonus_why: audit.bonus_why } : {}),
    },
    visualBugs: {
      pass: bugs.pass,
      bugs: bugs.bugs,
      ...(bugs.difficultyConfirmed !== undefined ? { difficultyConfirmed: bugs.difficultyConfirmed } : {}),
      ...(bugs.bonusConfirmed !== undefined ? { bonusConfirmed: bugs.bonusConfirmed } : {}),
    },
    aesthetics: aesthetics
      ? {
          score: aesthetics.score,
          scoreMethod: aestheticsLogprob?.scoreMethod ?? 'written-integer',
          ...(aestheticsLogprob?.distribution ? { distribution: aestheticsLogprob.distribution } : {}),
          ...(aestheticsLogprob?.collapsed !== undefined ? { collapsed: aestheticsLogprob.collapsed } : {}),
        }
      : null,
    ...(effectiveDifficulty !== undefined ? { difficulty: effectiveDifficulty } : {}),
    ...(confirmedBonus !== undefined ? { bonus: confirmedBonus } : {}),
    ...(confirmedBonusWhy !== undefined ? { bonus_why: confirmedBonusWhy } : {}),
    ...(audit.bonus !== undefined ? { bonusConfirmed } : {}),
    capped: verdict.capped, finalScore: verdict.score,
  };
  const reasons = [
    ...audit.findings.map(f => `[${f.severity}${f.line ? ` L${f.line}` : ''}] ${f.note}`),
    ...bugs.bugs.map(b => `[visual] ${b}`),
  ];
  const evaluation: GenerationEvaluation = {
    score: verdict.score,
    confidence: aesthetics ? aesthetics.confidence : 1,
    failureClass: (bugs.pass || (alive && !gate)) && !audit.findings.some(f => f.severity === 'crash') ? 'none' : (gate?.failureClass ?? 'render'),
    ...(gate?.repairAdvice ? { repairAdvice: gate.repairAdvice } : {}),
    reasoning: `two-stage judge (${verdict.rule}). ${aesthetics?.reasoning ?? 'Aesthetics not scored: visual-bug check failed.'}${reasons.length ? ` Findings: ${reasons.join(' | ')}` : ''}`,
    ...(aesthetics?.dimensionScores ? { dimensionScores: aesthetics.dimensionScores } : {}),
    ...(effectiveDifficulty !== undefined ? { difficulty: effectiveDifficulty } : {}),
  } as GenerationEvaluation;
  return { evaluation, receipt };
}
