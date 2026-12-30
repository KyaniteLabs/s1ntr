import { createHash, randomBytes, randomUUID } from 'node:crypto';
import { copyFile, mkdir, readFile, stat } from 'node:fs/promises';
import { constants } from 'node:fs';
import path from 'node:path';
import { operatorStateFileStamp, parseOperatorStateFile, sameOperatorStateFileStamp, type OperatorStateFileStamp } from '../utils/operatorStateFile.js';
import { writeFileAtomic } from '../utils/atomicWrite.js';
import { UnsentTransportError, classifyEffectFailure } from './LiminalEffectBroker.js';
import { assertEffectFinalOutcome, assertEffectReattempt, assertEffectTransition, effectAlreadyCompleted } from './LiminalEffectLifecycle.js';
import { acquireDirLease, LeaseTimeoutError, releaseDirLease } from '../utils/dirLease.js';
import { canonicalLockPath } from '../utils/fileLock.js';
import { encodeLiminalDurableValue, LIMINAL_BUFFER_TAG, liminalDurablePayloadDigest } from './LiminalPayloadDigest.js';
import type {
  GeneratedArtifact,
  LiminalArtifactStore,
  LiminalCommandResult,
  LiminalEffectKind,
  LiminalEffectOutcome,
  LiminalEffectReservation,
  LiminalOperationAdmission,
  LiminalOperationEvent,
  LiminalOperationEventType,
  LiminalOperationJournal,
  PersistedArtifacts,
  PersistedRenderedEvidence,
  RenderedObservation,
} from './LiminalCommandService.js';
function sha256(value: string | Uint8Array): string { return createHash('sha256').update(value).digest('hex'); }
function operationDirectory(root: string, operationId: string): string { return path.join(root, sha256(operationId)); }
export class FileLiminalArtifactStore implements LiminalArtifactStore {
  constructor(private readonly root: string) {}
  async persist(operationId: string, artifact: GeneratedArtifact): Promise<PersistedArtifacts> {
    const directory = operationDirectory(this.root, operationId);
    await mkdir(directory, { recursive: true });
    const persisted = Object.freeze({ sourceDigest: sha256(artifact.source), playableDigest: sha256(artifact.playable), provenanceDigest: sha256(artifact.provenance), });
    await writeFileAtomic(path.join(directory, 'source.txt'), artifact.source);
    await writeFileAtomic(path.join(directory, 'playable.html'), artifact.playable);
    await writeFileAtomic(path.join(directory, 'provenance.txt'), artifact.provenance);
    await writeFileAtomic(path.join(directory, 'artifact-manifest.json'),
      `${JSON.stringify(persisted, null, 2)}\n`);
    return persisted;
  }
  async read(operationId: string): Promise<GeneratedArtifact | null> {
    const directory = operationDirectory(this.root, operationId);
    try {
      const [source, playable, provenance] = await Promise.all([readFile(path.join(directory, 'source.txt'), 'utf8'), readFile(path.join(directory, 'playable.html'), 'utf8'), readFile(path.join(directory, 'provenance.txt'), 'utf8'),]);
      return Object.freeze({ source, playable, provenance });
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === 'ENOENT') return null;
      throw error;
    }
  }
  async readRenderedEvidence(operationId: string): Promise<PersistedRenderedEvidence | null> {
    const directory = operationDirectory(this.root, operationId);
    try {
      const [early, late] = await Promise.all([readFile(path.join(directory, 'early-frame.png')), readFile(path.join(directory, 'late-frame.png')),]);
      return Object.freeze({ earlyFrameDigest: sha256(early), lateFrameDigest: sha256(late) });
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === 'ENOENT') return null;
      throw error;
    }
  }
  async persistRenderedEvidence(operationId: string, observation: RenderedObservation): Promise<PersistedRenderedEvidence> {
    const directory = operationDirectory(this.root, operationId);
    await mkdir(directory, { recursive: true });
    const persisted = Object.freeze({ earlyFrameDigest: observation.earlyFrame ? sha256(observation.earlyFrame) : null, lateFrameDigest: observation.lateFrame ? sha256(observation.lateFrame) : null, });
    if (observation.earlyFrame) await writeFileAtomic(path.join(directory, 'early-frame.png'), observation.earlyFrame);
    if (observation.lateFrame) await writeFileAtomic(path.join(directory, 'late-frame.png'), observation.lateFrame);
    await writeFileAtomic(path.join(directory, 'rendered-evidence-manifest.json'),
      `${JSON.stringify(persisted, null, 2)}\n`);
    return persisted;
  }
}
interface JournalState {
  readonly schema: 'sinter.liminal-operation-journal';
  readonly schemaVersion: 3 | 4 | 5;
  readonly events: readonly LiminalOperationEvent[];
  readonly results: Readonly<Record<string, LiminalCommandResult>>;
  readonly operations: Readonly<Record<string, LiminalOperationAdmission>>;
  readonly effects: Readonly<Record<string, { readonly reservation: LiminalEffectReservation; readonly state: 'reserved' | 'started' | LiminalEffectOutcome; readonly result?: unknown; readonly resultDigest?: string; }>>;
  readonly nextFence: number;
}
const EMPTY_STATE: JournalState = Object.freeze({
  schema: 'sinter.liminal-operation-journal',
  schemaVersion: 4,
  events: Object.freeze([]),
  results: Object.freeze({}),
  operations: Object.freeze({}),
  effects: Object.freeze({}),
  nextFence: 1,
});
function payloadDigest(payload: unknown): string { return liminalDurablePayloadDigest(payload); }
const EXTERNAL_BUFFER_TAG = 'sinter.buffer-ref.v1';
const EXTERNAL_STRING_TAG = 'sinter.string-ref.v1';
const EXTERNAL_BUFFER_MIN_BYTES = 4 * 1024;
const EXTERNAL_STRING_MIN_BYTES = 16 * 1024;
function hasLargeInlineBuffer(value: unknown): boolean {
  if (typeof value === 'string') return value.length >= EXTERNAL_STRING_MIN_BYTES / 4 && Buffer.byteLength(value, 'utf8') >= EXTERNAL_STRING_MIN_BYTES;
  if (Array.isArray(value)) return value.some(hasLargeInlineBuffer);
  if (!value || typeof value !== 'object') return false;
  const record = value as Record<string, unknown>;
  if (record.$type === LIMINAL_BUFFER_TAG && typeof record.base64 === 'string' && Object.keys(record).length === 2) { return Buffer.byteLength(record.base64, 'base64') >= EXTERNAL_BUFFER_MIN_BYTES; }
  return Object.values(record).some(hasLargeInlineBuffer);
}
function hasExternalStringRef(value: unknown): boolean {
  if (Array.isArray(value)) return value.some(hasExternalStringRef);
  if (!value || typeof value !== 'object') return false;
  const record = value as Record<string, unknown>;
  if (record.$type === EXTERNAL_STRING_TAG) return true;
  return Object.values(record).some(hasExternalStringRef);
}
async function decodeDurableValue(value: unknown, blobs: string): Promise<unknown> {
  if (Array.isArray(value)) return Promise.all(value.map(item => decodeDurableValue(item, blobs)));
  if (value && typeof value === 'object') {
    const record = value as Record<string, unknown>;
    if (record.$type === LIMINAL_BUFFER_TAG && typeof record.base64 === 'string' && Object.keys(record).length === 2) return Buffer.from(record.base64, 'base64');
    if (record.$type === EXTERNAL_BUFFER_TAG || record.$type === EXTERNAL_STRING_TAG) {
      if (typeof record.sha256 !== 'string' || !/^[0-9a-f]{64}$/.test(record.sha256)
        || !Number.isSafeInteger(record.length) || (record.length as number) < 0
        || Object.keys(record).length !== 3) throw new Error('JOURNAL_BLOB_REFERENCE_INVALID');
      const buffer = await readFile(path.join(blobs, record.sha256));
      if (buffer.length !== record.length || sha256(buffer) !== record.sha256) { throw new Error('JOURNAL_BLOB_DIGEST_MISMATCH'); }
      return record.$type === EXTERNAL_STRING_TAG ? buffer.toString('utf8') : buffer;
    }
    return Object.fromEntries(await Promise.all(Object.entries(record) .map(async ([key, item]) => [key, await decodeDurableValue(item, blobs)])));
  }
  return value;
}
function validateState(value: unknown): JournalState {
  if (!value || typeof value !== 'object') throw new Error('Invalid Liminal operation journal');
  const state = value as Omit<Partial<JournalState>, 'schemaVersion'> & { schemaVersion?: number };
  if (state.schema !== EMPTY_STATE.schema || ![1, 2, 3, 4, 5].includes(state.schemaVersion ?? 0) || !Array.isArray(state.events) || !state.results || typeof state.results !== 'object'
    || !state.operations || typeof state.operations !== 'object') { throw new Error('Invalid Liminal operation journal'); }
  if (state.schemaVersion === 1) { return { ...state, schemaVersion: 4, effects: Object.freeze({}), nextFence: 1 } as JournalState; }
  if (!state.effects || typeof state.effects !== 'object' || !Number.isSafeInteger(state.nextFence) || state.nextFence! < 1) { throw new Error('Invalid Liminal operation journal'); }
  if (state.schemaVersion === 2) return { ...state, schemaVersion: 4 } as JournalState;
  return state as JournalState;
}
export class FileLiminalOperationJournal implements LiminalOperationJournal {
  private queue: Promise<void> = Promise.resolve();
  private readonly verifiedBlobs = new Map<string, { mtimeMs: number; ctimeMs: number; ino: number; size: number }>();
  constructor(private readonly file: string) {}
  compactLegacy(backupFile: string): Promise<boolean> {
    if (backupFile === this.file || path.dirname(backupFile) !== path.dirname(this.file)) { return Promise.reject(new Error('JOURNAL_BACKUP_MUST_BE_DISTINCT_SIBLING')); }
    return this.transition(async (state, needsWrite) => {
      if (needsWrite) throw new Error('JOURNAL_COMPACTION_SCHEMA_UNSUPPORTED');
      if ((state.schemaVersion === 4 || state.schemaVersion === 5) && !Object.values(state.effects).some(effect => hasLargeInlineBuffer(effect.result))) { return [state, false]; }
      await copyFile(this.file, backupFile, constants.COPYFILE_EXCL);
      const entries: Array<[string, JournalState['effects'][string]]> = [];
      let usesStringRef = state.schemaVersion === 5;
      for (const [id, effect] of Object.entries(state.effects)) {
        if (!('result' in effect)) { entries.push([id, effect]); continue; }
        const result = await decodeDurableValue(effect.result, `${this.file}.blobs`);
        if (effect.resultDigest !== payloadDigest(result)) { throw new Error('JOURNAL_EFFECT_RESULT_DIGEST_MISMATCH'); }
        const nextEffect = hasLargeInlineBuffer(effect.result) ? { ...effect, result: await this.externalizeBuffers(result) } : effect;
        if (hasExternalStringRef(nextEffect.result)) usesStringRef = true;
        entries.push([id, nextEffect]);
      }
      return [{ ...state, schemaVersion: usesStringRef ? 5 : 4, effects: Object.fromEntries(entries) }, true];
    });
  }
  private async persistExternalBlob(buf: Buffer): Promise<{ sha256: string; length: number }> {
    const digest = sha256(buf);
    const blobs = `${this.file}.blobs`;
    const target = path.join(blobs, digest);
    const verifiedKey = `${target}\0${digest}`;
    try {
      const existing = await stat(target);
      if (existing.size === buf.length) {
        const stamp = this.verifiedBlobs.get(verifiedKey);
        if (
          stamp
          && stamp.size === existing.size
          && stamp.mtimeMs === existing.mtimeMs
          && stamp.ctimeMs === existing.ctimeMs
          && stamp.ino === existing.ino
        ) return { sha256: digest, length: buf.length };
        const diskBuf = await readFile(target);
        if (diskBuf.length === buf.length && sha256(diskBuf) === digest) {
          this.verifiedBlobs.set(verifiedKey, { mtimeMs: existing.mtimeMs, ctimeMs: existing.ctimeMs, ino: existing.ino, size: existing.size });
          return { sha256: digest, length: buf.length };
        }
      }
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error;
    }
    await mkdir(blobs, { recursive: true });
    await writeFileAtomic(target, buf, { mode: 0o600 });
    const written = await stat(target);
    this.verifiedBlobs.set(verifiedKey, { mtimeMs: written.mtimeMs, ctimeMs: written.ctimeMs, ino: written.ino, size: written.size });
    return { sha256: digest, length: buf.length };
  }
  private async externalizeBuffers(value: unknown): Promise<unknown> {
    if (Buffer.isBuffer(value) && value.length >= EXTERNAL_BUFFER_MIN_BYTES) {
      const ref = await this.persistExternalBlob(value);
      return { $type: EXTERNAL_BUFFER_TAG, ...ref };
    }
    if (typeof value === 'string' && value.length >= EXTERNAL_STRING_MIN_BYTES / 4) {
      const buf = Buffer.from(value, 'utf8');
      if (buf.length >= EXTERNAL_STRING_MIN_BYTES) {
        const ref = await this.persistExternalBlob(buf);
        return { $type: EXTERNAL_STRING_TAG, ...ref };
      }
      return value;
    }
    if (Array.isArray(value)) return Promise.all(value.map(item => this.externalizeBuffers(item)));
    if (value && typeof value === 'object' && !(value instanceof Date) && !Buffer.isBuffer(value)) {
      return Object.fromEntries(await Promise.all(Object.entries(value) .map(async ([key, item]) => [key, await this.externalizeBuffers(item)])));
    }
    return value;
  }
  private async acquireLease(): Promise<{ token: string; ownerFile: string; acquiredIno: number }> {
    const lock = canonicalLockPath(`${this.file}.lock`);
    const token = randomUUID();
    let acquiredIno: number;
    try {
      acquiredIno = await acquireDirLease({ lease: lock, token, timeoutMs: 90_000 });
    } catch (error) {
      if (error instanceof LeaseTimeoutError) throw new Error('JOURNAL_LEASE_HELD');
      throw error;
    }
    return { token, ownerFile: path.join(lock, 'owner.json'), acquiredIno };
  }
  private async assertLease(lease: { token: string; ownerFile: string; acquiredIno: number }): Promise<void> {
    let lockStat: Awaited<ReturnType<typeof stat>>;
    try {
      lockStat = await stat(path.dirname(lease.ownerFile));
    } catch {
      throw new Error('JOURNAL_LEASE_LOST');
    }
    if (lockStat.ino !== lease.acquiredIno) throw new Error('JOURNAL_LEASE_LOST');
    let owner: { token?: string };
    try {
      owner = JSON.parse(await readFile(lease.ownerFile, 'utf8')) as { token?: string };
    } catch {
      throw new Error('JOURNAL_LEASE_LOST');
    }
    if (!owner || owner.token !== lease.token) throw new Error('JOURNAL_LEASE_LOST');
  }
  private async releaseLease(lease: { token: string; ownerFile: string; acquiredIno: number }): Promise<void> {
    await releaseDirLease(path.dirname(lease.ownerFile), lease.token, () => new Error('JOURNAL_LEASE_LOST'), lease.acquiredIno);
  }
  async readAdmission(key: string): Promise<LiminalOperationAdmission | null> {
    await this.queue;
    return (await this.read()).operations[key] ?? null;
  }
  begin(key: string, proposed: LiminalOperationAdmission): Promise<LiminalOperationAdmission> {
    return this.transition(state => {
      const existing = state.operations[key];
      if (existing) {
        if (existing.commandDigest !== proposed.commandDigest) throw new Error('IDEMPOTENCY_KEY_REBOUND');
        return [state, existing];
      }
      const admitted = Object.freeze({ ...proposed, attemptsConsumed: 0 });
      const event = Object.freeze({ operationId: admitted.operationId,
        ordinal: state.events.length + 1, type: 'command-accepted' as const,
        payloadDigest: payloadDigest({ commandDigest: admitted.commandDigest, lineageId: admitted.lineageId }) });
      return [{ ...state, events: [...state.events, event], operations: { ...state.operations, [key]: admitted } }, admitted];
    });
  }
  reserveTransportAttempt(operationId: string, maximum: number, payload: unknown): Promise<number> {
    return this.transition(state => {
      const entry = Object.entries(state.operations) .find(([, operation]) => operation.operationId === operationId);
      if (!entry) throw new Error('UNKNOWN_LIMINAL_OPERATION');
      const [key, operation] = entry;
      if (operation.attemptsConsumed >= maximum) throw new UnsentTransportError('TRANSPORT_ATTEMPT_CAP_EXHAUSTED');
      const attempt = operation.attemptsConsumed + 1;
      const updated = Object.freeze({ ...operation, attemptsConsumed: attempt });
      const event = Object.freeze({ operationId, ordinal: state.events.length + 1, type: 'transport-started' as const, payloadDigest: payloadDigest({ ...payload as object, attempt }) });
      return [{ ...state, events: [...state.events, event], operations: { ...state.operations, [key]: updated } }, attempt];
    });
  }
  failTransportAttempt(operationId: string, reason?: unknown): Promise<void> {
    return this.transition(state => {
      const entry = Object.entries(state.operations) .find(([, operation]) => operation.operationId === operationId);
      if (!entry) throw new Error('UNKNOWN_LIMINAL_OPERATION');
      const [key, operation] = entry;
      if (classifyEffectFailure(reason) === 'ambiguous') {
        const event = Object.freeze({ operationId, ordinal: state.events.length + 1, type: 'transport-failed' as const, payloadDigest: payloadDigest({ released: 0, outcome: 'ambiguous' }) });
        return [{ ...state, events: [...state.events, event] }, undefined];
      }
      if (operation.attemptsConsumed <= 0) return [state, undefined];
      const updated = Object.freeze({ ...operation, attemptsConsumed: operation.attemptsConsumed - 1 });
      const event = Object.freeze({ operationId, ordinal: state.events.length + 1, type: 'transport-failed' as const, payloadDigest: payloadDigest({ released: operation.attemptsConsumed }) });
      return [{ ...state, events: [...state.events, event], operations: { ...state.operations, [key]: updated } }, undefined];
    });
  }
  authorizeDomain(operationId: string, domain: string): Promise<void> { return this.append(operationId, 'domain-authorized', { domain }); }
  reserveEffect(operationId: string, kind: LiminalEffectKind, payload: unknown): Promise<LiminalEffectReservation> {
    return this.transition(state => {
      if (!Object.values(state.operations).some(value => value.operationId === operationId)) { throw new Error('UNKNOWN_LIMINAL_OPERATION'); }
      const prior = Object.values(state.effects).find(effect => effect.reservation.operationId === operationId && effect.reservation.kind === kind);
      if (prior) {
        if (prior.state === 'reserved') return [state, prior.reservation];
        assertEffectReattempt(kind, prior.state);
      }
      const reservation = Object.freeze({ operationId, kind,
        effectId: `effect:${randomUUID()}`,
        capability: randomBytes(32).toString('hex'), fence: state.nextFence });
      const event = this.event(state, operationId, 'effect-reserved', { kind, effectId: reservation.effectId, fence: reservation.fence, payload });
      const effects = { ...state.effects };
      if (prior) delete effects[prior.reservation.effectId];
      return [{ ...state, events: [...state.events, event], nextFence: state.nextFence + 1, effects: { ...effects, [reservation.effectId]: { reservation, state: 'reserved' as const } } }, reservation];
    });
  }
  startEffect(reservation: LiminalEffectReservation): Promise<void> { return this.updateEffect(reservation, 'reserved', 'started', 'effect-started', {}); }
  async completedEffect<T>(operationId: string, kind: LiminalEffectKind): Promise<T | null> {
    await this.queue;
    const effect = Object.values((await this.read()).effects).find(item => item.reservation.operationId === operationId && item.reservation.kind === kind);
    if (effect?.state !== 'succeeded' || !('result' in effect)) return null;
    const result = await decodeDurableValue(effect.result, `${this.file}.blobs`);
    if (effect.resultDigest !== payloadDigest(result)) { throw new Error('EFFECT_RESULT_DIGEST_MISMATCH'); }
    return result as T;
  }
  completeEffect<T>(reservation: LiminalEffectReservation, result: T): Promise<void> {
    return this.transition(async state => {
      const effect = state.effects[reservation.effectId];
      if (!effect || effect.reservation.capability !== reservation.capability || effect.reservation.fence !== reservation.fence) { throw new Error('INVALID_EFFECT_CAPABILITY'); }
      const resultDigest = payloadDigest(result);
      if (effectAlreadyCompleted(effect.state, resultDigest, effect.resultDigest)) return [state, undefined];
      const storedResult = await this.externalizeBuffers(result);
      const nextSchemaVersion = state.schemaVersion === 5 || hasExternalStringRef(storedResult) ? 5 : 4;
      const event = this.event(state, reservation.operationId, 'effect-result', { effectId: reservation.effectId, kind: reservation.kind, fence: reservation.fence, outcome: 'succeeded', resultDigest });
      return [{ ...state, schemaVersion: nextSchemaVersion, events: [...state.events, event], effects: { ...state.effects, [reservation.effectId]: { ...effect, state: 'succeeded', result: storedResult, resultDigest }, } }, undefined];
    });
  }
  finishEffect(reservation: LiminalEffectReservation, outcome: LiminalEffectOutcome, payload: unknown): Promise<void> { return this.updateEffect(reservation, 'started', outcome, 'effect-result', payload); }
  linkProjection(operationId: string, domain: 'campaign' | 'dream', projectionDigest: string): Promise<void> {
    if (!/^[0-9a-f]{64}$/.test(projectionDigest)) { return Promise.reject(new Error('DOMAIN_PROJECTION_DIGEST_INVALID')); }
    const expected = payloadDigest({ domain, projectionDigest });
    return this.transition(state => state.events.some(event => event.operationId === operationId && event.type === 'domain-projection-linked' && event.payloadDigest === expected)
      ? [state, undefined]
      : [{ ...state, events: [...state.events, this.event(state, operationId, 'domain-projection-linked', { domain, projectionDigest })] }, undefined]);
  }
  async attemptsConsumed(operationId: string): Promise<number> {
    await this.queue;
    const operation = Object.values((await this.read()).operations) .find(candidate => candidate.operationId === operationId);
    return operation?.attemptsConsumed ?? 0;
  }
  append(operationId: string, type: LiminalOperationEventType, payload: unknown): Promise<void> {
    return this.mutate(state => ({ ...state, events: [...state.events, Object.freeze({ operationId, ordinal: state.events.length + 1, type, payloadDigest: payloadDigest(payload), })], }));
  }
  async findByIdempotencyKey(key: string): Promise<LiminalCommandResult | null> {
    await this.queue;
    return (await this.read()).results[key] ?? null;
  }
  bindResult(key: string, result: LiminalCommandResult): Promise<void> { return this.mutate(state => ({ ...state, results: { ...state.results, [key]: result }, })); }
  async events(): Promise<readonly LiminalOperationEvent[]> {
    await this.queue;
    return [...(await this.read()).events];
  }
  async eventsForOperation(operationId: string): Promise<readonly LiminalOperationEvent[]> {
    await this.queue;
    return (await this.read()).events.filter(event => event.operationId === operationId);
  }
  private mutate(transform: (state: JournalState) => JournalState): Promise<void> { return this.transition(state => [transform(state), undefined]); }
  private event(state: JournalState, operationId: string, type: LiminalOperationEventType, payload: unknown): LiminalOperationEvent { return Object.freeze({ operationId, ordinal: state.events.length + 1, type, payloadDigest: payloadDigest(payload) }); }
  private updateEffect(reservation: LiminalEffectReservation, expected: 'reserved' | 'started', next: 'started' | LiminalEffectOutcome, type: 'effect-started' | 'effect-result', payload: unknown): Promise<void> {
    return this.mutate(state => {
      const effect = state.effects[reservation.effectId];
      if (!effect || effect.reservation.capability !== reservation.capability || effect.reservation.operationId !== reservation.operationId
        || effect.reservation.kind !== reservation.kind
        || effect.reservation.fence !== reservation.fence) { throw new Error('INVALID_EFFECT_CAPABILITY'); }
      assertEffectTransition(effect.state, expected, next);
      if (next !== 'started') assertEffectFinalOutcome(next);
      const event = this.event(state, reservation.operationId, type, { effectId: reservation.effectId, kind: reservation.kind, fence: reservation.fence, ...payload as object });
      return { ...state, events: [...state.events, event], effects: { ...state.effects, [reservation.effectId]: { ...effect, state: next }, } };
    });
  }
  private cache: { stamp: OperatorStateFileStamp | null; state: JournalState; needsWrite: boolean } | undefined;
  private readonly encodedNodes = new WeakMap<object, unknown>();
  private readonly nodeTexts = new WeakMap<object, string>();
  private readonly recordTexts = new WeakMap<object, { encoded: Record<string, unknown>; text: string }>();
  private readonly sectionEntries = new Map<string, Map<string, { raw: unknown; encoded: unknown; text: string }>>();
  private readonly eventLog: { source: readonly LiminalOperationEvent[]; length: number; text: string } = { source: Object.freeze([]), length: 0, text: '' };
  private encodeNode(value: unknown): unknown {
    if (!value || typeof value !== 'object') return value;
    const hit = this.encodedNodes.get(value);
    if (hit !== undefined) return hit;
    const encoded = encodeLiminalDurableValue(value);
    this.encodedNodes.set(value, encoded);
    if (encoded && typeof encoded === 'object') this.encodedNodes.set(encoded, encoded);
    return encoded;
  }
  private nodeText(value: unknown): string {
    if (!value || typeof value !== 'object') return JSON.stringify(value);
    let text = this.nodeTexts.get(value);
    if (text === undefined) {
      const encoded = this.encodeNode(value);
      text = JSON.stringify(encoded);
      this.nodeTexts.set(value, text);
      if (encoded && typeof encoded === 'object') this.nodeTexts.set(encoded, text);
    }
    return text;
  }
  private record(sectionName: 'results' | 'operations' | 'effects', section: Record<string, unknown>): { encoded: Record<string, unknown>; text: string } {
    let record = this.recordTexts.get(section);
    if (record === undefined) {
      const prevMap = this.sectionEntries.get(sectionName);
      const nextMap = new Map<string, { raw: unknown; encoded: unknown; text: string }>();
      const encoded: Record<string, unknown> = {};
      const parts: string[] = [];
      for (const key of Object.keys(section)) {
        const value = section[key];
        const prev = prevMap?.get(key);
        const entry = prev && prev.raw === value
          ? prev
          : { raw: value, encoded: this.encodeNode(value), text: `${JSON.stringify(key)}:${this.nodeText(value)}` };
        nextMap.set(key, entry);
        encoded[key] = entry.encoded;
        parts.push(entry.text);
      }
      this.sectionEntries.set(sectionName, nextMap);
      record = { encoded, text: `{${parts.join(',')}}` };
      this.recordTexts.set(section, record);
      this.recordTexts.set(record.encoded, record);
    }
    return record;
  }
  private eventsText(events: readonly LiminalOperationEvent[]): string {
    const log = this.eventLog;
    if (events.length < log.length || events[log.length - 1] !== log.source[log.length - 1]) {
      log.source = events; log.length = 0; log.text = '';
    }
    for (let index = log.length; index < events.length; index += 1) {
      const event = events[index];
      let text = this.nodeTexts.get(event);
      if (text === undefined) {
        text = JSON.stringify(event);
        this.nodeTexts.set(event, text);
      }
      log.text += `${index === 0 ? '' : ','}${text}`;
    }
    log.source = events;
    log.length = events.length;
    return `[${log.text}]`;
  }
  private encodedState(state: JournalState): JournalState {
    return {
      schema: state.schema, schemaVersion: state.schemaVersion, events: state.events.slice(),
      results: this.record('results', state.results).encoded as JournalState['results'],
      operations: this.record('operations', state.operations).encoded as JournalState['operations'],
      effects: this.record('effects', state.effects).encoded as JournalState['effects'],
      nextFence: state.nextFence,
    };
  }
  private serialize(state: JournalState): string {
    return `{"schema":${JSON.stringify(state.schema)},"schemaVersion":${state.schemaVersion}`
      + `,"events":${this.eventsText(state.events)}`
      + `,"results":${this.record('results', state.results).text}`
      + `,"operations":${this.record('operations', state.operations).text}`
      + `,"effects":${this.record('effects', state.effects).text}`
      + `,"nextFence":${state.nextFence}}`;
  }
  private transition<T>(transform: (state: JournalState, needsWrite: boolean) => readonly [JournalState, T] | Promise<readonly [JournalState, T]>): Promise<T> {
    const operation = this.queue.then(async () => {
      await mkdir(path.dirname(this.file), { recursive: true });
      const lease = await this.acquireLease();
      try {
        const { state, needsWrite } = await this.readWithMigration();
        const [next, result] = await transform(state, needsWrite);
        await this.assertLease(lease);
        if (next !== state || needsWrite) {
          const encoded = this.encodedState(next);
          await writeFileAtomic(this.file, Buffer.from(`${this.serialize(next)}\n`, 'utf8'));
          this.cache = { stamp: await operatorStateFileStamp(this.file), state: encoded, needsWrite: false };
        }
        return result;
      } finally {
        await this.releaseLease(lease);
      }
    });
    this.queue = operation.then(() => undefined, () => undefined);
    return operation;
  }
  private async read(): Promise<JournalState> { return (await this.readWithMigration()).state; }
  private async readWithMigration(): Promise<{ state: JournalState; needsWrite: boolean }> {
    const stamp = await operatorStateFileStamp(this.file);
    const cached = this.cache;
    if (cached && sameOperatorStateFileStamp(cached.stamp, stamp)) { return { state: cached.state, needsWrite: cached.needsWrite }; }
    const loaded = await this.load();
    this.cache = { stamp, state: loaded.state, needsWrite: loaded.needsWrite };
    return loaded;
  }
  private async load(): Promise<{ state: JournalState; needsWrite: boolean }> {
    try {
      const stored = parseOperatorStateFile(this.file, await readFile(this.file, 'utf8'));
      return { state: validateState(stored), needsWrite: ![3, 4, 5].includes((stored as { schemaVersion?: number }).schemaVersion ?? 0) };
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === 'ENOENT') { return { state: EMPTY_STATE, needsWrite: true }; }
      throw error;
    }
  }
}
