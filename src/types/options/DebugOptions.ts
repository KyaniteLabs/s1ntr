export type LogLevel = 'debug' | 'info' | 'warn' | 'error';
export interface DebugOptions { logLevel?: LogLevel; telemetry?: boolean; saveIntermediate?: boolean; debugOutputDir?: string; verbose?: boolean; }
export const DEFAULT_DEBUG_OPTIONS: Required<DebugOptions> = { logLevel: 'warn', telemetry: false, saveIntermediate: false, debugOutputDir: '.debug', verbose: false, };
export function normalizeDebugOptions(
  options?: DebugOptions | null
): Required<DebugOptions> {
  const logLevel = options?.verbose ? 'debug' : (options?.logLevel ?? DEFAULT_DEBUG_OPTIONS.logLevel);
  return {
    logLevel,
    telemetry: options?.telemetry ?? DEFAULT_DEBUG_OPTIONS.telemetry,
    saveIntermediate: options?.saveIntermediate ?? DEFAULT_DEBUG_OPTIONS.saveIntermediate,
    debugOutputDir: options?.debugOutputDir ?? DEFAULT_DEBUG_OPTIONS.debugOutputDir,
    verbose: options?.verbose ?? DEFAULT_DEBUG_OPTIONS.verbose,
  };
}
export function shouldLog(currentLevel: LogLevel, messageLevel: LogLevel): boolean {
  const levels: Record<LogLevel, number> = { debug: 0, info: 1, warn: 2, error: 3, };
  return levels[messageLevel] >= levels[currentLevel];
}
