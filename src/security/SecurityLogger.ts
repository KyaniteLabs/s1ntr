/**
 * Security event logging for monitoring and alerting
 */
import { Logger } from '../utils/Logger.js';
export type SecurityEventType = 
  | 'ssrf_blocked'
  | 'ssrf_resolution_degraded'
  | 'path_traversal_blocked'
  | 'command_injection_blocked'
  | 'rate_limit_violation'
  | 'csrf_failure'
  | 'invalid_auth'
  | 'sandbox_escape_attempt'
  | 'gallery_write';
export interface SecurityEvent {
  type: SecurityEventType;
  severity: 'low' | 'medium' | 'high' | 'critical';
  message: string;
  timestamp: string;
  context?: { ip?: string; endpoint?: string; userAgent?: string; details?: Record<string, unknown>; };
}
/**
 * Configuration options for SecurityLogger SIEM integration
 */
export interface SecurityLoggerConfig { enableSIEM?: boolean; siemEndpoint?: string; siemApiKey?: string; }
/**
 * SecurityLogger class with SIEM integration support
 */
export class SecurityLogger {
  private config: SecurityLoggerConfig;
  private siemSendSeq = 0;
  private siemLastSuccessSeq = 0;
  private readonly siemFailedSeqs = new Set<number>();
  constructor(config?: SecurityLoggerConfig) { this.config = config ?? {}; }
  /**
   * Log a security event with optional SIEM forwarding
   */
  logSecurityEvent(event: Omit<SecurityEvent, 'timestamp'>): void {
    const fullEvent: SecurityEvent = { ...event, timestamp: new Date().toISOString(), };
    // Log to standard logger with security prefix
    const logMessage = `[SECURITY:${event.type}] ${event.message}`;
    const logContext = { ...fullEvent.context, type: fullEvent.type, severity: fullEvent.severity, timestamp: fullEvent.timestamp };
    switch (event.severity) {
      case 'critical':
        Logger.error('Security', logMessage, fullEvent);
        break;
      case 'high':
        Logger.error('Security', logMessage, logContext);
        break;
      case 'medium':
        Logger.warn('Security', logMessage, logContext);
        break;
      case 'low':
        Logger.info('Security', logMessage, logContext);
        break;
    }
    if (this.config.enableSIEM && this.config.siemEndpoint) {
      const seq = ++this.siemSendSeq;
      this.sendToSIEM(fullEvent).then(() => {
        if (seq <= this.siemLastSuccessSeq) return;
        this.siemLastSuccessSeq = seq;
        for (const failed of this.siemFailedSeqs) {
          if (failed < seq) this.siemFailedSeqs.delete(failed);
        }
      }).catch((err) => {
        const detail = err instanceof Error ? err.message : err;
        if (seq < this.siemLastSuccessSeq) {
          Logger.error('SecurityLogger', `SIEM delivery failed (a later delivery succeeded): ${detail}`);
          return;
        }
        this.siemFailedSeqs.add(seq);
        Logger.error('SecurityLogger', `SIEM delivery failed (consecutive: ${this.siemFailedSeqs.size}): ${detail}`);
      });
    }
  }
  /**
   * Send security event to external SIEM service
   */
  private async sendToSIEM(event: SecurityEvent): Promise<void> {
    if (!this.config.siemEndpoint) return;
    const response = await fetch(this.config.siemEndpoint, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        ...(this.config.siemApiKey && { 'Authorization': `Bearer ${this.config.siemApiKey}` }),
      },
      body: JSON.stringify(event),
      signal: AbortSignal.timeout(5000),
    });
    if (!response.ok) {
      await response.body?.cancel?.().catch(() => undefined);
      throw new Error(`SIEM returned ${response.status}`);
    }
    await response.body?.cancel?.().catch(() => undefined);
  }
  logSSRFAttempt(url: string, context?: SecurityEvent['context']): void {
    this.logSecurityEvent({
      type: 'ssrf_blocked',
      severity: 'high',
      message: `SSRF attempt blocked: ${url}`,
      context,
    });
  }
  logSSRFResolutionDegraded(url: string, context?: SecurityEvent['context']): void {
    this.logSecurityEvent({
      type: 'ssrf_resolution_degraded',
      severity: 'low',
      message: `SSRF DNS resolution degraded: ${url}`,
      context,
    });
  }
  logPathTraversalAttempt(path: string, context?: SecurityEvent['context']): void {
    this.logSecurityEvent({
      type: 'path_traversal_blocked',
      severity: 'medium',
      message: `Path traversal attempt blocked: ${path}`,
      context,
    });
  }
  logRateLimitViolation(endpoint: string, context?: SecurityEvent['context']): void {
    this.logSecurityEvent({
      type: 'rate_limit_violation',
      severity: 'low',
      message: `Rate limit exceeded: ${endpoint}`,
      context,
    });
  }
  logCSRFFailure(endpoint: string, context?: SecurityEvent['context']): void {
    this.logSecurityEvent({
      type: 'csrf_failure',
      severity: 'medium',
      message: `CSRF validation failed: ${endpoint}`,
      context,
    });
  }
}
let defaultLogger: SecurityLogger | null = null;
/**
 * SIEM forwarding is configured only through the environment, read on first use so no
 * composition root has to call initializeSecurityLogger:
 *   SINTER_SIEM_ENDPOINT — events are POSTed here when set (blank disables forwarding)
 *   SINTER_SIEM_API_KEY   — optional bearer token for that endpoint
 */
function configFromEnv(env: NodeJS.ProcessEnv = process.env): SecurityLoggerConfig {
  const siemEndpoint = env.SINTER_SIEM_ENDPOINT?.trim();
  if (!siemEndpoint) return {};
  const siemApiKey = env.SINTER_SIEM_API_KEY?.trim();
  return { enableSIEM: true, siemEndpoint, ...(siemApiKey ? { siemApiKey } : {}) };
}
function getDefaultLogger(): SecurityLogger {
  if (!defaultLogger) { defaultLogger = new SecurityLogger(configFromEnv()); }
  return defaultLogger;
}
/**
 * Initialize the security logger with configuration
 */
export function initializeSecurityLogger(config?: SecurityLoggerConfig): void { defaultLogger = new SecurityLogger(config); }
/**
 * Log a security event (uses default instance)
 */
export function logSecurityEvent(event: Omit<SecurityEvent, 'timestamp'>): void { getDefaultLogger().logSecurityEvent(event); }
export function logSSRFAttempt(url: string, context?: SecurityEvent['context']): void { getDefaultLogger().logSSRFAttempt(url, context); }
export function logSSRFResolutionDegraded(url: string, context?: SecurityEvent['context']): void { getDefaultLogger().logSSRFResolutionDegraded(url, context); }
export function logPathTraversalAttempt(path: string, context?: SecurityEvent['context']): void { getDefaultLogger().logPathTraversalAttempt(path, context); }
export function logRateLimitViolation(endpoint: string, context?: SecurityEvent['context']): void { getDefaultLogger().logRateLimitViolation(endpoint, context); }
export function logCSRFFailure(endpoint: string, context?: SecurityEvent['context']): void { getDefaultLogger().logCSRFFailure(endpoint, context); }
