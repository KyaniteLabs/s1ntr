import { SwarmMode, type SwarmConfig } from '../../swarm/types.js';
export interface SwarmOptions {
  enabled?: boolean;
  config?: Partial<SwarmConfig>;
  mode?: SwarmMode;
  swarmSize?: number;
  staggerDelay?: number;
  agentTimeout?: number;
  continueOnFailure?: boolean;
}
export function normalizeSwarmOptions(
  options?: SwarmOptions | null
): Required<Pick<SwarmOptions, 'enabled' | 'mode'>> &
  Pick<SwarmOptions, 'config' | 'swarmSize' | 'staggerDelay' | 'agentTimeout' | 'continueOnFailure'> {
  return {
    enabled: options?.enabled ?? false,
    config: options?.config ?? {},
    mode: options?.mode ?? SwarmMode.HYBRID,
    swarmSize: options?.swarmSize,
    staggerDelay: options?.staggerDelay,
    agentTimeout: options?.agentTimeout,
    continueOnFailure: options?.continueOnFailure,
  };
}
