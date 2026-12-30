import { mkdirSync, readFileSync } from 'node:fs';
import { homedir } from 'node:os';
import path from 'node:path';
import { writeAtomicSync } from '../shared/fsAtomic.js';
import { withFileLockSync } from '../utils/fileLock.js';
import { BUDGET_HOLD_MAX_AGE_MS, BUDGET_RESERVATION_STATES, isStaleBudgetReservation, type BudgetReservation } from './BudgetReservationLifecycle.js';
import { Logger } from '../utils/Logger.js';
export interface BudgetEntry {
  capUsd: number;
  spendUsd: number;
  allowedModels?: string[];
  note?: string;
  costReported?: boolean;
  reservations?: Record<string, BudgetReservation>;
  settledIds?: string[];
}
interface BudgetFile { [host: string]: BudgetEntry; }
export class ProviderBudgetExceededError extends Error {
  constructor(readonly host: string, readonly entry: BudgetEntry) {
    super(
      `PROVIDER_BUDGET_EXCEEDED: ${host} spent $${entry.spendUsd.toFixed(4)} of $${entry.capUsd.toFixed(2)} cap` +
        (entry.allowedModels?.length ? ` (earmarked for ${entry.allowedModels.join(', ')})` : ''),
    );
    this.name = 'ProviderBudgetExceededError';
  }
}
export class ProviderBudgetModelNotAllowedError extends Error {
  constructor(readonly host: string, readonly model: string, readonly entry: BudgetEntry) {
    super(
      `PROVIDER_BUDGET_MODEL_NOT_ALLOWED: ${model} is outside the earmark for ${host}` +
        ` (allowed: ${entry.allowedModels?.join(', ')})`,
    );
    this.name = 'ProviderBudgetModelNotAllowedError';
  }
}
export const providerBudgetPath = (): string =>
  path.resolve(process.env.SINTER_LIMINAL_RUNTIME_ROOT || homedir(), '.sinter', 'provider-budgets.json');
