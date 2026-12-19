import { harnessMemory } from './HarnessMemory.js';

/**
 * StudioReflection marks an entire feedback episode with `dislike`. Read that
 * marker before dropping metadata so both Studio and chat keep the polarity.
 */
function getLearnedTaste(limit: number, include: (tag: string) => boolean = () => true): { likes: string[]; dislikes: string[] } {
  try {
    const likes = new Set<string>();
    const dislikes = new Set<string>();
    for (const { type, tags } of harnessMemory.getRecentEpisodes(50)) {
      if (type !== 'feedback' || !tags?.includes('session-taste')) continue;
      const traits = tags.includes('dislike') ? dislikes : likes;
      for (const tag of tags) {
        if (tag === 'session-taste' || tag === 'studio-reflection' || tag === 'dislike') continue;
        if (include(tag)) traits.add(tag);
      }
    }

    // Never recommend a rejected trait, even if another episode favored it.
    for (const tag of dislikes) likes.delete(tag);
    const cap = Math.max(0, limit);
    return { likes: [...likes].slice(0, cap), dislikes: [...dislikes].slice(0, cap) };
  } catch {
    return { likes: [], dislikes: [] };
  }
}

export function getLearnedTasteLikes(limit = 5): string[] {
  return getLearnedTaste(limit).likes;
}

/** A single prompt line for past preferences, or '' when none are available. */
export function buildLearnedTasteLine(limit = 5, include?: (tag: string) => boolean): string {
  const { likes, dislikes } = getLearnedTaste(limit, include);
  return [
    likes.length ? `Lean toward the artist's learned taste from past sessions: ${likes.join(', ')}.` : '',
    dislikes.length ? `Avoid ${dislikes.join(', ')}.` : '',
  ].filter(Boolean).join(' ');
}
