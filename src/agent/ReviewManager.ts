import { canTransitionCandidate, IllegalReviewTransitionError } from './ReviewLifecycle.js';
import type { CandidateStatus } from './ReviewLifecycle.js';
export { CANDIDATE_STATUSES, CANDIDATE_TRANSITIONS, IllegalReviewTransitionError, canTransitionCandidate, } from './ReviewLifecycle.js';
export type { CandidateStatus } from './ReviewLifecycle.js';
export interface ReviewCandidate { id: string; label: string; content: string; score: number; status: CandidateStatus; createdAt: string; sessionId: string; }
export class ReviewManager {
  private readonly candidates = new Map<string, ReviewCandidate>();
  private readonly favorites = new Set<string>();
  addCandidate(sessionId: string, label: string, content: string, score: number): ReviewCandidate {
    const id = `candidate-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
    const candidate: ReviewCandidate = { id, label, content, score, status: 'pending', createdAt: new Date().toISOString(), sessionId, };
    this.candidates.set(id, candidate);
    return candidate;
  }
  accept(candidateId: string): ReviewCandidate | null { return this.decide(candidateId, 'accepted'); }
  reject(candidateId: string): ReviewCandidate | null { return this.decide(candidateId, 'rejected'); }
  private decide(candidateId: string, to: CandidateStatus): ReviewCandidate | null {
    const candidate = this.candidates.get(candidateId);
    if (!candidate) return null;
    if (!canTransitionCandidate(candidate.status, to)) { throw new IllegalReviewTransitionError(candidateId, candidate.status, to); }
    candidate.status = to;
    return candidate;
  }
  pin(candidateId: string): boolean {
    if (!this.candidates.has(candidateId)) return false;
    this.favorites.add(candidateId);
    return true;
  }
  unpin(candidateId: string): void { this.favorites.delete(candidateId); }
  get(candidateId: string): ReviewCandidate | undefined { return this.candidates.get(candidateId); }
  list(filter?: { sessionId?: string; status?: CandidateStatus }): ReviewCandidate[] {
    let results = [...this.candidates.values()];
    if (filter?.sessionId) { results = results.filter(c => c.sessionId === filter.sessionId); }
    if (filter?.status) { results = results.filter(c => c.status === filter.status); }
    return results.sort((a, b) => b.score - a.score);
  }
  listFavorites(): string[] { return [...this.favorites]; }
  clearSession(sessionId: string): void {
    for (const [id, c] of this.candidates) {
      if (c.sessionId === sessionId) {
        this.candidates.delete(id);
        this.favorites.delete(id);
      }
    }
  }
}
