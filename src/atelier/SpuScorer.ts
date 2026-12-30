export interface SpuAxes { readonly D: number; readonly A: number; readonly R: number; readonly N: number; }
export type SpuLevel = 'F' | 'D' | 'C' | 'B' | 'A' | 'S' | 'SS' | 'SSS' | 'SSS+' | 'PU';
export function computeLevel(axes: SpuAxes): SpuLevel {
  const { D, A, R, N } = axes;
  const mean = (D + A + R + N) / 4;
  if (D >= 9.9 && A >= 9.8 && R >= 9.9 && N >= 9.8) return 'PU';
  if (D >= 9.65 && A >= 9.4 && R >= 9.6 && N >= 9.2) return 'SSS+';
  if (D >= 9.4 && A >= 9.0 && R >= 9.3 && N >= 8.8 && mean >= 9.2) return 'SSS';
  if (D >= 9.2 && A >= 8.8 && R >= 9.0 && N >= 8.5 && mean >= 9.0) return 'SS';
  if (D >= 9.0 && A >= 8.5 && R >= 9.0 && N >= 8.0 && mean >= 8.8) return 'S';
  if (D >= 8.0) return 'A';
  if (D >= 7.0) return 'B';
  if (D >= 5.0) return 'C';
  if (D >= 3.0) return 'D';
  return 'F';
}
export function fmt(v: number): string { return v.toFixed(2); }
function extractFirstJsonObject(text: string): string | null {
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
      if (depth === 0 && start >= 0) return text.slice(start, i + 1);
    }
  }
  return null;
}
export function parseAxes(text: string): { axes: SpuAxes; judgeLevel: string; defects: unknown[] } | null {
  const candidate = extractFirstJsonObject(text);
  if (!candidate) return null;
  try {
    const parsed = JSON.parse(candidate);
    const num = (v: unknown) => typeof v === 'number' && Number.isFinite(v) ? v : null;
    const D = num(parsed.D), A = num(parsed.A), R = num(parsed.R), N = num(parsed.N);
    if (D === null || A === null || R === null || N === null) return null;
    if ([D, A, R, N].some(value => value < 0 || value > 10)) return null;
    return { axes: { D, A, R, N }, judgeLevel: String(parsed.level ?? 'unrated'), defects: Array.isArray(parsed.defects) ? parsed.defects : [], };
  } catch { return null; }
}
export function canonicalJudgeIdentity(value: unknown): string {
  const text = typeof value === 'string' ? value.trim() : '';
  if (!/^[A-Za-z0-9][A-Za-z0-9._:/-]*$/.test(text)) return '';
  return text.slice(text.lastIndexOf('/') + 1).toLowerCase();
}
export function configuredJudgeIdentity(role: { readonly provider?: unknown; readonly model?: unknown; }): string {
  const provider = canonicalJudgeIdentity(role.provider);
  const model = canonicalJudgeIdentity(role.model);
  return provider && model ? model : '';
}
export function requireIndependentJudges(
  judges: ReadonlyArray<{ readonly vendor?: unknown }>,
): readonly string[] {
  const vendors = [...new Set(judges .map(judge => canonicalJudgeIdentity(judge?.vendor)) .filter(Boolean))];
  if (vendors.length < 2) {
    throw new Error(`SSS_SCORE_INSUFFICIENT_JUDGES:${vendors.length}/2`);
  }
  if (vendors.length !== judges.length) throw new Error('SSS_SCORE_DUPLICATE_OR_INVALID_JUDGE');
  return vendors;
}
export function judgeFamily(identity: unknown): string {
  const text = String(identity ?? '').trim().toLowerCase();
  if (!text) return '';
  const model = text.includes('/') ? text.slice(text.lastIndexOf('/') + 1) : text;
  if (model.startsWith('minimax')) return 'minimax';
  if (model.startsWith('glm')) return 'glm';
  if (model.startsWith('gemini')) return 'google';
  if (model.startsWith('grok')) return 'xai';
  if (model.startsWith('gpt') || model.startsWith('o3') || model.startsWith('o4')) return 'openai';
  if (model.startsWith('claude')) return 'anthropic';
  if (model.startsWith('kimi') || model.startsWith('moonshot')) return 'moonshot';
  if (model.startsWith('qwen')) return 'qwen';
  if (model.startsWith('deepseek')) return 'deepseek';
  return text.includes('/') ? text.slice(0, text.indexOf('/')) : model;
}
export interface PlannedJudgeEye {
  readonly vendor: string;
  readonly lane: 'evaluator' | 'fixed' | 'fixed-text';
  readonly skipReason: null | 'generator-family-exclusion' | 'duplicate-vendor';
  readonly textMode: boolean;
}
export interface JudgeEyePlan { readonly generatorFamily: string; readonly eyes: readonly PlannedJudgeEye[]; readonly familyExclusionApplied: boolean; }
export function judgeEyePlan(input: {
  readonly generatorIdentity: string;
  readonly evaluatorVendor: string;
  readonly minimaxVendor: string;
  readonly glmFlashVendor: string;
  readonly glmTextVendor?: string;
  readonly evaluatorVisionCapable?: boolean;
}): JudgeEyePlan {
  const generatorFamily = judgeFamily(input.generatorIdentity);
  const glmTextVendor = input.glmTextVendor ?? 'glm-5.3';
  const eyes: PlannedJudgeEye[] = [];
  const evaluatorVendor = canonicalJudgeIdentity(input.evaluatorVendor);
  const distinctFromFixed = evaluatorVendor && evaluatorVendor !== canonicalJudgeIdentity(input.minimaxVendor)
    && evaluatorVendor !== canonicalJudgeIdentity(input.glmFlashVendor);
  if (distinctFromFixed) { eyes.push({ vendor: evaluatorVendor, lane: 'evaluator', skipReason: null, textMode: input.evaluatorVisionCapable === false, }); }
  const fixedFamilies = new Map<string, string>([[canonicalJudgeIdentity(input.minimaxVendor), judgeFamily(input.minimaxVendor)], [canonicalJudgeIdentity(input.glmFlashVendor), judgeFamily(input.glmFlashVendor)],]);
  for (const vendor of fixedFamilies.keys()) { eyes.push({ vendor, lane: 'fixed', skipReason: null, textMode: false }); }
  const alternates = eyes.filter(eye => eye.skipReason === null && eye.vendor && familyOfEye(eye.vendor, fixedFamilies) !== generatorFamily);
  const distinctAlternateFamilies = new Set(alternates.map(eye => familyOfEye(eye.vendor, fixedFamilies))).size;
  let familyExclusionApplied = false;
  if (distinctAlternateFamilies >= 2) {
    for (let i = 0; i < eyes.length; i += 1) {
      const eye = eyes[i];
      if (eye.skipReason === null && familyOfEye(eye.vendor, fixedFamilies) === generatorFamily) {
        eyes[i] = { ...eye, skipReason: 'generator-family-exclusion' };
        familyExclusionApplied = true;
      }
    }
  }
  const running = eyes.filter(eye => eye.skipReason === null);
  const runningNonGenerator = new Set(running .filter(eye => familyOfEye(eye.vendor, fixedFamilies) !== generatorFamily) .map(eye => eye.vendor));
  const minimaxEye = eyes.find(eye => eye.vendor === canonicalJudgeIdentity(input.minimaxVendor));
  const minimaxSkipped = minimaxEye?.skipReason === 'generator-family-exclusion';
  if (minimaxSkipped && runningNonGenerator.size < 2 && generatorFamily !== judgeFamily(glmTextVendor)
    && !running.some(eye => eye.vendor === canonicalJudgeIdentity(glmTextVendor))) { eyes.push({ vendor: canonicalJudgeIdentity(glmTextVendor), lane: 'fixed-text', skipReason: null, textMode: true }); }
  return { generatorFamily, eyes, familyExclusionApplied };
}
function familyOfEye(vendor: string, fixedFamilies: Map<string, string>): string { return fixedFamilies.get(vendor) ?? judgeFamily(vendor); }
export interface SpuScorecard {
  readonly scoreScale: 10;
  readonly scoringContract: 'spu-2.0-literal-v1';
  readonly artifact: string;
  readonly domain: string;
  readonly judges: ReadonlyArray<{ readonly vendor: string; readonly axes: SpuAxes }>;
  readonly ensemble: SpuAxes;
  readonly level: SpuLevel;
  readonly defects: readonly unknown[];
  readonly scoredAt: string;
}
export function buildScorecard(input: { artifact: string; domain: string; judges: ReadonlyArray<{ vendor: string; axes: SpuAxes; defects?: readonly unknown[] }>; }): SpuScorecard {
  requireIndependentJudges(input.judges);
  const mean = (key: keyof SpuAxes) => input.judges.reduce((sum, j) => sum + j.axes[key], 0) / Math.max(1, input.judges.length);
  const r2 = (v: number) => Math.round(v * 100) / 100;
  const ensemble: SpuAxes = { D: r2(mean('D')), A: r2(mean('A')), R: r2(mean('R')), N: r2(mean('N')) };
  return {
    scoreScale: 10, scoringContract: 'spu-2.0-literal-v1',
    artifact: input.artifact, domain: input.domain,
    judges: input.judges.map(j => ({ vendor: j.vendor, axes: j.axes })),
    ensemble, level: computeLevel(ensemble),
    defects: input.judges.flatMap(j => j.defects ?? []),
    scoredAt: new Date().toISOString(),
  };
}
