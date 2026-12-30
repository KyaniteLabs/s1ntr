export enum CollaborationRole {
  CREATOR = 'creator',
  VISIONARY = 'visionary',
  TECHNICAL_CRITIC = 'technical',
  ARTISTIC_CRITIC = 'artistic',
  DOMAIN_EXPERT = 'domain',
  INTEGRATOR = 'integrator',
  REFINER = 'refiner',
}
export enum CollaborationPhase {
  DIVERGENCE = 'divergence',
  ANALYSIS = 'analysis',
  SYNTHESIS = 'synthesis',
  ITERATION = 'iteration',
}
export interface Analysis { role: CollaborationRole; content: string; strengths?: string[]; weaknesses?: string[]; suggestions?: string[]; score?: number; }
export interface Synthesis { content: string; sourceExplanation: string; improvements?: string[]; }
export interface PhaseResult { phaseName: string; outputs: Record<string, string>; analyses?: Analysis[]; synthesis?: Synthesis; durationSeconds: number; }
export interface DeepCollaborationConfig {
  localBaseUrl?: string;
  localModel?: string;
  cloudApiKey?: string;
  cloudModel?: string;
  cloudBaseUrl?: string;
  maxPhases?: number;
  criticsPerPhase?: number;
  convergenceThreshold?: number;
  callLLM: (prompt: string, systemPrompt?: string, options?: { signal?: AbortSignal }) => Promise<string>;
}
export interface DeepCollaborationResult {
  finalOutput: string;
  phases: PhaseResult[];
  totalDurationSeconds: number;
  qualityScore: number;
  improvementTrajectory: number[];
  metadata: { converged: boolean; totalPhases: number; improvement: number; };
}
export interface CollaborativeConfig {
  cloudApiKey?: string;
  cloudModel?: string;
  maxRounds?: number;
  convergenceThreshold?: number;
  callLLM: (prompt: string, systemPrompt?: string, options?: { signal?: AbortSignal }) => Promise<string>;
}
export interface CollaborationRound {
  roundNum: number;
  localOutput: string;
  cloudOutput: string;
  localAnalysisOfCloud?: string;
  cloudAnalysisOfLocal?: string;
  localRefined?: string;
  cloudRefined?: string;
  bestOutput?: string;
  scores?: Record<number, number>;
}
export interface CollaborativeResult {
  finalOutput: string;
  source: 'local' | 'cloud' | 'collaborative';
  rounds: CollaborationRound[];
  totalDurationSeconds: number;
  qualityScore: number;
  metadata: { bestRound: number; totalOutputsGenerated: number; converged: boolean; };
}
export interface PhaseUpdate { phaseName: string; model: string; action: string; output?: string; quality?: number; duration?: number; }
export type DomainType = | 'ascii' | 'music' | 'code' | 'p5' | 'glsl' | 'three' | 'revideo' | 'shader' | 'hydra' | 'tone' | 'strudel' | 'html' | 'video' | 'textgen' | '';
