import Database from 'better-sqlite3';
import fs from 'fs';
import path from 'path';
const INDEX_SCHEMA = '1';
function parseArchiveFile(archivePath) {
  const raw = fs.readFileSync(archivePath, 'utf-8');
  const data = JSON.parse(raw);
  const archives = data?.archives && typeof data.archives === 'object' ? data.archives : {};
  return Object.values(archives).flat().filter((entry) => entry && typeof entry.id === 'string' && typeof entry.output === 'string' && typeof entry.qualityScore === 'number',);
}
function rowToEntry(row) {
  const entry = JSON.parse(row.entry_json);
  entry.output = row.output;
  return entry;
}
function makeStamp(stat) {
  return `${stat.ino}:${stat.size}:${stat.mtimeMs}:${stat.ctimeMs}`;
}
function buildById(entries) {
  const byId = new Map();
  for (let i = 0; i < entries.length; i += 1) {
    const entry = entries[i];
    if (!byId.has(entry.id)) byId.set(entry.id, entry);
  }
  return byId;
}
function buildTops(entries) {
  return entries .slice() .sort((a, b) => b.qualityScore - a.qualityScore)
    .map((entry) => ({
      id: entry.id,
      domain: typeof entry.domain === 'string' ? entry.domain : undefined,
      prompt: typeof entry.prompt === 'string' ? entry.prompt : undefined,
      qualityScore: entry.qualityScore,
      createdAt: typeof entry.createdAt === 'string' ? entry.createdAt : undefined,
    }));
}
export function createArchiveStore(archivePath) {
  const dbPath = path.join(path.dirname(archivePath), 'quality_archive.sqlite');
  let db = null;
  const cache = { stamp: null, ino: -1, size: -1, mtimeMs: -1, ctimeMs: -1, all: null, tops: null, byId: null, byDomainCache: new Map(), };
  function clearCache() {
    cache.stamp = null;
    cache.ino = -1;
    cache.size = -1;
    cache.mtimeMs = -1;
    cache.ctimeMs = -1;
    cache.all = null;
    cache.tops = null;
    cache.byId = null;
    cache.byDomainCache.clear();
  }
  function isCacheHit(stat) {
    return cache.stamp !== null && stat.ino === cache.ino && stat.size === cache.size && stat.mtimeMs === cache.mtimeMs && stat.ctimeMs === cache.ctimeMs;
  }
  function stampCache(stat, sourceStamp) {
    cache.stamp = sourceStamp;
    cache.ino = stat.ino;
    cache.size = stat.size;
    cache.mtimeMs = stat.mtimeMs;
    cache.ctimeMs = stat.ctimeMs;
  }
  function statSource() {
    try {
      return fs.statSync(archivePath);
    } catch (err) {
      clearCache();
      throw err;
    }
  }
  function openDb() {
    if (db) return db;
    fs.mkdirSync(path.dirname(dbPath), { recursive: true });
    const connection = new Database(dbPath);
    connection.pragma('busy_timeout = 2000');
    connection.exec(`
      CREATE TABLE IF NOT EXISTS archive_entries (
        seq INTEGER PRIMARY KEY,
        id TEXT NOT NULL,
        domain TEXT,
        prompt TEXT,
        output TEXT NOT NULL,
        quality_score REAL NOT NULL,
        created_at TEXT,
        quarantined INTEGER NOT NULL DEFAULT 0,
        entry_json TEXT NOT NULL
      );
      CREATE INDEX IF NOT EXISTS idx_archive_entries_id ON archive_entries(id);
      CREATE INDEX IF NOT EXISTS idx_archive_entries_domain_created
        ON archive_entries(domain, created_at DESC);
      CREATE INDEX IF NOT EXISTS idx_archive_entries_score ON archive_entries(quality_score DESC);
      CREATE TABLE IF NOT EXISTS archive_index_meta (key TEXT PRIMARY KEY, value TEXT);
    `);
    db = connection;
    return db;
  }
  function syncIndex(connection, stat, sourceStamp) {
    const meta = Object.fromEntries(connection.prepare('SELECT key, value FROM archive_index_meta').all() .map((row) => [row.key, row.value]),);
    if (meta.schema === INDEX_SCHEMA && meta.sourceStamp === sourceStamp) return;
    const entries = parseArchiveFile(archivePath);
    const insert = connection.prepare(`
      INSERT INTO archive_entries
        (seq, id, domain, prompt, output, quality_score, created_at, quarantined, entry_json)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
    `);
    const setMeta = connection.prepare(`
      INSERT INTO archive_index_meta (key, value) VALUES (?, ?)
      ON CONFLICT(key) DO UPDATE SET value = excluded.value
    `);
    connection.transaction(() => {
      connection.prepare('DELETE FROM archive_entries').run();
      entries.forEach((entry, seq) => {
        const { output, ...rest } = entry;
        insert.run(
          seq,
          entry.id,
          typeof entry.domain === 'string' ? entry.domain : null,
          typeof entry.prompt === 'string' ? entry.prompt : null,
          output,
          entry.qualityScore,
          typeof entry.createdAt === 'string' ? entry.createdAt : null,
          entry.metadata?.quarantinedAt ? 1 : 0,
          JSON.stringify(rest),
        );
      });
      setMeta.run('schema', INDEX_SCHEMA);
      setMeta.run('sourceStamp', sourceStamp);
      setMeta.run('entryCount', String(entries.length));
    })();
    stampCache(stat, sourceStamp);
    cache.all = entries;
    cache.tops = null;
    cache.byId = buildById(entries);
    cache.byDomainCache.clear();
  }
  function withIndex(stat, sourceStamp, query) {
    let connection;
    try {
      connection = openDb();
      syncIndex(connection, stat, sourceStamp);
      return query(connection);
    } catch (err) {
      if (err?.code === 'ENOENT') {
        clearCache();
        throw err;
      }
      clearCache();
      console.debug('[sinter] archive SQLite index unavailable, falling back to JSON:', err?.message || err);
      return query(null);
    }
  }
  function hydrateAllFromConnection(connection, stat, sourceStamp) {
    const entries = connection.prepare('SELECT entry_json, output FROM archive_entries ORDER BY seq') .all().map(rowToEntry);
    stampCache(stat, sourceStamp);
    cache.all = entries;
    cache.byId = buildById(entries);
    return entries;
  }
  function readAll() {
    const stat = statSource();
    if (isCacheHit(stat)) {
      if (cache.all !== null) return cache.all.slice();
    } else { clearCache(); }
    const currentStamp = makeStamp(stat);
    return withIndex(stat, currentStamp, (connection) => {
      if (!connection) {
        clearCache();
        return parseArchiveFile(archivePath);
      }
      if (cache.stamp === currentStamp && cache.all !== null) return cache.all.slice();
      return hydrateAllFromConnection(connection, stat, currentStamp).slice();
    });
  }
  function readForDomains(domains) {
    if (!Array.isArray(domains) || domains.length === 0) return [];
    const stat = statSource();
    const key = domains.length === 1 ? `${domains[0]}` : domains.slice().sort().join('\0');
    if (isCacheHit(stat)) {
      const cached = cache.byDomainCache.get(key);
      if (cached !== undefined) return cached.slice();
      if (cache.all !== null) {
        const domainSet = new Set(domains);
        const filtered = cache.all.filter((entry) => domainSet.has(entry.domain) && !entry.metadata?.quarantinedAt,);
        cache.byDomainCache.set(key, filtered);
        return filtered.slice();
      }
    } else { clearCache(); }
    const currentStamp = makeStamp(stat);
    return withIndex(stat, currentStamp, (connection) => {
      if (!connection) {
        clearCache();
        return parseArchiveFile(archivePath).filter((entry) => domains.includes(entry.domain) && !entry.metadata?.quarantinedAt,);
      }
      let result;
      if (cache.stamp === currentStamp && cache.all !== null) {
        const domainSet = new Set(domains);
        result = cache.all.filter((entry) => domainSet.has(entry.domain) && !entry.metadata?.quarantinedAt,);
      } else {
        const placeholders = domains.map(() => '?').join(',');
        result = connection.prepare(
          `SELECT entry_json, output FROM archive_entries
           WHERE quarantined = 0 AND domain IN (${placeholders})
           ORDER BY seq`,
        ).all(...domains).map(rowToEntry);
        stampCache(stat, currentStamp);
      }
      cache.byDomainCache.set(key, result);
      return result.slice();
    });
  }
  function readTops() {
    const stat = statSource();
    if (isCacheHit(stat)) {
      if (cache.tops !== null) return cache.tops.slice();
      if (cache.all !== null) {
        cache.tops = buildTops(cache.all);
        return cache.tops.slice();
      }
    } else { clearCache(); }
    const currentStamp = makeStamp(stat);
    return withIndex(stat, currentStamp, (connection) => {
      if (!connection) {
        clearCache();
        return buildTops(parseArchiveFile(archivePath));
      }
      if (cache.stamp === currentStamp && cache.all !== null) {
        cache.tops = buildTops(cache.all);
        return cache.tops.slice();
      }
      const tops = connection.prepare(
        `SELECT id, domain, prompt, quality_score, created_at
         FROM archive_entries
         ORDER BY quality_score DESC, seq ASC`,
      ).all().map((row) => ({ id: row.id, domain: row.domain ?? undefined, prompt: row.prompt ?? undefined, qualityScore: row.quality_score, createdAt: row.created_at ?? undefined, }));
      stampCache(stat, currentStamp);
      cache.tops = tops;
      return tops.slice();
    });
  }
  function findById(id) {
    const stat = statSource();
    if (isCacheHit(stat)) {
      if (cache.byId !== null && cache.byId.has(id)) return cache.byId.get(id) ?? null;
      if (cache.all !== null) {
        cache.byId = buildById(cache.all);
        return cache.byId.get(id) ?? null;
      }
    } else { clearCache(); }
    const currentStamp = makeStamp(stat);
    return withIndex(stat, currentStamp, (connection) => {
      if (!connection) {
        clearCache();
        return parseArchiveFile(archivePath).find((entry) => entry.id === id) || null;
      }
      if (cache.stamp === currentStamp && cache.byId !== null && cache.byId.has(id)) { return cache.byId.get(id) ?? null; }
      const row = connection.prepare(
        'SELECT entry_json, output FROM archive_entries WHERE id = ? ORDER BY seq LIMIT 1',
      ).get(id);
      const entry = row ? rowToEntry(row) : null;
      stampCache(stat, currentStamp);
      if (cache.byId === null) cache.byId = new Map();
      cache.byId.set(id, entry);
      return entry;
    });
  }
  function close() {
    clearCache();
    if (!db) return;
    db.close();
    db = null;
  }
  return { readAll, readForDomains, readTops, findById, close };
}
