import { afterEach, describe, expect, it, vi } from 'vitest';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { recordGovernedOutcome, type GovernedRecordInput } from '../../../src/cli/GovernedProjectRecord.js';
import { runCampaignCliJourney } from '../../../src/cli/CampaignCli.js';

describe('recording a governed generation', () => {
  let project: string;
  afterEach(() => { rmSync(project, { force: true, recursive: true }); });

  function fixture(step: string) {
    project = mkdtempSync(path.join(tmpdir(), 'sinter-record-'));
    const atelier = path.join(project, '.omx', 'atelier');
    mkdirSync(path.join(atelier, 'lessons'), { recursive: true });
    const input: GovernedRecordInput = {
      projectRoot: project, home: project, verifiedSource: 'code', prompt: 'test', domain: 'html',
      artifactDirectory: path.join(project, 'artifacts'),
      result: { operationId: 'one', roles: { generator: 'generator' },
        evaluation: { score: 0.8, identityValid: true, admissionEligible: true } } as GovernedRecordInput['result'],
      skip: new Set(['fitness', 'lineage', 'archive', 'gallery', 'piece-exemplar', 'trend', 'champion'].filter(s => s !== step)),
    };
    return { atelier, record: () => recordGovernedOutcome(input) };
  }

  it.each(['{"p5":', '[]', '{}\n{}', '{"html":{"mean":"broken"}}', ''])('preserves an unreadable champion map and retries after repair (%s)', async raw => {
    const { atelier, record } = fixture('champion');
    const file = path.join(atelier, 'governed-best.json');
    writeFileSync(file, raw);
    expect((await record()).failed).toEqual([expect.stringMatching(/^champion:/)]);
    expect(readFileSync(file, 'utf8')).toBe(raw);
    const p5 = { id: 'previous', dir: 'a', mean: 4.8 };
    writeFileSync(file, JSON.stringify({ p5 }));
    expect((await record()).recorded).toEqual(['champion']);
    expect(JSON.parse(readFileSync(file, 'utf8'))).toMatchObject({ html: { mean: 4 }, p5 });
    expect((await record()).alreadyRecorded).toContain('champion');
  });

  it('accepts a final trend row without a line terminator and appends exactly one standalone row', async () => {
    const { atelier, record } = fixture('trend');
    const file = path.join(atelier, 'lessons', 'trend.jsonl');
    writeFileSync(file, '{"operation_id":"prior"}');
    expect((await record()).recorded).toEqual(['trend']);
    expect((await record()).alreadyRecorded).toContain('trend');
    const rows = readFileSync(file, 'utf8').trim().split('\n').map(line => JSON.parse(line));
    expect(rows).toMatchObject([{ operation_id: 'prior' }, { score: 0.8 }]);
  });

  it('refuses to append to a damaged trend stream until repaired', async () => {
    const { atelier, record } = fixture('trend');
    const file = path.join(atelier, 'lessons', 'trend.jsonl');
    writeFileSync(file, '{"data":123}\n{');
    expect((await record()).failed).toEqual([expect.stringMatching(/^trend:.*line 2/i)]);
    expect(readFileSync(file, 'utf8')).toBe('{"data":123}\n{');
    writeFileSync(file, '{"data":123}\n');
    expect((await record()).recorded).toEqual(['trend']);
  });
});

describe('CLI campaign failure unwind', () => {
  const original = new Error('campaign refused');
  const release = new Error('release unavailable');
  const run = (releaseUnusedFunding: () => Promise<void>) => runCampaignCliJourney({
    assertGovernedInput: vi.fn(), assertOwnerReviewBriefCoverage: vi.fn(),
    startCampaign: vi.fn(async () => ({})), preflightOwnerReview: () => { throw original; },
    releaseUnusedFunding,
  } as never, { entryPoint: 'cli-compose', requestKey: 'test' } as never,
  { briefs: [] } as never, {} as never, {} as never, vi.fn());

  it('preserves the original error if cleanup succeeds', async () => {
    await expect(run(() => Promise.resolve())).rejects.toBe(original);
  });
  it.each(['sync', 'async'])('reports both errors when funding release fails (%s)', async mode => {
    await expect(run(() => {
      if (mode === 'sync') throw release;
      return Promise.reject(release);
    })).rejects.toMatchObject({ errors: [original, release], message: expect.stringMatching(/campaign refused.*funding release/i) });
  });
});
