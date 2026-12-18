import { Logger } from '../utils/Logger.js';
import type { CortexSnapshot, CortexGoal, CortexConfig, ActiveLease, StuckWorker, UnobservableWorker } from './types.js';
import { BudgetTracker } from './BudgetTracker.js';
import { PriorityAllocator } from './PriorityAllocator.js';
import { ActionProposer } from './ActionProposer.js';
import { CortexSupervisor } from './CortexSupervisor.js';
import { StuckDetector } from './StuckDetector.js';
import type { ActionProposal } from './ActionProposer.js';
import type {
  CortexLivingLoopConductor,
  LivingLoopCheckpoint,
  LivingLoopDryRun,
  LivingLoopRequest,
  LivingLoopStepExecutor,
} from './CortexLivingLoop.js';

export interface CortexEvent {
  type:
    | 'cortex.loop_tick'
    | 'cortex.decision'
    | 'cortex.action_proposed'
    | 'cortex.stuck_detected'
    | 'cortex.lease_expired';
  tickNumber: number;
  timestamp: number;
  data: Record<string, unknown>;
}

export interface SinterCortexDeps {
  perceptionBus: { getSnapshot(): CortexSnapshot };
  goalStore: { getActiveGoals(): CortexGoal[] };
  config: CortexConfig;
  onEvent: (event: CortexEvent) => void;
  livingLoopConductor?: CortexLivingLoopConductor;
}

interface SupervisionResult {
  stuckWorkers: StuckWorker[];
  unobservableWorkers: UnobservableWorker[];
  expiredLeases: ActiveLease[];
}

export class SinterCortex {
  private readonly allocator = new PriorityAllocator();
  private readonly budget: BudgetTracker;
  private readonly proposer: ActionProposer;
  private readonly supervisor = new CortexSupervisor();
  private readonly stuckDetector = new StuckDetector();
  private abortController: AbortController | null = null;
  private running = false;
  private tickNumber = 0;
  private consecutiveFailures = 0;
  private latestDecisions: ActionProposal[] = [];
  private latestStuckWorkers: StuckWorker[] = [];

  constructor(private deps: SinterCortexDeps) {
    this.budget = new BudgetTracker({
      actionsLimit: deps.config.budgetActionsLimit,
      tokenLimit: deps.config.budgetTokenLimit,
    });
    this.proposer = new ActionProposer(this.budget, deps.config.autonomyLevel);
  }

  start(): void {
    if (this.running) return;
    this.running = true;
    this.consecutiveFailures = 0;
    const controller = new AbortController();
    this.abortController = controller;
    void this.loop(controller.signal).catch(error => {
      if (this.abortController === controller) this.stop();
      Logger.error('SinterCortex', 'Background loop terminated unexpectedly', error);
    });
  }

  stop(): void {
    this.running = false;
    this.abortController?.abort();
    this.abortController = null;
  }

  isRunning(): boolean {
    return this.running;
  }

  tick(): {
    snapshot: CortexSnapshot;
    goals: CortexGoal[];
    proposals: ActionProposal[];
    supervision: SupervisionResult;
  } {
    this.tickNumber++;
    this.budget.reset();
    const snapshot = this.deps.perceptionBus.getSnapshot();
    const goals = this.deps.goalStore.getActiveGoals();
    const ranked = this.allocator.rank(snapshot, goals);
    const proposals = this.proposer.propose(ranked);

    // Grant leases for new proposals
    for (const p of proposals) {
      const deadlineMs = this.deadlineForAction(p.actionType);
      this.supervisor.grantLease(
        `${this.tickNumber}-${p.actionType}`,
        deadlineMs,
        p.reasoning,
      );
    }

    // Check supervision
    const supervision = this.supervise(snapshot);

    this.latestDecisions = proposals;
    this.latestStuckWorkers = supervision.stuckWorkers;
    return { snapshot, goals, proposals, supervision };
  }

  getBudgetUsage() {
    return this.budget.getUsage();
  }

