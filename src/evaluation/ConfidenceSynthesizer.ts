import type { ScoringResult } from '../core/ScoringEngine.js';
import type { AestheticReport } from '../aesthetic/types.js';
import type { ConfidenceReport, ConfidenceDimension, AgreementLevel } from './types.js';
const MAJOR_DIVERGENCE_THRESHOLD = 0.3;
const MINOR_DIVERGENCE_THRESHOLD = 0.15;
export function synthesize(
  scoringResult: ScoringResult, aestheticReport: AestheticReport, weights: { scoring?: number; aesthetic?: number } = {},
): ConfidenceReport {
  const scoringWeight = weights.scoring ?? 0.6;
  const aestheticWeight = weights.aesthetic ?? 0.4;
  const scoringScore = scoringResult.score;
  const aestheticScore = aestheticReport.score;
  const quality = (scoringScore * scoringWeight) + (aestheticScore * aestheticWeight);
  const delta = Math.abs(scoringScore - aestheticScore);
  const agreement: AgreementLevel =
    delta > MAJOR_DIVERGENCE_THRESHOLD ? 'major-divergence' : delta > MINOR_DIVERGENCE_THRESHOLD ? 'minor-divergence' : 'consensus';
  let confidence: number;
  if (agreement === 'consensus') { confidence = 0.95; } else if (agreement === 'minor-divergence') { confidence = 0.75 - (delta - MINOR_DIVERGENCE_THRESHOLD); } else { confidence = 0.45 - (delta - MAJOR_DIVERGENCE_THRESHOLD) * 0.5; }
  confidence = Math.max(0.1, Math.min(1.0, confidence));
  const dimensions: ConfidenceDimension[] = [];
  for (const [name, score] of Object.entries(scoringResult.dimensions)) {
    if (score !== undefined) { dimensions.push({ name, score, source: 'scoring-engine' }); }
  }
  dimensions.push({ name: 'aesthetic', score: aestheticScore, source: 'aesthetic-critic', });
  const issues: string[] = [
    ...(scoringResult.issues ?? []),
    ...aestheticReport.violations.map(v => `${v.severity}: ${v.message}`),
  ];
  return {
    confidence,
    confidenceBasis: 'heuristic-divergence',
    calibrated: false,
    quality: Math.round(quality * 1000) / 1000,
    dimensions,
    agreement,
    issues,
    scoringResult,
    aestheticReport,
  };
}
export function isTrustworthy(report: ConfidenceReport): boolean { return report.confidence >= 0.3; }
