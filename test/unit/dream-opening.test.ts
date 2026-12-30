/**
 * S1NTR DREAM-first opening — selection contract (src/dreaming/DreamOpening.ts).
 *
 * Every archive entry / queue task here is a FIXTURE built in-memory. These tests
 * prove ordering, eligibility, seen-state and failure behaviour only; they do not
 * establish a real creative workflow (spec: "Fixtures test ordering and failures").
 */
import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {
  collectDreamOpeningCandidates,
  dreamOutputId,
  markDreamSeen,
  rankDreamOpeningCandidates,
  readDreamQueueTasksReadOnly,
  readDreamSeen,
  resolveDreamSeenPath,
  selectDreamOpening,
  sha256Hex,
  type DreamOpeningCandidate,
  type DreamOpeningSource,
} from '../../src/dreaming/DreamOpening.js';
import type { ArchiveEntry } from '../../src/emergence/types.js';
import type { DreamTask } from '../../src/dreaming/DreamQueue.js';

const sha = (s: string) => crypto.createHash('sha256').update(s).digest('hex');

/** A finished DREAM output: archive entry (score + exact source) + its queue task. */
function fixture(opts: {
  digest?: string;
  code?: string;
  score: number;
  runId: string;
  completedAt: string;
  domain?: string;
  entryId?: string;
  withTask?: boolean;
  lineageRunId?: string;
}): { entry: ArchiveEntry; task?: DreamTask } {
  const code = opts.code ?? `// dream ${opts.digest ?? opts.runId} ${opts.score}\n`;
  const digest = opts.digest ?? sha(code);
  const entry = {
    id: opts.entryId ?? `artifact-${digest.slice(0, 8)}`,
    artifactRef: { uri: `sinter://${digest}` },
    descriptor: {},
    lineage: { artifactId: `a-${digest.slice(0, 8)}`, parentIds: [], provenance: 'dream', createdAt: opts.completedAt, runId: opts.lineageRunId },
    qualityScore: opts.score,
    signals: { novelty: 0.5, rarity: 0.5, diversity: 0.5, surprise: 0.5, coherence: 0.5 },
    archivedAt: '2026-01-01T00:00:00.000Z',
    dreamAdmission: {
      admissionEligible: true as const,
      artifactDigest: digest,
      evidenceDigest: sha(`evidence-${digest}`),
      artifact: { domain: (opts.domain ?? 'p5') as never, prompt: 'fixture', code },
    },
  } as unknown as ArchiveEntry;
  const task: DreamTask | undefined = opts.withTask === false ? undefined : {
    id: opts.runId,
    kind: 'composition',
    strategy: 'elite-x-elite',
    sources: [],
    priority: 1,
    status: 'completed',
    result: {
      candidateDescriptor: [],
      parentIds: [],
      composition: { artifactDigest: digest } as never,
    },
    enqueuedAt: opts.completedAt,
    startedAt: opts.completedAt,
    completedAt: opts.completedAt,
  };
  return { entry, task };
}

function source(items: Array<ReturnType<typeof fixture>>, extra: Partial<DreamOpeningSource> = {}): DreamOpeningSource {
  return {
    entries: items.map(i => i.entry),
    tasks: items.map(i => i.task).filter((t): t is DreamTask => Boolean(t)),
    queueCorrupt: false,
    ...extra,
  };
}

const id = (f: ReturnType<typeof fixture>) => dreamOutputId(f.entry.dreamAdmission!.artifactDigest);

