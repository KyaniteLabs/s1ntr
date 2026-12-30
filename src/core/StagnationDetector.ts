import { SelfReflectionEngine } from '../improvement/SelfReflection.js';
import { ContextAccumulation } from './ContextAccumulation.js';
import { SuccessRateTracker, type SuccessRateConfig } from './SuccessRateTracker.js';
export interface StagnationCheckResult { shouldBreak: boolean; reason: string; exploreAggressively?: boolean; successRate?: number; }
export class StagnationDetector {
  private bestScore = 0;
  private iterationsSinceLastImprovement = 0;
  private reflectionAttempted = false;
  private readonly selfReflection = new SelfReflectionEngine();
  private readonly successRateTracker: SuccessRateTracker;
  constructor(
    private stagnationThreshold: number, successRateConfig?: SuccessRateConfig
  ) { this.successRateTracker = new SuccessRateTracker(successRateConfig); }
  check(
    iteration: number, evaluationScore: number, noveltyScore: number, prompt: string, domain?: string,
  ): StagnationCheckResult {
    const isSuccess = evaluationScore > 0.7;
    this.successRateTracker.recordAttempt(isSuccess);
    this.selfReflection.recordScore({ iteration, timestamp: Date.now(), overallScore: evaluationScore, technicalScore: evaluationScore, aestheticScore: 0, noveltyScore, domain: domain ?? 'p5', });
    if (noveltyScore > 0.5) { this.iterationsSinceLastImprovement = Math.max(0, this.iterationsSinceLastImprovement - 1); }
    if (evaluationScore > this.bestScore) {
      this.bestScore = evaluationScore;
      this.iterationsSinceLastImprovement = 0;
      this.reflectionAttempted = false;
      return { shouldBreak: false, reason: '', exploreAggressively: this.successRateTracker.shouldExploreAggressively(), successRate: this.successRateTracker.getSuccessRate(), };
    }
    this.iterationsSinceLastImprovement++;
    if (
      this.stagnationThreshold != null && this.stagnationThreshold > 0 && this.iterationsSinceLastImprovement >= this.stagnationThreshold
    ) {
      const suggestions = this.selfReflection.analyze();
      const improvementSpec = suggestions.length > 0 ? this.selfReflection.designImprovementSpec(suggestions[0]) : null;
      if (improvementSpec) {
        if (!this.reflectionAttempted && this.iterationsSinceLastImprovement === this.stagnationThreshold) {
          this.reflectionAttempted = true;
          ContextAccumulation.save({
            iteration: iteration + 0.5,
            prompt,
            usedPrompt: improvementSpec,
            code: '',
            evaluation: { score: 0, issues: [suggestions[0].description, improvementSpec], suggestedAction: suggestions[0].suggestedAction, },
            timestamp: new Date().toISOString(),
            maxIterations: undefined,
          });
          this.iterationsSinceLastImprovement = 0;
          return { shouldBreak: false, reason: '', exploreAggressively: this.successRateTracker.shouldExploreAggressively(), successRate: this.successRateTracker.getSuccessRate(), };
        } else {
          return {
            shouldBreak: true,
            reason: `stagnation detected (${this.iterationsSinceLastImprovement} iterations without improvement)`,
            exploreAggressively: this.successRateTracker.shouldExploreAggressively(),
            successRate: this.successRateTracker.getSuccessRate(),
          };
        }
      } else {
        return {
          shouldBreak: true,
          reason: `stagnation detected (${this.iterationsSinceLastImprovement} iterations without improvement)`,
          exploreAggressively: this.successRateTracker.shouldExploreAggressively(),
          successRate: this.successRateTracker.getSuccessRate(),
        };
      }
    }
    return { shouldBreak: false, reason: '', exploreAggressively: this.successRateTracker.shouldExploreAggressively(), successRate: this.successRateTracker.getSuccessRate(), };
  }
  shouldExploreAggressively(): boolean { return this.successRateTracker.shouldExploreAggressively(); }
  getSuccessRate(): number { return this.successRateTracker.getSuccessRate(); }
  getSuccessRateSnapshot() { return this.successRateTracker.getSnapshot(); }
}
