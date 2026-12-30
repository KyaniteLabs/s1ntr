import { harnessMemory } from './HarnessMemory.js';
export function getLearnedTasteLikes(limit = 5): string[] {
  try {
    const tasteEpisodes = harnessMemory .getRecentEpisodes(50) .filter(ep => ep.type === 'feedback' && (ep.tags?.includes('session-taste') ?? false));
    if (tasteEpisodes.length === 0) return [];
    return [...new Set(tasteEpisodes.flatMap(ep => (ep.tags ?? []).filter(tag => tag !== 'session-taste' && tag !== 'studio-reflection'),),),].slice(0, Math.max(0, limit));
  } catch { return []; }
}
export function buildLearnedTasteLine(limit = 5): string {
  const likes = getLearnedTasteLikes(limit);
  if (likes.length === 0) return '';
  return `Lean toward the artist's learned taste from past sessions: ${likes.join(', ')}.`;
}
