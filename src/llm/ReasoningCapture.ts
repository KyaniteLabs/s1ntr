import { mkdirSync, existsSync, readFileSync, readdirSync, unlinkSync } from 'fs';
import { join } from 'path';
import { homedir } from 'os';
import { writeFileAtomicSync } from '../utils/atomicWrite.js';
import { Logger } from '../utils/Logger.js';
import { splitThinking } from '../llm/ModelOutput.js';
export const MAX_REASONING_TRACES = 200;
export interface ReasoningTrace {
  id: string;
  timestamp: string;
  sessionId: string;
  model: string;
  prompt: string;
  systemPromptHead?: string;
  repairTransportOk?: boolean;
  repairCodeChars?: number;
  repairReasoningChars?: number;
  rawReasoning: string;
  cleanedReasoning: string;
  code: string;
  outcome: 'success' | 'failure' | 'timeout' | 'aborted';
  error?: string;
  duration: number;
  iteration: number;
  patterns?: DetectedPattern[];
  quality?: ReasoningQuality;
}
export interface DetectedPattern { type: ReasoningPatternType; confidence: number; evidence: string; position: number; }
export type ReasoningPatternType =
  | 'infinite_reconsideration'
  | 'confusion'
  | 'over_engineering'
  | 'hallucination'
  | 'timeout_precursor'
  | 'premature_optimization'
  | 'circular_reasoning'
  | 'excessive_alternatives'
  | 'no_code_generation'
  | 'code_in_thinking'
