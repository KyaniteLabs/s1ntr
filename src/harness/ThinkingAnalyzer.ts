import type { LLMResponse } from '../llm/LLMClient.js';
import { reasoningCapture, type DetectedPattern } from '../llm/ReasoningCapture.js';
import { normalizeThinking, stripThinkTags } from '../llm/ThinkingNormalizer.js';
import type { NormalizedThinking } from '../llm/ProviderTypes.js';
export interface ThinkingAnalysis {
  model: string;
  domain: string;
  prompt: string;
  thinkingSummary: string;
  thinkingSource: NormalizedThinking['source'];
  codeRecovered: boolean;
  originalCodeEmpty: boolean;
  detectedPatterns: DetectedPattern[];
  suggestedFix?: AdaptationSuggestion;
  learning: string;
}
export interface AdaptationSuggestion {
  type: 'prompt' | 'model_config' | 'validation' | 'routing';
  description: string;
  priority: 'high' | 'medium' | 'low';
  implementation?: string;
}
export class ThinkingAnalyzer {
  analyze(response: LLMResponse, prompt: string, domain: string, model: string): ThinkingAnalysis {
    let thinking = response.thinking || '';
    let thinkingSource: NormalizedThinking['source'] = thinking ? 'think_tags' : 'none';
    if (!thinking) {
      const normalized = normalizeThinking(response, '');
      if (normalized.source !== 'none') {
        thinking = normalized.text;
        thinkingSource = normalized.source;
      }
    }
    if (!thinking && response.code) {
      const stripped = stripThinkTags(response.code);
      if (stripped.thinking) {
        thinking = stripped.thinking;
        thinkingSource = 'think_tags';
      }
    }
    if (!thinking && response.explanation) {
      const stripped = stripThinkTags(response.explanation);
      if (stripped.thinking) {
        thinking = stripped.thinking;
        thinkingSource = 'think_tags';
      }
    }
    const trace = reasoningCapture.capture({
      model,
      prompt,
      rawOutput: thinking,
      outcome: response.success ? 'success' : 'failure',
      duration: 0, // Not available at this level
      iteration: 1,
    });
    const detectedPatterns = trace.patterns || [];
    if (thinking && (!response.code || response.recoveredFromThinking)) {
      detectedPatterns.push({ type: 'no_code_generation', confidence: 0.9, evidence: 'Model put code inside <think> tags instead of main output', position: 0, });
    }
    const suggestedFix = this.generateSuggestion(detectedPatterns, response, domain, model);
    const learning = this.extractLearning(thinking, detectedPatterns, response.success);
    return {
      model,
      domain,
      prompt: prompt.slice(0, 200),
      thinkingSummary: this.summarizeThinking(thinking),
      thinkingSource,
      codeRecovered: response.recoveredFromThinking || false,
      originalCodeEmpty: !response.code || response.code === '',
      detectedPatterns,
      suggestedFix,
      learning,
    };
  }
  private generateSuggestion(
    patterns: DetectedPattern[], response: LLMResponse, domain: string, model: string
  ): AdaptationSuggestion | undefined {
    if (response.recoveredFromThinking) {
      return {
        type: 'prompt',
        description: `Model ${model} outputs code inside <think> tags`,
        priority: 'high',
        implementation: `Add explicit instruction: "Output your code AFTER the thinking tags, not inside them. The code should be outside <think>...</think> blocks."`,
      };
    }
    const noCodePattern = patterns.find(p => p.type === 'no_code_generation');
    if (noCodePattern) {
      return {
        type: 'model_config',
        description: `Model ${model} not generating code for ${domain}`,
        priority: 'high',
        implementation: `Consider using a different model tier or adjusting temperature/prompt for ${model}`,
      };
    }
    const confusionPattern = patterns.find(p => p.type === 'confusion');
    if (confusionPattern) {
      return {
        type: 'prompt',
        description: `Model confused about ${domain} requirements`,
        priority: 'medium',
        implementation: `Add clearer domain-specific examples and constraints to the prompt`,
      };
    }
    const overEngPattern = patterns.find(p => p.type === 'over_engineering');
    if (overEngPattern) {
      return {
        type: 'validation',
        description: `Model over-engineering simple ${domain} tasks`,
        priority: 'medium',
        implementation: `Add validation rule: reject code with excessive architectural patterns`,
      };
    }
    const timeoutPattern = patterns.find(p => p.type === 'timeout_precursor');
    if (timeoutPattern) {
      return {
        type: 'model_config',
        description: `Model ${model} taking too long to reason`,
        priority: 'high',
        implementation: `Reduce maxTokens or add explicit "be concise" instruction`,
      };
    }
    return undefined;
  }
  private extractLearning(
    _thinking: string, patterns: DetectedPattern[], success: boolean
  ): string {
    if (success && patterns.length === 0) { return 'Clean generation with clear reasoning'; }
    if (patterns.some(p => p.type === 'no_code_generation')) { return 'Model needs explicit instruction on code placement'; }
    if (patterns.some(p => p.type === 'confusion')) { return 'Model unclear on domain requirements - improve prompt specificity'; }
    if (patterns.some(p => p.type === 'over_engineering')) { return 'Model overcomplicating - add simplicity constraints'; }
    if (patterns.some(p => p.type === 'infinite_reconsideration')) { return 'Model stuck in analysis paralysis - add decisiveness instruction'; }
    if (success) { return 'Generation succeeded despite some reasoning inefficiencies'; }
    return 'Review thinking trace for specific failure mode';
  }
  private summarizeThinking(thinking: string): string {
    if (!thinking) return 'No thinking captured';
    const sentences = thinking.split(/[.!?]+/).filter(s => s.trim());
    const firstFew = sentences.slice(0, 3).join('. ');
    if (thinking.length > 200) { return firstFew.substring(0, 200) + '...'; }
    return firstFew;
  }
  getAggregateInsights(analyses: ThinkingAnalysis[]): { commonPatterns: string[]; modelIssues: Record<string, string[]>; recommendedAdaptations: AdaptationSuggestion[]; } {
    const patternCounts: Record<string, number> = {};
    const modelIssues: Record<string, Set<string>> = {};
    const adaptations: Map<string, AdaptationSuggestion> = new Map();
    for (const analysis of analyses) {
      for (const pattern of analysis.detectedPatterns) { patternCounts[pattern.type] = (patternCounts[pattern.type] || 0) + 1; }
      if (!modelIssues[analysis.model]) { modelIssues[analysis.model] = new Set(); }
      for (const pattern of analysis.detectedPatterns) { modelIssues[analysis.model].add(pattern.type); }
      if (analysis.suggestedFix) {
        const key = `${analysis.suggestedFix.type}:${analysis.suggestedFix.description}`;
        adaptations.set(key, analysis.suggestedFix);
      }
    }
    const commonPatterns = Object.entries(patternCounts) .sort((a, b) => b[1] - a[1]) .slice(0, 5) .map(([pattern]) => pattern);
    const modelIssuesArray: Record<string, string[]> = {};
    for (const [model, issues] of Object.entries(modelIssues)) { modelIssuesArray[model] = Array.from(issues); }
    return { commonPatterns, modelIssues: modelIssuesArray, recommendedAdaptations: Array.from(adaptations.values()), };
  }
}
export const thinkingAnalyzer = new ThinkingAnalyzer();
