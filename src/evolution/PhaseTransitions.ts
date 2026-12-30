export interface TrendScorePoint { seq: number; domain: string; score: number; turn?: number; ts?: string; artifact?: string; }
export interface PhaseTransition {
  domain: string;
  index: number;
  turn?: number;
  ts?: string;
  beforeMean: number;
  afterMean: number;
  sigma: number;
  z: number;
  direction: 'up' | 'down';
}
export interface PhaseTransitionOptions { window?: number; kSigma?: number; minSigma?: number; }
interface DomainSeries { domain: string; scores: number[]; points: TrendScorePoint[]; }
function mean(xs: number[]): number { return xs.reduce((s, v) => s + v, 0) / xs.length; }
function sd(xs: number[]): number {
  if (xs.length < 2) return 0;
  const m = mean(xs);
  return Math.sqrt(xs.reduce((s, v) => s + (v - m) ** 2, 0) / (xs.length - 1));
}
const AXES_RE = /D=([\d.]+) A=([\d.]+) R=([\d.]+) N=([\d.]+)/;
export function parseTrendScores(text: string): TrendScorePoint[] {
  const points: TrendScorePoint[] = [];
  const lines = text.split('\n');
  for (let seq = 0; seq < lines.length; seq++) {
    const line = lines[seq].trim();
    if (!line) continue;
    try {
      const row = JSON.parse(line) as { domain?: string; axes?: string; turn?: number | string; ts?: string; artifact?: string; };
      if (!row.domain || !row.axes) continue;
      const m = AXES_RE.exec(row.axes);
      if (!m) continue;
      const score = (Number(m[1]) + Number(m[2]) + Number(m[3]) + Number(m[4])) / 4;
      const turn = row.turn === undefined ? undefined : Number(row.turn);
      points.push({ seq, domain: row.domain, score, turn: Number.isFinite(turn) ? turn : undefined, ts: row.ts, artifact: row.artifact, });
    } catch { /* skip malformed rows */ }
  }
  return points;
}
function groupByDomain(points: TrendScorePoint[]): DomainSeries[] {
  const byDomain = new Map<string, DomainSeries>();
  for (const p of points) {
    let s = byDomain.get(p.domain);
    if (!s) { s = { domain: p.domain, scores: [], points: [] }; byDomain.set(p.domain, s); }
    s.scores.push(p.score);
    s.points.push(p);
  }
  return Array.from(byDomain.values());
}
export function detectSeriesTransitions(
  scores: number[], opts: PhaseTransitionOptions = {},
): Array<{ index: number; beforeMean: number; afterMean: number; sigma: number; z: number }> {
  const w = opts.window ?? 8;
  const k = opts.kSigma ?? 3.0;
  const minSigma = opts.minSigma ?? 0.2;
  const found: Array<{ index: number; beforeMean: number; afterMean: number; sigma: number; z: number }> = [];
  if (scores.length < 2 * w) return found;
  let i = w;
  while (i <= scores.length - w) {
    const before = scores.slice(i - w, i);
    const after = scores.slice(i, i + w);
    const sigma = Math.max(sd(before), minSigma);
    const beforeMean = mean(before);
    const afterMean = mean(after);
    const z = Math.abs(afterMean - beforeMean) / sigma;
    if (z > k) {
      found.push({ index: i, beforeMean, afterMean, sigma, z });
      i += 2 * w;
    } else { i += 1; }
  }
  return found;
}
export function detectPhaseTransitions(
  points: TrendScorePoint[], opts: PhaseTransitionOptions = {},
): PhaseTransition[] {
  const transitions: PhaseTransition[] = [];
  for (const series of groupByDomain(points)) {
    for (const hit of detectSeriesTransitions(series.scores, opts)) {
      const at = series.points[hit.index];
      transitions.push({
        domain: series.domain,
        index: hit.index,
        turn: at?.turn,
        ts: at?.ts,
        beforeMean: hit.beforeMean,
        afterMean: hit.afterMean,
        sigma: hit.sigma,
        z: hit.z,
        direction: hit.afterMean >= hit.beforeMean ? 'up' : 'down',
      });
    }
  }
  return transitions.sort((a, b) => a.domain.localeCompare(b.domain) || a.index - b.index);
}
export function rollingTailStats(
  points: TrendScorePoint[], w = 8,
): Array<{ domain: string; n: number; mean: number; sd: number }> {
  return groupByDomain(points).map((s) => { const tail = s.scores.slice(-w); return { domain: s.domain, n: s.scores.length, mean: mean(tail), sd: sd(tail) }; }).sort((a, b) => a.domain.localeCompare(b.domain));
}
