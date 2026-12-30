import type { PodOrder, PodOrderEvent, PodOrderStatus, PodRailId, OrderLedger } from './PodSandbox.js';
export const KILN_D1_SCHEMA_SQL = `
CREATE TABLE IF NOT EXISTS kiln_orders (
  order_id TEXT PRIMARY KEY,
  rail TEXT NOT NULL,
  provider_id TEXT,
  skus_json TEXT NOT NULL,
  status TEXT NOT NULL,
  total_cents INTEGER NOT NULL,
  shipping_cents INTEGER NOT NULL,
  margin_approved INTEGER NOT NULL,
  sandbox INTEGER NOT NULL DEFAULT 0,
  lookup_token TEXT,
  tracking_code TEXT,
  carrier TEXT,
  events_json TEXT NOT NULL,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_kiln_orders_status ON kiln_orders(status);
CREATE INDEX IF NOT EXISTS idx_kiln_orders_rail ON kiln_orders(rail);
CREATE TABLE IF NOT EXISTS kiln_seen_webhook_events (
  event_id TEXT NOT NULL,
  rail TEXT NOT NULL DEFAULT '',
  order_id TEXT,
  seen_at TEXT NOT NULL,
  PRIMARY KEY (rail, event_id)
);
`.trim();
export const LEDGER_LOCK_TARGET = Symbol.for('sinter.kiln.ledgerLockTarget');
export const SQLITE_TX_RUNNER = Symbol.for('sinter.kiln.sqliteTxRunner');
export const LEDGER_RESTORE_ORDER = Symbol.for('sinter.kiln.restoreOrder');
export const ORDER_ROW_VERSION = Symbol.for('sinter.kiln.orderRowVersion');
export interface SqliteStatementLike {
  run(...params: unknown[]): unknown;
  get(...params: unknown[]): Record<string, unknown> | undefined;
  all(...params: unknown[]): Array<Record<string, unknown>>;
}
export interface SqliteDbLike { exec(sql: string): unknown; prepare(sql: string): SqliteStatementLike; }
export interface D1PreparedStatementLike {
  bind(...values: unknown[]): D1PreparedStatementLike;
  first<T = Record<string, unknown>>(): Promise<T | null>;
  run(): Promise<unknown>;
  all<T = Record<string, unknown>>(): Promise<{ results?: T[] }>;
}
export interface D1DatabaseLike {
  prepare(sql: string): D1PreparedStatementLike;
  batch?(statements: D1PreparedStatementLike[]): Promise<unknown[]>;
}
export interface AsyncOrderLedger {
  create(order: PodOrder): Promise<PodOrder>;
  get(orderId: string): Promise<PodOrder | undefined>;
  update(orderId: string, patch: Partial<PodOrder>, event?: PodOrderEvent, expectedStatuses?: readonly PodOrderStatus[]): Promise<PodOrder | undefined>;
  list(): Promise<PodOrder[]>;
  hasSeenEvent(eventId: string, rail?: string): Promise<boolean>;
  markEventSeen(eventId: string, orderId?: string, rail?: string): Promise<void>;
}
export interface OrderLedgerOptions { sandbox?: boolean; }
function nextTimestamp(prev: string | undefined): string {
  const now = new Date().toISOString();
  if (!prev || now > prev) return now;
  const parsed = Date.parse(prev);
  return Number.isFinite(parsed) ? new Date(parsed + 1).toISOString() : `${prev}#`;
}
function runChanges(result: unknown): number | undefined {
  if (!result || typeof result !== 'object') return undefined;
  const r = result as { changes?: unknown; meta?: { changes?: unknown } };
  if (typeof r.changes === 'number') return r.changes;
  if (r.meta && typeof r.meta.changes === 'number') return r.meta.changes;
  return undefined;
}
function rowToOrder(row: Record<string, unknown>): PodOrder {
  const skus = JSON.parse(String(row.skus_json ?? '[]')) as string[];
  const events = JSON.parse(String(row.events_json ?? '[]')) as PodOrderEvent[];
  const order: PodOrder = {
    orderId: String(row.order_id),
    rail: String(row.rail) as PodRailId,
    ...(typeof row.provider_id === 'string' && row.provider_id ? { providerId: row.provider_id } : {}),
    skus,
    status: String(row.status) as PodOrderStatus,
    totalCents: Number(row.total_cents),
    shippingCents: Number(row.shipping_cents),
    marginApproved: Number(row.margin_approved) === 1,
    sandbox: Boolean(typeof row.sandbox === 'boolean' ? row.sandbox : Number(row.sandbox)),
    ...(typeof row.lookup_token === 'string' && row.lookup_token ? { lookupToken: row.lookup_token } : {}),
    ...(typeof row.tracking_code === 'string' && row.tracking_code ? { trackingCode: row.tracking_code } : {}),
    ...(typeof row.carrier === 'string' && row.carrier ? { carrier: row.carrier } : {}),
    events,
  };
  Object.defineProperty(order, ORDER_ROW_VERSION, { value: String(row.updated_at ?? ''), enumerable: false, configurable: true });
  return order;
}
const KILN_CREATE_SEEN_SQL = `CREATE TABLE IF NOT EXISTS kiln_seen_webhook_events (
  event_id TEXT NOT NULL,
  rail TEXT NOT NULL DEFAULT '',
  order_id TEXT,
  seen_at TEXT NOT NULL,
  PRIMARY KEY (rail, event_id)
)`;
function copySeenFromTableIntoSql(targetTable: string, sourceTable: string, cols: Array<Record<string, unknown>>): string {
  const hasRail = cols.some(col => col.name === 'rail');
  const railExpr = hasRail ? "COALESCE(rail, '')" : "''";
  return `INSERT OR IGNORE INTO ${targetTable} (event_id, rail, order_id, seen_at)
   SELECT event_id, ${railExpr}, order_id, seen_at
   FROM ${sourceTable}`;
}
function copySeenFromTableSql(tableName: string, cols: Array<Record<string, unknown>>): string {
  return copySeenFromTableIntoSql('kiln_seen_webhook_events', tableName, cols);
}
function buildSeenMigrationStatements(
  mainCols: Array<Record<string, unknown>>,
  legacyCols: Array<Record<string, unknown>>,
  legacyMainCols: Array<Record<string, unknown>> = [],
  nextCols: Array<Record<string, unknown>> = [],
): string[] {
  const needsMain = needsSeenEventsMigration(mainCols);
  const hasLegacy = legacyCols.length > 0;
  const hasLegacyMain = legacyMainCols.length > 0;
  const hasNext = nextCols.length > 0;
  if (!needsMain && !hasLegacy && !hasLegacyMain && !hasNext) return [];
  const nextTable = 'kiln_seen_webhook_events_next';
  if (needsMain && (hasLegacyMain || hasNext)) {
    const nextSql = KILN_CREATE_SEEN_SQL.replace('kiln_seen_webhook_events', nextTable);
    const stmts: string[] = [];
    if (hasNext && needsSeenEventsMigration(nextCols)) stmts.push(`DROP TABLE IF EXISTS ${nextTable}`);
    stmts.push(nextSql);
    if (hasLegacyMain) stmts.push(copySeenFromTableIntoSql(nextTable, 'kiln_seen_webhook_events_legacy_main', legacyMainCols));
    if (hasLegacy) {
      stmts.push(
        copySeenFromTableIntoSql(nextTable, 'kiln_seen_webhook_events_legacy', legacyCols),
        'DROP TABLE IF EXISTS kiln_seen_webhook_events_legacy',
      );
    }
    if (hasLegacyMain) stmts.push('DROP TABLE IF EXISTS kiln_seen_webhook_events_legacy_main');
    stmts.push(
      'ALTER TABLE kiln_seen_webhook_events RENAME TO kiln_seen_webhook_events_legacy_main',
      KILN_CREATE_SEEN_SQL,
      copySeenFromTableSql(nextTable, [{ name: 'rail', pk: 1 }, { name: 'event_id', pk: 2 }]),
      copySeenFromTableSql('kiln_seen_webhook_events_legacy_main', mainCols),
      `DROP TABLE IF EXISTS ${nextTable}`,
      'DROP TABLE IF EXISTS kiln_seen_webhook_events_legacy_main',
    );
    return stmts;
  }
  if (needsMain && hasLegacy) {
    return [
      'ALTER TABLE kiln_seen_webhook_events RENAME TO kiln_seen_webhook_events_legacy_main',
      KILN_CREATE_SEEN_SQL,
      copySeenFromTableSql('kiln_seen_webhook_events_legacy', legacyCols),
      copySeenFromTableSql('kiln_seen_webhook_events_legacy_main', mainCols),
      'DROP TABLE IF EXISTS kiln_seen_webhook_events_legacy',
      'DROP TABLE IF EXISTS kiln_seen_webhook_events_legacy_main',
    ];
  }
  if (needsMain) {
    return [
      KILN_MIGRATE_SEEN_STMTS[0],
      KILN_CREATE_SEEN_SQL,
      copySeenFromTableSql('kiln_seen_webhook_events_legacy', mainCols),
      'DROP TABLE IF EXISTS kiln_seen_webhook_events_legacy',
    ];
  }
  const drainStmts: string[] = [KILN_CREATE_SEEN_SQL];
  if (hasNext) drainStmts.push(copySeenFromTableSql(nextTable, nextCols));
  if (hasLegacy) drainStmts.push(copySeenFromTableSql('kiln_seen_webhook_events_legacy', legacyCols));
  if (hasLegacyMain) drainStmts.push(copySeenFromTableSql('kiln_seen_webhook_events_legacy_main', legacyMainCols));
  if (hasNext) drainStmts.push(`DROP TABLE IF EXISTS ${nextTable}`);
  if (hasLegacy) drainStmts.push('DROP TABLE IF EXISTS kiln_seen_webhook_events_legacy');
  if (hasLegacyMain) drainStmts.push('DROP TABLE IF EXISTS kiln_seen_webhook_events_legacy_main');
  return drainStmts;
}
const KILN_MIGRATE_SEEN_STMTS = [
  'ALTER TABLE kiln_seen_webhook_events RENAME TO kiln_seen_webhook_events_legacy',
  KILN_CREATE_SEEN_SQL,
  copySeenFromTableSql('kiln_seen_webhook_events_legacy', []),
  'DROP TABLE IF EXISTS kiln_seen_webhook_events_legacy',
] as const;
const d1MigrationLocks = new WeakMap<object, Promise<void>>();
async function withD1MigrationLock(d1: object, fn: () => Promise<void>): Promise<void> {
  const prev = d1MigrationLocks.get(d1) ?? Promise.resolve();
  let release!: () => void;
  const gate = new Promise<void>(resolve => { release = resolve; });
  const tail = prev.then(() => gate, () => gate);
  d1MigrationLocks.set(d1, tail);
  await prev.catch(() => undefined);
  try {
    await fn();
  } finally {
    release();
    if (d1MigrationLocks.get(d1) === tail) d1MigrationLocks.delete(d1);
  }
}
const KILN_SCHEMA_STATEMENTS = KILN_D1_SCHEMA_SQL.split(';').map(s => s.trim()).filter(Boolean);
function needsSeenEventsMigration(cols: Array<Record<string, unknown>>): boolean {
  if (cols.length === 0) return false;
  const hasRail = cols.some(col => col.name === 'rail');
  const pkCols = cols.filter(col => Number(col.pk) > 0).length;
  return !hasRail || pkCols < 2;
}
function isMissingRailError(err: unknown): boolean {
  const msg = err instanceof Error ? err.message : String(err);
  return /no such column:\s*rail|table kiln_seen_webhook_events has no column named rail|no such table:\s*kiln_seen_webhook_events\b/i.test(msg);
}
export function createSqliteOrderLedger(db: SqliteDbLike, options?: OrderLedgerOptions): OrderLedger {
  const defaultSandbox = options?.sandbox ?? false;
  db.exec(KILN_D1_SCHEMA_SQL);
  const cols = db.prepare('PRAGMA table_info(kiln_seen_webhook_events)').all();
  const legacyCols = db.prepare('PRAGMA table_info(kiln_seen_webhook_events_legacy)').all();
  const legacyMainCols = db.prepare('PRAGMA table_info(kiln_seen_webhook_events_legacy_main)').all();
  const nextCols = db.prepare('PRAGMA table_info(kiln_seen_webhook_events_next)').all();
  const migStmts = buildSeenMigrationStatements(cols, legacyCols, legacyMainCols, nextCols);
  if (migStmts.length > 0) {
    db.exec('SAVEPOINT kiln_schema_mig');
    try {
      for (const sql of migStmts) db.exec(sql);
      db.exec('RELEASE SAVEPOINT kiln_schema_mig');
    } catch (err) {
      db.exec('ROLLBACK TO SAVEPOINT kiln_schema_mig');
      db.exec('RELEASE SAVEPOINT kiln_schema_mig');
      throw err;
    }
  }
  const insertStmt = db.prepare(`
    INSERT INTO kiln_orders (
      order_id, rail, provider_id, skus_json, status, total_cents, shipping_cents,
      margin_approved, sandbox, lookup_token, tracking_code, carrier, events_json, created_at, updated_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `);
  const selectOneStmt = db.prepare('SELECT * FROM kiln_orders WHERE order_id = ?');
  const selectAllStmt = db.prepare('SELECT * FROM kiln_orders ORDER BY created_at ASC, order_id ASC');
  const updateStmt = db.prepare(`
    UPDATE kiln_orders
    SET rail = ?, provider_id = ?, skus_json = ?, status = ?, total_cents = ?, shipping_cents = ?,
        margin_approved = ?, sandbox = ?, lookup_token = ?, tracking_code = ?, carrier = ?, events_json = ?, updated_at = ?
    WHERE order_id = ? AND updated_at = ?
  `);
  const restoreStmt = db.prepare(`
    UPDATE kiln_orders
    SET rail = ?, provider_id = ?, skus_json = ?, status = ?, total_cents = ?, shipping_cents = ?,
        margin_approved = ?, sandbox = ?, lookup_token = ?, tracking_code = ?, carrier = ?, events_json = ?, updated_at = ?
    WHERE order_id = ?
  `);
  const restoreCasStmt = db.prepare(`
    UPDATE kiln_orders
    SET rail = ?, provider_id = ?, skus_json = ?, status = ?, total_cents = ?, shipping_cents = ?,
        margin_approved = ?, sandbox = ?, lookup_token = ?, tracking_code = ?, carrier = ?, events_json = ?, updated_at = ?
    WHERE order_id = ? AND updated_at = ?
  `);
  const seenGetAnyStmt = db.prepare('SELECT 1 AS found FROM kiln_seen_webhook_events WHERE event_id = ? LIMIT 1');
  const seenGetRailStmt = db.prepare("SELECT 1 AS found FROM kiln_seen_webhook_events WHERE event_id = ? AND (rail = ? OR rail = '') LIMIT 1");
  const seenPutStmt = db.prepare('INSERT OR IGNORE INTO kiln_seen_webhook_events (event_id, rail, order_id, seen_at) VALUES (?, ?, ?, ?)');
  const ledger: OrderLedger = {
    create(order) {
      const now = new Date().toISOString();
      const isSandbox = typeof order.sandbox === 'boolean' ? order.sandbox : defaultSandbox;
      insertStmt.run(
        order.orderId,
        order.rail,
        order.providerId ?? null,
        JSON.stringify(order.skus),
        order.status,
        order.totalCents,
        order.shippingCents,
        order.marginApproved ? 1 : 0,
        isSandbox ? 1 : 0,
        order.lookupToken ?? null,
        order.trackingCode ?? null,
        order.carrier ?? null,
        JSON.stringify(order.events),
        now,
        now,
      );
      return this.get(order.orderId)!;
    },
    get(orderId) {
      const row = selectOneStmt.get(orderId);
      return row ? rowToOrder(row) : undefined;
    },
    update(orderId, patch, event, expectedStatuses) {
      for (let attempt = 0; attempt < 3; attempt += 1) {
        const row = selectOneStmt.get(orderId);
        if (!row) return undefined;
        const found = rowToOrder(row);
        if (expectedStatuses && !expectedStatuses.includes(found.status)) {
          throw new Error(`invalid_transition:${found.status}->${patch.status ?? found.status}`);
        }
        const prevUpdatedAt = String(row.updated_at ?? '');
        const targetUpdatedAt = nextTimestamp(prevUpdatedAt);
        const next: PodOrder = { ...found, ...patch, skus: patch.skus ? [...patch.skus] : [...found.skus], events: event ? [...found.events, { ...event }] : [...found.events], };
        const res = updateStmt.run(
          next.rail,
          next.providerId ?? null,
          JSON.stringify(next.skus),
          next.status,
          next.totalCents,
          next.shippingCents,
          next.marginApproved ? 1 : 0,
          next.sandbox ? 1 : 0,
          next.lookupToken ?? null,
          next.trackingCode ?? null,
          next.carrier ?? null,
          JSON.stringify(next.events),
          targetUpdatedAt,
          orderId,
          prevUpdatedAt,
        );
        const changes = runChanges(res);
        if (changes !== undefined) {
          if (changes > 0) {
            return rowToOrder({
              order_id: next.orderId,
              rail: next.rail,
              provider_id: next.providerId ?? null,
              skus_json: JSON.stringify(next.skus),
              status: next.status,
              total_cents: next.totalCents,
              shipping_cents: next.shippingCents,
              margin_approved: next.marginApproved ? 1 : 0,
              sandbox: next.sandbox ? 1 : 0,
              lookup_token: next.lookupToken ?? null,
              tracking_code: next.trackingCode ?? null,
              carrier: next.carrier ?? null,
              events_json: JSON.stringify(next.events),
              created_at: row.created_at,
              updated_at: targetUpdatedAt,
            });
          }
          continue;
        }
        const afterRow = selectOneStmt.get(orderId);
        if (afterRow && String(afterRow.updated_at ?? '') === targetUpdatedAt) {
          return rowToOrder(afterRow);
        }
      }
      throw new Error(`order_update_conflict:${orderId}`);
    },
    list() { return selectAllStmt.all().map(rowToOrder); },
    hasSeenEvent(eventId, rail) {
      return rail === undefined
        ? seenGetAnyStmt.get(eventId) !== undefined
        : seenGetRailStmt.get(eventId, rail) !== undefined;
    },
    markEventSeen(eventId, orderId, rail) {
      seenPutStmt.run(eventId, rail ?? '', orderId ?? null, new Date().toISOString());
    },
  };
  Object.defineProperties(ledger, {
    [LEDGER_LOCK_TARGET]: { value: db, enumerable: false },
    [SQLITE_TX_RUNNER]: {
      enumerable: false,
      value: <T extends { ok: boolean }>(fn: () => T): T => {
        const sp = 'kiln_wh_tx';
        db.exec(`SAVEPOINT ${sp}`);
        try {
          const out = fn();
          if (!out.ok) db.exec(`ROLLBACK TO SAVEPOINT ${sp}`);
          db.exec(`RELEASE SAVEPOINT ${sp}`);
          return out;
        } catch (err) {
          db.exec(`ROLLBACK TO SAVEPOINT ${sp}`);
          db.exec(`RELEASE SAVEPOINT ${sp}`);
          throw err;
        }
      },
    },
    [LEDGER_RESTORE_ORDER]: {
      enumerable: false,
      value: (prior: PodOrder, expectedUpdatedAt?: string) => {
        const row = selectOneStmt.get(prior.orderId);
        const ts = nextTimestamp(row ? String(row.updated_at ?? '') : undefined);
        const args = [
          prior.rail,
          prior.providerId ?? null,
          JSON.stringify(prior.skus),
          prior.status,
          prior.totalCents,
          prior.shippingCents,
          prior.marginApproved ? 1 : 0,
          prior.sandbox ? 1 : 0,
          prior.lookupToken ?? null,
          prior.trackingCode ?? null,
          prior.carrier ?? null,
          JSON.stringify(prior.events),
          ts,
          prior.orderId,
        ];
        if (expectedUpdatedAt !== undefined) {
          restoreCasStmt.run(...args, expectedUpdatedAt);
        } else {
          restoreStmt.run(...args);
        }
      },
    },
  });
  return ledger;
}
export function createAsyncD1OrderLedger(d1: D1DatabaseLike, options?: OrderLedgerOptions): AsyncOrderLedger {
  const defaultSandbox = options?.sandbox ?? false;
  let schemaPromise: Promise<void> | null = null;
  const runSeenMigration = async (): Promise<void> => {
    await withD1MigrationLock(d1, async () => {
      const getCols = async (table: string): Promise<Array<Record<string, unknown>>> =>
        (await d1.prepare(`PRAGMA table_info(${table})`).all()).results ?? [];
      if (typeof d1.batch === 'function') {
        const needsMigAssertSql =
          "SELECT CASE WHEN (SELECT COUNT(*) FROM pragma_table_info('kiln_seen_webhook_events') WHERE name = 'rail') > 0 AND (SELECT COUNT(*) FROM pragma_table_info('kiln_seen_webhook_events') WHERE pk > 0) >= 2 THEN ABS(-9223372036854775808) ELSE 1 END";
        let lastErr: unknown;
        for (let pass = 0; pass < 4; pass += 1) {
          const [mainCols, legacyCols, legacyMainCols, nextCols] = await Promise.all([
            getCols('kiln_seen_webhook_events'),
            getCols('kiln_seen_webhook_events_legacy'),
            getCols('kiln_seen_webhook_events_legacy_main'),
            getCols('kiln_seen_webhook_events_next'),
          ]);
          const stmts = buildSeenMigrationStatements(mainCols, legacyCols, legacyMainCols, nextCols);
          if (stmts.length === 0) return;
          const preChecks: string[] = [];
          if (needsSeenEventsMigration(mainCols)) preChecks.push(needsMigAssertSql);
          const droppedEarlier = new Set<string>();
          const producedEarlier = new Set<string>();
          for (const sql of stmts) {
            const dropM = /^DROP TABLE IF EXISTS (\w+)$/i.exec(sql);
            if (dropM) {
              droppedEarlier.add(dropM[1]!);
              continue;
            }
            const renM = /^ALTER TABLE kiln_seen_webhook_events RENAME TO (\w+)$/i.exec(sql);
            if (renM) {
              const target = renM[1]!;
              if (!droppedEarlier.has(target)) {
                preChecks.push(
                  `SELECT CASE WHEN (SELECT COUNT(*) FROM pragma_table_info('${target}')) > 0 THEN ABS(-9223372036854775808) ELSE 1 END`,
                );
              }
              producedEarlier.add(target);
              continue;
            }
            const createM = /^CREATE TABLE IF NOT EXISTS (\w+)/i.exec(sql);
            if (createM) {
              producedEarlier.add(createM[1]!);
              continue;
            }
            const insM = /^INSERT OR IGNORE INTO \w+[\s\S]*FROM (\w+)$/i.exec(sql);
            if (insM) {
              const src = insM[1]!;
              if (!producedEarlier.has(src)) {
                preChecks.push(
                  `SELECT CASE WHEN (SELECT COUNT(*) FROM pragma_table_info('${src}')) = 0 THEN ABS(-9223372036854775808) ELSE 1 END`,
                );
              }
            }
          }
          const batchStmts = [...preChecks, ...stmts];
          try {
            await d1.batch(batchStmts.map(sql => d1.prepare(sql)));
            return;
          } catch (err) {
            lastErr = err;
            const msg = err instanceof Error ? err.message : String(err);
            if (/integer overflow|no such table|already another table|already exists/i.test(msg)) continue;
            throw err;
          }
        }
        const [mainCols, legacyCols, legacyMainCols, nextCols] = await Promise.all([
          getCols('kiln_seen_webhook_events'),
          getCols('kiln_seen_webhook_events_legacy'),
          getCols('kiln_seen_webhook_events_legacy_main'),
          getCols('kiln_seen_webhook_events_next'),
        ]);
        if (buildSeenMigrationStatements(mainCols, legacyCols, legacyMainCols, nextCols).length > 0) {
          throw lastErr ?? new Error('D1_SEEN_MIGRATION_INCOMPLETE');
        }
        return;
      }
      let lastNonBatchErr: unknown;
      for (let pass = 0; pass < 4; pass += 1) {
        const [mainCols, legacyCols, legacyMainCols, nextCols] = await Promise.all([
          getCols('kiln_seen_webhook_events'),
          getCols('kiln_seen_webhook_events_legacy'),
          getCols('kiln_seen_webhook_events_legacy_main'),
          getCols('kiln_seen_webhook_events_next'),
        ]);
        const stmts = buildSeenMigrationStatements(mainCols, legacyCols, legacyMainCols, nextCols);
        if (stmts.length === 0) return;
        let restartPass = false;
        for (const sql of stmts) {
          const insertMatch = /^INSERT OR IGNORE INTO (\w+)[\s\S]*FROM (\w+)$/i.exec(sql);
          if (insertMatch) {
            const [, dstTable, srcTable] = insertMatch;
            const liveSrcCols = await getCols(srcTable);
            if (liveSrcCols.length > 0) {
              try {
                await d1.prepare(copySeenFromTableIntoSql(dstTable, srcTable, liveSrcCols)).run();
              } catch (err) {
                lastNonBatchErr = err;
                const msg = err instanceof Error ? err.message : String(err);
                if (/no such table/i.test(msg)) {
                  restartPass = true;
                  break;
                }
                throw err;
              }
            }
            continue;
          }
          const dropMatch = /^DROP TABLE IF EXISTS (kiln_seen_webhook_events_(?:legacy_main|legacy|next))$/i.exec(sql);
          if (dropMatch) {
            const stagingTable = dropMatch[1];
            const liveSrcCols = await getCols(stagingTable);
            if (liveSrcCols.length > 0) {
              const liveMainCols = await getCols('kiln_seen_webhook_events');
              const liveNextCols = await getCols('kiln_seen_webhook_events_next');
              const validDest = liveMainCols.length > 0 && !needsSeenEventsMigration(liveMainCols)
                ? 'kiln_seen_webhook_events'
                : (liveNextCols.length > 0 && !needsSeenEventsMigration(liveNextCols) ? 'kiln_seen_webhook_events_next' : null);
              if (!validDest) {
                restartPass = true;
                break;
              }
              if (validDest !== stagingTable) {
                try {
                  await d1.prepare(copySeenFromTableIntoSql(validDest, stagingTable, liveSrcCols)).run();
                } catch (err) {
                  lastNonBatchErr = err;
                  const msg = err instanceof Error ? err.message : String(err);
                  if (/no such table/i.test(msg)) {
                    restartPass = true;
                    break;
                  }
                  throw err;
                }
              }
            }
            await d1.prepare(sql).run();
            continue;
          }
          const renameMatch = /^ALTER TABLE kiln_seen_webhook_events RENAME TO (\w+)$/i.exec(sql);
          if (renameMatch) {
            const [liveMainCols, liveTargetCols] = await Promise.all([
              getCols('kiln_seen_webhook_events'),
              getCols(renameMatch[1]!),
            ]);
            if (!needsSeenEventsMigration(liveMainCols) || liveTargetCols.length > 0) {
              restartPass = true;
              break;
            }
          }
          try {
            await d1.prepare(sql).run();
          } catch (err) {
            lastNonBatchErr = err;
            const msg = err instanceof Error ? err.message : String(err);
            if (renameMatch && /already exists|already another table|no such table/i.test(msg)) {
              restartPass = true;
              break;
            }
            throw err;
          }
        }
        if (!restartPass) return;
      }
      const [mainCols, legacyCols, legacyMainCols, nextCols] = await Promise.all([
        getCols('kiln_seen_webhook_events'),
        getCols('kiln_seen_webhook_events_legacy'),
        getCols('kiln_seen_webhook_events_legacy_main'),
        getCols('kiln_seen_webhook_events_next'),
      ]);
      if (buildSeenMigrationStatements(mainCols, legacyCols, legacyMainCols, nextCols).length > 0) {
        throw lastNonBatchErr ?? new Error('D1_SEEN_MIGRATION_INCOMPLETE');
      }
    });
  };
  const ensureSchemaReady = async (): Promise<void> => {
    if (!schemaPromise) {
      schemaPromise = (async () => {
        for (const sql of KILN_SCHEMA_STATEMENTS) {
          try {
            await d1.prepare(sql).run();
          } catch (err) {
            const msg = err instanceof Error ? err.message : String(err);
            if (/already exists|unmocked|not supported/i.test(msg)) continue;
            throw err;
          }
        }
        try {
          await runSeenMigration();
        } catch (err) {
          const msg = err instanceof Error ? err.message : String(err);
          if (/unmocked|not supported/i.test(msg)) return;
          throw err;
        }
      })().catch((err) => {
        schemaPromise = null;
        throw err;
      });
    }
    return schemaPromise;
  };
  const ledger: AsyncOrderLedger = {
    async create(order) {
      await ensureSchemaReady();
      const now = new Date().toISOString();
      const isSandbox = typeof order.sandbox === 'boolean' ? order.sandbox : defaultSandbox;
      await d1.prepare(`
        INSERT INTO kiln_orders (
          order_id, rail, provider_id, skus_json, status, total_cents, shipping_cents,
          margin_approved, sandbox, lookup_token, tracking_code, carrier, events_json, created_at, updated_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      `).bind(
        order.orderId,
        order.rail,
        order.providerId ?? null,
        JSON.stringify(order.skus),
        order.status,
        order.totalCents,
        order.shippingCents,
        order.marginApproved ? 1 : 0,
        isSandbox ? 1 : 0,
        order.lookupToken ?? null,
        order.trackingCode ?? null,
        order.carrier ?? null,
        JSON.stringify(order.events),
        now,
        now,
      ).run();
      return (await this.get(order.orderId))!;
    },
    async get(orderId) {
      await ensureSchemaReady();
      const row = await d1.prepare('SELECT * FROM kiln_orders WHERE order_id = ?').bind(orderId).first();
      return row ? rowToOrder(row) : undefined;
    },
    async update(orderId, patch, event, expectedStatuses) {
      await ensureSchemaReady();
      for (let attempt = 0; attempt < 3; attempt += 1) {
        const row = await d1.prepare('SELECT * FROM kiln_orders WHERE order_id = ?').bind(orderId).first();
        if (!row) return undefined;
        const found = rowToOrder(row);
        if (expectedStatuses && !expectedStatuses.includes(found.status)) {
          throw new Error(`invalid_transition:${found.status}->${patch.status ?? found.status}`);
        }
        const prevUpdatedAt = String(row.updated_at ?? '');
        const targetUpdatedAt = nextTimestamp(prevUpdatedAt);
        const next: PodOrder = { ...found, ...patch, skus: patch.skus ? [...patch.skus] : [...found.skus], events: event ? [...found.events, { ...event }] : [...found.events], };
        const res = await d1.prepare(`
          UPDATE kiln_orders
          SET rail = ?, provider_id = ?, skus_json = ?, status = ?, total_cents = ?, shipping_cents = ?,
              margin_approved = ?, sandbox = ?, lookup_token = ?, tracking_code = ?, carrier = ?, events_json = ?, updated_at = ?
          WHERE order_id = ? AND updated_at = ?
        `).bind(
          next.rail,
          next.providerId ?? null,
          JSON.stringify(next.skus),
          next.status,
          next.totalCents,
          next.shippingCents,
          next.marginApproved ? 1 : 0,
          next.sandbox ? 1 : 0,
          next.lookupToken ?? null,
          next.trackingCode ?? null,
          next.carrier ?? null,
          JSON.stringify(next.events),
          targetUpdatedAt,
          orderId,
          prevUpdatedAt,
        ).run();
        const changes = runChanges(res);
        if (changes !== undefined) {
          if (changes > 0) {
            return rowToOrder({
              order_id: next.orderId,
              rail: next.rail,
              provider_id: next.providerId ?? null,
              skus_json: JSON.stringify(next.skus),
              status: next.status,
              total_cents: next.totalCents,
              shipping_cents: next.shippingCents,
              margin_approved: next.marginApproved ? 1 : 0,
              sandbox: next.sandbox ? 1 : 0,
              lookup_token: next.lookupToken ?? null,
              tracking_code: next.trackingCode ?? null,
              carrier: next.carrier ?? null,
              events_json: JSON.stringify(next.events),
              created_at: row.created_at,
              updated_at: targetUpdatedAt,
            });
          }
          continue;
        }
        const afterRow = await d1.prepare('SELECT * FROM kiln_orders WHERE order_id = ?').bind(orderId).first();
        if (afterRow && String(afterRow.updated_at ?? '') === targetUpdatedAt) {
          return rowToOrder(afterRow);
        }
      }
      throw new Error(`order_update_conflict:${orderId}`);
    },
    async list() {
      await ensureSchemaReady();
      const result = await d1.prepare('SELECT * FROM kiln_orders ORDER BY created_at ASC, order_id ASC').all();
      return (result.results ?? []).map(rowToOrder);
    },
    async hasSeenEvent(eventId, rail) {
      await ensureSchemaReady();
      const query = () => (rail === undefined
        ? d1.prepare('SELECT 1 AS found FROM kiln_seen_webhook_events WHERE event_id = ? LIMIT 1').bind(eventId).first()
        : d1.prepare("SELECT 1 AS found FROM kiln_seen_webhook_events WHERE event_id = ? AND (rail = ? OR rail = '') LIMIT 1").bind(eventId, rail).first());
      try {
        return (await query()) !== null;
      } catch (err) {
        if (!isMissingRailError(err)) throw err;
        await runSeenMigration();
        return (await query()) !== null;
      }
    },
    async markEventSeen(eventId, orderId, rail) {
      await ensureSchemaReady();
      const write = () => d1.prepare('INSERT OR IGNORE INTO kiln_seen_webhook_events (event_id, rail, order_id, seen_at) VALUES (?, ?, ?, ?)')
        .bind(eventId, rail ?? '', orderId ?? null, new Date().toISOString())
        .run();
      try {
        await write();
      } catch (err) {
        if (!isMissingRailError(err)) throw err;
        await runSeenMigration();
        await write();
      }
    },
  };
  Object.defineProperties(ledger, {
    [LEDGER_LOCK_TARGET]: { value: d1, enumerable: false },
    [LEDGER_RESTORE_ORDER]: {
      enumerable: false,
      value: async (prior: PodOrder, expectedUpdatedAt?: string) => {
        const row = await d1.prepare('SELECT * FROM kiln_orders WHERE order_id = ?').bind(prior.orderId).first();
        const ts = nextTimestamp(row ? String(row.updated_at ?? '') : undefined);
        const bindings = [
          prior.rail,
          prior.providerId ?? null,
          JSON.stringify(prior.skus),
          prior.status,
          prior.totalCents,
          prior.shippingCents,
          prior.marginApproved ? 1 : 0,
          prior.sandbox ? 1 : 0,
          prior.lookupToken ?? null,
          prior.trackingCode ?? null,
          prior.carrier ?? null,
          JSON.stringify(prior.events),
          ts,
          prior.orderId,
        ];
        if (expectedUpdatedAt !== undefined) {
          await d1.prepare(`
            UPDATE kiln_orders
            SET rail = ?, provider_id = ?, skus_json = ?, status = ?, total_cents = ?, shipping_cents = ?,
                margin_approved = ?, sandbox = ?, lookup_token = ?, tracking_code = ?, carrier = ?, events_json = ?, updated_at = ?
            WHERE order_id = ? AND updated_at = ?
          `).bind(...bindings, expectedUpdatedAt).run();
        } else {
          await d1.prepare(`
            UPDATE kiln_orders
            SET rail = ?, provider_id = ?, skus_json = ?, status = ?, total_cents = ?, shipping_cents = ?,
                margin_approved = ?, sandbox = ?, lookup_token = ?, tracking_code = ?, carrier = ?, events_json = ?, updated_at = ?
            WHERE order_id = ?
          `).bind(...bindings).run();
        }
      },
    },
  });
  return ledger;
}
