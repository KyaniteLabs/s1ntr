import fs from 'fs/promises';
import { dirname } from 'node:path';
import { Logger } from '../utils/Logger.js';
import { writeFileAtomic } from '../utils/atomicWrite.js';
import { canonicalStorePath, nextQuarantinePath, withFileLock } from '../utils/fileLock.js';
export interface AestheticDataPoint { behavior: number[]; rating: number; domain: string; }
type AestheticLoadState = 'unloaded' | 'ok' | 'missing' | 'corrupt' | 'unreadable';
function parseAestheticPoints(raw: string): AestheticDataPoint[] {
  const parsed = JSON.parse(raw) as unknown;
  if (!Array.isArray(parsed) || !parsed.every((point) => {
    if (point === null || typeof point !== 'object' || Array.isArray(point)) return false;
    const p = point as Partial<AestheticDataPoint>;
    return Array.isArray(p.behavior)
      && p.behavior.every((b) => typeof b === 'number' && Number.isFinite(b))
      && typeof p.rating === 'number' && Number.isFinite(p.rating)
      && typeof p.domain === 'string';
  })) {
    throw new Error('expected an array of { behavior: number[], rating: finite number, domain: string }');
  }
  return parsed as AestheticDataPoint[];
}
export class AestheticModel {
  private data: AestheticDataPoint[];
  private kNeighbors: number;
  private readonly pathStates = new Map<string, AestheticLoadState>();
  constructor(kNeighbors?: number) {
    this.kNeighbors = kNeighbors ?? 5;
    this.data = [];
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
    return Math.sqrt(sum);
  }
  predict(behavior: number[], metadata: { domain: string }): number {
    if (this.data.length === 0) return 0.5;
    const k = Math.min(this.kNeighbors, this.data.length);
    const distances = this.data.map((point) => ({ point, dist: this.distance(behavior, point.behavior), }));
    distances.sort((a, b) => a.dist - b.dist);
    let weightedSum = 0;
    let totalWeight = 0;
    for (let i = 0; i < k; i++) {
      const { point, dist } = distances[i];
      let weight = dist === 0 ? 1.0 : 1.0 / dist;
      if (point.domain === metadata.domain) { weight *= 1.5; }
      weightedSum += weight * point.rating;
      totalWeight += weight;
    }
    return (weightedSum / totalWeight) / 5;
  }
  update(feedbacks: AestheticDataPoint[]): void {
    for (const point of feedbacks) {
      if (!point || typeof point !== 'object' || !Array.isArray(point.behavior)
        || !point.behavior.every((b) => typeof b === 'number' && Number.isFinite(b))
        || typeof point.rating !== 'number' || !Number.isFinite(point.rating)
        || typeof point.domain !== 'string') {
        throw new RangeError('AestheticModel.update requires finite rating, numeric behavior array, and string domain');
      }
    }
    this.data.push(...feedbacks);
  }
  async save(path: string): Promise<void> {
    const key = canonicalStorePath(path);
    const loadState = this.pathStates.get(key) ?? 'unloaded';
    if (loadState === 'corrupt' || loadState === 'unreadable') {
      Logger.warn('AestheticModel', `Refusing to overwrite ${path}: the previous load was ${loadState}.`);
      return;
    }
    await fs.mkdir(dirname(key), { recursive: true });
    await withFileLock(`${key}.lock`, async () => {
      let existingRaw: string | undefined;
      try {
        existingRaw = await fs.readFile(key, 'utf-8');
      } catch (readErr) {
        if ((readErr as NodeJS.ErrnoException).code !== 'ENOENT') {
          if (loadState !== 'ok') this.pathStates.set(key, 'unreadable');
          Logger.warn('AestheticModel', `Refusing to overwrite unreadable file ${path}`);
          return;
        }
      }
      if (existingRaw !== undefined) {
        try {
          parseAestheticPoints(existingRaw);
        } catch {
          if (loadState !== 'ok') this.pathStates.set(key, 'corrupt');
          Logger.warn('AestheticModel', `Refusing to overwrite unquarantined corrupt model ${path}`);
          return;
        }
      }
      await writeFileAtomic(key, JSON.stringify(this.data), { mode: 0o600 });
    });
  }
  async load(path: string): Promise<void> {
    const key = canonicalStorePath(path);
    let raw: string;
    try {
      raw = await fs.readFile(key, 'utf-8');
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === 'ENOENT') {
        this.data = [];
        this.pathStates.set(key, 'missing');
        return;
      }
      if (this.pathStates.get(key) !== 'ok') this.pathStates.set(key, 'unreadable');
      throw error;
    }
    try {
      this.data = parseAestheticPoints(raw);
      this.pathStates.set(key, 'ok');
    } catch (error) {
      await fs.mkdir(dirname(key), { recursive: true });
      let quarantined = '';
      const outcome = await withFileLock(`${key}.lock`, async () => {
        let latestRaw: string;
        try {
          latestRaw = await fs.readFile(key, 'utf-8');
        } catch (readErr) {
          if ((readErr as NodeJS.ErrnoException).code === 'ENOENT') return { kind: 'missing' as const };
          if (this.pathStates.get(key) !== 'ok') this.pathStates.set(key, 'unreadable');
          throw readErr;
        }
        try {
          return { kind: 'ok' as const, data: parseAestheticPoints(latestRaw) };
        } catch {
          quarantined = nextQuarantinePath(key, '.');
          try {
            await fs.rename(key, quarantined);
            return { kind: 'corrupt' as const };
          } catch (renameErr) {
            if ((renameErr as NodeJS.ErrnoException).code === 'ENOENT') return { kind: 'missing' as const };
            return { kind: 'corrupt' as const, renameError: renameErr instanceof Error ? renameErr.message : String(renameErr) };
          }
        }
      });
      if (outcome.kind === 'ok') {
        this.data = outcome.data;
        this.pathStates.set(key, 'ok');
        return;
      }
      if (outcome.kind === 'missing') {
        this.data = [];
        this.pathStates.set(key, 'missing');
        return;
      }
      this.data = [];
      this.pathStates.set(key, 'corrupt');
      const message = error instanceof Error ? error.message : String(error);
      const suffix = outcome.renameError ? `; quarantine failed: ${outcome.renameError}` : `; moved to ${quarantined}`;
      throw new Error(`AESTHETIC_MODEL_CORRUPT: ${path} (${message})${suffix}`);
    }
  }
  size(): number { return this.data.length; }
  clear(): void { this.data = []; }
}
