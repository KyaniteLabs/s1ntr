import { authorityRow, type ProductionAuthorityPath } from './types.js';
/**
 * Archive, memory, compost, evolution and routing authority rows.
 * Add new rows here, one per line, instead of editing ProductionAuthorityRegistry.ts.
 */
export const learningAuthorityRows: readonly ProductionAuthorityPath[] = [
  authorityRow('src/learning/QualityArchive.ts:archive', 'archive', 'exploration-archive-authority', 'authoritative',),
  authorityRow('src/harness/HarnessMemory.ts:memory', 'memory', 'operational-memory-authority', 'authoritative',),
  authorityRow('src/runtime-core/OperationalMemoryBoundary.ts:memory', 'memory', 'historical-memory-projection', 'projection-only',),
  authorityRow('src/compost/CompostMill.ts:compost', 'compost', 'compost-exploration-authority', 'authoritative',),
  authorityRow('src/compost/CompostProvenance.ts:compost', 'compost', 'compost-provenance-authority', 'authoritative',),
  authorityRow('src/evolution/MapElites.ts:evolution', 'evolution', 'evolution-exploration-authority', 'authoritative',),
  authorityRow('src/evolution/ExplorationDecisionAdmission.ts:evolution', 'evolution', 'exploration-decision-authority', 'authoritative',),
  authorityRow('src/routing/GeneratorBanditRouter.ts:routing', 'routing', 'routing-recommendation-authority', 'authoritative',),
  authorityRow('bin/sinter:compost', 'compost', 'compost-exploration-authority', 'authoritative',),
  authorityRow('scripts/quality/archive-measure.mjs:archive', 'archive', 'operator-exploration-boundary', 'exploration-only',),
  authorityRow('scripts/quality/rescore-tops.mjs:archive', 'archive', 'operator-exploration-boundary', 'exploration-only',),
  authorityRow('src/learning/ArchiveLearning.ts:archive', 'archive', 'quality-archive-projection', 'projection-only',),
  authorityRow('src/compost/openCompostMill.ts:compost', 'compost', 'compost-observation-projection', 'projection-only',),
  authorityRow('src/tui-bridge/PostGenerationCognitiveWriter.ts:compost', 'compost', 'compost-observation-projection', 'projection-only',),
  authorityRow('src/compost/CompostSoup.ts:evolution', 'evolution', 'exploration-evolution-input', 'exploration-only',),
  authorityRow('src/core/LoopConfig.ts:evolution', 'evolution', 'exploration-configuration', 'proposal-only',),
  authorityRow('src/core/RalphLoop.ts:evolution', 'evolution', 'exploration-evolution-input', 'exploration-only',),
  authorityRow('src/daemon/LivingSiteDaemon.ts:evolution', 'evolution', 'command-proposal-authority', 'proposal-only',),
  authorityRow('src/atelier/GuiEvolution.ts:evolution', 'evolution', 'gui-flywheel-mapelites-authority', 'authoritative',),
];
