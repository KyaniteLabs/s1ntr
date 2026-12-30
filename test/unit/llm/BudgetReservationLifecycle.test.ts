import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { BUDGET_HOLD_MAX_AGE_MS } from '../../../src/llm/BudgetReservationLifecycle.js';
import { budgetRemainingUsd, ensureBudgetEntry, reserveBudget, settleBudget } from '../../../src/llm/ProviderBudgetLedger.js';
import { Logger } from '../../../src/utils/Logger.js';

const endpoint = 'https://api.example.com';
const host = 'api.example.com';

describe('budget reservation lifecycle', () => {
  let file: string;
  const holds = (): Record<string, { state: string }> =>
    JSON.parse(readFileSync(file, 'utf8'))[host].reservations;

  beforeEach(() => {
    vi.useFakeTimers({ toFake: ['Date'], now: new Date('2026-01-01T00:00:00Z') });
    file = path.join(mkdtempSync(path.join(os.tmpdir(), 'budget-hold-')), 'budgets.json');
    ensureBudgetEntry(endpoint, 10, undefined, file);
  });
  afterEach(() => {
    vi.restoreAllMocks();
    vi.useRealTimers();
    rmSync(path.dirname(file), { recursive: true, force: true });
  });

  it('keeps a live hold against the cap until it is settled', () => {
    reserveBudget(endpoint, 'live', 4, file);
    vi.setSystemTime(new Date(Date.now() + BUDGET_HOLD_MAX_AGE_MS - 1));
    expect(budgetRemainingUsd(endpoint, file)).toBe(6);
    reserveBudget(endpoint, 'next', 6, file);
    expect(Object.keys(holds())).toEqual(['live', 'next']);
    settleBudget(endpoint, 'live', 1.5, file);
    expect(holds().next.state).toBe('held');
    expect(budgetRemainingUsd(endpoint, file)).toBe(2.5);
  });

  it("reaps a crashed holder's stale hold on the next admission and logs it", () => {
    reserveBudget(endpoint, 'crashed', 9, file);
    vi.setSystemTime(new Date(Date.now() + BUDGET_HOLD_MAX_AGE_MS + 1));
    expect(budgetRemainingUsd(endpoint, file)).toBe(10);
    const warn = vi.spyOn(Logger, 'warn');
    reserveBudget(endpoint, 'next', 5, file);
    expect(Object.keys(holds())).toEqual(['next']);
    expect(warn).toHaveBeenCalledTimes(1);
    expect(String(warn.mock.calls[0])).toContain('crashed');
  });

  it('reads a hold written before holds carried an age', () => {
    writeFileSync(file, JSON.stringify({ [host]: { capUsd: 10, spendUsd: 0, reservations: { old: 4 } } }));
    expect(budgetRemainingUsd(endpoint, file)).toBe(6);
    settleBudget(endpoint, 'old', 4, file);
    expect(budgetRemainingUsd(endpoint, file)).toBe(6);
  });
});
