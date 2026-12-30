/* eslint-disable no-console -- CLI command output: console output is intentional */
import { readFileSync, existsSync } from 'node:fs';
import { join } from 'node:path';
import { checkIfPending, type TrendRowLike } from '../atelier/ConductorCheck.js';
interface StateLike { enabled?: boolean; reason?: string; evidence?: unknown; subBaselineStreak?: number }
interface PlanLike { primary?: string; secondary?: string; ts?: string }
export function runConductorCommand(cmdArgs: string[]): void {
  const cwd = process.cwd();
  const game = (name: string) => join(cwd, '.omx', 'atelier', 'game', name);
  const readJson = <T>(name: string): T | null => { try { return JSON.parse(readFileSync(game(name), 'utf8')) as T; } catch { return null; } };
  if (cmdArgs[0] === 'check') {
    let lastRow: TrendRowLike | null = null;
    try {
      const lines = readFileSync(join(cwd, '.omx', 'atelier', 'lessons', 'trend.jsonl'), 'utf8') .split('\n').filter(l => l.trim());
      lastRow = JSON.parse(lines[lines.length - 1]) as TrendRowLike;
    } catch { /* no trend stream yet */ }
    const verdict = lastRow ? checkIfPending(cwd, lastRow) : null;
    if (!verdict) console.log('[conductor] no pending plan in the turn window (nothing to check)');
    else console.log(`[conductor] adherence: ${verdict.adhered ? 'ADHERED' : 'MISSED'} declared=${JSON.stringify(verdict.declared)}`);
    return;
  }
  const readConductorState = (): { state: StateLike | null; error: string | null } => {
    try {
      const parsed: unknown = JSON.parse(readFileSync(game('conductor.state'), 'utf8'));
      if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
        return { state: null, error: 'conductor.state must be a JSON object' };
      }
      const s = parsed as { enabled?: unknown; reason?: unknown; evidence?: unknown; subBaselineStreak?: unknown };
      if (s.enabled !== undefined && typeof s.enabled !== 'boolean') {
        return { state: null, error: 'conductor.state enabled field must be a boolean' };
      }
      return { state: s as StateLike, error: null };
    } catch (err) {
      if ((err as NodeJS.ErrnoException | null)?.code === 'ENOENT') return { state: null, error: null };
      return { state: null, error: err instanceof Error ? err.message : String(err) };
    }
  };
  const { state, error: stateError } = readConductorState();
  const paused = stateError !== null || state?.enabled === false;
  const suffix = process.env.SINTER_CONDUCTOR_OFF === '1' ? ' (env kill switch SINTER_CONDUCTOR_OFF=1)' : '';
  console.log(`[conductor] lane: ${stateError !== null ? 'PAUSED (fail-closed: conductor.state corrupt or unreadable)' : (paused ? 'PAUSED' : 'active')}${suffix}`);
  if (paused) console.log(`[conductor] reason: ${stateError ?? state?.reason ?? 'unspecified'}`);
  if (!paused && state) console.log(`[conductor] sub-baseline streak: ${state.subBaselineStreak ?? 0}/2`);
  const count = readJson<{ wave?: string; used?: number }>('conductor-count.json');
  console.log(`[conductor] budget: ${count && count.wave === new Date().toISOString().slice(0, 10) ? `${count.used ?? 0}/2` : '0/2'} combination turns today`);
  const last = readJson<PlanLike>('conductor-last.json');
  console.log(`[conductor] last plan: ${last ? `${last.primary}+${last.secondary} @ ${last.ts}` : 'none pending'}`);
  const verdictsPath = game('conductor-verdicts.jsonl');
  if (existsSync(verdictsPath)) {
    const lines = readFileSync(verdictsPath, 'utf8').split('\n').filter(l => l.trim());
    const lastVerdict = lines.length > 0 ? lines[lines.length - 1] : null;
    console.log(`[conductor] verdicts recorded: ${lines.length}${lastVerdict ? ` — latest: ${lastVerdict}` : ''}`);
  } else { console.log('[conductor] verdicts recorded: 0'); }
}
