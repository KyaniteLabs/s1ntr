import { evaluatorCall } from '../../core/EvaluatorScope.js';
import { applyBriefCoveragePenalty, extractBriefElements, formatBriefCoveragePrompt, parseBriefCoverage, type BriefCoverageReport, } from '../../evaluation/BriefCoverage.js';
import { JUDGE_PASSING_THRESHOLD } from '../qualityFloor.js';
import type { AestheticReport, AestheticViolation, DesignConstraints } from '../types.js';
import type { ProviderImageInput } from '../../llm/ProviderTypes.js';
import { Logger } from '../../utils/Logger.js';
import { detectProviderFromUrl } from '../../harness/MultiProviderConfig.js';
import { resolvePromptTier, tiered } from '../../prompts/PromptTier.js';
import { splitThinking } from '../../llm/ModelOutput.js';
export interface LLMJudgeConfig { passingThreshold: number; maxTokens: number; includeReasoning: boolean; dimensions: JudgeDimension[]; brief?: string; }
export type JudgeDimension = 'color' | 'layout' | 'typography' | 'sound' | 'overall' | 'creativity' | 'coherence';
export interface LLMJudgeResult extends AestheticReport { reasoning?: string; dimensionScores?: Record<string, number>; briefCoverage?: BriefCoverageReport; usedLLM: boolean; passScores?: number[]; }
export interface LLMClientLike {
  generate(
    systemPrompt: string, userPrompt: string, signal?: AbortSignal, bypassCache?: boolean, imageInputs?: unknown[], opts?: { jsonMode?: boolean; temperature?: number },
  ): Promise<{ code: string; success: boolean; provenance?: { provider?: string; fallbackUsed?: boolean }; }>;
  getConfig?: () => { model?: string; provider?: string; baseUrl?: string };
}
const DEFAULT_JUDGE_CONFIG: LLMJudgeConfig = { passingThreshold: JUDGE_PASSING_THRESHOLD, maxTokens: 2048, includeReasoning: true, dimensions: ['color', 'layout', 'overall', 'creativity'], };
export const FRAMING_COMPLETENESS_RUBRIC = `Framing, exposure & completeness criteria:
- Subject fully in frame: primary subject sits cleanly inside the viewport with balanced margins; penalize awkward edge clipping or cropped focal forms.
- Level & intentional framing: horizon, alignment, and camera/canvas framing feel deliberate (never accidentally tilted, off-center, or letterboxed into one corner).
- Balanced exposure & clean color contrast: clear figure-ground value separation with deep anchors, readable midtones, and reserved highlights; penalize underexposed dark gloom, blown-out highlights, or muddy grey/olive color averaging.
- Finished detail: surfaces, edges, and secondary motifs look complete and deliberate rather than rough, sparse, or half-rendered.`;
export const FRAMING_COMPLETENESS_RUBRIC_COMPACT =
  'Framing & completeness checks: subject fully in frame (no accidental edge clipping), level/intentional framing, balanced exposure with clean figure-ground contrast (not underexposed dark murk or muddy olive/grey), and finished detail.';
