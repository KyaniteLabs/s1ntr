import type { ModeConfig, ProductMode } from './ProductMode.js';
export type ModeChangeCallback = (sessionId: string, config: ModeConfig) => void;
export class ModeRegistry {
  private readonly modes = new Map<string, ModeConfig>();
  private readonly onModeChange?: ModeChangeCallback;
  constructor(deps?: { onModeChange?: ModeChangeCallback }) { this.onModeChange = deps?.onModeChange; }
  getMode(sessionId: string): ModeConfig | undefined { return this.modes.get(sessionId); }
  setMode(sessionId: string, mode: ProductMode, profile?: string, autonomy?: string): ModeConfig {
    const prev = this.modes.get(sessionId);
    const config: ModeConfig = { mode, profile: profile as ModeConfig['profile'], autonomy: autonomy as ModeConfig['autonomy'], };
    if (!prev || prev.mode !== mode || prev.profile !== config.profile || prev.autonomy !== config.autonomy) {
      this.modes.set(sessionId, config);
      this.onModeChange?.(sessionId, config);
    } else { this.modes.set(sessionId, config); }
    return config;
  }
  clear(sessionId: string): void { this.modes.delete(sessionId); }
  activeSessions(): string[] { return [...this.modes.keys()]; }
}
