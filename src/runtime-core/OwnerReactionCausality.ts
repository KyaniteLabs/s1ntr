import { createHash, randomBytes } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { writeFileAtomicSync } from '../utils/atomicWrite.js';
import { canonicalStorePath, withFileLockSync } from '../utils/fileLock.js';
import { isEnoent } from '../utils/errors.js';
export type OwnerReactionAction = 'pin' | 'reject';
export type OwnerReactionSource = 'studio-ui' | 'cli';
export interface OwnerSessionReceipt { ownerSessionId: string; nonce: string; issuedAt: string; expiresAt: string; }
export interface OwnerArtifactBinding {
  ownerSessionId: string;
  nonce: string;
  artifactId: string;
  artifactDigest: string;
  lineageId: string;
  revision: number;
  sourceFingerprint: string;
}
export interface OwnerReactionReceipt extends OwnerArtifactBinding {
  action: OwnerReactionAction;
  source: OwnerReactionSource;
  eventId: string;
  occurredAt: string;
  reactionDigest: string;
}
export interface NextCreateReactionContext {
  reactionDigest: string;
  hypothesis: string;
  hypothesisDigest: string;
  quotedContext: string;
  contextDigest: string;
  expiresAt: string;
}
export class OwnerReactionError extends Error {
  constructor(readonly code: string) {
    super(`OWNER_REACTION_${code}`);
    this.name = 'OwnerReactionError';
  }
}
export interface OwnerReactionCausalityOptions { now?: () => number; nonce?: () => string; ttlMs?: number; persistPath?: string; }
export interface OwnerReactionSnapshot { session?: OwnerSessionReceipt; artifact?: OwnerArtifactBinding; reactions: OwnerReactionReceipt[]; }
function digest(value: unknown): string { return createHash('sha256').update(JSON.stringify(value)).digest('hex'); }
function isSha256(value: string): boolean {
  return /^[a-f0-9]{64}$/.test(value);
}
interface OwnerReactionPersistedState {
  schemaVersion?: number;
  sessions: OwnerSessionReceipt[];
  artifacts: OwnerArtifactBinding[];
  reactions: OwnerReactionReceipt[];
  events: string[];
}
function parseOwnerReactionPersistState(raw: unknown): OwnerReactionPersistedState {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) throw new OwnerReactionError('PERSISTENCE_CORRUPT');
  const obj = raw as Record<string, unknown>;
  for (const key of ['sessions', 'artifacts', 'reactions', 'events'] as const) {
    if (obj[key] !== undefined && !Array.isArray(obj[key])) throw new OwnerReactionError('PERSISTENCE_CORRUPT');
  }
  const sessions = (obj.sessions ?? []) as unknown[];
  for (const item of sessions) {
    if (!item || typeof item !== 'object' || Array.isArray(item)) throw new OwnerReactionError('PERSISTENCE_CORRUPT');
    const s = item as Partial<OwnerSessionReceipt>;
    if (typeof s.ownerSessionId !== 'string' || typeof s.nonce !== 'string' || typeof s.issuedAt !== 'string' || typeof s.expiresAt !== 'string'
      || !Number.isFinite(Date.parse(s.issuedAt)) || !Number.isFinite(Date.parse(s.expiresAt))) {
      throw new OwnerReactionError('PERSISTENCE_CORRUPT');
    }
  }
  const artifacts = (obj.artifacts ?? []) as unknown[];
  for (const item of artifacts) {
    if (!item || typeof item !== 'object' || Array.isArray(item)) throw new OwnerReactionError('PERSISTENCE_CORRUPT');
    const a = item as Partial<OwnerArtifactBinding>;
    if (typeof a.ownerSessionId !== 'string' || typeof a.nonce !== 'string' || typeof a.artifactId !== 'string'
      || typeof a.artifactDigest !== 'string' || typeof a.lineageId !== 'string' || typeof a.revision !== 'number'
      || typeof a.sourceFingerprint !== 'string') {
      throw new OwnerReactionError('PERSISTENCE_CORRUPT');
    }
  }
  const reactions = (obj.reactions ?? []) as unknown[];
  for (const item of reactions) {
    if (!item || typeof item !== 'object' || Array.isArray(item)) throw new OwnerReactionError('PERSISTENCE_CORRUPT');
    const r = item as Partial<OwnerReactionReceipt>;
    if (typeof r.reactionDigest !== 'string' || typeof r.ownerSessionId !== 'string' || typeof r.nonce !== 'string'
      || typeof r.eventId !== 'string' || (r.action !== 'pin' && r.action !== 'reject')) {
      throw new OwnerReactionError('PERSISTENCE_CORRUPT');
    }
  }
  const events = (obj.events ?? []) as unknown[];
  if (!events.every((e) => typeof e === 'string')) throw new OwnerReactionError('PERSISTENCE_CORRUPT');
  return {
    schemaVersion: typeof obj.schemaVersion === 'number' ? obj.schemaVersion : 1,
    sessions: sessions as OwnerSessionReceipt[],
    artifacts: artifacts as OwnerArtifactBinding[],
    reactions: reactions as OwnerReactionReceipt[],
    events: events as string[],
  };
}
export class OwnerReactionCausality {
  private readonly now: () => number;
  private readonly nonce: () => string;
  private readonly ttlMs: number;
  private readonly persistPath?: string;
  private readonly sessions = new Map<string, OwnerSessionReceipt>();
  private readonly artifacts = new Map<string, OwnerArtifactBinding>();
  private readonly events = new Set<string>();
  private readonly reactions = new Map<string, OwnerReactionReceipt>();
  constructor(options: OwnerReactionCausalityOptions = {}) {
    this.now = options.now ?? Date.now;
    this.nonce = options.nonce ?? (() => randomBytes(24).toString('hex'));
    this.ttlMs = options.ttlMs ?? 24 * 60 * 60 * 1000;
    this.persistPath = options.persistPath;
    this.load();
  }
  openSession(ownerSessionId: string): OwnerSessionReceipt {
    if (!ownerSessionId.trim()) throw new OwnerReactionError('INVALID_SESSION');
    const issued = this.now();
    const receipt = { ownerSessionId, nonce: this.nonce(), issuedAt: new Date(issued).toISOString(), expiresAt: new Date(issued + this.ttlMs).toISOString(), };
    this.mutateAndPersist(() => {
      this.sessions.set(ownerSessionId, receipt);
    });
    return Object.freeze(receipt);
  }
  bindArtifact(binding: OwnerArtifactBinding): OwnerArtifactBinding {
    if (!binding.artifactId.trim() || !binding.lineageId.trim()) throw new OwnerReactionError('INVALID_ARTIFACT');
    if (!isSha256(binding.artifactDigest) || !isSha256(binding.sourceFingerprint)) throw new OwnerReactionError('INVALID_DIGEST');
    if (!Number.isInteger(binding.revision) || binding.revision < 1) throw new OwnerReactionError('INVALID_REVISION');
    const frozen = Object.freeze({ ...binding });
    return this.mutateAndPersist(() => {
      this.assertSession(binding.ownerSessionId, binding.nonce);
      this.artifacts.set(binding.ownerSessionId, frozen);
      return frozen;
    });
  }
  record(input: { ownerSessionId: string; nonce: string; artifactId: string; action: OwnerReactionAction; source: OwnerReactionSource; eventId: string; occurredAt: string; }): OwnerReactionReceipt {
    if (input.source !== 'studio-ui' && input.source !== 'cli') throw new OwnerReactionError('INVALID_SOURCE');
    if (!input.eventId.trim()) throw new OwnerReactionError('INVALID_EVENT');
    const occurred = Date.parse(input.occurredAt);
    if (!Number.isFinite(occurred) || Math.abs(this.now() - occurred) > 5 * 60 * 1000) { throw new OwnerReactionError('STALE_EVENT'); }
    return this.mutateAndPersist(() => {
      this.assertSession(input.ownerSessionId, input.nonce);
      if (this.events.has(input.eventId)) throw new OwnerReactionError('REPLAYED_EVENT');
      const artifact = this.artifacts.get(input.ownerSessionId);
      if (!artifact || artifact.artifactId !== input.artifactId || artifact.nonce !== input.nonce) { throw new OwnerReactionError('ARTIFACT_MISMATCH'); }
      const body = { ...artifact, action: input.action, source: input.source, eventId: input.eventId, occurredAt: input.occurredAt };
      const receipt = Object.freeze({ ...body, reactionDigest: digest(body) });
      this.events.add(input.eventId);
      this.reactions.set(receipt.reactionDigest, receipt);
      return receipt;
    });
  }
  resolveNextCreateContext(ownerSessionId: string, reactionDigest: string): NextCreateReactionContext {
    const reaction = this.reactions.get(reactionDigest);
    if (!reaction || reaction.ownerSessionId !== ownerSessionId) throw new OwnerReactionError('REACTION_NOT_FOUND');
    const session = this.assertSession(ownerSessionId, reaction.nonce);
    const hypothesis = reaction.action === 'pin'
      ? `Preserve and deepen the qualities expressed by artifact ${reaction.artifactDigest}.`
      : `Avoid the rejected qualities expressed by artifact ${reaction.artifactDigest}; explore a materially different solution.`;
    const hypothesisDigest = digest({ reactionDigest, hypothesis });
    const quotedContext = [
      '[BEGIN VERIFIED OWNER REACTION]',
      JSON.stringify({ reactionDigest, action: reaction.action, artifactDigest: reaction.artifactDigest, hypothesis, hypothesisDigest }),
      '[END VERIFIED OWNER REACTION]',
    ].join('\n');
    const expiresAt = session.expiresAt;
    return Object.freeze({ reactionDigest, hypothesis, hypothesisDigest, quotedContext, contextDigest: digest(quotedContext), expiresAt });
  }
  currentArtifact(ownerSessionId: string): OwnerArtifactBinding | undefined { return this.artifacts.get(ownerSessionId); }
  snapshot(ownerSessionId: string): OwnerReactionSnapshot {
    return {
      session: this.sessions.get(ownerSessionId),
      artifact: this.artifacts.get(ownerSessionId),
      reactions: [...this.reactions.values()].filter(item => item.ownerSessionId === ownerSessionId),
    };
  }
  private loadFromDisk(targetPath: string): void {
    let raw: string;
    try {
      raw = fs.readFileSync(targetPath, 'utf8');
    } catch (error) {
      if (isEnoent(error)) return;
      throw error;
    }
    let parsed: unknown;
    try {
      parsed = JSON.parse(raw);
    } catch {
      throw new OwnerReactionError('PERSISTENCE_CORRUPT');
    }
    const value = parseOwnerReactionPersistState(parsed);
    for (const item of value.sessions) this.sessions.set(item.ownerSessionId, item);
    for (const item of value.artifacts) this.artifacts.set(item.ownerSessionId, item);
    for (const item of value.reactions) this.reactions.set(item.reactionDigest, item);
    for (const item of value.events) this.events.add(item);
  }
  private load(): void {
    if (!this.persistPath) return;
    this.loadFromDisk(canonicalStorePath(this.persistPath));
  }
  private mutateAndPersist<T>(apply: () => T): T {
    if (!this.persistPath) {
      return apply();
    }
    const targetPath = canonicalStorePath(this.persistPath);
    const prevSessions = new Map(this.sessions);
    const prevArtifacts = new Map(this.artifacts);
    const prevReactions = new Map(this.reactions);
    const prevEvents = new Set(this.events);
    try {
      fs.mkdirSync(path.dirname(targetPath), { recursive: true });
      return withFileLockSync(`${targetPath}.lock`, () => {
        this.loadFromDisk(targetPath);
        const result = apply();
        writeFileAtomicSync(
          targetPath,
          `${JSON.stringify({ schemaVersion: 1, sessions: [...this.sessions.values()], artifacts: [...this.artifacts.values()], reactions: [...this.reactions.values()], events: [...this.events] }, null, 2)}\n`,
          { mode: 0o600 },
        );
        return result;
      });
    } catch (err) {
      this.sessions.clear(); for (const [k, v] of prevSessions) this.sessions.set(k, v);
      this.artifacts.clear(); for (const [k, v] of prevArtifacts) this.artifacts.set(k, v);
      this.reactions.clear(); for (const [k, v] of prevReactions) this.reactions.set(k, v);
      this.events.clear(); for (const v of prevEvents) this.events.add(v);
      throw err;
    }
  }
  private assertSession(ownerSessionId: string, nonce: string): OwnerSessionReceipt {
    const session = this.sessions.get(ownerSessionId);
    if (!session || session.nonce !== nonce) throw new OwnerReactionError('SESSION_MISMATCH');
    const expiresAtMs = Date.parse(session.expiresAt);
    if (!Number.isFinite(expiresAtMs) || this.now() > expiresAtMs) throw new OwnerReactionError('SESSION_EXPIRED');
    return session;
  }
}
