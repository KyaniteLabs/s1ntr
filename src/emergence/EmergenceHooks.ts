/**
 * EmergenceHooks — Phase 13E integration module
 *
 * Orchestrates archive write-through for every creative run.
 * Called after generation, remix, compost promotion, dream, or branch
 * to extract descriptors, track lineage, attempt archive placement,
 * and persist everything through SinterFS.
 *
 * Usage:
 *   const hooks = new EmergenceHooks(liminalFs);
 *   const result = await hooks.onCreativeRun({ output, score, ... });
 */

import { BehaviorDescriptorExtractor } from './BehaviorDescriptorExtractor.js';
import { LineageTracker } from './LineageTracker.js';
import { ArchivePlacement } from './ArchivePlacement.js';
import { EmergenceCritic } from './EmergenceCritic.js';
import { ArchiveEntriesFSAdapter } from '../fs/adapters/ArchiveEntries.js';
import type { SinterFS } from '../fs/SinterFS.js';
import type {
  ArchiveCell,
  BehaviorDescriptor,
  LineageRecord,
  EmergenceSignals,
  PlacementResult,
  Provenance,
} from './types.js';
import { Logger } from '../utils/Logger.js';
import type { CreativeLabelAdmission } from '../learning/CreativeLabelAdmission.js';
import type { DreamArchiveSourceAdmission,
  DreamArchiveSourceCapability } from '../dreaming/research/DreamArchiveSourceAdmission.js';

export interface CreativeRunInput {
  /** The generated output (code, art, etc.) */
  output: string;
  /** Quality score from Evaluation Fabric (0–1) */
  qualityScore: number;
  /** How this artifact was produced */
  provenance: Provenance;
  /** Parent artifact IDs (for remix/branch/dream) */
  parentIds?: string[];
  /** Seed used for generation */
  seed?: string;
  /** Run parameters */
  runParams?: Record<string, unknown>;
  /** Run ID from SinterFS */
  runId?: string;
  /** Stable artifact identity when a durable producer can replay one output. */
  artifactId?: string;
  /** Lineage already persisted by the governed recorder. */
  lineage?: LineageRecord;
  /** Optional metadata for descriptor extraction */
  metadata?: Record<string, unknown>;
  /** Opaque host-issued proof that this exact rendered artifact was owner accepted. */
  dreamSourceAdmission?: DreamArchiveSourceCapability;
  /** Signed label and the independently verified digest of its artifact. */
  creativeLabel?: CreativeLabelAdmission;
  verifiedArtifactDigest?: string;
}

export interface CreativeRunResult {
  descriptor: BehaviorDescriptor;
  lineage: LineageRecord;
  signals: EmergenceSignals;
  placement: PlacementResult;
}

export class EmergenceHooks {
  private readonly extractor: BehaviorDescriptorExtractor;
  private readonly lineageTracker: LineageTracker;
  private readonly archive: ArchivePlacement;
  private readonly critic: EmergenceCritic;
  private readonly fsAdapter: ArchiveEntriesFSAdapter;
  private readonly dreamSourceAdmission?: DreamArchiveSourceAdmission;
  /** Whether the live archive has been replayed from persisted entries yet (lazy, once). */
  private hydrated = false;
  private readonly archiveConfig: {
    binsPerAxis?: number;
    nearEliteCapacity?: number;
    minQuality?: number;
  };

  constructor(
    liminalFs: SinterFS,
    archiveConfig?: {
      binsPerAxis?: number;
      nearEliteCapacity?: number;
      minQuality?: number;
    },
    dreamSourceAdmission?: DreamArchiveSourceAdmission,
  ) {
    this.archiveConfig = {
      binsPerAxis: archiveConfig?.binsPerAxis,
      nearEliteCapacity: archiveConfig?.nearEliteCapacity,
      minQuality: archiveConfig?.minQuality,
    };
    this.extractor = new BehaviorDescriptorExtractor();
    this.lineageTracker = new LineageTracker();
    this.archive = new ArchivePlacement({ ...this.archiveConfig });
    this.critic = new EmergenceCritic();
    this.fsAdapter = new ArchiveEntriesFSAdapter(liminalFs);
    this.dreamSourceAdmission = dreamSourceAdmission;
  }

