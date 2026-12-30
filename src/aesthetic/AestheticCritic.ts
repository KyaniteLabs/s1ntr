import type { AestheticReport, AestheticViolation, CriticConfig, DesignConstraints, LIREvaluationContext, LIRAwareAestheticReport, PerceptualMediaInput, } from './types.js';
import { DEFAULT_DESIGN_CONSTRAINTS, PRESET_PROFILES } from './types.js';
import { analyzeColorHarmony } from './critics/ColorHarmonyCritic.js';
import { analyzeLayout } from './critics/LayoutCritic.js';
import { analyzeTypography } from './critics/TypographyCritic.js';
import { analyzeSoundHarmony } from './critics/SoundHarmonyCritic.js';
import { analyzeWithLLMJudge, type LLMClientLike, type LLMJudgeResult } from './critics/LLMJudgeCritic.js';
import { detectUiAndVisualSlop } from './antiSlopDetectors.js';
function buildDesignConstraints(config?: Partial<CriticConfig>): DesignConstraints {
  const presetConstraints = config?.preset ? PRESET_PROFILES[config.preset] : undefined;
  const overrides = config?.constraints;
  return {
    ...DEFAULT_DESIGN_CONSTRAINTS,
    ...presetConstraints,
    ...overrides,
    color: { ...DEFAULT_DESIGN_CONSTRAINTS.color, ...presetConstraints?.color, ...overrides?.color, },
    layout: { ...DEFAULT_DESIGN_CONSTRAINTS.layout, ...presetConstraints?.layout, ...overrides?.layout, },
    typography: { ...DEFAULT_DESIGN_CONSTRAINTS.typography, ...presetConstraints?.typography, ...overrides?.typography, },
    sound: { ...DEFAULT_DESIGN_CONSTRAINTS.sound, ...presetConstraints?.sound, ...overrides?.sound, },
    general: { ...DEFAULT_DESIGN_CONSTRAINTS.general, ...presetConstraints?.general, ...overrides?.general, },
  };
}
interface CriticEntry { name: string; analyze: (code: string, constraints: DesignConstraints, media?: PerceptualMediaInput) => AestheticReport; }
const ALL_CRITICS: CriticEntry[] = [ { name: 'color', analyze: analyzeColorHarmony }, { name: 'layout', analyze: analyzeLayout }, { name: 'typography', analyze: analyzeTypography }, { name: 'sound', analyze: analyzeSoundHarmony }, ];
export class AestheticCritic {
  private llmClient?: LLMClientLike;
  setLLMClient(llm: LLMClientLike): void { this.llmClient = llm; }
  async critiqueWithLLM(
    code: string, domain: string = 'p5', config?: Partial<CriticConfig>, imageInputs?: import('../llm/ProviderTypes.js').ProviderImageInput[], brief?: string,
  ): Promise<AestheticReport | LLMJudgeResult> {
    if (!this.llmClient) { return this.critique(code, config); }
    const constraints = buildDesignConstraints(config);
    const heuristicReport = this.critique(code, config);
    const judgeConfig = brief && brief.trim() ? { brief } : {};
    const llmReport = await analyzeWithLLMJudge(code, domain, this.llmClient, constraints, judgeConfig, imageInputs);
    if (llmReport.usedLLM) {
      const blendedScore = (llmReport.score * 0.7) + (heuristicReport.score * 0.3);
      const passed = blendedScore >= constraints.general.minAestheticScore && llmReport.violations.filter(v => v.severity === 'error').length === 0;
      return { ...llmReport, score: Math.round(blendedScore * 1000) / 1000, violations: [...heuristicReport.violations, ...llmReport.violations], passed, };
    }
    return heuristicReport;
  }
  critiqueWithMedia(
    code: string, media: PerceptualMediaInput, config?: Partial<CriticConfig>, domain?: string,
  ): AestheticReport {
    return this.critique(code, config, undefined, domain, media);
  }
  critique(
    code: string, config?: Partial<CriticConfig>, lirContext?: LIREvaluationContext, _domain?: string, media?: PerceptualMediaInput,
  ): AestheticReport {
    const hasMedia = Boolean((media?.frames && media.frames.length > 0) || (media?.audio && media.audio.samples.length > 0));
    if ((!code || code.trim().length === 0) && !hasMedia) { return { score: 0, violations: [], passed: false, timestamp: Date.now() }; }
    const constraints = buildDesignConstraints(config);
    const enabledCritics = config?.enabledCritics ?? ALL_CRITICS.map(c => c.name);
    const critics = ALL_CRITICS.filter(c => enabledCritics.includes(c.name));
    const reports: AestheticReport[] = critics.map(critic => critic.analyze(code ?? '', constraints, media));
    const activeReports = reports.filter(r => r.applicable !== false);
    let avgScore = activeReports.length > 0 ? activeReports.reduce((sum, r) => sum + r.score, 0) / activeReports.length : 0.5;
    const slopViolations = code && !config?.enabledCritics
      ? detectUiAndVisualSlop(code, { domain: _domain })
      : [];
    if (slopViolations.length > 0) {
      avgScore = Math.max(0, avgScore - Math.min(0.35, slopViolations.length * 0.12));
    }
    const allViolations: AestheticViolation[] = [...reports.flatMap(r => r.violations), ...slopViolations];
    const passed = avgScore >= constraints.general.minAestheticScore && allViolations.filter(v => v.severity === 'error').length === 0;
    const baseReport: AestheticReport = { score: Math.round(avgScore * 100) / 100, violations: allViolations, passed, timestamp: Date.now(), ...(activeReports.length === 0 && slopViolations.length === 0 ? { applicable: false } : {}), };
    const useLIR = !!(lirContext?.lirTokens && lirContext.lirTokens.length > 0);
    if (useLIR) {
      const tokens = lirContext!.lirTokens;
      const lirReport: LIRAwareAestheticReport = {
        ...baseReport,
        usedLIR: true,
        structuralMetrics: {
          totalSymbols: tokens.length,
          maxComplexity: Math.max(...tokens.map(t => t.metrics.cyclomaticComplexity)),
          avgNesting: Math.round((tokens.reduce((s, t) => s + t.metrics.nestingDepth, 0) / tokens.length) * 100) / 100,
          callGraphSize: tokens.reduce((s, t) => s + t.metrics.callCount, 0),
        },
      };
      if (lirContext!.visualIntent) { lirReport.coherenceScore = computeCoherence(tokens, lirContext!.visualIntent); }
      return lirReport;
    }
    return baseReport;
  }
}
function computeCoherence(
  tokens: import('../core/lir/types.js').LIRCodeToken[], visualIntent: import('../audio/types.js').VisualMappingParams,
): number {
  const allCalls = new Set(tokens.flatMap(t => t.relationships.calls));
  const expectedVariety = Math.max(visualIntent.palette.hues.length, 3);
  const richnessRatio = Math.min(allCalls.size / (expectedVariety * 2), 1);
  return Math.round(richnessRatio * 100) / 100;
}
export const aestheticCritic = new AestheticCritic();