export interface ReasoningQuality { score: number; efficiency: number; focus: number; actionability: number; }
export interface ReasoningStats { totalTraces: number; patternsByType: Record<ReasoningPatternType, number>; avgQuality: number; avgDuration: number; successRate: number; }
const REASONING_PATTERNS: Array<{ type: ReasoningPatternType; regex: RegExp; confidence: number; description: string; }> = [
  {
    type: 'infinite_reconsideration',
    regex: /(?:actually|let me reconsider|on second thought|wait,?|hmm|maybe|or perhaps|alternatively)[,.]?.*(?:actually|let me reconsider|on second thought|wait,?|hmm|maybe|or perhaps|alternatively)/gi,
    confidence: 0.8,
    description: 'Multiple reconsideration statements indicate circular thinking',
  },
  {
    type: 'confusion',
    regex: /(?:i['']?m not sure|confused|unclear|don['']?t know|uncertain|puzzled|what\?|huh\?)/gi,
    confidence: 0.7,
    description: 'Explicit confusion statements',
  },
  {
    type: 'over_engineering',
    regex: /(?:spatial hash|object pooling|factory pattern|builder pattern|singleton|dependency injection|microservices|distributed|scalability|enterprise)/gi,
    confidence: 0.75,
    description: 'Overly complex architectural patterns for simple tasks',
  },
  {
    type: 'hallucination',
    regex: /(?:Tone\.Reverberator|gl_FragCoord|iResolution|THREE\.[A-Z][a-z]+[A-Z]|createOscillator\(\)|AudioContext\(\))/gi,
    confidence: 0.6,
    description: 'Mentions of APIs that may not exist',
  },
  {
    type: 'timeout_precursor',
    regex: /(?:let me think|thinking|considering|pondering|evaluating|assessing).{100,}/gis,
    confidence: 0.5,
    description: 'Long reasoning without code generation',
  },
  {
    type: 'premature_optimization',
    regex: /(?:performance|optimize|efficiency|speed|fast|memory|garbage collection|cache|lazy loading)/gi,
    confidence: 0.6,
    description: 'Optimization concerns before basic implementation',
  },
  {
    type: 'circular_reasoning',
    regex: /(?:back to|returning to|as i said|as mentioned|like i said)/gi,
    confidence: 0.65,
    description: 'Returning to previously discussed points',
  },
  {
    type: 'excessive_alternatives',
    regex: /(?:or|alternatively|instead|could also|might also|another way).{0,50}(?:or|alternatively|instead|could also|might also|another way).{0,50}(?:or|alternatively|instead|could also|might also|another way)/gi,
    confidence: 0.7,
    description: 'Too many alternative approaches considered',
  },
  {
    type: 'no_code_generation',
    regex: /^(?!.*\b(function|const|let|var|class|if|for|while|import|export|return)\b).*$/gs,
    confidence: 0.9,
    description: 'Reasoning contains no code keywords',
  },
  {
    type: 'code_in_thinking',
    regex: /\bfunction\s+\w+\s*\(|\b(?:const|let|var)\s+\w+\s*=/g,
    confidence: 0.85,
    description: 'Model put code inside <think> tags instead of main output',
  },
];
export class ReasoningCapture {
  private logDir: string;
  private sessionId: string;
  constructor(sessionId?: string) {
    this.logDir = join(homedir(), '.sinter', 'reasoning');
    this.sessionId = sessionId || `${Date.now()}-${Math.random().toString(36).substr(2, 9)}`;
    this.ensureDir();
  }
  private ensureDir(): void {
    if (!existsSync(this.logDir)) { mkdirSync(this.logDir, { recursive: true }); }
  }
  extractReasoning(output: string): { reasoning: string; code: string } {
    const reply = splitThinking(output);
    return { reasoning: reply.thinking, code: reply.answer.trim() };
  }
  detectPatterns(reasoning: string): DetectedPattern[] {
    const patterns: DetectedPattern[] = [];
    for (const pattern of REASONING_PATTERNS) {
      const matches = reasoning.matchAll(pattern.regex);
      for (const match of matches) {
        patterns.push({
          type: pattern.type,
          confidence: pattern.confidence,
          evidence: match[0].substring(0, 100), // First 100 chars as evidence
          position: match.index || 0,
        });
      }
    }
    const uniquePatterns = new Map<number, DetectedPattern>();
    for (const p of patterns) {
      if (!uniquePatterns.has(p.position)) { uniquePatterns.set(p.position, p); }
    }
    return Array.from(uniquePatterns.values()).sort((a, b) => a.position - b.position);
  }
  calculateQuality(reasoning: string, code: string): ReasoningQuality {
    const hasCode = code.length > 50;
    const reasoningLength = reasoning.length;
    const efficiency = hasCode ? Math.min(code.length / (reasoningLength + code.length), 1) : 0;
    const offTopicIndicators = (reasoning.match(/(?:unrelated|off topic|by the way|incidentally|speaking of)/gi) || []).length;
    const focus = Math.max(0, 1 - offTopicIndicators * 0.2);
    const actionability = hasCode ? 1 : 0;
    const score = (efficiency * 0.4 + focus * 0.3 + actionability * 0.3);
    return { score, efficiency, focus, actionability, };
  }
  capture(params: {
    model: string;
    prompt: string;
    rawOutput: string;
    outcome: 'success' | 'failure' | 'timeout' | 'aborted';
    error?: string;
    duration: number;
    iteration: number;
    systemPromptHead?: string;
    repairTransportOk?: boolean;
    repairCodeChars?: number;
    repairReasoningChars?: number;
  }): ReasoningTrace {
    const { reasoning, code } = this.extractReasoning(params.rawOutput);
    const trace: ReasoningTrace = {
      id: `${Date.now()}-${Math.random().toString(36).substr(2, 9)}`,
      timestamp: new Date().toISOString(),
      sessionId: this.sessionId,
      model: params.model,
      prompt: params.prompt,
      systemPromptHead: params.systemPromptHead,
      repairTransportOk: params.repairTransportOk,
      repairCodeChars: params.repairCodeChars,
      repairReasoningChars: params.repairReasoningChars,
      rawReasoning: reasoning,
      cleanedReasoning: this.cleanReasoning(reasoning),
      code,
      outcome: params.outcome,
      error: params.error,
      duration: params.duration,
      iteration: params.iteration,
    };
    trace.patterns = this.detectPatterns(reasoning);
    trace.quality = this.calculateQuality(reasoning, code);
    this.saveTrace(trace);
    return trace;
  }
  private cleanReasoning(reasoning: string): string {
    return reasoning
      .replace(/\n{3,}/g, '\n\n')
      .replace(/^\s+|\s+$/g, '')
      .substring(0, 10000);
  }
  private saveTrace(trace: ReasoningTrace): void {
    const filename = `${trace.id}.json`;
    const filepath = join(this.logDir, filename);
    writeFileAtomicSync(filepath, JSON.stringify(trace, null, 2));
    try {
      const files = readdirSync(this.logDir) .filter(f => f.endsWith('.json'))
        .sort((a, b) => {
          const diff = Number(a.split('-', 1)[0]) - Number(b.split('-', 1)[0]);
          return Number.isFinite(diff) && diff !== 0 ? diff : a.localeCompare(b);
        });
      for (const old of files.slice(0, Math.max(0, files.length - MAX_REASONING_TRACES))) { unlinkSync(join(this.logDir, old)); }
    } catch (err) {
      Logger.warn('ReasoningCapture', `Failed to prune old reasoning traces: ${err instanceof Error ? err.message : String(err)}`);
    }
  }
  getSessionTraces(): ReasoningTrace[] {
    if (!existsSync(this.logDir)) return [];
    const validPatternTypes = new Set<ReasoningPatternType>([
      'infinite_reconsideration',
      'confusion',
      'over_engineering',
      'hallucination',
      'timeout_precursor',
      'premature_optimization',
      'circular_reasoning',
      'excessive_alternatives',
      'no_code_generation',
      'code_in_thinking',
    ]);
    const files = readdirSync(this.logDir) .filter(f => f.endsWith('.json')) .sort();
    return files
      .map(f => {
        try {
          const content = readFileSync(join(this.logDir, f), 'utf-8');
          const parsed: unknown = JSON.parse(content);
          if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return null;
          const t = parsed as Partial<ReasoningTrace>;
          if (typeof t.sessionId !== 'string'
            || typeof t.duration !== 'number' || !Number.isFinite(t.duration) || t.duration < 0) {
            return null;
          }
          if (t.patterns !== undefined && (!Array.isArray(t.patterns) || !t.patterns.every((p) => (
            p !== null && typeof p === 'object' && !Array.isArray(p) && validPatternTypes.has((p as { type: ReasoningPatternType }).type)
          )))) {
            return null;
          }
          if (t.quality !== undefined && (
            !t.quality || typeof t.quality !== 'object' || Array.isArray(t.quality)
            || typeof t.quality.score !== 'number' || !Number.isFinite(t.quality.score)
          )) {
            return null;
          }
          return parsed as ReasoningTrace;
        } catch (err) {
          Logger.warn('ReasoningCapture', `Failed to parse trace file ${f}:`, err);
          return null;
        }
      })
      .filter((t): t is ReasoningTrace => t !== null && t.sessionId === this.sessionId);
  }
  getSessionStats(): ReasoningStats {
    const traces = this.getSessionTraces();
    const patternsByType: Record<ReasoningPatternType, number> = { infinite_reconsideration: 0, confusion: 0, over_engineering: 0, hallucination: 0, timeout_precursor: 0, premature_optimization: 0, circular_reasoning: 0, excessive_alternatives: 0, no_code_generation: 0, code_in_thinking: 0, };
    let totalQuality = 0;
    let totalDuration = 0;
    let successCount = 0;
    for (const trace of traces) {
      for (const pattern of trace.patterns || []) { patternsByType[pattern.type]++; }
      totalQuality += trace.quality?.score || 0;
      totalDuration += trace.duration;
      if (trace.outcome === 'success') successCount++;
    }
    return {
      totalTraces: traces.length,
      patternsByType,
      avgQuality: traces.length > 0 ? totalQuality / traces.length : 0,
      avgDuration: traces.length > 0 ? totalDuration / traces.length : 0,
      successRate: traces.length > 0 ? successCount / traces.length : 0,
    };
  }
  getTracesWithPattern(patternType: ReasoningPatternType): ReasoningTrace[] { return this.getSessionTraces().filter(t => t.patterns?.some(p => p.type === patternType) ); }
  getSessionId(): string { return this.sessionId; }
}
export const reasoningCapture = new ReasoningCapture();
