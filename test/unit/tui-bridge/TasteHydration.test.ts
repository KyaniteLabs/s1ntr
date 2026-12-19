import { expect, it } from 'vitest';
import { AutonomousGardener } from '../../../src/autonomy/AutonomousGardener.js';
import { hydrateLatestTasteModel } from '../../../src/tui-bridge/service/LazyServices.js';
import type { TuiBridgeService } from '../../../src/tui-bridge/TuiBridgeService.js';

it('only reports hydration when the active gardener accepted the replacement', () => {
  const gardener = new AutonomousGardener({ totalBudget: 10 });
  const model = { axisWeights: [0.5, 0.5], qualityWeight: 0.5, pairCount: 2, trainedAt: '', trainingAgreement: 1 };
  const host = {
    gardener, getTasteLearningService: () => ({ loadLatestModel: () => model }),
  } as unknown as TuiBridgeService;
  expect(hydrateLatestTasteModel(host)).toBe(true);
  model.axisWeights = [1];
  expect(hydrateLatestTasteModel(host)).toBe(false);
  expect(gardener.isTasteModelLoaded()).toBe(true);
  model.axisWeights = [-0.5, 0.5];
  expect(hydrateLatestTasteModel(host)).toBe(true);
});
