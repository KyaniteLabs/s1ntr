import { SwarmOrchestrator, type SwarmOrchestratorOptions } from '../swarm/SwarmOrchestrator.js';
import type { SwarmConfig, SwarmMode, SwarmResult } from '../swarm/types.js';
import { Domain } from '../types/domains.js';
import { ScoringEngine } from '../core/ScoringEngine.js';
import { abortable, throwIfAborted } from '../utils/abort.js';
export type CollaborationMode = 'swarm';
export interface CollaborationEngineResult { output: string; qualityScore: number; mode: CollaborationMode; durationSeconds: number; converged: boolean; raw: SwarmResult; }
export interface PhaseUpdate { phaseName: string; model: string; action: string; output?: string; quality?: number; duration?: number; }
export interface CollaborationEngineConfig {
  domain?: Domain;
  systemPrompt?: string;
  convergenceThreshold?: number;
  maxRounds?: number;
  callLLM: (prompt: string, systemPrompt?: string) => Promise<string>;
  signal?: AbortSignal;
  swarmConfig?: Partial<SwarmConfig>;
  swarmOptions?: SwarmOrchestratorOptions;
  onProgress?: (update: PhaseUpdate & { mode: CollaborationMode }) => void;
}
export class CollaborationEngine {
  private config: CollaborationEngineConfig;
  private scoringEngine: ScoringEngine;
  constructor(config: CollaborationEngineConfig) {
    this.config = config;
    this.scoringEngine = new ScoringEngine('comprehensive');
  }
  async run(prompt: string): Promise<CollaborationEngineResult> {
    throwIfAborted(this.config.signal);
    const swarmMode = (this.config.swarmConfig?.mode ?? 'hybrid') as SwarmMode;
    const systemPrompt = this.config.systemPrompt ?? '';
    const swarmConfig = {
      ...this.config.swarmConfig,
      maxRounds: this.config.swarmConfig?.maxRounds ?? this.config.maxRounds,
      convergenceThreshold: this.config.swarmConfig?.convergenceThreshold ?? this.config.convergenceThreshold,
    };
    const orchestrator = new SwarmOrchestrator(swarmConfig, {
      ...this.config.swarmOptions,
      signal: this.config.signal,
      calibrationLedgerPath: this.config.swarmOptions?.calibrationLedgerPath ?? this.config.swarmConfig?.calibrationLedgerPath,
      callOllama: (_model, personaSystemPrompt, userPrompt, callOptions) => {
        const signal = callOptions?.signal ?? this.config.signal;
        throwIfAborted(signal);
        return abortable(this.config.callLLM(userPrompt, [systemPrompt, personaSystemPrompt].filter(Boolean).join('\n\n')), signal,);
      },
      onProgress: (data) => {
        throwIfAborted(this.config.signal);
        this.config.onProgress?.({
          mode: 'swarm',
          phaseName: 'Round',
          model: 'Swarm',
          action: `Round ${data.round}/${data.totalRounds}, winner: ${data.winnerId}`,
        });
      },
    });
    const result = await abortable(orchestrator.run(prompt, swarmMode), this.config.signal);
    throwIfAborted(this.config.signal);
    const score = await this.scoringEngine.quick(result.finalOutput);
    throwIfAborted(this.config.signal);
    return { output: result.finalOutput, qualityScore: score, mode: 'swarm', durationSeconds: result.totalDurationMs / 1000, converged: result.converged, raw: result, };
  }
}
