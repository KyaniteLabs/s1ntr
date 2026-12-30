import type { CompostConfig, LLMProviderConfig } from './types.js';
import type { CompostIntakeFilterConfig } from './CompostIntakeFilter.js';
type DeepPartial<T> = { [P in keyof T]?: T[P] extends object ? DeepPartial<T[P]> : T[P]; };
export type UserCompostConfig = DeepPartial<CompostConfig>;
export function buildDefaults(projectCompost?: {
  heapDir?: string;
  maxHeapSizeBytes?: number;
  digestDir?: string;
  seedDir?: string;
  digestSchedule?: 'manual' | 'daily' | 'weekly';
  soupEnabled?: boolean;
  soupPopulationSize?: number;
  soupMaxStepsPerCycle?: number;
  seedPromotionThreshold?: number;
  nuggetRetentionDays?: number;
}): CompostConfig {
  const base: CompostConfig = {
  heapDir: projectCompost?.heapDir ?? 'compost/heap/',
  maxHeapSizeBytes: projectCompost?.maxHeapSizeBytes ?? 50 * 1024 * 1024, // 50MB
  digestDir: projectCompost?.digestDir ?? 'compost/digest/',
  seedDir: projectCompost?.seedDir ?? 'compost/seeds/',
  digestSchedule: projectCompost?.digestSchedule ?? 'weekly',
  digestDayOfWeek: 0, // Sunday
  soupEnabled: projectCompost?.soupEnabled ?? true,
  soupPopulationSize: projectCompost?.soupPopulationSize ?? 20,
  soupMaxStepsPerCycle: projectCompost?.soupMaxStepsPerCycle ?? 50,
  soupSeedPromotionThreshold: 0.7,
  soupCycleIntervalMs: 60000, // 1 minute
  llm: {
    baseUrl: 'http://localhost:1234/v1',
    model: 'auto',
    timeoutMs: 30000,
  },
  seedPromotionThreshold: projectCompost?.seedPromotionThreshold ?? 0.4,
  maxSeedsPerDigest: 20,
  nuggetRetentionDays: projectCompost?.nuggetRetentionDays ?? 90,
  lirEnabled: false,
  lirSummaryBudget: 500,
  lirBatchSize: 10,
  lirMaxSymbolsPerFile: 200,
  intakeFilter: { enabled: true, allowAntipatternPostmortems: true, },
  };
  return base;
}
export const DEFAULT_CONFIG: CompostConfig = buildDefaults();
export function mergeConfig(user?: UserCompostConfig, projectCompost?: CompostConfig['seedPromotionThreshold'] extends number ? Parameters<typeof buildDefaults>[0] : never): CompostConfig {
  const defaults = buildDefaults(projectCompost);
  if (!user) return defaults;
  return {
    ...defaults,
    ...user,
    llm: { ...defaults.llm, ...(user.llm as Partial<LLMProviderConfig>), },
    intakeFilter: { ...defaults.intakeFilter, ...(user.intakeFilter as Partial<CompostIntakeFilterConfig>), },
  };
}
