import fs from 'node:fs/promises';
import path from 'node:path';
import { cosineSimilarity } from '../utils/vectors.js';
import { Logger } from '../utils/Logger.js';
import { writeFileAtomic } from '../utils/atomicWrite.js';
import { canonicalStorePath, nextQuarantinePath, withFileLock } from '../utils/fileLock.js';
import { validateExplorationDecisionAdmission, type ExplorationDecisionAdmission } from './ExplorationDecisionAdmission.js';
export interface MapElitesCell { creationId: string; fitness: number; behavior: number[]; embedding?: number[]; content?: string; admission?: ExplorationDecisionAdmission; }
export interface EmbeddingDiversityOptions { useEmbeddings: boolean; embeddingWeight: number; }
export class MapElites {
  private grid: Map<string, MapElitesCell>;
  private dims: number[];
  private embeddingOptions: EmbeddingDiversityOptions;
  constructor(
    dims?: [number, number] | number[], embeddingOptions?: Partial<EmbeddingDiversityOptions>
  ) {
    this.dims = dims ?? [10, 10];
    this.grid = new Map();
    this.embeddingOptions = { useEmbeddings: embeddingOptions?.useEmbeddings ?? false, embeddingWeight: embeddingOptions?.embeddingWeight ?? 0.5, };
  }
  private behaviorToCell(behavior: number[]): number[] {
    return this.dims.map((dimSize, i) => { const b = Math.max(0, Math.min(1, behavior[i] ?? 0)); return Math.min(dimSize - 1, Math.floor(b * dimSize)); });
  }
  private rekey(cells: Iterable<[string, MapElitesCell]>): Map<string, MapElitesCell> {
    const grid = new Map<string, MapElitesCell>();
    for (const [, cell] of cells) {
      const key = this.behaviorToCell(cell.behavior).join(',');
      const existing = grid.get(key);
      if (existing === undefined || cell.fitness > existing.fitness) grid.set(key, cell);
    }
    return grid;
  }
  insert(
    creationId: string, behavior: number[], fitness: number, embedding?: number[], content?: string
  ): boolean { return this.place(creationId, behavior, fitness, embedding, content); }
  insertAdmitted(creationId: string, behavior: number[], admission: ExplorationDecisionAdmission, embedding?: number[], content?: string): boolean {
    validateExplorationDecisionAdmission(admission, { purpose: admission.purpose, artifactId: creationId, role: admission.role, domain: admission.domain });
    return this.place(creationId, behavior, admission.criterionScore, embedding, content, admission);
  }
  private place(creationId: string, behavior: number[], fitness: number, embedding?: number[], content?: string, admission?: ExplorationDecisionAdmission): boolean {
    if (!Number.isFinite(fitness) || !Array.isArray(behavior) || behavior.some(b => typeof b !== 'number' || !Number.isFinite(b))) { return false; }
    const coords = this.behaviorToCell(behavior);
    const key = coords.join(',');
    const existing = this.grid.get(key);
    if (existing?.admission && !admission) { return false; }
    if (existing === undefined || fitness > existing.fitness) {
      this.grid.set(key, { creationId, fitness, behavior: [...behavior], embedding: embedding ? [...embedding] : undefined, content, admission: admission ? structuredClone(admission) : undefined, });
      return true;
    }
    return false;
  }
  get(x: number, y: number): MapElitesCell | null {
    const cell = this.grid.get(`${x},${y}`);
    return cell ? structuredClone(cell) : null;
  }
  getElites(
    n: number
  ): Array<{ creationId: string; fitness: number }> {
    if (n <= 0) return [];
    return Array.from(this.grid.values()) .sort((a, b) => b.fitness - a.fitness) .slice(0, n) .map((c) => ({ creationId: c.creationId, fitness: c.fitness }));
  }
  getParentElites(n: number, scope: { role: string; domain: string }): MapElitesCell[] {
    if (n <= 0) return [];
    return Array.from(this.grid.values()).filter(cell => {
      if (!cell.admission) return false;
      try {
        validateExplorationDecisionAdmission(cell.admission, { purpose: 'parent-selection', artifactId: cell.creationId, role: scope.role, domain: scope.domain, });
        return true;
      } catch { return false; }
    }).sort((a, b) => b.fitness - a.fitness).slice(0, n)
      .map(cell => structuredClone(cell));
  }
  coverage(): number {
    const totalCells = this.dims.reduce((acc, d) => acc * d, 1);
    return this.size() / totalCells;
  }
  clear(): void { this.grid.clear(); }
  size(): number { return this.grid.size; }
  getAllCells(): MapElitesCell[] { return Array.from(this.grid.values(), cell => structuredClone(cell)); }
  private readonly pathStates = new Map<string, 'ok' | 'missing' | 'corrupt' | 'unreadable'>();
  async save(filePath: string): Promise<void> {
    const key = canonicalStorePath(filePath);
    const loadState = this.pathStates.get(key) ?? 'unloaded';
    if (loadState === 'corrupt' || loadState === 'unreadable') {
      Logger.warn('MapElites', `Refusing to overwrite ${filePath}: the previous load was ${loadState}.`);
      return;
    }
    const data = { dims: this.dims, cells: Array.from(this.grid.entries()), embeddingOptions: this.embeddingOptions, };
    await fs.mkdir(path.dirname(key), { recursive: true });
    await withFileLock(`${key}.lock`, async () => {
      let existingRaw: string | undefined;
      try {
        existingRaw = await fs.readFile(key, 'utf-8');
      } catch (readErr) {
        if ((readErr as NodeJS.ErrnoException).code !== 'ENOENT') {
          if (loadState !== 'ok') this.pathStates.set(key, 'unreadable');
          Logger.warn('MapElites', `Refusing to overwrite unreadable file ${filePath}`);
          return;
        }
      }
      if (existingRaw !== undefined) {
        try {
          const parsed = JSON.parse(existingRaw);
          if (MapElites.archiveSchemaError(parsed)) throw new Error('invalid');
        } catch {
          if (loadState !== 'ok') this.pathStates.set(key, 'corrupt');
          Logger.warn('MapElites', `Refusing to overwrite unquarantined corrupt archive ${filePath}`);
          return;
        }
      }
      await writeFileAtomic(key, JSON.stringify(data), { mode: 0o600 });
    });
  }
  private static archiveSchemaError(data: unknown): string | null {
    if (typeof data !== 'object' || data === null || Array.isArray(data)) return 'not an object';
    const { dims, cells } = data as { dims?: unknown; cells?: unknown };
    if (!Array.isArray(dims) || dims.length === 0 || !dims.every(d => Number.isInteger(d) && (d as number) > 0)) { return 'dims must be a non-empty array of positive integers'; }
    if (!Array.isArray(cells)) return 'cells must be an array';
    for (const [i, entry] of cells.entries()) {
      if (!Array.isArray(entry) || entry.length !== 2 || typeof entry[0] !== 'string') {
        return `cells[${i}] must be a [key, cell] pair`;
      }
      const cell = entry[1] as Partial<MapElitesCell> | null;
      if (typeof cell !== 'object' || cell === null || typeof cell.creationId !== 'string' || typeof cell.fitness !== 'number' || !Number.isFinite(cell.fitness)
        || !Array.isArray(cell.behavior) || !cell.behavior.every(b => typeof b === 'number' && Number.isFinite(b))) {
        return `cells[${i}] has an invalid cell (creationId, finite fitness and numeric behavior required)`;
      }
    }
    return null;
  }
  async load(filePath: string): Promise<void> {
    const key = canonicalStorePath(filePath);
    try {
      const raw = await fs.readFile(key, 'utf-8');
      const data = JSON.parse(raw);
      const schemaError = MapElites.archiveSchemaError(data);
      if (schemaError) throw new Error(`schema-invalid archive: ${schemaError}`);
      this.dims = data.dims;
      this.grid = this.rekey(data.cells);
      this.embeddingOptions = data.embeddingOptions ?? { useEmbeddings: false, embeddingWeight: 0.5, };
      this.pathStates.set(key, 'ok');
    } catch (error) {
      const code = (error as NodeJS.ErrnoException).code;
      if (code === 'ENOENT') {
        this.pathStates.set(key, 'missing');
        return;
      }
      const isCorruptData = error instanceof SyntaxError || (error instanceof Error && error.message.startsWith('schema-invalid archive:'));
      if (!isCorruptData) {
        if (this.pathStates.get(key) !== 'ok') this.pathStates.set(key, 'unreadable');
        throw error;
      }
      let quarantined = '';
      const outcome = await withFileLock(`${key}.lock`, async () => {
        let latestRaw: string;
        try {
          latestRaw = await fs.readFile(key, 'utf-8');
        } catch (readErr) {
          if ((readErr as NodeJS.ErrnoException).code === 'ENOENT') return { kind: 'missing' as const };
          if (this.pathStates.get(key) !== 'ok') this.pathStates.set(key, 'unreadable');
          throw readErr;
        }
        try {
          const parsed = JSON.parse(latestRaw);
          if (MapElites.archiveSchemaError(parsed)) throw new Error('invalid');
          return { kind: 'ok' as const, data: parsed };
        } catch {
          quarantined = nextQuarantinePath(key, '.');
          try {
            await fs.rename(key, quarantined);
            return { kind: 'corrupt' as const };
          } catch (renameErr) {
            if ((renameErr as NodeJS.ErrnoException).code === 'ENOENT') return { kind: 'missing' as const };
            return { kind: 'corrupt' as const, renameError: renameErr instanceof Error ? renameErr.message : String(renameErr) };
          }
        }
      });
      if (outcome.kind === 'ok') {
        this.dims = outcome.data.dims;
        this.grid = this.rekey(outcome.data.cells);
        this.embeddingOptions = outcome.data.embeddingOptions ?? { useEmbeddings: false, embeddingWeight: 0.5, };
        this.pathStates.set(key, 'ok');
        return;
      }
      if (outcome.kind === 'missing') {
        this.pathStates.set(key, 'missing');
        return;
      }
      this.pathStates.set(key, 'corrupt');
      const message = error instanceof Error ? error.message : String(error);
      const suffix = outcome.renameError ? `; quarantine failed: ${outcome.renameError}` : `; moved to ${quarantined}`;
      throw new Error(`MAP_ELITES_CORRUPT: ${filePath} (${message})${suffix}`);
    }
  }
  getRandomElite(): MapElitesCell | null {
    if (this.grid.size === 0) return null;
    const idx = Math.floor(Math.random() * this.grid.size);
    let i = 0;
    for (const cell of this.grid.values()) {
      if (i === idx) return structuredClone(cell);
      i++;
    }
    return null;
  }
  getBehaviorDiversity(): number {
    if (this.grid.size < 2) return 0;
    const cells = Array.from(this.grid.values());
    let totalDist = 0;
    let pairCount = 0;
    for (let i = 0; i < cells.length; i++) {
      for (let j = i + 1; j < cells.length; j++) {
        const dist = this.calculateDiversity(cells[i], cells[j]);
        totalDist += dist;
        pairCount++;
      }
    }
    return pairCount > 0 ? totalDist / pairCount : 0;
  }
  private calculateDiversity(
    cellA: MapElitesCell, cellB: MapElitesCell
  ): number {
    const { useEmbeddings, embeddingWeight } = this.embeddingOptions;
    const behaviorDist = this.behaviorDistance(cellA.behavior, cellB.behavior);
    if (
      useEmbeddings && embeddingWeight > 0 && cellA.embedding && cellB.embedding && cellA.embedding.length > 0 && cellB.embedding.length > 0
    ) {
      const embeddingSimilarity = cosineSimilarity(cellA.embedding, cellB.embedding);
      const embeddingDist = 1 - embeddingSimilarity;
      return (embeddingWeight * embeddingDist + (1 - embeddingWeight) * behaviorDist);
    }
    return behaviorDist;
  }
  getDiverseElite(count: number): MapElitesCell[] {
    if (count <= 0 || this.grid.size === 0) return [];
    const cells = Array.from(this.grid.values());
    if (cells.length <= count) return cells.map(cell => structuredClone(cell));
    cells.sort((a, b) => b.fitness - a.fitness);
    const poolSize = Math.max(count * 3, Math.ceil(cells.length * 0.5));
    const pool = cells.slice(0, poolSize);
    const selected: MapElitesCell[] = [];
    const available: number[] = Array.from({ length: pool.length }, (_, i) => i);
    while (selected.length < count && available.length > 0) {
      const tournamentSize = Math.min(3, available.length);
      const candidateSlots: number[] = [];
      if (available.length <= tournamentSize) {
        for (let i = available.length - 1; i >= 0; i--) { candidateSlots.push(i); }
      } else {
        for (let i = 0; i < tournamentSize; i++) {
          const pick = i + Math.floor(Math.random() * (available.length - i));
          [available[i], available[pick]] = [available[pick], available[i]];
          candidateSlots.push(i);
        }
      }
      if (candidateSlots.length === 0) break;
      let winnerSlot = candidateSlots[0];
      let winner = pool[available[winnerSlot]];
      let bestScore = Number.NEGATIVE_INFINITY;
      for (const slot of candidateSlots) {
        const candidate = pool[available[slot]];
        let diversityBonus = 0;
        for (const sel of selected) {
          const dist = this.calculateDiversity(candidate, sel);
          diversityBonus += dist;
        }
        diversityBonus = selected.length > 0 ? diversityBonus / selected.length : 0.5;
        const score = candidate.fitness * 0.7 + diversityBonus * 0.3;
        if (score > bestScore) {
          bestScore = score;
          winnerSlot = slot;
          winner = candidate;
        }
      }
      available[winnerSlot] = available[available.length - 1];
      available.pop();
      selected.push(winner);
    }
    return selected.map(cell => structuredClone(cell));
  }
  private behaviorDistance(a: number[], b: number[]): number {
    const maxLen = Math.max(a.length, b.length);
    let distSq = 0;
    for (let k = 0; k < maxLen; k++) {
      const diff = (a[k] ?? 0) - (b[k] ?? 0);
      distSq += diff * diff;
    }
    const maxDist = Math.sqrt(maxLen);
    return maxDist > 0 ? Math.sqrt(distSq) / maxDist : 0;
  }
  setEmbeddingOptions(
    enabled: boolean, weight = 0.5
  ): void { this.embeddingOptions = { useEmbeddings: enabled, embeddingWeight: Math.max(0, Math.min(1, weight)), }; }
  getEmbeddingOptions(): EmbeddingDiversityOptions { return { ...this.embeddingOptions }; }
  findSimilarByEmbedding(
    queryEmbedding: number[], topK: number
  ): Array<{ cell: MapElitesCell; similarity: number }> {
    if (topK <= 0) return [];
    const scored: Array<{ cell: MapElitesCell; similarity: number }> = [];
    for (const cell of this.grid.values()) {
      if (cell.embedding && cell.embedding.length > 0) { scored.push({ cell, similarity: cosineSimilarity(queryEmbedding, cell.embedding), }); }
    }
    return scored .sort((a, b) => b.similarity - a.similarity) .slice(0, topK) .map(({ cell, similarity }) => ({ cell: structuredClone(cell), similarity, }));
  }
  insertWithEmbedding(
    creationId: string, fitness: number, embedding: number[], behavior?: number[], content?: string
  ): boolean {
    const derivedBehavior = behavior ?? this.deriveBehaviorFromEmbedding(embedding);
    return this.insert(creationId, derivedBehavior, fitness, embedding, content);
  }
  private deriveBehaviorFromEmbedding(embedding: number[]): number[] {
    const targetDims = this.dims.length;
    const samples: number[] = [];
    for (let i = 0; i < targetDims; i++) {
      const idx = Math.floor((i * embedding.length) / targetDims);
      const value = (embedding[idx] + 1) / 2;
      samples.push(Math.max(0, Math.min(1, value)));
    }
    return samples;
  }
}
