import { createHash } from 'node:crypto';
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { homedir } from 'node:os';
import { ArchiveEntriesFSAdapter } from '../fs/adapters/ArchiveEntries.js';
import { PreferenceEventsFSAdapter } from '../fs/adapters/PreferenceEvents.js';
import type { SinterFS } from '../fs/SinterFS.js';
import type { ArchiveEntry, PreferenceAction, PreferenceRecord } from '../emergence/types.js';
import type { SinterObjectRef } from '../fs/types.js';
import { PreferenceDatasetBuilder } from './PreferenceDatasetBuilder.js';
import { PreferenceEventLogger } from './PreferenceEventLogger.js';
import { TasteModelTrainer, type TasteModelWeights } from './TasteModelTrainer.js';
import { TasteModelEvaluator, splitEntriesByRoot } from './TasteModelEvaluator.js';
import { NimaService, isValidNimaScore, type NimaResult } from './NimaService.js';
import { Logger } from '../utils/Logger.js';
import type { RenderDomain } from '../render/HeadlessRenderer.js';
import { bootstrapProductionCreativeAdmissionSigner } from '../runtime-core/CreativeAdmissionAuthority.js';
import { isCreativeLabelAdmitted } from './CreativeLabelAdmission.js';
export interface TasteLearningRecordResult { record: PreferenceRecord; persisted: boolean; ref: SinterObjectRef; }
export interface TasteTrainingSummary {
  archiveEntryCount: number;
  preferenceEventCount: number;
  pairCount: number;
  persisted: boolean;
  reason?: string;
  weights?: TasteModelWeights;
  ref?: SinterObjectRef;
  heldOutStatus?: 'evaluated' | 'insufficient-roots' | 'no-held-out-pairs';
  nimaEnrichment?: NimaEnrichmentReport;
}
export interface NimaEnrichmentReport { status: 'applied' | 'unavailable' | 'incomplete' | 'empty'; scored: number; missingPreview: number; failedScore: number; }
const MIN_ROOTS_FOR_HOLDOUT = 5;
export interface NimaScorer { isAvailable(): Promise<boolean>; score(image: Buffer | Uint8Array): Promise<NimaResult | null>; }
export type PreviewProvider = (entry: ArchiveEntry) => Buffer | null | Promise<Buffer | null>;
export interface TasteLearningServiceConfig { prefDir?: string; nima?: NimaScorer; previewProvider?: PreviewProvider; }
const MODEL_REF_NAME = 'taste/model/latest';
const NIMA_VISUAL_DOMAINS: ReadonlySet<RenderDomain> = new Set<RenderDomain>(['p5', 'glsl', 'three', 'hydra', 'svg', 'ascii', 'textgen', 'kinetic', 'nbe',]);
export function createRenderedPreviewProvider(sinterFs: SinterFS): PreviewProvider {
  let rendererModule: Promise<typeof import('../render/HeadlessRenderer.js')> | null = null;
  const loadRenderer = (): Promise<typeof import('../render/HeadlessRenderer.js')> => (rendererModule ??= import('../render/HeadlessRenderer.js'));
  return async (entry): Promise<Buffer | null> => {
    try {
      const artifact = sinterFs.readArtifact(entry.artifactRef);
      if (!artifact) {
        Logger.warn('TasteLearningService', `No artifact content for archive entry ${entry.id}; skipping NIMA preview`);
        return null;
      }
      const code = artifact.toString('utf-8');
      const { HeadlessRenderer } = await loadRenderer();
      const domain = HeadlessRenderer.detectDomain(code);
      if (!NIMA_VISUAL_DOMAINS.has(domain)) { return null; }
      const result = await HeadlessRenderer.getInstance().render(code, { domain });
      const screenshot = result.screenshot;
      if (!result.success || !screenshot || !screenshot.success || screenshot.buffer.length === 0) {
        Logger.warn(
          'TasteLearningService',
          `Preview render failed for archive entry ${entry.id}${result.error ? `: ${result.error}` : ''}; falling back to existing qualityScore`,
        );
        return null;
      }
      return screenshot.buffer;
    } catch (error) {
      Logger.warn(
        'TasteLearningService',
        `Preview render threw for archive entry ${entry.id}: ${error instanceof Error ? error.message : String(error)}; falling back to existing qualityScore`,
      );
      return null;
    }
  };
}
export class TasteLearningService {
  private readonly sinterFs: SinterFS;
  private readonly logger: PreferenceEventLogger;
  private readonly preferenceAdapter: PreferenceEventsFSAdapter;
  private readonly archiveAdapter: ArchiveEntriesFSAdapter;
  private readonly nima: NimaScorer;
  private readonly previewProvider: PreviewProvider;
  constructor(sinterFs: SinterFS, config: TasteLearningServiceConfig = {}) {
    this.sinterFs = sinterFs;
    this.logger = new PreferenceEventLogger({ prefDir: config.prefDir ?? TasteLearningService.preferenceDirForProject(sinterFs), });
    this.preferenceAdapter = new PreferenceEventsFSAdapter(sinterFs);
    this.archiveAdapter = new ArchiveEntriesFSAdapter(sinterFs);
    this.nima = config.nima ?? NimaService.getInstance();
    this.previewProvider = config.previewProvider ?? createRenderedPreviewProvider(sinterFs);
  }
  static preferenceDirForProject(sinterFs: SinterFS): string { return join(sinterFs.getProjectRoot(), '.sinter', 'preferences'); }
  async recordPreference(params: { action: PreferenceAction; artifactId: string; comparedTo?: string; sessionId?: string; }): Promise<TasteLearningRecordResult> {
    const record = await this.logger.log(params);
    const ref = this.preferenceAdapter.writePreferenceEvent(record);
    return { record, ref, persisted: true };
  }
  async trainFromProject(): Promise<TasteTrainingSummary> {
    try {
      await bootstrapProductionCreativeAdmissionSigner(join(homedir(), '.sinter', 'authority', 'liminal-command-receipt.key'));
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error;
    }
    const archiveEntries = this.archiveAdapter.readAllArchiveEntries();
    const preferenceEvents = await this.logger.getEvents();
    const admittedEntries = archiveEntries.filter(entry => this.isVerifiedTrainingEntry(entry));
    const enrichableEntries = admittedEntries.filter(entry => entry.creativeLabel?.trainingEvidence === undefined);
    const { entries: enrichedSubset, report: nimaEnrichment } = enrichableEntries.length > 0
      ? await this.enrichWithNimaReport(enrichableEntries)
      : { entries: [], report: null };
    const enrichedById = new Map(enrichedSubset.map(entry => [entry.id, entry]));
    const enrichedEntries = admittedEntries.map(entry =>
      entry.creativeLabel?.trainingEvidence !== undefined ? entry : (enrichedById.get(entry.id) ?? entry),
    );
    const trainingEntries = this.attachPreferences(enrichedEntries, preferenceEvents);
    const split = splitEntriesByRoot(trainingEntries, undefined, MIN_ROOTS_FOR_HOLDOUT);
    const builder = new PreferenceDatasetBuilder();
    const dataset = builder.build(split.train);
    if (archiveEntries.length === 0) {
      return { archiveEntryCount: 0, preferenceEventCount: preferenceEvents.length, pairCount: 0, persisted: false, reason: 'no archive entries', nimaEnrichment: nimaEnrichment ?? undefined, };
    }
    if (dataset.pairs.length === 0) {
      return {
        archiveEntryCount: archiveEntries.length,
        preferenceEventCount: preferenceEvents.length,
        pairCount: 0,
        persisted: false,
        reason: admittedEntries.length === 0 ? 'no rendered admitted labels' : 'no usable preference pairs',
        nimaEnrichment: nimaEnrichment ?? undefined,
      };
    }
    const trained = new TasteModelTrainer().train(dataset.pairs);
    const heldOutPairs = split.test.length > 0 ? builder.build(split.test).pairs : [];
    let heldOutStatus: TasteTrainingSummary['heldOutStatus'] = 'insufficient-roots';
    let weights: TasteModelWeights = trained;
    if (split.test.length > 0) { heldOutStatus = heldOutPairs.length > 0 ? 'evaluated' : 'no-held-out-pairs'; }
    if (heldOutStatus === 'evaluated') {
      const heldOut = new TasteModelEvaluator().evaluatePairs(heldOutPairs, trained);
      weights = { ...trained, heldOutAgreement: heldOut.agreement, heldOutTieRate: heldOut.tieRate, heldOutPairCount: heldOut.pairCount, };
    }
    const ref = this.persistModel(weights);
    return {
      archiveEntryCount: archiveEntries.length,
      preferenceEventCount: preferenceEvents.length,
      pairCount: dataset.pairs.length,
      persisted: true,
      weights,
      ref,
      nimaEnrichment: nimaEnrichment ?? undefined,
      heldOutStatus,
    };
  }
  private isVerifiedTrainingEntry(entry: ArchiveEntry): boolean {
    const label = entry.creativeLabel;
    if (!label || entry.artifactRef.hash !== label.artifactDigest || !isCreativeLabelAdmitted(label, 'evaluator-training')) return false;
    const evidence = label.trainingEvidence;
    if (evidence) {
      if (entry.id !== `sinter://artifact/${evidence.operationDigest}`
        || entry.lineage.artifactId !== evidence.operationDigest
        || entry.lineage.provenance !== 'fresh-generation'
        || !Array.isArray(entry.lineage.parentIds) || entry.lineage.parentIds.length !== 0
        || entry.qualityScore !== evidence.quality) return false;
    }
    try {
      const source = this.sinterFs.readArtifact(entry.artifactRef);
      if (source !== null) {
        return createHash('sha256').update(source).digest('hex') === label.artifactDigest;
      }
      // W1-07: AssetStore.getContent returns null both when a blob is missing AND when
      // SHA-256 verification fails on tampered bytes. Never admit tampered blobs via the
      // no-blob owner-preference fallback.
      const blobPath = entry.artifactRef.path;
      const hash = entry.artifactRef.hash ?? label.artifactDigest;
      const objectsPath = /^[a-f0-9]{64}$/i.test(hash)
        ? join(this.sinterFs.getProjectStore().getEventStore().getObjectsDir(), hash.slice(0, 2), hash.slice(2))
        : null;
      if ((blobPath && existsSync(blobPath)) || (objectsPath && existsSync(objectsPath))) {
        return false;
      }
      return !evidence
        && label.trustKind === 'owner-preference'
        && entry.lineage.provenance === 'fresh-generation'
        && Array.isArray(entry.lineage.parentIds) && entry.lineage.parentIds.length === 0
        && entry.lineage.runId === label.artifactDigest;
    } catch { return false; }
  }
  async enrichArchiveWithNima(entries: ArchiveEntry[]): Promise<ArchiveEntry[]> { return (await this.enrichWithNimaReport(entries)).entries; }
  private async enrichWithNimaReport(entries: ArchiveEntry[]): Promise<{ entries: ArchiveEntry[]; report: NimaEnrichmentReport }> {
    const empty = { scored: 0, missingPreview: 0, failedScore: 0 };
    if (entries.length === 0) { return { entries: entries, report: { status: 'empty', ...empty } }; }
    if (!(await this.nima.isAvailable())) { return { entries: entries, report: { status: 'unavailable', ...empty } }; }
    const enriched: ArchiveEntry[] = [];
    let missingPreview = 0;
    let failedScore = 0;
    for (const entry of entries) {
      let preview: Buffer | null;
      try {
        preview = await this.previewProvider(entry);
      } catch (error) {
        Logger.warn(
          'TasteLearningService',
          `Preview provider threw for archive entry ${entry.id}: ${error instanceof Error ? error.message : String(error)}`,
        );
        missingPreview++;
        continue;
      }
      if (!preview) {
        missingPreview++;
        continue;
      }
      let result: { score: number } | null;
      try {
        result = await this.nima.score(preview);
      } catch (error) {
        Logger.warn(
          'TasteLearningService',
          `NIMA score threw for archive entry ${entry.id}: ${error instanceof Error ? error.message : String(error)}`,
        );
        failedScore++;
        continue;
      }
      if (!result || !isValidNimaScore(result.score)) {
        failedScore++;
        continue;
      }
      const normalizedQuality = Math.max(0, Math.min(1, result.score / 10));
      enriched.push({ ...entry, qualityScore: normalizedQuality, nimaScore: result.score });
    }
    if (missingPreview > 0 || failedScore > 0) {
      const report: NimaEnrichmentReport = { status: 'incomplete', scored: enriched.length, missingPreview, failedScore };
      Logger.warn('TasteLearningService',
        `NIMA enrichment incomplete (${enriched.length} scored, ${missingPreview} without preview, ${failedScore} failed); training on prior quality for all entries`);
      return { entries, report };
    }
    return { entries: enriched, report: { status: 'applied', scored: enriched.length, missingPreview: 0, failedScore: 0 } };
  }
  loadLatestModel(): TasteModelWeights | null {
    const ref = this.sinterFs.readRef(MODEL_REF_NAME);
    if (!ref) return null;
    try {
      const content = this.sinterFs.readArtifact(ref);
      if (!content) return null;
      const parsed = JSON.parse(content.toString('utf-8')) as TasteModelWeights;
      return this.isTasteModelWeights(parsed) ? parsed : null;
    } catch { return null; }
  }
  private attachPreferences(
    entries: ArchiveEntry[], preferences: PreferenceRecord[],
  ): ArchiveEntry[] {
    const latestByArtifact = new Map<string, PreferenceRecord>();
    for (const record of preferences) {
      const recordTs = new Date(record.capturedAt).getTime();
      if (!Number.isFinite(recordTs)) continue;
      const prior = latestByArtifact.get(record.artifactId);
      const priorTs = prior ? new Date(prior.capturedAt).getTime() : Number.NEGATIVE_INFINITY;
      if (!prior || !Number.isFinite(priorTs) || recordTs >= priorTs) { latestByArtifact.set(record.artifactId, record); }
    }
    return entries.map(entry => { const preference = latestByArtifact.get(entry.id); return preference ? { ...entry, preference } : entry; });
  }
  private persistModel(weights: TasteModelWeights): SinterObjectRef {
    const ref = this.sinterFs.writeArtifact({
      kind: 'taste-model',
      content: JSON.stringify(weights, null, 2),
      filename: 'taste-model-latest.json',
      metadata: {
        pairCount: weights.pairCount,
        trainingAgreement: weights.trainingAgreement,
        ...(weights.heldOutAgreement !== undefined ? { heldOutAgreement: weights.heldOutAgreement } : {}),
        trainedAt: weights.trainedAt,
      },
    });
    this.sinterFs.writeRef(MODEL_REF_NAME, ref);
    return ref;
  }
  private isTasteModelWeights(value: unknown): value is TasteModelWeights {
    if (!value || typeof value !== 'object') return false;
    const candidate = value as Partial<TasteModelWeights>;
    return Array.isArray(candidate.axisWeights) && typeof candidate.qualityWeight === 'number' && typeof candidate.trainedAt === 'string'
      && typeof candidate.pairCount === 'number'
      && typeof candidate.trainingAgreement === 'number';
  }
}
