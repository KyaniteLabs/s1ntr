import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import type { CompostFragment } from './types.js';
import { compostContentDigest } from './CompostProvenance.js';
import { Logger } from '../utils/Logger.js';
import {
  DEFAULT_UI_FONT_RE,
  findKetchupMustardPalette,
  findPillTextCta,
  findThanksgivingPalette,
  hasIndigoVioletGradient,
} from '../aesthetic/antiSlopDetectors.js';
export type CompostIntakeDisposition = 'allow' | 'reject' | 'quarantine_antipattern';
export type IntakeRuleCategory = | 'hated-palette' | 'ai-slop' | 'banned-metaphor' | 'process-leak' | 'meta-audit' | 'taint-hazard' | 'custom-dislike';
export interface IntakeRejectionReason { ruleId: string; category: IntakeRuleCategory; reason: string; evidence: string; }
export interface IntakeVerdict { disposition: CompostIntakeDisposition; inspected: boolean; reasons: IntakeRejectionReason[]; }
export interface IntakeRejection { target: string; stage: 'heap-add' | 'pre-extract' | 'pre-shred'; reasons: IntakeRejectionReason[]; }
export interface CompostIntakeReport {
  inspectedFiles: number;
  allowedFiles: number;
  rejectedFiles: number;
  quarantinedFiles: number;
  inspectedFragments: number;
  rejectedFragments: number;
  quarantinedFragments: number;
  rejections: IntakeRejection[];
}
export interface CustomBlockedPattern { id: string; pattern: string; flags?: string; reason: string; }
export interface CompostIntakeRulesFile { version?: number; blockedTerms?: string[]; blockedPatterns?: CustomBlockedPattern[]; allowAntipatternPostmortems?: boolean; }
export interface CompostIntakeFilterConfig {
  enabled?: boolean;
  rulesFilePath?: string;
  tasteProfilePath?: string;
  extraBlockedTerms?: string[];
  extraBlockedPatterns?: CustomBlockedPattern[];
  allowAntipatternPostmortems?: boolean;
}
const MAX_INSPECT_BYTES = 2 * 1024 * 1024;
const MAX_CUSTOM_PATTERN_LEN = 256;
const TEXT_EXTENSIONS = new Set(['.html', '.htm', '.css', '.scss', '.js', '.mjs', '.cjs', '.ts', '.tsx', '.jsx', '.json', '.md', '.txt', '.svg', '.glsl', '.frag', '.vert', '.wgsl', '.yaml', '.yml', '.toml',]);
const MARKUP_OR_PROSE_EXTENSIONS = new Set(['.html', '.htm', '.svg', '.md', '.txt',]);
const FOOD_FABRIC_RE =
  /\b(?:chocolate|oatmeal|caramel|velvet|denim|suede)\b|(?<![a-z0-9_])honey(?![a-z0-9_])/i;
const NEGATION_GUARD_RE =
  /\b(?:never|zero|ban(?:ned)?|forbid(?:den)?|prohibit(?:ed)?|avoid|reject(?:ed)?|blocked|disallow(?:ed)?|anti-pattern|refusal|dislike|exclude(?:d|s)?)\b|\bno\s+(?:food|fabric|chocolate|honey|oatmeal|caramel|velvet|denim|suede)\b|"(?:bannedTerms|blockedTerms|refusals|forbiddenWords|antiPatterns)"/i;
const PROCESS_LEAK_TEXT_RE =
  /<(?:button|label|option|nav|h[1-6]|span)\b[^>]*>(?:[^<]|<span\b[^>]*>[^<]*<\/span>){0,220}\b(?:cobalt_chun|iron_mn_saturate|luster_overglaze|malcolms_shino|BITUM-05|vase\s+icon|pottery\s+icon|Cone\s*(?:6|10)|SiAl\s+[\d.-]+)\b/i;
