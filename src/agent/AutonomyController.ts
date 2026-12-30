export type AutonomyLevel = 'assist' | 'co-create' | 'autopilot';
export interface AutonomyConfig { level: AutonomyLevel; label: string; description: string; }
export const AUTONOMY_LEVELS: Record<AutonomyLevel, AutonomyConfig> = { assist: { level: 'assist', label: 'Assist', description: 'All actions require your review before execution', }, 'co-create': { level: 'co-create', label: 'Co-Create', description: 'Creative actions auto-approved; engineering needs review', }, autopilot: { level: 'autopilot', label: 'Autopilot', description: 'All actions auto-approved — use with caution', }, };
export class AutonomyController {
  private defaultLevel: AutonomyLevel = 'assist';
  private sessionLevels = new Map<string, AutonomyLevel>();
  private resolveLevel(sessionId?: string): AutonomyLevel {
    if (sessionId) return this.sessionLevels.get(sessionId) ?? this.defaultLevel;
    return this.defaultLevel;
  }
  getConfig(sessionId?: string): AutonomyConfig { return AUTONOMY_LEVELS[this.resolveLevel(sessionId)]; }
  get level(): AutonomyLevel { return this.defaultLevel; }
  setLevel(level: string, sessionId?: string): AutonomyConfig | undefined {
    if (!AUTONOMY_LEVELS[level as AutonomyLevel]) return undefined;
    if (sessionId) { this.sessionLevels.set(sessionId, level as AutonomyLevel); } else { this.defaultLevel = level as AutonomyLevel; }
    return AUTONOMY_LEVELS[level as AutonomyLevel];
  }
  requiresReview(actionKind: 'creative' | 'engineering', sessionId?: string): boolean {
    const level = this.resolveLevel(sessionId);
    switch (level) {
      case 'assist':
        return true;
      case 'co-create':
        return actionKind === 'engineering';
      case 'autopilot':
        return false;
    }
  }
  listLevels(): AutonomyConfig[] { return Object.values(AUTONOMY_LEVELS); }
}
