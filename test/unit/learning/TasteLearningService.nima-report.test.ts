/**
 * The NIMA enrichment report belongs to the call that produced it. It used to be
 * cached on the instance, so concurrent calls on one service mixed reports.
 */
import { describe, it, expect } from 'vitest';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { TasteLearningService, type NimaScorer } from '../../../src/learning/TasteLearningService.js';

interface EnrichmentResult { report: { status: string } }

describe('TasteLearningService NIMA report is per call', () => {
  it('two interleaved calls each see their own report', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'taste-nima-report-'));
    const nima: NimaScorer = { isAvailable: async () => false, score: async () => null };
    const service = new TasteLearningService({ getProjectRoot: () => dir } as never, { nima, previewProvider: {} as never });
    const enrich = (entries: unknown[]) => (service as unknown as {
      enrichWithNimaReport(entries: unknown[]): Promise<EnrichmentResult>;
    }).enrichWithNimaReport(entries);

    const [empty, unavailable] = await Promise.all([enrich([]), enrich([{}])]);

    expect(empty.report.status).toBe('empty');
    expect(unavailable.report.status).toBe('unavailable');
    rmSync(dir, { recursive: true, force: true });
  });
});
