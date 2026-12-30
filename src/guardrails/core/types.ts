/**
 * Deterministic Guardrails Framework (DGF) - Core Types
 * 
 * Provides type definitions for the multi-layer guardrail system
 * that operates at development-time and runtime.
 */
/**
 * Guardrail enforcement tier
 * - SHADOW: Observe only, don't block
 * - ADVISORY: Warn but allow override
 * - ENFORCING: Block violations with remediation
 * - AUTONOMOUS: Full auto-remediation, escalate only on novel failures
 */
export type GuardrailTier = 0 | 1 | 2 | 3;
export const GuardrailTier = { SHADOW: 0 as const, ADVISORY: 1 as const, ENFORCING: 2 as const, AUTONOMOUS: 3 as const, };
/**
 * Guardrail category by priority
 */
export type GuardrailCategory = 'catastrophic' | 'correctness' | 'hygiene' | 'compliance' | 'evolution';
/**
 * Action to take on guardrail violation
 */
export type ViolationAction = 'allow' | 'warn' | 'block' | 'selfHeal';
/**
 * Execution context passed to all guardrails
 */
export interface ExecutionContext {
  taskId: string;
  step: number;
  maxSteps: number;
  prompt?: string;
  output?: unknown;
  schema?: unknown;
  changedFiles?: string[];
  proposedTool?: string;
  allowedTools?: string[];
  startTime: number;
  resources: ResourceUsage;
  trace: ExecutionTrace;
  previousAttempts?: RemediationAttempt[];
}
export interface ResourceUsage {
  tokensUsed: number;
  tokensLimit: number;
  memoryUsedMB: number;
  memoryLimitMB: number;
  timeElapsedMs: number;
  timeLimitMs: number;
  apiCalls: number;
  apiCallLimit: number;
}
export interface ExecutionTrace { steps: TraceStep[]; }
export interface TraceStep { timestamp: number; action: string; details: Record<string, unknown>; result?: unknown; error?: Error; }
export interface RemediationAttempt { timestamp: number; guardrailId: string; action: string; result: 'success' | 'failure'; details?: unknown; }
/**
 * Result of guardrail evaluation
 */
export interface GuardrailResult {
  /** Whether the guardrail passed */
  passed: boolean;
  /** Guardrail that produced this result */
  guardrailId: string;
  severity?: 'info' | 'warning' | 'error' | 'critical';
  message: string;
  details?: unknown;
  suggestion?: string;
  remediation?: RemediationResult;
}
export interface RemediationResult { success: boolean; action: string; newContext?: Partial<ExecutionContext>; message: string; details?: unknown; }
/**
 * Core guardrail interface
 */
export interface GuardrailRule {
  id: string;
  description: string;
  tier: GuardrailTier;
  category: GuardrailCategory;
  /** Evaluate the guardrail condition */
  evaluate(context: ExecutionContext): Promise<GuardrailResult>;
  remediate?(context: ExecutionContext, violation: GuardrailResult): Promise<RemediationResult>;
  escalation?: EscalationConfig;
}
export interface EscalationConfig {
  afterFailures: number;
  action: 'humanReview' | 'circuitBreaker' | 'rollback' | 'abort';
  onEscalate?: (context: ExecutionContext, failures: number) => Promise<void>;
}
/**
 * Guardrail registry configuration
 */
export interface GuardrailRegistryConfig {
  /** Default tier for all guardrails */
  defaultTier: GuardrailTier;
  shadowMode: boolean;
  telemetry: TelemetryConfig;
}
export interface TelemetryConfig { enabled: boolean; sampleRate: number; storage: 'memory' | 'file' | 'external'; logPath?: string; }
export interface ErrorTaxonomyEntry {
  type: string;
  severity: 'low' | 'medium' | 'high' | 'critical';
  autoFixable: boolean;
  maxRetries: number;
  remediation: string;
  estimatedFixTimeMs?: number;
}
export interface LearnedRule {
  id: string;
  pattern: ErrorPattern;
  prevention: string;
  remediation: string;
  confidence: number;
  active: boolean;
  successCount: number;
  failureCount: number;
  createdAt: number;
  updatedAt: number;
}
export interface ErrorPattern { messagePattern?: RegExp; errorType?: string; stackPattern?: RegExp; contextConditions?: Record<string, unknown>; }
