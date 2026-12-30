import fs from 'node:fs/promises';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { homedir } from 'node:os';
import { isEnoent } from '../utils/errors.js';
import { withFileLock } from '../utils/fileLock.js';
import { Logger } from '../utils/Logger.js';
import { readValidatedJson, writeValidatedJson } from '../utils/safeJsonStore.js';
import { generatorBanditRouter } from './GeneratorBanditRouter.js';
import type { RoutingOutcomeAdmission } from './RoutingOutcomeAdmission.js';
export interface RoutingRecord { domain: DomainType; model: ModelChoice; qualityScore: number; timestamp: string; admission: RoutingOutcomeAdmission; }
export interface RollingPerformance { local: { total: number; count: number }; cloud: { total: number; count: number }; }
const PERFORMANCE_WINDOW = 50;
const perfDir = (): string => process.env.SINTER_ROUTING_DIR || path.join(homedir(), '.sinter', 'routing');
const hydrated = new Set<string>();
function parseRoutingRecords(raw: unknown): RoutingRecord[] {
  if (!Array.isArray(raw)) throw new SyntaxError('routing records must be a JSON array');
  for (const item of raw) {
    if (!item || typeof item !== 'object' || Array.isArray(item)) {
      throw new SyntaxError('routing record must be a JSON object');
    }
    const r = item as Partial<RoutingRecord>;
    if (typeof r.domain !== 'string'
      || (r.model !== 'local' && r.model !== 'cloud' && r.model !== 'hybrid')
      || typeof r.qualityScore !== 'number' || !Number.isFinite(r.qualityScore)
      || typeof r.timestamp !== 'string'
      || (r.admission !== undefined && (!r.admission || typeof r.admission !== 'object' || Array.isArray(r.admission)))) {
      throw new SyntaxError('routing record fields are invalid');
    }
  }
  return raw as RoutingRecord[];
}
export function hydrateRoutingBandit(domain: DomainType): number {
  if (hydrated.has(domain)) return 0;
  let n = 0;
  try {
    const raw = readFileSync(path.join(perfDir(), `${domain}.json`), 'utf-8');
    const records = parseRoutingRecords(JSON.parse(raw));
    for (const r of records) {
      try { generatorBanditRouter.recordOutcome(r.admission); n++; } catch { /* unverifiable: skip */ }
    }
    hydrated.add(domain);
  } catch (err) {
    if (isEnoent(err)) {
      hydrated.add(domain);
    } else {
      Logger.warn('RoutingData', `Failed to hydrate routing bandit for ${domain}:`, err);
    }
  }
  return n;
}
export function resetRoutingHydration(): void { hydrated.clear(); }
export async function recordRoutingOutcome(record: RoutingRecord): Promise<void> {
  if (record.admission.domain !== record.domain || record.admission.model !== record.model || record.admission.criterionScore !== record.qualityScore) { throw new Error('ROUTING_RECORD_ADMISSION_MISMATCH'); }
  const dir = perfDir();
  const filePath = path.join(dir, `${record.domain}.json`);
  await fs.mkdir(dir, { recursive: true });
  await withFileLock(`${filePath}.lock`, async () => {
    const alreadyHydrated = hydrated.has(record.domain);
    const records = await readValidatedJson(filePath, parseRoutingRecords, () => [], { tag: 'RoutingData', holdsLock: true });
    if (!alreadyHydrated) {
      for (const r of records) {
        try { generatorBanditRouter.recordOutcome(r.admission); } catch { /* unverifiable: skip */ }
      }
      hydrated.add(record.domain);
    }
    records.push(record);
    if (records.length > PERFORMANCE_WINDOW) { records.splice(0, records.length - PERFORMANCE_WINDOW); }
    await writeValidatedJson(filePath, records, parseRoutingRecords, { holdsLock: true });
  });
  generatorBanditRouter.recordOutcome(record.admission);
}
async function loadRoutingRecords(domain: DomainType): Promise<RoutingRecord[]> {
  const filePath = path.join(perfDir(), `${domain}.json`);
  return readValidatedJson(filePath, parseRoutingRecords, () => [], { tag: 'RoutingData' });
}
export async function getRollingPerformance(domain: DomainType): Promise<RollingPerformance | null> {
  const records = await loadRoutingRecords(domain);
  if (records.length < 5) return null;
  const local: { total: number; count: number } = { total: 0, count: 0 };
  const cloud: { total: number; count: number } = { total: 0, count: 0 };
  for (const record of records) {
    if (record.model === 'local' || record.model === 'hybrid') {
      local.total += record.qualityScore;
      local.count++;
    }
    if (record.model === 'cloud' || record.model === 'hybrid') {
      cloud.total += record.qualityScore;
      cloud.count++;
    }
  }
  return { local, cloud };
}
export function getOptimalModelBandit(domain: DomainType): ModelChoice | null {
  hydrateRoutingBandit(domain);
  if (!generatorBanditRouter.isReady(domain)) { return null; }
  return generatorBanditRouter.selectModel(domain);
}
export function getBanditStats(domain: DomainType) { return generatorBanditRouter.getDomainStats(domain); }
export type DomainType = 'ascii' | 'music' | 'code' | 'visual' | 'revideo' | 'html' | 'webdev';
const DOMAIN_TO_ROUTING_TYPE: Record<string, DomainType> = { p5: 'visual', glsl: 'visual', shader: 'visual', webgl: 'visual', three: 'visual', hydra: 'visual', kinetic: 'visual', svg: 'visual', hyperframes: 'visual', generic: 'visual', tone: 'music', strudel: 'music', music: 'music', ascii: 'ascii', textgen: 'ascii', code: 'code', html: 'html', webdev: 'webdev', revideo: 'revideo', };
export function domainToRoutingType(domain: string | null | undefined): DomainType {
  if (!domain) return 'visual';
  return DOMAIN_TO_ROUTING_TYPE[domain.toLowerCase()] ?? 'visual';
}
export type ModelChoice = 'local' | 'cloud' | 'hybrid';
export interface DomainFitness { local: number; cloud: number; hybrid: number; }
export const AB_TEST_RESULTS: Record<DomainType, DomainFitness> = { ascii: { local: 0.363, cloud: 0.531, hybrid: 0.470 }, music: { local: 0.523, cloud: 0.236, hybrid: 0.481 }, code: { local: 0.503, cloud: 0.460, hybrid: 0.413 }, visual: { local: 0.400, cloud: 0.550, hybrid: 0.475 }, html: { local: 0.450, cloud: 0.520, hybrid: 0.485 }, webdev: { local: 0.450, cloud: 0.520, hybrid: 0.485 }, revideo: { local: 0.400, cloud: 0.550, hybrid: 0.475 }, };
export interface DomainRoutingConfig { optimalModel: ModelChoice; confidence: number; advantage: string; localFitness: number; cloudFitness: number; }
export const DOMAIN_ROUTING_DATA: Record<DomainType, DomainRoutingConfig> = {
  html: { optimalModel: 'cloud', confidence: 0.80, advantage: '+16%', localFitness: 0.450, cloudFitness: 0.520, },
  webdev: { optimalModel: 'cloud', confidence: 0.80, advantage: '+16%', localFitness: 0.450, cloudFitness: 0.520, },
  music: { optimalModel: 'local', confidence: 0.95, advantage: '+121%', localFitness: 0.523, cloudFitness: 0.236, },
  code: { optimalModel: 'local', confidence: 0.75, advantage: '+9%', localFitness: 0.503, cloudFitness: 0.460, },
  ascii: { optimalModel: 'cloud', confidence: 0.85, advantage: '+46%', localFitness: 0.363, cloudFitness: 0.531, },
  visual: { optimalModel: 'cloud', confidence: 0.80, advantage: '+38%', localFitness: 0.400, cloudFitness: 0.550, },
  revideo: { optimalModel: 'cloud', confidence: 0.80, advantage: '+38%', localFitness: 0.400, cloudFitness: 0.550, },
};
export const OVERALL_FITNESS = { local: 0.463, cloud: 0.409, hybrid: 0.447, } as const;
export const DOMAIN_KEYWORDS: Record<DomainType, string[]> = {
  music: ['music', 'song', 'melody', 'rhythm', 'chord', 'piano', 'guitar', 'beat', 'harmony', 'tempo', 'audio', 'strudel', 'hydra', 'synth', 'pattern', 'drone', 'techno'],
  ascii: ['ascii', 'art', 'draw', 'picture', 'cat face', 'spaceship', 'text art', 'character'],
  code: ['code', 'function', 'class', 'algorithm', 'generate', 'fractal', 'animation', 'script', 'program'],
  visual: ['visual', 'image', 'graphic', 'design', 'color', 'shape', 'pattern', 'render', 'shader', '3d', 'scene'],
  html: ['html', 'web page', 'landing page', 'website', 'css', 'responsive', 'web design'],
  webdev: ['web app', 'dashboard', 'portfolio', 'spa', 'single page', 'ui component', 'form', 'web dev'],
  revideo: ['revideo', 'video export', 'motion graphics', 'composition', 'mp4', 'render video'],
};
