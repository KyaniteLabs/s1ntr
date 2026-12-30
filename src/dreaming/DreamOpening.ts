import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { ArchiveEntry } from '../emergence/types.js';
import type { DreamTask } from './DreamQueue.js';
import { writeFileAtomicSync } from '../utils/atomicWrite.js';
export const DREAM_OPENING_RENDERABLE_DOMAINS: ReadonlySet<string> = new Set(['p5', 'three', 'shader', 'hydra', 'ascii']);
export type DreamOpeningIneligibleReason = | 'no-source' | 'digest-mismatch' | 'unscored' | 'no-lineage' | 'unrenderable-domain' | 'no-run' | 'no-completion-time';
export interface DreamOpeningGap { reason: DreamOpeningIneligibleReason | 'duplicate' | 'corrupt-queue'; count: number; }
export interface DreamOpeningCandidate {
  outputId: string;
  artifactDigest: string;
  score: number;
  runId: string;
  runCompletedAt: string;
  outputCompletedAt: string;
  domain: string;
  prompt: string;
  code: string;
  archiveEntryId: string;
}
export type DreamOpeningState = 'selected' | 'exhausted' | 'no-candidates';
export interface DreamOpeningSelection {
  state: DreamOpeningState;
  candidate: DreamOpeningCandidate | null;
  eligible: number;
  unseenRemaining: number;
  gaps: DreamOpeningGap[];
  queueCorrupt: boolean;
}
export interface DreamOpeningSource { entries: ArchiveEntry[]; tasks: DreamTask[]; queueCorrupt: boolean; }
export function dreamOutputId(artifactDigest: string): string {
  return `dream:${artifactDigest}`;
}
export function sha256Hex(text: string): string { return crypto.createHash('sha256').update(text).digest('hex'); }
function isIsoTime(value: unknown): value is string { return typeof value === 'string' && !Number.isNaN(Date.parse(value)); }
export function rankDreamOpeningCandidates(candidates: DreamOpeningCandidate[]): DreamOpeningCandidate[] {
  const runCompletion = new Map<string, number>();
  for (const c of candidates) {
    const t = Date.parse(c.runCompletedAt);
    runCompletion.set(c.runId, Math.max(runCompletion.get(c.runId) ?? -Infinity, t));
  }
  const byRunTimeDesc = (a: DreamOpeningCandidate, b: DreamOpeningCandidate): number => {
    const ta = runCompletion.get(a.runId) ?? 0;
    const tb = runCompletion.get(b.runId) ?? 0;
    if (tb !== ta) return tb - ta;
    if (b.score !== a.score) return b.score - a.score;
    const oa = Date.parse(a.outputCompletedAt);
    const ob = Date.parse(b.outputCompletedAt);
    if (oa !== ob) return oa - ob;
    if (a.runId !== b.runId) return a.runId < b.runId ? -1 : 1;
    return a.outputId < b.outputId ? -1 : a.outputId > b.outputId ? 1 : 0;
  };
  return [...candidates].sort(byRunTimeDesc);
}
export function collectDreamOpeningCandidates(source: DreamOpeningSource): { candidates: DreamOpeningCandidate[]; gaps: DreamOpeningGap[] } {
  const gapCounts = new Map<DreamOpeningGap['reason'], number>();
  const gap = (reason: DreamOpeningGap['reason']): void => { gapCounts.set(reason, (gapCounts.get(reason) ?? 0) + 1); };
  if (source.queueCorrupt) gap('corrupt-queue');
  const tasksByDigest = new Map<string, DreamTask[]>();
  for (const task of source.tasks) {
    if (task?.status !== 'completed') continue;
    const digest = task.result?.composition?.artifactDigest;
    if (typeof digest !== 'string' || digest.length === 0) continue;
    const list = tasksByDigest.get(digest) ?? [];
    list.push(task);
    tasksByDigest.set(digest, list);
  }
  const candidates: DreamOpeningCandidate[] = [];
  const seenDigests = new Set<string>();
  for (const entry of source.entries) {
    const admission = entry?.dreamAdmission;
    if (!admission || admission.admissionEligible !== true) continue;
    const code = admission.artifact?.code;
    if (typeof code !== 'string' || code.trim() === '') { gap('no-source'); continue; }
    if (sha256Hex(code) !== admission.artifactDigest) { gap('digest-mismatch'); continue; }
    if (typeof entry.qualityScore !== 'number' || !Number.isFinite(entry.qualityScore) || entry.qualityScore < 0 || entry.qualityScore > 1) { gap('unscored'); continue; }
    if (!entry.lineage || typeof entry.lineage !== 'object') { gap('no-lineage'); continue; }
    const domain = admission.artifact.domain;
    if (!DREAM_OPENING_RENDERABLE_DOMAINS.has(domain)) { gap('unrenderable-domain'); continue; }
    const joined = tasksByDigest.get(admission.artifactDigest) ?? [];
    const completed = joined .map(t => t.completedAt) .filter(isIsoTime) .sort();
    const lineageRunId = typeof entry.lineage.runId === 'string' && entry.lineage.runId.length > 0 ? entry.lineage.runId : null;
    if (completed.length === 0 && !lineageRunId) { gap('no-run'); continue; }
    if (completed.length === 0) { gap('no-completion-time'); continue; }
    const runId = lineageRunId ?? joined[0].id;
    const outputCompletedAt = completed[0];
    const digest = admission.artifactDigest;
    if (seenDigests.has(digest)) { gap('duplicate'); continue; }
    seenDigests.add(digest);
    candidates.push({
      outputId: dreamOutputId(digest),
      artifactDigest: digest,
      score: entry.qualityScore,
      runId,
      runCompletedAt: outputCompletedAt, // refined per run below once all candidates are known
      outputCompletedAt,
      domain,
      prompt: typeof admission.artifact.prompt === 'string' ? admission.artifact.prompt : '',
      code,
      archiveEntryId: entry.id,
    });
  }
  const runDigests = new Map<string, Set<string>>();
  for (const e of source.entries) {
    const rid = e?.lineage?.runId;
    const d = e?.dreamAdmission?.artifactDigest;
    if (typeof rid === 'string' && rid && typeof d === 'string') {
      const set = runDigests.get(rid) ?? new Set<string>();
      set.add(d);
      runDigests.set(rid, set);
    }
  }
  const runCompletion = new Map<string, number>();
  for (const [rid, digests] of runDigests) {
    let latest = -Infinity;
    for (const d of digests) for (const t of tasksByDigest.get(d) ?? []) {
      if (isIsoTime(t.completedAt)) latest = Math.max(latest, Date.parse(t.completedAt));
    }
    if (latest !== -Infinity) runCompletion.set(rid, latest);
  }
  for (const c of candidates) {
    const t = runCompletion.get(c.runId);
    if (t !== undefined) c.runCompletedAt = new Date(t).toISOString();
  }
  return { candidates, gaps: [...gapCounts.entries()].map(([reason, count]) => ({ reason, count })).sort((a, b) => a.reason.localeCompare(b.reason)), };
}
export function selectDreamOpening(source: DreamOpeningSource, seen: Iterable<string>): DreamOpeningSelection {
  const { candidates, gaps } = collectDreamOpeningCandidates(source);
  const seenSet = new Set(seen);
  const ranked = rankDreamOpeningCandidates(candidates);
  const unseen = ranked.filter(c => !seenSet.has(c.artifactDigest));
  const candidate = unseen[0] ?? null;
  return {
    state: candidates.length === 0 ? 'no-candidates' : candidate ? 'selected' : 'exhausted',
    candidate,
    eligible: candidates.length,
    unseenRemaining: unseen.length,
    gaps,
    queueCorrupt: source.queueCorrupt,
  };
}
export function findDreamOpeningCandidate(source: DreamOpeningSource, outputId: string): DreamOpeningCandidate | null {
  const { candidates } = collectDreamOpeningCandidates(source);
  return candidates.find(c => c.outputId === outputId) ?? null;
}
export function resolveDreamSeenPath(env: NodeJS.ProcessEnv = process.env, home: string = os.homedir()): string {
  const override = env.SINTER_DREAM_SEEN_PATH?.trim();
  return override ? path.resolve(override) : path.join(env.HOME || home, '.sinter', 'dreams', 'seen.json');
}
import { canonicalStorePath, nextQuarantinePath, quarantineCorruptFileSync, withFileLockSync } from '../utils/fileLock.js';
import { isEnoent } from '../utils/errors.js';
export interface DreamSeenStore { version: 1; seen: Record<string, string>; }
export function readDreamSeen(filePath: string): DreamSeenStore {
  let raw: string;
  try {
    raw = fs.readFileSync(filePath, 'utf-8');
  } catch (err) {
    const code = (err as NodeJS.ErrnoException | null)?.code;
    if (isEnoent(err) || code === 'ENOTDIR') return { version: 1, seen: {} };
    throw err;
  }
  try {
    const parsed = JSON.parse(raw) as Partial<DreamSeenStore>;
    if (!parsed || typeof parsed.seen !== 'object' || parsed.seen === null) return { version: 1, seen: {} };
    const seen: Record<string, string> = {};
    for (const [digest, at] of Object.entries(parsed.seen)) {
      if (/^[0-9a-f]{64}$/.test(digest) && isIsoTime(at)) seen[digest] = at;
    }
    return { version: 1, seen };
  } catch { return { version: 1, seen: {} }; }
}
function parseDreamSeenStoreStrict(filePath: string): DreamSeenStore {
  let raw: string;
  try {
    raw = fs.readFileSync(filePath, 'utf-8');
  } catch (err) {
    const code = (err as NodeJS.ErrnoException | null)?.code;
    if (isEnoent(err) || code === 'ENOTDIR') return { version: 1, seen: {} };
    throw err;
  }
  try {
    const parsed = JSON.parse(raw) as Partial<DreamSeenStore>;
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed) || typeof parsed.seen !== 'object' || parsed.seen === null || Array.isArray(parsed.seen)) {
      throw new SyntaxError('seen.json root must be an object with a seen map');
    }
    const seen: Record<string, string> = Object.create(null);
    for (const [digest, at] of Object.entries(parsed.seen)) {
      if (/^[0-9a-f]{64}$/.test(digest) && isIsoTime(at)) seen[digest] = at;
    }
    return { version: 1, seen };
  } catch (err) {
    let quarantinePath = nextQuarantinePath(canonicalStorePath(filePath), '-');
    try { quarantinePath = quarantineCorruptFileSync(filePath, '-'); } catch { /* preserve original if rename fails */ }
    throw new Error(`DREAM_SEEN_CORRUPT: ${filePath} quarantined to ${quarantinePath}`, { cause: err });
  }
}
export function markDreamSeen(filePath: string, artifactDigest: string, at: Date = new Date()): DreamSeenStore {
  if (!/^[0-9a-f]{64}$/.test(artifactDigest)) throw new Error('Invalid artifact digest');
  fs.mkdirSync(path.dirname(filePath), { recursive: true });
  return withFileLockSync(`${filePath}.lock`, () => {
    const store = parseDreamSeenStoreStrict(filePath);
    if (!Object.hasOwn(store.seen, artifactDigest)) store.seen[artifactDigest] = at.toISOString();
    writeFileAtomicSync(filePath, JSON.stringify(store, null, 2));
    return store;
  });
}
export function readDreamQueueTasksReadOnly(filePath: string): { tasks: DreamTask[]; corrupt: boolean } {
  let raw: string;
  try {
    raw = fs.readFileSync(filePath, 'utf-8');
  } catch (err) {
    const code = (err as NodeJS.ErrnoException | null)?.code;
    if (code === 'ENOENT' || code === 'ENOTDIR') return { tasks: [], corrupt: false };
    if (code === 'EISDIR') return { tasks: [], corrupt: true };
    throw err;
  }
  try {
    const data = JSON.parse(raw) as { tasks?: unknown };
    if (!Array.isArray(data.tasks)) return { tasks: [], corrupt: true };
    const tasks = (data.tasks as DreamTask[]).filter(t => t && typeof t.id === 'string' && Array.isArray(t.sources) && typeof t.priority === 'number',);
    return { tasks, corrupt: false };
  } catch { return { tasks: [], corrupt: true }; }
}
