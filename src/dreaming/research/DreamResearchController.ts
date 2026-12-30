import { stableStringify as canonical } from '../../utils/canonicalJson.js';
import { createHash, randomUUID } from 'node:crypto';
import { link, lstat, mkdir, open, readFile, rename, rm, stat, unlink, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { AsyncLock } from '../../utils/AsyncLock.js';
import { canonicalLockPath, canonicalStorePath } from '../../utils/fileLock.js';
export type DreamResearchOutcome = 'accepted' | 'rejected' | 'inconclusive';
export interface AdmittedCreativeEvidence {
  readonly evidenceDigest: string;
  readonly artifactDigest: string;
  readonly principleIds: readonly string[];
  readonly domain: string;
  readonly quality: number;
  readonly noveltyDescriptor: readonly number[];
  readonly outcome: DreamResearchOutcome;
  readonly rendered: boolean;
  readonly admissionEligible: boolean;
}
export interface DreamResearchPlan {
  readonly schema: 'sinter.dream-research-plan';
  readonly schemaVersion: 1;
  readonly revision: number;
  readonly mode: 'explore' | 'exploit';
  readonly hypothesis: string;
  readonly criterion: string;
  readonly domains: readonly string[];
  readonly parentEvidenceDigests: readonly string[];
  readonly operators: readonly string[];
  readonly budget: { readonly maxCandidates: number; readonly maxProviderAttempts: number };
  readonly stopRules: readonly string[];
  readonly neighborhoodKey: string;
  readonly saturation: { readonly repeatedNeighborhood: boolean; readonly previousNegativeOutcomes: number };
  readonly planDigest: string;
}
export interface DreamResearchPolicyState {
  readonly schema: 'sinter.dream-research-policy';
  readonly schemaVersion: 1;
  readonly revision: number;
  readonly negativeNeighborhoods: Readonly<Record<string, number>>;
  readonly outcomes: Readonly<Record<string, Exclude<DreamResearchOutcome, 'accepted'>>>;
  readonly selectedPlan: DreamResearchPlan | null;
  readonly budgetState: { readonly planDigest: string; readonly candidatesConsumed: number; readonly providerAttemptsConsumed: number; readonly stopped: boolean; } | null;
  readonly reservations: Readonly<Record<string, { readonly kind: 'candidate' | 'provider'; readonly ordinal: number }>>;
}
export interface DreamResearchPolicyStore {
  read(): Promise<DreamResearchPolicyState>;
  write(state: DreamResearchPolicyState): Promise<void>;
  exclusive<T>(fn: () => Promise<T>): Promise<T>;
}
const LOCK_STALE_MS = 30_000;
const LOCK_TIMEOUT_MS = 10_000;
function isPidAlive(pid: number): boolean {
  if (!Number.isSafeInteger(pid) || pid <= 0) return false;
  try {
    process.kill(pid, 0);
    return true;
  } catch (error) {
    return (error as NodeJS.ErrnoException).code === 'EPERM';
  }
}
async function isFileStaleAndDead(target: string, staleMs: number): Promise<boolean> {
  const lockStat = await stat(target);
  const age = Date.now() - lockStat.mtimeMs;
  if (age <= staleMs) return false;
  const rawOwner = await readFile(target, 'utf8');
  const ownerPid = Number.parseInt(rawOwner.trim().split('-')[0] ?? '', 10);
  if (Number.isSafeInteger(ownerPid) && ownerPid > 0) return !isPidAlive(ownerPid);
  return age > Math.max(staleMs * 2, 60_000);
}
async function publishFileLockAsync(lockPath: string, ownerPayload: string): Promise<number | null> {
  const initPath = `${lockPath}.init-${process.pid}-${randomUUID()}`;
  let handle;
  try {
    handle = await open(initPath, 'wx');
    await handle.writeFile(ownerPayload);
    const ino = (await handle.stat()).ino;
    await handle.close();
    handle = undefined;
    try {
      await link(initPath, lockPath);
      return ino;
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === 'EEXIST') return null;
      throw error;
    }
  } finally {
    if (handle) await handle.close().catch(() => undefined);
    await unlink(initPath).catch(() => undefined);
  }
}
async function reclaimStaleLockAsync(lockPath: string): Promise<void> {
  const reclaimPath = `${lockPath}.reclaim`;
  const reclaimToken = `${process.pid}-${randomUUID()}\n`;
  let reclaimIno: number | undefined;
  try {
    let acquired = await publishFileLockAsync(reclaimPath, reclaimToken);
    if (acquired === null) {
      try {
        if (!(await isFileStaleAndDead(reclaimPath, LOCK_STALE_MS))) return;
        const staleReclaim = `${reclaimPath}.stale-${randomUUID()}`;
        await rename(reclaimPath, staleReclaim);
        try {
          if (!(await isFileStaleAndDead(staleReclaim, LOCK_STALE_MS))) {
            await link(staleReclaim, reclaimPath).catch(() => undefined);
            return;
          }
        } finally {
          await unlink(staleReclaim).catch(() => undefined);
        }
        acquired = await publishFileLockAsync(reclaimPath, reclaimToken);
        if (acquired === null) return;
      } catch { return; }
    }
    reclaimIno = acquired;
    if (!(await isFileStaleAndDead(lockPath, LOCK_STALE_MS))) return;
    const stalePath = `${lockPath}.stale-${randomUUID()}`;
    await rename(lockPath, stalePath);
    try {
      if (!(await isFileStaleAndDead(stalePath, LOCK_STALE_MS))) {
        await link(stalePath, lockPath).catch(() => undefined);
      }
    } finally {
      await unlink(stalePath).catch(() => undefined);
    }
  } catch { /* another waiter reclaimed it or permission denied */ }
  finally {
    if (reclaimIno !== undefined) {
      try {
        if ((await stat(reclaimPath)).ino === reclaimIno) await unlink(reclaimPath).catch(() => undefined);
      } catch { /* already gone */ }
    }
  }
}
async function acquireFileLock(lockPath: string): Promise<{ token: string; ino: number; release: () => Promise<void> }> {
  const startedAt = Date.now();
  const token = `${process.pid}-${randomUUID()}`;
  for (;;) {
    const acquiredIno = await publishFileLockAsync(lockPath, `${token}\n`);
    if (acquiredIno !== null) {
      const release = async () => {
        try {
          const currentStat = await stat(lockPath);
          if (currentStat.ino !== acquiredIno) return;
          const current = (await readFile(lockPath, 'utf8')).trim();
          if (current !== token) return;
          const retired = `${lockPath}.rel-${randomUUID()}`;
          await rename(lockPath, retired);
          try {
            if ((await readFile(retired, 'utf8')).trim() !== token) {
              await link(retired, lockPath).catch(() => undefined);
            }
          } finally {
            await unlink(retired).catch(() => undefined);
          }
        } catch { /* lock already reclaimed */ }
      };
      return { token, ino: acquiredIno, release };
    }
    if (Date.now() - startedAt >= LOCK_TIMEOUT_MS) { throw new Error('DREAM_RESEARCH_POLICY_LOCK_TIMEOUT'); }
    await reclaimStaleLockAsync(lockPath);
    await new Promise(resolve => setTimeout(resolve, 5));
  }
}
const EMPTY_STATE: DreamResearchPolicyState = Object.freeze({
  schema: 'sinter.dream-research-policy', schemaVersion: 1, revision: 0,
  negativeNeighborhoods: Object.freeze({}), outcomes: Object.freeze({}),
  selectedPlan: null, budgetState: null, reservations: Object.freeze({}),
});
export class MemoryDreamResearchPolicyStore implements DreamResearchPolicyStore {
  private state = EMPTY_STATE;
  private readonly lock = new AsyncLock();
  exclusive<T>(fn: () => Promise<T>): Promise<T> { return this.lock.acquire(fn); }
  read(): Promise<DreamResearchPolicyState> { return Promise.resolve(structuredClone(this.state)); }
  write(state: DreamResearchPolicyState): Promise<void> {
    this.state = structuredClone(state);
    return Promise.resolve();
  }
}
export class FileDreamResearchPolicyStore implements DreamResearchPolicyStore {
  private readonly lock = new AsyncLock();
  private activeLockToken: string | null = null;
  private activeLockIno: number | null = null;
  constructor(private readonly file: string) {
    if (!path.isAbsolute(file)) throw new Error('DREAM_RESEARCH_POLICY_PATH_NOT_ABSOLUTE');
  }
  private lockPath(): string {
    return canonicalLockPath(`${this.file}.lock`);
  }
  exclusive<T>(fn: () => Promise<T>): Promise<T> {
    return this.lock.acquire(async () => {
      const lockFile = this.lockPath();
      await mkdir(path.dirname(lockFile), { recursive: true });
      const { token, ino, release } = await acquireFileLock(lockFile);
      this.activeLockToken = token;
      this.activeLockIno = ino;
      try {
        return await fn();
      } finally {
        this.activeLockToken = null;
        this.activeLockIno = null;
        await release();
      }
    });
  }
  async read(): Promise<DreamResearchPolicyState> {
    try {
      return validateState(JSON.parse(await readFile(this.file, 'utf8')));
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === 'ENOENT') return EMPTY_STATE;
      throw error;
    }
  }
  private async assertLockHeld(): Promise<void> {
    if (this.activeLockToken === null) return;
    const lockPath = this.lockPath();
    try {
      const currentStat = await stat(lockPath);
      if (this.activeLockIno !== null && currentStat.ino !== this.activeLockIno) {
        throw new Error('DREAM_RESEARCH_POLICY_LOCK_LOST');
      }
      const current = (await readFile(lockPath, 'utf8')).trim();
      if (current !== this.activeLockToken) {
        throw new Error('DREAM_RESEARCH_POLICY_LOCK_LOST');
      }
    } catch (err) {
      if (err instanceof Error && err.message === 'DREAM_RESEARCH_POLICY_LOCK_LOST') throw err;
      throw new Error('DREAM_RESEARCH_POLICY_LOCK_LOST');
    }
  }
  private async assertRevisionMonotonic(nextRevision: number): Promise<void> {
    let raw: string;
    try {
      raw = await readFile(this.file, 'utf8');
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === 'ENOENT') return;
      throw error;
    }
    const existing = JSON.parse(raw) as { revision?: unknown };
    if (typeof existing?.revision === 'number' && existing.revision > nextRevision) {
      throw new Error('DREAM_RESEARCH_POLICY_STALE_REVISION');
    }
  }
  async write(state: DreamResearchPolicyState): Promise<void> {
    const target = canonicalStorePath(this.file);
    try {
      if ((await lstat(target)).isSymbolicLink()) {
        throw Object.assign(new Error(`ELOOP: too many symbolic links encountered, open '${this.file}'`), { code: 'ELOOP' });
      }
    } catch (err) {
      if ((err as NodeJS.ErrnoException)?.code === 'ELOOP') throw err;
      if ((err as NodeJS.ErrnoException)?.code !== 'ENOENT') throw err;
    }
    await mkdir(path.dirname(target), { recursive: true });
    await this.assertLockHeld();
    await this.assertRevisionMonotonic(state.revision);
    const tmp = `${target}.tmp-${process.pid}-${randomUUID()}`;
    try {
      await writeFile(tmp, `${JSON.stringify(state, null, 2)}\n`, 'utf-8');
      await this.assertLockHeld();
      await this.assertRevisionMonotonic(state.revision);
      await rename(tmp, target);
    } catch (err) {
      await rm(tmp, { force: true }).catch(() => undefined);
      throw err;
    }
  }
}
function digest(value: unknown): string { return createHash('sha256').update(canonical(value)).digest('hex'); }
function validateState(value: unknown): DreamResearchPolicyState {
  if (!value || typeof value !== 'object') throw new Error('DREAM_RESEARCH_POLICY_INVALID');
  const state = value as Partial<DreamResearchPolicyState>;
  if (state.schema !== 'sinter.dream-research-policy' || state.schemaVersion !== 1 || !Number.isSafeInteger(state.revision) || state.revision! < 0
    || !state.negativeNeighborhoods || typeof state.negativeNeighborhoods !== 'object'
    || !state.outcomes || typeof state.outcomes !== 'object'
    || !state.reservations || typeof state.reservations !== 'object'
    || (state.selectedPlan && !state.budgetState)) { throw new Error('DREAM_RESEARCH_POLICY_INVALID'); }
  return state as DreamResearchPolicyState;
}
function assertBudget(budget: DreamResearchPlan['budget']): void {
  if (!Number.isSafeInteger(budget.maxCandidates) || budget.maxCandidates < 1 || !Number.isSafeInteger(budget.maxProviderAttempts) || budget.maxProviderAttempts < 1) { throw new Error('DREAM_RESEARCH_BUDGET_INVALID'); }
}
function assertEvidence(evidence: readonly AdmittedCreativeEvidence[]): void {
  if (evidence.length < 1 || evidence.some(item => !item.rendered || !item.admissionEligible
    || !/^[0-9a-f]{64}$/.test(item.evidenceDigest)
    || !/^[0-9a-f]{64}$/.test(item.artifactDigest))) { throw new Error('DREAM_RESEARCH_EVIDENCE_INADMISSIBLE'); }
}
function selectPrinciple(evidence: readonly AdmittedCreativeEvidence[]): string {
  const counts = new Map<string, number>();
  for (const item of evidence) {
    for (const principle of item.principleIds) { counts.set(principle, (counts.get(principle) ?? 0) + 1); }
  }
  return [...counts.entries()].sort((left, right) => right[1] - left[1] || left[0].localeCompare(right[0]))[0]?.[0] ?? 'composition';
}
function buildPlan(evidence: readonly AdmittedCreativeEvidence[], budget: DreamResearchPlan['budget'], state: DreamResearchPolicyState): DreamResearchPlan {
  assertBudget(budget);
  assertEvidence(evidence);
  const parents = evidence .filter(item => item.outcome === 'accepted') .sort((a, b) => a.evidenceDigest.localeCompare(b.evidenceDigest));
  if (parents.length < 1) throw new Error('DREAM_RESEARCH_ACCEPTED_PARENT_REQUIRED');
  const principle = selectPrinciple(parents);
  const domains = [...new Set(parents.map(item => item.domain))].sort();
  const neighborhoodKey = digest({ principle, domains, descriptors: parents.map(item => item.noveltyDescriptor) }).slice(0, 24);
  const previousNegativeOutcomes = state.negativeNeighborhoods[neighborhoodKey] ?? 0;
  const mode: DreamResearchPlan['mode'] = previousNegativeOutcomes % 2 === 0 ? 'exploit' : 'explore';
  const body = {
    schema: 'sinter.dream-research-plan' as const, schemaVersion: 1 as const,
    revision: state.revision + 1, mode,
    hypothesis: `Increasing ${principle} while preserving cohesion improves perceived quality.`,
    criterion: `A blind rendered comparison must improve ${principle} without a hard-floor regression.`,
    domains, parentEvidenceDigests: parents.map(item => item.evidenceDigest).sort(),
    operators: mode === 'explore' ? ['cross-domain-recombination'] : ['controlled-variation'],
    budget: { ...budget }, stopRules: [`stop-before-provider-attempt-${budget.maxProviderAttempts + 1}`,
      'stop-on-missing-rendered-evidence', 'stop-on-owner-rejection'], neighborhoodKey,
    saturation: { repeatedNeighborhood: previousNegativeOutcomes >= 2, previousNegativeOutcomes },
  };
  return Object.freeze({ ...body, planDigest: digest(body) });
}
export class DreamResearchController {
  constructor(private readonly store: DreamResearchPolicyStore) {}
  async preview(evidence: readonly AdmittedCreativeEvidence[], budget: DreamResearchPlan['budget']): Promise<DreamResearchPlan> { return buildPlan(evidence, budget, await this.store.read()); }
  select(evidence: readonly AdmittedCreativeEvidence[], budget: DreamResearchPlan['budget']): Promise<DreamResearchPlan> { return this.store.exclusive(() => this.selectLocked(evidence, budget)); }
  private async selectLocked(evidence: readonly AdmittedCreativeEvidence[], budget: DreamResearchPlan['budget']): Promise<DreamResearchPlan> {
    assertBudget(budget);
    assertEvidence(evidence);
    const state = await this.store.read();
    const parentDigests = evidence.filter(item => item.outcome === 'accepted') .map(item => item.evidenceDigest).sort();
    if (state.selectedPlan && !state.outcomes[state.selectedPlan.planDigest] && state.selectedPlan.budget.maxCandidates === budget.maxCandidates
      && state.selectedPlan.budget.maxProviderAttempts === budget.maxProviderAttempts
      && JSON.stringify(state.selectedPlan.parentEvidenceDigests) === JSON.stringify(parentDigests)) { return state.selectedPlan; }
    const plan = buildPlan(evidence, budget, state);
    await this.store.write(Object.freeze({ ...state,
      revision: plan.revision, selectedPlan: plan,
      budgetState: Object.freeze({ planDigest: plan.planDigest, candidatesConsumed: 0, providerAttemptsConsumed: 0, stopped: false }),
      reservations: Object.freeze({}) }));
    return plan;
  }
  recordOutcome(planDigest: string, outcome: Exclude<DreamResearchOutcome, 'accepted'>): Promise<void> { return this.store.exclusive(() => this.recordOutcomeLocked(planDigest, outcome)); }
  private async recordOutcomeLocked(planDigest: string, outcome: Exclude<DreamResearchOutcome, 'accepted'>): Promise<void> {
    const state = await this.store.read();
    if (state.outcomes[planDigest]) {
      if (state.outcomes[planDigest] !== outcome) { throw new Error('DREAM_RESEARCH_OUTCOME_CONFLICT'); }
      return;
    }
    const plan = state.selectedPlan;
    if (!plan || plan.planDigest !== planDigest || state.budgetState?.planDigest !== planDigest) { throw new Error('DREAM_RESEARCH_PLAN_NOT_CURRENT'); }
    const count = (state.negativeNeighborhoods[plan.neighborhoodKey] ?? 0) + 1;
    await this.store.write(Object.freeze({ ...state, revision: state.revision + 1,
      negativeNeighborhoods: Object.freeze({ ...state.negativeNeighborhoods, [plan.neighborhoodKey]: count }),
      outcomes: Object.freeze({ ...state.outcomes, [planDigest]: outcome }),
      budgetState: Object.freeze({ ...state.budgetState, stopped: true }) }));
  }
  async currentPlan(): Promise<DreamResearchPlan | null> { return (await this.store.read()).selectedPlan; }
  reserveCandidate(planDigest: string, key = 'default'): Promise<number> { return this.reserveBudget(planDigest, 'candidate', key); }
  reserveProviderAttempt(planDigest: string, key = 'default'): Promise<number> { return this.reserveBudget(planDigest, 'provider', key); }
  async currentBudgetState(): Promise<DreamResearchPolicyState['budgetState']> { return (await this.store.read()).budgetState; }
  private reserveBudget(planDigest: string, kind: 'candidate' | 'provider', key: string): Promise<number> { return this.store.exclusive(() => this.reserveBudgetLocked(planDigest, kind, key)); }
  private async reserveBudgetLocked(planDigest: string, kind: 'candidate' | 'provider', key: string): Promise<number> {
    const state = await this.store.read();
    const plan = state.selectedPlan;
    const budget = state.budgetState;
    if (!plan || !budget || plan.planDigest !== planDigest || budget.planDigest !== planDigest || budget.stopped) { throw new Error('DREAM_RESEARCH_BUDGET_NOT_ACTIVE'); }
    const consumedKey = kind === 'candidate' ? 'candidatesConsumed' : 'providerAttemptsConsumed';
    const reservationKey = `${planDigest}:${kind}:${key}`;
    const prior = state.reservations[reservationKey];
    if (prior) return prior.ordinal;
    const maximum = kind === 'candidate' ? plan.budget.maxCandidates : plan.budget.maxProviderAttempts;
    if (budget[consumedKey] >= maximum) throw new Error('DREAM_RESEARCH_BUDGET_EXHAUSTED');
    const consumed = budget[consumedKey] + 1;
    await this.store.write(Object.freeze({ ...state, revision: state.revision + 1,
      budgetState: Object.freeze({ ...budget, [consumedKey]: consumed }),
      reservations: Object.freeze({ ...state.reservations, [reservationKey]: Object.freeze({ kind, ordinal: consumed }) }) }));
    return consumed;
  }
}
