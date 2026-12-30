export interface EngagementMetrics { dwellRate: number; scrollDepth: number; interactionRate: number; retentionScore: number; }
export const ENGAGEMENT_WEIGHTS = { dwellRate: 0.3, scrollDepth: 0.2, interactionRate: 0.3, retentionScore: 0.2, } as const;
export const NEUTRAL_ENGAGEMENT = 0.5;
export class EngagementFitness {
  score(metrics: EngagementMetrics): number {
    const clamped = this.clampMetrics(metrics);
    return (
      clamped.dwellRate * ENGAGEMENT_WEIGHTS.dwellRate + clamped.scrollDepth * ENGAGEMENT_WEIGHTS.scrollDepth
      + clamped.interactionRate * ENGAGEMENT_WEIGHTS.interactionRate
      + clamped.retentionScore * ENGAGEMENT_WEIGHTS.retentionScore
    );
  }
  neutralScore(): number { return NEUTRAL_ENGAGEMENT; }
  private clampMetrics(m: EngagementMetrics): EngagementMetrics {
    return {
      dwellRate: Math.max(0, Math.min(1, m.dwellRate)),
      scrollDepth: Math.max(0, Math.min(1, m.scrollDepth)),
      interactionRate: Math.max(0, Math.min(1, m.interactionRate)),
      retentionScore: Math.max(0, Math.min(1, m.retentionScore)),
    };
  }
}
