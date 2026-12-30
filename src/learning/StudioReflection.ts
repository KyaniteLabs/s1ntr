import type { SinterFS } from '../fs/SinterFS.js';
import { SessionGraph, type SessionTurnRecord } from '../agent/SessionGraph.js';
import { harnessMemory } from '../harness/HarnessMemory.js';
import { Logger } from '../utils/Logger.js';
export interface ReflectionLLM { generate(system: string, user: string, signal?: AbortSignal): Promise<{ code?: string }>; }
export interface SessionTasteSignal { sessionId: string; likes: string[]; dislikes: string[]; intentSummary: string; satisfaction: number; }
const REFLECT_TIMEOUT_MS = 120_000;
const SYSTEM_PROMPT = 'You distill a creative chat session into the user\'s revealed taste. Output JSON only.';
function buildPrompt(turns: SessionTurnRecord[]): string {
  const transcript = turns
    .map((t, i) =>
      `Turn ${i + 1}:\n  user: ${t.input}\n  assistant: ${t.response}\n` +
      `  produced_artifact: ${(t.artifactRefs?.length ?? 0) > 0 ? 'yes' : 'no'}`,
    )
    .join('\n\n');
  return (
    `From this creative session, infer the user's revealed taste. Weigh outputs the user kept or ` +
    `celebrated as LIKES; outputs they revised away from or rejected as DISLIKES.\n\n` +
    `${transcript}\n\n` +
    `Output exactly this JSON shape:\n` +
    `{"likes":["..."],"dislikes":["..."],"intentSummary":"...","satisfaction":0.0}`
  );
}
export async function reflectOnSessionTurns(
  sessionId: string, turns: SessionTurnRecord[], llm: ReflectionLLM,
): Promise<SessionTasteSignal | null> {
  if (turns.length === 0) return null;
  let response: { code?: string };
  try {
    response = await llm.generate(SYSTEM_PROMPT, buildPrompt(turns), AbortSignal.timeout(REFLECT_TIMEOUT_MS));
  } catch (err) {
    Logger.debug('StudioReflection', `reflection LLM failed for ${sessionId}: ${(err as Error)?.message ?? err}`);
    return null;
  }
  const text = response?.code;
  if (!text) return null;
  const match = text.match(/\{[\s\S]*\}/);
  if (!match) return null;
  let parsed: Record<string, unknown>;
  try {
    parsed = JSON.parse(match[0]);
  } catch { return null; }
  return {
    sessionId,
    likes: Array.isArray(parsed.likes) ? parsed.likes.map(String) : [],
    dislikes: Array.isArray(parsed.dislikes) ? parsed.dislikes.map(String) : [],
    intentSummary: typeof parsed.intentSummary === 'string' ? parsed.intentSummary : '',
    satisfaction:
      typeof parsed.satisfaction === 'number' ? Math.max(0, Math.min(1, parsed.satisfaction)) : 0.5,
  };
}
export function recordTasteSignal(signal: SessionTasteSignal): void {
  const prompt = `Studio session ${signal.sessionId} taste reflection`;
  const recorded = harnessMemory.getEpisodesByDomain('session-taste');
  if (recorded.some(episode => episode.type === 'feedback' && episode.prompt === prompt)) return;
  harnessMemory.recordEpisode({
    type: 'feedback',
    domain: 'session-taste',
    prompt,
    comment: signal.intentSummary,
    score: signal.satisfaction,
    tags: ['session-taste', 'studio-reflection', ...signal.likes.slice(0, 3)],
  });
  if (signal.dislikes.length > 0) {
    harnessMemory.recordEpisode({
      type: 'feedback',
      domain: 'session-taste',
      prompt: `Studio session ${signal.sessionId} taste reflection (dislikes)`,
      comment: signal.intentSummary,
      score: 0,
      tags: ['session-taste', 'studio-reflection', 'dislike', ...signal.dislikes.slice(0, 3)],
    });
  }
}
export interface ReflectSessionsResult { reflected: number; skipped: number; failed: number; errors: string[]; signals: SessionTasteSignal[]; }
export async function reflectUnreflectedSessions(
  fs: SinterFS, llm: ReflectionLLM, opts: { limit?: number } = {},
): Promise<ReflectSessionsResult> {
  await harnessMemory.initialize();
  const limit = opts.limit ?? 10;
  const sessionIds = [
    ...new Set(
      fs .listManifests('session')
        .map((name) => /^session\/([^/]+)\/manifest$/.exec(name)?.[1])
        .filter((id): id is string => !!id),
    ),
  ];
  let reflected = 0;
  let skipped = 0;
  let failed = 0;
  const errors: string[] = [];
  const signals: SessionTasteSignal[] = [];
  let transportError: unknown = null;
  const tracked: ReflectionLLM = { generate: (system, user, signal) => llm.generate(system, user, signal) .catch((err: unknown) => { transportError = err; throw err; }), };
  for (const id of sessionIds) {
    if (reflected >= limit) break;
    if (fs.readManifest(`session/${id}/reflected`)) {
      skipped++;
      continue;
    }
    const graph = SessionGraph.load(fs, id);
    transportError = null;
    const signal = graph ? await reflectOnSessionTurns(id, graph.getTurns(), tracked) : null;
    if (signal) {
      recordTasteSignal(signal);
      const saved = await harnessMemory.save();
      if (saved.isErr()) {
        failed++;
        errors.push(`${id}: memory save failed: ${saved.error.message}`);
        continue;
      }
      signals.push(signal);
      reflected++;
    } else if (transportError !== null) {
      failed++;
      errors.push(`${id}: ${(transportError as Error)?.message ?? String(transportError)}`);
      continue;
    } else { skipped++; }
    fs.writeManifest(`session/${id}/reflected`, { reflectedAt: new Date().toISOString() });
  }
  return { reflected, skipped, failed, errors, signals };
}
