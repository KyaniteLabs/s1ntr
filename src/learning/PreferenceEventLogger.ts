/**
 * PreferenceEventLogger — Phase 13E
 *
 * Captures user preference actions (pin, favorite, branch, compost,
 * more-like-this, less-like-this, pairwise) as structured data persisted
 * through SinterFS. This is the taste-learning signal pipeline.
 */

import { promises as fs } from 'fs';
import { randomUUID } from 'node:crypto';
import { writeFileAtomic } from '../utils/atomicWrite.js';
import { dirname, join } from 'path';
import { homedir } from 'os';
import { Logger } from '../utils/Logger.js';
import type { PreferenceAction, PreferenceRecord } from '../emergence/types.js';

export interface PreferenceEventLoggerConfig {
  /** Directory for preference event logs (default: ~/.sinter/preferences/) */
  prefDir?: string;
}

const DEFAULT_PREF_DIR = join(homedir(), '.sinter', 'preferences');

const ACTIONS = new Set<PreferenceAction>([
  'pin', 'favorite', 'branch', 'compost', 'more-like-this', 'less-like-this',
  'pairwise-a', 'pairwise-b', 'reject', 'score-gap',
]);

function assertPreference(value: unknown): asserts value is PreferenceRecord {
  const row = value as Partial<PreferenceRecord> | null;
  if (!row?.action || !ACTIONS.has(row.action)
    || typeof row.artifactId !== 'string' || !row.artifactId.trim()
    || typeof row.capturedAt !== 'string' || !Number.isFinite(Date.parse(row.capturedAt))
    || (row.sessionId !== undefined && typeof row.sessionId !== 'string')
    || (row.comparedTo !== undefined && typeof row.comparedTo !== 'string')
    || ((row.action === 'pairwise-a' || row.action === 'pairwise-b')
      && (!row.comparedTo?.trim() || row.artifactId === row.comparedTo))) {
    throw new Error('Invalid preference event');
  }
}

export class PreferenceEventLogger {
  private readonly prefDir: string;
  private events: PreferenceRecord[] = [];
  private corruptedFiles: string[] = [];
  private loaded = false;
  private loading?: Promise<void>;

  constructor(config: PreferenceEventLoggerConfig = {}) {
    this.prefDir = config.prefDir ?? DEFAULT_PREF_DIR;
  }

  /**
   * Log a user preference action.
   */
  async log(params: {
    action: PreferenceAction;
    artifactId: string;
    comparedTo?: string;
    sessionId?: string;
  }): Promise<PreferenceRecord> {
    await this.ensureLoaded();

    const record: PreferenceRecord = {
      action: params.action,
      artifactId: params.artifactId,
      comparedTo: params.comparedTo,
      sessionId: params.sessionId,
      capturedAt: new Date().toISOString(),
    };

    assertPreference(record);
    await this.persist(record);
    this.events.push(record);

    Logger.info('PreferenceEventLogger', `${params.action} on ${params.artifactId}${params.comparedTo ? ` vs ${params.comparedTo}` : ''}`);
    return { ...record };
  }

  /**
   * Get all preference events, optionally filtered.
   */
  async getEvents(filter?: {
    artifactId?: string;
    action?: PreferenceAction;
    sessionId?: string;
    since?: string;
  }): Promise<PreferenceRecord[]> {
    await this.ensureLoaded();

    let results = this.events;

    if (filter?.artifactId) {
      results = results.filter(e => e.artifactId === filter.artifactId);
    }
    if (filter?.action) {
      results = results.filter(e => e.action === filter.action);
    }
    if (filter?.sessionId) {
      results = results.filter(e => e.sessionId === filter.sessionId);
    }
    if (filter?.since) {
      const sinceDate = new Date(filter.since);
      results = results.filter(e => new Date(e.capturedAt) >= sinceDate);
    }

    return results.map(record => ({ ...record }));
  }

  /**
   * Get pairwise comparison records — the strongest taste signal.
   */
  async getPairwiseComparisons(sessionId?: string): Promise<Array<{
    winner: string;
    loser: string;
    capturedAt: string;
  }>> {
    const events = await this.getEvents({ sessionId });
    const comparisons: Array<{ winner: string; loser: string; capturedAt: string }> = [];
    for (const event of events) {
      if (!event.comparedTo || (event.action !== 'pairwise-a' && event.action !== 'pairwise-b')) continue;
      const firstWon = event.action === 'pairwise-a';
      comparisons.push({
        winner: firstWon ? event.artifactId : event.comparedTo,
        loser: firstWon ? event.comparedTo : event.artifactId,
        capturedAt: event.capturedAt,
      });
    }
    return comparisons;
  }