const RUBRIC_BANDS = `Score bands (anchor your score in a band first, then refine):
- 0.90-1.00: gallery-grade — subject fully in frame with level/intentional framing, balanced exposure, deliberate clean palette, and finished detail; nothing broken.
- 0.75-0.89: competent — coherent and intentional, but missing one dimension (flat lighting, mild framing flaw, no focal point, sparse detail).
- 0.60-0.74: weak — renders something relevant but underexposed/muddy, awkwardly cropped, visually thin, or accidental-looking.
- 0.40-0.59: poor — barely related to the brief, severely cropped/dark/unfinished, severe visual defects, or mostly empty.
- 0.00-0.39: broken — blank, black, garbled, or unrelated to the brief.
Most competent work belongs in 0.75-0.89. Reserve 0.90+ for work you would exhibit.`;
const JUDGE_AUDIT_STANCE = `<audit_stance role="evaluator">
Claims: tag each as observed / inferred / guessed. Evidence per claim. "Can't tell" beats guessing. Never inflate scores. Judge code AND pixels adversarially.
</audit_stance>`;
const SYSTEM_PROMPT = `You are an expert aesthetic judge for creative code. Evaluate the provided code on a 0.0-1.0 scale.
${JUDGE_AUDIT_STANCE}
${RUBRIC_BANDS}
${FRAMING_COMPLETENESS_RUBRIC}

You MUST respond in this exact format:
SCORE: <number between 0.0 and 1.0>
DIMENSIONS: color=<0-1> layout=<0-1> creativity=<0-1> coherence=<0-1>
REASONING: <1-2 sentences explaining your score>
VIOLATIONS: <comma-separated list of issues, or "none">

Scoring guidelines:
- 0.0-0.3: Broken, incomplete, or visually incoherent
- 0.3-0.5: Functional but bland, dark/underexposed, cropped, poor color choices, no visual hierarchy
- 0.5-0.7: Decent composition, reasonable color use, some creative merit
- 0.7-0.85: Strong aesthetic, balanced exposure, clean framing, good harmony, clear intent, engaging
- 0.85-1.0: Exceptional — striking, subject fully in frame, level intentional framing, balanced exposure, finished detail, visually memorable

Evaluate based on: color harmony, balanced exposure, layout balance, framing & completeness (subject fully in frame, level/intentional framing, finished detail), visual coherence, creativity, and overall impact.`;
const COMPACT_SYSTEM_PROMPT = `${RUBRIC_BANDS}
${FRAMING_COMPLETENESS_RUBRIC_COMPACT}
Reply with ONE line of flat JSON only: {"score":0.0,"color":0.0,"composition":0.0,"creativity":0.0,"coherence":0.0,"reasoning":"...","violations":["..."]}. No markdown. No nested objects.`;
function buildJudgePrompt(code: string, domain: string, constraints: DesignConstraints): string {
  const constraintHints: string[] = [];
  if (constraints.color.maxColors < 7) {
    constraintHints.push(`- Max ${constraints.color.maxColors} colors allowed`);
  }
  if (constraints.general.minAestheticScore > 0.6) {
    constraintHints.push(`- Minimum aesthetic bar is ${constraints.general.minAestheticScore}`);
  }
  if (constraints.general.forbiddenPatterns.length > 0) {
    constraintHints.push(`- Forbidden patterns: ${constraints.general.forbiddenPatterns.join(', ')}`);
  }
  const constraintBlock = constraintHints.length > 0
    ? `\nDesign constraints:\n${constraintHints.join('\n')}`
    : '';
  return `Evaluate this ${domain} creative code for aesthetic quality:

\`\`\`
${code.slice(0, 3000)}
\`\`\`${constraintBlock}

Respond with SCORE, DIMENSIONS, REASONING, and VIOLATIONS.`;
}
function buildImageNote(imageInputs: ProviderImageInput[]): string {
  const first = imageInputs[0];
  const dims = first?.width && first?.height ? ` ${first.width}x${first.height}` : '';
  return `\nA rendered screenshot of the artifact is attached (${first?.mimeType ?? 'image'}${dims}). Judge the visible rendered result first — verify that the subject is fully in frame, framing is level and intentional, exposure and color contrast are balanced (neither underexposed gloom nor muddy averaging), and detail looks finished; use the code only to diagnose violations.`;
}
const JUDGE_KEYS = ['score', 'color', 'layout', 'composition', 'creativity', 'coherence', 'framing', 'completeness', 'exposure'] as const;
function extractJsonObjects(text: string): string[] {
  const results: string[] = [];
  let depth = 0;
  let start = -1;
  let inString = false;
  let escaped = false;
  for (let i = 0; i < text.length; i += 1) {
    const ch = text[i];
    if (inString) {
      if (escaped) { escaped = false; continue; }
      if (ch === '\\') { escaped = true; continue; }
      if (ch === '"') inString = false;
      continue;
    }
    if (ch === '"') { inString = true; continue; }
    if (ch === '{') {
      if (depth === 0) start = i;
      depth += 1;
    } else if (ch === '}' && depth > 0) {
      depth -= 1;
      if (depth === 0 && start >= 0) {
        results.push(text.slice(start, i + 1));
        start = -1;
      }
    }
  }
  return results;
}
function parseJudgeResponse(response: string): { parsed: boolean; score: number; reasoning: string; violations: AestheticViolation[]; dimensionScores: Record<string, number>; } {
  const cleaned = splitThinking(response).answer || response;
  let score = 0;
  let parsedAny = false;
  let reasoning = '';
  const violations: AestheticViolation[] = [];
  const dimensionScores: Record<string, number> = {};
  const jsonCandidates = extractJsonObjects(cleaned);
  let bestJson: Record<string, unknown> | null = null;
  let bestKeyScore = -1;
  for (const candidate of jsonCandidates) {
    try {
      const parsed = JSON.parse(candidate) as Record<string, unknown>;
      if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) continue;
      if (typeof parsed.score !== 'number' || !Number.isFinite(parsed.score)) continue;
      const judgeKeyHits = JUDGE_KEYS.reduce((n, k) => n + (k in parsed ? 1 : 0), 0)
        + (['framing', 'completeness', 'exposure'].reduce((n, k) => n + (k in parsed ? 2 : 0), 0));
      if (judgeKeyHits > bestKeyScore) {
        bestKeyScore = judgeKeyHits;
        bestJson = parsed;
      }
    } catch {
      // Skip malformed JSON fragments
    }
  }
  if (bestJson) {
    score = Math.max(0, Math.min(1, bestJson.score as number));
    parsedAny = true;
    for (const key of ['color', 'layout', 'composition', 'creativity', 'coherence', 'framing', 'completeness', 'exposure']) {
      if (typeof bestJson[key] === 'number' && Number.isFinite(bestJson[key])) { dimensionScores[key] = Math.max(0, Math.min(1, bestJson[key] as number)); }
    }
    if (typeof bestJson.reasoning === 'string') { reasoning = bestJson.reasoning; }
    const parsedViolations = bestJson.violations;
    const violationItems = Array.isArray(parsedViolations)
      ? parsedViolations
      : typeof parsedViolations === 'string' && parsedViolations.toLowerCase() !== 'none' ? parsedViolations.split(',') : [];
    for (const item of violationItems) {
      if (typeof item === 'string' && item.trim()) { violations.push({ rule: 'llm-judge', severity: 'warning' as const, message: item.trim() }); }
    }
    if (parsedAny) { return { parsed: true, score, reasoning, violations, dimensionScores }; }
  }
  const scoreMatch = cleaned.match(/SCORE:\s*([\d.]+)(?:\s*\/\s*([\d.]+))?/i);
  if (scoreMatch) {
    const num = parseFloat(scoreMatch[1]);
    const denom = scoreMatch[2] ? parseFloat(scoreMatch[2]) : undefined;
    if (Number.isFinite(num)) {
      const normalized = denom && Number.isFinite(denom) && denom > 0 ? num / denom : num;
      score = Math.max(0, Math.min(1, normalized));
      parsedAny = true;
    }
  }
  const dimMatch = cleaned.match(/DIMENSIONS:\s*(.+)/i);
  if (dimMatch) {
    const pairs = dimMatch[1].trim().split(/\s+/);
    for (const pair of pairs) {
      const [name, val] = pair.split('=');
      if (name && val) {
        const num = parseFloat(val);
        if (Number.isFinite(num)) { dimensionScores[name] = Math.max(0, Math.min(1, num)); }
      }
    }
  }
  const reasonMatch = cleaned.match(/REASONING:\s*(.+?)(?:\n(?:VIOLATIONS|BRIEF_COVERAGE):|$)/is);
  if (reasonMatch) { reasoning = reasonMatch[1].trim(); }
  const violMatch = cleaned.match(/VIOLATIONS:\s*(.+?)(?:\n|$)/i);
  if (violMatch) {
    const violText = violMatch[1].trim();
    if (violText.toLowerCase() !== 'none') {
      const items = violText.split(',').map(v => v.trim()).filter(v => v.length > 0);
      for (const item of items) { violations.push({ rule: 'llm-judge', severity: 'warning' as const, message: item, }); }
    }
  }
  return { parsed: parsedAny, score, reasoning, violations, dimensionScores };
}
export async function analyzeWithLLMJudge(
  code: string, domain: string, llm: LLMClientLike, constraints: DesignConstraints, config: Partial<LLMJudgeConfig> = {}, imageInputs?: ProviderImageInput[],
): Promise<LLMJudgeResult> {
  const fullConfig = { ...DEFAULT_JUDGE_CONFIG, ...config };
  if (!code || code.trim().length === 0) { return { score: 0, violations: [], passed: false, timestamp: Date.now(), usedLLM: false, }; }
  try {
    const briefElements = fullConfig.brief ? extractBriefElements(fullConfig.brief) : [];
    const briefChecklist = briefElements.length > 0
      ? `\n\n${formatBriefCoveragePrompt(briefElements)}`
      : '';
    const prompt = buildJudgePrompt(code, domain, constraints) + (imageInputs && imageInputs.length > 0 ? buildImageNote(imageInputs) : '') + briefChecklist;
    const llmConfig = llm.getConfig?.();
    const provider = llmConfig?.provider ?? (llmConfig?.baseUrl ? detectProviderFromUrl(llmConfig.baseUrl) : undefined);
    const promptTier = resolvePromptTier(llmConfig?.model ?? '', provider);
    const systemPrompt = tiered({ full: SYSTEM_PROMPT, compact: COMPACT_SYSTEM_PROMPT }, promptTier);
    const callOpts = { jsonMode: promptTier === 'compact', temperature: 0 };
    const result = await evaluatorCall(() => llm.generate(systemPrompt, prompt, undefined, true, imageInputs, callOpts));
    if (!result.success || !result.code) {
      Logger.warn('LLMJudgeCritic', 'LLM judge call failed, failing closed (passed=false)');
      return { score: 0, violations: [], passed: false, timestamp: Date.now(), usedLLM: false, };
    }
    const parsed = parseJudgeResponse(result.code);
    if (!parsed.parsed) {
      Logger.warn('LLMJudgeCritic', 'LLM judge response could not be parsed; failing closed (usedLLM=false, passed=false)');
      return {
        score: 0,
        violations: [{ rule: 'llm-judge-parse-failed', severity: 'error', message: 'LLM judge response contained no parseable score or JSON object', }],
        passed: false,
        timestamp: Date.now(),
        reasoning: parsed.reasoning,
        usedLLM: false,
      };
    }
    const passScores: number[] = [parsed.score];
    let finalScore = parsed.score;
    const nearThreshold = Math.abs(parsed.score - fullConfig.passingThreshold) <= 0.05;
    if (nearThreshold) {
      const pass2Res = await evaluatorCall(() => llm.generate(systemPrompt, prompt, undefined, true, imageInputs, callOpts));
      if (pass2Res.success && pass2Res.code) {
        const pass2 = parseJudgeResponse(pass2Res.code);
        if (pass2.parsed) {
          passScores.push(pass2.score);
          if (Math.abs(pass2.score - parsed.score) >= 0.15) {
            const pass3Res = await evaluatorCall(() => llm.generate(systemPrompt, prompt, undefined, true, imageInputs, callOpts));
            if (pass3Res.success && pass3Res.code) {
              const pass3 = parseJudgeResponse(pass3Res.code);
              if (pass3.parsed) passScores.push(pass3.score);
            }
          }
          const sorted = [...passScores].sort((a, b) => a - b);
          finalScore = sorted.length === 3 ? sorted[1]! : (sorted[0]! + sorted[sorted.length - 1]!) / 2;
        }
      }
    }
    const violations = [...parsed.violations];
    let briefCoverage: BriefCoverageReport | undefined;
    if (briefElements.length > 0) {
      briefCoverage = parseBriefCoverage(result.code, briefElements);
      if (!briefCoverage.parsedFromResponse) {
        violations.push({ rule: 'brief-coverage-unverified', severity: 'warning', message: 'Brief coverage unverified: the judge answer decided none of the brief elements.', });
      } else if (briefCoverage.missingElements.length > 0) {
        const penalized = applyBriefCoveragePenalty(finalScore, briefCoverage);
        finalScore = penalized.score;
        for (const missing of penalized.missingElements) {
          violations.push({
            rule: 'brief-coverage',
            severity: 'warning',
            message: `Missing brief element: ${missing}`,
          });
        }
      }
    }
    const passed = finalScore >= fullConfig.passingThreshold && violations.filter(v => v.severity === 'error').length === 0;
    Logger.info('LLMJudgeCritic', `LLM judge score: ${finalScore.toFixed(3)} for ${domain} (passed=${passed}, passes=${passScores.map(s => s.toFixed(3)).join(',')})`);
    return {
      score: Math.round(finalScore * 1000) / 1000,
      violations,
      passed,
      timestamp: Date.now(),
      reasoning: parsed.reasoning,
      dimensionScores: parsed.dimensionScores,
      passScores,
      ...(briefCoverage ? { briefCoverage } : {}),
      usedLLM: true,
    };
  } catch (error) {
    Logger.error('LLMJudgeCritic', 'LLM judge error, failing closed (passed=false):', error);
    return { score: 0, violations: [], passed: false, timestamp: Date.now(), usedLLM: false, };
  }
}
