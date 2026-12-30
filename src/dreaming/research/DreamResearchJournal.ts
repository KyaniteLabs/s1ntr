import fs from 'node:fs';
import path from 'node:path';
import Database from 'better-sqlite3';
import type { AppendDreamResearchEvent, DreamResearchEvent } from './DreamResearchTypes.js';
import { applyDreamResearchEvent, reduceDreamResearch } from './DreamResearchReducer.js';
import type { DreamResearchSnapshot } from './DreamResearchTypes.js';
import { sha256Hex } from '../../utils/sha256.js';
const ZERO_DIGEST = '0'.repeat(64);
function canonical(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(canonical).join(',')}]`;
  if (value && typeof value === 'object') {
    const record = value as Record<string, unknown>;
    return `{${Object.keys(record).sort() .filter(key => record[key] !== undefined)
      .map(key => `${JSON.stringify(key)}:${canonical(record[key])}`).join(',')}}`;
  }
  return JSON.stringify(value) ?? 'null';
}
function digest(value: unknown): string { return sha256Hex(canonical(value)); }
function eventBodyDigest(
  body: Pick<DreamResearchEvent, 'aggregateId' | 'revision' | 'commandId' | 'type' | 'previousDigest' | 'createdAt'>, canonicalPayloadJson: string,
): string {
  const canonicalBody = `{"aggregateId":${JSON.stringify(body.aggregateId)},"commandId":${JSON.stringify(body.commandId)},"createdAt":${JSON.stringify(body.createdAt)},"payload":${canonicalPayloadJson},"previousDigest":${JSON.stringify(body.previousDigest)},"revision":${JSON.stringify(body.revision)},"type":${JSON.stringify(body.type)}}`;
  return sha256Hex(canonicalBody);
}
interface EventRow {
  aggregate_id: string;
  revision: number;
  command_id: string;
  event_type: DreamResearchEvent['type'];
  payload_json: string;
  previous_digest: string;
  event_digest: string;
  created_at: string;
}
export class DreamResearchJournal {
  private readonly db: Database.Database;
  constructor(databasePath: string) {
    fs.mkdirSync(path.dirname(databasePath), { recursive: true });
    this.db = new Database(databasePath);
    this.db.pragma('journal_mode = WAL');
    this.db.pragma('busy_timeout = 5000');
    this.db.pragma('foreign_keys = ON');
    this.init();
  }
  private init(): void {
    this.db.exec(`CREATE TABLE IF NOT EXISTS dream_research_events (
      aggregate_id TEXT NOT NULL, revision INTEGER NOT NULL,
      command_id TEXT NOT NULL UNIQUE, event_type TEXT NOT NULL,
      payload_json TEXT NOT NULL, previous_digest TEXT NOT NULL,
      event_digest TEXT NOT NULL UNIQUE, created_at TEXT NOT NULL,
      PRIMARY KEY (aggregate_id, revision));
      CREATE TABLE IF NOT EXISTS dream_research_projections (
        aggregate_id TEXT PRIMARY KEY, revision INTEGER NOT NULL,
        snapshot_json TEXT NOT NULL, snapshot_digest TEXT NOT NULL);
      CREATE TABLE IF NOT EXISTS dream_research_outbox (
        event_digest TEXT PRIMARY KEY, aggregate_id TEXT NOT NULL,
        revision INTEGER NOT NULL, published_at TEXT);
      CREATE TABLE IF NOT EXISTS dream_operation_results (
        operation_id TEXT PRIMARY KEY, response_json TEXT NOT NULL,
        response_digest TEXT NOT NULL);`);
  }
  append(input: AppendDreamResearchEvent): DreamResearchEvent {
    return this.db.transaction(() => {
      const payloadJson = canonical(input.payload);
      const existingRow = this.db.prepare(`SELECT * FROM dream_research_events
        WHERE command_id = ?`).get(input.commandId) as EventRow | undefined;
      if (existingRow) {
        const existing = this.fromRow(existingRow);
        if (existing.aggregateId !== input.aggregateId || existing.type !== input.type
          || (existingRow.payload_json !== payloadJson && canonical(existing.payload) !== payloadJson)) { throw new Error('DREAM_JOURNAL_COMMAND_CONFLICT'); }
        return existing;
      }
      const latest = this.latest(input.aggregateId);
      const revision = latest?.revision ?? 0;
      if (revision !== input.expectedRevision) { throw new Error('DREAM_JOURNAL_REVISION_CONFLICT'); }
      const previousDigest = latest?.eventDigest ?? ZERO_DIGEST;
      const createdAt = new Date().toISOString();
      const body = { aggregateId: input.aggregateId, revision: revision + 1, commandId: input.commandId, type: input.type, payload: input.payload, previousDigest, createdAt };
      const eventDigest = eventBodyDigest(body, payloadJson);
      const event: DreamResearchEvent = Object.freeze({ ...body, eventDigest });
      let nextSnapshot: DreamResearchSnapshot | null = null;
      if (revision === 0) { nextSnapshot = applyDreamResearchEvent(null, event); } else {
        const projRow = this.db.prepare(`SELECT revision, snapshot_json, snapshot_digest
          FROM dream_research_projections WHERE aggregate_id = ?`).get(input.aggregateId) as
          { revision: number; snapshot_json: string; snapshot_digest: string } | undefined;
        if (projRow && projRow.revision === revision) {
          try {
            const parsed = JSON.parse(projRow.snapshot_json) as DreamResearchSnapshot;
            if (digest(parsed) === projRow.snapshot_digest) { nextSnapshot = applyDreamResearchEvent(parsed, event); }
          } catch { /* fall through to full rebuild */ }
        }
      }
      this.db.prepare(`INSERT INTO dream_research_events
        (aggregate_id, revision, command_id, event_type, payload_json,
         previous_digest, event_digest, created_at)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?)`).run(
        event.aggregateId, event.revision, event.commandId, event.type,
        payloadJson, event.previousDigest, event.eventDigest, event.createdAt,
      );
      if (nextSnapshot !== null) { this.saveProjection(input.aggregateId, nextSnapshot); } else { this.rebuildProjection(input.aggregateId); }
      this.db.prepare(`INSERT OR IGNORE INTO dream_research_outbox
        (event_digest, aggregate_id, revision) VALUES (?, ?, ?)`)
        .run(event.eventDigest, event.aggregateId, event.revision);
      return event;
    }).immediate();
  }
  events(aggregateId: string): DreamResearchEvent[] {
    const rows = this.db.prepare(`SELECT * FROM dream_research_events
      WHERE aggregate_id = ? ORDER BY revision ASC`).all(aggregateId) as EventRow[];
    const events = rows.map(row => this.fromRow(row));
    for (let index = 0; index < events.length; index++) {
      const expected = index === 0 ? ZERO_DIGEST : events[index - 1].eventDigest;
      if (events[index].previousDigest !== expected) { throw new Error('DREAM_JOURNAL_CHAIN_INVALID'); }
    }
    return events;
  }
  latest(aggregateId: string): DreamResearchEvent | null {
    const row = this.db.prepare(`SELECT * FROM dream_research_events
      WHERE aggregate_id = ? ORDER BY revision DESC LIMIT 1`).get(aggregateId) as EventRow | undefined;
    return row ? this.fromRow(row) : null;
  }
  byCommand(commandId: string): DreamResearchEvent | null {
    const row = this.db.prepare(`SELECT * FROM dream_research_events
      WHERE command_id = ?`).get(commandId) as EventRow | undefined;
    return row ? this.fromRow(row) : null;
  }
  aggregates(): string[] {
    const rows = this.db.prepare(`SELECT DISTINCT aggregate_id
      FROM dream_research_events ORDER BY aggregate_id`).all() as Array<{ aggregate_id: string }>;
    return rows.map(row => row.aggregate_id);
  }
  projection(aggregateId: string): DreamResearchSnapshot {
    const latestRev = (this.db.prepare(`SELECT MAX(revision) AS rev
      FROM dream_research_events WHERE aggregate_id = ?`).get(aggregateId) as { rev: number | null } | undefined)?.rev ?? 0;
    const row = this.db.prepare(`SELECT revision, snapshot_json, snapshot_digest
      FROM dream_research_projections WHERE aggregate_id = ?`).get(aggregateId) as
      { revision: number; snapshot_json: string; snapshot_digest: string } | undefined;
    if (row && row.revision === latestRev) {
      try {
        const parsed = JSON.parse(row.snapshot_json) as DreamResearchSnapshot;
        if (digest(parsed) === row.snapshot_digest) { return Object.freeze(parsed); }
      } catch { /* fall through to rebuild corrupted projection */ }
    }
    return this.rebuildProjection(aggregateId);
  }
  pendingOutbox(): Array<{ eventDigest: string; aggregateId: string; revision: number }> {
    const rows = this.db.prepare(`SELECT event_digest, aggregate_id, revision
      FROM dream_research_outbox WHERE published_at IS NULL ORDER BY rowid`).all() as
      Array<{ event_digest: string; aggregate_id: string; revision: number }>;
    return rows.map(row => ({ eventDigest: row.event_digest, aggregateId: row.aggregate_id, revision: row.revision }));
  }
  markPublished(eventDigest: string): void {
    this.db.prepare(`UPDATE dream_research_outbox SET published_at = ?
      WHERE event_digest = ?`).run(new Date().toISOString(), eventDigest);
  }
  persistOperationResult(operationId: string, response: unknown): string {
    const responseJson = canonical(response);
    const responseDigest = sha256Hex(responseJson);
    this.db.prepare(`INSERT INTO dream_operation_results
      (operation_id, response_json, response_digest) VALUES (?, ?, ?)
      ON CONFLICT(operation_id) DO NOTHING`).run(operationId, responseJson, responseDigest);
    const stored = this.db.prepare(`SELECT response_json, response_digest
      FROM dream_operation_results WHERE operation_id = ?`).get(operationId) as
      { response_json: string; response_digest: string };
    if (stored.response_digest !== responseDigest || stored.response_json !== responseJson) { throw new Error('DREAM_OPERATION_RESULT_CONFLICT'); }
    return responseDigest;
  }
  completeOperation(input: Omit<AppendDreamResearchEvent, 'type' | 'payload'> & { operationId: string; response: unknown }): string {
    return this.db.transaction(() => {
      const responseDigest = this.persistOperationResult(input.operationId, input.response);
      this.append({ aggregateId: input.aggregateId, expectedRevision: input.expectedRevision,
        commandId: input.commandId, type: 'operation-completed',
        payload: { operationId: input.operationId, responseDigest } });
      return responseDigest;
    }).immediate();
  }
  operationResult<T>(operationId: string, expectedDigest: string): T {
    const stored = this.db.prepare(`SELECT response_json, response_digest
      FROM dream_operation_results WHERE operation_id = ?`).get(operationId) as
      { response_json: string; response_digest: string } | undefined;
    if (!stored || stored.response_digest !== expectedDigest) { throw new Error('DREAM_OPERATION_RESULT_INVALID'); }
    const parsed = JSON.parse(stored.response_json) as T;
    if (digest(parsed) !== expectedDigest) { throw new Error('DREAM_OPERATION_RESULT_INVALID'); }
    return parsed;
  }
  close(): void { this.db.close(); }
  private saveProjection(aggregateId: string, snapshot: DreamResearchSnapshot): DreamResearchSnapshot {
    const json = canonical(snapshot);
    const snapshotDigest = sha256Hex(json);
    this.db.prepare(`INSERT INTO dream_research_projections
      (aggregate_id, revision, snapshot_json, snapshot_digest) VALUES (?, ?, ?, ?)
      ON CONFLICT(aggregate_id) DO UPDATE SET revision=excluded.revision,
      snapshot_json=excluded.snapshot_json, snapshot_digest=excluded.snapshot_digest`)
      .run(aggregateId, snapshot.revision, json, snapshotDigest);
    return Object.freeze(snapshot);
  }
  private rebuildProjection(aggregateId: string): DreamResearchSnapshot {
    const snapshot = reduceDreamResearch(this.events(aggregateId));
    return this.saveProjection(aggregateId, snapshot);
  }
  private fromRow(row: EventRow): DreamResearchEvent {
    const event: DreamResearchEvent = Object.freeze({
      aggregateId: row.aggregate_id, revision: row.revision,
      commandId: row.command_id, type: row.event_type,
      payload: Object.freeze(JSON.parse(row.payload_json) as Record<string, unknown>),
      previousDigest: row.previous_digest, eventDigest: row.event_digest,
      createdAt: row.created_at,
    });
    const { eventDigest: _eventDigest, ...body } = event;
    if (digest(body) !== event.eventDigest) throw new Error('DREAM_JOURNAL_DIGEST_INVALID');
    return event;
  }
}
