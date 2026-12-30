import fs from 'fs/promises';
import { writeValidatedJson } from '../../utils/safeJsonStore.js';
import { canonicalStorePath } from '../../utils/fileLock.js';
export interface Episode { id: string; timestamp: Date; type: 'conversation' | 'generation' | 'feedback'; content: unknown; }
export interface ConversationMessage { role: 'user' | 'assistant' | 'system'; content: string; }
export interface Conversation { id: string; sessionId: string; messages: ConversationMessage[]; createdAt: Date; updatedAt: Date; }
export interface GenerationSession { id: string; prompt: string; code: string; domain: string; score?: number; timestamp: Date; }
export interface UserPreferences { preferredMoods: string[]; preferredTechniques: string[]; preferredDomains: Map<string, number>; }
function parseEpisodicMemoryPayload(raw: unknown): {
  episodes: Episode[];
  conversations: Map<string, Conversation>;
  generations: Map<string, GenerationSession>;
} {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) throw new SyntaxError('episodic memory root must be a JSON object');
  const data = raw as { episodes?: unknown; conversations?: unknown; generations?: unknown };
  if (!Array.isArray(data.episodes) || !Array.isArray(data.conversations) || !Array.isArray(data.generations)) {
    throw new SyntaxError('episodic memory missing episodes/conversations/generations arrays');
  }
  const byId = new Map<string, Episode>();
  for (const item of data.episodes) {
    if (!item || typeof item !== 'object' || Array.isArray(item)) throw new SyntaxError('invalid episode entry');
    const ep = item as Record<string, unknown>;
    if (typeof ep.id !== 'string' || (ep.type !== 'conversation' && ep.type !== 'generation' && ep.type !== 'feedback') || typeof ep.timestamp !== 'string') {
      throw new SyntaxError('invalid episode fields');
    }
    const ts = new Date(ep.timestamp);
    if (!Number.isFinite(ts.getTime())) throw new SyntaxError('invalid episode timestamp');
    if (ep.type === 'feedback') {
      if (!ep.content || typeof ep.content !== 'object' || Array.isArray(ep.content)) {
        throw new SyntaxError('invalid feedback episode content');
      }
      const fb = ep.content as Record<string, unknown>;
      if (typeof fb.rating !== 'number' || !Number.isFinite(fb.rating) || typeof fb.comment !== 'string') {
        throw new SyntaxError('invalid feedback episode fields');
      }
    } else if (ep.type === 'generation') {
      if (!ep.content || typeof ep.content !== 'object' || Array.isArray(ep.content)) {
        throw new SyntaxError('invalid generation episode content');
      }
      const gen = ep.content as Record<string, unknown>;
      if (typeof gen.domain !== 'string' || (gen.score !== undefined && (typeof gen.score !== 'number' || !Number.isFinite(gen.score)))) {
        throw new SyntaxError('invalid generation episode fields');
      }
    } else if (!ep.content || typeof ep.content !== 'object' || Array.isArray(ep.content)) {
      throw new SyntaxError('invalid conversation episode content');
    }
    const restored: Episode = { ...(ep as unknown as Episode), timestamp: ts };
    const prior = byId.get(restored.id);
    if (!prior || restored.timestamp.getTime() >= prior.timestamp.getTime()) byId.set(restored.id, restored);
  }
  const conversations = new Map<string, Conversation>();
  for (const entry of data.conversations) {
    if (!Array.isArray(entry) || entry.length !== 2 || typeof entry[0] !== 'string' || !entry[1] || typeof entry[1] !== 'object' || Array.isArray(entry[1])) {
      throw new SyntaxError('invalid conversation entry');
    }
    const conv = entry[1] as Record<string, unknown>;
    if (typeof conv.createdAt !== 'string' || typeof conv.updatedAt !== 'string') throw new SyntaxError('invalid conversation timestamps');
    const createdAt = new Date(conv.createdAt);
    const updatedAt = new Date(conv.updatedAt);
    if (!Number.isFinite(createdAt.getTime()) || !Number.isFinite(updatedAt.getTime())) throw new SyntaxError('invalid conversation dates');
    conversations.set(entry[0], { ...(conv as unknown as Conversation), createdAt, updatedAt });
  }
  const generations = new Map<string, GenerationSession>();
  for (const entry of data.generations) {
    if (!Array.isArray(entry) || entry.length !== 2 || typeof entry[0] !== 'string' || !entry[1] || typeof entry[1] !== 'object' || Array.isArray(entry[1])) {
      throw new SyntaxError('invalid generation entry');
    }
    const gen = entry[1] as Record<string, unknown>;
    if (typeof gen.timestamp !== 'string') throw new SyntaxError('invalid generation timestamp');
    const ts = new Date(gen.timestamp);
    if (!Number.isFinite(ts.getTime())) throw new SyntaxError('invalid generation date');
    generations.set(entry[0], { ...(gen as unknown as GenerationSession), timestamp: ts });
  }
  return { episodes: [...byId.values()], conversations, generations };
}
export class EpisodicMemory {
  private episodes: Episode[];
  private conversations: Map<string, Conversation>;
  private generations: Map<string, GenerationSession>;
  constructor() {
    this.episodes = [];
    this.conversations = new Map();
    this.generations = new Map();
  }
  recordConversation(conv: Conversation): void {
    this.conversations.set(conv.id, conv);
    const episode: Episode = {
      id: `episode-conv-${conv.id}`,
      timestamp: conv.updatedAt,
      type: 'conversation',
      content: conv
    };
    this.upsertEpisode(episode);
  }
  recordGeneration(session: GenerationSession): void {
    this.generations.set(session.id, session);
    const episode: Episode = {
      id: `episode-gen-${session.id}`,
      timestamp: session.timestamp,
      type: 'generation',
      content: session
    };
    this.upsertEpisode(episode);
  }
  recordFeedback(artworkId: string, rating: number, comment: string): void {
    const episode: Episode = {
      id: `episode-feedback-${Date.now()}-${Math.random().toString(36).substr(2, 9)}`,
      timestamp: new Date(),
      type: 'feedback',
      content: { artworkId, rating, comment }
    };
    this.episodes.push(episode);
    this.sortEpisodes();
  }
  recallRecent(limit: number = 10): Episode[] { return this.episodes.slice(0, limit); }
  recallByTag(tag: string): Episode[] {
    const tagPattern = new RegExp(`#${tag}`, 'i');
    return this.episodes.filter(episode => { const content = this.extractTextContent(episode.content); return tagPattern.test(content); });
  }
  recallByMood(mood: string): Episode[] {
    const moodPattern = new RegExp(`#${mood}`, 'i');
    return this.episodes.filter(episode => { const content = this.extractTextContent(episode.content); return moodPattern.test(content); });
  }
  searchSimilar(query: string): Episode[] {
    const lowerQuery = query.toLowerCase();
    return this.episodes.filter(episode => { const content = this.extractTextContent(episode.content).toLowerCase(); return content.includes(lowerQuery); });
  }
  getPreferences(): UserPreferences {
    const preferences: UserPreferences = { preferredMoods: [], preferredTechniques: [], preferredDomains: new Map() };
    const feedbackEpisodes = this.episodes.filter(e => e.type === 'feedback');
    for (const episode of feedbackEpisodes) {
      if (!episode.content || typeof episode.content !== 'object' || Array.isArray(episode.content)) continue;
      const feedback = episode.content as { artworkId?: unknown; rating?: unknown; comment?: unknown };
      if (typeof feedback.rating !== 'number' || !Number.isFinite(feedback.rating) || typeof feedback.comment !== 'string') continue;
      if (feedback.rating >= 7) {
        const hashtags = this.extractHashtags(feedback.comment);
        for (const tag of hashtags) {
          const moodKeywords = ['mood', 'atmosphere', 'feeling', 'vibe', 'dreamy', 'surreal', 'melancholy', 'happy', 'calm', 'energetic'];
          if (moodKeywords.some(keyword => tag.toLowerCase().includes(keyword))) {
            if (!preferences.preferredMoods.includes(tag)) { preferences.preferredMoods.push(tag); }
          }
          const techniqueKeywords = ['technique', 'style', 'brushwork', 'watercolor', 'impasto', 'minimalist', 'abstract', 'geometric'];
          if (techniqueKeywords.some(keyword => tag.toLowerCase().includes(keyword))) {
            if (!preferences.preferredTechniques.includes(tag)) { preferences.preferredTechniques.push(tag); }
          }
        }
      }
    }
    const domainScores = new Map<string, number[]>();
    for (const episode of this.episodes) {
      if (episode.type === 'generation') {
        if (!episode.content || typeof episode.content !== 'object' || Array.isArray(episode.content)) continue;
        const gen = episode.content as Partial<GenerationSession>;
        if (typeof gen.domain === 'string' && typeof gen.score === 'number' && Number.isFinite(gen.score)) {
          if (!domainScores.has(gen.domain)) { domainScores.set(gen.domain, []); }
          domainScores.get(gen.domain)!.push(gen.score);
        }
      }
    }
    for (const [domain, scores] of domainScores.entries()) {
      const avgScore = scores.reduce((sum, score) => sum + score, 0) / scores.length;
      preferences.preferredDomains.set(domain, avgScore);
    }
    return preferences;
  }
  async save(filePath: string): Promise<void> {
    const data = {
      episodes: this.episodes.map(episode => ({ ...episode, timestamp: episode.timestamp.toISOString() })),
      conversations: Array.from(this.conversations.entries()).map(([id, conv]) => [id, { ...conv, createdAt: conv.createdAt.toISOString(), updatedAt: conv.updatedAt.toISOString() }]),
      generations: Array.from(this.generations.entries()).map(([id, gen]) => [id, { ...gen, timestamp: gen.timestamp.toISOString() }])
    };
    await writeValidatedJson(filePath, data, parseEpisodicMemoryPayload, { indent: 2 });
  }
  async load(filePath: string): Promise<void> {
    const targetPath = canonicalStorePath(filePath);
    const content = await fs.readFile(targetPath, 'utf-8');
    const parsed = JSON.parse(content) as unknown;
    const validated = parseEpisodicMemoryPayload(parsed);
    this.episodes = validated.episodes;
    this.conversations = validated.conversations;
    this.generations = validated.generations;
    this.sortEpisodes();
  }
  private extractTextContent(content: unknown): string {
    if (typeof content === 'string') { return content; }
    if (typeof content === 'object' && content !== null) {
      const obj = content as Record<string, unknown>;
      const texts: string[] = [];
      for (const value of Object.values(obj)) {
        if (typeof value === 'string') { texts.push(value); } else if (Array.isArray(value)) {
          for (const item of value) {
            if (typeof item === 'string') { texts.push(item); } else if (typeof item === 'object' && item !== null) { texts.push(this.extractTextContent(item)); }
          }
        }
      }
      return texts.join(' ');
    }
    return '';
  }
  private extractHashtags(text: string): string[] {
    const hashtagRegex = /#(\w+)/g;
    const matches = text.match(hashtagRegex);
    return matches ? matches.map(tag => tag.substring(1)) : [];
  }
  private upsertEpisode(episode: Episode): void {
    const existing = this.episodes.findIndex(e => e.id === episode.id);
    if (existing >= 0) { this.episodes[existing] = episode; } else { this.episodes.push(episode); }
    this.sortEpisodes();
  }
  private sortEpisodes(): void { this.episodes.sort((a, b) => b.timestamp.getTime() - a.timestamp.getTime()); }
}
