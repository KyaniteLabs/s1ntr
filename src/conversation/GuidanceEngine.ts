import { harnessMemory } from '../harness/HarnessMemory.js';
import { getLearnedTasteLikes } from '../harness/learnedTaste.js';
import type { GenerationContext, Suggestion } from './types.js';
import type { SemanticArtMemory } from '../brain/archive/SemanticArtMemory.js';
import type { CompostMill } from '../compost/CompostMill.js';
import { createCreativePreferenceSuggestion } from './CreativePreferenceGuide.js';
const MAX_ART_BRAIN_TECHNIQUES = 3;
interface ScoreHistory { scores: number[]; maxLength: number; }
export class GuidanceEngine {
  private scoreHistory: ScoreHistory = { scores: [], maxLength: 10 };
  private artBrain: SemanticArtMemory | undefined;
  private compostMill: CompostMill | undefined;
  private swarmOrchestrator: unknown | undefined;
  currentIteration = 0;
  recentScores: number[] = [];
  constructor(artBrain?: SemanticArtMemory, compostMill?: CompostMill, swarmOrchestrator?: unknown) {
    this.artBrain = artBrain;
    this.compostMill = compostMill;
    this.swarmOrchestrator = swarmOrchestrator;
    void this.swarmOrchestrator;
  }
  // eslint-disable-next-line @typescript-eslint/require-await
  async generateSuggestions(context: GenerationContext): Promise<Suggestion[]> { return this.suggestNextAction(context); }
  suggestNextAction(context: GenerationContext): Suggestion[] {
    if (!context) return [];
    const suggestions: Suggestion[] = [];
    if (this.recentScores.length > 0) {
      this.scoreHistory.scores = [...this.recentScores];
      while (this.scoreHistory.scores.length > this.scoreHistory.maxLength) { this.scoreHistory.scores.shift(); }
    }
    const iteration = this.currentIteration || context.iteration || 0;
    const ctx = { ...context, iteration };
    if (this.shouldSuggestSwarm(ctx, iteration)) {
      suggestions.push(this.createSwarmSuggestion(ctx));
    }
    const compostSuggestion = this.createCompostSuggestion(ctx);
    if (compostSuggestion) suggestions.push(compostSuggestion);
    if (this.shouldSuggestTechnique()) {
      suggestions.push(this.createTechniqueSuggestion(ctx));
    }
    if (this.shouldSuggestEvolution()) {
      suggestions.push(this.createEvolutionSuggestion(ctx));
    }
    const archiveSuggestion = this.createArchiveSuggestion();
    if (archiveSuggestion) suggestions.push(archiveSuggestion);
    const sessionTasteSuggestion = this.createSessionTasteSuggestion();
    if (sessionTasteSuggestion) suggestions.push(sessionTasteSuggestion);
    const creativePreferenceSuggestion = createCreativePreferenceSuggestion(ctx);
    if (creativePreferenceSuggestion) suggestions.push(creativePreferenceSuggestion);
    return this.sortByPriority(suggestions);
  }
  shouldSuggestSwarm(context: GenerationContext, iteration: number): boolean {
    if (context.techniques && context.techniques.length > 0) return false;
    if (iteration > 5) return false;
    return true;
  }
  async shouldSuggestCompost(): Promise<boolean> {
    if (!this.compostMill) return false;
    const count = await this.compostMill.getSeedCount();
    return count > 5;
  }
  shouldSuggestTechnique(): boolean {
    if (this.currentIteration < 3) return false;
    return this.isTrendingDown() || this.isPlateauing(this.recentScores);
  }
  shouldSuggestEvolution(): boolean { return this.isPlateauing(this.recentScores); }
  getRecentScoreTrend(): number[] { return [...this.recentScores]; }
  isPlateauing(scores: number[]): boolean {
    if (scores.length < 2) return false;
    const avg = scores.reduce((a, b) => a + b, 0) / scores.length;
    const variance = scores.reduce((sum, s) => sum + Math.pow(s - avg, 2), 0) / scores.length;
    return variance < 0.001;
  }
  updateIteration(iteration: number, score: number): void {
    this.currentIteration = iteration;
    this.recentScores.push(score);
    if (this.recentScores.length > 10) { this.recentScores.shift(); }
    this.scoreHistory.scores.push(score);
    if (this.scoreHistory.scores.length > this.scoreHistory.maxLength) { this.scoreHistory.scores.shift(); }
  }
  // eslint-disable-next-line @typescript-eslint/require-await
  async getSwarmSuggestions(context: GenerationContext): Promise<Suggestion[]> {
    if (this.shouldSuggestSwarm(context, this.currentIteration || context.iteration || 1)) {
      return [this.createSwarmSuggestion(context)];
    }
    return [];
  }
  getEvolutionSuggestions(context: GenerationContext): Suggestion[] {
    if (this.shouldSuggestEvolution()) {
      return [this.createEvolutionSuggestion(context)];
    }
    return [];
  }
  private createSwarmSuggestion(context: GenerationContext): Suggestion {
    return {
      type: 'swarm',
      title: 'Try a new artistic approach',
      description: 'Multiple perspectives might help break through this creative block.',
      priority: 'high',
      // eslint-disable-next-line @typescript-eslint/require-await
      action: async () => {
        const description = `Explore a divergent ${context.domain} composition angle for "${context.prompt}" instead of refining the previous layout.`;
        harnessMemory.recordAdaptation({
          patternName: 'guidance:swarm-divergence',
          patternSeverity: 'low',
          fixType: 'prompt',
          description,
          success: true,
        });
        return { applied: 'swarm-divergence', domain: context.domain, description };
      },
    };
  }
  private createTechniqueSuggestion(context: GenerationContext): Suggestion {
    const techniques = this.getSuggestedTechniques(context.domain, context.prompt);
    return {
      type: 'technique',
      title: 'Try a new technique',
      description: `Consider: ${techniques.join(', ')}`,
      priority: 'high',
      // eslint-disable-next-line @typescript-eslint/require-await
      action: async () => {
        const description = `Introduce ${techniques.join(', ')} into the next ${context.domain} pass to break stagnation.`;
        harnessMemory.recordAdaptation({
          patternName: 'guidance:technique-shift',
          patternSeverity: 'low',
          fixType: 'prompt',
          description,
          success: true,
        });
        return { applied: 'technique-shift', techniques, description };
      },
    };
  }
  private createEvolutionSuggestion(context: GenerationContext): Suggestion {
    return {
      type: 'parameter',
      title: 'Enable evolutionary diversity',
      description: 'MAP-Elites can explore the space of possibilities and find unexpected gems.',
      priority: 'medium',
      // eslint-disable-next-line @typescript-eslint/require-await
      action: async () => {
        const description = `Increase structural novelty and behavioral diversity for ${context.domain} (MAP-Elites exploration mode).`;
        harnessMemory.recordAdaptation({
          patternName: 'guidance:evolution-diversity',
          patternSeverity: 'low',
          fixType: 'prompt',
          description,
          success: true,
        });
        return { applied: 'evolution-diversity', domain: context.domain, description };
      },
    };
  }
  private isTrendingDown(): boolean {
    const scores = this.scoreHistory.scores;
    if (scores.length < 3) return false;
    const mid = Math.floor(scores.length / 2);
    const firstHalf = scores.slice(0, mid);
    const secondHalf = scores.slice(mid);
    const firstAvg = firstHalf.reduce((a, b) => a + b, 0) / firstHalf.length;
    const secondAvg = secondHalf.reduce((a, b) => a + b, 0) / secondHalf.length;
    return secondAvg < firstAvg * 0.9;
  }
  private createCompostSuggestion(context: GenerationContext): Suggestion | null {
    if (!this.compostMill) return null;
    const mill = this.compostMill;
    return {
      type: 'compost',
      title: 'Use compost inspiration',
      description: 'Past work in the compost heap might spark new ideas.',
      priority: 'medium',
      action: async () => {
        const seeds = typeof mill.getTopSeeds === 'function' ? await mill.getTopSeeds(3) : [];
        const motifs = seeds.map(s => s.content.slice(0, 80)).filter(Boolean);
        const description = motifs.length > 0
          ? `Recombine compost seed motifs for ${context.domain}: ${motifs.join(' | ')}.`
          : `Draw unexpected motifs from the ${context.domain} compost archive to break repetition.`;
        harnessMemory.recordAdaptation({
          patternName: 'guidance:compost-inspiration',
          patternSeverity: 'low',
          fixType: 'prompt',
          description,
          success: true,
        });
        return { applied: 'compost-inspiration', seedCount: seeds.length, description };
      },
    };
  }
  private createArchiveSuggestion(): Suggestion | null {
    const recentEpisodes = harnessMemory.getRecentEpisodes(50);
    const generationEpisodes = recentEpisodes.filter(ep => ep.type === 'generation' && ep.score !== undefined);
    if (generationEpisodes.length === 0) { return null; }
    const highQualityCount = generationEpisodes .filter(ep => (ep.score || 0) >= 0.8).length;
    if (highQualityCount < 3) { return null; }
    return {
      type: 'archive',
      title: 'Use archive learning',
      description: `I have ${highQualityCount} high-quality examples. Archive learning can use them for few-shot improvement.`,
      priority: 'medium',
      // eslint-disable-next-line @typescript-eslint/require-await
      action: async () => {
        harnessMemory.recordAdaptation({
          patternName: 'guidance:archive-learning',
          patternSeverity: 'low',
          fixType: 'prompt',
          description: `Lean on the ${highQualityCount} highest-quality archived examples as few-shot references; match their structure and aesthetic strengths.`,
          success: true,
        });
      },
    };
  }
  private createSessionTasteSuggestion(): Suggestion | null {
    const likes = getLearnedTasteLikes(5);
    if (likes.length === 0) { return null; }
    return {
      type: 'archive',
      title: 'Apply learned taste',
      description: `From past sessions you've favored: ${likes.join(', ')}. I'll lean toward these.`,
      priority: 'medium',
      // eslint-disable-next-line @typescript-eslint/require-await
      action: async () => {
        harnessMemory.recordAdaptation({
          patternName: 'guidance:session-taste',
          patternSeverity: 'low',
          fixType: 'prompt',
          description: `Bias toward the user's learned preferences from past sessions: ${likes.join(', ')}.`,
          success: true,
        });
      },
    };
  }
  private sortByPriority(suggestions: Suggestion[]): Suggestion[] {
    const priorityOrder = { high: 0, medium: 1, low: 2 };
    return suggestions.sort((a, b) => { return priorityOrder[a.priority] - priorityOrder[b.priority]; });
  }
  // eslint-disable-next-line @typescript-eslint/require-await
  async getCompostSuggestions(context: GenerationContext): Promise<Suggestion[]> {
    const suggestion = this.createCompostSuggestion(context);
    return suggestion ? [suggestion] : [];
  }
  private getSuggestedTechniques(domain: string, prompt?: string): string[] {
    const fromArtBrain = this.getArtBrainTechniques(domain, prompt);
    if (fromArtBrain.length > 0) { return fromArtBrain; }
    const domainTechniques: Record<string, string[]> = { p5: ['Particle systems', 'Flow fields', 'Noise-based generation'], shader: ['Raymarching', 'Domain warping', 'Fractals'], three: ['Procedural geometry', 'Custom shaders', 'Post-processing'], music: ['Algorithmic composition', 'Granular synthesis', 'Markov chains'], hydra: ['Feedback loops', 'Source modulation', 'Audio reactivity'], strudel: ['Pattern sequencing', 'Temporal manipulation', 'Rhythmic variation'], };
    return domainTechniques[domain] || ['Procedural generation', 'Algorithmic art'];
  }
  private getArtBrainTechniques(domain: string, prompt?: string): string[] {
    if (!this.artBrain || !prompt) return [];
    const matches = this.artBrain.suggestTechnique(prompt);
    if (matches.length === 0) return [];
    const domainMatches = matches.filter(t => t.domain === domain);
    const chosen = (domainMatches.length > 0 ? domainMatches : matches).slice(0, MAX_ART_BRAIN_TECHNIQUES,);
    return chosen.map(t => t.name);
  }
}