describe('DreamOpening: fresh opening', () => {
  it('newest run wins even when an older run scored higher (0.80 new beats 0.95 old)', () => {
    const older = fixture({ score: 0.95, runId: 'run-old', completedAt: '2026-11-20T10:00:00.000Z' });
    const newer = fixture({ score: 0.8, runId: 'run-new', completedAt: '2026-11-21T10:00:00.000Z' });
    const s = selectDreamOpening(source([older, newer]), []);
    expect(s.state).toBe('selected');
    expect(s.candidate?.outputId).toBe(id(newer));
    expect(s.candidate?.score).toBe(0.8);
    expect(s.eligible).toBe(2);
    expect(s.unseenRemaining).toBe(2);
  });

  it('within a run the highest eligible output score wins; input order does not matter', () => {
    const t = '2026-11-21T10:00:00.000Z';
    const low = fixture({ score: 0.4, runId: 'run-new', completedAt: t, lineageRunId: 'run-new' });
    const high = fixture({ score: 0.9, runId: 'task-b', completedAt: t, lineageRunId: 'run-new' });
    const a = selectDreamOpening(source([low, high]), []).candidate?.outputId;
    const b = selectDreamOpening(source([high, low]), []).candidate?.outputId;
    expect(a).toBe(id(high));
    expect(b).toBe(id(high));
  });

  it('a parent Create score cannot reverse the result (only the output score is read)', () => {
    const parentScored = fixture({ score: 0.3, runId: 'run-a', completedAt: '2026-11-21T10:00:00.000Z' });
    parentScored.task!.sources = [{ id: 'parent', descriptor: [], quality: 0.99 }];
    const plain = fixture({ score: 0.6, runId: 'run-b', completedAt: '2026-11-21T10:00:00.000Z' });
    expect(selectDreamOpening(source([parentScored, plain]), []).candidate?.outputId).toBe(id(plain));
  });

  it('runs tied on completion time are pooled after the newest run; order is repeatable', () => {
    const t = '2026-11-21T10:00:00.000Z';
    const a = fixture({ score: 0.7, runId: 'run-x', completedAt: t, code: 'code-a' });
    const b = fixture({ score: 0.7, runId: 'run-y', completedAt: '2026-11-21T10:00:01.000Z', code: 'code-b' });
    const c = fixture({ score: 0.7, runId: 'run-z', completedAt: t, code: 'code-c' });
    const ranked = rankDreamOpeningCandidates(collectDreamOpeningCandidates(source([b, c, a])).candidates);
    // run-y completed latest → first; run-x and run-z tie → pooled, stable by run id
    expect(ranked.map(r => r.runId)).toEqual(['run-y', 'run-x', 'run-z']);
    const again = rankDreamOpeningCandidates(collectDreamOpeningCandidates(source([c, a, b])).candidates);
    expect(again.map(r => r.outputId)).toEqual(ranked.map(r => r.outputId));
  });
});

describe('DreamOpening: eligibility and gaps', () => {
  const base = () => fixture({ score: 0.5, runId: 'run-1', completedAt: '2026-11-21T10:00:00.000Z' });

  it('digest mismatch (score not belonging to this source) is ineligible', () => {
    const f = base();
    f.entry.dreamAdmission!.artifact.code += '// edited after scoring';
    const r = collectDreamOpeningCandidates(source([f]));
    expect(r.candidates).toHaveLength(0);
    expect(r.gaps).toContainEqual({ reason: 'digest-mismatch', count: 1 });
  });

  it('missing / out-of-scale score is ineligible and never manufactured', () => {
    const f = base();
    (f.entry as unknown as { qualityScore: number }).qualityScore = Number.NaN;
    const g = base();
    (g.entry as unknown as { qualityScore: unknown }).qualityScore = undefined;
    const r = collectDreamOpeningCandidates(source([f, g]));
    expect(r.candidates).toHaveLength(0);
    expect(r.gaps).toContainEqual({ reason: 'unscored', count: 2 });
  });

  it('no queue task and no lineage runId → gap, no fabricated run grouping', () => {
    const f = base();
    const r = collectDreamOpeningCandidates(source([f], { tasks: [] }));
    expect(r.candidates).toHaveLength(0);
    expect(r.gaps).toContainEqual({ reason: 'no-run', count: 1 });
    const withLineage = base();
    withLineage.entry.lineage.runId = 'run-1';
    const r2 = collectDreamOpeningCandidates(source([withLineage], { tasks: [] }));
    expect(r2.candidates).toHaveLength(0);
    expect(r2.gaps).toContainEqual({ reason: 'no-completion-time', count: 1 });
  });

  it('audio / unknown domains are not presented as if heard; plain Creates are ignored', () => {
    const audio = fixture({ score: 0.9, runId: 'r', completedAt: '2026-11-21T10:00:00.000Z', domain: 'tone' });
    const plain = base();
    delete (plain.entry as unknown as { dreamAdmission?: unknown }).dreamAdmission;
    const r = collectDreamOpeningCandidates(source([audio, plain]));
    expect(r.candidates).toHaveLength(0);
    expect(r.gaps).toEqual([{ reason: 'unrenderable-domain', count: 1 }]);
  });

  it('duplicate references to the identical output count once', () => {
    const a = base();
    const dup = { ...a, entry: { ...a.entry, id: 'alias-entry' } };
    const r = collectDreamOpeningCandidates(source([a, dup]));
    expect(r.candidates).toHaveLength(1);
    expect(r.gaps).toContainEqual({ reason: 'duplicate', count: 1 });
  });

  it('empty archive → no-candidates; exhausted → exhausted; both without a retry loop', () => {
    expect(selectDreamOpening(source([]), []).state).toBe('no-candidates');
    const f = base();
    const seen = [f.entry.dreamAdmission!.artifactDigest];
    const s = selectDreamOpening(source([f]), seen);
    expect(s.state).toBe('exhausted');
    expect(s.candidate).toBeNull();
    expect(s.unseenRemaining).toBe(0);
  });

  it('corrupt queue → no tasks, a recorded gap, and the file is never renamed', () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'dream-opening-'));
    try {
      const q = path.join(dir, 'queue.json');
      fs.writeFileSync(q, '{ not json');
      const before = fs.readdirSync(dir);
      const r = readDreamQueueTasksReadOnly(q);
      expect(r).toEqual({ tasks: [], corrupt: true });
      expect(fs.readdirSync(dir)).toEqual(before);
      const s = selectDreamOpening(source([base()], { tasks: r.tasks, queueCorrupt: r.corrupt }), []);
      // No queue → no run grouping either: no candidate, both gaps recorded, no retry loop.
      expect(s.state).toBe('no-candidates');
      expect(s.gaps).toContainEqual({ reason: 'corrupt-queue', count: 1 });
      expect(s.gaps).toContainEqual({ reason: 'no-run', count: 1 });
      expect(readDreamQueueTasksReadOnly(path.join(dir, 'missing.json'))).toEqual({ tasks: [], corrupt: false });
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });
});

