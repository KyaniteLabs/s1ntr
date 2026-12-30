import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { EventStore } from './EventStore.js';
import type { CompostEvent, EventType, TimelineEntry, UndoResult, Branch, Snapshot } from './EventStore.js';
import { AssetStore } from './AssetStore.js';
import type { StoredAsset } from './AssetStore.js';
import type { Seed, DigestStats } from './types.js';
import { Logger } from '../utils/Logger.js';
export interface ProjectStoreConfig { projectRoot: string; dataDir?: string; dbFilename?: string; snapshotInterval?: number; }
export interface ProjectInitResult { isNew: boolean; dbPath: string; objectsDir: string; stats: ReturnType<EventStore['getStats']>; }
export interface FormattedTimeline { entries: TimelineEntry[]; totalCount: number; branchName: string; }
export class ProjectStore {
  private readonly eventStore: EventStore;
  private readonly assetStore: AssetStore;
  private readonly projectRoot: string;
  private initialized = false;
  private wasNew = false;
  constructor(config: ProjectStoreConfig) {
    this.projectRoot = config.projectRoot;
    const dirName = config.dataDir ?? '.sinter';
    const dbPath = join(config.projectRoot, dirName, config.dbFilename ?? 'project.sinter');
    this.wasNew = !existsSync(dbPath);
    this.eventStore = new EventStore({ projectRoot: config.projectRoot, dataDir: config.dataDir, dbFilename: config.dbFilename, snapshotInterval: config.snapshotInterval, });
    this.assetStore = new AssetStore(this.eventStore);
  }
  private ensureInit(): void {
    if (!this.initialized) { throw new Error('ProjectStore not initialized. Call init() first.'); }
  }
  init(): ProjectInitResult {
    const isNew = this.wasNew;
    this.eventStore.init();
    this.initialized = true;
    Logger.info('ProjectStore', isNew ? 'Created new project store' : 'Opened existing project store');
    return { isNew, dbPath: this.eventStore.getDbPath(), objectsDir: this.eventStore.getObjectsDir(), stats: this.eventStore.getStats(), };
  }
  recordHeapAdd(files: string[], totalBytes: number): CompostEvent {
    this.ensureInit();
    return this.eventStore.append('heap_add', { files, totalBytes, fileCount: files.length });
  }
  recordDigestStart(filePaths: string[]): CompostEvent {
    this.ensureInit();
    return this.eventStore.append('digest_start', { fileCount: filePaths.length, files: filePaths, });
  }
  recordDigestEnd(stats: DigestStats, seeds: Seed[]): CompostEvent {
    this.ensureInit();
    return this.eventStore.append('digest_end', {
      filesProcessed: stats.filesProcessed,
      totalBytes: stats.totalBytes,
      fragmentCount: stats.fragmentCount,
      collisionCount: stats.collisionCount,
      seedsPromoted: stats.seedsPromoted,
      domains: stats.domains,
      durationMs: stats.durationMs,
      seedIds: seeds.map(s => s.id),
      seedScores: seeds.map(s => ({ id: s.id, score: s.score })),
    });
  }
  recordSeedPromotion(seed: Seed): CompostEvent {
    this.ensureInit();
    return this.eventStore.append('seed_promote', {
      seedId: seed.id,
      content: seed.content.slice(0, 200), // First 200 chars for the timeline
      score: seed.score,
      domains: seed.source.domains,
      collisionType: seed.source.collisionType,
    });
  }
  recordSeedPrune(count: number, retentionDays: number): CompostEvent {
    this.ensureInit();
    return this.eventStore.append('seed_prune', { count, retentionDays });
  }
  recordSoupStart(populationSize: number): CompostEvent {
    this.ensureInit();
    return this.eventStore.append('soup_start', { populationSize });
  }
  recordSoupStop(totalCycles: number, totalSeedsPromoted: number): CompostEvent {
    this.ensureInit();
    return this.eventStore.append('soup_stop', { totalCycles, totalSeedsPromoted });
  }
  recordSoupCycle(cycle: number, score: number, promoted: boolean, domains: [string, string]): CompostEvent {
    this.ensureInit();
    return this.eventStore.append('soup_cycle', { cycle, score, promoted, domains });
  }
  recordEntropyHarvest(result: { seed: number; quality: string; source: string; phrase?: string }): CompostEvent {
    this.ensureInit();
    return this.eventStore.append('entropy_harvest', { seed: result.seed, quality: result.quality, source: result.source, phrase: result.phrase, });
  }
  recordEntropyFallback(result: { seed: number; quality: string; source: string; phrase?: string }): CompostEvent {
    this.ensureInit();
    return this.eventStore.append('entropy_fallback', { seed: result.seed, quality: result.quality, source: result.source, phrase: result.phrase, });
  }
  recordSeedUse(seedId: string, functionName: string, useCount: number): CompostEvent {
    this.ensureInit();
    return this.eventStore.append('seed_use', { seedId, functionName, useCount });
  }
  storeAsset(filePath: string): StoredAsset {
    this.ensureInit();
    return this.assetStore.storeFile(filePath);
  }
  storeAssetContent(content: Buffer | string, filename: string, type: string): StoredAsset {
    this.ensureInit();
    return this.assetStore.storeContent(content, filename, type);
  }
  getAssetContent(hash: string): Buffer | null {
    this.ensureInit();
    return this.assetStore.getContent(hash);
  }
  getTimeline(options: { limit?: number; offset?: number; branch?: string } = {}): FormattedTimeline {
    this.ensureInit();
    const branch = options.branch ?? this.eventStore.getActiveBranch();
    const entries = this.eventStore.timeline({ branch, limit: options.limit ?? 50, offset: options.offset ?? 0, });
    return { entries, totalCount: this.eventStore.getEventCount(branch), branchName: branch, };
  }
  getEventsByType(type: EventType, limit?: number): CompostEvent[] {
    this.ensureInit();
    return this.eventStore.queryEvents({ type, limit });
  }
  getEventsInRange(from: string, to: string, limit?: number): CompostEvent[] {
    this.ensureInit();
    return this.eventStore.queryEvents({ fromTimestamp: from, toTimestamp: to, limit });
  }
  getRecentDigests(count: number): CompostEvent[] { return this.getEventsByType('digest_end', count); }
  saveSnapshot(seeds: Seed[], heapSize: number, extraState?: Record<string, unknown>): void {
    this.ensureInit();
    this.eventStore.saveSnapshot({ seedCount: seeds.length, heapSize, seedIds: seeds.map(s => s.id), seedScores: seeds.map(s => ({ id: s.id, score: s.score })), ...extraState, });
    this.eventStore.append('snapshot', { seedCount: seeds.length, heapSize, });
  }
  getLatestSnapshot(): Snapshot | null {
    this.ensureInit();
    return this.eventStore.getLatestSnapshot();
  }
  createBranch(name: string, description?: string): Branch {
    this.ensureInit();
    return this.eventStore.createBranch(name, description);
  }
  switchBranch(name: string): void {
    this.ensureInit();
    this.eventStore.switchBranch(name);
  }
  listBranches(): Branch[] {
    this.ensureInit();
    return this.eventStore.listBranches();
  }
  deleteBranch(name: string): void {
    this.ensureInit();
    this.eventStore.deleteBranch(name);
  }
  getActiveBranch(): string { return this.eventStore.getActiveBranch(); }
  undo(): UndoResult {
    this.ensureInit();
    return this.eventStore.undo();
  }
  getStats(): ReturnType<EventStore['getStats']> {
    this.ensureInit();
    return this.eventStore.getStats();
  }
  getStatusSummary(): string {
    const stats = this.getStats();
    const branch = this.getActiveBranch();
    const lines = [
      `Project: ${this.projectRoot}`,
      `Branch: ${branch}`,
      `Events: ${stats.activeEvents} active (${stats.undoneEvents} undone)`,
      `Branches: ${stats.branchCount}`,
      `Snapshots: ${stats.snapshotCount}`,
      `Assets: ${stats.assetCount} (${formatBytes(stats.dbSizeBytes)} database)`,
      `Time range: ${stats.oldestEvent ?? 'no events'} → ${stats.newestEvent ?? 'now'}`,
    ];
    const typeEntries = Object.entries(stats.eventTypes);
    if (typeEntries.length > 0) {
      lines.push('');
      lines.push('Event breakdown:');
      for (const [type, count] of typeEntries.sort((a, b) => b[1] - a[1])) {
        lines.push(`  ${type}: ${count}`);
      }
    }
    return lines.join('\n');
  }
  close(): void {
    if (this.initialized) {
      try {
        this.eventStore.applyRetention();
      } finally {
        try {
          this.eventStore.close();
        } finally {
          this.initialized = false;
        }
      }
    }
  }
  getEventStore(): EventStore { return this.eventStore; }
  getAssetStore(): AssetStore { return this.assetStore; }
}
function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}
