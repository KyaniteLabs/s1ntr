import { promises as fs } from 'fs';
import { dirname, join, resolve } from 'path';
import { homedir } from 'os';
import { randomUUID } from 'node:crypto';
import { Logger } from '../utils/Logger.js';
import { writeFileAtomic } from '../utils/atomicWrite.js';
import type { LineageRecord, Provenance } from './types.js';
export interface LineageTrackerConfig { lineageDir?: string; }
const DEFAULT_LINEAGE_DIR = join(homedir(), '.sinter', 'lineage');
export class LineageTracker {
  private readonly lineageDir: string;
  private cache: Map<string, LineageRecord> = new Map();
  private syncQueue: Promise<void> | null = null;
  private rescanRequested = false;
  private loadedFiles = new Set<string>();
  private corruptFileSet = new Set<string>();
  private corruptFiles: string[] = [];
  constructor(config: LineageTrackerConfig = {}) { this.lineageDir = config.lineageDir ?? DEFAULT_LINEAGE_DIR; }
  private assertSafeArtifactId(artifactId: string): string {
    if (
      typeof artifactId !== 'string'
      || artifactId.trim().length === 0
      || artifactId.includes('/')
      || artifactId.includes('\\')
      || artifactId.includes('\0')
      || artifactId === '.'
      || artifactId === '..'
      || artifactId.includes('..')
    ) {
      throw new Error(`Invalid lineage artifactId: "${String(artifactId)}"`);
    }
    const baseDir = resolve(this.lineageDir);
    const targetPath = resolve(baseDir, `${artifactId}.json`);
    if (dirname(targetPath) !== baseDir) {
      throw new Error(`Invalid lineage artifactId: "${artifactId}"`);
    }
    return targetPath;
  }
  async record(params: { artifactId?: string; parentIds?: string[]; provenance: Provenance; seed?: string; runParams?: Record<string, unknown>; runId?: string; createdAt?: string; }): Promise<LineageRecord> {
    const artifactId = params.artifactId ?? randomUUID();
    this.assertSafeArtifactId(artifactId);
    await this.ensureLoaded();
    const record: LineageRecord = {
      artifactId,
      parentIds: params.parentIds ?? [],
      provenance: params.provenance,
      seed: params.seed,
      params: params.runParams,
      runId: params.runId,
      createdAt: params.createdAt ?? new Date().toISOString(),
    };
    await this.persist(record);
    this.cache.set(record.artifactId, record);
    this.loadedFiles.add(`${record.artifactId}.json`);
    Logger.info('LineageTracker', `Recorded ${record.provenance} for ${record.artifactId} (parents: ${record.parentIds.length})`);
    return record;
  }
  async get(artifactId: string): Promise<LineageRecord | undefined> {
    await this.ensureLoaded();
    return this.cache.get(artifactId);
  }
  async getAncestry(artifactId: string, maxDepth = 10): Promise<LineageRecord[]> {
    await this.ensureLoaded();
    const ancestry: LineageRecord[] = [];
    const visited = new Set<string>();
    const queue: string[] = [artifactId];
    let depth = 0;
    while (queue.length > 0 && depth < maxDepth) {
      const batchSize = queue.length;
      for (let i = 0; i < batchSize; i++) {
        const id = queue.shift()!;
        if (visited.has(id)) continue;
        visited.add(id);
        const record = this.cache.get(id);
        if (!record) continue;
        ancestry.push(record);
        for (const parentId of record.parentIds) {
          if (!visited.has(parentId)) { queue.push(parentId); }
        }
      }
      depth++;
    }
    return ancestry;
  }
  async getDescendants(artifactId: string): Promise<LineageRecord[]> {
    await this.ensureLoaded();
    const children = new Map<string, LineageRecord[]>();
    for (const record of this.cache.values()) {
      for (const parentId of new Set(record.parentIds)) {
        const list = children.get(parentId) ?? [];
        list.push(record);
        children.set(parentId, list);
      }
    }
    const descendants: LineageRecord[] = [];
    const visited = new Set<string>([artifactId]);
    const queue: string[] = [artifactId];
    while (queue.length > 0) {
      const id = queue.shift()!;
      for (const child of children.get(id) ?? []) {
        if (visited.has(child.artifactId)) continue;
        visited.add(child.artifactId);
        descendants.push(child);
        queue.push(child.artifactId);
      }
    }
    return descendants;
  }
  async getDepth(artifactId: string): Promise<number> {
    await this.ensureLoaded();
    return this.longestPath(artifactId, new Map(), new Set());
  }
  private longestPath(id: string, memo: Map<string, number>, onPath: Set<string>): number {
    const cached = memo.get(id);
    if (cached !== undefined) return cached;
    const record = this.cache.get(id);
    if (!record) return 0;
    onPath.add(id);
    let depth = 0;
    for (const parentId of record.parentIds) {
      if (onPath.has(parentId)) continue;
      depth = Math.max(depth, 1 + this.longestPath(parentId, memo, onPath));
    }
    onPath.delete(id);
    memo.set(id, depth);
    return depth;
  }
  async getIntegrityFaults(): Promise<{ corruptFiles: string[]; danglingParents: Array<{ artifactId: string; parentId: string }> }> {
    await this.ensureLoaded();
    const danglingParents: Array<{ artifactId: string; parentId: string }> = [];
    for (const record of this.cache.values()) {
      for (const parentId of record.parentIds) {
        if (!this.cache.has(parentId)) danglingParents.push({ artifactId: record.artifactId, parentId });
      }
    }
    return { corruptFiles: [...this.corruptFiles], danglingParents };
  }
  async exportForRun(runId: string): Promise<LineageRecord[]> {
    await this.ensureLoaded();
    return Array.from(this.cache.values()).filter(r => r.runId === runId);
  }
  async getStats(): Promise<{ totalRecords: number; byProvenance: Record<Provenance, number>; maxDepth: number; avgParents: number; rootCount: number; corruptFiles: number; danglingParents: number; }> {
    await this.ensureLoaded();
    const records = Array.from(this.cache.values());
    const byProvenance: Record<Provenance, number> = { 'fresh-generation': 0, 'remix': 0, 'compost-promotion': 0, 'dream-recombination': 0, 'branch': 0, 'mutation': 0, 'perturbation-probe': 0, };
    let totalParents = 0;
    let rootCount = 0;
    for (const r of records) {
      byProvenance[r.provenance] = (byProvenance[r.provenance] ?? 0) + 1;
      totalParents += r.parentIds.length;
      if (r.parentIds.length === 0) rootCount++;
    }
    return {
      totalRecords: records.length,
      byProvenance,
      maxDepth: records.length > 0 ? Math.max(...await Promise.all(records.map(r => this.getDepth(r.artifactId)))) : 0,
      avgParents: records.length > 0 ? totalParents / records.length : 0,
      rootCount,
      corruptFiles: this.corruptFiles.length,
      danglingParents: (await this.getIntegrityFaults()).danglingParents.length,
    };
  }
  private async ensureLoaded(): Promise<void> {
    if (this.syncQueue) {
      this.rescanRequested = true;
      await this.syncQueue;
      return;
    }
    const run = (async () => {
      do {
        this.rescanRequested = false;
        await this.scanLineageDir();
      } while (this.rescanRequested);
    })();
    this.syncQueue = run;
    try {
      await run;
    } finally {
      if (this.syncQueue === run) this.syncQueue = null;
    }
  }
  private async scanLineageDir(): Promise<void> {
    let files: string[];
    try {
      files = await fs.readdir(this.lineageDir);
    } catch (err: unknown) {
      const code = (err as NodeJS.ErrnoException | null)?.code;
      if (code !== 'ENOENT') {
        Logger.warn('LineageTracker', `Could not read lineage dir (${code ?? 'error'}): ${err instanceof Error ? err.message : err}`);
      }
      return;
    }
    let newlyLoaded = 0;
    let newlyCorrupt = 0;
    for (const file of files) {
      if (!file.endsWith('.json') || this.loadedFiles.has(file) || this.corruptFileSet.has(file)) continue;
      let data: string;
      try {
        data = await fs.readFile(join(this.lineageDir, file), 'utf-8');
      } catch (readErr: unknown) {
        const code = (readErr as NodeJS.ErrnoException | null)?.code;
        if (code !== 'ENOENT') {
          Logger.warn('LineageTracker', `Temporarily unreadable lineage file ${file} (${code ?? 'error'}), will retry`);
        }
        continue;
      }
      try {
        const record = JSON.parse(data) as Partial<LineageRecord> | null;
        if (!record || typeof record.artifactId !== 'string' || !Array.isArray(record.parentIds) || !record.parentIds.every(p => typeof p === 'string')) {
          throw new Error('not a lineage record');
        }
        if (!this.cache.has(record.artifactId)) {
          this.cache.set(record.artifactId, record as LineageRecord);
        }
        this.loadedFiles.add(file);
        newlyLoaded += 1;
      } catch {
        this.corruptFileSet.add(file);
        this.corruptFiles.push(file);
        newlyCorrupt += 1;
      }
    }
    if (newlyCorrupt > 0) {
      Logger.warn('LineageTracker', `Skipped ${this.corruptFiles.length} unreadable lineage record(s): ${this.corruptFiles.join(', ')}`);
    }
    if (newlyLoaded > 0) {
      Logger.info('LineageTracker', `Loaded ${this.cache.size} lineage records`);
    }
  }
  private async persist(record: LineageRecord): Promise<void> {
    const filePath = this.assertSafeArtifactId(record.artifactId);
    await fs.mkdir(dirname(filePath), { recursive: true });
    await writeFileAtomic(filePath, JSON.stringify(record, null, 2));
  }
}
