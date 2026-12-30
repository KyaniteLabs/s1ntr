import type { ArchiveCell, DescriptorAxis } from '../emergence/types.js';
export interface NicheQuotaConfig { maxNicheFraction?: number; minEmptyNicheBudget?: number; binsPerAxis?: number; }
const DEFAULT_MAX_NICHE = 0.15;
const DEFAULT_MIN_EMPTY = 0.05;
const DEFAULT_BINS = 10;
export interface NicheAllocation { cellId: string; allocated: number; reason: 'over-represented' | 'under-represented' | 'empty' | 'balanced'; }
export class NicheQuotaPolicy {
  private readonly maxNicheFraction: number;
  private readonly minEmptyNicheBudget: number;
  private readonly binsPerAxis: number;
  constructor(config: NicheQuotaConfig = {}) {
    this.maxNicheFraction = config.maxNicheFraction ?? DEFAULT_MAX_NICHE;
    this.minEmptyNicheBudget = config.minEmptyNicheBudget ?? DEFAULT_MIN_EMPTY;
    this.binsPerAxis = config.binsPerAxis ?? DEFAULT_BINS;
  }
  computeAllocations(cells: ArchiveCell[], axes: DescriptorAxis[]): NicheAllocation[] {
    if (cells.length === 0) return [];
    const totalArtifacts = cells.reduce((sum, c) => { return sum + (c.elite ? 1 : 0) + c.nearElites.length; }, 0);
    if (totalArtifacts === 0) return [];
    const cellCounts = new Map<string, number>();
    for (const cell of cells) {
      const count = (cell.elite ? 1 : 0) + cell.nearElites.length;
      cellCounts.set(cell.cellId, count);
    }
    const allCellIds = this.generateAllCellIds(axes);
    const occupiedIds = new Set(cells.map(c => c.cellId));
    const allocations: NicheAllocation[] = [];
    for (const cell of cells) {
      const count = cellCounts.get(cell.cellId) ?? 0;
      const fraction = count / totalArtifacts;
      let reason: NicheAllocation['reason'];
      let allocated: number;
      if (fraction > this.maxNicheFraction) {
        reason = 'over-represented';
        allocated = 0;
      } else if (fraction < this.maxNicheFraction * 0.5) {
        reason = 'under-represented';
        allocated = this.maxNicheFraction * 1.5;
      } else {
        reason = 'balanced';
        allocated = this.maxNicheFraction;
      }
      allocations.push({ cellId: cell.cellId, allocated, reason });
    }
    for (const cellId of allCellIds) {
      if (!occupiedIds.has(cellId)) { allocations.push({ cellId, allocated: this.minEmptyNicheBudget, reason: 'empty', }); }
    }
    const empties = allocations.filter(a => a.reason === 'empty');
    const occupied = allocations.filter(a => a.reason !== 'empty');
    const occupiedRaw = occupied.reduce((sum, a) => sum + a.allocated, 0);
    const funded = occupied.filter(a => a.allocated > 0).length;
    const floor = empties.length > 0 ? Math.min(this.minEmptyNicheBudget, 1 / (empties.length + funded)) : 0;
    const remaining = 1 - floor * empties.length;
    for (const a of occupied) { a.allocated = occupiedRaw > 0 ? remaining * a.allocated / occupiedRaw : 0; }
    for (const a of empties) { a.allocated = occupiedRaw > 0 ? floor : 1 / empties.length; }
    return allocations;
  }
  getTargetNiches(cells: ArchiveCell[], axes: DescriptorAxis[], count: number = 5): NicheAllocation[] {
    const allocations = this.computeAllocations(cells, axes);
    return allocations .filter(a => a.reason === 'empty' || a.reason === 'under-represented') .sort((a, b) => b.allocated - a.allocated) .slice(0, count);
  }
  getBalanceScore(cells: ArchiveCell[]): number {
    if (cells.length <= 1) return 0;
    const counts = cells.map(c => (c.elite ? 1 : 0) + c.nearElites.length);
    const total = counts.reduce((a, b) => a + b, 0);
    if (total === 0) return 0;
    const actualFractions = counts.map(c => c / total);
    let entropy = 0;
    for (const f of actualFractions) {
      if (f > 0) { entropy -= f * Math.log2(f); }
    }
    const maxEntropy = Math.log2(cells.length);
    return maxEntropy > 0 ? entropy / maxEntropy : 0;
  }
  private generateAllCellIds(axes: DescriptorAxis[]): string[] {
    const total = Math.pow(this.binsPerAxis, axes.length);
    const cap = Math.min(total, 1000);
    const ids: string[] = [];
    let step = Math.max(1, Math.ceil(total / cap));
    while (cap < total && gcd(step, this.binsPerAxis) !== 1) step += 1;
    for (let j = 0; j < cap; j++) {
      const i = (j * step) % total;
      const parts: string[] = [];
      for (let a = axes.length - 1; a >= 0; a--) {
        const bin = Math.floor(i / Math.pow(this.binsPerAxis, a)) % this.binsPerAxis;
        parts.unshift(`${axes[a]}:${bin}`);
      }
      ids.push(parts.join('|'));
    }
    return ids;
  }
}
function gcd(a: number, b: number): number { return b === 0 ? a : gcd(b, a % b); }
