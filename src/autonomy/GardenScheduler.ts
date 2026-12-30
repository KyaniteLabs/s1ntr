import type { GardenPolicyDecision } from './GardenPolicy.js';
import type { LoopActivity } from './LoopMixPolicy.js';
import type { GardenHealthMetrics } from './GardenHealthMonitor.js';
export type GardenMode = 'assist' | 'co-create' | 'autopilot';
export interface ScheduledAction { decision: GardenPolicyDecision; scheduledAt: number; activity: LoopActivity; budget: number; }
export interface GardenSchedulerConfig { maxConcurrent?: number; budgetPerAction?: number; cycleIntervalMs?: number; modeLimits?: Record<GardenMode, number>; }
const DEFAULT_MODE_LIMITS: Record<GardenMode, number> = { assist: 2, 'co-create': 5, autopilot: 10, };
export class GardenScheduler {
  private readonly maxConcurrent: number;
  private readonly budgetPerAction: number;
  private readonly cycleIntervalMs: number;
  private readonly modeLimits: Record<GardenMode, number>;
  private readonly history: ScheduledAction[] = [];
  private readonly running = new Set<ScheduledAction>();
  constructor(config: GardenSchedulerConfig = {}) {
    this.maxConcurrent = config.maxConcurrent ?? 3;
    this.budgetPerAction = config.budgetPerAction ?? 10;
    this.cycleIntervalMs = config.cycleIntervalMs ?? 30000;
    this.modeLimits = config.modeLimits ?? DEFAULT_MODE_LIMITS;
  }
  schedule(
    decisions: GardenPolicyDecision[], activities: LoopActivity[], mode: GardenMode, _health?: GardenHealthMetrics,
  ): ScheduledAction[] {
    const limit = this.modeLimits[mode];
    const available = Math.max(0, this.capacity(mode) - this.running.size);
    const toSchedule = decisions.slice(0, available);
    const now = Date.now();
    const scheduled: ScheduledAction[] = toSchedule.map((decision, i) => ({ decision, scheduledAt: now + i * (this.cycleIntervalMs / limit), activity: activities[i % activities.length] ?? 'exploration', budget: this.budgetPerAction, }));
    this.history.push(...scheduled);
    for (const action of scheduled) this.running.add(action);
    if (this.history.length > 100) { this.history.splice(0, this.history.length - 100); }
    return scheduled;
  }
  complete(action: ScheduledAction): void { this.running.delete(action); }
  getCycleInterval(mode: GardenMode): number {
    if (mode === 'assist') return this.cycleIntervalMs * 2;
    if (mode === 'co-create') return this.cycleIntervalMs;
    return Math.max(5000, this.cycleIntervalMs / 2);
  }
  hasCapacity(mode: GardenMode): boolean { return this.running.size < this.capacity(mode); }
  getRunningCount(): number { return this.running.size; }
  private capacity(mode: GardenMode): number { return Math.min(this.maxConcurrent, this.modeLimits[mode]); }
  getHistory(): ScheduledAction[] { return [...this.history]; }
  getModeLimit(mode: GardenMode): number { return this.modeLimits[mode]; }
}
