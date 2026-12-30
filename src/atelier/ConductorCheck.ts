import { readFileSync, appendFileSync, existsSync, mkdirSync, rmSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { quarantineCorruptFileSync, withFileLockSync } from '../utils/fileLock.js';
import { writeValidatedJsonSync } from '../utils/safeJsonStore.js';
import { Logger } from '../utils/Logger.js';
function parseConductorState(raw: unknown): { enabled?: boolean; subBaselineStreak?: number } {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) throw new SyntaxError('invalid conductor state');
  const s = raw as { enabled?: unknown; subBaselineStreak?: unknown };
  if (s.enabled !== undefined && typeof s.enabled !== 'boolean') throw new SyntaxError('invalid conductor.enabled');
  if (s.subBaselineStreak !== undefined && (typeof s.subBaselineStreak !== 'number' || !Number.isFinite(s.subBaselineStreak))) {
    throw new SyntaxError('invalid conductor.subBaselineStreak');
  }
  return s as { enabled?: boolean; subBaselineStreak?: number };
}
export interface ConductorPlan { primary: string; secondary: string; ts: string; }
export interface TrendRowLike { ts?: string; domain?: string; artifact?: string; domains?: string[]; axes?: string; }
export interface AdherenceVerdict { adhered: boolean; declared: string[]; }
const PLAN_FRESH_MS = 30 * 60 * 1000;
const BASELINE_WINDOW = 20;
const AUTO_DISABLE_STREAK = 2;
const lastPlanPath = (cwd: string) => join(cwd, '.omx', 'atelier', 'game', 'conductor-last.json');
const verdictsPath = (cwd: string) => join(cwd, '.omx', 'atelier', 'game', 'conductor-verdicts.jsonl');
const statePath = (cwd: string) => join(cwd, '.omx', 'atelier', 'game', 'conductor.state');
const trendPath = (cwd: string) => join(cwd, '.omx', 'atelier', 'lessons', 'trend.jsonl');
export function planIsFresh(lastPlan: ConductorPlan, trendRow: TrendRowLike, windowMs = PLAN_FRESH_MS): boolean {
  const planTs = Date.parse(String(lastPlan?.ts ?? ''));
  const rowTs = Date.parse(String(trendRow?.ts ?? ''));
  if (!Number.isFinite(planTs) || !Number.isFinite(rowTs)) return false;
  return Math.abs(rowTs - planTs) <= windowMs;
}
function meanOf(axes?: string): number | null {
  const m = /D=([\d.]+) A=([\d.]+) R=([\d.]+) N=([\d.]+)/.exec(axes ?? '');
  if (!m) return null;
  return m.slice(1).map(Number).reduce((a, b) => a + b, 0) / 4;
}
function median(values: number[]): number {
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 === 1 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2;
}
function readScoredRows(cwd: string): TrendRowLike[] {
  try {
    return readFileSync(trendPath(cwd), 'utf8') .split('\n') .filter(line => line.trim()) .map(line => { try { return JSON.parse(line) as TrendRowLike; } catch { return null; } })
      .filter((r): r is TrendRowLike => r !== null && meanOf(r.axes) !== null);
  } catch (err) {
    if ((err as NodeJS.ErrnoException)?.code !== 'ENOENT') {
      Logger.warn('ConductorCheck', `Failed to read trend rows: ${err instanceof Error ? err.message : String(err)}`);
    }
    return [];
  }
}
export function checkAdherence(cwd: string, lastPlan: ConductorPlan, trendRow: TrendRowLike): AdherenceVerdict {
  const declared = Array.isArray(trendRow?.domains) ? trendRow.domains.filter((d): d is string => typeof d === 'string' && d.length > 0) : [];
  const idxPrimary = declared.indexOf(lastPlan.primary);
  const idxSecondary = declared.indexOf(lastPlan.secondary);
  const adhered = idxPrimary !== -1 && idxSecondary !== -1 && idxPrimary < idxSecondary;
  try {
    appendFileSync(verdictsPath(cwd), JSON.stringify({ ts: new Date().toISOString(), plan: { primary: lastPlan.primary, secondary: lastPlan.secondary, ts: lastPlan.ts }, declared, adhered, }) + '\n');
  } catch (err) { Logger.warn('ConductorCheck', 'verdict log append failed (verdict not recorded):', err); }
  try { rmSync(lastPlanPath(cwd), { force: true }); } catch (err) { Logger.warn('ConductorCheck', 'could not release plan record:', err); }
  if (adhered) updateAutoDisable(cwd, trendRow);
  return { adhered, declared };
}
function updateAutoDisable(cwd: string, trendRow: TrendRowLike): void {
  const rowMean = meanOf(trendRow.axes);
  if (rowMean === null) return;
  const priorRows = readScoredRows(cwd) .filter(r => !(r.ts === trendRow.ts && r.artifact === trendRow.artifact)) .slice(-BASELINE_WINDOW);
  if (priorRows.length === 0) return;
  const baseline = median(priorRows.map(r => meanOf(r.axes)!));
  const target = statePath(cwd);
  mkdirSync(dirname(target), { recursive: true });
  try {
    withFileLockSync(`${target}.lock`, () => {
      let state: { enabled?: boolean; subBaselineStreak?: number } = {};
      let raw: string | undefined;
      try {
        raw = readFileSync(target, 'utf8');
      } catch (readErr) {
        if ((readErr as NodeJS.ErrnoException)?.code !== 'ENOENT') {
          Logger.warn('ConductorCheck', 'conductor.state unreadable (refusing to overwrite kill switch):', readErr);
          return;
        }
      }
      if (raw !== undefined) {
        try {
          state = parseConductorState(JSON.parse(raw));
        } catch (parseErr) {
          try {
            const qPath = quarantineCorruptFileSync(target, '-');
            Logger.warn('ConductorCheck', `quarantined corrupt conductor.state to ${qPath}; failing closed:`, parseErr);
          } catch (renameErr) {
            if ((renameErr as NodeJS.ErrnoException)?.code !== 'ENOENT') {
              Logger.warn('ConductorCheck', `could not quarantine corrupt conductor.state ${target}; refusing to overwrite:`, renameErr);
              return;
            }
          }
          writeValidatedJsonSync(
            target,
            { enabled: false, reason: 'corrupt conductor.state quarantined; failing closed' },
            parseConductorState,
            { holdsLock: true, indent: 1 },
          );
          return;
        }
      }
      if (state.enabled === false) return;
      const streak = rowMean < baseline ? (state.subBaselineStreak ?? 0) + 1 : 0;
      const evidence = { rowMean: Math.round(rowMean * 100) / 100, baselineMedian: Math.round(baseline * 100) / 100, baselineWindow: priorRows.length, rowTs: trendRow.ts ?? null, streak, };
      if (streak >= AUTO_DISABLE_STREAK) {
        writeValidatedJsonSync(
          target,
          {
            enabled: false,
            reason: `auto-disable: ${AUTO_DISABLE_STREAK} consecutive conductor combination turns below the machine baseline median`,
            evidence,
          },
          parseConductorState,
          { holdsLock: true, indent: 1 },
        );
      } else {
        writeValidatedJsonSync(
          target,
          { enabled: true, subBaselineStreak: streak, lastCheck: evidence },
          parseConductorState,
          { holdsLock: true, indent: 1 },
        );
      }
    });
  } catch (err) { Logger.warn('ConductorCheck', 'conductor state write failed (auto-disable streak not persisted):', err); }
}
export function expireStalePlan(cwd: string, lastPlan: ConductorPlan): void {
  try {
    appendFileSync(verdictsPath(cwd), JSON.stringify({
      ts: new Date().toISOString(),
      plan: { primary: lastPlan.primary, secondary: lastPlan.secondary, ts: lastPlan.ts },
      declared: [],
      adhered: false,
      expired: true,
      reason: 'no scored row landed within the plan freshness window — budget consumed, no output',
    }) + '\n');
  } catch (err) { Logger.warn('ConductorCheck', 'expired-plan verdict append failed:', err); }
  try { rmSync(lastPlanPath(cwd), { force: true }); } catch (err) { Logger.warn('ConductorCheck', 'could not release expired plan record:', err); }
}
export function checkIfPending(cwd: string, trendRow: TrendRowLike): AdherenceVerdict | null {
  try {
    const path = lastPlanPath(cwd);
    if (!existsSync(path)) return null;
    const lastPlan = JSON.parse(readFileSync(path, 'utf8')) as ConductorPlan;
    if (!planIsFresh(lastPlan, trendRow)) {
      expireStalePlan(cwd, lastPlan);
      return null;
    }
    return checkAdherence(cwd, lastPlan, trendRow);
  } catch { return null; }
}
