import type { BehaviorDescriptor } from './types.js';
export interface PerturbationResult {
  basis: 'static-descriptor-invariance';
  resilience: number;
  classification: 'brittle' | 'stable' | 'resilient';
  perturbations: Array<{ type: string; score: number; }>;
}
export interface PerturbationProbeConfig { rounds?: number; magnitude?: number; }
const DEFAULT_MAGNITUDE = 0.1;
export class PerturbationProbe {
  private readonly magnitude: number;
  constructor(config: PerturbationProbeConfig = {}) { this.magnitude = config.magnitude ?? DEFAULT_MAGNITUDE; }
  probe(
    output: string, descriptor: BehaviorDescriptor, extractFn: (output: string) => BehaviorDescriptor,
  ): PerturbationResult {
    const perturbations: Array<{ type: string; score: number }> = [];
    const rng = this.seededRng(output);
    const valueScore = this.valuePerturbation(output, descriptor, extractFn, rng);
    perturbations.push({ type: 'value-shift', score: valueScore });
    const structureScore = this.structurePerturbation(output, descriptor, extractFn, rng);
    perturbations.push({ type: 'line-reorder', score: structureScore });
    const noiseScore = this.noisePerturbation(output, descriptor, extractFn, rng);
    perturbations.push({ type: 'noise-injection', score: noiseScore });
    const truncationScore = this.truncationPerturbation(output, descriptor, extractFn);
    perturbations.push({ type: 'truncation', score: truncationScore });
    const redundancyScore = this.redundancyPerturbation(output, descriptor, extractFn);
    perturbations.push({ type: 'redundancy', score: redundancyScore });
    const resilience = perturbations.reduce((s, p) => s + p.score, 0) / perturbations.length;
    const classification = resilience < 0.33 ? 'brittle' : resilience < 0.66 ? 'stable' : 'resilient';
    return { basis: 'static-descriptor-invariance', resilience, classification, perturbations };
  }
  quickEstimate(descriptor: BehaviorDescriptor): number {
    const values = descriptor.values.map(v => v.value);
    const midRangeAffinity = values.reduce((sum, v) => { const distFromCenter = Math.abs(v - 0.5); return sum + (1 - distFromCenter * 2); }, 0) / values.length;
    const mean = values.reduce((a, b) => a + b, 0) / values.length;
    const variance = values.reduce((sum, v) => sum + (v - mean) ** 2, 0) / values.length;
    const varianceBonus = Math.min(1, variance * 4);
    return (midRangeAffinity * 0.6) + (varianceBonus * 0.4);
  }
  private valuePerturbation(
    output: string, original: BehaviorDescriptor, extractFn: (output: string) => BehaviorDescriptor, rng: () => number,
  ): number {
    const perturbed = output.replace(/\b(\d+\.?\d*)\b/g, (match) => {
      const num = parseFloat(match);
      const shift = num * (1 + (rng() - 0.5) * this.magnitude * 2);
      return shift.toFixed(2);
    });
    if (perturbed === output) return 0.7;
    const perturbedDesc = extractFn(perturbed);
    return this.descriptorSimilarity(original, perturbedDesc);
  }
  private structurePerturbation(
    output: string, original: BehaviorDescriptor, extractFn: (output: string) => BehaviorDescriptor, rng: () => number,
  ): number {
    const lines = output.split('\n');
    if (lines.length < 4) return 0.5;
    const perturbed = [...lines];
    const swapCount = Math.min(2, Math.floor(lines.length / 4));
    for (let i = 0; i < swapCount; i++) {
      const a = Math.floor(rng() * lines.length);
      let b = Math.floor(rng() * lines.length);
      while (Math.abs(a - b) < 2) b = Math.floor(rng() * lines.length);
      [perturbed[a], perturbed[b]] = [perturbed[b], perturbed[a]];
    }
    const perturbedDesc = extractFn(perturbed.join('\n'));
    return this.descriptorSimilarity(original, perturbedDesc);
  }
  private noisePerturbation(
    output: string, original: BehaviorDescriptor, extractFn: (output: string) => BehaviorDescriptor, rng: () => number,
  ): number {
    const lines = output.split('\n');
    const perturbed = [...lines];
    const insertCount = Math.max(1, Math.floor(lines.length * 0.1));
    for (let i = 0; i < insertCount; i++) {
      const pos = Math.floor(rng() * perturbed.length);
      perturbed.splice(pos, 0, '// perturbation', '');
    }
    const perturbedDesc = extractFn(perturbed.join('\n'));
    return this.descriptorSimilarity(original, perturbedDesc);
  }
  private truncationPerturbation(
    output: string, original: BehaviorDescriptor, extractFn: (output: string) => BehaviorDescriptor,
  ): number {
    const cutPoint = Math.floor(output.length * 0.9);
    const perturbed = output.slice(0, cutPoint);
    if (perturbed.length < 20) return 0.3;
    const perturbedDesc = extractFn(perturbed);
    return this.descriptorSimilarity(original, perturbedDesc);
  }
  private redundancyPerturbation(
    output: string, original: BehaviorDescriptor, extractFn: (output: string) => BehaviorDescriptor,
  ): number {
    const lines = output.split('\n');
    if (lines.length < 6) return 0.5;
    const mid = Math.floor(lines.length / 2);
    const sectionSize = Math.max(1, Math.floor(lines.length * 0.1));
    const section = lines.slice(mid, mid + sectionSize);
    const perturbed = [...lines.slice(0, mid), ...section, ...lines.slice(mid)];
    const perturbedDesc = extractFn(perturbed.join('\n'));
    return this.descriptorSimilarity(original, perturbedDesc);
  }
  private descriptorSimilarity(a: BehaviorDescriptor, b: BehaviorDescriptor): number {
    const aMap = new Map(a.values.map(v => [v.axis, v.value]));
    let sumSq = 0;
    for (const bv of b.values) {
      const av = aMap.get(bv.axis) ?? 0.5;
      sumSq += (av - bv.value) ** 2;
    }
    const maxDist = Math.sqrt(b.values.length);
    const dist = Math.sqrt(sumSq);
    return maxDist > 0 ? 1 - (dist / maxDist) : 1;
  }
  private seededRng(seed: string): () => number {
    let h = 0;
    for (let i = 0; i < seed.length; i++) { h = Math.imul(31, h) + seed.charCodeAt(i) | 0; }
    return () => {
      h |= 0;
      h = h + 0x6D2B79F5 | 0;
      let t = Math.imul(h ^ (h >>> 15), 1 | h);
      t = t + Math.imul(t ^ (t >>> 7), 61 | t) ^ t;
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
  }
}
