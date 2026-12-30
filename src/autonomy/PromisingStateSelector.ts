import type { ArchiveEntry, PromisingState, } from '../emergence/types.js';
import { Logger } from '../utils/Logger.js';
export interface PromisingStateSelectorConfig { fertilityWeight?: number; preferenceWeight?: number; nicheWeight?: number; stagnationWeight?: number; }
export class PromisingStateSelector {
  private readonly weights: { fertility: number; preference: number; niche: number; stagnation: number; };
  private replayCount: Map<string, number> = new Map();
  constructor(config: PromisingStateSelectorConfig = {}) {
    this.weights = { fertility: config.fertilityWeight ?? 0.3, preference: config.preferenceWeight ?? 0.3, niche: config.nicheWeight ?? 0.2, stagnation: config.stagnationWeight ?? 0.2, };
  }
  select(
    elites: ArchiveEntry[], preferenceCounts: Map<string, { positive: number; negative: number }>, maxResults = 5,
  ): PromisingState[] {
    const candidates: PromisingState[] = elites .map(entry => this.scoreEntry(entry, preferenceCounts)) .filter((p): p is PromisingState => p.promiseScore > 0.2);
    candidates.sort((a, b) => b.promiseScore - a.promiseScore);
    for (const candidate of candidates) {
      const count = this.replayCount.get(candidate.entry.id) ?? 0;
      candidate.promiseScore *= Math.max(0.1, 1 - count * 0.2);
    }
    candidates.sort((a, b) => b.promiseScore - a.promiseScore);
    const selected = candidates.slice(0, maxResults);
    for (const s of selected) { this.replayCount.set(s.entry.id, (this.replayCount.get(s.entry.id) ?? 0) + 1); }
    Logger.info('PromisingStateSelector', `Selected ${selected.length} promising states (top: ${selected[0]?.entry.id ?? 'none'}, score: ${selected[0]?.promiseScore.toFixed(2) ?? 'N/A'})`);
    return selected;
  }
  private scoreEntry(
    entry: ArchiveEntry, preferenceCounts: Map<string, { positive: number; negative: number }>,
  ): PromisingState {
    const signals = entry.signals;
    const prefs = preferenceCounts.get(entry.id) ?? { positive: 0, negative: 0 };
    const fertilityScore = signals.fertility;
    const totalPref = prefs.positive + prefs.negative;
    const prefScore = totalPref > 0 ? prefs.positive / totalPref : 0.5;
    const nicheScore = signals.novelty;
    const parentCount = entry.lineage.parentIds.length;
    const stagnationScore = parentCount === 0 ? 0.6 : signals.fertility > 0.5 ? 0.8 : 0.3;
    const promiseScore =
      (fertilityScore * this.weights.fertility) + (prefScore * this.weights.preference) + (nicheScore * this.weights.niche) +
      (stagnationScore * this.weights.stagnation);
    const reason = this.determineReason(fertilityScore, prefScore, nicheScore, stagnationScore, prefs,);
    return { entry, reason, promiseScore: Math.min(1, promiseScore), };
  }
  private determineReason(
    fertility: number, _pref: number, niche: number, _stagnation: number, prefs: { positive: number; negative: number },
  ): PromisingState['reason'] {
    if (prefs.positive > 0) return 'user-pinned';
    if (fertility > 0.7) return 'high-fertility';
    if (niche > 0.7) return 'unexplored-niche';
    return 'stagnant-lineage';
  }
  getStats(): { totalReplays: number; mostReplayed: string | null; maxReplays: number } {
    let maxReplays = 0;
    let mostReplayed: string | null = null;
    for (const [id, count] of this.replayCount) {
      if (count > maxReplays) {
        maxReplays = count;
        mostReplayed = id;
      }
    }
    return { totalReplays: Array.from(this.replayCount.values()).reduce((a, b) => a + b, 0), mostReplayed, maxReplays, };
  }
}