  dryRunLivingLoop(request: LivingLoopRequest): LivingLoopDryRun {
    if (!this.deps.livingLoopConductor) {
      throw new Error('CORTEX_LIVING_LOOP_NOT_CONFIGURED');
    }
    return this.deps.livingLoopConductor.dryRun(request);
  }

  conductLivingLoop(
    request: LivingLoopRequest,
    actorId: string,
    executor: LivingLoopStepExecutor,
  ): Promise<LivingLoopCheckpoint> {
    if (!this.deps.livingLoopConductor) {
      throw new Error('CORTEX_LIVING_LOOP_NOT_CONFIGURED');
    }
    return this.deps.livingLoopConductor.run(request, actorId, executor);
  }

  getState() {
    return {
      tickNumber: this.tickNumber,
      decisions: this.latestDecisions,
      stuckWorkers: this.latestStuckWorkers,
    };
  }

  private supervise(snapshot: CortexSnapshot): SupervisionResult {
    // Check expired leases
    const expiredLeases = this.supervisor.checkExpired();

    // Detect stuck workers from active processes
    const stuckWorkers = this.stuckDetector.detect(
      snapshot.activeProcesses,
      snapshot.timestamp,
    );

    // Processes with unmeasurable age stay visible instead of being skipped (#1309).
    const unobservableWorkers = this.stuckDetector.detectUnobservable(
      snapshot.activeProcesses,
      snapshot.timestamp,
    );

    return { stuckWorkers, unobservableWorkers, expiredLeases };
  }

  private deadlineForAction(actionType: string): number {
    switch (actionType) {
      case 'resolve-stuck-worker':
        return 30_000; // 30 seconds
      case 'improve-coverage':
      case 'increase-score':
        return 120_000; // 2 minutes
      default:
        return 60_000; // 1 minute
    }
  }

  private async loop(signal: AbortSignal): Promise<void> {
    const emit = (type: CortexEvent['type'], data: Record<string, unknown>) => {
      if (!signal.aborted) this.emit(type, data);
    };
    while (!signal.aborted) {
      try {
        const result = this.tick();

        emit('cortex.loop_tick', {
          tickNumber: this.tickNumber,
          budgetUsage: this.budget.getUsage(),
        });

        // Emit supervision events — always emit stuck state so TUI clears when recovered
        emit('cortex.stuck_detected', {
          stuckWorkers: result.supervision.stuckWorkers,
          unobservableWorkers: result.supervision.unobservableWorkers,
        });
        if (result.supervision.expiredLeases.length > 0) {
          emit('cortex.lease_expired', {
            expiredLeases: result.supervision.expiredLeases,
          });
        }

        // Emit decision events for proposals
        for (const p of result.proposals) {
          emit('cortex.decision', {
            actionType: p.actionType,
            score: p.score,
            reasoning: p.reasoning,
            goalIds: p.goalIds,
            reviewRequired: p.reviewRequired,
          });
          emit('cortex.action_proposed', { proposal: p });
        }

        if (!signal.aborted) this.consecutiveFailures = 0;
      } catch (error) {
        Logger.warn('SinterCortex', `Tick ${this.tickNumber} failed`, error);
        if (signal.aborted) return;
        this.consecutiveFailures++;
        if (this.consecutiveFailures >= this.deps.config.maxConsecutiveFailures) {
          emit('cortex.loop_tick', {
            tickNumber: this.tickNumber,
            circuitBreakerTripped: true,
            consecutiveFailures: this.consecutiveFailures,
          });
          if (!signal.aborted) this.stop();
          return;
        }
      }

      // A callback can stop the loop synchronously, before we attach the listener.
      if (signal.aborted) return;
      await new Promise<void>(resolve => {
        const finish = () => {
          clearTimeout(timer);
          signal.removeEventListener('abort', finish);
          resolve();
        };
        const timer = setTimeout(finish, this.deps.config.loopIntervalMs);
        signal.addEventListener('abort', finish, { once: true });
      });
    }
  }

  private emit(type: CortexEvent['type'], data: Record<string, unknown>): void {
    this.deps.onEvent({
      type,
      tickNumber: this.tickNumber,
      timestamp: Date.now(),
      data,
    });
  }
}
