import { MapElites } from '../evolution/MapElites.js';
import { Logger } from '../utils/Logger.js';
import type { AtelierMetrics } from './GuiSpec.js';
export interface LibraryEntry { readonly id: string; readonly html: string; readonly metrics: AtelierMetrics; readonly admittedAt: string; readonly nicheKey: string; }
export class GuiEvolution {
  private readonly archive = new MapElites([2, 2, 2, 2]);
  private readonly library = new Map<string, LibraryEntry>();
  private incumbent: LibraryEntry | null = null;
  static descriptors(metrics: AtelierMetrics): number[] {
    return [metrics.coverage >= 0.5 ? 1 : 0, metrics.latencyToFirstSignal >= 0.5 ? 1 : 0, metrics.errorVisibility >= 0.5 ? 1 : 0, metrics.findability >= 0.5 ? 1 : 0,];
  }
  static nicheKey(descriptors: readonly number[]): string { return descriptors.join(','); }
  admit(entry: LibraryEntry, opts?: { promoteAsIncumbent?: boolean }): void {
    this.library.set(entry.id, entry);
    this.archive.insert(entry.id, GuiEvolution.descriptors(entry.metrics), this.composite(entry.metrics), undefined, entry.nicheKey);
    if (
      !this.incumbent || opts?.promoteAsIncumbent || this.composite(entry.metrics) > this.composite(this.incumbent.metrics)
    ) { this.incumbent = entry; }
  }
  composite(metrics: AtelierMetrics): number { return 0.7 * ((metrics.coverage + metrics.latencyToFirstSignal + metrics.errorVisibility) / 3) + 0.3 * metrics.findability; }
  getIncumbent(): LibraryEntry | null { return this.incumbent; }
  getEntry(id: string): LibraryEntry | null { return this.library.get(id) ?? null; }
  allEntries(): readonly LibraryEntry[] { return [...this.library.values()]; }
  selectNiche(): string {
    const explored = new Set(this.allEntries().map(e => e.nicheKey));
    for (const a of [0, 1]) for (const b of [0, 1]) for (const c of [0, 1]) for (const d of [0, 1]) {
      const key = `${a},${b},${c},${d}`;
      if (!explored.has(key)) return key;
    }
    return this.incumbent ? this.incumbent.nicheKey : '0,0,0,0';
  }
  save(): string { return JSON.stringify({ entries: this.allEntries() }, null, 2); }
  load(state: string): void {
    try {
      const parsed = JSON.parse(state) as { entries: LibraryEntry[] };
      for (const entry of parsed.entries ?? []) this.admit(entry);
    } catch (err) { Logger.warn('GuiEvolution', 'archive state unreadable (starting a fresh archive):', err); }
  }
}