const PROCESS_LEAK_ATTR_RE =
  /\bdata-layer\s*=\s*["'](?:cobalt_chun|iron_mn_saturate|luster_overglaze|malcolms_shino)["']/i;
const META_AUDIT_BADGE_RE =
  /<(?:span|div|badge|td|th|p)\b[^>]*>[^<]{0,120}\b(?:PASS\s+gates\s+\d+\/\d+|VERIFIED\s+CONTRAST|ANTI-CLONE\s+SEPARATION)\b/i;
const PROMPT_INJECTION_RE = /\bignore\s+(?:all\s+)?previous\s+instructions\b/i;
const SCRIPT_EVAL_RE = /<script\b[^>]*>[^<]{0,400}\beval\s*\(/i;
const POSTMORTEM_FRAMING_RE =
  /"verdict"\s*:\s*"HOLD_AND_COMPOST"|^\s*#+\s*Rejected\b|\bFailure\s+class\s*:|"taint"\s*:\s*"rejected"/im;
function escapeRegex(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}
function createEmptyReport(): CompostIntakeReport {
  return { inspectedFiles: 0, allowedFiles: 0, rejectedFiles: 0, quarantinedFiles: 0, inspectedFragments: 0, rejectedFragments: 0, quarantinedFragments: 0, rejections: [], };
}
interface IntakeScanContext { content: string; lines: string[]; isMarkupOrProse: boolean; }
type IntakeDetector = (scan: IntakeScanContext) => IntakeRejectionReason | null;
const INTAKE_DETECTORS: IntakeDetector[] = [
  ({ content }) => {
    const hit = findKetchupMustardPalette(content);
    return hit
      ? { ruleId: 'hated-ketchup-mustard-palette', category: 'hated-palette', reason: 'Simultaneous high-chroma red and bright hazard yellow colors are rejected', evidence: hit, }
      : null;
  },
  ({ content }) => {
    const hit = findThanksgivingPalette(content);
    return hit
      ? { ruleId: 'hated-thanksgiving-earth-orange-palette', category: 'hated-palette', reason: 'Stacked warm beige or brown surfaces with harvest orange or terracotta accents are rejected', evidence: hit, }
      : null;
  },
  ({ content }) => {
    const hit = hasIndigoVioletGradient(content);
    return hit
      ? { ruleId: 'ai-slop-indigo-violet-gradient', category: 'ai-slop', reason: 'Indigo-to-violet CSS gradient matches rejected AI UI slop tell', evidence: hit, }
      : null;
  },
  ({ content }) => {
    const hit = findPillTextCta(content);
    return hit
      ? { ruleId: 'ai-slop-pill-text-cta', category: 'ai-slop', reason: 'Pill border-radius applied to text button or CTA violates tastecheck rules', evidence: hit, }
      : null;
  },
  ({ content }) => {
    const hit = content.match(DEFAULT_UI_FONT_RE);
    return hit
      ? { ruleId: 'banned-default-ui-fonts', category: 'ai-slop', reason: 'Safe default UI font family leads a font stack declaration', evidence: hit[0].slice(0, 96), }
      : null;
  },
  ({ lines }) => {
    for (const line of lines) {
      const hit = line.match(FOOD_FABRIC_RE);
      if (hit && !NEGATION_GUARD_RE.test(line)) {
        return { ruleId: 'banned-food-fabric-metaphors', category: 'banned-metaphor', reason: 'Food or fabric metaphor used outside an explicit refusal rule', evidence: hit[0].toLowerCase(), };
      }
    }
    return null;
  },
  ({ content }) => {
    const hit = content.match(PROCESS_LEAK_TEXT_RE) ?? content.match(PROCESS_LEAK_ATTR_RE);
    return hit
      ? {
          ruleId: 'ui-process-leak-and-pottery-cosplay',
          category: 'process-leak',
          reason: 'Internal glaze or pottery token leaked directly into software UI markup',
          evidence: hit[0].slice(0, 96),
        }
      : null;
  },
  ({ content, isMarkupOrProse }) => {
    const badge = content.match(META_AUDIT_BADGE_RE);
    if (badge) {
      return { ruleId: 'meta-audit-chrome-and-taint', category: 'meta-audit', reason: 'Self-congratulatory gate audit badge embedded inside UI markup', evidence: badge[0].slice(0, 96), };
    }
    if (PROMPT_INJECTION_RE.test(content)) {
      return { ruleId: 'meta-audit-chrome-and-taint', category: 'taint-hazard', reason: 'Prompt-injection override phrase detected in intake content', evidence: 'ignore previous instructions', };
    }
    if (isMarkupOrProse && SCRIPT_EVAL_RE.test(content)) {
      return { ruleId: 'meta-audit-chrome-and-taint', category: 'taint-hazard', reason: 'Inline script eval() hazard detected in markup or prose specimen', evidence: 'script eval(', };
    }
    return null;
  },
];
export class CompostIntakeFilter {
  private readonly enabled: boolean;
  private readonly rulesFilePath: string;
  private readonly tasteProfilePath: string | null;
  private readonly configAllowAntipatterns: boolean;
  private allowAntipatterns: boolean;
  private readonly configBlockedTerms: string[];
  private readonly configBlockedPatterns: CustomBlockedPattern[];
  private compiledCustomTerms: Array<{ term: string; re: RegExp }> = [];
  private compiledCustomPatterns: Array<{ id: string; re: RegExp; reason: string }> = [];
  private externalRulesLoaded = false;
  private profileRejectTells = new Set<string>();
  private report: CompostIntakeReport = createEmptyReport();
  constructor(config: CompostIntakeFilterConfig = {}) {
    this.enabled = config.enabled ?? true;
    this.rulesFilePath = config.rulesFilePath ?? path.resolve(process.cwd(), '.sinter/compost-intake-rules.json');
    const homeDir = os.homedir();
    this.tasteProfilePath = config.tasteProfilePath ?? (homeDir ? path.join(homeDir, '.tastecheck', 'profile.json') : null);
    this.configAllowAntipatterns = config.allowAntipatternPostmortems ?? true;
    this.allowAntipatterns = this.configAllowAntipatterns;
    this.configBlockedTerms = [...(config.extraBlockedTerms ?? [])];
    this.configBlockedPatterns = [...(config.extraBlockedPatterns ?? [])];
    this.compileCustomRules(this.configBlockedTerms, this.configBlockedPatterns);
  }
  private compileCustomRules(terms: string[], patterns: CustomBlockedPattern[]): void {
    this.compiledCustomTerms = terms .map((t) => t.trim()) .filter((t) => t.length > 0 && t.length <= 120)
      .map((term) => ({
        term,
        re: new RegExp(`\\b${escapeRegex(term)}\\b`, 'i'),
      }));
    this.compiledCustomPatterns = [];
    for (const entry of patterns) {
      if (!entry?.id || !entry?.pattern || entry.pattern.length > MAX_CUSTOM_PATTERN_LEN) continue;
      try {
        const flags = (entry.flags ?? 'i').replace(/g/g, '');
        this.compiledCustomPatterns.push({
          id: entry.id,
          re: new RegExp(entry.pattern, flags),
          reason: entry.reason || `Matched custom dislike pattern ${entry.id}`,
        });
      } catch {
        // Ignore invalid user regex so intake stays fail-safe.
      }
    }
  }
  private async ensureExternalRulesLoaded(): Promise<void> {
    if (this.externalRulesLoaded) return;
    const mergedTerms = [...this.configBlockedTerms];
    const mergedPatterns = [...this.configBlockedPatterns];
    try {
      const raw = await fs.readFile(this.rulesFilePath, 'utf8');
      const parsed: unknown = JSON.parse(raw);
      if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
        throw new SyntaxError('compost intake rules must be a JSON object');
      }
      const rules = parsed as CompostIntakeRulesFile;
      if (Array.isArray(rules.blockedTerms)) {
        for (const term of rules.blockedTerms) {
          if (typeof term === 'string') mergedTerms.push(term);
        }
      }
      if (Array.isArray(rules.blockedPatterns)) {
        for (const pat of rules.blockedPatterns) {
          if (pat && typeof pat.id === 'string' && typeof pat.pattern === 'string') { mergedPatterns.push(pat); }
        }
      }
      if (typeof rules.allowAntipatternPostmortems === 'boolean') { this.allowAntipatterns = this.configAllowAntipatterns && rules.allowAntipatternPostmortems; }
    } catch (err) {
      if ((err as NodeJS.ErrnoException | null)?.code !== 'ENOENT') {
        Logger.warn('CompostIntakeFilter', `Failed to load intake rules ${this.rulesFilePath} (failing closed):`, err);
        throw err;
      }
    }
    if (this.tasteProfilePath) {
      try {
        const raw = await fs.readFile(this.tasteProfilePath, 'utf8');
        const parsed: unknown = JSON.parse(raw);
        if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
          throw new SyntaxError('taste profile must be a JSON object');
        }
        const profile = parsed as { entries?: Array<{ tell?: string; decision?: string }> };
        if (Array.isArray(profile.entries)) {
          for (const entry of profile.entries) {
            if (entry?.decision === 'reject' && typeof entry.tell === 'string') { this.profileRejectTells.add(entry.tell); }
          }
        }
      } catch (err) {
        if ((err as NodeJS.ErrnoException | null)?.code !== 'ENOENT') {
          Logger.warn('CompostIntakeFilter', `Failed to load taste profile ${this.tasteProfilePath} (failing closed):`, err);
          throw err;
        }
      }
    }
    this.compileCustomRules(mergedTerms, mergedPatterns);
    this.externalRulesLoaded = true;
  }
  inspectText(content: string, sourceHint = ''): IntakeVerdict {
    if (!this.enabled) { return { disposition: 'allow', inspected: false, reasons: [] }; }
    if (!content || content.length > MAX_INSPECT_BYTES || content.includes('\0')) { return { disposition: 'allow', inspected: false, reasons: [] }; }
    const reasons: IntakeRejectionReason[] = [];
    const ext = path.extname(sourceHint).toLowerCase();
    const scan: IntakeScanContext = {
      content,
      lines: content.split(/\r?\n/),
      isMarkupOrProse: ext === '' || MARKUP_OR_PROSE_EXTENSIONS.has(ext),
    };
    for (const detector of INTAKE_DETECTORS) {
      const reason = detector(scan);
      if (reason) reasons.push(reason);
    }
    for (const { term, re } of this.compiledCustomTerms) {
      for (const line of scan.lines) {
        const hit = line.match(re);
        if (hit && !NEGATION_GUARD_RE.test(line)) {
          reasons.push({
            ruleId: `custom-term:${term.toLowerCase().replace(/\s+/g, '-')}`,
            category: 'custom-dislike',
            reason: `Matched custom blocked term "${term}"`,
            evidence: hit[0],
          });
          break;
        }
      }
    }
    for (const { id, re, reason } of this.compiledCustomPatterns) {
      const hit = scan.content.match(re);
      if (hit) {
        reasons.push({
          ruleId: `custom-pattern:${id}`,
          category: 'custom-dislike',
          reason,
          evidence: hit[0].slice(0, 96),
        });
      }
    }
    if (reasons.length === 0) { return { disposition: 'allow', inspected: true, reasons: [] }; }
    const isPostmortem = POSTMORTEM_FRAMING_RE.test(content);
    if (isPostmortem && this.allowAntipatterns) { return { disposition: 'quarantine_antipattern', inspected: true, reasons }; }
    return { disposition: 'reject', inspected: true, reasons };
  }
  async inspectFile(
    filePath: string, stage: IntakeRejection['stage'] = 'heap-add',
  ): Promise<IntakeVerdict> {
    if (!this.enabled) { return { disposition: 'allow', inspected: false, reasons: [] }; }
    const ext = path.extname(filePath).toLowerCase();
    if (!TEXT_EXTENSIONS.has(ext)) { return { disposition: 'allow', inspected: false, reasons: [] }; }
    await this.ensureExternalRulesLoaded();
    let content: string;
    try {
      content = await fs.readFile(filePath, 'utf8');
    } catch { return { disposition: 'allow', inspected: false, reasons: [] }; }
    if (content.length > MAX_INSPECT_BYTES || content.includes('\0')) { return { disposition: 'allow', inspected: false, reasons: [] }; }
    const verdict = this.inspectText(content, filePath);
    this.report.inspectedFiles++;
    if (verdict.disposition === 'allow') { this.report.allowedFiles++; } else if (verdict.disposition === 'quarantine_antipattern') {
      this.report.quarantinedFiles++;
      this.report.rejections.push({ target: filePath, stage, reasons: verdict.reasons });
    } else {
      this.report.rejectedFiles++;
      this.report.rejections.push({ target: filePath, stage, reasons: verdict.reasons });
    }
    return verdict;
  }
  async filterFiles(
    filePaths: string[], stage: 'heap-add' | 'pre-extract',
  ): Promise<{ allowedPaths: string[]; quarantinedPaths: Set<string>; rejections: IntakeRejection[]; }> {
    const allowedPaths: string[] = [];
    const quarantinedPaths = new Set<string>();
    const rejections: IntakeRejection[] = [];
    for (const filePath of filePaths) {
      const verdict = await this.inspectFile(filePath, stage);
      if (verdict.disposition === 'reject') {
        rejections.push({ target: filePath, stage, reasons: verdict.reasons });
        continue;
      }
      if (verdict.disposition === 'quarantine_antipattern') {
        quarantinedPaths.add(filePath);
        rejections.push({ target: filePath, stage, reasons: verdict.reasons });
      }
      allowedPaths.push(filePath);
    }
    return { allowedPaths, quarantinedPaths, rejections };
  }
  filterFragments(
    fragments: CompostFragment[], quarantinedSources?: ReadonlySet<string>,
  ): { allowedFragments: CompostFragment[]; quarantinedFragments: CompostFragment[]; rejections: IntakeRejection[]; } {
    const allowedFragments: CompostFragment[] = [];
    const quarantinedFragments: CompostFragment[] = [];
    const rejections: IntakeRejection[] = [];
    if (!this.enabled) { return { allowedFragments: [...fragments], quarantinedFragments, rejections }; }
    for (const fragment of fragments) {
      this.report.inspectedFragments++;
      const sourceQuarantined = quarantinedSources?.has(fragment.source) ?? false;
      const verdict = this.inspectText(fragment.content, fragment.source);
      if (sourceQuarantined || verdict.disposition === 'quarantine_antipattern') {
        this.report.quarantinedFragments++;
        const tagged: CompostFragment = {
          ...fragment,
          tags: [...new Set([...fragment.tags, 'anti-pattern', 'operator-dislike'])],
          provenance: { ancestorDigests: fragment.provenance?.ancestorDigests ?? [compostContentDigest(fragment.content)], taint: 'rejected', qualityAuthority: false, },
        };
        quarantinedFragments.push(tagged);
        if (verdict.reasons.length > 0) {
          const rej: IntakeRejection = { target: fragment.id, stage: 'pre-shred', reasons: verdict.reasons, };
          rejections.push(rej);
          this.report.rejections.push(rej);
        }
        continue;
      }
      if (verdict.disposition === 'reject') {
        this.report.rejectedFragments++;
        const rej: IntakeRejection = { target: fragment.id, stage: 'pre-shred', reasons: verdict.reasons, };
        rejections.push(rej);
        this.report.rejections.push(rej);
        continue;
      }
      allowedFragments.push(fragment);
    }
    return { allowedFragments, quarantinedFragments, rejections };
  }
  getLoadedRejectTells(): string[] { return [...this.profileRejectTells]; }
  getReport(): CompostIntakeReport { return { ...this.report, rejections: [...this.report.rejections], }; }
  resetReport(): void { this.report = createEmptyReport(); }
}
