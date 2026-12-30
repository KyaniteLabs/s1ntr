import { hasThinkTags } from '../llm/ModelOutput.js';
export type FailureLocus =
  | 'model_weights_quant'
  | 'wire_protocol_budget'
  | 'output_formatting'
  | 'evaluator_judge'
  | 'domain_physics_render'
  | 'sinter_harness_core'
  | 'agent_orchestration'
  | 'operator_infra_quota';
export type RecoveryTier = | 'T1_deterministic_format_strip' | 'T2_bounded_ralph_reheal' | 'T3_judge_recalibration' | 'T4_lane_quarantine' | 'T5_unrecoverable_halt';
export const ALL_FAILURE_LOCI: readonly FailureLocus[] = [ 'model_weights_quant', 'wire_protocol_budget', 'output_formatting', 'evaluator_judge', 'domain_physics_render', 'sinter_harness_core', 'agent_orchestration', 'operator_infra_quota', ];
export const ALL_RECOVERY_TIERS: readonly RecoveryTier[] = ['T1_deterministic_format_strip', 'T2_bounded_ralph_reheal', 'T3_judge_recalibration', 'T4_lane_quarantine', 'T5_unrecoverable_halt',];
export type QuantCollapseSignal =
  | 'attribute_repetition_loop'
  | 'tag_repetition_loop'
  | 'ngram_repetition_loop'
  | 'placeholder_stub_body'
  | 'invented_namespace'
  | 'invented_dom_api'
  | 'unclosed_canvas_before_script'
  | 'coord_1d_collapse'
  | 'rubber_stamp_all_zero_judge'
  | 'placeholder_judge_echo';
