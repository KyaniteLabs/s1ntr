export function cosineSimilarity(vec1: number[], vec2: number[]): number {
  if (vec1.length !== vec2.length) {
    throw new Error(
      `Vector length mismatch: ${vec1.length} vs ${vec2.length}`
    );
  }
  let dotProduct = 0;
  let norm1 = 0;
  let norm2 = 0;
  for (let i = 0; i < vec1.length; i++) {
    dotProduct += vec1[i] * vec2[i];
    norm1 += vec1[i] * vec1[i];
    norm2 += vec2[i] * vec2[i];
  }
  if (norm1 === 0 || norm2 === 0) { return 0; }
  return dotProduct / (Math.sqrt(norm1) * Math.sqrt(norm2));
}
export function euclideanDistance(vec1: number[], vec2: number[]): number {
  const maxLen = Math.max(vec1.length, vec2.length);
  let distSq = 0;
  for (let i = 0; i < maxLen; i++) {
    const diff = (vec1[i] ?? 0) - (vec2[i] ?? 0);
    distSq += diff * diff;
  }
  return Math.sqrt(distSq);
}
export function normalizeVector(vec: number[]): number[] {
  const norm = Math.sqrt(vec.reduce((sum, val) => sum + val * val, 0));
  if (norm === 0) return vec;
  return vec.map((val) => val / norm);
}
export function dotProduct(vec1: number[], vec2: number[]): number {
  const minLen = Math.min(vec1.length, vec2.length);
  let sum = 0;
  for (let i = 0; i < minLen; i++) { sum += vec1[i] * vec2[i]; }
  return sum;
}
export function findKNearestNeighbors(
  query: number[], vectors: number[][], k: number
): number[] {
  const similarities = vectors.map((vec, idx) => ({ idx, similarity: cosineSimilarity(query, vec), }));
  similarities.sort((a, b) => b.similarity - a.similarity);
  return similarities.slice(0, k).map((s) => s.idx);
}
