import { Logger } from '../utils/Logger.js';
import type { ArchiveCell, ArchiveEntry, BehaviorDescriptor, DescriptorValue, EmergenceSignals, LineageRecord, PlacementResult, } from './types.js';
import type { SinterObjectRef } from '../fs/types.js';
export interface ArchivePlacementConfig { binsPerAxis?: number; nearEliteCapacity?: number; minQuality?: number; }
const DEFAULT_BINS = 10;
const DEFAULT_NEAR_ELITE_CAPACITY = 3;
const DEFAULT_MIN_QUALITY = 0.3;
const NOVELTY_MARGIN = 0.2;
const NOVELTY_QUALITY_MARGIN = 0.05;
export class ArchivePlacement {
  private readonly binsPerAxis: number;
  private readonly nearEliteCapacity: number;
  private readonly minQuality: number;
  private cells: Map<string, ArchiveCell> = new Map();
  private index: Map<string, string> = new Map();
  constructor(config: ArchivePlacementConfig = {}) {
    this.binsPerAxis = config.binsPerAxis ?? DEFAULT_BINS;
    this.nearEliteCapacity = config.nearEliteCapacity ?? DEFAULT_NEAR_ELITE_CAPACITY;
    this.minQuality = config.minQuality ?? DEFAULT_MIN_QUALITY;
  }
  place(params: {
    artifactRef: SinterObjectRef;
    descriptor: BehaviorDescriptor;
    lineage: LineageRecord;
    qualityScore: number;
    signals: EmergenceSignals;
    dreamAdmission?: ArchiveEntry['dreamAdmission'];
    creativeLabel?: ArchiveEntry['creativeLabel'];
  }): PlacementResult {
    const { artifactRef, descriptor, lineage, qualityScore, signals, dreamAdmission, creativeLabel } = params;
    const cellId = this.computeCellId(descriptor);
    if (qualityScore < this.minQuality) { return { accepted: false, cellId, outcome: 'rejected' }; }
    const entry: ArchiveEntry = {
      id: artifactRef.uri,
      artifactRef,
      descriptor,
      lineage,
      qualityScore,
      signals,
      archivedAt: new Date().toISOString(),
      ...(dreamAdmission ? { dreamAdmission } : {}),
      ...(creativeLabel ? { creativeLabel } : {}),
    };
    let cell = this.cells.get(cellId);
    if (!cell) {
      cell = { cellId, coordinates: this.computeCellCoordinates(descriptor), elite: entry, nearElites: [], capacity: this.nearEliteCapacity + 1, };
      this.cells.set(cellId, cell);
      this.index.set(entry.id, cellId);
      Logger.info('ArchivePlacement', `New cell ${cellId} — elite ${entry.id} (q=${qualityScore.toFixed(2)})`);
      return { accepted: true, cellId, outcome: 'new-cell' };
    }
    if (!cell.elite || qualityScore > cell.elite.qualityScore) {
      const displaced = cell.elite;
      if (displaced) {
        cell.nearElites.push(displaced);
        if (cell.nearElites.length > this.nearEliteCapacity) {
          cell.nearElites.sort((a, b) => b.qualityScore - a.qualityScore);
          cell.nearElites = cell.nearElites.slice(0, this.nearEliteCapacity);
        }
      }
      cell.elite = entry;
      this.index.set(entry.id, cellId);
      Logger.info('ArchivePlacement', `Replaced elite in ${cellId} — ${entry.id} (q=${qualityScore.toFixed(2)}) beat ${displaced?.id ?? 'empty'}`);
      return { accepted: true, cellId, outcome: 'replaced-elite', displaced };
    }
    const hasOpenSlot = cell.nearElites.length < this.nearEliteCapacity;
    const weakest = cell.nearElites[cell.nearElites.length - 1];
    const beatsOnQuality = !hasOpenSlot && qualityScore > weakest.qualityScore;
    const noveltyTieBreak =
      !hasOpenSlot && !beatsOnQuality && qualityScore >= weakest.qualityScore - NOVELTY_QUALITY_MARGIN &&
      signals.novelty >= weakest.signals.novelty + NOVELTY_MARGIN;
    if (hasOpenSlot || beatsOnQuality || noveltyTieBreak) {
      const displaced = !hasOpenSlot ? cell.nearElites.pop()! : undefined;
      cell.nearElites.push(entry);
      cell.nearElites.sort((a, b) => b.qualityScore - a.qualityScore);
      this.index.set(entry.id, cellId);
      Logger.info(
        'ArchivePlacement',
        `Near-elite in ${cellId} — ${entry.id} (q=${qualityScore.toFixed(2)}, ` +
          `novelty=${signals.novelty.toFixed(2)}${noveltyTieBreak ? ', novelty tie-break' : ''})`,
      );
      return { accepted: true, cellId, outcome: 'near-elite', displaced };
    }
    return { accepted: false, cellId, outcome: 'rejected' };
  }
  getElite(cellId: string): ArchiveEntry | undefined { return this.cells.get(cellId)?.elite; }
  getCell(cellId: string): ArchiveCell | undefined { return this.cells.get(cellId); }
  findCellForArtifact(artifactId: string): ArchiveCell | undefined {
    const cellId = this.index.get(artifactId);
    return cellId ? this.cells.get(cellId) : undefined;
  }
  getAllCells(): ArchiveCell[] { return Array.from(this.cells.values()); }
  getAllElites(): ArchiveEntry[] { return Array.from(this.cells.values()) .map(c => c.elite) .filter((e): e is ArchiveEntry => e !== undefined); }
  findEmptyCells(descriptors: DescriptorValue[]): string[] {
    const empty: string[] = [];
    const axes = descriptors.map(d => d.axis);
    const totalBins = Math.pow(this.binsPerAxis, axes.length);
    for (let i = 0; i < Math.min(totalBins, 1000); i++) {
      const coords = axes.map((_, axisIdx) => { const bin = Math.floor(i / Math.pow(this.binsPerAxis, axisIdx)) % this.binsPerAxis; return bin / this.binsPerAxis; });
      const cellValues = axes.map((axis, idx) => `${axis}:${coords[idx].toFixed(1)}`);
      const cellId = cellValues.join('|');
      if (!this.cells.has(cellId)) { empty.push(cellId); }
    }
    return empty;
  }
  getStats(): { totalCells: number; totalElites: number; totalNearElites: number; avgQuality: number; coverage: number; } {
    const cells = this.getAllCells();
    const elites = this.getAllElites();
    const totalNearElites = cells.reduce((sum, c) => sum + c.nearElites.length, 0);
    const avgQuality = elites.length > 0 ? elites.reduce((sum, e) => sum + e.qualityScore, 0) / elites.length : 0;
    return {
      totalCells: cells.length,
      totalElites: elites.length,
      totalNearElites,
      avgQuality,
      coverage: cells.length > 0 ? 1 : 0, // Will be more meaningful with known total cells
    };
  }
  exportState(): { cells: Map<string, ArchiveCell>; index: Map<string, string> } { return { cells: new Map(this.cells), index: new Map(this.index), }; }
  importState(state: { cells: Array<[string, ArchiveCell]>; index: Array<[string, string]> }): void {
    this.cells = new Map(state.cells);
    this.index = new Map(state.index);
  }
  private computeCellId(descriptor: BehaviorDescriptor): string {
    return descriptor.values
      .map(v => {
        const bin = Math.min(Math.floor(v.value * this.binsPerAxis), this.binsPerAxis - 1);
        return `${v.axis}:${bin}`;
      })
      .join('|');
  }
  private computeCellCoordinates(descriptor: BehaviorDescriptor): DescriptorValue[] {
    return descriptor.values.map(v => { const bin = Math.min(Math.floor(v.value * this.binsPerAxis), this.binsPerAxis - 1); return { axis: v.axis, value: (bin + 0.5) / this.binsPerAxis, }; });
  }
}
