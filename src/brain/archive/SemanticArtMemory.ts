import { ArtKnowledgeGraph, Concept } from '../ArtKnowledgeGraph.js';
import { EpisodicMemory, GenerationSession } from './EpisodicMemory.js';
export type Domain = 'p5' | 'shader' | 'three' | 'music' | 'hydra' | 'strudel';
export interface Artwork { id: string; code: string; domain: Domain; timestamp: Date; score?: number; concepts: string[]; mood?: string; }
export interface CreativeContext { domain: Domain; intent: string; mood: string; concepts: string[]; }
export interface Inspiration { type: 'past-work' | 'style-reference' | 'technique-suggestion'; title: string; description: string; relevance: number; }
export interface Technique { name: string; domain: Domain; description: string; keywords: string[]; }
export class SemanticArtMemory {
  knowledgeGraph: ArtKnowledgeGraph;
  episodicMemory: EpisodicMemory;
  private artworkCache: Map<string, Artwork>;
  constructor() {
    this.knowledgeGraph = new ArtKnowledgeGraph();
    this.episodicMemory = new EpisodicMemory();
    this.artworkCache = new Map();
    this.knowledgeGraph.loadSeedData();
  }
  getArtworksByConcept(concept: string): Artwork[] {
    const matchingArtworks: Artwork[] = [];
    const conceptLower = concept.toLowerCase();
    const graphConcept = this.knowledgeGraph.getConcept(concept);
    const relatedConcepts = graphConcept ? this.knowledgeGraph.findRelated(graphConcept.id, 2) : [];
    const conceptNames = new Set<string>([conceptLower]);
    conceptNames.add(concept);
    if (graphConcept) { conceptNames.add(graphConcept.name.toLowerCase()); }
    for (const related of relatedConcepts) { conceptNames.add(related.name.toLowerCase()); }
    for (const artwork of this.artworkCache.values()) {
      for (const artworkConcept of artwork.concepts) {
        if (conceptNames.has(artworkConcept.toLowerCase())) {
          matchingArtworks.push(artwork);
          break;
        }
      }
    }
    return matchingArtworks;
  }
  getArtworksByMood(mood: string): Artwork[] {
    const moodLower = mood.toLowerCase();
    const matchingArtworks: Artwork[] = [];
    for (const artwork of this.artworkCache.values()) {
      if (artwork.mood && artwork.mood.toLowerCase() === moodLower) { matchingArtworks.push(artwork); }
    }
    return matchingArtworks;
  }
  suggestInspiration(context: CreativeContext): Inspiration[] {
    const inspirations: Inspiration[] = [];
    const pastArtworks = this.getRelevantArtworks(context);
    for (const artwork of pastArtworks) {
      inspirations.push({
        type: 'past-work',
        title: `Previous ${artwork.domain} artwork`,
        description: `Artwork from ${artwork.timestamp.toLocaleDateString()} using ${artwork.concepts.join(', ')}`,
        relevance: this.calculateRelevance(artwork, context)
      });
    }
    const styleConcepts = this.knowledgeGraph.query({ type: 'movement' });
    for (const style of styleConcepts) {
      if (this.isStyleRelevant(style, context)) {
        inspirations.push({
          type: 'style-reference',
          title: style.name,
          description: style.description || `${style.type} artistic approach`,
          relevance: this.calculateStyleRelevance(style, context)
        });
      }
    }
    const techniqueConcepts = this.knowledgeGraph.query({ type: 'technique' });
    for (const technique of techniqueConcepts) {
      if (this.isTechniqueRelevant(technique, context)) {
        const relevance = this.calculateTechniqueRelevance(technique, context);
        inspirations.push({
          type: 'technique-suggestion',
          title: technique.name,
          description: technique.metadata?.description as string || `Technique for creating ${technique.name.toLowerCase()} effects`,
          relevance
        });
      }
    }
    return inspirations .sort((a, b) => b.relevance - a.relevance) .slice(0, 10);
  }
  suggestTechnique(goal: string): Technique[] {
    const goalLower = goal.toLowerCase();
    const goalWords = goalLower.split(/\s+/).filter(w => w.length > 2);
    const techniques: Technique[] = [];
    const techniqueConcepts = this.knowledgeGraph.query({ type: 'technique' });
    for (const concept of techniqueConcepts) {
      const nameMatch = concept.name.toLowerCase().includes(goalLower) || goalLower.includes(concept.name.toLowerCase());
      const description = (concept.metadata?.description as string) || '';
      const descMatch = description.toLowerCase().includes(goalLower);
      const related = this.knowledgeGraph.findRelated(concept.id, 1);
      const relatedMatch = related.some(r => r.name.toLowerCase().includes(goalLower) || goalWords.some(word => r.name.toLowerCase().includes(word)));
      const wordMatch = goalWords.some(word => concept.name.toLowerCase().includes(word) || word.includes(concept.name.toLowerCase()));
      if (nameMatch || descMatch || relatedMatch || wordMatch) {
        const domain = this.inferDomainForTechnique(concept);
        techniques.push({
          name: concept.name,
          domain,
          description: description || `A technique for creating ${concept.name.toLowerCase()} effects`,
          keywords: [concept.name, ...related.map(r => r.name)]
        });
      }
    }
    return techniques;
  }
  rememberArtwork(
    artwork: Artwork, concepts: string[], reaction: string
  ): void {
    this.artworkCache.set(artwork.id, artwork);
    const session: GenerationSession = {
      id: artwork.id,
      prompt: reaction, // Use reaction as the prompt context
      code: artwork.code,
      domain: artwork.domain,
      score: artwork.score,
      timestamp: artwork.timestamp
    };
    this.episodicMemory.recordGeneration(session);
    if (reaction && artwork.score !== undefined) { this.episodicMemory.recordFeedback( artwork.id, artwork.score, reaction ); }
    for (const concept of concepts) {
      const graphConcept = this.knowledgeGraph.getConcept(concept);
      if (!graphConcept) { this.knowledgeGraph.addConcept(concept, 'technique'); }
    }
  }
  private getRelevantArtworks(context: CreativeContext): Artwork[] {
    const relevant: Artwork[] = [];
    for (const artwork of this.artworkCache.values()) {
      if (artwork.domain !== context.domain) { continue; }
      const hasMatchingConcept = artwork.concepts.some(ac => context.concepts.some(cc => cc.toLowerCase() === ac.toLowerCase() || ac.toLowerCase().includes(cc.toLowerCase())));
      const moodMatches = !context.mood || (artwork.mood && artwork.mood.toLowerCase() === context.mood.toLowerCase());
      if (hasMatchingConcept || moodMatches) { relevant.push(artwork); }
    }
    return relevant.sort((a, b) => (b.score || 0) - (a.score || 0));
  }
  private calculateRelevance(artwork: Artwork, context: CreativeContext): number {
    let relevance = 0;
    if (artwork.domain === context.domain) { relevance += 0.3; }
    const conceptOverlap = artwork.concepts.filter(ac => context.concepts.some(cc => cc.toLowerCase() === ac.toLowerCase() || ac.toLowerCase().includes(cc.toLowerCase()))).length;
    relevance += Math.min(conceptOverlap * 0.3, 0.6);
    if (artwork.mood && artwork.mood.toLowerCase() === context.mood.toLowerCase()) { relevance += 0.2; }
    if (artwork.score && artwork.score >= 8) { relevance += 0.1; }
    return Math.min(relevance, 1);
  }
  private isStyleRelevant(style: Concept, context: CreativeContext): boolean {
    const styleText = [style.name, ...(style.keywords || []), style.description || ''].join(' ').toLowerCase();
    const contextText = [...context.concepts, context.intent, context.mood].join(' ').toLowerCase();
    const contextWords = contextText.split(/\s+/).filter(w => w.length >= 4);
    for (const word of contextWords) {
      if (styleText.includes(word)) { return true; }
    }
    const related = this.knowledgeGraph.findRelated(style.id, 2);
    if (related.length > 0) {
      return related.some(r => context.concepts.some(cc => r.name.toLowerCase().includes(cc.toLowerCase())) || r.name.toLowerCase().includes(context.intent.toLowerCase()));
    }
    return false;
  }
  private calculateStyleRelevance(style: Concept, context: CreativeContext): number {
    const related = this.knowledgeGraph.findRelated(style.id, 2);
    let relevance = 0.3;
    const conceptMatches = related.filter(r => context.concepts.some(cc => r.name.toLowerCase().includes(cc.toLowerCase()))).length;
    relevance += Math.min(conceptMatches * 0.2, 0.4);
    const intentMatches = related.filter(r => r.name.toLowerCase().includes(context.intent.toLowerCase()) || context.intent.toLowerCase().includes(r.name.toLowerCase())).length;
    relevance += Math.min(intentMatches * 0.15, 0.3);
    return Math.min(relevance, 1);
  }
  private isTechniqueRelevant(technique: Concept, context: CreativeContext): boolean {
    const techniqueLower = technique.name.toLowerCase();
    const descriptionLower = (technique.description || '').toLowerCase();
    const keywords = (technique.keywords || []) as string[];
    const keywordsLower = keywords.map(k => k.toLowerCase());
    const matchesConcept = context.concepts.some(cc => {
      const ccLower = cc.toLowerCase();
      return techniqueLower.includes(ccLower) || ccLower.includes(techniqueLower) || descriptionLower.includes(ccLower) ||
             keywordsLower.some(k => k.includes(ccLower) || ccLower.includes(k));
    });
    const intentLower = context.intent.toLowerCase();
    const matchesIntent = techniqueLower.includes(intentLower) || intentLower.includes(techniqueLower) || descriptionLower.includes(intentLower) ||
                          keywordsLower.some(k => intentLower.includes(k) || k.includes(intentLower));
    const related = this.knowledgeGraph.findRelated(technique.id, 1);
    const relatedMatches = related.some(r => context.concepts.some(cc => r.name.toLowerCase().includes(cc.toLowerCase())));
    return matchesConcept || matchesIntent || relatedMatches;
  }
  private calculateTechniqueRelevance(technique: Concept, context: CreativeContext): number {
    let relevance = 0.3;
    const techniqueLower = technique.name.toLowerCase();
    const descriptionLower = (technique.description || '').toLowerCase();
    const keywords = (technique.keywords || []) as string[];
    const keywordsLower = keywords.map(k => k.toLowerCase());
    const conceptMatch = context.concepts.some(cc => {
      const ccLower = cc.toLowerCase();
      return techniqueLower.includes(ccLower) || ccLower.includes(techniqueLower) || descriptionLower.includes(ccLower) ||
             keywordsLower.some(k => k.includes(ccLower) || ccLower.includes(k));
    });
    if (conceptMatch) { relevance += 0.35; }
    const intentLower = context.intent.toLowerCase();
    const intentMatch = techniqueLower.includes(intentLower) || intentLower.includes(techniqueLower) || descriptionLower.includes(intentLower) ||
                        keywordsLower.some(k => intentLower.includes(k) || k.includes(intentLower));
    if (intentMatch) { relevance += 0.25; }
    const related = this.knowledgeGraph.findRelated(technique.id, 1);
    const relatedMatch = related.some(r => context.concepts.some(cc => r.name.toLowerCase().includes(cc.toLowerCase())));
    if (relatedMatch) { relevance += 0.1; }
    return Math.min(relevance, 1);
  }
  private inferDomainForTechnique(technique: Concept): Domain {
    const nameLower = technique.name.toLowerCase();
    const description = (technique.metadata?.description as string || '').toLowerCase();
    if (nameLower.includes('shader') || nameLower.includes('glsl') || nameLower.includes('raymarching') || nameLower.includes('fragment') ||
        description.includes('shader') || description.includes('glsl')) { return 'shader'; }
    if (nameLower.includes('3d') || nameLower.includes('three') || nameLower.includes('geometry') || nameLower.includes('mesh') ||
        description.includes('3d') || description.includes('three.js')) { return 'three'; }
    if (nameLower.includes('music') || nameLower.includes('audio') || nameLower.includes('sound') || nameLower.includes('melody') ||
        nameLower.includes('rhythm') || nameLower.includes('harmony') ||
        description.includes('music') || description.includes('audio')) { return 'music'; }
    if (nameLower.includes('hydra') || nameLower.includes('video synth') || description.includes('hydra')) { return 'hydra'; }
    if (nameLower.includes('strudel') || nameLower.includes('pattern') || description.includes('strudel')) { return 'strudel'; }
    return 'p5';
  }
}