describe('DreamOpening: replay and seen state', () => {
  let dir: string;
  let seenPath: string;
  beforeAll(() => { dir = fs.mkdtempSync(path.join(os.tmpdir(), 'dream-seen-')); seenPath = path.join(dir, 'nested', 'seen.json'); });
  afterAll(() => { fs.rmSync(dir, { recursive: true, force: true }); });

  it('after a successful presentation the next unseen item opens; seen persists on disk', () => {
    const t = '2026-11-21T10:00:00.000Z';
    const first = fixture({ score: 0.9, runId: 'task-a', completedAt: t, lineageRunId: 'run-1' });
    const second = fixture({ score: 0.5, runId: 'task-b', completedAt: '2026-11-21T10:00:05.000Z', lineageRunId: 'run-1' });
    const src = source([second, first]);
    const opening1 = selectDreamOpening(src, Object.keys(readDreamSeen(seenPath).seen));
    expect(opening1.candidate?.outputId).toBe(id(first));
    // Nothing is marked seen by selection alone.
    expect(selectDreamOpening(src, Object.keys(readDreamSeen(seenPath).seen)).candidate?.outputId).toBe(id(first));
    markDreamSeen(seenPath, first.entry.dreamAdmission!.artifactDigest, new Date(t));
    const opening2 = selectDreamOpening(src, Object.keys(readDreamSeen(seenPath).seen));
    expect(opening2.candidate?.outputId).toBe(id(second));
    expect(opening2.unseenRemaining).toBe(1);
    // Reload from disk (simulated restart): still consumed.
    expect(Object.keys(readDreamSeen(seenPath).seen)).toEqual([first.entry.dreamAdmission!.artifactDigest]);
    markDreamSeen(seenPath, second.entry.dreamAdmission!.artifactDigest);
    expect(selectDreamOpening(src, Object.keys(readDreamSeen(seenPath).seen)).state).toBe('exhausted');
  });

  it('seen is keyed by exact output identity, so an alias cannot reappear', () => {
    const f = fixture({ score: 0.9, runId: 'task-x', completedAt: '2026-11-21T10:00:00.000Z' });
    const alias = { ...f, entry: { ...f.entry, id: 'other-id' } };
    const src = source([f, alias]);
    const seen = [f.entry.dreamAdmission!.artifactDigest];
    expect(selectDreamOpening(src, seen).state).toBe('exhausted');
  });

  it('rejects malformed digests and ignores malformed seen entries', () => {
    expect(() => markDreamSeen(seenPath, 'not-a-digest')).toThrow(/Invalid artifact digest/);
    expect(() => markDreamSeen(seenPath, sha256Hex('ok'))).not.toThrow();
    expect(resolveDreamSeenPath({ SINTER_DREAM_SEEN_PATH: '/tmp/x/seen.json' }, '/tmp/fallback-home')).toBe('/tmp/x/seen.json');
    expect(resolveDreamSeenPath({ HOME: '/tmp/test-home' }, '/tmp/fallback-home')).toBe('/tmp/test-home/.sinter/dreams/seen.json');
  });
});

describe('DreamOpening: candidate shape', () => {
  it('carries the exact source, its digest, score, run and completion time', () => {
    const f = fixture({ score: 0.77, runId: 'run-9', completedAt: '2026-11-21T10:00:00.000Z', code: 'function setup() {}\n' });
    const c: DreamOpeningCandidate = selectDreamOpening(source([f]), []).candidate!;
    expect(c.code).toBe('function setup() {}\n');
    expect(sha256Hex(c.code)).toBe(c.artifactDigest);
    expect(c.outputId).toBe(`dream:${c.artifactDigest}`);
    expect(c.score).toBe(0.77);
    expect(c.runId).toBe('run-9');
    expect(c.runCompletedAt).toBe('2026-11-21T10:00:00.000Z');
  });
});