  /**
   * Get the preference count per artifact (for ranking bias).
   */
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
      if (!counts.has(id)) {
        counts.set(id, { positive: 0, negative: 0 });
      }
      const count = counts.get(id)!;

      if (positiveActions.has(event.action)) count.positive++;
      if (negativeActions.has(event.action)) count.negative++;

      // Also count the "loser" in pairwise
      if (event.action === 'pairwise-a' && event.comparedTo) {
        if (!counts.has(event.comparedTo)) {
          counts.set(event.comparedTo, { positive: 0, negative: 0 });
        }
        counts.get(event.comparedTo)!.negative++;
      }
    }

    return counts;
  }

  /**
   * Export all events for a session (used by CLI export command).
   */
  async exportSession(sessionId: string): Promise<PreferenceRecord[]> {
    return this.getEvents({ sessionId });
  }

  /**
   * Export all events as a taste-learning dataset.
   */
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
      positiveFeedback: this.events
        .filter(e => positiveActions.has(e.action))
        .map(e => ({ artifactId: e.artifactId, action: e.action })),
      negativeFeedback: this.events
        .filter(e => negativeActions.has(e.action))
        .map(e => ({ artifactId: e.artifactId, action: e.action })),
      totalEvents: this.events.length,
    };
  }

  /**
   * Get statistics.
   */
  async getStats(): Promise<{
    totalEvents: number;
    byAction: Record<PreferenceAction, number>;
    uniqueArtifacts: number;
    pairwiseCount: number;
  }> {
    await this.ensureLoaded();

    const byAction: Record<string, number> = {};
    const artifacts = new Set<string>();
    let pairwiseCount = 0;

    for (const event of this.events) {
      byAction[event.action] = (byAction[event.action] ?? 0) + 1;
      artifacts.add(event.artifactId);
      if (event.action === 'pairwise-a' || event.action === 'pairwise-b') {
        pairwiseCount++;
      }
    }

    return {
      totalEvents: this.events.length,
      byAction: byAction as Record<PreferenceAction, number>,
      uniqueArtifacts: artifacts.size,
      pairwiseCount,
    };
  }

  private async ensureLoaded(): Promise<void> {
    if (this.loaded) return;
    this.loading ??= this.loadExisting();
    await this.loading;
    this.loaded = true;
  }

  /**
   * Preference files that failed to read or parse on load. Corrupted files are
   * skipped, never fatal; this makes the loss visible to callers.
   */
  async getCorruptedFiles(): Promise<string[]> {
    await this.ensureLoaded();
    return [...this.corruptedFiles];
  }

  private async loadExisting(): Promise<void> {
    let files: string[];
    try {
      files = await fs.readdir(this.prefDir);
    } catch (err) {
      // Directory doesn't exist yet: nothing to load. Other errors are real.
      if ((err as NodeJS.ErrnoException).code !== 'ENOENT') {
        Logger.warn('PreferenceEventLogger', `Could not read preference dir ${this.prefDir}:`, err);
      }
      files = [];
    }
    for (const file of files) {
      if (!file.endsWith('.json')) continue;
      try {
        const data = await fs.readFile(join(this.prefDir, file), 'utf-8');
        const record: unknown = JSON.parse(data);
        assertPreference(record);
        this.events.push(record);
      } catch (err) {
        this.corruptedFiles.push(file);
        Logger.warn('PreferenceEventLogger', `Skipping corrupted preference file ${file}:`, err);
      }
    }
    // Sort by timestamp
    this.events.sort((a, b) => new Date(a.capturedAt).getTime() - new Date(b.capturedAt).getTime());
    Logger.info(
      'PreferenceEventLogger',
      `Loaded ${this.events.length} preference events (${this.corruptedFiles.length} corrupted skipped)`,
    );
  }

  private async persist(record: PreferenceRecord): Promise<void> {
    const timestamp = new Date(record.capturedAt).toISOString().replace(/[:.]/g, '-');
    const filePath = join(this.prefDir, `${record.action}-${timestamp}-${randomUUID()}.json`);
    await fs.mkdir(dirname(filePath), { recursive: true });
    await writeFileAtomic(filePath, JSON.stringify(record, null, 2));
  }
}
