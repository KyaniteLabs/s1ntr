import { createHash } from 'node:crypto';
import { compressToNotation, expandNotation } from './CreativeNotation.js';
export type RoutineStage = 'propose' | 'critique' | 'vote' | 'merge' | 'refine';
export interface AgoraMessage { id: string; from: string; to: string[]; stage: RoutineStage; notation: string; payload: string; round: number; timestamp: number; }
export interface AgoraResult { winner: string; consensus: number; basis: 'recipient-target-share'; tiedRecipients: string[]; messages: AgoraMessage[]; notationUsed: string[]; }
export function compileToRoutine(naturalLanguage: string): string {
  const notation = compressToNotation(naturalLanguage);
  return notation.length > 0 ? notation : `[NL] ${naturalLanguage}`;
}
export function expandRoutine(routine: string): string {
  const parts = routine.split('|').map((s) => s.trim());
  const notationPart = parts[0];
  const stageInfo = parts.slice(1).join(', ');
  const expanded = expandNotation(notationPart);
  return stageInfo ? `${expanded} (${stageInfo})` : expanded;
}
export function createMessage(
  from: string, to: string[], stage: RoutineStage, content: string, round: number,
): AgoraMessage {
  const digest = createHash('sha256') .update(JSON.stringify([from, [...to], stage, round, content])) .digest('hex') .slice(0, 16);
  const id = `${from}-${stage}-r${round}-${digest}`;
  return { id, from, to, stage, notation: compileToRoutine(content), payload: content, round, timestamp: Date.now(), };
}
export function summarizeExchange(messages: AgoraMessage[]): AgoraResult {
  if (messages.length === 0) { return { winner: '', consensus: 0, basis: 'recipient-target-share', tiedRecipients: [], messages: [], notationUsed: [] }; }
  const notationUsed = [...new Set(
    messages.flatMap((m) => m.notation.split(/\s+/).filter((t) => t.startsWith('~'))),
  )];
  const targetCounts = new Map<string, number>();
  for (const msg of messages) {
    for (const recipient of msg.to) { targetCounts.set(recipient, (targetCounts.get(recipient) ?? 0) + 1); }
  }
  const maxCount = Math.max(0, ...targetCounts.values());
  const tiedRecipients = maxCount > 0 ? [...targetCounts].filter(([, count]) => count === maxCount).map(([agent]) => agent).sort() : [];
  const winner = tiedRecipients.length === 1 ? tiedRecipients[0] : '';
  const totalTargets = messages.reduce((sum, m) => sum + m.to.length, 0);
  const consensus = winner && totalTargets > 0 ? maxCount / totalTargets : 0;
  return { winner, consensus, basis: 'recipient-target-share', tiedRecipients, messages, notationUsed };
}
