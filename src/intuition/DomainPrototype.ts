import { Logger } from '../utils/Logger.js';
export interface DomainCentroid { domain: string; centroid: number[]; exampleCount: number; avgQuality: number; updatedAt: string; }
export interface PrototypeStore { version: number; centroids: DomainCentroid[]; updatedAt: string; }
function isUsableVector(v: readonly number[]): boolean {
  if (v.length === 0) return false;
  let norm = 0;
  for (const x of v) {
    if (!Number.isFinite(x)) return false;
    norm += x * x;
  }
  return norm > 0;
}
export class DomainPrototype {
  private centroids = new Map<string, DomainCentroid>();
  addExample(domain: string, embedding: number[], quality: number): boolean {
    if (!isUsableVector(embedding) || !Number.isFinite(quality)) return false;
    const existing = this.centroids.get(domain);
    if (existing && existing.centroid.length !== embedding.length) return false;
    if (existing) {
      const n = existing.exampleCount;
      const newN = n + 1;
      for (let i = 0; i < existing.centroid.length; i++) { existing.centroid[i] = (existing.centroid[i] * n + embedding[i]) / newN; }
      existing.exampleCount = newN;
      existing.avgQuality = (existing.avgQuality * n + quality) / newN;
      existing.updatedAt = new Date().toISOString();
    } else {
      this.centroids.set(domain, { domain, centroid: [...embedding], exampleCount: 1, avgQuality: quality, updatedAt: new Date().toISOString(), });
    }
    return true;
  }
  distanceToCentroid(domain: string, embedding: number[]): number | null {
    const centroid = this.centroids.get(domain);
    if (!centroid || centroid.centroid.length !== embedding.length) return null;
    if (!isUsableVector(embedding) || !isUsableVector(centroid.centroid)) return null;
    let dotProduct = 0;
    let normA = 0;
    let normB = 0;
    for (let i = 0; i < embedding.length; i++) {
      dotProduct += embedding[i] * centroid.centroid[i];
      normA += embedding[i] * embedding[i];
      normB += centroid.centroid[i] * centroid.centroid[i];
    }
    const similarity = dotProduct / (Math.sqrt(normA) * Math.sqrt(normB));
    return 1 - similarity;
  }
  predictQuality(domain: string, embedding: number[]): number | null {
    const dist = this.distanceToCentroid(domain, embedding);
    if (dist === null) return null;
    return Math.max(0, Math.min(1, 1 - dist / 2));
  }
  getAllCentroids(): DomainCentroid[] { return Array.from(this.centroids.values()); }
  isReady(domain: string, minExamples: number = 3): boolean {
    const centroid = this.centroids.get(domain);
    return !!centroid && centroid.exampleCount >= minExamples;
  }
  getCentroid(domain: string): DomainCentroid | null { return this.centroids.get(domain) ?? null; }
  get domainCount(): number { return this.centroids.size; }
  serialize(): PrototypeStore { return { version: 1, centroids: Array.from(this.centroids.values()), updatedAt: new Date().toISOString(), }; }
  deserialize(state: PrototypeStore): void {
    this.centroids.clear();
    for (const c of state.centroids) { this.centroids.set(c.domain, { ...c }); }
    Logger.info('DomainPrototype', `Loaded ${this.centroids.size} domain prototypes`);
  }
  reset(): void { this.centroids.clear(); }
}
