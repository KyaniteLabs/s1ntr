import { Logger } from '../utils/Logger.js';
export interface BehaviorVector {
  domain: string;
  lineCount: number;
  techniqueDiversity: number;
  hasInteraction: number;
  hasColor: number;
  hasLoops: number;
  hasFunctions: number;
  hasClasses: number;
  commentDensity: number;
}
export interface WorldObservation { behavior: BehaviorVector; qualityScore: number; timestamp: string; domain: string; }
export interface SurrogateCalibration { looMae: number; baselineMae: number; sampleSize: number; }
export interface QualityPrediction {
  predicted: number;
  confidence: number;
  basis: 'static-code-knn-surrogate';
  calibration: SurrogateCalibration;
  neighborCount: number;
  avgDistance: number;
  domain: string;
}
export interface WorldModelConfig { kNeighbors?: number; maxObservations?: number; minObservations?: number; normalizeFeatures?: boolean; }
export interface WorldModelState { version: number; observations: WorldObservation[]; config: WorldModelConfig; updatedAt: string; }
const DEFAULT_CONFIG: Required<WorldModelConfig> = { kNeighbors: 5, maxObservations: 500, minObservations: 3, normalizeFeatures: true, };
export class CreativeWorldModel {
  private observations: WorldObservation[] = [];
  private calibrationCache = new Map<string, SurrogateCalibration>();
  private readonly config: Required<WorldModelConfig>;
  constructor(config?: WorldModelConfig) { this.config = { ...DEFAULT_CONFIG, ...config }; }
  record(behavior: BehaviorVector, qualityScore: number): void {
    this.observations.push({ behavior, qualityScore, timestamp: new Date().toISOString(), domain: behavior.domain, });
    this.calibrationCache.clear();
    if (this.observations.length > this.config.maxObservations) { this.observations = this.observations.slice(-this.config.maxObservations); }
  }
  static extractBehavior(code: string, domain: string): BehaviorVector {
    const lines = code.split('\n');
    const isPy = domain === 'blender' || /\bimport\s+bpy\b/.test(code);
    const isComment = (l: string) => { const t = l.trim(); return isPy ? t.startsWith('#') : t.startsWith('//'); };
    const codeLines = lines.filter(l => l.trim().length > 0 && !isComment(l));
    const commentLines = lines.filter(isComment);
    const hasInteraction = /mouseX|mouseY|frameCount|keyIsPressed|millis|touches|deviceOrientation|\bu_mouse\b|\bu_time\b|addEventListener|pointermove|\bstage\.act\b/.test(code) ? 1 : 0;
    const hasColor = /color\(|fill\(|stroke\(|background\(|lerpColor|colorMode|#[0-9a-fA-F]{6}\b|\boklch\s*\(|\bvec3\s*\(|Base Color|\bpalette\b|\.color\s*\(|\bfill=|\bstroke=/i.test(code) ? 1 : 0;
    const hasLoops = /\bfor\s*\(|\bwhile\s*\(|\.forEach\(|\.map\(|\.filter\(|Array\.from|d3\.range|\bfor\s+\w+\s+in\b/.test(code) ? 1 : 0;
    const hasFunctions = /\bfunction\s+\w+|\b=>\s*\{|const\s+\w+\s*=\s*\(|\bdef\s+\w+\s*\(|\bvoid\s+main\s*\(|\bstage\.act\s*\(/.test(code) ? 1 : 0;
    const hasClasses = /\bclass\s+\w+|\bSinterCinema\.create\b|\bTHREE\.Group\b|\bbpy\.ops\b/.test(code) ? 1 : 0;
    const techniqueDiversity = [hasInteraction, hasColor, hasLoops, hasFunctions, hasClasses].reduce((a, b) => a + b, 0);
    const commentDensity = lines.length > 0 ? commentLines.length / lines.length : 0;
    return { domain, lineCount: codeLines.length, techniqueDiversity, hasInteraction, hasColor, hasLoops, hasFunctions, hasClasses, commentDensity: Math.min(1, commentDensity), };
  }
  predict(behavior: BehaviorVector): QualityPrediction | null {
    const domainObs = this.observations.filter(o => o.domain === behavior.domain);
    if (domainObs.length < this.config.minObservations) { return null; }
    const { predicted, avgDistance, k } = this.knn(this.toFeatureVector(behavior), domainObs);
    const calibration = this.calibrate(behavior.domain, domainObs);
    const confidence = calibration.baselineMae > 0 ? Math.max(0, Math.min(1, 1 - calibration.looMae / calibration.baselineMae)) : 0;
    return { predicted: Math.min(1, Math.max(0, predicted)), confidence, basis: 'static-code-knn-surrogate', calibration, neighborCount: k, avgDistance, domain: behavior.domain, };
  }
  private knn(featureVec: number[], pool: WorldObservation[]): { predicted: number; avgDistance: number; k: number } {
    const k = Math.min(this.config.kNeighbors, pool.length);
    const neighbors = pool .map(obs => ({ obs, distance: this.euclideanDistance(featureVec, this.toFeatureVector(obs.behavior)) })) .sort((a, b) => a.distance - b.distance) .slice(0, k);
    let totalWeight = 0;
    let weightedSum = 0;
    for (const { obs, distance } of neighbors) {
      const weight = distance === 0 ? 1e6 : 1 / (distance * distance);
      weightedSum += weight * obs.qualityScore;
      totalWeight += weight;
    }
    return { predicted: totalWeight > 0 ? weightedSum / totalWeight : 0.5, avgDistance: k > 0 ? neighbors.reduce((sum, n) => sum + n.distance, 0) / k : 0, k, };
  }
  private calibrate(domain: string, domainObs: WorldObservation[]): SurrogateCalibration {
    const cached = this.calibrationCache.get(domain);
    if (cached) return cached;
    const n = domainObs.length;
    const total = domainObs.reduce((sum, o) => sum + o.qualityScore, 0);
    let knnErr = 0;
    let baseErr = 0;
    for (let i = 0; i < n; i++) {
      const held = domainObs[i];
      const rest = domainObs.filter((_, j) => j !== i);
      const { predicted } = this.knn(this.toFeatureVector(held.behavior), rest);
      knnErr += Math.abs(predicted - held.qualityScore);
      baseErr += Math.abs((total - held.qualityScore) / (n - 1) - held.qualityScore);
    }
    const calibration = { looMae: knnErr / n, baselineMae: baseErr / n, sampleSize: n };
    this.calibrationCache.set(domain, calibration);
    return calibration;
  }
  isReady(domain: string): boolean { return this.observations.filter(o => o.domain === domain).length >= this.config.minObservations; }
  getObservationCount(domain?: string): number {
    if (domain) return this.observations.filter(o => o.domain === domain).length;
    return this.observations.length;
  }
  getDomainStats(domain: string): { count: number; avgQuality: number; bestQuality: number } | null {
    const domainObs = this.observations.filter(o => o.domain === domain);
    if (domainObs.length === 0) return null;
    const qualities = domainObs.map(o => o.qualityScore);
    return { count: domainObs.length, avgQuality: qualities.reduce((a, b) => a + b, 0) / qualities.length, bestQuality: Math.max(...qualities), };
  }
  getDomains(): string[] { return [...new Set(this.observations.map(o => o.domain))]; }
  serialize(): WorldModelState { return { version: 1, observations: this.observations, config: this.config, updatedAt: new Date().toISOString(), }; }
  deserialize(state: WorldModelState): void {
    this.observations = state.observations;
    this.calibrationCache.clear();
    Logger.info('CreativeWorldModel', `Loaded ${this.observations.length} observations across ${this.getDomains().length} domains`);
  }
  reset(): void {
    this.observations = [];
    this.calibrationCache.clear();
  }
  private toFeatureVector(b: BehaviorVector): number[] {
    if (this.config.normalizeFeatures) {
      return [
        b.lineCount / 100,        // Normalize to ~100 lines
        b.techniqueDiversity / 5,  // Normalize to 5 techniques
        b.hasInteraction,
        b.hasColor,
        b.hasLoops,
        b.hasFunctions,
        b.hasClasses,
        b.commentDensity,          // Already 0-1
      ];
    }
    return [b.lineCount, b.techniqueDiversity, b.hasInteraction, b.hasColor, b.hasLoops, b.hasFunctions, b.hasClasses, b.commentDensity,];
  }
  private euclideanDistance(a: number[], b: number[]): number {
    let sum = 0;
    for (let i = 0; i < Math.min(a.length, b.length); i++) {
      const diff = a[i] - b[i];
      sum += diff * diff;
    }
    return Math.sqrt(sum);
  }
}
