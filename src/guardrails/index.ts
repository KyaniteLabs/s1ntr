/**
 * Deterministic Guardrails Framework (DGF) - Main Entry Point
 * 
 * Provides multi-layer guardrails for:
 * - Development-time: Pre-commit hooks, CI/CD gates
 * - Runtime: Resource limits, validation, auto-remediation
 * - Evolutionary: Self-updating based on failure patterns
 */
export { GuardrailTier, type GuardrailRule, type ExecutionContext, type GuardrailResult, type RemediationResult, type GuardrailRegistryConfig, type ResourceUsage, type ExecutionTrace, type ErrorTaxonomyEntry, type LearnedRule, } from './core/types.js';
export { GuardrailRegistry, initializeGuardrails, getGuardrailRegistry, type RegistryEvaluationResult, } from './core/GuardrailRegistry.js';
export { ResourceLimiter, createResourceLimiter, getResourceLimiter, removeResourceLimiter, getAllResourceLimiters, type ResourceLimits, type ResourceCheckResult, } from './core/ResourceLimiter.js';
export { TelemetryCollector, initializeTelemetry, getTelemetry, type TelemetryEvent, type ExecutionMetrics, } from './observation/TelemetryCollector.js';
// Catastrophic guardrails
export { MaxIterationGuardrail, ResourceExhaustionGuardrail, ToolPermissionGuardrail, OutputSchemaGuardrail, createCatastrophicGuardrails, } from './rules/CatastrophicGuardrails.js';
export { SchemaValidator, initializeValidator, getValidator, type ValidationResult, type ValidationError, type SchemaDefinition, } from './validation/SchemaValidator.js';
export { RemediationEngine, initializeRemediationEngine, getRemediationEngine, classifyError, ERROR_TAXONOMY, ERROR_PATTERNS, type ErrorClassification, type ErrorPattern, } from './remediation/ErrorTaxonomy.js';
// Correctness guardrails
export { TypeCheckGuardrail, } from './correctness/TypeCheckGuardrail.js';
export { TestVerificationGuardrail, type TestRunResult, type TestFailure, } from './correctness/TestVerificationGuardrail.js';
// Hygiene guardrails
export { CodeStyleGuardrail, } from './hygiene/CodeStyleGuardrail.js';
export { Constitution, initializeConstitution, getConstitution, type FailureRecord, type RuleApplication, } from './evolution/Constitution.js';
export { SelfHealingGuardrail, type SelfHealingConfig, } from './evolution/SelfHealingGuardrail.js';
export { RuntimeHealthMonitor, type RuntimeHealthResult, type RuntimeHealthOptions, } from './RuntimeHealthMonitor.js';
export { AccessibilityGuardrails, type AccessibilityResult, type AccessibilityOptions, } from './AccessibilityGuardrails.js';
// M12-M17: Compliance guardrails
export { PrivacyGuardrail, InjectionGuardrail, SupplyChainGuardrail, AuditGuardrail, FairnessGuardrail, ExplainabilityGuardrail, } from './compliance/index.js';
/**
 * Quick-start function to initialize full guardrail system
 */
import { initializeGuardrails } from './core/GuardrailRegistry.js';
import { initializeTelemetry } from './observation/TelemetryCollector.js';
import { createCatastrophicGuardrails } from './rules/CatastrophicGuardrails.js';
import { Logger } from '../utils/Logger.js';
export interface GuardrailSystemConfig {
  shadowMode?: boolean;
  /** Default tier for all guardrails */
  defaultTier?: 0 | 1 | 2 | 3;
  telemetry?: boolean;
  resourceLimits?: { maxTokens?: number; maxMemoryMB?: number; maxTimeMs?: number; maxApiCalls?: number; };
}
export function initializeGuardrailSystem(config: GuardrailSystemConfig = {}) {
  if (config.telemetry !== false) { initializeTelemetry({ enabled: true, sampleRate: 1.0, storage: 'memory', }); }
  // Initialize guardrail registry
  const registry = initializeGuardrails({
    shadowMode: config.shadowMode ?? true, // Default to shadow mode
    defaultTier: config.defaultTier ?? 0,
    telemetry: { enabled: config.telemetry !== false, sampleRate: 1.0, storage: 'memory', },
  });
  // Register catastrophic guardrails
  const catastrophicGuardrails = createCatastrophicGuardrails();
  catastrophicGuardrails.forEach(g => registry.register(g));
  // Register M12-M17 compliance guardrails
  void import('./compliance/index.js').then(compliance => {
    registry.register(compliance.PrivacyGuardrail);
    registry.register(compliance.InjectionGuardrail);
    registry.register(compliance.SupplyChainGuardrail);
    registry.register(compliance.AuditGuardrail);
    registry.register(compliance.FairnessGuardrail);
    registry.register(compliance.ExplainabilityGuardrail);
  }).catch(err => { Logger.error('Guardrails', 'Failed to load compliance guardrails:', err instanceof Error ? err.message : err); });
  return {
    registry,
    telemetry: () => import('./observation/TelemetryCollector.js').then(m => m.getTelemetry()),
    resourceLimiter: (taskId: string) => import('./core/ResourceLimiter.js').then(m => m.getResourceLimiter(taskId)),
  };
}
