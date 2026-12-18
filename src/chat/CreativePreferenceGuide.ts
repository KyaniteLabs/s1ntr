import {
  buildCreativePromptHints,
  collectCreativeQuestions,
  inferCreativePreferences,
  type CreativeVocabularyDomain,
  type DomainPreferenceMap,
} from '../creative-vocabulary/index.js';
import type { Domain, GenerationContext, Suggestion } from './types.js';

const stillness = /\b(still|static|motionless|stationary|(?:no|without) (?:motion|animation|movement)|do not animate)\b/i;
export const motionCue = /\b(dance|dancing|move|moving|movement|rotate|spinning|pulse|breath|breathes|breathing|flow|grow|morph|animate|animated|animation|motion|kinetic|still|static|motionless|stationary|looping)\b/i;
export const densityCue = /\b(sparse|minimal|minimalist|dense|busy|crowded|density)\b/i;
export const paletteCue = /\b(red|orange|yellow|green|blue|purple|violet|pink|white|black|gold|silver|cyan|magenta|monochrome|neon|pastel|palette)\b/i;

/** Current choices take precedence over past feedback on the same subject. */
export function relevantTaste(request: string): (trait: string) => boolean {
  const choices = [motionCue, densityCue, paletteCue].filter(cue => cue.test(request));
  // Match whole phrases so "feathered" cannot cancel a preference about "red".
  const words = (text: string) => ` ${text.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ').trim()} `;
  const current = words(request);
  return trait => !current.includes(words(trait)) && !choices.some(cue => cue.test(trait));
}

const DOMAIN_TO_VOCABULARY: Record<string, CreativeVocabularyDomain[]> = {
  p5: ['color', 'motion'],
  glsl: ['color', 'motion'],
  webgl: ['color', 'motion'],
  shader: ['color', 'motion'],
  three: ['color', 'motion'],
  hydra: ['color', 'motion'],
  tone: ['music'],
  music: ['music'],
  strudel: ['music'],
  revideo: ['motion', 'cinematic', 'creative-writing'],
  hyperframes: ['motion', 'cinematic', 'creative-writing'],
  kinetic: ['creative-writing', 'motion', 'color'],
};

export interface CreativePreferencePromptInput {
  domain: Domain | string;
  prompt: string;
  answers?: Record<string, unknown>;
}

export function getCreativeVocabularyDomainsForRuntimeDomain(domain: Domain | string): CreativeVocabularyDomain[] {
  return [...(DOMAIN_TO_VOCABULARY[domain] ?? ['color', 'motion'])];
}

export function buildCreativePreferencePromptHints(input: CreativePreferencePromptInput): string[] {
  const domains = getCreativeVocabularyDomainsForRuntimeDomain(input.domain);
  const conversationText = [
    input.prompt,
    ...Object.values(input.answers ?? {}).map(value => Array.isArray(value) ? value.join(' ') : String(value ?? '')),
  ].filter(Boolean).join('\n');
  const inferred = inferCreativePreferences(conversationText);
  const scoped: DomainPreferenceMap = {};

  for (const domain of domains) {
    if (domain === 'motion' && stillness.test(conversationText)) continue;
    scoped[domain] = inferred[domain] ?? {};
  }

  return buildCreativePromptHints(scoped);
}

export function createCreativePreferenceSuggestion(context: GenerationContext): Suggestion | null {
  if (!context?.prompt || !context.domain) return null;

  const domains = getCreativeVocabularyDomainsForRuntimeDomain(context.domain);
  const questionLines = domains.flatMap(domain =>
    collectCreativeQuestions({ domain, prompt: context.prompt }).slice(0, 1)
      .map(question => `- ${question.question}`),
  );

  if (questionLines.length === 0) return null;

  return {
    type: 'parameter',
    title: 'Optional creative preferences',
    description: [
      `If you want to steer the ${domains.join('/')} language, consider:`,
      ...questionLines.slice(0, 2),
    ].join('\n'),
    priority: 'low',
    action: async () => {},
  };
}
