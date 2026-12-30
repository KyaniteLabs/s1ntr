import type { SinterObjectRef } from '../fs/types.js';
import type { CreativeLabelAdmission } from '../learning/CreativeLabelAdmission.js';
export type DescriptorAxis = | 'order-chaos' | 'sparse-dense' | 'symmetry-asymmetry' | 'smooth-bursty' | 'static-evolving' | 'harmonic-dissonant';
export interface DescriptorValue { axis: DescriptorAxis; value: number; }
export interface BehaviorDescriptor { values: DescriptorValue[]; source: string; extractedAt: string; }
export type Provenance = | 'fresh-generation' | 'remix' | 'compost-promotion' | 'dream-recombination' | 'branch' | 'mutation' | 'perturbation-probe';
export interface LineageRecord {
  artifactId: string;
  parentIds: string[];
  provenance: Provenance;
  seed?: string;
  params?: Record<string, unknown>;
  runId?: string;
  createdAt: string;
}
export interface ArchiveCell { cellId: string; coordinates: DescriptorValue[]; elite?: ArchiveEntry; nearElites: ArchiveEntry[]; capacity: number; }
export interface ArchiveEntry {
  id: string;
  artifactRef: SinterObjectRef;
  descriptor: BehaviorDescriptor;
  lineage: LineageRecord;
  qualityScore: number;
  creativeLabel?: CreativeLabelAdmission;
  nimaScore?: number;
  signals: EmergenceSignals;
  preference?: PreferenceRecord;
  archivedAt: string;
  dreamAdmission?: { admissionEligible: true; artifactDigest: string; evidenceDigest: string; artifact: { domain: import('../composition/types.js').DomainType; prompt: string; code: string }; };
}
export interface EmergenceSignals {
  novelty: number;
  noveltyInsufficient?: boolean;
  structure: number;
  temporalRichness: number;
  perturbationResilience: number;
  fertility: number;
  aesthetic: number;
}
export type PreferenceAction =
  | 'pin'
  | 'favorite'
  | 'branch'
  | 'compost'
  | 'more-like-this'
  | 'less-like-this'
  | 'pairwise-a'
  | 'pairwise-b'
  | 'reject'
  /** System-inferred from evaluator score gaps — NOT a user action. Keeps the
   *  taste model trainable before any human pins exist (audit F7); human
   *  preferences carry higher confidence and dominate when present. */
  | 'score-gap';
export interface PreferenceRecord { action: PreferenceAction; artifactId: string; comparedTo?: string; sessionId?: string; capturedAt: string; }
export interface PlacementResult { accepted: boolean; cellId: string; outcome: 'new-cell' | 'replaced-elite' | 'near-elite' | 'rejected'; displaced?: ArchiveEntry; }
export type CreativeTaskType = | 'fresh-exploration' | 'replay-promising' | 'branch-from-pinned' | 'compost-resurrection' | 'dream-recombination' | 'perturbation-probe';
export interface ReplayBudget { replayRatio: number; actionsPerCycle: number; maxConsecutiveReplay: number; }
export interface PromisingState { entry: ArchiveEntry; reason: 'high-fertility' | 'user-pinned' | 'unexplored-niche' | 'stagnant-lineage'; promiseScore: number; }
