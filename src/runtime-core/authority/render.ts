import { authorityRow, type ProductionAuthorityPath } from './types.js';
/**
 * Renderer and evaluator authority rows.
 * Add new rows here, one per line, instead of editing ProductionAuthorityRegistry.ts.
 */
export const renderAuthorityRows: readonly ProductionAuthorityPath[] = [
  authorityRow('src/cli/LiminalAuthoritativeCreate.ts:renderer', 'renderer', 'render-domain-authority', 'authoritative',),
  authorityRow('src/cli/LiminalAuthoritativeCreate.ts:evaluator', 'evaluator', 'evaluation-domain-authority', 'authoritative',),
  authorityRow('src/cli/LiminalRerenderReevaluate.ts:renderer', 'renderer', 'render-domain-authority', 'authoritative',),
  authorityRow('src/cli/LiminalBatchLane.ts:renderer', 'renderer', 'render-domain-authority', 'authoritative',),
  authorityRow('src/runtime-core/ProductionLiminalRuntime.ts:renderer', 'renderer', 'render-domain-authority', 'authoritative',),
  authorityRow('src/composition/LayerPngExporter.ts:renderer', 'renderer', 'render-observation-capability', 'projection-only',),
  authorityRow('src/core/RalphLoop.ts:renderer', 'renderer', 'render-observation-capability', 'projection-only',),
  authorityRow('src/creative-run/DreamAssimilationRun.ts:renderer', 'renderer', 'render-observation-capability', 'projection-only',),
  authorityRow('src/harness/tools/RenderArtifactTool.ts:renderer', 'renderer', 'render-observation-capability', 'projection-only',),
  authorityRow('src/learning/TasteLearningService.ts:renderer', 'renderer', 'render-observation-capability', 'projection-only',),
  authorityRow('src/render/HeadlessRenderer.ts:renderer', 'renderer', 'render-observation-capability', 'projection-only',),
  authorityRow('src/render/RenderAndScorePipeline.ts:renderer', 'renderer', 'render-observation-capability', 'projection-only',),
  authorityRow('scripts/quality/rescore-tops.mjs:renderer', 'renderer', 'operator-exploration-boundary', 'exploration-only',),
  authorityRow('scripts/p1-art-render-score.mjs:renderer', 'renderer', 'render-observation-capability', 'projection-only',),
  authorityRow('scripts/quality/wave8-transfer-oracle-live.ts:renderer', 'renderer', 'render-observation-capability', 'projection-only',),
  authorityRow('src/cli/HillClimbLive.ts:renderer', 'renderer', 'render-observation-capability', 'projection-only',),
  authorityRow('src/cli/ReverseFit.ts:renderer', 'renderer', 'render-observation-capability', 'projection-only',),
  authorityRow('src/cli/OwnerReviewCapture.ts:renderer', 'renderer', 'render-observation-capability', 'projection-only',),
  authorityRow('src/atelier/HeadlessRendererAdaptor.ts:renderer', 'renderer', 'atelier-headless-render-authority', 'authoritative',),
];
