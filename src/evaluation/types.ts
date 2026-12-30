import type { ScoringResult } from '../core/ScoringEngine.js';
import type { AestheticReport } from '../aesthetic/types.js';
export interface EvaluationCandidate { code: string; prompt?: string; domain?: string; previousOutputs?: string[]; metadata?: Record<string, unknown>; }
export interface ConfidenceDimension { name: string; score: number; source: 'scoring-engine' | 'aesthetic-critic' | 'hybrid'; }
export type AgreementLevel = 'consensus' | 'minor-divergence' | 'major-divergence';
export interface ConfidenceReport {
  confidence: number;
  confidenceBasis: 'heuristic-divergence';
  calibrated: false;
  quality: number;
  dimensions: ConfidenceDimension[];
  agreement: AgreementLevel;
  issues: string[];
  scoringResult: ScoringResult;
  aestheticReport: AestheticReport;
}
export interface HybridWeights { code: number; creative: number; }
export interface HybridJudgment { score: number; confidence: ConfidenceReport; passed: boolean; blockedByDisagreement: boolean; strategies: string[]; }
export interface GoldenCase { id: string; prompt: string; domain: string; minScore: number; maxScore?: number; tags: string[]; }
export interface GoldenSuite { name: string; description?: string; cases: GoldenCase[]; createdAt: string; }
export interface GoldenCaseResult { caseId: string; candidate: EvaluationCandidate; judgment: HybridJudgment; passed: boolean; margin: number; }
export interface GoldenSuiteResult {
  suiteName: string;
  caseResults: GoldenCaseResult[];
  passed: number;
  failed: number;
  total: number;
  averageScore: number;
  suitePassed: boolean;
  evaluationMode?: 'per-case-execution' | 'single-judgment-threshold-sweep';
}
export interface EvaluationFabricResult { judgment: HybridJudgment; suiteResult?: GoldenSuiteResult; durationMs: number; timestamp: string; }
export interface EvaluationFabricConfig { qualityThreshold?: number; minConfidence?: number; scoringStrategy?: string; hybridWeights?: HybridWeights; useLLM?: boolean; }
