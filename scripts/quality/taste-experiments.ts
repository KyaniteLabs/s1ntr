/** Offline synthetic checks only. See docs/taste-experiments.md for the fixed protocol. */
import { pathToFileURL } from 'node:url';
import type { PreferencePair } from '../../src/learning/PreferenceDatasetBuilder.js';
import { TasteModelTrainer, scorePairAgreement } from '../../src/learning/TasteModelTrainer.js';

type Item = PreferencePair['winner'];
type Query = [Item, Item];
const budgets = [4, 8, 16, 32];

function vote(winner: Item, loser: Item): PreferencePair {
  return { winner, loser, source: 'pairwise-a', channel: 'pseudo', confidence: 1, capturedAt: '' };
}

function fit(pairs: PreferencePair[], seed: number) {
  const trainer = new TasteModelTrainer({ seed });
  const { axisWeights, qualityWeight } = trainer.train(pairs);
  return (item: Pick<Item, 'descriptor' | 'quality'>) => trainer.predict(axisWeights, qualityWeight, item);
}

function midpoint() {
  function wins(quadratic: boolean) {
    const [a, b, c] = [0, 0.5, 1].map((x, i) => ({
      id: 'ABC'[i], quality: 0.5, descriptor: quadratic ? [x, (2 * x - 1) ** 2] : [x],
    }));
    const score = fit([vote(b, a), vote(b, c)], 1);
    return [a, c].filter(endpoint => score(b) > score(endpoint)).length;
  }
  return { linearWins: wins(false), quadraticWins: wins(true) };
}

function queries(items: Item[]): Query[] {
  return items.flatMap((a, i) => items.slice(i + 1).map((b): Query => [a, b]));
}

function label([a, b]: Query): PreferencePair {
  const utility = ({ descriptor: [x, y, z] }: Item) => 0.6 * x - 0.3 * y + 0.1 * z;
  return utility(a) > utility(b) ? vote(a, b) : vote(b, a);
}

export function benchmarkTrial(seed: number) {
  // Keep pool generation independent of the number and order of queries.
  let state = seed;
  function random() {
    state = (Math.imul(state, 1664525) + 1013904223) >>> 0;
    return state / 2 ** 32;
  }
  const pool = (name: string, count: number): Item[] => Array.from({ length: count }, (_, i) => ({
    id: name + '-' + i, quality: 0.5, descriptor: [random(), random(), random()],
  }));
  const train = pool('train', 24);
  const test = pool('test', 32);
  const holdout = queries(test).map(label);
  return (['informative', 'random', 'distant'] as const).map(strategy => {
    const available = queries(train).map(pair => {
      const [a, b] = pair;
      const distance = Math.hypot(...a.descriptor.map((x, i) => x - b.descriptor[i]));
      return { pair, distance };
    });
    const labels: PreferencePair[] = [];
    const votes: string[] = [];
    const scores = [];
    let predict: ReturnType<typeof fit> | undefined;
    while (labels.length < budgets[budgets.length - 1]) {
      let best = 0;
      if (strategy === 'random') {
        best = Math.floor(random() * available.length);
      } else {
        let priority = -Infinity;
        for (const [i, { pair: [a, b], distance }] of available.entries()) {
          const value = strategy === 'informative' && predict
            ? -Math.abs(predict(a) - predict(b)) / distance : distance;
          if (value > priority) {
            priority = value;
            best = i;
          }
        }
      }
      const [{ pair }] = available.splice(best, 1);
      votes.push(pair.map(item => item.id).join(':'));
      labels.push(label(pair));
      predict = fit(labels, seed);
      if (budgets.includes(labels.length)) {
        scores.push({ budget: labels.length, pairCount: holdout.length, ...scorePairAgreement(holdout, predict) });
      }
    }
    return { strategy, votes, scores, testIds: test.map(item => item.id) };
  });
}

function benchmark() {
  const trials = Array.from({ length: 20 }, (_, i) => benchmarkTrial(i + 1));
  const means = budgets.map((budget, i) => {
    const [informative, random, distant] = trials[0].map((_, j) =>
      trials.reduce((total, trial) => total + trial[j].scores[i].agreement, 0) / trials.length);
    return { budget, informative, random, distant };
  });
  const primary = means.find(row => row.budget === 16)!;
  return {
    means,
    primary: { budget: primary.budget, vsRandom: primary.informative - primary.random,
      vsDistant: primary.informative - primary.distant },
  };
}

export function experiments(args: string[]) {
  return {
    ...(args.includes('--midpoint') ? { midpoint: midpoint() } : {}),
    ...(args.includes('--benchmark') ? { benchmark: benchmark() } : {}),
  };
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  console.log(JSON.stringify(experiments(process.argv.slice(2)), null, 2));
}