export interface QuantCollapseReport {
  readonly collapsed: boolean;
  readonly score: number;
  readonly signals: readonly QuantCollapseSignal[];
  readonly evidence: readonly string[];
}
export interface FailureInput {
  readonly stage?: string;
  readonly domain?: string;
  readonly model?: string;
  readonly error?: string;
  readonly rawOutput?: string;
  readonly finishReason?: string;
  readonly hasReasoningContent?: boolean;
  readonly contentLength?: number;
  readonly pageErrors?: readonly string[];
  readonly consoleErrors?: readonly string[];
  readonly physicsReasons?: readonly string[];
  readonly httpStatus?: number;
  readonly activeRatio?: number;
  readonly physicsOk?: boolean;
  readonly judgeAxes?: Record<string, number>;
  readonly judgeDirectives?: readonly string[];
  readonly judgeRationale?: string;
  readonly repaired?: boolean;
}
export interface ClassifiedFailure {
  readonly locus: FailureLocus;
  readonly tier: RecoveryTier;
  readonly code: string;
  readonly reason: string;
  readonly retryable: boolean;
  readonly quantCollapse?: QuantCollapseReport;
}
export interface LaneAttemptRecord { readonly lane: string; readonly ok: boolean; readonly ts?: string; readonly classification?: ClassifiedFailure; }
export interface LaneHealthVerdict {
  readonly lane: string;
  readonly bench: boolean;
  readonly totalAttempts: number;
  readonly quantCollapses: number;
  readonly consecutiveSevere: number;
  readonly reason: string;
}
const INVENTED_NAMESPACE_PATTERNS: ReadonlyArray<{ re: RegExp; label: string }> = [
  { re: /xmlns\s*=\s*["']https?:\/\/(?:www\.)?(?:chf\d+|gstatic\.com\/nsvg|example\.(?:com|org)\/svg)[^"']*["']/i, label: 'invented XML/SVG namespace' },
  { re: /<element\s+type\s*=\s*["'](?:diecut|design|sticker|badge|shape)["']/i, label: 'invented <element type=...> SVG schema' },
  { re: /<fill\b[^>]*>/i, label: 'invented <fill> SVG tag' },
];
const INVENTED_API_PATTERNS: ReadonlyArray<{ re: RegExp; label: string }> = [
  { re: /\binclude\s*\(\s*gfx\s*\)/i, label: 'invented include(gfx)' },
  { re: /\bgfx\.createCanvas\b/i, label: 'invented gfx.createCanvas' },
  { re: /\bgetContext\s*\(\s*["']canvas2d["']\s*\)/i, label: 'invented getContext("canvas2d")' },
  { re: /\bctx\.endCircle\s*\(/i, label: 'invented ctx.endCircle()' },
  { re: /\b(?:Canvas|ctx)\.drawArc\s*\(/i, label: 'invented drawArc() API' },
  { re: /\bnew\s+Canvas\s*\(/i, label: 'invented browser new Canvas()' },
];
const PLACEHOLDER_STUB_PATTERNS: readonly RegExp[] = [
  /^\s*(?:\/\/|\/\*)\s*(?:TODO|placeholder|insert code here|remaining code)/im,
];
function isPlaceholderSvgStub(trimmed: string): boolean {
  const m = /^<svg\b[^<>]*>([\s\S]*)<\/svg>$/i.exec(trimmed);
  if (!m) return false;
  const inner = m[1];
  const parts: string[] = [];
  let i = 0;
  while (i < inner.length) {
    const start = inner.indexOf('<!--', i);
    if (start === -1) {
      parts.push(inner.slice(i));
      break;
    }
    parts.push(inner.slice(i, start));
    const end = inner.indexOf('-->', start + 4);
    if (end === -1) {
      parts.push(inner.slice(start));
      break;
    }
    i = end + 3;
  }
  return /^(?:\.{3}|…|\s)*$/.test(parts.join(''));
}
const PLACEHOLDER_DIRECTIVES = new Set(['edit 1', 'edit 2', 'todo', 'placeholder', 'fix 1', 'fix 2']);
export function detectQuantCollapse(rawText: string, domain?: string): QuantCollapseReport {
  const text = typeof rawText === 'string' ? rawText : '';
  const signals: QuantCollapseSignal[] = [];
  const evidence: string[] = [];
  if (!text.trim()) { return { collapsed: false, score: 0, signals, evidence }; }
  const attrLoop = /([a-z-]+)\s*=\s*"([^"]{1,24})"\s*=\s*"\2"/i.exec(text)
    ?? /(?:lang="html5"|dir="html5"){1}[\s\S]{0,40}(?:lang="html5"|dir="html5"){1}[\s\S]{0,40}(?:lang="html5"|dir="html5"){1}/i.exec(text);
  if (attrLoop) {
    signals.push('attribute_repetition_loop');
    evidence.push(`attribute loop: ${attrLoop[0].slice(0, 80)}`);
  }
  const tagLoop = /(<([a-z][a-z0-9-]*)\b[^<>]*>\s*)\1{11,}/i.exec(text);
  if (tagLoop) {
    signals.push('tag_repetition_loop');
    evidence.push(`tag loop <${tagLoop[2]}> x12+: ${tagLoop[0].slice(0, 80)}`);
  }
  const words = text.toLowerCase().split(/\s+/).filter(Boolean);
  if (words.length >= 120) {
    const counts = new Map<string, number>();
    const total = words.length - 3;
    let peak = 0;
    let peakGram = '';
    for (let i = 0; i < total; i++) {
      const gram = `${words[i]} ${words[i + 1]} ${words[i + 2]} ${words[i + 3]}`;
      const next = (counts.get(gram) ?? 0) + 1;
      counts.set(gram, next);
      if (next > peak) {
        peak = next;
        peakGram = gram;
      }
    }
    if (peak >= 15 && peak / total >= 0.15) {
      signals.push('ngram_repetition_loop');
      evidence.push(`4-gram repeated ${peak}/${total}: "${peakGram.slice(0, 60)}"`);
    }
  }
  const trimmed = text.trim();
  if (isPlaceholderSvgStub(trimmed) || PLACEHOLDER_STUB_PATTERNS.some((re) => re.test(trimmed))) {
    signals.push('placeholder_stub_body');
    evidence.push(`stub body: ${trimmed.slice(0, 80)}`);
  }
  for (const pat of INVENTED_NAMESPACE_PATTERNS) {
    const m = pat.re.exec(text);
    if (m) {
      signals.push('invented_namespace');
      evidence.push(`${pat.label}: ${m[0].slice(0, 80)}`);
      break;
    }
  }
  for (const pat of INVENTED_API_PATTERNS) {
    const m = pat.re.exec(text);
    if (m) {
      signals.push('invented_dom_api');
      evidence.push(`${pat.label}: ${m[0].slice(0, 80)}`);
      break;
    }
  }
  const firstCanvas = /<canvas\b[^<>]*>/i.exec(text);
  if (firstCanvas && !/<\/canvas(?=[\t\n\f\r />])/i.test(text.slice(firstCanvas.index))) {
    if (/<script(?=[\t\n\f\r />])/i.test(text.slice(firstCanvas.index + firstCanvas[0].length))) {
      signals.push('unclosed_canvas_before_script');
      evidence.push('unclosed <canvas> swallows <script> fallback');
    }
  }
  if (!domain || domain === 'svg') {
    const pathMatches = text.matchAll(/\bd\s*=\s*["']([^"']{24,})["']/gi);
    for (const pm of pathMatches) {
      const nums = (pm[1].match(/-?\d+(?:\.\d+)?/g) ?? []).map(Number).filter(Number.isFinite);
      if (nums.length >= 12) {
        const xs = nums.filter((_, i) => i % 2 === 0);
        const ys = nums.filter((_, i) => i % 2 === 1);
        const uniqueX = new Set(xs.map((n) => n.toFixed(1))).size;
        const uniqueY = new Set(ys.map((n) => n.toFixed(1))).size;
        if (uniqueX === 1 || uniqueY === 1) {
          signals.push('coord_1d_collapse');
          evidence.push(`1D path collapse (uniqueX=${uniqueX}, uniqueY=${uniqueY})`);
          break;
        }
      }
    }
  }
  const weight = (s: QuantCollapseSignal): number => {
    switch (s) {
      case 'attribute_repetition_loop':
      case 'tag_repetition_loop':
      case 'ngram_repetition_loop':
      case 'placeholder_stub_body':
      case 'invented_namespace':
      case 'invented_dom_api':
      case 'coord_1d_collapse':
      case 'rubber_stamp_all_zero_judge':
      case 'placeholder_judge_echo':
        return 1.0;
      case 'unclosed_canvas_before_script':
        return 0.6;
    }
  };
  const score = Math.min(1, signals.reduce((sum, s) => sum + weight(s), 0));
  return { collapsed: score >= 1, score, signals, evidence, };
}
export function detectDegenerateJudgeOutput(input: Pick<FailureInput, 'judgeAxes' | 'judgeDirectives' | 'judgeRationale' | 'activeRatio' | 'physicsOk'>): QuantCollapseReport {
  const signals: QuantCollapseSignal[] = [];
  const evidence: string[] = [];
  const axisVals = input.judgeAxes ? Object.values(input.judgeAxes).filter((v) => Number.isFinite(v)) : [];
  const isBlankOrFailedRender = input.physicsOk === false || (typeof input.activeRatio === 'number' && input.activeRatio < 0.005);
  if (!isBlankOrFailedRender && axisVals.length >= 4 && axisVals.every((v) => v === 0)) {
    signals.push('rubber_stamp_all_zero_judge');
    evidence.push(`all ${axisVals.length} judge axes equal 0`);
  }
  const directives = (input.judgeDirectives ?? []).map((d) => d.trim().toLowerCase()).filter(Boolean);
  const rationale = (input.judgeRationale ?? '').trim().toLowerCase();
  if (
    directives.length > 0 && directives.every((d) => PLACEHOLDER_DIRECTIVES.has(d)) || rationale === 'short'
  ) {
    signals.push('placeholder_judge_echo');
    evidence.push(`placeholder judge echo: directives=${JSON.stringify(directives)}, rationale="${rationale}"`);
  }
  return { collapsed: signals.length > 0, score: signals.length > 0 ? 1 : 0, signals, evidence, };
}
export function classifyFailure(input: FailureInput): ClassifiedFailure {
  const errText = (input.error ?? '').trim();
  const errLower = errText.toLowerCase();
  const raw = input.rawOutput ?? '';
  if (
    input.httpStatus === 429 || input.httpStatus === 401 || input.httpStatus === 403
    || /rate.?limit|quota|1313|fair usage|fetch failed|econnrefused|enotfound|etimedout|timeout calling|precondition failed|allocation refused|too many active sessions/.test(errLower)
  ) {
    const hardQuota = input.httpStatus === 401 || input.httpStatus === 403 || /quota|1313|fair usage|precondition failed|allocation refused/.test(errLower);
    return {
      locus: 'operator_infra_quota',
      tier: hardQuota ? 'T5_unrecoverable_halt' : 'T4_lane_quarantine',
      code: input.httpStatus === 429 ? 'quota_429' : /1313|fair usage/.test(errLower) ? 'risk_throttle_1313' : /timeout/.test(errLower) ? 'endpoint_timeout' : 'infra_unreachable',
      reason: errText || `HTTP ${input.httpStatus}`,
      retryable: !hardQuota,
    };
  }
  if (
    /reasoning-exhausted|thinking_starvation/.test(errLower)
    || (input.finishReason === 'length' && (input.contentLength ?? raw.trim().length) === 0 && input.hasReasoningContent)
  ) {
    return {
      locus: 'wire_protocol_budget',
      tier: 'T3_judge_recalibration',
      code: 'thinking_starvation',
      reason: errText || 'Output budget exhausted inside reasoning tokens before emitting visible content',
      retryable: true,
    };
  }
  const isInvalidJudgeJson = /invalid judge json|judge parse|malformed json/i.test(errText)
    || (input.stage === 'judge' && /json|syntaxerror/i.test(errText));
  if (input.finishReason === 'length') {
    if (isInvalidJudgeJson) {
      return {
        locus: 'evaluator_judge',
        tier: 'T3_judge_recalibration',
        code: 'invalid_judge_json',
        reason: errText || 'Evaluator JSON truncated at token ceiling',
        retryable: true,
      };
    }
    const contentLen = input.contentLength ?? raw.trim().length;
    return {
      locus: 'wire_protocol_budget',
      tier: 'T2_bounded_ralph_reheal',
      code: 'output_truncated',
      reason: errText || (contentLen > 0
        ? `Output truncated at token ceiling (finish_reason=length, contentLength=${contentLen})`
        : 'Output truncated at token ceiling before emitting visible content (finish_reason=length)'),
      retryable: true,
    };
  }
  const judgeCollapse = detectDegenerateJudgeOutput(input);
  if (judgeCollapse.collapsed) {
    return { locus: 'evaluator_judge', tier: 'T4_lane_quarantine', code: judgeCollapse.signals[0], reason: judgeCollapse.evidence.join('; '), retryable: false, quantCollapse: judgeCollapse, };
  }
  const quant = detectQuantCollapse(raw, input.domain);
  if (quant.collapsed) {
    return { locus: 'model_weights_quant', tier: 'T4_lane_quarantine', code: quant.signals[0], reason: quant.evidence.join('; '), retryable: false, quantCollapse: quant, };
  }
  if (isInvalidJudgeJson) {
    return {
      locus: 'evaluator_judge',
      tier: 'T1_deterministic_format_strip',
      code: 'invalid_judge_json',
      reason: errText || 'Evaluator returned unparseable JSON',
      retryable: true,
    };
  }
  if (
    quant.signals.includes('unclosed_canvas_before_script') || hasThinkTags(raw) || hasThinkTags(errText)
    || /unclosed fence|unexpected token|root.?tag|circle.?alias|operator.*"sum"/i.test(`${errText}\n${raw}\n${(input.consoleErrors ?? []).join('\n')}`)
  ) {
    return {
      locus: 'output_formatting',
      tier: 'T1_deterministic_format_strip',
      code: 'format_drift',
      reason: errText || quant.evidence[0] || 'Recoverable markup/formatting drift',
      retryable: true,
      quantCollapse: quant.signals.length > 0 ? quant : undefined,
    };
  }
  const physics = input.physicsReasons ?? [];
  const pageErrors = input.pageErrors ?? [];
  if (physics.length > 0 || pageErrors.length > 0 || /blank_or_sparse|webgl|negative|radius provided|pageerror|render failed/i.test(errLower)) {
    return {
      locus: 'domain_physics_render',
      tier: input.repaired ? 'T4_lane_quarantine' : 'T2_bounded_ralph_reheal',
      code: physics[0] ?? 'render_physics_error',
      reason: errText || [...physics, ...pageErrors].join('; '),
      retryable: !input.repaired,
    };
  }
  if (/stale lease|lock|concurrent|dispatch|missing seat|orphan|race|aborted/i.test(errLower)) {
    return { locus: 'agent_orchestration', tier: 'T2_bounded_ralph_reheal', code: 'orchestration_fault', reason: errText, retryable: true, };
  }
  return { locus: 'sinter_harness_core', tier: 'T5_unrecoverable_halt', code: 'harness_error', reason: errText || 'Unclassified S1NTR harness error', retryable: false, };
}
export const DEFAULT_QUANT_COLLAPSE_BENCH_THRESHOLD = 2;
export const DEFAULT_CONSECUTIVE_SEVERE_BENCH_THRESHOLD = 3;
export function shouldBenchLane(
  lane: string, history: readonly LaneAttemptRecord[], options?: { quantCollapseThreshold?: number; consecutiveSevereThreshold?: number },
): LaneHealthVerdict {
  const quantThreshold = options?.quantCollapseThreshold ?? DEFAULT_QUANT_COLLAPSE_BENCH_THRESHOLD;
  const severeThreshold = options?.consecutiveSevereThreshold ?? DEFAULT_CONSECUTIVE_SEVERE_BENCH_THRESHOLD;
  const mine = history.filter((r) => r.lane === lane);
  const quantCollapses = mine.filter((r) => !r.ok && (r.classification?.locus === 'model_weights_quant' || r.classification?.quantCollapse?.collapsed),).length;
  let consecutiveSevere = 0;
  for (let i = mine.length - 1; i >= 0; i--) {
    const rec = mine[i];
    if (rec.ok) break;
    const tier = rec.classification?.tier;
    if (tier === 'T4_lane_quarantine' || tier === 'T5_unrecoverable_halt') { consecutiveSevere += 1; } else { break; }
  }
  if (quantCollapses >= quantThreshold) {
    return {
      lane,
      bench: true,
      totalAttempts: mine.length,
      quantCollapses,
      consecutiveSevere,
      reason: `Quarantined: ${quantCollapses} quant/collapse failures >= threshold ${quantThreshold}`,
    };
  }
  if (consecutiveSevere >= severeThreshold) {
    return {
      lane,
      bench: true,
      totalAttempts: mine.length,
      quantCollapses,
      consecutiveSevere,
      reason: `Quarantined: ${consecutiveSevere} consecutive T4/T5 failures >= threshold ${severeThreshold}`,
    };
  }
  return { lane, bench: false, totalAttempts: mine.length, quantCollapses, consecutiveSevere, reason: 'healthy', };
}
export class LaneHealthTracker {
  private readonly records: LaneAttemptRecord[] = [];
  private readonly quarantined = new Map<string, LaneHealthVerdict>();
  private readonly quantCollapseThreshold: number;
  private readonly consecutiveSevereThreshold: number;
  constructor(options?: { quantCollapseThreshold?: number; consecutiveSevereThreshold?: number }) {
    this.quantCollapseThreshold = options?.quantCollapseThreshold ?? DEFAULT_QUANT_COLLAPSE_BENCH_THRESHOLD;
    this.consecutiveSevereThreshold = options?.consecutiveSevereThreshold ?? DEFAULT_CONSECUTIVE_SEVERE_BENCH_THRESHOLD;
  }
  record(entry: LaneAttemptRecord): LaneHealthVerdict {
    this.records.push(entry);
    const verdict = shouldBenchLane(entry.lane, this.records, { quantCollapseThreshold: this.quantCollapseThreshold, consecutiveSevereThreshold: this.consecutiveSevereThreshold, });
    if (verdict.bench && !this.quarantined.has(entry.lane)) { this.quarantined.set(entry.lane, verdict); }
    return this.quarantined.get(entry.lane) ?? verdict;
  }
  isQuarantined(lane: string): boolean { return this.quarantined.has(lane); }
  getQuarantined(): LaneHealthVerdict[] { return [...this.quarantined.values()]; }
  getHistory(): readonly LaneAttemptRecord[] { return [...this.records]; }
  matrix(): Record<FailureLocus, Record<RecoveryTier, number>> {
    const table = {} as Record<FailureLocus, Record<RecoveryTier, number>>;
    for (const locus of ALL_FAILURE_LOCI) {
      table[locus] = {} as Record<RecoveryTier, number>;
      for (const tier of ALL_RECOVERY_TIERS) { table[locus][tier] = 0; }
    }
    for (const rec of this.records) {
      if (!rec.ok && rec.classification) { table[rec.classification.locus][rec.classification.tier] += 1; }
    }
    return table;
  }
}
