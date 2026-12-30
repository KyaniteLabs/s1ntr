import { formatError } from '../../utils/errors.js';
import { AsyncLock } from '../../utils/AsyncLock.js';
interface RateLimitConfig { minDelayMs: number; maxPerMinute: number; }
const DEFAULT_LIMITS: Record<string, RateLimitConfig> = { llmCall: { minDelayMs: 1000, maxPerMinute: 20 }, tuiLlmCall: { minDelayMs: 500, maxPerMinute: 30 }, fileWrite: { minDelayMs: 500, maxPerMinute: 10 }, fileRead: { minDelayMs: 0, maxPerMinute: 1000 }, buildRun: { minDelayMs: 5000, maxPerMinute: 12 }, testRun: { minDelayMs: 5000, maxPerMinute: 6 }, };
export class RateLimiter {
  private lastCall: Map<string, number> = new Map();
  private callHistory: Map<string, number[]> = new Map();
  private limits: Map<string, RateLimitConfig>;
  private lock = new AsyncLock();
  constructor(customLimits?: Record<string, RateLimitConfig>) { this.limits = new Map(Object.entries(customLimits || DEFAULT_LIMITS)); }
  private resolveConfig(operation: string): RateLimitConfig | undefined { return this.limits.get(operation) ?? this.limits.get(operation.split(':')[0]); }
  async checkBurst(operation: string): Promise<{ allowed: boolean; retryAfterMs?: number }> {
    const config = this.resolveConfig(operation);
    if (!config) return { allowed: true };
    return this.lock.acquire(() => {
      const now = Date.now();
      const window = 60 * 1000;
      const history = this.callHistory.get(operation) || [];
      const recent = history.filter(t => now - t < window);
      this.callHistory.set(operation, recent);
      if (recent.length >= config.maxPerMinute) {
        const oldest = recent[0];
        const retryAfter = window - (now - oldest);
        return { allowed: false, retryAfterMs: retryAfter };
      }
      return { allowed: true };
    });
  }
  async throttle(operation: string): Promise<void> {
    const config = this.resolveConfig(operation);
    if (!config || config.minDelayMs === 0) return;
    const last = await this.lock.acquire(() => { return this.lastCall.get(operation) || 0; });
    const elapsed = Date.now() - last;
    if (elapsed < config.minDelayMs) { await sleep(config.minDelayMs - elapsed); }
    await this.lock.acquire(() => { this.lastCall.set(operation, Date.now()); });
  }
  async recordCall(operation: string): Promise<void> {
    return this.lock.acquire(() => { const now = Date.now(); const history = this.callHistory.get(operation) || []; history.push(now); this.callHistory.set(operation, history); });
  }
  async execute<T>(
    operation: string, fn: () => Promise<T>
  ): Promise<{ result?: T; error?: string; rateLimited?: boolean }> {
    const burstCheck = await this.checkBurst(operation);
    if (!burstCheck.allowed) {
      return {
        error: `Rate limit exceeded for ${operation}. Retry after ${Math.ceil((burstCheck.retryAfterMs || 0) / 1000)}s`,
        rateLimited: true,
      };
    }
    await this.throttle(operation);
    await this.recordCall(operation);
    try {
      const result = await fn();
      return { result };
    } catch (error) { return { error: formatError('RateLimiter', error) }; }
  }
  async getStatus(operation: string): Promise<{ callsLastMinute: number; limit: number; remaining: number; timeUntilReset?: number; }> {
    const config = this.resolveConfig(operation);
    if (!config) { return { callsLastMinute: 0, limit: Infinity, remaining: Infinity }; }
    return this.lock.acquire(() => {
      const now = Date.now();
      const window = 60 * 1000;
      const history = this.callHistory.get(operation) || [];
      const recent = history.filter(t => now - t < window);
      this.callHistory.set(operation, recent);
      return {
        callsLastMinute: recent.length,
        limit: config.maxPerMinute,
        remaining: Math.max(0, config.maxPerMinute - recent.length),
        timeUntilReset: recent.length > 0 ? window - (now - recent[0]) : 0,
      };
    });
  }
}
function sleep(ms: number): Promise<void> { return new Promise(resolve => setTimeout(resolve, ms)); }
export const rateLimiter = new RateLimiter();
