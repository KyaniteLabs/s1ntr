export type TransitionMatrix = Map<string, Map<number, number>>;
export interface MarkovGenerateOptions { seed: number[]; matrix: TransitionMatrix; length: number; order: number; rng?: () => number; }
export const MIN_MARKOV_ORDER = 1 as const;
export const MAX_MARKOV_ORDER = 4 as const;
export function buildTransitionMatrix(
  seedMelody: number[], order: number,
): TransitionMatrix {
  if (order < MIN_MARKOV_ORDER || order > MAX_MARKOV_ORDER) {
    throw new Error(
      `Markov order must be between ${MIN_MARKOV_ORDER} and ${MAX_MARKOV_ORDER}, got ${order}`,
    );
  }
  if (seedMelody.length < order + 1) {
    throw new Error(
      `Seed melody must contain at least ${order + 1} notes for order-${order} Markov chain, got ${seedMelody.length}`,
    );
  }
  const matrix: TransitionMatrix = new Map();
  for (let i = 0; i < seedMelody.length - order; i++) {
    const state = seedMelody.slice(i, i + order).join(',');
    const nextNote = seedMelody[i + order];
    let transitions = matrix.get(state);
    if (transitions === undefined) {
      transitions = new Map<number, number>();
      matrix.set(state, transitions);
    }
    transitions.set(nextNote, (transitions.get(nextNote) ?? 0) + 1);
  }
  matrix.forEach((transitions) => {
    const total = Array.from(transitions.values()).reduce((sum, count) => sum + count, 0,);
    if (total > 0) { transitions.forEach((count, note) => { transitions.set(note, count / total); }); }
  });
  return matrix;
}
export function generateMarkovMelody(
  seed: number[], matrix: TransitionMatrix, length: number, order: number, rng?: () => number,
): number[] {
  if (order < MIN_MARKOV_ORDER || order > MAX_MARKOV_ORDER) {
    throw new Error(
      `Markov order must be between ${MIN_MARKOV_ORDER} and ${MAX_MARKOV_ORDER}, got ${order}`,
    );
  }
  if (length < 1) {
    throw new Error(`Length must be at least 1, got ${length}`);
  }
  if (seed.length < order) {
    throw new Error(
      `Seed must contain at least ${order} notes for order-${order} chain, got ${seed.length}`,
    );
  }
  const randomFunc = rng ?? Math.random;
  const melody: number[] = seed.slice(0, order);
  while (melody.length < length) {
    const state = melody.slice(-order).join(',');
    const transitions = matrix.get(state);
    if (transitions === undefined || transitions.size === 0) {
      melody.push(seed[Math.floor(randomFunc() * seed.length)]);
      continue;
    }
    const random = randomFunc();
    let cumulative = 0;
    let nextNote = melody[melody.length - 1];
    const entries = Array.from(transitions.entries());
    for (let ei = 0; ei < entries.length; ei++) {
      const [note, probability] = entries[ei];
      cumulative += probability;
      if (random <= cumulative) {
        nextNote = note;
        break;
      }
    }
    melody.push(nextNote);
  }
  return melody;
}
