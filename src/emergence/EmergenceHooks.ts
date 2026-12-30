import { BehaviorDescriptorExtractor } from './BehaviorDescriptorExtractor.js';
import { LineageTracker } from './LineageTracker.js';
import { ArchivePlacement } from './ArchivePlacement.js';
import { EmergenceCritic } from './EmergenceCritic.js';
import { ArchiveEntriesFSAdapter } from '../fs/adapters/ArchiveEntries.js';
import type { SinterFS } from '../fs/SinterFS.js';
import type { ArchiveCell, BehaviorDescriptor, LineageRecord, EmergenceSignals, PlacementResult, Provenance, } from './types.js';
import { Logger } from '../utils/Logger.js';
import type { CreativeLabelAdmission } from '../learning/CreativeLabelAdmission.js';
import type { DreamArchiveSourceAdmission, DreamArchiveSourceCapability } from '../dreaming/research/DreamArchiveSourceAdmission.js';
export interface CreativeRunInput {
  output: string;
  qualityScore: number;
  provenance: Provenance;
  parentIds?: string[];
  seed?: string;
  runParams?: Record<string, unknown>;
  runId?: string;
  artifactId?: string;
  lineage?: LineageRecord;
  metadata?: Record<string, unknown>;
  dreamSourceAdmission?: DreamArchiveSourceCapability;
  creativeLabel?: CreativeLabelAdmission;
  verifiedArtifactDigest?: string;
}
export interface CreativeRunResult { descriptor: BehaviorDescriptor; lineage: LineageRecord; signals: EmergenceSignals; placement: PlacementResult; }
export class EmergenceHooks {
  private readonly extractor: BehaviorDescriptorExtractor;
  private readonly lineageTracker: LineageTracker;
  private readonly archive: ArchivePlacement;
  private readonly critic: EmergenceCritic;
  private readonly fsAdapter: ArchiveEntriesFSAdapter;
  private readonly dreamSourceAdmission?: DreamArchiveSourceAdmission;
  private hydrated = false;
  private readonly archiveConfig: { binsPerAxis?: number; nearEliteCapacity?: number; minQuality?: number; };
  constructor(
    liminalFs: SinterFS, archiveConfig?: { binsPerAxis?: number; nearEliteCapacity?: number; minQuality?: number; }, dreamSourceAdmission?: DreamArchiveSourceAdmission,
  ) {
    this.archiveConfig = { binsPerAxis: archiveConfig?.binsPerAxis, nearEliteCapacity: archiveConfig?.nearEliteCapacity, minQuality: archiveConfig?.minQuality, };
    this.extractor = new BehaviorDescriptorExtractor();
    this.lineageTracker = new LineageTracker();
    this.archive = new ArchivePlacement({ ...this.archiveConfig });
    this.critic = new EmergenceCritic();
    this.fsAdapter = new ArchiveEntriesFSAdapter(liminalFs);
    this.dreamSourceAdmission = dreamSourceAdmission;
  }
  hydrateArchive(): ArchiveCell[] {
    const entries = this.fsAdapter.readAllArchiveEntries();
    if (entries.length === 0) return [];
    const archive = new ArchivePlacement({ ...this.archiveConfig });
    for (const entry of entries) {
      archive.place({ artifactRef: entry.artifactRef, descriptor: entry.descriptor, lineage: entry.lineage, qualityScore: entry.qualityScore, signals: entry.signals, });
    }
    return archive.getAllCells();
  }
  async onCreativeRun(input: CreativeRunInput): Promise<CreativeRunResult> {
    if (input.creativeLabel && input.verifiedArtifactDigest !== input.creativeLabel.artifactDigest) { throw new Error('CREATIVE_LABEL_ARTIFACT_MISMATCH'); }
    const descriptor = this.extractor.extract(input.output, input.metadata);
    const lineage = input.lineage ?? await this.lineageTracker.record({ parentIds: input.parentIds, provenance: input.provenance, seed: input.seed, runParams: input.runParams, runId: input.runId, artifactId: input.artifactId, });
    const signals = this.computeSignals(descriptor, input.qualityScore, input.output);
    const placeholderRef = {
      uri: `sinter://artifact/${lineage.artifactId}`,
      kind: 'generated-code' as const,
      ...(input.verifiedArtifactDigest ? { hash: input.verifiedArtifactDigest } : {}),
    };
    const placement = this.archive.place({
      artifactRef: placeholderRef,
      descriptor,
      lineage,
      qualityScore: input.qualityScore,
      signals,
      ...(input.creativeLabel ? { creativeLabel: input.creativeLabel } : {}),
      ...(this.dreamSourceAdmission?.resolve(input.dreamSourceAdmission)
        ? { dreamAdmission: this.dreamSourceAdmission.resolve(input.dreamSourceAdmission) } : {}),
    });
    if (placement.accepted) {
      const entry = placement.outcome === 'new-cell' ? this.archive.getElite(placement.cellId) : this.archive.getCell(placement.cellId)?.elite;
      if (entry) {
        if (input.dreamSourceAdmission && this.dreamSourceAdmission) { this.dreamSourceAdmission.attach(entry, input.dreamSourceAdmission); }
        const { dreamAdmission: _ephemeralAdmission, ...durableEntry } = entry;
        this.fsAdapter.writeArchiveEntry(durableEntry);
      }
    }
    Logger.info('EmergenceHooks',
      `${input.provenance} → ${lineage.artifactId} | q=${input.qualityScore.toFixed(2)} | cell=${placement.cellId} | ${placement.outcome}`,
    );
    return { descriptor, lineage, signals, placement };
  }
  getArchive(): ArchivePlacement {
    if (!this.hydrated) {
      this.hydrated = true;
      for (const entry of this.fsAdapter.readAllArchiveEntries()) {
        this.archive.place({ artifactRef: entry.artifactRef, descriptor: entry.descriptor, lineage: entry.lineage, qualityScore: entry.qualityScore, signals: entry.signals, });
      }
    }
    return this.archive;
  }
  getLineageTracker(): LineageTracker { return this.lineageTracker; }
  getExtractor(): BehaviorDescriptorExtractor { return this.extractor; }
  private computeSignals(descriptor: BehaviorDescriptor, qualityScore: number, output: string): EmergenceSignals {
    const archive = this.archive.getAllElites();
    const result = this.critic.evaluateQuick({ descriptor, qualityScore, archive, output, });
    return result.signals;
  }
  getCritic(): EmergenceCritic { return this.critic; }
}
