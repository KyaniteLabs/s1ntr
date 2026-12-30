/**
 * SafetyGuardrails - Budget tracking, circuit breaker, rate limiting, stop file check.
 *
 * Provides safety mechanisms for long-running generative loops:
 * - Budget: stop if API costs exceed maxBudgetUsd
 * - Circuit breaker: stop if fitness stays below threshold for N consecutive iterations
 * - Rate limit: throttle to max N API calls per 60-second window
 * - Stop file: halt if a .stop file appears on disk
 */
import fs from 'fs';
export interface SafetyConfig { maxBudgetUsd?: number; circuitBreakerThreshold?: number; circuitBreakerConsecutive?: number; rateLimitPerMinute?: number; stopFilePath?: string; }
const DEFAULTS: Required<SafetyConfig> = { maxBudgetUsd: 1.00, circuitBreakerThreshold: 0.3, circuitBreakerConsecutive: 5, rateLimitPerMinute: 60, stopFilePath: '.stop', };
export class SafetyGuardrails {
  private config: Required<SafetyConfig>;
  private budgetUsed: number;
  private apiCallsInWindow: number[];
  private consecutiveLowFitness: number;
  constructor(config?: SafetyConfig) {
    this.config = { ...DEFAULTS, ...config };
    this.budgetUsed = 0;
    this.apiCallsInWindow = [];
    this.consecutiveLowFitness = 0;
  }
  checkBudget(): boolean { return this.budgetUsed < this.config.maxBudgetUsd; }
  checkCircuitBreaker(currentFitness: number): boolean {
    if (!Number.isFinite(currentFitness) || currentFitness < this.config.circuitBreakerThreshold) {
      this.consecutiveLowFitness++;
      if (this.consecutiveLowFitness >= this.config.circuitBreakerConsecutive) { return false; }
    } else { this.consecutiveLowFitness = 0; }
    return true;
  }
  checkRateLimit(): boolean {
    const cutoff = Date.now() - 60_000;
    this.apiCallsInWindow = this.apiCallsInWindow.filter((t) => t > cutoff);
    return this.apiCallsInWindow.length < this.config.rateLimitPerMinute;
  }
  checkStopFile(): boolean { return !fs.existsSync(this.config.stopFilePath); }
  checkAll(currentFitness?: number): boolean {
    if (!this.checkBudget()) return false;
    if (currentFitness !== undefined && !this.checkCircuitBreaker(currentFitness)) return false;
    if (!this.checkRateLimit()) return false;
    if (!this.checkStopFile()) return false;
    return true;
  }
  recordApiCost(cost: number): void {
    if (!Number.isFinite(cost) || cost < 0) return;
    this.budgetUsed += cost;
  }
  recordApiCall(): void { this.apiCallsInWindow.push(Date.now()); }
  reset(): void {
    this.budgetUsed = 0;
    this.apiCallsInWindow = [];
    this.consecutiveLowFitness = 0;
  }
  getBudgetUsed(): number { return this.budgetUsed; }
}
