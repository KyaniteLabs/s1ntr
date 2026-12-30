/**
 * NODEPROMPT — Spatial Prompt Engineering through Interactive Concept Graphs
 * Copyright (c) 2025-2026 Taewoo Park
 * Licensed under the MIT License — see THIRD_PARTY_NOTICES.md
 */
export interface ExtractionConfig { maxDepth: number; maxNodes: number; branchingFactor: number; }
export function computeBranchingFactor(N: number, D: number): number { return Math.min(7, Math.ceil(Math.pow(N, 1 / D))); }
export function allocateBudget(N: number, D: number): { pass1: number; pass2: number; pass3: number } {
  const branching = computeBranchingFactor(N, D);
  if (D === 1) return { pass1: N, pass2: 0, pass3: 0 };
  if (D === 2) {
    const p1 = Math.max(2, Math.min(branching + 1, Math.ceil(N * 0.35)));
    return { pass1: p1, pass2: N - p1, pass3: 0 };
  }
  const p1 = Math.max(2, Math.min(branching + 2, Math.ceil(N * 0.25)));
  const p2 = Math.ceil(N * 0.40);
  const p3 = Math.max(0, N - p1 - p2);
  return { pass1: p1, pass2: p2, pass3: p3 };
}
export function allocateLevelBudget(N: number, D: number): number[] {
  if (D === 1) return [N];
  const branching = computeBranchingFactor(N, D);
  const L0 = Math.max(2, Math.min(branching + 1, Math.ceil(N * 0.22)));
  if (D === 2) return [L0, N - L0];
  const remaining = N - L0;
  const weights: number[] = [];
  for (let i = 1; i < D; i++) weights.push(Math.max(1, D - i));
  const totalWeight = weights.reduce((a, b) => a + b, 0);
  const levels: number[] = [L0];
  let allocated = L0;
  for (let i = 1; i < D; i++) {
    const share = Math.max(1, Math.round(remaining * weights[i - 1]! / totalWeight));
    levels.push(share);
    allocated += share;
  }
  let diff = allocated - N;
  while (diff > 0) {
    for (let i = levels.length - 1; i >= 1 && diff > 0; i--) {
      if (levels[i]! > 1) { levels[i]!--; diff--; }
    }
  }
  while (diff < 0) { levels[1]!++; diff++; }
  return levels;
}
