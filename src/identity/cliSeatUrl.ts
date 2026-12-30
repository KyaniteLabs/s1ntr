export function canonicalCliSeatUrl(baseUrl: string): string {
  return baseUrl.replace(
    /^(cli:\/\/(?:codex|agy|command-code|claude))(?:\/(?:low|medium|high|xhigh|max))?(?:\/chat\/completions)?$/, '$1');
}
export const HERMES_REASONING_LEVELS = ['medium', 'high', 'xhigh'] as const;
export interface HermesSeat { provider: string; reasoning: (typeof HERMES_REASONING_LEVELS)[number]; }
export function parseHermesSeat(baseUrl: string): HermesSeat | null {
  const m = /^cli:\/\/hermes\/([a-z0-9-]+)\/([a-z]+)(?:\/chat\/completions)?\/?$/.exec(baseUrl);
  if (!m) return null;
  const reasoning = m[2] as HermesSeat['reasoning'];
  if (!HERMES_REASONING_LEVELS.includes(reasoning)) return null;
  return { provider: m[1], reasoning };
}
export function isAgyGeminiModel(model: string | undefined): boolean {
  return typeof model === 'string' && /^gemini-[a-z0-9]+(?:[.-][a-z0-9]+)*$/.test(model);
}