  /**
   * Hydrate a quality-diversity archive from the emergence experience that
   * previous runs persisted to SinterFS (via {@link onCreativeRun}), and return
   * its cells. This is what lets the autonomy garden accumulate across cycles
   * instead of starting cold: the gardener's `getCells` reads through here so
   * each cycle plans over everything learned so far.
   *
   * Reconstructs cells by replaying persisted entries through a fresh
   * {@link ArchivePlacement} (same binning config as this instance), so it reuses
   * the canonical placement/binning logic rather than duplicating the cell format.
   * Returns `[]` for an empty store — the first-ever cycle hydrates nothing and
   * must not throw.
   */
  hydrateArchive(): ArchiveCell[] {
    const archive = new ArchivePlacement({ ...this.archiveConfig });
    this.replayEntries(archive);
    return archive.getAllCells();
  }

  private replayEntries(archive: ArchivePlacement): void {
    // Quality ties and novelty depend on the incumbent. Ref names are artifact
    // IDs, so filesystem enumeration does not give us the admission order.
    const entries = this.fsAdapter.readAllArchiveEntries();
    entries.sort((a, b) => Date.parse(a.archivedAt) - Date.parse(b.archivedAt));
    for (const entry of entries) {
      archive.place({
        artifactRef: entry.artifactRef,
        descriptor: entry.descriptor,
        lineage: entry.lineage,
        qualityScore: entry.qualityScore,
        signals: entry.signals,
      });
    }
  }

  /**
   * Main hook — call after every creative run.
   * Extracts descriptor, records lineage, attempts archive placement,
   * and persists to SinterFS.
   */
  async onCreativeRun(input: CreativeRunInput): Promise<CreativeRunResult> {
    // 1. Extract behavior descriptor
    if (input.creativeLabel && input.verifiedArtifactDigest !== input.creativeLabel.artifactDigest) {
      throw new Error('CREATIVE_LABEL_ARTIFACT_MISMATCH');
    }
    const descriptor = this.extractor.extract(input.output, input.metadata);

    // 2. Record lineage
    const lineage = input.lineage ?? await this.lineageTracker.record({
      parentIds: input.parentIds,
      provenance: input.provenance,
      seed: input.seed,
      runParams: input.runParams,
      runId: input.runId,
      artifactId: input.artifactId,
    });

    // 3. Compute emergence signals via EmergenceCritic ensemble
    const signals = this.computeSignals(descriptor, input.qualityScore, input.output);

    // 4. Attempt archive placement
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

    // 5. Persist to SinterFS if accepted
    if (placement.accepted) {
      const cell = this.archive.getCell(placement.cellId);
      const entry = placement.outcome === 'near-elite'
        ? cell?.nearElites.find(candidate => candidate.id === placeholderRef.uri)
        : cell?.elite;

      if (entry) {
        if (input.dreamSourceAdmission && this.dreamSourceAdmission) {
          this.dreamSourceAdmission.attach(entry, input.dreamSourceAdmission);
        }
        const { dreamAdmission: _ephemeralAdmission, ...durableEntry } = entry;
        this.fsAdapter.writeArchiveEntry(durableEntry);
      }
    }

    Logger.info('EmergenceHooks',
      `${input.provenance} → ${lineage.artifactId} | q=${input.qualityScore.toFixed(2)} | cell=${placement.cellId} | ${placement.outcome}`,
    );

    return { descriptor, lineage, signals, placement };
  }

  /**
   * Get the archive for direct querying (used by CLI and Cortex). Lazily replays
   * everything previous runs persisted into the LIVE archive on first access, so
   * consumers (garden status/start/rebalance, lineage, stats) see accumulated history
   * instead of a cold, empty archive — previously they read `this.archive` empty even
   * with dozens of persisted cells, which floored garden health at the 10% "no data"
   * default. The per-generation `onCreativeRun` path does NOT call getArchive(), so it
   * stays lean (no replay on every generation).
   */
  getArchive(): ArchivePlacement {
    if (!this.hydrated) {
      this.replayEntries(this.archive);
      this.hydrated = true;
    }
    return this.archive;
  }

  /** Get the lineage tracker for ancestry queries. */
  getLineageTracker(): LineageTracker {
    return this.lineageTracker;
  }

  /** Get the descriptor extractor. */
  getExtractor(): BehaviorDescriptorExtractor {
    return this.extractor;
  }

  /**
   * Signal computation via EmergenceCritic ensemble.
   * Uses quick evaluation for high-throughput creative runs.
   */
  private computeSignals(descriptor: BehaviorDescriptor, qualityScore: number, output: string): EmergenceSignals {
    const archive = this.archive.getAllElites();
    const result = this.critic.evaluateQuick({
      descriptor,
      qualityScore,
      archive,
      output,
    });
    return result.signals;
  }

  /** Get the EmergenceCritic for direct evaluation. */
  getCritic(): EmergenceCritic {
    return this.critic;
  }
}
