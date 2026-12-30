import { GenerationError } from '../errors/GenerationError.js';
import { GenerationAttemptFailureReason } from '../telemetry/generationAttemptEvent.js';
export interface EmptyArtifactMetadata {
  providerFamily: string | null;
  modelId: string | null;
  requestedExecutor: string | null;
  resolvedExecutor: string | null;
  toolName: string | null;
  toolCallId: string | null;
  finishReason: string | null;
  noToolsRetryAttempted: boolean;
  repairAttempted: boolean;
  causalTrace: ReadonlyArray<EmptyArtifactTraceStage>;
}
export interface EmptyArtifactTraceStage { stage: string; durationMs?: number; toolStatus?: string; outcome?: string; }
export interface EmptyArtifactFailureInit {
  failureReason: GenerationAttemptFailureReason;
  message: string;
  domain: string;
  metadata: EmptyArtifactMetadata;
  upstreamError?: string;
  attemptId?: string;
}
export class EmptyArtifactFailure extends GenerationError {
  readonly failureReason: GenerationAttemptFailureReason;
  readonly metadata: EmptyArtifactMetadata;
  readonly upstreamError?: string;
  readonly attemptId?: string;
  constructor(init: EmptyArtifactFailureInit) {
    super(init.message, init.domain, {
      failureReason: init.failureReason,
      ...(init.upstreamError !== undefined ? { upstreamError: init.upstreamError } : {}),
      ...(init.attemptId !== undefined ? { attemptId: init.attemptId } : {}),
    });
    this.name = 'EmptyArtifactFailure';
    this.failureReason = init.failureReason;
    this.metadata = Object.freeze(init.metadata);
    if (init.upstreamError !== undefined) this.upstreamError = init.upstreamError;
    if (init.attemptId !== undefined) this.attemptId = init.attemptId;
  }
  isEmptyArtifact(): boolean { return this.failureReason === 'empty-artifact'; }
  fingerprint(): string {
    const m = this.metadata;
    return [this.failureReason, m.providerFamily ?? 'unknown', m.modelId ?? 'unknown', this.domain, m.toolName ?? 'no-tool', m.finishReason ?? 'unknown'].join('|');
  }
}
export function isEmptyArtifactFailure(err: unknown): err is EmptyArtifactFailure { return err instanceof EmptyArtifactFailure; }
