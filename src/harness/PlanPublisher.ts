import { createHash } from 'node:crypto';
import { existsSync, mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { writeDiagnosePlanFile } from './SelfImproveCompoundLoop.js';
import { canonicalStorePath, withFileLockSync } from '../utils/fileLock.js';
import { readValidatedJsonSync, writeValidatedJsonSync } from '../utils/safeJsonStore.js';
export interface PlanPublishInput { runDir: string; taskId: string; planText: string; attemptId?: string; }
export interface PlanPublishResult { planPath: string; contentDigest: string; reused: boolean; }
interface PlanMetaRecord { contentDigest?: string; attemptId?: string | null; attemptIds?: string[]; taskId?: string; publishedAt?: string; lastReusedAt?: string; publisher?: string; }
function parsePlanMeta(raw: unknown): PlanMetaRecord {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) throw new SyntaxError('plan meta must be a JSON object');
  const m = raw as Record<string, unknown>;
  if (m.contentDigest !== undefined && typeof m.contentDigest !== 'string') throw new SyntaxError('invalid plan meta contentDigest');
  if (m.attemptIds !== undefined && (!Array.isArray(m.attemptIds) || !m.attemptIds.every((id) => typeof id === 'string'))) {
    throw new SyntaxError('invalid plan meta attemptIds');
  }
  return raw as PlanMetaRecord;
}
function digest(text: string): string { return createHash('sha256').update(text).digest('hex'); }
export function normalizePlanText(planText: string): string {
  let t = planText.replace(/\r\n/g, '\n').trim();
  if (!t.endsWith('\n')) t += '\n';
  return t;
}
export function publishDiagnosePlan(input: PlanPublishInput): PlanPublishResult {
  const normalized = normalizePlanText(input.planText);
  if (normalized.trim().length < 200) { throw new Error('plan_too_short: diagnose plan must be ≥200 chars after normalize'); }
  const contentDigest = digest(normalized);
  const receiptsDir = join(input.runDir, 'receipts');
  mkdirSync(receiptsDir, { recursive: true });
  const metaPath = join(receiptsDir, `${input.taskId}-plan.meta.json`);
  const planPath = join(receiptsDir, `${input.taskId}-plan.md`);
  const lockPath = `${canonicalStorePath(metaPath)}.lock`;
  return withFileLockSync(lockPath, () => {
    const prev = readValidatedJsonSync<PlanMetaRecord | null>(metaPath, parsePlanMeta, () => null, { tag: 'PlanPublisher', holdsLock: true });
    if (prev && existsSync(planPath) && prev.contentDigest === contentDigest) {
      const attemptIds = Array.isArray(prev.attemptIds) ? [...prev.attemptIds] : [];
      if (input.attemptId && !attemptIds.includes(input.attemptId)) { attemptIds.push(input.attemptId); }
      writeValidatedJsonSync(
        metaPath,
        { ...prev, attemptId: input.attemptId ?? prev.attemptId ?? null, attemptIds, lastReusedAt: new Date().toISOString(), publisher: 'PlanPublisher.publishDiagnosePlan', },
        parsePlanMeta,
        { holdsLock: true, indent: 2, trailingNewline: true },
      );
      return { planPath, contentDigest, reused: true };
    }
    const written = writeDiagnosePlanFile(input.runDir, input.taskId, normalized);
    const attemptIds = input.attemptId ? [input.attemptId] : [];
    writeValidatedJsonSync(
      metaPath,
      { taskId: input.taskId, attemptId: input.attemptId ?? null, attemptIds, contentDigest, publishedAt: new Date().toISOString(), publisher: 'PlanPublisher.publishDiagnosePlan', },
      parsePlanMeta,
      { holdsLock: true, indent: 2, trailingNewline: true },
    );
    return { planPath: written, contentDigest, reused: false };
  });
}
