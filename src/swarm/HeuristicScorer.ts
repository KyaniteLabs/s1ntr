import type { SwarmOutput, SwarmPersona, Vote } from './types.js';
interface HeuristicScoreResult { scores: Map<string, number>; winnerId: string; votes: Map<string, Vote>; degraded: boolean; degradedReason: string; }
const DEGRADED_REASON = 'token-overlap proxy: constraint scored by keyword presence, not adherence quality';
const DEGRADED_RENDER_SIGNAL = 'render-signals available: scored from measured render verdict';
interface DimensionScores { constraint: number; novelty: number; length: number; vocabulary: number; codeStructure: number; }
interface RenderSignalScores { overall: number; components: { passesRenderGate: number; luminance: number; renderScore: number; }; }
const WEIGHTS = { constraint: 0.25, novelty: 0.20, length: 0.20, vocabulary: 0.20, codeStructure: 0.15, };
const RENDER_WEIGHTS = { renderVerdict: 0.75, legacyBlend: 0.25, };
const CODE_PATTERNS = [
  /function\s+\w+/, /const\s+\w+\s*=/, /for\s*\(/,
  /if\s*\(/, /class\s+\w+/, /=>\s*[{(]/, /return\s+/,
  /let\s+\w+\s*=/, /while\s*\(/,
  /void\s+main\s*\(/, /uniform\s+\w+/,
  /<svg\b/, /<(?:path|circle|g|defs|filter)\b/,
  /\bstack\s*\(/, /\.out\s*\(/,
  /\bimport\s+bpy\b/, /\bdef\s+\w+\s*\(/,
  /\bSinterCinema\.create\b/, /\bstage\.act\s*\(/,
];
type RenderSignals = { passesRenderGate?: boolean; luminance?: number; renderScore?: number; measuredAt?: string; };
export class HeuristicScorer {
  static score(
    outputs: Map<string, SwarmOutput>, personas: SwarmPersona[], constraint: string, prevWinnerOutputs: string[]
  ): HeuristicScoreResult {
    const dimensionScores = new Map<string, DimensionScores>();
    const finalScores = new Map<string, number>();
    const votes = new Map<string, Vote>();
    const perOutputDegraded = new Map<string, boolean>();
    for (const [personaId, output] of outputs) {
      const persona = personas.find(p => p.id === personaId);
      if (!persona) continue;
      const renderSignals = output.metadata?.renderSignals;
      const hasRenderSignals = this.hasUsableRenderSignals(renderSignals);
      const dims = this.scoreOutput(output.content, persona, constraint, prevWinnerOutputs);
      dimensionScores.set(personaId, dims);
      let score: number;
      if (hasRenderSignals) {
        const rs = this.scoreFromRenderSignals(renderSignals!);
        const legacyScore =
          WEIGHTS.constraint * dims.constraint + WEIGHTS.novelty * dims.novelty + WEIGHTS.length * dims.length + WEIGHTS.vocabulary * dims.vocabulary +
          WEIGHTS.codeStructure * dims.codeStructure;
        score = RENDER_WEIGHTS.renderVerdict * rs.overall + RENDER_WEIGHTS.legacyBlend * legacyScore;
        perOutputDegraded.set(personaId, false);
      } else {
        score = WEIGHTS.constraint * dims.constraint + WEIGHTS.novelty * dims.novelty + WEIGHTS.length * dims.length + WEIGHTS.vocabulary * dims.vocabulary +
                WEIGHTS.codeStructure * dims.codeStructure;
        perOutputDegraded.set(personaId, true);
      }
      finalScores.set(personaId, score);
      const verdictLabel = hasRenderSignals
        ? 'render-grounded'
        : `[degraded: ${DEGRADED_REASON}]`;
      const scoreBreakdown = hasRenderSignals
        ? `gate=${renderSignals?.passesRenderGate ? 1 : 0} lum=${(renderSignals?.luminance ?? 0).toFixed(2)} rend=${(renderSignals?.renderScore ?? 0).toFixed(2)}`
        : `con=${dims.constraint.toFixed(2)} nov=${dims.novelty.toFixed(2)} len=${dims.length.toFixed(2)} voc=${dims.vocabulary.toFixed(2)} code=${dims.codeStructure.toFixed(2)}`;
      votes.set(personaId, {
        voterId: personaId,
        firstChoice: personaId,
        secondChoice: '',
        reasoning: `Heuristic ${verdictLabel}: score=${score.toFixed(2)} (${scoreBreakdown})`,
        voteSource: 'heuristic',
      });
    }
    const winnerId = this.breakTie(finalScores, dimensionScores, outputs);
    const weightedScores = new Map<string, number>();
    for (const [personaId, score] of finalScores) {
      const power = personas.find(p => p.id === personaId)?.votingPower ?? 2;
      weightedScores.set(personaId, score * power);
    }
    const allDegraded = perOutputDegraded.size > 0 && [...perOutputDegraded.values()].every(v => v);
    const reason = allDegraded ? DEGRADED_REASON : (perOutputDegraded.size === 0 ? DEGRADED_REASON : DEGRADED_RENDER_SIGNAL);
    return { scores: weightedScores, winnerId, votes, degraded: allDegraded, degradedReason: reason, };
  }
  private static hasUsableRenderSignals(
    rs: RenderSignals | undefined,
  ): rs is RenderSignals { return rs !== undefined && rs !== null && typeof rs.passesRenderGate === 'boolean'; }
  private static scoreFromRenderSignals(rs: RenderSignals): RenderSignalScores {
    const passesRenderGate = rs.passesRenderGate ? 1 : 0;
    const luminance = this.clamp01(rs.luminance ?? 0.5);
    const renderScore = this.clamp01(rs.renderScore ?? (rs.passesRenderGate ? 0.7 : 0.3));
    const continuous = (luminance + renderScore) / 2;
    const overall = 0.6 * passesRenderGate + 0.4 * continuous;
    return { overall, components: { passesRenderGate, luminance, renderScore } };
  }
  private static clamp01(v: number): number {
    if (Number.isNaN(v)) return 0;
    if (v < 0) return 0;
    if (v > 1) return 1;
    return v;
  }
  static scoreOutput(
    output: string, persona: SwarmPersona, constraint: string, prevWinnerOutputs: string[]
  ): DimensionScores {
    return {
      constraint: this.scoreConstraint(output, constraint),
      novelty: this.scoreNovelty(output, prevWinnerOutputs),
      length: this.scoreLength(output, persona.maxTokens),
      vocabulary: this.scoreVocabulary(output),
      codeStructure: this.scoreCodeStructure(output),
    };
  }
  static scoreConstraint(output: string, constraint: string): number {
    const constraintTokens = this.tokenize(constraint).filter(t => t.length > 3);
    if (constraintTokens.length === 0) return 0.5;
    const outputTokens = new Set(this.tokenize(output));
    const hits = constraintTokens.filter(t => outputTokens.has(t)).length;
    return hits / constraintTokens.length;
  }
  static scoreNovelty(output: string, prevWinnerOutputs: string[]): number {
    if (prevWinnerOutputs.length === 0) return 0.8;
    const currentTokens = new Set(this.tokenize(output));
    const prevTokens = new Set(prevWinnerOutputs.flatMap(this.tokenize));
    if (currentTokens.size === 0 && prevTokens.size === 0) return 0.5;
    const intersection = [...currentTokens].filter(t => prevTokens.has(t));
    const union = new Set([...currentTokens, ...prevTokens]);
    return union.size > 0 ? 1 - (intersection.length / union.size) : 0.5;
  }
  static scoreLength(output: string, maxTokens: number): number {
    const optimal = maxTokens * 0.7;
    const ratio = output.length / optimal;
    if (ratio < 0.2) return ratio / 0.2;
    if (ratio <= 1.3) return 1.0;
    return Math.max(0, 1 - (ratio - 1.3) / 0.7);
  }
  static scoreVocabulary(output: string): number {
    const tokens = this.tokenize(output);
    if (tokens.length === 0) return 0;
    const uniqueTokens = new Set(tokens);
    return uniqueTokens.size / tokens.length;
  }
  static scoreCodeStructure(output: string): number {
    const hits = CODE_PATTERNS.filter(p => p.test(output)).length;
    return Math.min(1, hits / 3);
  }
  private static breakTie(
    scores: Map<string, number>, dimensionScores: Map<string, DimensionScores>, outputs: Map<string, SwarmOutput>
  ): string {
    const sorted = [...scores.entries()].sort((a, b) => b[1] - a[1]);
    if (sorted.length === 0) return '';
    const topScore = sorted[0][1];
    const tied = sorted.filter(([, s]) => s === topScore);
    if (tied.length === 1) return tied[0][0];
    const byNovelty = [...tied].sort((a, b) => { const dimsA = dimensionScores.get(a[0]); const dimsB = dimensionScores.get(b[0]); return (dimsB?.novelty ?? 0) - (dimsA?.novelty ?? 0); });
    if (byNovelty[0][1] !== byNovelty[1][1]) return byNovelty[0][0];
    const byLength = [...tied].sort((a, b) => { const outA = outputs.get(a[0])?.content.length ?? 0; const outB = outputs.get(b[0])?.content.length ?? 0; return outA - outB; });
    if (byLength[0][1] !== byLength[1][1]) return byLength[0][0];
    const hash = (id: string): number => {
      const text = `${id}:${outputs.get(id)?.content ?? ''}`;
      let h = 2166136261;
      for (let i = 0; i < text.length; i++) { h ^= text.charCodeAt(i); h = Math.imul(h, 16777619); }
      return h >>> 0;
    };
    return [...tied].sort((a, b) => hash(a[0]) - hash(b[0]) || a[0].localeCompare(b[0]))[0]![0];
  }
  private static tokenize(text: string): string[] {
    return text.toLowerCase().split(/\s+/).filter(t => t.length > 0);
  }
}
