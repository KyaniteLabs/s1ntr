export interface NoveltyAttribution { artifactId: string; rootId?: string; }
export type NoveltyInsufficiency = | 'empty-archive' | 'invalid-descriptor' | 'missing-axis' | 'duplicate-artifact';
export interface NoveltyAssessment { score: number; sufficient: boolean; reason?: NoveltyInsufficiency; neighborRoots: number; }
interface ArchivedBehavior { behavior: number[]; artifactId?: string; rootId?: string; }
export class NoveltyArchive {
  private items: number[][];
  private entries: ArchivedBehavior[];
  private artifactIds: Set<string>;
  private cachedPairwiseScores: Float64Array | null;
  private capacity: number;
  private kNeighbors: number;
  private dimensions: number | undefined;
  constructor(capacity?: number, kNeighbors?: number) {
    const cap = capacity ?? 1000;
    const k = kNeighbors ?? 5;
    this.capacity = Number.isFinite(cap) && cap >= 1 ? Math.floor(cap) : 1;
    this.kNeighbors = Number.isFinite(k) && k >= 1 ? Math.floor(k) : 1;
    this.items = [];
    this.entries = [];
    this.artifactIds = new Set();
    this.cachedPairwiseScores = null;
  }
  private descriptorProblem(behavior: number[]): NoveltyInsufficiency | undefined {
    if (!Array.isArray(behavior) || behavior.length === 0 || behavior.some(value => typeof value !== 'number' || !Number.isFinite(value))) { return 'invalid-descriptor'; }
    if (this.dimensions !== undefined && behavior.length !== this.dimensions) { return 'missing-axis'; }
    return undefined;
  }
  add(behavior: number[], attribution?: NoveltyAttribution): boolean {
    if (this.descriptorProblem(behavior)) return false;
    if (attribution?.artifactId && this.artifactIds.has(attribution.artifactId)) { return false; }
    if (this.items.length >= this.capacity) {
      this.items.shift();
      const evicted = this.entries.shift();
      if (evicted?.artifactId) { this.artifactIds.delete(evicted.artifactId); }
    }
    this.dimensions ??= behavior.length;
    const copy = [...behavior];
    this.items.push(copy);
    this.entries.push({ behavior: copy, ...(attribution?.artifactId ? { artifactId: attribution.artifactId } : {}), ...(attribution?.rootId ? { rootId: attribution.rootId } : {}), });
    if (attribution?.artifactId) { this.artifactIds.add(attribution.artifactId); }
    this.cachedPairwiseScores = null;
    return true;
  }
  assess(behavior: number[], attribution?: NoveltyAttribution): NoveltyAssessment {
    const problem = this.descriptorProblem(behavior);
    if (problem) return { score: 0, sufficient: false, reason: problem, neighborRoots: 0 };
    if (attribution?.artifactId && this.artifactIds.has(attribution.artifactId)) { return { score: 0, sufficient: false, reason: 'duplicate-artifact', neighborRoots: 0 }; }
    if (this.entries.length === 0) { return { score: 1.0, sufficient: false, reason: 'empty-archive', neighborRoots: 0 }; }
    const k = Math.min(this.kNeighbors, this.entries.length);
    const nearest = this.entries .map(entry => ({ entry, distance: this.distance(behavior, entry.behavior) })) .sort((a, b) => a.distance - b.distance) .slice(0, k);
    const score = nearest.reduce((sum, item) => sum + item.distance, 0) / k;
    const roots = new Set(nearest.flatMap(item => item.entry.rootId ? [item.entry.rootId] : []));
    return { score, sufficient: true, neighborRoots: roots.size };
  }
  private distance(a: number[], b: number[]): number {
    const dim = Math.max(a.length, b.length);
    let sum = 0;
    for (let i = 0; i < dim; i++) {
      const ai = i < a.length ? a[i] : 0;
      const bi = i < b.length ? b[i] : 0;
      const diff = ai - bi;
      sum += diff * diff;
    }
    return Math.sqrt(sum) / Math.sqrt(dim);
  }
  noveltyScore(behavior: number[]): number { return this.assess(behavior).score; }
  sparseness(behavior: number[]): number { return this.noveltyScore(behavior); }
  size(): number { return this.items.length; }
  clear(): void {
    this.items = [];
    this.entries = [];
    this.artifactIds.clear();
    this.cachedPairwiseScores = null;
    this.dimensions = undefined;
  }
  private recordNearestDistance(
    heap: Float64Array, offset: number, count: number, k: number, dist: number,
  ): number {
    if (count < k) {
      let idx = count;
      heap[offset + idx] = dist;
      while (idx > 0) {
        const parent = (idx - 1) >> 1;
        if (heap[offset + parent] >= heap[offset + idx]) break;
        const tmp = heap[offset + parent];
        heap[offset + parent] = heap[offset + idx];
        heap[offset + idx] = tmp;
        idx = parent;
      }
      return count + 1;
    }
    if (dist >= heap[offset]) return count;
    heap[offset] = dist;
    let idx = 0;
    for (;;) {
      const left = (idx << 1) + 1;
      if (left >= k) break;
      const right = left + 1;
      let largest = left;
      if (right < k && heap[offset + right] > heap[offset + left]) { largest = right; }
      if (heap[offset + idx] >= heap[offset + largest]) break;
      const tmp = heap[offset + idx];
      heap[offset + idx] = heap[offset + largest];
      heap[offset + largest] = tmp;
      idx = largest;
    }
    return count;
  }
  private computePairwiseNoveltyScores(): Float64Array {
    if (this.cachedPairwiseScores) return this.cachedPairwiseScores;
    const n = this.items.length;
    const scores = new Float64Array(n);
    if (n === 0) {
      this.cachedPairwiseScores = scores;
      return scores;
    }
    if (n === 1) {
      scores[0] = 1.0;
      this.cachedPairwiseScores = scores;
      return scores;
    }
    const k = Math.min(this.kNeighbors, n - 1);
    const nearest = new Float64Array(n * k);
    const counts = new Int32Array(n);
    for (let i = 0; i < n; i++) {
      const itemI = this.items[i];
      for (let j = i + 1; j < n; j++) {
        const dist = this.distance(itemI, this.items[j]);
        counts[i] = this.recordNearestDistance(nearest, i * k, counts[i], k, dist);
        counts[j] = this.recordNearestDistance(nearest, j * k, counts[j], k, dist);
      }
    }
    for (let i = 0; i < n; i++) {
      const offset = i * k;
      const slice = nearest.subarray(offset, offset + k);
      slice.sort();
      let total = 0;
      for (let m = 0; m < k; m++) { total += slice[m]; }
      scores[i] = total / k;
    }
    this.cachedPairwiseScores = scores;
    return scores;
  }
  retrieveNovelExamples(count: number): Array<{ behavior: number[]; noveltyScore: number }> {
    const n = this.items.length;
    if (n === 0 || count <= 0) return [];
    const scores = this.computePairwiseNoveltyScores();
    const indices = Array.from({ length: n }, (_, i) => i);
    indices.sort((a, b) => scores[b] - scores[a]);
    const limit = Math.min(count, n);
    const results: Array<{ behavior: number[]; noveltyScore: number }> = [];
    for (let i = 0; i < limit; i++) {
      const idx = indices[i];
      results.push({ behavior: [...this.items[idx]], noveltyScore: scores[idx], });
    }
    return results;
  }
  retrieveNovelFromReference(
    referenceBehavior: number[], topK: number
  ): Array<{ behavior: number[]; distance: number }> {
    if (this.items.length === 0 || topK <= 0 || this.descriptorProblem(referenceBehavior)) return [];
    const scored = this.items.map((item, idx) => ({ idx, distance: this.distance(item, referenceBehavior), }));
    return scored .sort((a, b) => b.distance - a.distance) .slice(0, topK) .map(({ idx, distance }) => ({ behavior: [...this.items[idx]], distance, }));
  }
}
