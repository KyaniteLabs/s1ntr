import { promises as fs } from 'fs';
import { randomUUID } from 'node:crypto';
import { writeFileAtomic } from '../utils/atomicWrite.js';
import { dirname, join } from 'path';
import { homedir } from 'os';
import { Logger } from '../utils/Logger.js';
import type { PreferenceAction, PreferenceRecord } from '../emergence/types.js';
export interface PreferenceEventLoggerConfig { prefDir?: string; }
const DEFAULT_PREF_DIR = join(homedir(), '.sinter', 'preferences');
export class PreferenceEventLogger {
  private readonly prefDir: string;
  private events: PreferenceRecord[] = [];
  private corruptedFiles: string[] = [];
  private loadedFiles = new Set<string>();
  private corruptedFileSet = new Set<string>();
  private syncQueue: Promise<void> | null = null;
  private rescanRequested = false;
  private initialLoadLogged = false;
  constructor(config: PreferenceEventLoggerConfig = {}) { this.prefDir = config.prefDir ?? DEFAULT_PREF_DIR; }
  async log(params: { action: PreferenceAction; artifactId: string; comparedTo?: string; sessionId?: string; }): Promise<PreferenceRecord> {
    await this.ensureLoaded();
    const record: PreferenceRecord = { action: params.action, artifactId: params.artifactId, comparedTo: params.comparedTo, sessionId: params.sessionId, capturedAt: new Date().toISOString(), };
    const fileName = await this.persist(record);
    if (!this.loadedFiles.has(fileName)) {
      this.loadedFiles.add(fileName);
      this.events.push(record);
      this.events.sort((a, b) => new Date(a.capturedAt).getTime() - new Date(b.capturedAt).getTime());
    }
    Logger.info('PreferenceEventLogger', `${params.action} on ${params.artifactId}${params.comparedTo ? ` vs ${params.comparedTo}` : ''}`);
    return record;
  }
  async getEvents(filter?: { artifactId?: string; action?: PreferenceAction; sessionId?: string; since?: string; }): Promise<PreferenceRecord[]> {
    await this.ensureLoaded();
    let results = this.events;
    if (filter?.artifactId) { results = results.filter(e => e.artifactId === filter.artifactId); }
    if (filter?.action) { results = results.filter(e => e.action === filter.action); }
    if (filter?.sessionId) { results = results.filter(e => e.sessionId === filter.sessionId); }
    if (filter?.since) {
      const sinceDate = new Date(filter.since);
      results = results.filter(e => new Date(e.capturedAt) >= sinceDate);
    }
    return results.map(e => ({ ...e }));
  }
  async getPairwiseComparisons(sessionId?: string): Promise<Array<{ winner: string; loser: string; capturedAt: string; }>> {
    const pairwiseEvents = await this.getEvents({ action: 'pairwise-a' as PreferenceAction, sessionId, });
    const pairedB = await this.getEvents({ action: 'pairwise-b' as PreferenceAction, sessionId, });
    const comparisons: Array<{ winner: string; loser: string; capturedAt: string }> = [];
    for (const event of pairwiseEvents) {
      if (!event.comparedTo) continue;
      comparisons.push({ winner: event.artifactId, loser: event.comparedTo, capturedAt: event.capturedAt, });
    }
    for (const event of pairedB) {
      if (!event.comparedTo) continue;
      comparisons.push({ winner: event.comparedTo, loser: event.artifactId, capturedAt: event.capturedAt, });
    }
    return comparisons;
  }
  async getPreferenceCounts(): Promise<Map<string, { positive: number; negative: number }>> {
    await this.ensureLoaded();
    const counts = new Map<string, { positive: number; negative: number }>();
    const positiveActions: Set<PreferenceAction> = new Set(['pin', 'favorite', 'more-like-this', 'pairwise-a']);
    const negativeActions: Set<PreferenceAction> = new Set(['less-like-this', 'reject']);
    for (const event of this.events) {
      if (event.action === 'pairwise-b') {
        if (!event.comparedTo) continue;
        for (const id of [event.artifactId, event.comparedTo]) {
          if (!counts.has(id)) counts.set(id, { positive: 0, negative: 0 });
        }
        counts.get(event.comparedTo)!.positive++;
        counts.get(event.artifactId)!.negative++;
        continue;
      }
      const id = event.artifactId;
      if (!counts.has(id)) { counts.set(id, { positive: 0, negative: 0 }); }
      const count = counts.get(id)!;
      if (positiveActions.has(event.action)) count.positive++;
      if (negativeActions.has(event.action)) count.negative++;
      if (event.action === 'pairwise-a' && event.comparedTo) {
        if (!counts.has(event.comparedTo)) { counts.set(event.comparedTo, { positive: 0, negative: 0 }); }
        counts.get(event.comparedTo)!.negative++;
      }
    }
    return counts;
  }
  async exportSession(sessionId: string): Promise<PreferenceRecord[]> { return this.getEvents({ sessionId }); }
  async exportDataset(): Promise<{
    pairwiseComparisons: Array<{ winner: string; loser: string }>;
    positiveFeedback: Array<{ artifactId: string; action: PreferenceAction }>;
    negativeFeedback: Array<{ artifactId: string; action: PreferenceAction }>;
    totalEvents: number;
  }> {
    await this.ensureLoaded();
    const comparisons = await this.getPairwiseComparisons();
    const positiveActions: Set<PreferenceAction> = new Set(['pin', 'favorite', 'more-like-this']);
    const negativeActions: Set<PreferenceAction> = new Set(['less-like-this', 'reject']);
    return {
      pairwiseComparisons: comparisons.map(c => ({ winner: c.winner, loser: c.loser })),
      positiveFeedback: this.events .filter(e => positiveActions.has(e.action)) .map(e => ({ artifactId: e.artifactId, action: e.action })),
      negativeFeedback: this.events .filter(e => negativeActions.has(e.action)) .map(e => ({ artifactId: e.artifactId, action: e.action })),
      totalEvents: this.events.length,
    };
  }
  async getStats(): Promise<{ totalEvents: number; byAction: Record<PreferenceAction, number>; uniqueArtifacts: number; pairwiseCount: number; }> {
    await this.ensureLoaded();
    const byAction: Record<string, number> = {};
    const artifacts = new Set<string>();
    let pairwiseCount = 0;
    for (const event of this.events) {
      byAction[event.action] = (byAction[event.action] ?? 0) + 1;
      artifacts.add(event.artifactId);
      if (event.action === 'pairwise-a' || event.action === 'pairwise-b') { pairwiseCount++; }
    }
    return { totalEvents: this.events.length, byAction: byAction as Record<PreferenceAction, number>, uniqueArtifacts: artifacts.size, pairwiseCount, };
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
        await this.runSyncNewFiles();
      } while (this.rescanRequested);
      if (!this.initialLoadLogged) {
        this.initialLoadLogged = true;
        Logger.info(
          'PreferenceEventLogger',
          `Loaded ${this.events.length} preference events (${this.corruptedFiles.length} corrupted skipped)`,
        );
      }
    })();
    this.syncQueue = run;
    try {
      await run;
    } finally {
      if (this.syncQueue === run) this.syncQueue = null;
    }
  }
  async getCorruptedFiles(): Promise<string[]> {
    await this.ensureLoaded();
    return [...this.corruptedFiles];
  }
  private async runSyncNewFiles(): Promise<void> {
    let files: string[];
    try {
      files = await fs.readdir(this.prefDir);
    } catch (err) {
      if ((err as NodeJS.ErrnoException).code !== 'ENOENT') {
        Logger.warn('PreferenceEventLogger', `Could not read preference dir ${this.prefDir}:`, err);
      }
      return;
    }
    let added = false;
    for (const file of files) {
      if (!file.endsWith('.json') || this.loadedFiles.has(file) || this.corruptedFileSet.has(file)) continue;
      let data: string;
      try {
        data = await fs.readFile(join(this.prefDir, file), 'utf-8');
      } catch (err) {
        Logger.warn('PreferenceEventLogger', `Temporarily unreadable preference file ${file} (will retry):`, err);
        continue;
      }
      let record: PreferenceRecord;
      try {
        record = JSON.parse(data) as PreferenceRecord;
        if (!record || typeof record !== 'object' || typeof record.action !== 'string') {
          throw new SyntaxError('Invalid preference record shape');
        }
      } catch (err) {
        this.corruptedFileSet.add(file);
        this.corruptedFiles.push(file);
        Logger.warn('PreferenceEventLogger', `Skipping corrupted preference file ${file}:`, err);
        continue;
      }
      if (this.loadedFiles.has(file)) continue;
      this.events.push(record);
      this.loadedFiles.add(file);
      added = true;
    }
    if (added) {
      this.events.sort((a, b) => new Date(a.capturedAt).getTime() - new Date(b.capturedAt).getTime());
    }
  }
  private async persist(record: PreferenceRecord): Promise<string> {
    const timestamp = new Date(record.capturedAt).toISOString().replace(/[:.]/g, '-');
    const fileName = `${record.action}-${timestamp}-${randomUUID()}.json`;
    const filePath = join(this.prefDir, fileName);
    await fs.mkdir(dirname(filePath), { recursive: true });
    await writeFileAtomic(filePath, JSON.stringify(record, null, 2));
    return fileName;
  }
}
