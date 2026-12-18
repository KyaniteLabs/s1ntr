import { describe, it, expect, vi, beforeEach } from 'vitest';
import { getEventListeners } from 'node:events';
import { Logger } from '../../../src/utils/Logger.js';
import { SinterCortex } from '../../../src/cortex/SinterCortex.js';
import type { CortexSnapshot, CortexConfig } from '../../../src/cortex/types.js';
import type { CortexEvent } from '../../../src/cortex/SinterCortex.js';
const { mockSnapshot, mockGoals, mockOnEvent } = vi.hoisted(() => ({ mockSnapshot: vi.fn(), mockGoals: vi.fn(), mockOnEvent: vi.fn() }));
function mkS(o: Partial<CortexSnapshot> = {}): CortexSnapshot { return { timestamp: new Date().toISOString(), taskPipeline: { pending: 0, inProgress: 0, completed: 10, failed: 0, skipped: 0, acceptanceRate: 0.9, failureBreakdown: {} }, llmHealth: { avgLatencyMs: 500, successRate: 0.95, recentErrorCount: 0, lastError: null, activeProvider: 't', activeModel: 't' }, scoreTrend: { scores: [0.7, 0.75, 0.8], average: 0.75, count: 3 }, activeProcesses: [], eventsProcessed: 50, ...o }; }
function mkC(o: Partial<CortexConfig> = {}): CortexConfig { return { loopIntervalMs: 100, maxConsecutiveFailures: 3, budgetActionsLimit: 10, budgetTokenLimit: 50000, autonomyLevel: 'assist', ...o }; }
describe('SinterCortex', () => {
  let pb: { getSnapshot: ReturnType<typeof vi.fn> }; let gs: { getActiveGoals: ReturnType<typeof vi.fn> };
  beforeEach(() => { vi.clearAllMocks(); pb = { getSnapshot: mockSnapshot }; gs = { getActiveGoals: mockGoals }; mockSnapshot.mockReturnValue(mkS()); mockGoals.mockReturnValue([]); });
  function mk(c?: Partial<CortexConfig>) { return new SinterCortex({ perceptionBus: pb as any, goalStore: gs as any, config: mkC(c), onEvent: mockOnEvent }); }
  it('uses a fresh planning window for each manual tick', () => {
    mockSnapshot.mockReturnValue(mkS({ taskPipeline: { ...mkS().taskPipeline, failed: 8, acceptanceRate: 0.1 } }));
    const cortex = mk({ budgetActionsLimit: 1 });
    expect(cortex.tick().proposals).toHaveLength(1);
    expect(cortex.tick().proposals).toHaveLength(1);
    expect(cortex.getState().tickNumber).toBe(2);
  });

  it('does not retain timers or abort listeners across ticks and synchronous stops', async () => {
    vi.useFakeTimers();
    const cortex = mk();
    try {
      cortex.start();
      const signal = (cortex as unknown as { abortController: AbortController }).abortController.signal;
      await vi.advanceTimersByTimeAsync(3000);
      expect(getEventListeners(signal, 'abort')).toHaveLength(1);
      cortex.stop();
      expect(getEventListeners(signal, 'abort')).toHaveLength(0);
      mockOnEvent.mockImplementationOnce(() => cortex.stop());
      cortex.start();
      expect(vi.getTimerCount()).toBe(0);
    } finally {
      cortex.stop();
      vi.useRealTimers();
    }
  });

  it('reports snapshot failures, resets after a restart, and stays stopped when the event sink throws', async () => {
    vi.useFakeTimers();
    const warn = vi.spyOn(Logger, 'warn').mockImplementation(() => {});
    const error = vi.spyOn(Logger, 'error').mockImplementation(() => {});
    const cortex = mk({ maxConsecutiveFailures: 2 });
    const failure = new Error('missing snapshot');
    mockSnapshot.mockImplementation(() => { throw failure; });
    try {
      cortex.start();
      await vi.advanceTimersByTimeAsync(100);
      expect(cortex.isRunning()).toBe(false);
      expect(warn).toHaveBeenCalledWith('SinterCortex', expect.any(String), failure);
      const sink = new Error('sink failed');
      mockOnEvent.mockImplementationOnce(() => { throw sink; });
      cortex.start();
      expect(cortex.isRunning()).toBe(true);
      await vi.advanceTimersByTimeAsync(100);
      expect(cortex.isRunning()).toBe(false);
      expect(error).toHaveBeenCalledWith('SinterCortex', expect.any(String), sink);
    } finally {
      cortex.stop();
      mockOnEvent.mockReset();
      vi.restoreAllMocks();
      vi.useRealTimers();
    }
  });

  it('starts', () => { const c = mk({ loopIntervalMs: 60000 }); c.start(); expect(c.isRunning()).toBe(true); c.stop(); });
  it('stops', () => { const c = mk({ loopIntervalMs: 60000 }); c.start(); c.stop(); expect(c.isRunning()).toBe(false); });
  it('no double-start', () => { const c = mk({ loopIntervalMs: 60000 }); c.start(); c.start(); expect(c.isRunning()).toBe(true); c.stop(); });
  it('tick returns snapshot and proposals', () => { const r = mk().tick(); const { timestamp: _t, ...rest } = r.snapshot; expect(rest).toEqual((() => { const { timestamp, ...rest } = mkS(); return rest; })()); expect(r.proposals).toBeInstanceOf(Array); });
  it('tick reads goals', () => { mockGoals.mockReturnValue([{ id: 'g1', text: 'G', priority: 'normal', category: 'maintenance', status: 'active', createdAt: new Date().toISOString(), updatedAt: new Date().toISOString() }]); expect(mk().tick().goals).toHaveLength(1); });
  it('tick produces proposals from weakness', () => { mockSnapshot.mockReturnValue(mkS({ taskPipeline: { pending: 0, inProgress: 0, completed: 3, failed: 5, skipped: 0, acceptanceRate: 0.3, failureBreakdown: { timeout: 5 } } })); expect(mk().tick().proposals.length).toBeGreaterThanOrEqual(1); });
  it('budget starts at zero', () => { const u = mk().getBudgetUsage(); expect(u.actionsTaken).toBe(0); expect(u.actionsLimit).toBe(10); });
  it('emits loop_tick', async () => { vi.useFakeTimers(); const c = mk({ loopIntervalMs: 50 }); c.start(); await vi.advanceTimersByTimeAsync(180); c.stop(); expect(mockOnEvent.mock.calls.filter((x: any[]) => x[0].type === 'cortex.loop_tick').length).toBeGreaterThanOrEqual(2); vi.useRealTimers(); });
  it('emits action_proposed', async () => { mockSnapshot.mockReturnValue(mkS({ taskPipeline: { pending: 0, inProgress: 0, completed: 3, failed: 5, skipped: 0, acceptanceRate: 0.3, failureBreakdown: {} } })); vi.useFakeTimers(); const c = mk({ loopIntervalMs: 50 }); c.start(); await vi.advanceTimersByTimeAsync(120); c.stop(); expect(mockOnEvent.mock.calls.filter((x: any[]) => x[0].type === 'cortex.action_proposed').length).toBeGreaterThanOrEqual(1); vi.useRealTimers(); });
  it('circuit breaker trips', async () => { mockSnapshot.mockImplementation(() => { throw new Error('fail'); }); vi.useFakeTimers(); const c = mk({ loopIntervalMs: 50, maxConsecutiveFailures: 2 }); c.start(); await vi.advanceTimersByTimeAsync(500); expect(c.isRunning()).toBe(false); expect(mockOnEvent.mock.calls.some((x: any[]) => x[0].data?.circuitBreakerTripped === true)).toBe(true); vi.useRealTimers(); });
  it('events have tickNumber and timestamp', async () => { vi.useFakeTimers(); const c = mk({ loopIntervalMs: 50 }); c.start(); await vi.advanceTimersByTimeAsync(80); c.stop(); for (const call of mockOnEvent.mock.calls) { const e = call[0] as CortexEvent; expect(e.tickNumber).toBeGreaterThanOrEqual(1); expect(Number.isInteger(e.timestamp)).toBe(true); } vi.useRealTimers(); });
  it('tick returns supervision result', () => { const r = mk().tick(); expect(r.supervision).toEqual({ stuckWorkers: [], unobservableWorkers: [], expiredLeases: [] }); expect(r.supervision.stuckWorkers).toBeInstanceOf(Array); expect(r.supervision.expiredLeases).toBeInstanceOf(Array); });
  it('detects stuck workers via snapshot processes', () => { const past = new Date(Date.now() - 3 * 60 * 1000).toISOString(); mockSnapshot.mockReturnValue(mkS({ activeProcesses: [{ name: 'Generate particles', startedAt: past }] })); const r = mk().tick(); expect(r.supervision.stuckWorkers.length).toBeGreaterThanOrEqual(1); expect(r.supervision.stuckWorkers[0].processName).toBe('Generate particles'); });
  it('surfaces processes with invalid start times in stuck_detected (#1309)', async () => { mockSnapshot.mockReturnValue(mkS({ activeProcesses: [{ name: 'Generate particles', startedAt: 'not-a-date' }] })); vi.useFakeTimers(); const c = mk({ loopIntervalMs: 50 }); c.start(); await vi.advanceTimersByTimeAsync(120); c.stop(); const stuckEvents = mockOnEvent.mock.calls.filter((x: any[]) => x[0].type === 'cortex.stuck_detected'); expect(stuckEvents[0][0].data.stuckWorkers).toEqual([]); expect(stuckEvents[0][0].data.unobservableWorkers).toEqual([{ processName: 'Generate particles', startedAt: 'not-a-date', reason: 'invalid-started-at' }]); vi.useRealTimers(); });
  it('emits stuck_detected when workers are stuck', async () => { const past = new Date(Date.now() - 3 * 60 * 1000).toISOString(); mockSnapshot.mockReturnValue(mkS({ activeProcesses: [{ name: 'Generate particles', startedAt: past }] })); vi.useFakeTimers(); const c = mk({ loopIntervalMs: 50 }); c.start(); await vi.advanceTimersByTimeAsync(120); c.stop(); const stuckEvents = mockOnEvent.mock.calls.filter((x: any[]) => x[0].type === 'cortex.stuck_detected'); expect(stuckEvents.length).toBeGreaterThanOrEqual(1); expect(stuckEvents[0][0].data.stuckWorkers).toEqual([expect.objectContaining({ processName: 'Generate particles' })]); vi.useRealTimers(); });
  it('delegates the living loop through the existing Cortex', async () => {
    const request = { cycleId: 'cycle' } as any;
    const dryRun = { cycleId: 'cycle', writes: false };
    const checkpoint = { cycleId: 'cycle', state: 'completed' };
    const conductor = {
      dryRun: vi.fn().mockReturnValue(dryRun),
      run: vi.fn().mockResolvedValue(checkpoint),
    };
    const cortex = new SinterCortex({
      perceptionBus: pb as any,
      goalStore: gs as any,
      config: mkC(),
      onEvent: mockOnEvent,
      livingLoopConductor: conductor as any,
    });
    expect(cortex.dryRunLivingLoop(request)).toBe(dryRun);
    await expect(cortex.conductLivingLoop(request, 'actor', {} as any))
      .resolves.toBe(checkpoint);
    expect(conductor.dryRun).toHaveBeenCalledWith(request);
    expect(conductor.run).toHaveBeenCalledWith(request, 'actor', {});
  });
  it('fails closed when no living-loop conductor is configured', () => {
    expect(() => mk().dryRunLivingLoop({} as any))
      .toThrow('CORTEX_LIVING_LOOP_NOT_CONFIGURED');
  });
});
