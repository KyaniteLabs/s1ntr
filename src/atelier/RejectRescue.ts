import { readFileSync, writeFileSync, mkdirSync, readdirSync, statSync, existsSync } from 'node:fs';
import { join, basename, resolve, dirname } from 'node:path';
import { CodeValidator } from '../core/CodeValidator.js';
import { writeAtomicSync } from '../shared/fsAtomic.js';
import { withFileLockSync } from '../utils/fileLock.js';
import { readValidatedJsonSync, writeValidatedJsonSync } from '../utils/safeJsonStore.js';
function parsePatternsRecord(raw: unknown): Record<string, number> {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) throw new SyntaxError('invalid rescue patterns');
  for (const v of Object.values(raw as Record<string, unknown>)) {
    if (typeof v !== 'number' || !Number.isFinite(v)) throw new SyntaxError('invalid rescue pattern count');
  }
  return raw as Record<string, number>;
}
function parseStagingArray(raw: unknown): Array<{ id: string; text: string; domains: string[] }> {
  if (!Array.isArray(raw)) throw new SyntaxError('invalid rescue staging array');
  for (const item of raw) {
    if (!item || typeof item !== 'object' || Array.isArray(item)) throw new SyntaxError('invalid rescue staging entry');
    const s = item as { id?: unknown; text?: unknown; domains?: unknown };
    if (typeof s.id !== 'string' || typeof s.text !== 'string' || !Array.isArray(s.domains) || !s.domains.every((d) => typeof d === 'string')) {
      throw new SyntaxError('invalid rescue staging fields');
    }
  }
  return raw as Array<{ id: string; text: string; domains: string[] }>;
}
import { Logger } from '../utils/Logger.js';
import { GenericWrapper } from '../core/wrappers/GenericWrapper.js';
import { GLSLValidator } from '../core/validators/GLSLValidator.js';
import { extractEmbeddedScript, extractFinalCodeBlock, normalizeStrudelSource, stripFence, stripProsePreamble, stripStrudelInventedTail, } from '../core/recovery/SourceRecovery.js';
export type RescueClassification = | 'false-kill' | 'recovered' | 'llm-salvage' | 'genuinely-dead' | 'no-code';
export interface RescueOutcome { file: string; domain: string; classification: RescueClassification; stage?: string; salvagedCode?: string; errors?: string[]; }
export interface RescueReport {
  pool: string;
  total: number;
  counts: Record<RescueClassification, number>;
  falseKillRate: number;
  outcomes: RescueOutcome[];
  repairPatterns: { pattern: string; count: number }[];
}
export function detectRescueDomain(code: string): string {
  const generic = GenericWrapper.detectDomain(code);
  if (generic) return generic;
  if (/THREE\.|three\.module/.test(code)) return 'three';
  if (/void\s+main\s*\(/.test(code) && /gl_FragColor|fragColor/.test(code)) return 'glsl';
  if (/createCanvas|function\s+setup\s*\(|function\s+draw\s*\(/.test(code)) return 'p5';
  return 'p5';
}
async function llmRepair(
  domain: string, code: string, defects: string[], client: { generate: (system: string, user: string) => Promise<{ success: boolean; code?: string }> },
): Promise<{ code: string | null; transient: boolean }> {
  const system = `You are Sinter's repair bench for ${domain} generative art. You repair broken code with minimal edits. You never regenerate or redesign: the piece's structure, names, parameters and artistic idea stay. Output ONLY the repaired raw code — no prose, no markdown fences.`;
  const user = `This ${domain} piece failed validation with these defects:\n${defects.map(d => `- ${d}`).join('\n')}\n\nRepair the defects with minimal edits and return the full corrected code only.\n\nCODE:\n${code}`;
  try {
    const response = await client.generate(system, user);
    if (!response.success) return { code: null, transient: true };
    if (!response.code) return { code: null, transient: false };
    return { code: response.code, transient: false };
  } catch (error) {
    Logger.warn('RejectRescue', `LLM repair call failed for ${domain}; the piece stays unrepaired: ${
      error instanceof Error ? `${error.constructor.name}: ${error.message}` : String(error)}`);
    return { code: null, transient: true };
  }
}
export interface RescueOptions {
  noLlm?: boolean;
  buildRepairClient?: () => { generate: (system: string, user: string) => Promise<{ success: boolean; code?: string }> } | null;
  minPatternCount?: number;
}
export function mechanicalRecovery(raw: string, domain: string): { stage: string | null; code: string; errors: string[]; } {
  const source = domain === 'strudel' ? normalizeStrudelSource(stripFence(raw)) : stripFence(raw);
  const stage0 = CodeValidator.validate(source, domain);
  if (stage0.valid) { return { stage: domain === 'strudel' ? 'strudel-normalize' : 'raw', code: stage0.cleanedCode || source, errors: [] }; }
  if (domain === 'strudel') {
    // The full formatter guardrail (typography + prose isolation + dangling
    const tailStripped = stripStrudelInventedTail(source);
    const tailValidation = CodeValidator.validate(tailStripped, domain);
    if (tailValidation.valid) { return { stage: 'strudel-tail-strip', code: tailValidation.cleanedCode || tailStripped, errors: [] }; }
  }
  if (/<!DOCTYPE|<html[\s>]/i.test(source)) {
    const embedded = extractEmbeddedScript(source);
    if (embedded !== null && CodeValidator.validate(embedded, domain).valid) { return { stage: 'html-embedded-script', code: embedded, errors: [] }; }
  }
  const sliced = stripProsePreamble(source, domain);
  if (sliced !== null) {
    const slicedValidation = CodeValidator.validate(sliced, domain);
    if (slicedValidation.valid) { return { stage: 'prose-preamble-slice', code: slicedValidation.cleanedCode || sliced, errors: [] }; }
  }
  const finalBlock = extractFinalCodeBlock(source);
  if (finalBlock !== null) {
    const blockValidation = CodeValidator.validate(finalBlock, domain);
    if (blockValidation.valid) { return { stage: 'final-code-block', code: blockValidation.cleanedCode || finalBlock, errors: [] }; }
  }
  const embeddedLate = extractEmbeddedScript(source);
  if (embeddedLate !== null && CodeValidator.validate(embeddedLate, domain).valid) { return { stage: 'embedded-script', code: embeddedLate, errors: [] }; }
  if (domain === 'glsl' || domain === 'shader') {
    const balanced = GLSLValidator.balancePreprocessor(source);
    const balancedValidation = CodeValidator.validate(balanced, domain);
    if (balancedValidation.valid) { return { stage: 'glsl-preprocessor-balance', code: balanced, errors: [] }; }
  }
  const finalSource = sliced ?? source;
  const finalErrors = CodeValidator.validate(finalSource, domain).errors;
  return { stage: null, code: finalSource, errors: finalErrors };
}
function defectBucket(error: string): string {
  const head = error.split(' - ')[0];
  return head
    .replace(/'[^']*'/g, "'…'")
    .replace(/"[^"]*"/g, '"…"')
    .slice(0, 110)
    .trim();
}
export async function rescuePool(poolDir: string, options: RescueOptions = {}): Promise<RescueReport> {
  const target = resolve(poolDir);
  const dir = statSync(target).isFile() ? dirname(target) : target;
  const wanted = statSync(target).isFile() ? [basename(target)] : null;
  const files = readdirSync(dir) .filter(name => (name.endsWith('.js') || name.endsWith('.txt')) && !name.includes('.salvaged.') && !name.includes('.view.'))
    .filter(name => wanted === null || wanted.includes(name))
    .sort();
  const outcomes: RescueOutcome[] = [];
  const defectCounts = new Map<string, number>();
  for (const name of files) {
    const raw = readFileSync(join(dir, name), 'utf8');
    const domain = detectRescueDomain(raw);
    const outcome: RescueOutcome = { file: name, domain, classification: 'genuinely-dead' };
    if (!raw.trim()) {
      outcome.classification = 'no-code';
      outcome.errors = ['reject is empty'];
      outcomes.push(outcome);
      continue;
    }
    const mechanical = mechanicalRecovery(raw, domain);
    if (mechanical.stage === 'raw') {
      outcome.classification = 'false-kill';
      outcome.stage = mechanical.stage;
      outcome.salvagedCode = mechanical.code;
    } else if (mechanical.stage !== null) {
      outcome.classification = 'recovered';
      outcome.stage = mechanical.stage;
      outcome.salvagedCode = mechanical.code;
    } else {
      for (const error of mechanical.errors) {
        const bucket = defectBucket(error);
        defectCounts.set(bucket, (defectCounts.get(bucket) ?? 0) + 1);
      }
      outcome.errors = mechanical.errors;
      const repairClient = options.buildRepairClient?.() ?? null;
      if (!options.noLlm && repairClient && mechanical.code.trim()) {
        const repaired = await llmRepair(domain, mechanical.code, mechanical.errors, repairClient);
        if (repaired.code) {
          const repairedCheck = mechanicalRecovery(repaired.code, domain);
          if (repairedCheck.stage !== null) {
            outcome.classification = 'llm-salvage';
            outcome.stage = 'llm-repair';
            outcome.salvagedCode = repairedCheck.code;
          }
        }
      }
    }
    outcomes.push(outcome);
  }
  const counts: Record<RescueClassification, number> = { 'false-kill': 0, 'recovered': 0, 'llm-salvage': 0, 'genuinely-dead': 0, 'no-code': 0, };
  for (const outcome of outcomes) counts[outcome.classification] += 1;
  const salvageable = counts['false-kill'] + counts['recovered'] + counts['llm-salvage'];
  const total = outcomes.length;
  const minCount = options.minPatternCount ?? 2;
  const repairPatterns = [...defectCounts.entries()] .filter(([, count]) => count >= minCount) .map(([pattern, count]) => ({ pattern, count })) .sort((a, b) => b.count - a.count);
  return { pool: dir, total, counts, falseKillRate: total === 0 ? 0 : salvageable / total, outcomes, repairPatterns, };
}
export function writeRescueArtifacts(report: RescueReport): string {
  const outDir = join(report.pool, 'rescue');
  mkdirSync(outDir, { recursive: true });
  for (const outcome of report.outcomes) {
    if (!outcome.salvagedCode) continue;
    const base = basename(outcome.file).replace(/\.(js|txt)$/, '');
    writeFileSync(join(outDir, `${base}.${outcome.classification}.js`), outcome.salvagedCode);
  }
  const reportPath = join(outDir, 'rescue-report.json');
  writeFileSync(reportPath, JSON.stringify(report, null, 2));
  return reportPath;
}
interface RepairClientShape { generate: (system: string, user: string) => Promise<{ success: boolean; code?: string }>; }
export interface SweepOptions {
  failuresDir?: string;
  watermarkPath?: string;
  poolDir?: string;
  stagingPath?: string;
  patternsPath?: string;
  llm?: boolean;
  buildRepairClient?: () => RepairClientShape | null;
  maxPerSweep?: number;
  maxLlmRepairs?: number;
  patternThreshold?: number;
}
export interface SweepResult {
  scanned: number;
  salvaged: Array<{ id: string; domain: string; classification: RescueClassification | 'recovered'; stage: string }>;
  deadCount: number;
  falseKillRate: number;
  stagedLessonIds: string[];
  skipped: number;
}
const REPAIR_LESSON_MAP: Record<string, { id: string; text: string; domains: string[] }> = {
  'is used but never declared as a uniform': { id: 'glsl_declare_uniforms', text: 'Declare every uniform you use (uniform float u_time;) — the WebGL compiler fails the whole shader on an undeclared identifier.', domains: ['glsl', 'shader'] },
  'is called before declaration': { id: 'glsl_declaration_order', text: 'Define every helper function BEFORE its first call and never initialize a variable from itself. Order: precision, uniforms, helpers, main last.', domains: ['glsl', 'shader'] },
  'used in its own initializer': { id: 'glsl_declaration_order', text: 'Define every helper function BEFORE its first call and never initialize a variable from itself. Order: precision, uniforms, helpers, main last.', domains: ['glsl', 'shader'] },
  'Hydra code calls': { id: 'hydra_expression_only', text: 'Hydra patches are one EXPRESSION: no JS statements, no helper functions. Build only from osc()/noise()/shape()/gradient()/voronoi()/solid() chained with methods, ending .out(o0).', domains: ['hydra'] },
  'non-ASCII': { id: 'ascii_only_strudel', text: 'Strudel code is ASCII only — no em-dashes, curly quotes, or arrows anywhere, including comments; the transpiler rejects them and the piece plays silence.', domains: ['strudel'] },
};
function lessonForError(error: string): { id: string; text: string; domains: string[] } | null {
  for (const [prefix, lesson] of Object.entries(REPAIR_LESSON_MAP)) {
    if (error.includes(prefix)) return lesson;
  }
  return null;
}
export async function sweepRejects(cwd: string, options: SweepOptions = {}): Promise<SweepResult> {
  const home = process.env.HOME || '.';
  const failuresDir = options.failuresDir ?? join(home, '.sinter', 'failures');
  const watermarkPath = options.watermarkPath ?? join(cwd, '.omx', 'atelier', 'lessons', 'rescue-watermark.txt');
  const poolDir = options.poolDir ?? join(cwd, '.omx', 'atelier', 'rescue-pool');
  const stagingPath = options.stagingPath ?? join(cwd, '.omx', 'atelier', 'lessons', 'hints-staging.json');
  const patternsPath = options.patternsPath ?? join(cwd, '.omx', 'atelier', 'lessons', 'rescue-patterns.json');
  const maxPerSweep = options.maxPerSweep ?? 6;
  const maxLlmRepairs = options.maxLlmRepairs ?? 2;
  const patternThreshold = options.patternThreshold ?? 3;
  const prevWatermarkRaw = existsSync(watermarkPath) ? readFileSync(watermarkPath, 'utf8').trim() : '';
  const [prevWatermarkTs, prevWatermarkFile] = prevWatermarkRaw.includes('\t') ? prevWatermarkRaw.split('\t', 2) : [prevWatermarkRaw, ''];
  if (!existsSync(failuresDir)) { return { scanned: 0, salvaged: [], deadCount: 0, falseKillRate: 0, stagedLessonIds: [], skipped: 0 }; }
  const files = readdirSync(failuresDir) .filter(name => name.endsWith('.json'))
    .map(name => {
      try {
        const record = JSON.parse(readFileSync(join(failuresDir, name), 'utf8')) as { id?: string; timestamp?: string; domain?: string; code?: string; error?: string; };
        return { name, record };
      } catch { return null; }
    })
    .filter((x): x is { name: string; record: NonNullable<typeof x>['record'] } => x !== null)
    .filter(({ name, record }) => {
      const ts = record.timestamp ?? '';
      if ((record.code ?? '').trim().length === 0) return false;
      if (ts > prevWatermarkTs) return true;
      return ts === prevWatermarkTs && prevWatermarkFile !== '' && name > prevWatermarkFile;
    })
    .sort((a, b) => {
      const ta = a.record.timestamp ?? '';
      const tb = b.record.timestamp ?? '';
      if (ta !== tb) return ta < tb ? -1 : 1;
      return a.name < b.name ? -1 : a.name > b.name ? 1 : 0;
    });
  const batch = files.slice(0, maxPerSweep);
  const skipped = files.length - batch.length;
  const patterns: Record<string, number> = readValidatedJsonSync(patternsPath, parsePatternsRecord, () => ({}), { tag: 'RejectRescue' });
  const patternDeltas: Record<string, number> = {};
  const stagedLessonIds: string[] = [];
  const result: SweepResult = { scanned: batch.length, salvaged: [], deadCount: 0, falseKillRate: 0, stagedLessonIds, skipped };
  if (batch.length === 0) return result;
  mkdirSync(poolDir, { recursive: true });
  let llmBudget = maxLlmRepairs;
  let newestTs = prevWatermarkTs;
  let newestFile = prevWatermarkFile;
  let stopWatermarkAdvance = false;
  for (const { name: fileName, record } of batch) {
    let transientRepairMiss = false;
    const raw = record.code ?? '';
    const domain = record.domain && record.domain !== 'unknown' ? record.domain : detectRescueDomain(raw);
    const id = (record.id ?? record.timestamp ?? 'unknown').slice(0, 18);
    const safeId = id.replace(/[^a-zA-Z0-9_-]/g, '-') || 'unknown';
    const safeTs = (record.timestamp ?? safeId).replace(/[^a-zA-Z0-9_-]/g, '-') || 'unknown';
    const mechanical = mechanicalRecovery(raw, domain);
    let classification: SweepResult['salvaged'][number]['classification'] | null = null;
    let code = '';
    let stage = '';
    if (mechanical.stage !== null) {
      classification = mechanical.stage === 'raw' ? 'false-kill' : mechanical.stage === 'strudel-normalize' ? 'false-kill' : 'recovered';
      code = mechanical.code;
      stage = mechanical.stage;
    } else if (options.llm !== false && options.buildRepairClient && llmBudget > 0) {
      const client = options.buildRepairClient();
      if (client) {
        llmBudget -= 1;
        const repaired = await llmRepair(domain, mechanical.code, mechanical.errors, client);
        if (repaired.code) {
          const check = mechanicalRecovery(repaired.code, domain);
          if (check.stage !== null) {
            classification = 'llm-salvage';
            code = check.code;
            stage = 'llm-repair';
          }
        } else if (repaired.transient) { transientRepairMiss = true; }
      } else { transientRepairMiss = true; }
    }
    if (transientRepairMiss) { stopWatermarkAdvance = true; } else if (!stopWatermarkAdvance && record.timestamp !== undefined) {
      newestTs = record.timestamp;
      newestFile = fileName;
    }
    if (classification) {
      result.salvaged.push({ id, domain, classification, stage });
      const fileBase = `${safeTs}-${safeId}`;
      writeFileSync(join(poolDir, `${fileBase}.${classification}.lineage.json`),
        JSON.stringify({ schema: 'sinter.rescue-lineage/1', originalFailure: record, recovery: { classification, stage, repairModel: null } }, null, 2));
      writeFileSync(join(poolDir, `${fileBase}.${classification}.js`), code);
    } else if (!transientRepairMiss) {
      result.deadCount += 1;
      const error = (mechanical.errors ?? []).join(' | ');
      if (error) {
        const bucket = defectBucket(error);
        patterns[bucket] = (patterns[bucket] ?? 0) + 1;
        patternDeltas[bucket] = (patternDeltas[bucket] ?? 0) + 1;
        const lesson = lessonForError(error);
        if (lesson && patterns[bucket] >= patternThreshold) {
          try {
            mkdirSync(dirname(stagingPath), { recursive: true });
            withFileLockSync(`${stagingPath}.lock`, () => {
              const staging = readValidatedJsonSync(stagingPath, parseStagingArray, () => [], { tag: 'RejectRescue', holdsLock: true });
              if (!staging.some(l => l.id === lesson.id)) {
                staging.push(lesson);
                writeValidatedJsonSync(stagingPath, staging, parseStagingArray, { holdsLock: true, indent: 2 });
                stagedLessonIds.push(lesson.id);
              }
            });
          } catch (err) { Logger.warn('RejectRescue', `lesson staging failed (sweep continues): ${stagingPath}:`, err); }
        }
      }
    }
  }
  if (Object.keys(patternDeltas).length > 0 || !existsSync(patternsPath)) {
    mkdirSync(dirname(patternsPath), { recursive: true });
    withFileLockSync(`${patternsPath}.lock`, () => {
      const live = readValidatedJsonSync<Record<string, number>>(patternsPath, parsePatternsRecord, () => ({}), { tag: 'RejectRescue', holdsLock: true });
      for (const [k, delta] of Object.entries(patternDeltas)) live[k] = (live[k] ?? 0) + delta;
      const cappedEntries = Object.entries(live).sort((a, b) => b[1] - a[1]).slice(0, 500);
      writeValidatedJsonSync(patternsPath, Object.fromEntries(cappedEntries), parsePatternsRecord, { holdsLock: true, indent: 2 });
    });
  }
  if (newestTs !== prevWatermarkTs || newestFile !== prevWatermarkFile) {
    mkdirSync(dirname(watermarkPath), { recursive: true });
    writeAtomicSync(watermarkPath, newestFile ? `${newestTs}\t${newestFile}` : newestTs);
  }
  const handled = result.salvaged.length + result.deadCount;
  result.falseKillRate = handled === 0 ? 0 : result.salvaged.length / handled;
  return result;
}
