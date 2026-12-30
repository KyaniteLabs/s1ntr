import Database from 'better-sqlite3';
import { mkdirSync, existsSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { createHash } from 'node:crypto';
import { entropyQualityLabel } from '../types/mediumNames.js';
import { truncateWithEllipsis } from '../utils/truncate.js';
export type EventType =
  | 'heap_add'
  | 'digest_start'
  | 'digest_end'
  | 'seed_promote'
  | 'seed_prune'
  | 'soup_start'
  | 'soup_stop'
  | 'soup_cycle'
  | 'seed_use'
  | 'branch_create'
  | 'branch_switch'
  | 'snapshot'
  | 'undo'
  | 'config_change'
  | 'git_commit'
  | 'git_branch'
  | 'entropy_harvest'
  | 'entropy_fallback'
  | 'run_record';
export interface CompostEvent { id: number; type: EventType; payload: Record<string, unknown>; timestamp: string; branch: string; payloadHash: string; }
export interface Snapshot { afterEventId: number; timestamp: string; state: Record<string, unknown>; branch: string; }
export interface Branch { name: string; eventId: number; createdAt: string; isActive: boolean; description?: string; }
export interface EventStoreConfig { projectRoot: string; dataDir?: string; dbFilename?: string; snapshotInterval?: number; createDirs?: boolean; }
export interface UndoResult { undoneEvent: CompostEvent; remainingEvents: number; needsSnapshot: boolean; }
export interface TimelineEntry { event: CompostEvent; description: string; deltaMs: number | null; }
const SCHEMA_SQL = `
  -- Append-only event log. Every compost operation creates one row.
  CREATE TABLE IF NOT EXISTS events (
    id         INTEGER PRIMARY KEY AUTOINCREMENT,
    type       TEXT    NOT NULL,
    payload    TEXT    NOT NULL,  -- JSON
    timestamp  TEXT    NOT NULL,  -- ISO 8601
    branch     TEXT    NOT NULL DEFAULT 'main',
    payload_hash TEXT  NOT NULL,  -- SHA256 of payload
    undone     INTEGER NOT NULL DEFAULT 0  -- 0 = active, 1 = undone
  );

  -- Index for common query patterns
  CREATE INDEX IF NOT EXISTS idx_events_type ON events(type);
  CREATE INDEX IF NOT EXISTS idx_events_branch ON events(branch);
  CREATE INDEX IF NOT EXISTS idx_events_timestamp ON events(timestamp);
  CREATE INDEX IF NOT EXISTS idx_events_undone ON events(undone);

  -- Materialized state snapshots (avoid full replay)
  CREATE TABLE IF NOT EXISTS snapshots (
    id          INTEGER PRIMARY KEY AUTOINCREMENT,
    after_event_id INTEGER NOT NULL,
    timestamp   TEXT    NOT NULL,
    state       TEXT    NOT NULL,  -- JSON
    branch      TEXT    NOT NULL DEFAULT 'main'
  );

  CREATE INDEX IF NOT EXISTS idx_snapshots_branch ON snapshots(branch);

  -- Named branches (lightweight forking)
  CREATE TABLE IF NOT EXISTS branches (
    name        TEXT    PRIMARY KEY,
    event_id    INTEGER NOT NULL,
    created_at  TEXT    NOT NULL,
    is_active   INTEGER NOT NULL DEFAULT 0,
    description TEXT
  );

  -- Content-addressable asset registry
  CREATE TABLE IF NOT EXISTS assets (
    hash        TEXT    PRIMARY KEY,  -- SHA256
    filename    TEXT    NOT NULL,
    type        TEXT    NOT NULL,  -- MIME type or extension
    size        INTEGER NOT NULL,
    first_seen  TEXT    NOT NULL,
    metadata    TEXT    DEFAULT '{}'  -- JSON
  );

  -- Store metadata: schema version, creation date
  CREATE TABLE IF NOT EXISTS store_meta (
    key   TEXT PRIMARY KEY,
    value TEXT NOT NULL
  );
`;
const META_SQL = `
  INSERT OR IGNORE INTO store_meta (key, value) VALUES
    ('schema_version', '1'),
    ('created_at', '${new Date().toISOString()}');
`;
export class EventStore {
  private db: Database.Database;
  private readonly dataDir: string;
  private readonly dbPath: string;
  private readonly snapshotInterval: number;
  private eventsSinceSnapshot = 0;
  private currentBranch = 'main';
  private initialized = false;
  constructor(config: EventStoreConfig) {
    const dirName = config.dataDir ?? '.sinter';
    this.dataDir = join(config.projectRoot, dirName);
    this.dbPath = join(this.dataDir, config.dbFilename ?? 'project.sinter');
    this.snapshotInterval = config.snapshotInterval ?? 50;
    const createDirs = config.createDirs !== false;
    if (createDirs && !existsSync(this.dataDir)) { mkdirSync(this.dataDir, { recursive: true }); }
    const objectsDir = join(this.dataDir, 'objects');
    if (createDirs && !existsSync(objectsDir)) { mkdirSync(objectsDir, { recursive: true }); }
    this.db = new Database(this.dbPath, createDirs ? undefined : { fileMustExist: true });
    this.db.pragma('busy_timeout = 3000');
    this.db.pragma('journal_mode = WAL');
    this.db.pragma('synchronous = NORMAL');
  }
  init(): void {
    if (this.initialized) return;
    this.db.exec(SCHEMA_SQL);
    this.db.exec(META_SQL);
    const chosen = this.db.transaction(() => {
      const mainBranch = this.db.prepare('SELECT name FROM branches WHERE name = ?').get('main') as { name: string } | undefined;
      if (!mainBranch) {
        const now = new Date().toISOString();
        this.db.prepare(
          `INSERT OR IGNORE INTO branches (name, event_id, created_at, is_active, description)
           VALUES ('main', 0, ?, 1, 'Default branch')`
        ).run(now);
      }
      const activeRows = this.db
        .prepare("SELECT name FROM branches WHERE is_active = 1 ORDER BY CASE WHEN name = 'main' THEN 1 ELSE 0 END ASC, created_at DESC")
        .all() as Array<{ name: string }>;
      if (activeRows.length === 1) return activeRows[0]!.name;
      const target = activeRows[0]?.name ?? 'main';
      this.db.prepare('UPDATE branches SET is_active = CASE WHEN name = ? THEN 1 ELSE 0 END').run(target);
      return target;
    }).immediate();
    this.currentBranch = chosen;
    this.initialized = true;
  }
  private resolveActiveBranch(): string {
    const row = this.db.prepare('SELECT name FROM branches WHERE is_active = 1 LIMIT 1').get() as { name: string } | undefined;
    if (row?.name) {
      this.currentBranch = row.name;
    }
    return this.currentBranch;
  }
  append(type: EventType, payload: Record<string, unknown>, branch?: string): CompostEvent {
    const timestamp = new Date().toISOString();
    const payloadJson = JSON.stringify(payload);
    const payloadHash = sha256(payloadJson);
    const targetBranch = branch ?? this.resolveActiveBranch();
    if (branch) { this.validateBranchName(branch); }
    const id = this.db.transaction(() => {
      const result = this.db.prepare(
        `INSERT INTO events (type, payload, timestamp, branch, payload_hash)
         VALUES (?, ?, ?, ?, ?)`
      ).run(type, payloadJson, timestamp, targetBranch, payloadHash);
      const nextId = Number(result.lastInsertRowid);
      const branchUpdate = this.db.prepare('UPDATE branches SET event_id = ? WHERE name = ?').run(nextId, targetBranch);
      if (branchUpdate.changes === 0) {
        throw new Error(`Branch '${targetBranch}' does not exist`);
      }
      return nextId;
    }).immediate();
    this.eventsSinceSnapshot++;
    if (this.eventsSinceSnapshot >= this.snapshotInterval) {
      this.eventsSinceSnapshot = 0;
      // Snapshot will be taken by ProjectStore when it has state to materialize
    }
    return { id, type, payload, timestamp, branch: targetBranch, payloadHash, };
  }
  appendBatch(events: Array<{ type: EventType; payload: Record<string, unknown> }>): CompostEvent[] {
    const transaction = this.db.transaction(() => { return events.map(({ type, payload }) => this.append(type, payload)); });
    return transaction.immediate();
  }
  getEvent(id: number): CompostEvent | null {
    const row = this.db .prepare('SELECT * FROM events WHERE id = ? AND undone = 0') .get(id) as EventRow | undefined;
    return row ? rowToEvent(row) : null;
  }
  queryEvents(filters: { type?: EventType; branch?: string; fromTimestamp?: string; toTimestamp?: string; limit?: number; offset?: number; includeUndone?: boolean; } = {}): CompostEvent[] {
    const clauses: string[] = ['1=1'];
    const params: unknown[] = [];
    if (!filters.includeUndone) { clauses.push('undone = 0'); }
    if (filters.type) {
      clauses.push('type = ?');
      params.push(filters.type);
    }
    if (filters.branch) {
      clauses.push('branch = ?');
      params.push(filters.branch);
    }
    if (filters.fromTimestamp) {
      clauses.push('timestamp >= ?');
      params.push(filters.fromTimestamp);
    }
    if (filters.toTimestamp) {
      clauses.push('timestamp <= ?');
      params.push(filters.toTimestamp);
    }
    const limit = filters.limit ?? 100;
    const offset = filters.offset ?? 0;
    const sql = `SELECT * FROM events WHERE ${clauses.join(' AND ')}
                  ORDER BY id DESC LIMIT ? OFFSET ?`;
    const rows = this.db.prepare(sql).all(...params, limit, offset) as EventRow[];
    return rows.map(rowToEvent);
  }
  getEventCount(branch?: string, includeUndone = false): number {
    const clauses: string[] = [];
    const params: unknown[] = [];
    if (!includeUndone) { clauses.push('undone = 0'); }
    if (branch) {
      clauses.push('branch = ?');
      params.push(branch);
    }
    const where = clauses.length > 0 ? `WHERE ${clauses.join(' AND ')}` : '';
    const result = this.db.prepare(`SELECT COUNT(*) as count FROM events ${where}`)
      .get(...params) as { count: number };
    return result.count;
  }
  getRecent(count: number, branch?: string): CompostEvent[] { return this.queryEvents({ branch, limit: count }); }
  getLatestByType(type: EventType, branch?: string): CompostEvent | null {
    const events = this.queryEvents({ type, branch, limit: 1 });
    return events[0] ?? null;
  }
  timeline(options: { branch?: string; limit?: number; offset?: number; } = {}): TimelineEntry[] {
    const events = this.queryEvents({ branch: options.branch ?? this.resolveActiveBranch(), limit: options.limit ?? 50, offset: options.offset ?? 0, });
    const chronological = [...events].reverse();
    return chronological.map((event, i) => {
      const prev = chronological[i - 1];
      const deltaMs = prev ? new Date(event.timestamp).getTime() - new Date(prev.timestamp).getTime() : null;
      return { event, description: describeEvent(event), deltaMs, };
    }).reverse();
  }
  saveSnapshot(state: Record<string, unknown>, branch?: string): void {
    const activeBranch = branch ?? this.resolveActiveBranch();
    const lastEvent = this.getLatestEvent(activeBranch);
    if (!lastEvent) return;
    this.db.prepare(
      `INSERT INTO snapshots (after_event_id, timestamp, state, branch)
       VALUES (?, ?, ?, ?)`
    ).run(lastEvent.id, new Date().toISOString(), JSON.stringify(state), activeBranch);
  }
  getLatestSnapshot(branch?: string): Snapshot | null {
    const row = this.db.prepare(
      `SELECT * FROM snapshots WHERE branch = ?
       ORDER BY after_event_id DESC LIMIT 1`
    ).get(branch ?? this.resolveActiveBranch()) as SnapshotRow | undefined;
    if (!row) return null;
    return { afterEventId: row.after_event_id, timestamp: row.timestamp, state: JSON.parse(row.state), branch: row.branch, };
  }
  getSnapshotBefore(eventId: number, branch?: string): Snapshot | null {
    const row = this.db.prepare(
      `SELECT * FROM snapshots WHERE branch = ? AND after_event_id < ?
       ORDER BY after_event_id DESC LIMIT 1`
    ).get(branch ?? this.resolveActiveBranch(), eventId) as SnapshotRow | undefined;
    if (!row) return null;
    return { afterEventId: row.after_event_id, timestamp: row.timestamp, state: JSON.parse(row.state), branch: row.branch, };
  }
  createBranch(name: string, description?: string): Branch {
    if (name === 'main') { throw new Error("Cannot create a branch named 'main' — it is the default branch"); }
    this.validateBranchName(name);
    return this.db.transaction(() => {
      const existing = this.db.prepare('SELECT name FROM branches WHERE name = ?').get(name);
      if (existing) {
        throw new Error(`Branch '${name}' already exists`);
      }
      const lastEvent = this.getLatestEvent();
      const eventId = lastEvent?.id ?? 0;
      const now = new Date().toISOString();
      this.db.prepare(
        `INSERT INTO branches (name, event_id, created_at, is_active, description)
         VALUES (?, ?, ?, 0, ?)`
      ).run(name, eventId, now, description ?? null);
      this.append('branch_create', { branchName: name, fromEventId: eventId, description, });
      return { name, eventId, createdAt: now, isActive: false, description: description ?? undefined, };
    }).immediate();
  }
  switchBranch(name: string): void {
    this.validateBranchName(name);
    this.db.transaction(() => {
      const branch = this.db.prepare('SELECT * FROM branches WHERE name = ?').get(name) as BranchRow | undefined;
      if (!branch) {
        throw new Error(`Branch '${name}' does not exist. Create it first with createBranch().`);
      }
      const activeRow = this.db.prepare('SELECT name FROM branches WHERE is_active = 1').get() as { name: string } | undefined;
      const prevBranch = activeRow?.name ?? this.currentBranch;
      this.db.prepare('UPDATE branches SET is_active = 0').run();
      this.db.prepare('UPDATE branches SET is_active = 1 WHERE name = ?').run(name);
      this.append('branch_switch', { from: prevBranch, to: name }, name);
    }).immediate();
    this.currentBranch = name;
  }
  listBranches(): Branch[] {
    const rows = this.db.prepare('SELECT * FROM branches ORDER BY created_at') .all() as BranchRow[];
    return rows.map((row) => ({ name: row.name, eventId: row.event_id, createdAt: row.created_at, isActive: row.is_active === 1, description: row.description ?? undefined, }));
  }
  deleteBranch(name: string): void {
    if (name === 'main') { throw new Error("Cannot delete the 'main' branch"); }
    if (name === this.resolveActiveBranch()) { throw new Error("Cannot delete the currently active branch. Switch to another first."); }
    this.validateBranchName(name);
    this.db.transaction(() => {
      const row = this.db.prepare('SELECT is_active FROM branches WHERE name = ?').get(name) as { is_active: number } | undefined;
      if (row?.is_active === 1) {
        throw new Error("Cannot delete the currently active branch. Switch to another first.");
      }
      this.db.prepare('DELETE FROM snapshots WHERE branch = ?').run(name);
      this.db.prepare('DELETE FROM events WHERE branch = ?').run(name);
      this.db.prepare('DELETE FROM branches WHERE name = ?').run(name);
    }).immediate();
  }
  getActiveBranch(): string { return this.resolveActiveBranch(); }
  undo(): UndoResult {
    const { activeBranch, lastEvent } = this.db.transaction(() => {
      const branch = this.resolveActiveBranch();
      const event = this.db.prepare(
        `SELECT * FROM events WHERE branch = ? AND undone = 0 ORDER BY id DESC LIMIT 1`
      ).get(branch) as EventRow | undefined;
      if (!event) { throw new Error('No events to undo on the current branch'); }
      const structuralTypes: EventType[] = ['branch_create', 'branch_switch', 'undo', 'snapshot'];
      if (structuralTypes.includes(event.type as EventType)) {
        throw new Error(
          `Cannot undo '${event.type}' events — they are structural. ` +
          `Only creative operations (digest, seed, soup) can be undone.`
        );
      }
      this.db.prepare('UPDATE events SET undone = 1 WHERE id = ?').run(event.id);
      const prevEvent = this.db.prepare(
        `SELECT id FROM events WHERE branch = ? AND undone = 0 ORDER BY id DESC LIMIT 1`
      ).get(branch) as { id: number } | undefined;
      this.db.prepare('UPDATE branches SET event_id = ? WHERE name = ?').run(prevEvent?.id ?? 0, branch);
      this.append('undo', { undoneEventId: event.id, undoneType: event.type }, branch);
      return { activeBranch: branch, lastEvent: event };
    }).immediate();
    const remaining = this.getEventCount(activeBranch);
    return {
      undoneEvent: rowToEvent(lastEvent),
      remainingEvents: remaining,
      needsSnapshot: true, // Caller should re-snapshot after undo
    };
  }
  registerAsset(info: { hash: string; filename: string; type: string; size: number; metadata?: Record<string, unknown>; }): void {
    this.db.prepare(
      `INSERT OR IGNORE INTO assets (hash, filename, type, size, first_seen, metadata)
       VALUES (?, ?, ?, ?, ?, ?)`
    ).run(
      info.hash,
      info.filename,
      info.type,
      info.size,
      new Date().toISOString(),
      JSON.stringify(info.metadata ?? {}),
    );
  }
  getAsset(hash: string): { hash: string; filename: string; type: string; size: number; metadata: Record<string, unknown> } | null {
    const row = this.db.prepare('SELECT * FROM assets WHERE hash = ?') .get(hash) as AssetRow | undefined;
    if (!row) return null;
    return { hash: row.hash, filename: row.filename, type: row.type, size: row.size, metadata: JSON.parse(row.metadata), };
  }
  listAssets(typeFilter?: string): Array<{ hash: string; filename: string; type: string; size: number }> {
    if (typeFilter) {
      return this.db.prepare('SELECT hash, filename, type, size FROM assets WHERE type = ?') .all(typeFilter) as Array<{ hash: string; filename: string; type: string; size: number }>;
    }
    return this.db.prepare('SELECT hash, filename, type, size FROM assets') .all() as Array<{ hash: string; filename: string; type: string; size: number }>;
  }
  getStats(): {
    totalEvents: number;
    activeEvents: number;
    undoneEvents: number;
    eventTypes: Record<string, number>;
    branchCount: number;
    snapshotCount: number;
    assetCount: number;
    oldestEvent: string | null;
    newestEvent: string | null;
    dbSizeBytes: number;
  } {
    const total = (this.db.prepare('SELECT COUNT(*) as c FROM events').get() as { c: number }).c;
    const active = (this.db.prepare('SELECT COUNT(*) as c FROM events WHERE undone = 0').get() as { c: number }).c;
    const undone = total - active;
    const branches = (this.db.prepare('SELECT COUNT(*) as c FROM branches').get() as { c: number }).c;
    const snapshots = (this.db.prepare('SELECT COUNT(*) as c FROM snapshots').get() as { c: number }).c;
    const assets = (this.db.prepare('SELECT COUNT(*) as c FROM assets').get() as { c: number }).c;
    const typeRows = this.db.prepare('SELECT type, COUNT(*) as c FROM events WHERE undone = 0 GROUP BY type ORDER BY c DESC').all() as Array<{ type: string; c: number }>;
    const eventTypes: Record<string, number> = {};
    for (const row of typeRows) { eventTypes[row.type] = row.c; }
    const timeRange = this.db.prepare('SELECT MIN(timestamp) as oldest, MAX(timestamp) as newest FROM events WHERE undone = 0').get() as { oldest: string | null; newest: string | null };
    let dbSizeBytes = 0;
    try {
      const stat = statSync(this.dbPath);
      dbSizeBytes = stat.size;
    } catch {
      // DB not yet written
    }
    return {
      totalEvents: total,
      activeEvents: active,
      undoneEvents: undone,
      eventTypes,
      branchCount: branches,
      snapshotCount: snapshots,
      assetCount: assets,
      oldestEvent: timeRange.oldest,
      newestEvent: timeRange.newest,
      dbSizeBytes,
    };
  }
  static readonly RETENTION_DAYS: Readonly<Partial<Record<EventType, number>>> = { config_change: 30, run_record: 180, };
  static readonly VACUUM_THRESHOLD_BYTES = 50 * 1024 * 1024;
  applyRetention(now: Date = new Date()): { deletedByType: Record<string, number>; deleted: number; vacuumed: boolean; bytesBefore: number; bytesAfter: number; } {
    this.init();
    const bytesBefore = this.fileSizeBytes();
    const deletedByType: Record<string, number> = {};
    let deleted = 0;
    for (const [type, days] of Object.entries(EventStore.RETENTION_DAYS)) {
      if (days === undefined) continue;
      const cutoff = new Date(now.getTime() - days * 24 * 60 * 60 * 1000).toISOString();
      const result = this.db .prepare('DELETE FROM events WHERE type = ? AND timestamp < ? AND undone = 0') .run(type, cutoff);
      const n = Number(result.changes ?? 0);
      if (n > 0) {
        deletedByType[type] = n;
        deleted += n;
      }
    }
    let vacuumed = false;
    const midSize = this.fileSizeBytes();
    if (midSize > EventStore.VACUUM_THRESHOLD_BYTES) {
      this.db.exec('VACUUM');
      vacuumed = true;
    }
    return { deletedByType, deleted, vacuumed, bytesBefore, bytesAfter: this.fileSizeBytes(), };
  }
  estimateRetention(now: Date = new Date()): { deleteByType: Record<string, number>; deleteCount: number; wouldVacuum: boolean; dbSizeBytes: number; } {
    this.init();
    const deleteByType: Record<string, number> = {};
    let deleteCount = 0;
    for (const [type, days] of Object.entries(EventStore.RETENTION_DAYS)) {
      if (days === undefined) continue;
      const cutoff = new Date(now.getTime() - days * 24 * 60 * 60 * 1000).toISOString();
      const row = this.db .prepare('SELECT COUNT(*) as c FROM events WHERE type = ? AND timestamp < ? AND undone = 0',) .get(type, cutoff) as { c: number };
      if (row.c > 0) {
        deleteByType[type] = row.c;
        deleteCount += row.c;
      }
    }
    const dbSizeBytes = this.fileSizeBytes();
    return { deleteByType, deleteCount, wouldVacuum: dbSizeBytes > EventStore.VACUUM_THRESHOLD_BYTES, dbSizeBytes, };
  }
  private fileSizeBytes(): number {
    try {
      return statSync(this.dbPath).size;
    } catch { return 0; }
  }
  close(): void {
    if (this.db.open) {
      this.db.pragma('wal_checkpoint(TRUNCATE)');
      this.db.close();
    }
  }
  getDbPath(): string { return this.dbPath; }
  getObjectsDir(): string { return join(this.dataDir, 'objects'); }
  private getLatestEvent(branch?: string): CompostEvent | null {
    const row = branch
      ? (this.db.prepare(`SELECT * FROM events WHERE branch = ? AND undone = 0 ORDER BY id DESC LIMIT 1`).get(branch) as EventRow | undefined)
      : (this.db.prepare(`SELECT * FROM events WHERE undone = 0 ORDER BY id DESC LIMIT 1`).get() as EventRow | undefined);
    return row ? rowToEvent(row) : null;
  }
  private validateBranchName(name: string): void {
    const validPattern = /^[a-zA-Z0-9_-]+(\/[a-zA-Z0-9_-]+)*$/;
    if (!name || name.length > 255) { throw new Error('Branch name must be between 1 and 255 characters'); }
    if (!validPattern.test(name)) { throw new Error( 'Branch name can only contain alphanumeric characters, hyphens, underscores, and forward slashes' ); }
    const dangerousPatterns = ["'", '"', ';', '--', '/*', '*/', 'xp_'];
    for (const pattern of dangerousPatterns) {
      if (name.includes(pattern)) {
        throw new Error(`Branch name contains dangerous pattern: ${pattern}`);
      }
    }
    // Note: no keyword blocklist needed — branch names are used only in parameterized
    // queries (never string-interpolated into SQL), so SQL keywords in names are harmless.
  }
}
interface EventRow { id: number; type: string; payload: string; timestamp: string; branch: string; payload_hash: string; undone: number; }
interface SnapshotRow { id: number; after_event_id: number; timestamp: string; state: string; branch: string; }
interface BranchRow { name: string; event_id: number; created_at: string; is_active: number; description: string | null; }
interface AssetRow { hash: string; filename: string; type: string; size: number; first_seen: string; metadata: string; }
function rowToEvent(row: EventRow): CompostEvent {
  return { id: row.id, type: row.type as EventType, payload: JSON.parse(row.payload), timestamp: row.timestamp, branch: row.branch, payloadHash: row.payload_hash, };
}
function describeEvent(event: CompostEvent): string {
  const p = event.payload;
  switch (event.type) {
    case 'heap_add':
      return `Added ${(p.files as string[])?.length ?? '?'} file(s) to heap (${formatBytes(p.totalBytes as number ?? 0)})`;
    case 'digest_start':
      return 'Digestion pipeline started';
    case 'digest_end':
      return `Digestion complete: ${(p.filesProcessed as number)} files → ${(p.seedsPromoted as number)} seeds in ${formatDuration(p.durationMs as number)}`;
    case 'seed_promote':
      return `Seed promoted: "${truncateWithEllipsis(p.content as string ?? '', 50)}" (score: ${(p.score as number ?? 0).toFixed(2)})`;
    case 'seed_prune':
      return `Pruned ${(p.count as number)} unused seeds (older than ${p.retentionDays} days)`;
    case 'soup_start':
      return 'Evolutionary soup started';
    case 'soup_stop':
      return `Soup stopped after ${(p.totalCycles as number)} cycles (${p.totalSeedsPromoted} seeds promoted)`;
    case 'soup_cycle':
      return `Soup cycle #${p.cycle}: offspring score ${(p.score as number ?? 0).toFixed(2)} ${p.promoted ? '→ promoted!' : ''}`;
    case 'seed_use':
      return `Seed used by ${(p.functionName as string)} (use #${p.useCount})`;
    case 'branch_create':
      return `Branch "${p.branchName}" created from event #${p.fromEventId}`;
    case 'branch_switch':
      return `Switched from "${p.from}" to "${p.to}"`;
    case 'snapshot':
      return `State snapshot saved (${p.seedCount} seeds, ${p.heapSize} bytes in heap)`;
    case 'undo':
      return `Undid ${(p.undoneType as string)} event #${p.undoneEventId}`;
    case 'config_change':
      return `Config changed: ${(p.field as string)} = ${JSON.stringify(p.newValue)}`;
    case 'entropy_harvest':
      return `Entropy harvested: quality=${entropyQualityLabel(String(p.quality))}, source=${p.source}, phrase="${p.phrase}"`;
    case 'entropy_fallback':
      return `Entropy fallback triggered: quality=${entropyQualityLabel(String(p.quality))}, source=${p.source}`;
    default:
      return `${event.type}: ${truncateWithEllipsis(JSON.stringify(p), 80)}`;
  }
}
function sha256(input: string): string { return createHash('sha256').update(input).digest('hex'); }
function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}
function formatDuration(ms: number): string {
  if (ms < 1000) return `${ms}ms`;
  if (ms < 60000) return `${(ms / 1000).toFixed(1)}s`;
  return `${(ms / 60000).toFixed(1)}min`;
}
