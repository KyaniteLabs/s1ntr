export type IntentType = 'direct' | 'creative' | 'engineering' | 'hybrid';
export type IntentConfidence = 'high' | 'medium' | 'low';
export interface IntentClassification { intent: IntentType; confidence: IntentConfidence; topic?: string; input: string; }
export type DelegationTarget = | 'llm-chat' | 'ralph-loop' | 'engineering-delegate' | 'engineering-agent' | 'conveyor' | 'conveyor-verify' | 'none';
export type ExecutionProvenance = | 'llm-chat' | 'ralph-loop' | 'draft-generator' | 'llm-mode-agent' | 'conveyor-runner' | 'external-engineering-delegate' | 'echo' | 'none';
export interface DelegationDecision { target: DelegationTarget; params: Record<string, unknown>; reason: string; }
export interface SessionTurn {
  id: string;
  sessionId: string;
  input: string;
  intent: IntentClassification;
  delegation: DelegationDecision;
  response: string;
  artifactRefs: string[];
  taskRefs: string[];
  durationMs: number;
  timestamp: string;
}
export interface ResponseMetadata {
  turnId: string;
  intent: IntentType;
  delegatedTo: DelegationTarget;
  artifactRefs: string[];
  taskRefs: string[];
  durationMs: number;
  model?: string;
  executor?: ExecutionProvenance;
}
export interface StudioResponse { content: string; metadata: ResponseMetadata; }
export interface StudioAgentConfig { systemPrompt?: string; maxTokens?: number; streaming?: boolean; defaultMode?: import('./ProductMode.js').ProductMode; }
export interface IntentKeywords { creative: string[]; engineering: string[]; hybrid: string[]; }
export interface IntentRouterConfig { keywords?: Partial<IntentKeywords>; minConfidence?: IntentConfidence; }
