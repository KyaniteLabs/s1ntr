import { authorityRow, type ProductionAuthorityPath } from './types.js';
/**
 * Activation, research-control, source-change, assimilation, plugin and scheduler authority rows.
 * Add new rows here, one per line, instead of editing ProductionAuthorityRegistry.ts.
 */
export const controlAuthorityRows: readonly ProductionAuthorityPath[] = [
  authorityRow('src/dreaming/research/DreamResearchController.ts:research-control', 'research-control', 'dream-research-policy-authority', 'authoritative',),
  authorityRow('src/dreaming/research/DreamKnowledgeActivation.ts:activation', 'activation', 'consolidate-activation-authority', 'authoritative',),
  authorityRow('src/learning/CreativeLabelAdmission.ts:activation', 'activation', 'creative-label-admission-authority', 'authoritative',),
  authorityRow('src/intuition/EvidenceConsolidationCoordinator.ts:activation', 'activation', 'evidence-analysis-only', 'proposal-only',),
  authorityRow('src/runtime-core/AutoresearchExperimentRunner.ts:source-change', 'source-change', 'autoresearch-proposal-authority', 'proposal-only',),
  authorityRow('src/runtime-core/ModelAssimilationGauntlet.ts:assimilation', 'assimilation', 'assimilation-recommendation-authority', 'proposal-only',),
  authorityRow('src/plugins/PluginLoader.ts:plugin', 'plugin', 'scoped-plugin-authority', 'authoritative',),
  authorityRow('src/autonomy/AutonomousGardener.ts:scheduler', 'scheduler', 'command-proposal-authority', 'proposal-only',),
  authorityRow('bin/sinter:scheduler', 'scheduler', 'command-proposal-authority', 'proposal-only',),
  authorityRow('src/intuition/MemoryConsolidator.ts:activation', 'activation', 'legacy-semantic-history', 'quarantined-history',),
  authorityRow('src/runtime-core/SealedIndependentReview.ts:source-change', 'source-change', 'autoresearch-review-authority', 'authoritative',),
  authorityRow('src/tui-bridge/TuiBridgeService.ts:scheduler', 'scheduler', 'command-proposal-authority', 'proposal-only',),
];
