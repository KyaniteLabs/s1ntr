import { createHash, randomBytes } from 'node:crypto';
import { appendFileSync, mkdirSync } from 'node:fs';
import { dirname } from 'node:path';
import { sampleBeta } from '../compost/ModelRouter.js';
import { mulberry32 } from './PromptOrgan.js';
export interface OracleSample { readonly p: number; readonly gold: boolean; }
export interface CalibrationOptions { readonly alphaAccept?: number; readonly alphaMiss?: number; readonly delta?: number; }
export interface AcceptanceCalibration {
  readonly schema: 'sinter.hillclimb-calibration.v1';
  readonly alphaAccept: number;
  readonly alphaMiss: number;
  readonly delta: number;
  readonly samples: number;
  readonly improvements: number;
  readonly acceptAt: number | null;
  readonly rejectAt: number | null;
  readonly rejectErrorCeiling: number | null;
  readonly coverage: number;
  readonly ece: number | null;
  readonly brier: number | null;
}
export const ACCEPT_GRID: readonly number[] = Array.from({ length: 9 }, (_, i) => (55 + 5 * i) / 100);
export const REJECT_GRID: readonly number[] = Array.from({ length: 9 }, (_, i) => (45 - 5 * i) / 100);
const isProbability = (p: unknown): p is number => typeof p === 'number' && p >= 0 && p <= 1;
function binomialCdf(k: number, n: number, q: number): number {
  if (k >= n) return 1;
  let logTerm = n * Math.log1p(-q);
  let sum = Math.exp(logTerm);
  const logOdds = Math.log(q) - Math.log1p(-q);
  for (let i = 0; i < k; i++) {
    logTerm += Math.log((n - i) / (i + 1)) + logOdds;
    sum += Math.exp(logTerm);
  }
  return Math.min(1, sum);
}
function upperBound(k: number, n: number, level: number): number {
  let lo = k / n;
  let hi = 1;
  for (let i = 0; i < 40; i++) {
    const mid = (lo + hi) / 2;
    if (binomialCdf(k, n, mid) > level) lo = mid; else hi = mid;
  }
  return hi;
}
export const MIN_REJECT_SAMPLES = 30;
export function calibrateAcceptance(
  samples: readonly OracleSample[], options: CalibrationOptions = {},
): AcceptanceCalibration {
  const { alphaAccept = 0.1, alphaMiss = 0.1, delta = 0.1 } = options;
  for (const [name, value] of Object.entries({ alphaAccept, alphaMiss, delta })) {
    if (!(value > 0 && value < 1)) throw new RangeError(`calibrateAcceptance: ${name} must be in (0, 1), got ${value}`);
  }
  samples.forEach((s, i) => {
    if (!isProbability(s?.p) || typeof s.gold !== 'boolean') {
      throw new RangeError(`calibrateAcceptance: sample ${i} needs p in [0, 1] and a boolean gold`);
    }
  });
  const level = delta / (ACCEPT_GRID.length + REJECT_GRID.length);
  const passes = (mistakes: number, trials: number, alpha: number): boolean => trials > 0 && binomialCdf(mistakes, trials, alpha) <= level;
  const improvements = samples.filter(s => s.gold);
  const acceptAt = ACCEPT_GRID.find(t => { const accepted = samples.filter(s => s.p >= t); return passes(accepted.filter(s => !s.gold).length, accepted.length, alphaAccept); }) ?? null;
  const rejectAt = REJECT_GRID.find(t => {
    const rejected = samples.filter(s => s.p <= t);
    if (rejected.length < MIN_REJECT_SAMPLES) return false;
    if (!passes(improvements.filter(s => s.p <= t).length, improvements.length, alphaMiss)) return false;
    return upperBound(rejected.filter(s => s.gold).length, rejected.length, delta) < 1;
  }) ?? null;
  let rejectErrorCeiling: number | null = null;
  if (rejectAt !== null) {
    const rejected = samples.filter(s => s.p <= rejectAt);
    rejectErrorCeiling = upperBound(rejected.filter(s => s.gold).length, rejected.length, delta);
  }
  const n = samples.length;
  const decided = samples.filter(s => (acceptAt !== null && s.p >= acceptAt) || (rejectAt !== null && s.p <= rejectAt)).length;
  let ece: number | null = null;
  let brier: number | null = null;
  if (n > 0) {
    const bins = Array.from({ length: 10 }, () => ({ n: 0, p: 0, gold: 0 }));
    let squared = 0;
    for (const s of samples) {
      const bin = bins[Math.min(9, Math.floor(s.p * 10))];
      bin.n += 1; bin.p += s.p; bin.gold += s.gold ? 1 : 0;
      squared += (s.p - (s.gold ? 1 : 0)) ** 2;
    }
    ece = bins.reduce((acc, b) => acc + Math.abs(b.p - b.gold) / n, 0);
    brier = squared / n;
  }
  return {
    schema: 'sinter.hillclimb-calibration.v1',
    alphaAccept, alphaMiss, delta, samples: n, improvements: improvements.length,
    acceptAt, rejectAt, rejectErrorCeiling, coverage: n > 0 ? decided / n : 0, ece, brier,
  };
}
export function parseCalibration(raw: unknown): AcceptanceCalibration | null {
  const c = raw as Partial<AcceptanceCalibration> | null;
  const threshold = (t: unknown): boolean => t === null || isProbability(t);
  const open = (t: unknown): boolean => typeof t === 'number' && t > 0 && t < 1;
  if (c?.schema !== 'sinter.hillclimb-calibration.v1' || !threshold(c.acceptAt) || !threshold(c.rejectAt) || !open(c.alphaAccept) || !threshold(c.rejectErrorCeiling)) return null;
  if (c.acceptAt != null && c.rejectAt != null && c.acceptAt <= c.rejectAt) return null;
  if (c.rejectAt != null && !open(c.rejectErrorCeiling)) return null;
  return c as AcceptanceCalibration;
}
export type StepDecision = 'accept' | 'reject' | 'escalate';
export function decideStep(p: number, calibration: AcceptanceCalibration | null): StepDecision {
  if (!isProbability(p)) throw new RangeError(`decideStep: p must be a probability in [0, 1], got ${p}`);
  if (calibration?.acceptAt != null && p >= calibration.acceptAt) return 'accept';
  if (calibration?.rejectAt != null && p <= calibration.rejectAt) return 'reject';
  return 'escalate';
}
export function driftEvidence(errors: number, audited: number, alpha: number): number {
  if (!(alpha > 0 && alpha < 1)) return 0;
  const alt = Math.min(2 * alpha, (1 + alpha) / 2);
  return Math.exp(errors * Math.log(alt / alpha) + (audited - errors) * Math.log((1 - alt) / (1 - alpha)));
}
export type PlateauRung = 'continue' | 'widen' | 'switch-target' | 'stop';
export function plateauRung(stepsSinceAccept: number, patience: number): PlateauRung {
  if (stepsSinceAccept < patience) return 'continue';
  if (stepsSinceAccept < 2 * patience) return 'widen';
  if (stepsSinceAccept < 3 * patience) return 'switch-target';
  return 'stop';
}
export type PairOracle<T> = (incumbent: T, candidate: T) => Promise<number>;
export interface DecisionOracle {
  decide(request: { readonly state: string; readonly questions: Readonly<Record<string, { readonly type: 'noul'; readonly instructions: string }>>; }): Promise<{ readonly answers: Readonly<Record<string, { readonly type: string; readonly probability?: number }>> }>;
}
export const PAIR_ORACLE_MAX_CHARS = 16_000;
function frameNonce(a: string, b: string): string {
  for (;;) {
    const nonce = randomBytes(6).toString('hex');
    if (!a.includes(nonce) && !b.includes(nonce)) return nonce;
  }
}
export function pairOracle(oracle: DecisionOracle, rubric: string, maxChars = PAIR_ORACLE_MAX_CHARS): PairOracle<string> {
  const ask = async (a: string, b: string): Promise<number> => {
    if (a.length > maxChars || b.length > maxChars) {
      throw new Error(`HILLCLIMB_ORACLE_INPUT_TOO_LONG: artifacts must be at most ${maxChars} chars, got ${a.length} and ${b.length}`);
    }
    const tag = frameNonce(a, b);
    const { answers } = await oracle.decide({
      state: `Rubric: ${rubric}\n\n<A-${tag}>\n${a}\n</A-${tag}>\n\n<B-${tag}>\n${b}\n</B-${tag}>`,
      questions: { better: { type: 'noul', instructions: 'Is B better than A under the rubric?' } },
    });
    const probability = answers.better?.probability;
    if (!isProbability(probability)) throw new Error('HILLCLIMB_ORACLE_BAD_ANSWER: no probability for "better"');
    return probability;
  };
  return async (incumbent, candidate) => {
    const forward = await ask(incumbent, candidate);
    const backward = await ask(candidate, incumbent);
    return (forward + 1 - backward) / 2;
  };
}
export interface VerifyVerdict { readonly delta: number; readonly margin: number; }
export interface VerdictRecord { readonly delta: number; readonly margin: number; }
export function readVerdict(answer: boolean | VerifyVerdict): { gold: boolean; verdict: VerdictRecord | null } {
  if (typeof answer === 'boolean') return { gold: answer, verdict: null };
  const { delta, margin } = answer ?? ({} as VerifyVerdict);
  if (!Number.isFinite(delta) || !Number.isFinite(margin) || margin < 0) {
    throw new Error(`HILLCLIMB_VERDICT_INVALID: need finite delta and margin >= 0, got delta=${delta} margin=${margin}`);
  }
  return { gold: delta > margin, verdict: { delta, margin } };
}
export interface HillClimbPorts<T> {
  propose(request: { readonly incumbent: T; readonly target: string; readonly widen: boolean }): Promise<T>;
  oracle: PairOracle<T>;
  verify(incumbent: T, candidate: T): Promise<boolean | VerifyVerdict>;
}
export interface HillClimbConfig<T = unknown> {
  readonly targets: readonly string[];
  readonly maxSteps: number;
  readonly calibration: AcceptanceCalibration | null;
  readonly patience: number;
  readonly auditRate?: number;
  readonly checkpointEvery?: number;
  readonly driftLevel?: number;
  readonly seed: number;
  readonly rng?: () => number;
  readonly domain: string;
  readonly fingerprint?: (artifact: T) => string;
  readonly onStep?: (step: HillClimbStep) => void | Promise<void>;
  readonly maxConsecutiveFailures?: number;
}
export type HillClimbPort = 'propose' | 'oracle' | 'verify';
export interface HillClimbPortError { readonly port: HillClimbPort; readonly message: string; }
export interface HillClimbStep {
  readonly step: number;
  readonly seed: number;
  readonly domain: string;
  readonly calibrationId: string | null;
  readonly incumbentId: string;
  readonly candidateId: string | null;
  readonly target: string;
  readonly rung: PlateauRung;
  readonly p: number | null;
  readonly decision: StepDecision;
  readonly gold: boolean | null;
  readonly verdict: VerdictRecord | null;
  readonly audited: boolean;
  readonly accepted: boolean;
  readonly error: HillClimbPortError | null;
}
export interface HillClimbResult<T> {
  readonly incumbent: T;
  readonly steps: readonly HillClimbStep[];
  readonly stopped: 'budget' | 'plateau' | 'infra';
  readonly verifierCalls: number;
  readonly rollbacks: number;
  readonly drifted: boolean;
  readonly portFailures: number;
}
const errorMessage = (error: unknown): string => (error instanceof Error ? error.message : String(error));
const sha256 = (text: string): string => createHash('sha256').update(text).digest('hex');
export function defaultFingerprint(artifact: unknown): string { return sha256(typeof artifact === 'string' ? artifact : JSON.stringify(artifact) ?? String(artifact)); }
export function calibrationId(calibration: AcceptanceCalibration | null): string | null {
  if (!calibration) return null;
  const keys = Object.keys(calibration).sort();
  return sha256(JSON.stringify(calibration, keys));
}
export function jsonlStepSink(path: string): (step: HillClimbStep) => void {
  mkdirSync(dirname(path), { recursive: true });
  return step => appendFileSync(path, `${JSON.stringify(step)}\n`);
}
function pickTarget(
  arms: ReadonlyMap<string, { wins: number; losses: number }>, exclude: string | null, rng: () => number,
): string {
  let best = '';
  let bestDraw = -1;
  for (const [name, arm] of arms) {
    if (name === exclude && arms.size > 1) continue;
    const draw = sampleBeta(arm.wins + 1, arm.losses + 1, rng);
    if (draw > bestDraw) { best = name; bestDraw = draw; }
  }
  return best;
}
export async function runHillClimb<T>(
  start: T, ports: HillClimbPorts<T>, config: HillClimbConfig<T>,
): Promise<HillClimbResult<T>> {
  const {
    targets, maxSteps, calibration, seed, domain,
    patience, auditRate = 0.1, checkpointEvery = 5, driftLevel = 0.05,
    onStep, maxConsecutiveFailures = 3, fingerprint = defaultFingerprint,
  } = config;
  const positiveInt = (name: string, value: number): void => {
    if (!Number.isSafeInteger(value) || value < 1) throw new RangeError(`runHillClimb: ${name} must be a positive integer, got ${value}`);
  };
  if (!Number.isSafeInteger(maxSteps) || maxSteps < 0) throw new RangeError(`runHillClimb: maxSteps must be a non-negative integer, got ${maxSteps}`);
  if (patience !== Number.POSITIVE_INFINITY) positiveInt('patience', patience);
  positiveInt('checkpointEvery', checkpointEvery);
  positiveInt('maxConsecutiveFailures', maxConsecutiveFailures);
  if (!isProbability(auditRate)) throw new RangeError(`runHillClimb: auditRate must be in [0, 1], got ${auditRate}`);
  if (!(driftLevel > 0 && driftLevel < 1)) throw new RangeError(`runHillClimb: driftLevel must be in (0, 1), got ${driftLevel}`);
  if (targets.length === 0) throw new RangeError('runHillClimb: at least one mutation target is required');
  if (calibration !== null && parseCalibration(calibration) === null) { throw new RangeError('runHillClimb: calibration is not usable (overlapping thresholds, or a tolerance its drift alarm cannot test)'); }
  if (!Number.isSafeInteger(seed)) throw new RangeError(`runHillClimb: seed must be a safe integer, got ${seed}`);
  if (typeof domain !== 'string' || domain.trim() === '') throw new RangeError('runHillClimb: domain is required');
  const rng = config.rng ?? mulberry32(seed);
  const provenance = { seed, domain, calibrationId: calibrationId(calibration) };
  const arms = new Map(targets.map(t => [t, { wins: 0, losses: 0 }]));
  const audits = { accept: { n: 0, wrong: 0 }, reject: { n: 0, wrong: 0 } };
  const steps: HillClimbStep[] = [];
  let incumbent = start;
  let checkpoint = start;
  let unverifiedAccepts = 0;
  let sinceAccept = 0;
  let verifierCalls = 0;
  let rollbacks = 0;
  let drifted = false;
  let lastTarget: string | null = null;
  let plateauTarget: string | null = null;
  let unverifiedTargets: string[] = [];
  let stopped: HillClimbResult<T>['stopped'] = 'budget';
  let portFailures = 0;
  let failuresInRow = 0;
  /* eslint-disable require-atomic-updates */
  const settleCheckpoint = async (): Promise<void> => {
    if (unverifiedAccepts === 0) return;
    verifierCalls += 1;
    let better = false;
    let verifyFailed = false;
    try {
      better = readVerdict(await ports.verify(checkpoint, incumbent)).gold;
    } catch {
      verifyFailed = true;
      portFailures += 1;
    }
    if (verifyFailed) { return; }
    if (better) checkpoint = incumbent;
    else {
      incumbent = checkpoint;
      rollbacks += 1;
      for (const t of unverifiedTargets) arms.get(t)!.wins -= 1;
    }
    unverifiedAccepts = 0;
    unverifiedTargets = [];
  };
  const record = async (entry: HillClimbStep): Promise<void> => { steps.push(entry); if (onStep) await onStep(entry); };
  const recordFailure = async (
    base: Omit<HillClimbStep, 'gold' | 'verdict' | 'accepted' | 'error'>, port: HillClimbPort, error: unknown,
  ): Promise<boolean> => {
    portFailures += 1;
    failuresInRow += 1;
    await record({ ...base, gold: null, verdict: null, accepted: false, error: { port, message: errorMessage(error) } });
    if (failuresInRow < maxConsecutiveFailures) return false;
    stopped = 'infra';
    return true;
  };
  for (let step = 1; step <= maxSteps; step++) {
    const rung = plateauRung(sinceAccept, patience);
    if (rung === 'stop') { stopped = 'plateau'; break; }
    if (rung !== 'continue' && plateauTarget === null) plateauTarget = lastTarget;
    const target = pickTarget(arms, rung === 'switch-target' ? plateauTarget : null, rng);
    lastTarget = target;
    let candidate: T;
    try {
      candidate = await ports.propose({ incumbent, target, widen: rung !== 'continue' });
    } catch (error) {
      if (await recordFailure({ step, ...provenance, incumbentId: fingerprint(incumbent), candidateId: null, target, rung, p: null, decision: 'escalate', audited: false, }, 'propose', error)) break;
      continue;
    }
    const ids = { incumbentId: fingerprint(incumbent), candidateId: fingerprint(candidate) };
    if (ids.candidateId === ids.incumbentId) {
      failuresInRow = 0;
      arms.get(target)!.losses += 1;
      sinceAccept += 1;
      await record({ step, ...provenance, ...ids, target, rung, p: null, decision: 'reject', gold: null, verdict: null, audited: false, accepted: false, error: null, });
      continue;
    }
    let p: number | null = null;
    let oracleError: HillClimbPortError | null = null;
    try {
      const answer = await ports.oracle(incumbent, candidate);
      if (isProbability(answer)) p = answer;
      else oracleError = { port: 'oracle', message: `not a probability: ${String(answer)}` };
    } catch (error) { oracleError = { port: 'oracle', message: errorMessage(error) }; }
    const decision: StepDecision = p !== null && !drifted ? decideStep(p, calibration) : 'escalate';
    const audited = decision !== 'escalate' && rng() < auditRate;
    let gold: boolean | null = null;
    let verdict: VerdictRecord | null = null;
    if (decision === 'escalate' || audited) {
      verifierCalls += 1;
      try {
        ({ gold, verdict } = readVerdict(await ports.verify(incumbent, candidate)));
      } catch (error) {
        if (await recordFailure({ step, ...provenance, ...ids, target, rung, p, decision, audited }, 'verify', error)) break;
        continue;
      }
    }
    failuresInRow = 0;
    if (decision !== 'escalate' && gold !== null && calibration) {
      const side: { n: number; wrong: number } = audits[decision];
      side.n += 1;
      if (gold !== (decision === 'accept')) side.wrong += 1;
      const tolerated: number = decision === 'accept' ? calibration.alphaAccept : calibration.rejectErrorCeiling!;
      drifted = driftEvidence(side.wrong, side.n, tolerated) >= 1 / driftLevel;
    }
    const accepted = gold ?? decision === 'accept';
    const arm = arms.get(target)!;
    if (accepted) arm.wins += 1; else arm.losses += 1;
    await record({ step, ...provenance, ...ids, target, rung, p, decision, gold, verdict, audited, accepted, error: oracleError });
    if (!accepted) { sinceAccept += 1; continue; }
    incumbent = candidate;
    sinceAccept = 0;
    plateauTarget = null;
    if (gold === true && unverifiedAccepts === 0) { checkpoint = incumbent; continue; }
    unverifiedAccepts += 1;
    unverifiedTargets.push(target);
    if (gold === true || unverifiedAccepts >= checkpointEvery) await settleCheckpoint();
  }
  await settleCheckpoint();
  /* eslint-enable require-atomic-updates */
  return { incumbent, steps, stopped, verifierCalls, rollbacks, drifted, portFailures };
}
