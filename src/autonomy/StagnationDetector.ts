import type { GardenHealthMetrics } from './GardenHealthMonitor.js';
export interface StagnationResult {
  isStagnant: boolean;
  severity: number;
  signals: Array<{ metric: string; value: number; threshold: number; description: string; }>;
  recommendations: string[];
}
export interface StagnationDetectorConfig { stagnationWindow?: number; minQualityDelta?: number; }
const DEFAULT_WINDOW = 5;
const DEFAULT_MIN_DELTA = 0.01;
export class StagnationDetector {
  private readonly stagnationWindow: number;
  private readonly minQualityDelta: number;
  constructor(config: StagnationDetectorConfig = {}) {
    this.stagnationWindow = config.stagnationWindow ?? DEFAULT_WINDOW;
    this.minQualityDelta = config.minQualityDelta ?? DEFAULT_MIN_DELTA;
  }
  detect(history: GardenHealthMetrics[]): StagnationResult {
    const signals: StagnationResult['signals'] = [];
    const recommendations: string[] = [];
    if (history.length < Math.max(2, this.stagnationWindow)) { return { isStagnant: false, severity: 0, signals: [], recommendations: [] }; }
    const recent = history.slice(-this.stagnationWindow);
    const first = recent[0];
    const last = recent[recent.length - 1];
    const qualityDelta = (last.qualityHealth ?? last.fertilityYield) - (first.qualityHealth ?? first.fertilityYield);
    if (qualityDelta < this.minQualityDelta) {
      signals.push({
        metric: 'qualityHealth',
        value: qualityDelta,
        threshold: this.minQualityDelta,
        description: `Mean quality ${qualityDelta >= 0 ? 'flat' : 'declining'} over ${recent.length} cycles`,
      });
      recommendations.push('Increase exploration ratio to find new fertile niches');
    }
    const occupancyDelta = last.nicheOccupancy - first.nicheOccupancy;
    if (occupancyDelta <= 0 && last.nicheOccupancy < 0.5) {
      signals.push({
        metric: 'nicheOccupancy',
        value: occupancyDelta,
        threshold: 0,
        description: `Niche occupancy stuck at ${last.nicheOccupancy.toFixed(2)}`,
      });
      recommendations.push('Schedule frontier-seeking dreams to expand archive');
    }
    const healthDelta = last.healthScore - first.healthScore;
    if (healthDelta < -0.05) {
      signals.push({
        metric: 'healthScore',
        value: healthDelta,
        threshold: -0.05,
        description: `Health declining by ${Math.abs(healthDelta).toFixed(3)} per window`,
      });
      recommendations.push('Activate compost resurrection to recover valuable fragments');
    }
    if (last.tasteAlignment < 0.3 && first.tasteAlignment > 0) {
      signals.push({
        metric: 'tasteAlignment',
        value: last.tasteAlignment,
        threshold: 0.3,
        description: `Taste alignment dropped to ${last.tasteAlignment.toFixed(2)}`,
      });
      recommendations.push('Retrain taste model with recent preference data');
    }
    if (last.archiveSize === first.archiveSize && last.archiveSize > 0 && last.nicheOccupancy < 0.7) {
      signals.push({
        metric: 'archiveSize',
        value: last.archiveSize,
        threshold: first.archiveSize + 1,
        description: `Archive size unchanged at ${last.archiveSize} entries with room to grow`,
      });
      recommendations.push('Run fresh exploration tasks to grow the archive');
    }
    const severity = Math.min(1, signals.length * 0.25);
    const isStagnant = signals.length >= 2;
    return { isStagnant, severity, signals, recommendations };
  }
}
