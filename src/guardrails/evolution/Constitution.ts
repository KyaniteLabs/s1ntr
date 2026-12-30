import { LearnedRule, ErrorPattern, ExecutionContext } from '../core/types.js';
export interface FailureRecord {
  id: string;
  timestamp: number;
  taskId: string;
  guardrailId: string;
  errorType: string;
  errorMessage: string;
  context: ExecutionContext;
  resolution: 'autoFixed' | 'humanResolved' | 'escalated' | 'failed';
  fixDetails?: string;
  verified?: boolean;
}
export function isVerifiedFix(failure: Pick<FailureRecord, 'resolution' | 'verified'>): boolean { return failure.resolution === 'autoFixed' && failure.verified === true; }
export interface RuleApplication { ruleId: string; timestamp: number; success: boolean; context: string; }
export class Constitution {
  private rules: Map<string, LearnedRule> = new Map();
  private failures: FailureRecord[] = [];
  private applications: RuleApplication[] = [];
  private minConfidence = 0.3;
  private maxConfidence = 0.95;
  // eslint-disable-next-line @typescript-eslint/require-await
  async learnFromFailure(failure: FailureRecord): Promise<LearnedRule | null> {
    if (failure.resolution === 'failed') { return null; }
    const pattern = this.extractPattern(failure);
    const existingRule = this.findSimilarRule(pattern);
    if (existingRule) {
      this.updateRule(existingRule.id, isVerifiedFix(failure));
      return existingRule;
    }
    const rule: LearnedRule = {
      id: `rule-${Date.now()}-${Math.random().toString(36).substring(2, 9)}`,
      pattern,
      prevention: this.generatePrevention(pattern, failure),
      remediation: this.generateRemediation(pattern, failure),
      confidence: 0.5, // Start with medium confidence
      active: true,
      successCount: isVerifiedFix(failure) ? 1 : 0,
      failureCount: isVerifiedFix(failure) ? 0 : 1,
      createdAt: Date.now(),
      updatedAt: Date.now(),
    };
    this.rules.set(rule.id, rule);
    this.failures.push(failure);
    return rule;
  }
  // eslint-disable-next-line @typescript-eslint/require-await
  async applyPrevention(
    context: ExecutionContext, proposedAction: string
  ): Promise<{ prevented: boolean; reason?: string; ruleId?: string }> {
    for (const rule of this.getActiveRules()) {
      if (this.matchesPattern(rule.pattern, context, proposedAction)) {
        this.recordApplication(rule.id, true, 'prevention_check');
        return { prevented: true, reason: rule.prevention, ruleId: rule.id, };
      }
    }
    return { prevented: false };
  }
  ruleMatchesAction(ruleId: string, context: ExecutionContext, proposedAction: string): boolean {
    const rule = this.rules.get(ruleId);
    if (!rule || !rule.active) return false;
    if (!this.matchesPattern(rule.pattern, context, proposedAction)) return false;
    this.recordApplication(rule.id, true, 'prevention_check');
    return true;
  }
  // eslint-disable-next-line @typescript-eslint/require-await
  async getRemediationSuggestion(
    error: Error | string, _context: ExecutionContext
  ): Promise<{ suggestion?: string; ruleId?: string; confidence: number }> {
    const errorMessage = error instanceof Error ? error.message : String(error);
    const matchingRules = Array.from(this.rules.values()) .filter(r => r.active && this.errorMatchesPattern(r.pattern, errorMessage)) .sort((a, b) => b.confidence - a.confidence);
    if (matchingRules.length === 0) { return { confidence: 0 }; }
    const bestRule = matchingRules[0];
    this.recordApplication(bestRule.id, true, 'remediation_suggestion');
    return { suggestion: bestRule.remediation, ruleId: bestRule.id, confidence: bestRule.confidence, };
  }
  updateRuleConfidence(ruleId: string, success: boolean): void {
    const rule = this.rules.get(ruleId);
    if (!rule) return;
    rule.updatedAt = Date.now();
    if (success) {
      rule.successCount++;
      rule.confidence = Math.min(this.maxConfidence, rule.confidence + 0.1);
    } else {
      rule.failureCount++;
      rule.confidence = Math.max(this.minConfidence, rule.confidence - 0.2);
    }
    if (rule.confidence < this.minConfidence) { rule.active = false; }
  }
  getActiveRules(): LearnedRule[] { return Array.from(this.rules.values()) .filter(r => r.active) .sort((a, b) => b.confidence - a.confidence); }
  getAllRules(): LearnedRule[] { return Array.from(this.rules.values()); }
  getRule(id: string): LearnedRule | undefined { return this.rules.get(id); }
  getFailureStats(): { totalFailures: number; autoFixed: number; humanResolved: number; escalated: number; failed: number; uniqueErrorTypes: number; } {
    const stats: { totalFailures: number; autoFixed: number; humanResolved: number; escalated: number; failed: number; uniqueErrorTypes: number; } = {
      totalFailures: this.failures.length,
      autoFixed: this.failures.filter(f => f.resolution === 'autoFixed').length,
      humanResolved: this.failures.filter(f => f.resolution === 'humanResolved').length,
      escalated: this.failures.filter(f => f.resolution === 'escalated').length,
      failed: this.failures.filter(f => f.resolution === 'failed').length,
      uniqueErrorTypes: new Set(this.failures.map(f => f.errorType)).size,
    };
    return stats;
  }
  getEffectivenessReport(): { totalRules: number; activeRules: number; avgConfidence: number; totalApplications: number; successRate: number; } {
    const allRules = this.getAllRules();
    const activeRules = this.getActiveRules();
    if (allRules.length === 0) { return { totalRules: 0, activeRules: 0, avgConfidence: 0, totalApplications: 0, successRate: 0, }; }
    const totalApplications = this.applications.length;
    const successfulApplications = this.applications.filter(a => a.success).length;
    return {
      totalRules: allRules.length,
      activeRules: activeRules.length,
      avgConfidence: allRules.reduce((sum, r) => sum + r.confidence, 0) / allRules.length,
      totalApplications,
      successRate: totalApplications > 0 ? successfulApplications / totalApplications : 0,
    };
  }
  export(): { rules: LearnedRule[]; stats: ReturnType<Constitution['getEffectivenessReport']> } { return { rules: this.getAllRules(), stats: this.getEffectivenessReport(), }; }
  import(data: { rules: LearnedRule[] }): void {
    for (const rule of data.rules) { this.rules.set(rule.id, rule); }
  }
  private extractPattern(failure: FailureRecord): ErrorPattern {
    const errorTokens = failure.errorMessage
      .split(/\s+/)
      .filter(t => t.length > 3 && !['error', 'failed', 'cannot'].includes(t.toLowerCase()))
      .slice(0, 5);
    return {
      messagePattern: new RegExp(errorTokens.join('.*'), 'i'),
      errorType: failure.errorType,
      contextConditions: { guardrailId: failure.guardrailId, hasFixDetails: !!failure.fixDetails, },
    };
  }
  private findSimilarRule(pattern: ErrorPattern): LearnedRule | null {
    for (const rule of this.rules.values()) {
      if (rule.pattern.errorType === pattern.errorType) { return rule; }
    }
    return null;
  }
  private matchesPattern(
    pattern: ErrorPattern, _context: ExecutionContext, proposedAction: string
  ): boolean {
    if (pattern.contextConditions?.guardrailId) {
      // Could check specific conditions
    }
    if (pattern.messagePattern && !pattern.messagePattern.test(proposedAction)) { return false; }
    return true;
  }
  private errorMatchesPattern(pattern: ErrorPattern, errorMessage: string): boolean {
    if (pattern.messagePattern) { return pattern.messagePattern.test(errorMessage); }
    return false;
  }
  private generatePrevention(_pattern: ErrorPattern, failure: FailureRecord): string {
    void _pattern;
    return `Before ${failure.errorType}: Ensure proper validation and error handling`;
  }
  private generateRemediation(_pattern: ErrorPattern, failure: FailureRecord): string {
    void _pattern;
    if (failure.fixDetails) { return failure.fixDetails; }
    return `Fix ${failure.errorType}: Review error message and apply appropriate fix`;
  }
  private updateRule(ruleId: string, wasSuccessful: boolean): void {
    const rule = this.rules.get(ruleId);
    if (rule) {
      rule.updatedAt = Date.now();
      if (wasSuccessful) {
        rule.successCount++;
        rule.confidence = Math.min(this.maxConfidence, rule.confidence + 0.05);
      } else { rule.failureCount++; }
    }
  }
  private recordApplication(ruleId: string, success: boolean, context: string): void { this.applications.push({ ruleId, timestamp: Date.now(), success, context, }); }
}
let globalConstitution: Constitution | null = null;
export function initializeConstitution(): Constitution {
  globalConstitution = new Constitution();
  return globalConstitution;
}
export function getConstitution(): Constitution | null { return globalConstitution; }
