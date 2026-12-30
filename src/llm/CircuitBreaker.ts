export type CircuitState = 'closed' | 'open' | 'half-open';
interface CircuitBreakerConfig { failureThreshold: number; resetTimeoutMs: number; halfOpenMaxAttempts: number; }
interface CircuitStats { state: CircuitState; failureCount: number; successCount: number; lastFailureAt: number | null; lastStateChangeAt: number; }
const DEFAULT_CONFIG: CircuitBreakerConfig = { failureThreshold: 5, resetTimeoutMs: 30_000, halfOpenMaxAttempts: 1, };
export class CircuitBreaker {
  private state: CircuitState = 'closed';
  private failureCount = 0;
  private successCount = 0;
  private lastFailureAt: number | null = null;
  private lastStateChangeAt: number;
  private readonly config: CircuitBreakerConfig;
  private halfOpenAttempts = 0;
  constructor(config?: Partial<CircuitBreakerConfig>) {
    this.config = { ...DEFAULT_CONFIG, ...config };
    this.lastStateChangeAt = Date.now();
  }
  isAvailable(): boolean {
    this.checkStateTransition();
    if (this.state === 'closed') return true;
    if (this.state === 'half-open') return this.halfOpenAttempts < this.config.halfOpenMaxAttempts;
    return false;
  }
  releaseHalfOpenAttempt(): void {
    if (this.state === 'half-open' && this.halfOpenAttempts > 0) { this.halfOpenAttempts--; }
  }
  canExecute(): boolean {
    this.checkStateTransition();
    if (this.state === 'closed') { return true; }
    if (this.state === 'half-open') {
      const canAttempt = this.halfOpenAttempts < this.config.halfOpenMaxAttempts;
      if (canAttempt) { this.halfOpenAttempts++; }
      return canAttempt;
    }
    return false;
  }
  recordSuccess(): void {
    this.successCount++;
    this.failureCount = 0;
    this.halfOpenAttempts = 0;
    if (this.state === 'half-open') { this.transitionTo('closed'); }
  }
  recordFailure(): void {
    this.failureCount++;
    this.lastFailureAt = Date.now();
    if (this.state === 'half-open') {
      this.transitionTo('open');
      return;
    }
    if (this.failureCount >= this.config.failureThreshold) { this.transitionTo('open'); }
  }
  releaseProbe(): void {
    if (this.state === 'half-open' && this.halfOpenAttempts > 0) { this.halfOpenAttempts--; }
  }
  getState(): CircuitState { return this.state; }
  getStats(): CircuitStats {
    return { state: this.state, failureCount: this.failureCount, successCount: this.successCount, lastFailureAt: this.lastFailureAt, lastStateChangeAt: this.lastStateChangeAt, };
  }
  reset(): void {
    this.failureCount = 0;
    this.halfOpenAttempts = 0;
    this.transitionTo('closed');
  }
  private checkStateTransition(): void {
    if (this.state !== 'open') { return; }
    const elapsed = Date.now() - this.lastStateChangeAt;
    if (elapsed >= this.config.resetTimeoutMs) {
      this.halfOpenAttempts = 0;
      this.transitionTo('half-open');
    }
  }
  private transitionTo(next: CircuitState): void {
    if (this.state === next) { return; }
    this.state = next;
    this.lastStateChangeAt = Date.now();
  }
}
