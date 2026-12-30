import { NOTATION_REGISTRY, compressToNotation } from '../swarm/CreativeNotation.js';
import { Logger } from '../utils/Logger.js';
import { validateExplorationDecisionAdmission, type ExplorationDecisionAdmission } from '../evolution/ExplorationDecisionAdmission.js';
export interface CreativeSymbol { id: string; name: string; domain: string; pattern: string; semantics: string; usageCount: number; effectiveness: number; lastUsed: number; }
export type CompositionStrategy = 'sequential' | 'parallel' | 'hierarchical';
export interface ComposedExpression { strategy: CompositionStrategy; symbols: CreativeSymbol[]; expression: string; estimatedEffectiveness: number; }
export class SymbolicCreativeLanguage {
  private vocabulary: Map<string, CreativeSymbol> = new Map();
  private notationEma: Map<string, number> = new Map();
  private maxVocabularySize: number;
  constructor(maxVocabularySize: number = 100) { this.maxVocabularySize = maxVocabularySize; }
  discoverSymbols(creation: string, domain: string): CreativeSymbol[] {
    const discovered: CreativeSymbol[] = [];
    const techniques = this.extractTechniques(creation, domain);
    for (const technique of techniques) {
      const existing = this.findSymbolByPattern(technique.pattern, domain);
      if (existing) {
        existing.usageCount += 1;
        existing.lastUsed = Date.now();
        discovered.push(existing);
      } else {
        const symbol: CreativeSymbol = {
          id: this.generateId(technique.name, domain),
          name: technique.name,
          domain,
          pattern: technique.pattern,
          semantics: technique.semantics,
          usageCount: 1,
          effectiveness: 0.5,
          lastUsed: Date.now(),
        };
        this.vocabulary.set(symbol.id, symbol);
        discovered.push(symbol);
      }
    }
    return discovered;
  }
  composeFromSymbols(
    symbolIds: string[], strategy: CompositionStrategy,
  ): ComposedExpression | null {
    const symbols: CreativeSymbol[] = [];
    for (const id of symbolIds) {
      const symbol = this.vocabulary.get(id);
      if (symbol) { symbols.push(symbol); }
    }
    if (symbols.length === 0) { return null; }
    const expression = this.buildExpression(symbols, strategy);
    const estimatedEffectiveness = this.calculateEstimatedEffectiveness(symbols);
    return { strategy, symbols, expression, estimatedEffectiveness, };
  }
  recordOutcome(symbolIds: string[], _effectiveness: number, admission?: ExplorationDecisionAdmission): void {
    if (!admission) return;
    validateExplorationDecisionAdmission(admission, { purpose: 'evolution-reward', artifactId: admission.artifactId, role: admission.role, domain: admission.domain });
    const effectiveness = admission.criterionScore;
    const alpha = 0.3;
    for (const id of symbolIds) {
      const symbol = this.vocabulary.get(id);
      if (symbol) {
        symbol.effectiveness = alpha * effectiveness + (1 - alpha) * symbol.effectiveness;
        symbol.usageCount += 1;
        symbol.lastUsed = Date.now();
      }
    }
  }
  getVocabulary(): CreativeSymbol[] { return Array.from(this.vocabulary.values()).sort( (a, b) => b.effectiveness - a.effectiveness, ); }
  getTopSymbols(domain: string, count: number = 10): CreativeSymbol[] {
    return Array.from(this.vocabulary.values()) .filter((s) => s.domain === domain) .sort((a, b) => b.effectiveness - a.effectiveness) .slice(0, count);
  }
  pruneVocabulary(): number {
    if (this.vocabulary.size <= this.maxVocabularySize) { return 0; }
    const sorted = Array.from(this.vocabulary.values()).sort((a, b) => a.effectiveness - b.effectiveness,);
    const excessCount = this.vocabulary.size - this.maxVocabularySize;
    const toRemove = sorted.slice(0, excessCount);
    for (const symbol of toRemove) { this.vocabulary.delete(symbol.id); }
    return toRemove.length;
  }
  transferToDomain(
    symbolId: string, targetDomain: string,
  ): CreativeSymbol | null {
    const source = this.vocabulary.get(symbolId);
    if (!source) { return null; }
    const transferred: CreativeSymbol = {
      id: this.generateId(source.name, targetDomain),
      name: source.name,
      domain: targetDomain,
      pattern: source.pattern,
      semantics: `Transferred from ${source.domain}: ${source.semantics}`,
      usageCount: 0,
      effectiveness: source.effectiveness * 0.8, // slight decay on transfer
      lastUsed: Date.now(),
    };
    this.vocabulary.set(transferred.id, transferred);
    return transferred;
  }
  evolveNotation(winningSeeds: string[], losingSeeds: string[], admission?: ExplorationDecisionAdmission): void {
    if (!admission) return;
    validateExplorationDecisionAdmission(admission, { purpose: 'evolution-reward', artifactId: admission.artifactId, role: admission.role, domain: admission.domain });
    const BOOST_ALPHA = 0.3;
    const DECAY_ALPHA = 0.15;
    const BOOST_TARGET = 1.0;
    const DECAY_TARGET = 0.0;
    const boosted: Array<{ token: string; score: number }> = [];
    const decayed: Array<{ token: string; score: number }> = [];
    for (const seed of winningSeeds) {
      const notation = compressToNotation(seed);
      const tokens = notation.split(/\s+/).filter(Boolean);
      for (const token of tokens) {
        if (NOTATION_REGISTRY.has(token)) {
          const prev = this.notationEma.get(token) ?? 0.5;
          const next = BOOST_ALPHA * BOOST_TARGET + (1 - BOOST_ALPHA) * prev;
          this.notationEma.set(token, next);
          boosted.push({ token, score: next });
        }
      }
    }
    for (const seed of losingSeeds) {
      const notation = compressToNotation(seed);
      const tokens = notation.split(/\s+/).filter(Boolean);
      for (const token of tokens) {
        if (NOTATION_REGISTRY.has(token)) {
          const prev = this.notationEma.get(token) ?? 0.5;
          const next = DECAY_ALPHA * DECAY_TARGET + (1 - DECAY_ALPHA) * prev;
          this.notationEma.set(token, next);
          decayed.push({ token, score: next });
        }
      }
    }
    const topBoosted = boosted .sort((a, b) => b.score - a.score) .slice(0, 3)
      .map((b) => `${b.token}=${b.score.toFixed(3)}`)
      .join(', ');
    const topDecayed = decayed .sort((a, b) => a.score - b.score) .slice(0, 3)
      .map((d) => `${d.token}=${d.score.toFixed(3)}`)
      .join(', ');
    if (topBoosted) {
      Logger.debug('NotationEvolution', `boosted: ${topBoosted}`);
    }
    if (topDecayed) {
      Logger.debug('NotationEvolution', `decayed: ${topDecayed}`);
    }
  }
  getNotationStats(): Map<string, number> { return new Map(this.notationEma); }
  getQualityReport(): { totalSymbols: number; avgEffectiveness: number; domainBalance: Record<string, number>; } {
    const symbols = Array.from(this.vocabulary.values());
    const totalSymbols = symbols.length;
    const avgEffectiveness = totalSymbols > 0 ? symbols.reduce((sum, s) => sum + s.effectiveness, 0) / totalSymbols : 0;
    const domainBalance: Record<string, number> = {};
    for (const symbol of symbols) { domainBalance[symbol.domain] = (domainBalance[symbol.domain] ?? 0) + 1; }
    return { totalSymbols, avgEffectiveness, domainBalance };
  }
  private extractTechniques(
    creation: string, domain: string,
  ): Array<{ name: string; pattern: string; semantics: string }> {
    const techniques: Array<{ name: string; pattern: string; semantics: string; }> = [];
    const lower = creation.toLowerCase();
    const domainKeywords: Record<string, string[]> = {
      visual: [ 'gradient', 'layer', 'contrast', 'saturation', 'blur', 'opacity', 'perspective', 'shadow', 'glow', 'mesh', 'pattern', 'texture', 'depth', 'reflection', 'composition', 'rhythm', 'balance', 'emphasis', 'harmony', 'movement', ],
      audio: [ 'reverb', 'delay', 'chorus', 'distortion', 'compression', 'panning', 'pitch', 'harmony', 'rhythm', 'tempo', 'dynamics', 'timbre', 'resonance', 'decay', 'attack', 'sustain', 'modulation', 'filter', 'oscillation', 'polyphony', ],
      typography: [ 'kerning', 'leading', 'tracking', 'weight', 'serif', 'sans-serif', 'ligature', 'baseline', 'x-height', 'ascender', 'descender', 'whitespace', 'alignment', 'hierarchy', 'contrast', 'scale', 'spacing', 'indent', 'justification', 'column', ],
    };
    const keywords = [...(domainKeywords[domain] ?? []), ...(domainKeywords['visual'] ?? []).slice(0, 5),];
    const seen = new Set<string>();
    for (const keyword of keywords) {
      if (seen.has(keyword)) continue;
      seen.add(keyword);
      const regex = new RegExp(`\\b${keyword}\\b`, 'i');
      if (regex.test(lower)) {
        const name = this.toKebabCase(keyword);
        techniques.push({
          name,
          pattern: `\\b${keyword}\\b`,
          semantics: `${domain} technique: ${keyword}`,
        });
      }
    }
    const structuralOperators: ReadonlyArray<{ name: string; pattern: string; re: RegExp; semantics: string }> = [
      { name: 'domain-warped-fbm', pattern: 'fbm\\s*\\([^)]*fbm\\s*\\(', re: /\bfbm\s*\([^)]*\bfbm\s*\(/, semantics: 'nested domain-warped fractional Brownian motion' },
      { name: 'sdf-smooth-union', pattern: 'smin\\s*\\(|smoothMin\\s*\\(', re: /\b(?:smin|smoothMin)\s*\(/, semantics: 'signed distance field smooth blending operator' },
      { name: 'aces-filmic-tonemap', pattern: 'ACESFilmicToneMapping', re: /ACESFilmicToneMapping/, semantics: 'filmic ACES highlight roll-off tonemapping' },
      { name: 'instanced-geometry', pattern: 'InstancedMesh', re: /\bInstancedMesh\b/, semantics: 'GPU-instanced repeating geometric field' },
      { name: 'rk2-field-advection', pattern: 'fieldLaw|rk2|midpoint', re: /\bfieldLaw\b|\brk2\b|CONVERGENCE_STEPS/, semantics: 'continuous vector-field fluid advection' },
      { name: 'oklch-color-ramp', pattern: 'oklch\\(|rgbToOklab|oklabToRgb', re: /\boklch\s*\(|rgbToOklab|oklabToRgb/, semantics: 'perceptually uniform OKLCH/OKLab color ramp' },
      { name: 'euclidean-rhythm', pattern: 'euclid(?:Mini)?\\s*[:(]', re: /\beuclid(?:Mini)?\s*[:(]/i, semantics: 'Euclidean rhythmic pulse distribution' },
      { name: 'multi-act-cinema-stage', pattern: 'stage\\.act\\s*\\(', re: /stage\.act\s*\(/, semantics: 'multi-act deterministic film choreography' },
      { name: 'svg-displacement-filter', pattern: 'feTurbulence|feDisplacementMap', re: /feTurbulence|feDisplacementMap/, semantics: 'procedural SVG filter distortion surface' },
      { name: 'hydra-masked-layer', pattern: '\\.(?:mask|layer|thresh)\\s*\\(', re: /\.(?:mask|layer|thresh)\s*\(/, semantics: 'crisp non-muddy Hydra layered compositing' },
      { name: 'strudel-stacked-polyphony', pattern: 'stack\\s*\\([\\s\\S]{0,120}(?:note|s)\\s*\\(', re: /stack\s*\([\s\S]{0,120}(?:note|s)\s*\(/, semantics: 'polyphonic layered Strudel pattern stack' },
      { name: 'tone-master-limiter', pattern: 'Tone\\.Limiter', re: /Tone\.Limiter/, semantics: 'headroom-safe Tone.js master limiter chain' },
      { name: 'blender-principled-bsdf', pattern: 'Principled BSDF|ShaderNodeBsdfPrincipled', re: /Principled BSDF|ShaderNodeBsdfPrincipled/, semantics: 'physically based Blender Principled BSDF material' },
      { name: 'd3-force-or-scale', pattern: 'd3\\.(?:scale|force|arc|line)', re: /d3\.(?:scale|force|arc|line)/, semantics: 'data-driven D3 scale/layout generator' },
      { name: 'seeded-prng', pattern: '0x6d2b79f5|mulberry|noiseSeed|randomSeed|s\\.rng', re: /0x6d2b79f5|mulberry|noiseSeed|randomSeed|\bs\.rng\b/i, semantics: 'deterministic seeded pseudo-random field' },
    ];
    for (const op of structuralOperators) {
      if (seen.has(op.name)) continue;
      if (op.re.test(creation)) {
        seen.add(op.name);
        techniques.push({ name: op.name, pattern: op.pattern, semantics: `${domain} operator: ${op.semantics}` });
      }
    }
    return techniques;
  }
  private findSymbolByPattern(
    pattern: string, domain: string,
  ): CreativeSymbol | undefined {
    for (const symbol of Array.from(this.vocabulary.values())) {
      if (symbol.pattern === pattern && symbol.domain === domain) { return symbol; }
    }
    return undefined;
  }
  private buildExpression(
    symbols: CreativeSymbol[], strategy: CompositionStrategy,
  ): string {
    const names = symbols.map((s) => s.name);
    switch (strategy) {
      case 'sequential':
        return names.join(' then ');
      case 'parallel':
        return names.join(' blended with ');
      case 'hierarchical':
        return names.join(' modified by ');
    }
  }
  private calculateEstimatedEffectiveness(symbols: CreativeSymbol[]): number {
    if (symbols.length === 0) return 0;
    const totalWeight = symbols.reduce((sum, s) => sum + s.usageCount, 0);
    if (totalWeight === 0) { return ( symbols.reduce((sum, s) => sum + s.effectiveness, 0) / symbols.length ); }
    const weightedSum = symbols.reduce((sum, s) => sum + s.effectiveness * s.usageCount, 0,);
    return weightedSum / totalWeight;
  }
  private generateId(name: string, domain: string): string {
    return `${domain}:${name}`;
  }
  private toKebabCase(value: string): string {
    return value
      .replace(/([a-z])([A-Z])/g, '$1-$2')
      .replace(/[\s_]+/g, '-')
      .toLowerCase();
  }
}
