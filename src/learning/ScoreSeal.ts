import { createHash } from 'node:crypto';
import { JUDGE_POSITIVE_FLOOR } from './JudgeFloor.js';
import { classifyEvaluationBinding, type EvaluationBinding } from '../runtime-core/LiminalCommandService.js';
export const SCORE_SEAL_RULE = 'auto-sealed by owner rule: top score' as const;
export const SCORE_SEAL_DIRECTIVE = 'Simon, 2026-11-18: "you must add a way for it to learn from the highest scored art."';
export interface ScoreSealCandidate {
  readonly createKey: string;
  readonly score: number;
  readonly domain: string;
  readonly seat: string;
  readonly judge: string;
  readonly lineageId: string;
  readonly artifactDigest: string;
  readonly admissionEligible: boolean;
  readonly degraded: boolean;
  readonly identityValid: boolean;
  readonly failureClass?: string;
  readonly authorityKeyDigest?: string;
  readonly evaluationBinding?: EvaluationBinding;
  readonly seat_dir?: string;
  readonly piece_id?: string;
  readonly likedAt?: string;
}
export const OWNER_LIKE_RULE = 'owner like';
export interface ScoreSealPolicy { readonly minScore: number; readonly topPerDomain: number; readonly judge: string; readonly groups: number; readonly parentsPerGroup: number; }
export const DEFAULT_SCORE_SEAL_POLICY = Object.freeze({ minScore: 0.5, topPerDomain: 8, groups: 2, parentsPerGroup: 2, }) satisfies Omit<ScoreSealPolicy, 'judge'>;
export interface ScoreSealGroup {
  readonly idempotencyKey: string;
  readonly createKeys: readonly string[];
  readonly command: {
    readonly schema: 'sinter.dream-product-command'; readonly schemaVersion: 1;
    readonly idempotencyKey: string;
    readonly evidence: readonly { readonly createKey: string; readonly source: 'judge-scoring' }[];
  };
}
export interface ScoreSealResult {
  readonly sealed: boolean;
  readonly reason?: string;
  readonly groups: readonly ScoreSealGroup[];
  readonly provenance: {
    readonly rule: typeof SCORE_SEAL_RULE; readonly ownerDirective: string;
    readonly minScore: number; readonly judge: string; readonly topPerDomain: number;
    readonly sealedAt: string; readonly handSigned: false;
    readonly parents: readonly { createKey: string; score: number; domain: string; seat: string; signal: typeof SCORE_SEAL_RULE | typeof OWNER_LIKE_RULE; likedAt?: string }[];
  };
}
export function isScoreSealEligible(item: ScoreSealCandidate, policy: ScoreSealPolicy): boolean {
  return item.admissionEligible && !item.degraded && item.identityValid
    && (!item.failureClass || item.failureClass === 'none' || item.failureClass === 'aesthetic')
    && Number.isFinite(item.score)
    && item.score >= (item.likedAt ? JUDGE_POSITIVE_FLOOR : Math.max(policy.minScore, JUDGE_POSITIVE_FLOOR))
    && item.judge === policy.judge;
}
export function skipUnverifiable<T extends { readonly evaluationBinding?: EvaluationBinding }>(
  candidates: readonly T[]): { kept: T[]; skipped: number } {
  const kept = candidates.filter(item => item.evaluationBinding !== 'mismatch');
  return { kept, skipped: candidates.length - kept.length };
}
export function selectScoreSealedParents(candidates: readonly ScoreSealCandidate[], policy: ScoreSealPolicy, now: Date = new Date()): ScoreSealResult {
  const byRank = (a: ScoreSealCandidate, b: ScoreSealCandidate): number =>
    Number(Boolean(b.likedAt)) - Number(Boolean(a.likedAt)) || b.score - a.score || a.createKey.localeCompare(b.createKey);
  const domains = [...new Set(candidates.map(item => item.domain))].sort();
  const top = domains.flatMap(domain => candidates .filter(item => item.domain === domain && isScoreSealEligible(item, policy)) .sort(byRank).slice(0, policy.topPerDomain)).sort(byRank);
  const liked = candidates.filter(item => item.likedAt && isScoreSealEligible(item, policy) && !top.includes(item));
  top.push(...liked); top.sort(byRank);
  const seenArtifact = new Set<string>(); const seenLineage = new Set<string>();
  const pool = top.filter(item => {
    if (seenArtifact.has(item.artifactDigest) || seenLineage.has(item.lineageId)) return false;
    seenArtifact.add(item.artifactDigest); seenLineage.add(item.lineageId); return true;
  });
  const need = policy.groups * policy.parentsPerGroup;
  const byDomain = new Map<string, ScoreSealCandidate[]>();
  for (const item of pool) byDomain.set(item.domain, [...(byDomain.get(item.domain) ?? []), item]);
  const strength = (items: ScoreSealCandidate[]): number => items.slice(0, need).reduce((n, i) => n + i.score + (i.likedAt ? 10 : 0), 0);
  const bestDomain = [...byDomain.values()].filter(items => items.length >= need) .sort((a, b) => strength(b) - strength(a))[0];
  const provenanceBase = { rule: SCORE_SEAL_RULE, ownerDirective: SCORE_SEAL_DIRECTIVE,
    minScore: Math.max(policy.minScore, JUDGE_POSITIVE_FLOOR), judge: policy.judge,
    topPerDomain: policy.topPerDomain, sealedAt: now.toISOString(), handSigned: false as const };
  if (policy.groups < 2 || !bestDomain) {
    return { sealed: false, reason: policy.groups < 2 ? 'ACTIVATION_NEEDS_AT_LEAST_2_GROUPS'
      : `NEED_${need}_INDEPENDENT_PARENTS_HAVE_${Math.max(0, ...[...byDomain.values()].map(i => i.length))}`, groups: [],
    provenance: { ...provenanceBase, parents: [] } };
  }
  const chosen = bestDomain!.slice(0, need);
  const buckets: ScoreSealCandidate[][] = Array.from({ length: policy.groups }, () => []);
  chosen.forEach((item, index) => buckets[index % policy.groups]!.push(item));
  const groups = buckets.map(bucket => {
    const createKeys = bucket.map(item => item.createKey).sort();
    const idempotencyKey = `score-seal:${createHash('sha256').update(createKeys.join('\0')).digest('hex').slice(0, 24)}`;
    return Object.freeze({ idempotencyKey, createKeys, command: Object.freeze({
      schema: 'sinter.dream-product-command' as const, schemaVersion: 1 as const, idempotencyKey,
      evidence: createKeys.map(createKey => ({ createKey, source: 'judge-scoring' as const })) }) });
  });
  return { sealed: true, groups, provenance: { ...provenanceBase, parents: chosen.map(item => ({
    createKey: item.createKey, score: item.score, domain: item.domain, seat: item.seat,
    signal: item.likedAt ? OWNER_LIKE_RULE : SCORE_SEAL_RULE,
    ...(item.likedAt ? { likedAt: item.likedAt } : {}) })) } };
}
export interface LikeRecord { readonly seat: string; readonly id: string; readonly at: string; readonly artifactDigest?: string }
interface ProductStoreEvaluation {
  admissionEligible?: unknown;
  score?: unknown;
  evaluatorIdentity?: unknown;
  degraded?: unknown;
  identityValid?: unknown;
  failureClass?: unknown;
  evidenceDigest?: unknown;
  rejectionReasons?: unknown;
  scoreState?: unknown;
}
interface ProductStoreReceipt { artifactDigest?: unknown; authorityKeyDigest?: unknown; evaluationDigest?: string; }
interface ProductStoreEntry {
  kind?: unknown;
  result?: { evaluation?: ProductStoreEvaluation; roles?: { generator?: unknown }; receipt?: ProductStoreReceipt; domain?: unknown; lineageId?: unknown; };
}
export function mergeProductStores(runs: readonly { seat: string; id: string; store: Record<string, unknown> }[], liked: ReadonlySet<string> = new Set(), likeDigests: ReadonlyMap<string, string> = new Map()):
  { merged: Record<string, unknown>; sources: Map<string, { seat: string; id: string }> } {
  const merged: Record<string, unknown> = {}; const sources = new Map<string, { seat: string; id: string }>();
  const rank = (v: unknown): number => {
    const evaluation = (v as ProductStoreEntry | undefined)?.result?.evaluation;
    return (evaluation?.admissionEligible ? 1 : 0) * 10 + Number(evaluation?.score ?? 0);
  };
  const bonus = new Map<string, number>();
  for (const run of runs) for (const [key, value] of Object.entries(run.store)) {
    const entry = value as ProductStoreEntry;
    if (entry?.kind !== 'create') continue;
    const likeKey = `${run.seat}/${run.id}`;
    const digest = likeDigests.get(likeKey);
    const r = rank(value) + (liked.has(likeKey) && (!digest || digest === entry.result?.receipt?.artifactDigest) ? 100 : 0);
    if (!merged[key] || r > (bonus.get(key) ?? 0)) { merged[key] = value; bonus.set(key, r); sources.set(key, { seat: run.seat, id: run.id }); }
  }
  return { merged, sources };
}
export function applyLikes(candidates: readonly ScoreSealCandidate[], likes: readonly LikeRecord[]): ScoreSealCandidate[] {
  const byPiece = new Map(likes.map(l => [`${l.seat}/${l.id}`, l]));
  return candidates.map(item => {
    const like = byPiece.get(`${item.seat_dir}/${item.piece_id}`);
    if (!like || (like.artifactDigest && like.artifactDigest !== item.artifactDigest)) return item;
    return { ...item, likedAt: like.at };
  });
}
export function candidatesFromProductStore(store: Record<string, unknown>, sources: ReadonlyMap<string, { seat: string; id: string }> = new Map()): ScoreSealCandidate[] {
  const out: ScoreSealCandidate[] = [];
  for (const [createKey, value] of Object.entries(store)) {
    const v = value as ProductStoreEntry;
    const result = v.result;
    if (v?.kind !== 'create' || !result?.evaluation) continue;
    const e = result.evaluation;
    const roles = result.roles;
    const receipt = result.receipt;
    out.push({ createKey, score: Number(e.score), domain: String(result.domain),
      seat: String(roles?.generator ?? ''), judge: String(e.evaluatorIdentity ?? ''),
      lineageId: String(result.lineageId), artifactDigest: String(receipt?.artifactDigest ?? ''),
      admissionEligible: e.admissionEligible === true, degraded: e.degraded === true,
      identityValid: e.identityValid === true,
      evaluationBinding: classifyEvaluationBinding(receipt ?? {}, e as unknown as Parameters<typeof classifyEvaluationBinding>[1]),
      authorityKeyDigest: String(receipt?.authorityKeyDigest ?? ''),
      ...(sources.has(createKey) ? { seat_dir: sources.get(createKey)!.seat, piece_id: sources.get(createKey)!.id } : {}),
      ...(e.failureClass ? { failureClass: String(e.failureClass) } : {}) });
  }
  return out;
}
