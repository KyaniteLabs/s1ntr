import { mkdirSync } from 'node:fs';
import path from 'node:path';
import { withFileLockSync } from '../utils/fileLock.js';
import { readValidatedJsonSync, writeValidatedJsonSync } from '../utils/safeJsonStore.js';
import type { GardenHealthMetrics } from './GardenHealthMonitor.js';
import type { StagnationResult } from './StagnationDetector.js';
export type WeaknessCategory =
  | 'generator-adapter' | 'critic-blind-spot' | 'archive-indexing' | 'rendering-bottleneck' | 'audio-mapping' | 'descriptor-coverage' | 'novelty-collapse';
export interface CreativeWeakness { id: string; category: WeaknessCategory; severity: number; description: string; evidence: string[]; suggestedFix: string; detectedAt: string; }
export interface CreativeWeaknessEmitterConfig { minSeverity?: number; maxPerAnalysis?: number; storePath?: string; }
export function creativeWeaknessesPath(cwd: string = process.cwd()): string { return path.join(cwd, '.sinter', 'garden', 'creative-weaknesses.json'); }
const WEAKNESS_CATEGORIES: readonly WeaknessCategory[] = ['generator-adapter', 'critic-blind-spot', 'archive-indexing', 'rendering-bottleneck', 'audio-mapping', 'descriptor-coverage', 'novelty-collapse',];
function isCreativeWeakness(value: unknown): value is CreativeWeakness {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return false;
  const w = value as Record<string, unknown>;
  return typeof w.id === 'string' && WEAKNESS_CATEGORIES.includes(w.category as WeaknessCategory) && typeof w.severity === 'number' && Number.isFinite(w.severity)
    && typeof w.description === 'string'
    && typeof w.suggestedFix === 'string'
    && typeof w.detectedAt === 'string'
    && Array.isArray(w.evidence) && w.evidence.every(e => typeof e === 'string');
}
function parseWeaknessesArray(raw: unknown): CreativeWeakness[] {
  if (!Array.isArray(raw) || !raw.every(isCreativeWeakness)) {
    throw new SyntaxError('invalid creative weaknesses store');
  }
  return raw;
}
export class CreativeWeaknessEmitter {
  private readonly minSeverity: number;
  private readonly maxPerAnalysis: number;
  private readonly storePath: string | undefined;
  private readonly emitted = new Map<string, CreativeWeakness>();
  constructor(config: CreativeWeaknessEmitterConfig = {}) {
    this.minSeverity = config.minSeverity ?? 0.3;
    this.maxPerAnalysis = config.maxPerAnalysis ?? 10;
    this.storePath = config.storePath;
    if (this.storePath) this.load();
  }
  load(): void {
    this.emitted.clear();
    if (!this.storePath) return;
    const recorded = readValidatedJsonSync(this.storePath, parseWeaknessesArray, () => [], { tag: 'CreativeWeaknessEmitter' });
    for (const w of recorded) {
      this.emitted.set(w.category, w);
    }
  }
  private persistWithLock(mutate: () => boolean): void {
    if (!this.storePath) { mutate(); return; }
    const prev = new Map(this.emitted);
    let ok = false;
    try {
      mkdirSync(path.dirname(this.storePath), { recursive: true });
      withFileLockSync(`${this.storePath}.lock`, () => {
        const disk = readValidatedJsonSync(this.storePath!, parseWeaknessesArray, () => [], { tag: 'CreativeWeaknessEmitter', holdsLock: true });
        this.emitted.clear();
        for (const w of disk) this.emitted.set(w.category, w);
        const changed = mutate();
        if (changed) {
          writeValidatedJsonSync(this.storePath!, this.getEmitted(), parseWeaknessesArray, { holdsLock: true, indent: 2, trailingNewline: true });
        }
        ok = true;
      });
    } finally {
      if (!ok) {
        this.emitted.clear();
        for (const [k, v] of prev) this.emitted.set(k, v);
      }
    }
  }
  analyze(
    health: GardenHealthMetrics, stagnation: StagnationResult, compostFailureRate?: number, evaluationVariance?: number,
  ): CreativeWeakness[] {
    const weaknesses: CreativeWeakness[] = [];
    if (health.nicheOccupancy > 0.8 && health.fertilityYield < 0.3) {
      weaknesses.push({
        id: `novelty-collapse-${Date.now()}`,
        category: 'novelty-collapse',
        severity: 0.7,
        description: 'Archive is full but infertile — novelty search may be stuck',
        evidence: [
          `Niche occupancy: ${health.nicheOccupancy.toFixed(2)}`,
          `Fertility yield: ${health.fertilityYield.toFixed(2)}`,
        ],
        suggestedFix: 'Diversify descriptor axes or increase perturbation magnitude',
        detectedAt: new Date().toISOString(),
      });
    }
    if (health.nicheOccupancy < 0.2 && health.archiveSize > 5) {
      weaknesses.push({
        id: `descriptor-coverage-${Date.now()}`,
        category: 'descriptor-coverage',
        severity: 0.6,
        description: 'Low niche occupancy despite substantial archive — descriptors may not discriminate',
        evidence: [
          `Niche occupancy: ${health.nicheOccupancy.toFixed(2)}`,
          `Archive size: ${health.archiveSize}`,
        ],
        suggestedFix: 'Add new descriptor axes or adjust binning resolution',
        detectedAt: new Date().toISOString(),
      });
    }
    if (evaluationVariance !== undefined && evaluationVariance > 0.3) {
      weaknesses.push({
        id: `critic-blind-spot-${Date.now()}`,
        category: 'critic-blind-spot',
        severity: 0.5,
        description: 'High evaluation variance suggests critics disagree systematically',
        evidence: [`Evaluation variance: ${evaluationVariance.toFixed(2)}`],
        suggestedFix: 'Review critic prompts for contradictory criteria; add calibration cases',
        detectedAt: new Date().toISOString(),
      });
    }
    if (compostFailureRate !== undefined && compostFailureRate > 0.5) {
      weaknesses.push({
        id: `generator-adapter-${Date.now()}`,
        category: 'generator-adapter',
        severity: 0.6,
        description: 'High compost failure rate suggests generator adapter weaknesses',
        evidence: [`Compost failure rate: ${compostFailureRate.toFixed(2)}`],
        suggestedFix: 'Review compost shredding and collision strategies for the failing domain',
        detectedAt: new Date().toISOString(),
      });
    }
    for (const signal of stagnation.signals) {
      if (signal.metric === 'fertility' && signal.value < -0.1) {
        weaknesses.push({
          id: `rendering-bottleneck-${Date.now()}`,
          category: 'rendering-bottleneck',
          severity: 0.5,
          description: 'Fertility declining — rendering may be bottlenecking quality evaluation',
          evidence: [signal.description],
          suggestedFix: 'Profile rendering pipeline; consider async rendering for evaluation',
          detectedAt: new Date().toISOString(),
        });
      }
      if (signal.metric === 'tasteAlignment' && signal.value < 0.2) {
        weaknesses.push({
          id: `audio-mapping-${Date.now()}`,
          category: 'audio-mapping',
          severity: 0.4,
          description: 'Taste alignment very low — aesthetic criteria may not match user preference',
          evidence: [signal.description],
          suggestedFix: 'Retrain taste model; review aesthetic strategy weights',
          detectedAt: new Date().toISOString(),
        });
      }
    }
    let filtered: CreativeWeakness[] = [];
    this.persistWithLock(() => {
      filtered = weaknesses .filter(w => w.severity >= this.minSeverity) .filter(w => !this.emitted.has(w.category)) .slice(0, this.maxPerAnalysis);
      for (const w of filtered) { this.emitted.set(w.category, w); }
      return filtered.length > 0;
    });
    return filtered;
  }
  getEmitted(): CreativeWeakness[] { return [...this.emitted.values()]; }
  resolve(category: WeaknessCategory): boolean {
    let resolved = false;
    this.persistWithLock(() => {
      resolved = this.emitted.delete(category);
      return resolved;
    });
    return resolved;
  }
}