export function hostOf(baseUrl: string): string {
  try {
    return new URL(baseUrl).host.toLowerCase();
  } catch { return baseUrl.toLowerCase(); }
}
export class ProviderBudgetConfigInvalidError extends Error {
  constructor(detail: string) {
    super(`PROVIDER_BUDGET_CONFIG_INVALID: ${detail}`);
    this.name = 'ProviderBudgetConfigInvalidError';
  }
}
function getHostEntry(file: BudgetFile, host: string): BudgetEntry | undefined {
  return Object.hasOwn(file, host) ? file[host] : undefined;
}
function setHostEntry(file: BudgetFile, host: string, entry: BudgetEntry): void {
  Object.defineProperty(file, host, { value: entry, writable: true, enumerable: true, configurable: true });
}
function loadBudgets(file = providerBudgetPath()): BudgetFile {
  let raw: string;
  try {
    raw = readFileSync(file, 'utf8');
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return Object.create(null) as BudgetFile;
    throw new ProviderBudgetConfigInvalidError(`${file} could not be read: ${error instanceof Error ? error.message : String(error)}`);
  }
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch (error) {
    throw new ProviderBudgetConfigInvalidError(`${file} is not valid JSON: ${error instanceof Error ? error.message : String(error)}`);
  }
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
    throw new ProviderBudgetConfigInvalidError(`${file} must map endpoint hosts to budgets`);
  }
  const validUsd = (value: unknown): boolean => typeof value === 'number' && Number.isFinite(value) && value >= 0;
  const cleanFile = Object.create(null) as BudgetFile;
  for (const [host, entry] of Object.entries(parsed as BudgetFile)) {
    if (!entry || typeof entry !== 'object' || Array.isArray(entry) || !validUsd(entry.capUsd) || !validUsd(entry.spendUsd)) {
      throw new ProviderBudgetConfigInvalidError(`${file} has an invalid budget for ${host}`);
    }
    if (entry.allowedModels !== undefined && (!Array.isArray(entry.allowedModels) || !entry.allowedModels.every(model => typeof model === 'string' && model.length > 0))) {
      throw new ProviderBudgetConfigInvalidError(`${file} has invalid model earmarks for ${host}`);
    }
    if (entry.reservations !== undefined && (!entry.reservations || typeof entry.reservations !== 'object' || Array.isArray(entry.reservations))) {
      throw new ProviderBudgetConfigInvalidError(`${file} has invalid reservations for ${host}`);
    }
    if (entry.settledIds !== undefined && (!Array.isArray(entry.settledIds) || !entry.settledIds.every(id => typeof id === 'string'))) {
      throw new ProviderBudgetConfigInvalidError(`${file} has invalid settledIds for ${host}`);
    }
    const cleanEntry: BudgetEntry = { ...entry };
    if (entry.reservations) {
      const normalized = Object.create(null) as Record<string, BudgetReservation>;
      const settledIds = cleanEntry.settledIds ? [...cleanEntry.settledIds] : [];
      for (const [id, hold] of Object.entries(entry.reservations)) {
        const nextHold = typeof hold === 'number' ? { state: 'held' as const, usd: hold, heldAtMs: Date.now() } : hold;
        if (!nextHold || typeof nextHold !== 'object' || !(BUDGET_RESERVATION_STATES as readonly string[]).includes(nextHold.state) || !validUsd(nextHold.usd) || !validUsd(nextHold.heldAtMs)) {
          throw new ProviderBudgetConfigInvalidError(`${file} has invalid reservations for ${host}`);
        }
        if (nextHold.state === 'settled') {
          if (!settledIds.includes(id)) settledIds.push(id);
          continue;
        }
        Object.defineProperty(normalized, id, { value: nextHold, writable: true, enumerable: true, configurable: true });
      }
      cleanEntry.reservations = normalized;
      if (settledIds.length > 0) cleanEntry.settledIds = settledIds;
    }
    setHostEntry(cleanFile, host, cleanEntry);
  }
  return cleanFile;
}
function updateBudgets<T>(filePath: string, update: (file: BudgetFile) => T): T {
  mkdirSync(path.dirname(filePath), { recursive: true });
  return withFileLockSync(filePath + '.lock', () => {
    const file = loadBudgets(filePath);
    const result = update(file);
    writeAtomicSync(filePath, JSON.stringify(file, null, 2) + '\n');
    return result;
  });
}
function assertModelAllowed(host: string, entry: BudgetEntry, model: string): void {
  if (entry.allowedModels?.length && !entry.allowedModels.includes(model)) { throw new ProviderBudgetModelNotAllowedError(host, model, entry); }
}
export function assertWithinBudget(baseUrl: string, model: string, filePath = providerBudgetPath()): void {
  const host = hostOf(baseUrl);
  const entry = getHostEntry(loadBudgets(filePath), host);
  if (!entry) return;
  assertModelAllowed(host, entry, model);
  if (entry.spendUsd + sumReserved(entry) >= entry.capUsd) { throw new ProviderBudgetExceededError(host, entry); }
}
export function recordServerCost(baseUrl: string, usd: number): void {
  if (!Number.isFinite(usd) || usd <= 0) return;
  const host = hostOf(baseUrl);
  try {
    const filePath = providerBudgetPath();
    if (!getHostEntry(loadBudgets(filePath), host)) return;
    updateBudgets(filePath, file => { const entry = getHostEntry(file, host); if (!entry) return; entry.spendUsd = round6(entry.spendUsd + usd); entry.costReported = true; });
  } catch (error) { Logger.warn('ProviderBudgetLedger', error instanceof Error ? error.message : String(error)); }
}
export function budgetStatus(): Array<{ host: string } & BudgetEntry & { remainingUsd: number; closed: boolean }> {
  return Object.entries(loadBudgets()).map(([host, e]) => ({ host, ...e, remainingUsd: Math.max(0, Math.round((e.capUsd - e.spendUsd - sumReserved(e)) * 1e6) / 1e6), closed: e.spendUsd + sumReserved(e) >= e.capUsd, }));
}
const sumReserved = (e: BudgetEntry, now = Date.now()): number => Object.values(e.reservations ?? {}) .filter(hold => hold.state === 'held' && !isStaleBudgetReservation(hold, now)).reduce((total, hold) => total + hold.usd, 0);
function releaseStaleReservations(entry: BudgetEntry, host: string, now = Date.now()): void {
  const reservations = entry.reservations;
  if (!reservations) return;
  for (const [id, hold] of Object.entries(reservations)) {
    if (hold.state === 'settled') {
      entry.settledIds ??= [];
      if (!entry.settledIds.includes(id)) entry.settledIds.push(id);
      delete reservations[id];
      continue;
    }
    if (!isStaleBudgetReservation(hold, now)) continue;
    delete reservations[id];
    Logger.warn('ProviderBudgetLedger', `released stale reservation ${id} on ${host}: held over `
      + `${BUDGET_HOLD_MAX_AGE_MS / 86_400_000} days without a settle`);
  }
}
const round6 = (n: number): number => Math.round(n * 1e6) / 1e6;
export function ensureBudgetEntry(baseUrl: string, capUsd: number, note?: string, filePath = providerBudgetPath()): BudgetEntry {
  if (!Number.isFinite(capUsd) || capUsd <= 0) throw new ProviderBudgetConfigInvalidError('a budget cap must be a positive USD amount');
  const host = hostOf(baseUrl);
  return updateBudgets(filePath, file => {
    const entry = getHostEntry(file, host);
    if (!entry) {
      const created: BudgetEntry = { capUsd, spendUsd: 0, ...(note ? { note } : {}) };
      setHostEntry(file, host, created);
      return created;
    }
    if (capUsd < entry.capUsd) entry.capUsd = capUsd;
    return entry;
  });
}
export function budgetRemainingUsd(baseUrl: string, filePath = providerBudgetPath()): number | null {
  const entry = getHostEntry(loadBudgets(filePath), hostOf(baseUrl));
  return entry ? Math.max(0, round6(entry.capUsd - entry.spendUsd - sumReserved(entry))) : null;
}
export function reserveBudget(baseUrl: string, id: string, usd: number, filePath = providerBudgetPath(), model?: string): void {
  if (!Number.isFinite(usd) || usd <= 0) throw new ProviderBudgetConfigInvalidError('reservation must be positive and finite');
  const host = hostOf(baseUrl);
  updateBudgets(filePath, file => {
    const entry = getHostEntry(file, host);
    if (!entry) throw new ProviderBudgetConfigInvalidError(`no budget entry for ${host}`);
    if (model !== undefined) assertModelAllowed(host, entry, model);
    entry.reservations ??= Object.create(null) as Record<string, BudgetReservation>;
    releaseStaleReservations(entry, host);
    if (Object.hasOwn(entry.reservations, id)) return;
    if (entry.settledIds) entry.settledIds = entry.settledIds.filter(settledId => settledId !== id);
    const amount = Math.ceil(usd * 1e6) / 1e6;
    if (entry.spendUsd + sumReserved(entry) + amount > entry.capUsd + 1e-9) { throw new ProviderBudgetExceededError(host, entry); }
    Object.defineProperty(entry.reservations, id, {
      value: { state: 'held', usd: amount, heldAtMs: Date.now() },
      writable: true,
      enumerable: true,
      configurable: true,
    });
  });
}
export function settleBudget(baseUrl: string, id: string, actualUsd: number, filePath = providerBudgetPath()): void {
  if (!Number.isFinite(actualUsd) || actualUsd < 0) throw new ProviderBudgetConfigInvalidError('actual cost must be finite and non-negative');
  const host = hostOf(baseUrl);
  updateBudgets(filePath, file => {
    const entry = getHostEntry(file, host);
    if (!entry) return;
    const hasActiveHold = Boolean(entry.reservations && Object.hasOwn(entry.reservations, id));
    if (!hasActiveHold && entry.settledIds?.includes(id)) return;
    if (hasActiveHold) {
      delete entry.reservations![id];
    }
    entry.spendUsd = round6(entry.spendUsd + actualUsd);
    entry.costReported = true;
    entry.settledIds ??= [];
    if (!entry.settledIds.includes(id)) entry.settledIds.push(id);
  });
}
