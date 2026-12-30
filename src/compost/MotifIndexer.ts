import type { CompostFragment } from './types.js';
export interface MotifEntry { pattern: string; fragmentIds: string[]; frequency: number; domains: string[]; kind: 'success' | 'failure' | 'structural'; }
export interface MotifIndexResult { motifs: MotifEntry[]; uniqueCount: number; topPattern: string | null; }
export interface MotifIndexerConfig { minPatternLength?: number; maxMotifs?: number; }
const DEFAULT_MIN_LEN = 4;
const DEFAULT_MAX_MOTIFS = 200;
const FAILURE_SIGNALS = /\b(\w*error\w*|catch|fail\w*|undefined|null|NaN)\b/i;
const STRUCTURAL_SIGNALS = /\b(if|for|while|function|class|return)\b/i;
export class MotifIndexer {
  private readonly motifs: Map<string, MotifEntry> = new Map();
  private readonly minPatternLength: number;
  private readonly maxMotifs: number;
  constructor(config: MotifIndexerConfig = {}) {
    this.minPatternLength = config.minPatternLength ?? DEFAULT_MIN_LEN;
    this.maxMotifs = config.maxMotifs ?? DEFAULT_MAX_MOTIFS;
  }
  index(fragments: CompostFragment[]): MotifIndexResult {
    for (const fragment of fragments) {
      const patterns = this.extractPatterns(fragment.content);
      for (const { pattern, raw } of patterns) {
        const existing = this.motifs.get(pattern);
        if (existing) {
          existing.frequency++;
          existing.fragmentIds.push(fragment.id);
          if (!existing.domains.includes(fragment.domain)) { existing.domains.push(fragment.domain); }
        } else {
          if (this.motifs.size >= this.maxMotifs) continue;
          this.motifs.set(pattern, { pattern, fragmentIds: [fragment.id], frequency: 1, domains: [fragment.domain], kind: this.classifyPattern(raw), });
        }
      }
    }
    const sorted = [...this.motifs.values()].sort((a, b) => b.frequency - a.frequency);
    return { motifs: sorted, uniqueCount: this.motifs.size, topPattern: sorted.length > 0 ? sorted[0].pattern : null, };
  }
  search(query: string, limit?: number): MotifEntry[] {
    const normalized = query.toLowerCase().trim();
    const results: MotifEntry[] = [];
    for (const entry of this.motifs.values()) {
      const pattern = entry.pattern.toLowerCase();
      if (pattern.includes(normalized) || normalized.includes(pattern)) { results.push(entry); }
    }
    return results .sort((a, b) => b.frequency - a.frequency) .slice(0, limit ?? 20);
  }
  getCrossDomainMotifs(): MotifEntry[] { return [...this.motifs.values()] .filter(m => m.domains.length >= 2) .sort((a, b) => b.frequency - a.frequency); }
  getFailurePatterns(): MotifEntry[] { return [...this.motifs.values()] .filter(m => m.kind === 'failure') .sort((a, b) => b.frequency - a.frequency); }
  clear(): void { this.motifs.clear(); }
  private extractPatterns(content: string): Array<{ pattern: string; raw: string }> {
    const patterns: Array<{ pattern: string; raw: string }> = [];
    const lines = content.split('\n').filter(l => l.trim().length >= this.minPatternLength);
    for (const line of lines) {
      const normalized = this.normalizePattern(line);
      if (normalized.length >= this.minPatternLength) { patterns.push({ pattern: normalized, raw: line }); }
    }
    for (let i = 0; i < lines.length - 1; i++) {
      const pair = this.normalizePattern(lines[i]) + '|' + this.normalizePattern(lines[i + 1]);
      if (pair.length >= this.minPatternLength * 2) {
        patterns.push({ pattern: pair, raw: `${lines[i]}\n${lines[i + 1]}` });
      }
    }
    return patterns;
  }
  private normalizePattern(line: string): string {
    return line .trim()
      .replace(/\b\d+\.?\d*\b/g, 'N')
      .replace(/\b[a-zA-Z_]\w*\b/g, 'ID')
      .replace(/\s+/g, ' ')
      .replace(/".*?"/g, '"S"')
      .replace(/'.*?'/g, "'S'");
  }
  private classifyPattern(raw: string): MotifEntry['kind'] {
    if (FAILURE_SIGNALS.test(raw)) return 'failure';
    if (STRUCTURAL_SIGNALS.test(raw)) return 'structural';
    return 'success';
  }
}
