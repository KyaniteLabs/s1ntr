export const PREVIEW_MAX_ENTRIES = 64;
export const PREVIEW_MAX_BYTES = 16 * 1024 * 1024;
export const PREVIEW_MAX_ENTRIES_PER_SESSION = 16;
export function normaliseSession(value) {
  const s = typeof value === 'string' ? value.trim() : '';
  return /^[A-Za-z0-9_-]{1,64}$/.test(s) ? s : '';
}
export class PreviewStore {
  constructor({ maxEntries = PREVIEW_MAX_ENTRIES, maxBytes = PREVIEW_MAX_BYTES, maxEntriesPerSession = PREVIEW_MAX_ENTRIES_PER_SESSION, } = {}) {
    this.maxEntries = maxEntries;
    this.maxBytes = maxBytes;
    this.maxEntriesPerSession = maxEntriesPerSession;
    this.entries = new Map();
    this.sessionCounts = new Map();
    this.bytes = 0;
  }
  key(session, version) { return `${normaliseSession(session)}\u0000${version}`; }
  sessionOfKey(k) { return k.slice(0, k.indexOf('\u0000')); }
  deleteKey(k) {
    const val = this.entries.get(k);
    if (val === undefined) return;
    this.bytes -= Buffer.byteLength(val, 'utf8');
    this.entries.delete(k);
    const s = this.sessionOfKey(k);
    const next = (this.sessionCounts.get(s) ?? 1) - 1;
    if (next <= 0) this.sessionCounts.delete(s);
    else this.sessionCounts.set(s, next);
  }
  set(session, version, code) {
    const norm = normaliseSession(session);
    const k = `${norm}\u0000${version}`;
    const size = Buffer.byteLength(code, 'utf8');
    if (size > this.maxBytes) return false;
    if (this.entries.has(k)) this.deleteKey(k);
    this.entries.set(k, code);
    this.bytes += size;
    this.sessionCounts.set(norm, (this.sessionCounts.get(norm) ?? 0) + 1);
    while ((this.sessionCounts.get(norm) ?? 0) > this.maxEntriesPerSession) {
      for (const candidate of this.entries.keys()) {
        if (this.sessionOfKey(candidate) === norm) {
          this.deleteKey(candidate);
          break;
        }
      }
    }
    while (this.entries.size > this.maxEntries || this.bytes > this.maxBytes) {
      let heaviest = null;
      let heaviestCount = -1;
      for (const [s, count] of this.sessionCounts) {
        if (count > heaviestCount) { heaviest = s; heaviestCount = count; }
      }
      let victim = this.entries.keys().next().value;
      if (heaviest !== null) {
        for (const candidate of this.entries.keys()) {
          if (this.sessionOfKey(candidate) === heaviest) { victim = candidate; break; }
        }
      }
      this.deleteKey(victim);
    }
    return true;
  }
  get(session, version) { return this.entries.get(this.key(session, version)); }
  get size() { return this.entries.size; }
}
