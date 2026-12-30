export interface SwarmPersona {
  id: string;
  name: string;
  displayName: string;
  model: string;
  temperature: number;
  maxTokens: number;
  systemPrompt: string;
  voice: string;
  thinkingStyle: string;
  votingBias: string;
  constraints: string[];
  votingPower: number;
}
export interface SwarmCallOptions { temperature?: number; num_predict?: number; signal?: AbortSignal; }
export type SwarmOllamaCaller = (model: string, systemPrompt: string, userPrompt: string, options?: SwarmCallOptions,) => Promise<string>;
export enum SwarmMode {
  COMPETITIVE = 'competitive',
  HYBRID = 'hybrid',
  RING = 'ring',
  MESH = 'mesh',
}
export interface SwarmConfig {
  ollamaHost: string;
  ollamaTimeout: number;
  maxRounds: number;
  convergenceThreshold: number;
  musicalChairs: boolean;
  mode: SwarmMode;
  personas: SwarmPersona[];
  refinementConstraints: string[];
  streamDir: string;
  sessionDir?: string;
  calibrationLedgerPath?: string;
  skipRouting?: boolean;
}
export interface SwarmOutput {
  personaId: string;
  personaName: string;
  content: string;
  model: string;
  tokensUsed: number;
  latencyMs: number;
  roundNum: number;
  metadata?: SwarmOutputMetadata;
}
export interface SwarmOutputMetadata { renderSignals?: SwarmRenderSignals; domain?: string; variant?: string; }
export interface SwarmRenderSignals { passesRenderGate?: boolean; luminance?: number; renderScore?: number; measuredAt?: string; }
export type VoteSource = 'llm' | 'heuristic' | 'fallback';
export interface Vote { voterId: string; firstChoice: string; secondChoice: string; reasoning: string; voteSource?: VoteSource; rawReply?: string; }
export interface RoundResult {
  admissionStatus: 'exploratory';
  roundNum: number;
  seed: string;
  outputs: Map<string, SwarmOutput>;
  votes: Map<string, Vote>;
  scores: Map<string, number>;
  winnerId: string | null;
  winnerContent: string;
  constraint: string;
  votingDecision?: import('./VotingEngine.js').VotingDecision;
  composedExpression?: {
    expression: string;
    estimatedEffectiveness: number;
    strategy: string;
    symbolCount: number;
    creativeInput: import('../runtime-core/CreativeInputClassification.js').CreativeInputClassification;
  };
}
export interface SwarmResult {
  rounds: RoundResult[];
  converged: boolean;
  convergenceRound: number | null;
  finalOutput: string;
  totalDurationMs: number;
  mode: SwarmMode;
  allOutputs: SwarmOutput[];
  panelAssignment?: Array<{ personaId: string; model: string }>;
  musicalChairsEffective?: boolean;
  sessionId?: string;
  sessionPath?: string;
}
export interface MinedFragment {
  id: string;
  text: string;
  source: string;
  round: number;
  persona: string;
  score: number;
  mode: string;
  tags: string[];
  sessionPrompt: string;
  extractedAt: string;
}
export const DEFAULT_REFINEMENT_CONSTRAINTS: string[] = ['Add more spectral imagery', 'Deconstruct the physical form', 'Focus on the sound of the machine', 'Introduce a paradox of memory',];
