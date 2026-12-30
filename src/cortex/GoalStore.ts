import { existsSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { randomBytes } from 'node:crypto';
import type { SinterFS } from '../fs/SinterFS.js';
import { canTransitionGoal, IllegalGoalTransitionError } from './GoalLifecycle.js';
import type { CortexGoal, GoalPriority, GoalCategory, GoalStatus } from './types.js';
export { GOAL_STATUSES, GOAL_TRANSITIONS, IllegalGoalTransitionError, canTransitionGoal, isGoalStatus, } from './GoalLifecycle.js';
const GOAL_PREFIX = 'cortex/goal';
export class GoalStore {
  constructor(private fs: SinterFS) {}
  addGoal(input: { text: string; priority?: GoalPriority; category?: GoalCategory }): CortexGoal {
    const now = new Date().toISOString();
    const id = `goal-${Date.now()}-${randomBytes(3).toString('hex')}`;
    const goal: CortexGoal = { id, text: input.text, priority: input.priority ?? 'normal', category: input.category ?? 'maintenance', status: 'active', createdAt: now, updatedAt: now, };
    this.fs.writeManifest(`${GOAL_PREFIX}/${goal.id}/manifest`, goal as unknown as Record<string, unknown>);
    return goal;
  }
  getGoal(goalId: string): CortexGoal | null {
    const data = this.fs.readManifest(`${GOAL_PREFIX}/${goalId}/manifest`);
    return data as unknown as CortexGoal | null;
  }
  listGoals(filter?: { status?: GoalStatus }): CortexGoal[] {
    const manifestsDir = join(this.fs.getProjectRoot(), '.sinter', 'manifests', 'cortex', 'goal');
    if (!existsSync(manifestsDir)) { return []; }
    const entries = readdirSync(manifestsDir, { withFileTypes: true });
    const goals: CortexGoal[] = [];
    for (const entry of entries) {
      if (!entry.isDirectory()) continue;
      const data = this.fs.readManifest(`${GOAL_PREFIX}/${entry.name}/manifest`);
      if (!data) continue;
      const goal = data as unknown as CortexGoal;
      if (filter?.status !== undefined && goal.status !== filter.status) continue;
      goals.push(goal);
    }
    return [...goals].sort((a, b) => a.createdAt.localeCompare(b.createdAt));
  }
  getActiveGoals(): CortexGoal[] { return this.listGoals({ status: 'active' }); }
  completeGoal(goalId: string): CortexGoal | null { return this.transitionGoal(goalId, 'completed'); }
  removeGoal(goalId: string): boolean { return this.transitionGoal(goalId, 'dropped') !== null; }
  private transitionGoal(goalId: string, to: GoalStatus): CortexGoal | null {
    const goal = this.getGoal(goalId);
    if (!goal) return null;
    if (!canTransitionGoal(goal.status, to)) { throw new IllegalGoalTransitionError(goalId, goal.status, to); }
    goal.status = to;
    goal.updatedAt = new Date().toISOString();
    this.fs.writeManifest(`${GOAL_PREFIX}/${goalId}/manifest`, goal as unknown as Record<string, unknown>);
    return goal;
  }
}
