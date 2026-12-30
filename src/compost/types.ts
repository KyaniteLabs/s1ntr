import type { LIRToken } from '../core/lir/types.js';
import type { CompostIntakeFilterConfig, IntakeRejection } from './CompostIntakeFilter.js';
export type DigestSchedule = 'manual' | 'daily' | 'weekly';
export type FragmentLayer = 'semantic' | 'structured' | 'raw';
export interface LLMProviderConfig { baseUrl?: string; model?: string; apiKey?: string; timeoutMs?: number; apiStyle?: 'openai' | 'ollama' | 'anthropic'; }
export interface CompostConfig {
  heapDir: string;
  maxHeapSizeBytes: number;
  digestDir: string;
  seedDir: string;
  digestSchedule: DigestSchedule;
  digestDayOfWeek: number;
  soupEnabled: boolean;
  soupPopulationSize: number;
  soupMaxStepsPerCycle: number;
  soupSeedPromotionThreshold: number;
  soupCycleIntervalMs: number;
  llm: LLMProviderConfig;
  seedPromotionThreshold: number;
  maxSeedsPerDigest: number;
  nuggetRetentionDays: number;
  lirEnabled: boolean;
  lirSummaryBudget: number;
  lirBatchSize: number;
  lirMaxSymbolsPerFile: number;
  fitnessWeights?: Partial<import('../evolution/FitnessCombiner.js').FitnessWeights>;
  mapElitesDims?: number[];
  intakeFilter?: CompostIntakeFilterConfig;
}
export interface FragmentMetadata {
  fileType: string;
  timestamp: string;
  hash: string;
  size: number;
  extractedAt: string;
  dimensions?: { width: number; height: number };
  format?: string;
  sampleRate?: number;
  bitrate?: number;
  duration?: number;
  channels?: number;
  bpm?: number;
  musicalKey?: string;
  gps?: { lat: number; lon: number };
  aspectRatio?: string;
  exposure?: number;
  iso?: number;
  vertexCount?: number;
  loc?: number;
  language?: string;
}
export type CompostTaint = 'accepted' | 'unknown' | 'rejected' | 'failed';
export interface CompostProvenance { ancestorDigests: string[]; taint: CompostTaint; qualityAuthority: false; }
export interface CompostFragment {
  id: string;
  source: string;
  domain: string;
  layer: FragmentLayer;
  content: string;
  metadata: FragmentMetadata;
  tags: string[];
  score?: number;
  provenance?: CompostProvenance;
}
export interface FragmentScore {
  total: number;
  novelty: number;
  density: number;
  crossDomain: number;
  metadataRarity: number;
  connectionStrength: number;
  judgment?: 'heuristic-only' | 'heuristic+llm' | 'llm-failed';
}
export type SeedReuseStage = 'retrieved' | 'injected' | 'helpful' | 'harmful';
export interface SeedReuseCounters { retrieved: number; injected: number; helpful: number; harmful: number; attributions: string[]; }
export interface Seed {
  id: string;
  content: string;
  score: number;
  source: { fragments: string[]; collisionType: string; domains: string[]; };
  promotedAt: string;
  usedBy: string[];
  useCount: number;
  lastUsedAt?: string;
  reuse?: SeedReuseCounters;
  provenance?: CompostProvenance;
  lir?: LIRToken;
}
export interface SoupState {
  population: CompostFragment[];
  generation: number;
  bestSeed: CompostFragment | null;
  totalSeedsPromoted: number;
  domainHeatmap: Record<string, number>;
  lastCycleAt: string;
}
export interface CollisionResult {
  fragmentA: CompostFragment;
  fragmentB: CompostFragment;
  strategy: string;
  mergedContent: string;
  score?: number;
  placeholder?: boolean;
  placeholderReason?: 'no-llm' | 'llm-unsuccessful' | 'llm-error';
}
export interface RawByteData { headerHex: string; tailHex: string; sha256: string; size: number; hexChunks: string[]; base64: string | null; }
export interface ExtractionResult { filePath: string; semantic: string | null; metadata: FragmentMetadata; rawBytes: RawByteData; lir?: LIRToken[]; }
export interface DigestStats {
  filesProcessed: number;
  totalBytes: number;
  domains: string[];
  fragmentCount: number;
  collisionCount: number;
  seedsPromoted: number;
  soupCycles: number;
  durationMs: number;
  failures?: DigestFailure[];
  retainedInHeap?: string[];
  intakeRejectedCount?: number;
  intakeRejections?: IntakeRejection[];
}
export interface DigestFailure { filePath: string; stage: 'extract' | 'score'; error: string; }
export interface DigestResult { stats: DigestStats; seeds: Seed[]; digestPath: string; }
export interface GenerationMaterials { seeds: Seed[]; dna: import('../scavenger/types.js').ProjectDNA[]; seedCount: number; dnaCount: number; }
export interface MillStatus { heapSize: number; heapFileCount: number; seedCount: number; soupRunning: boolean; soupGeneration: number; lastDigestAt: string | null; }
export interface SemanticInput { content: string; filePath: string; fileType: string; }
export interface CollisionPair { a: CompostFragment; b: CompostFragment; strategy: string; }
