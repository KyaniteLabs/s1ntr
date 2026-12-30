import { mkdir, readdir, readFile, writeFile } from 'node:fs/promises';
import { randomBytes } from 'node:crypto';
import path from 'node:path';
import { CodeValidator } from '../core/CodeValidator.js';
import { writeFileAtomic } from '../utils/atomicWrite.js';
import { isEnoent } from '../utils/errors.js';
import { withFileLock } from '../utils/fileLock.js';
import { Logger } from '../utils/Logger.js';
import { VotingEngine } from './VotingEngine.js';
import type { RoundResult, SwarmResult, VoteSource } from './types.js';
export const SWARM_SESSION_SCHEMA = 'liminal.swarm-session.v1';
export interface SwarmSessionCandidate { index: number; personaId: string; personaName: string; model: string; lines: number; sourcePath: string; previewPath?: string; }
export interface SwarmSessionOutput { content: string; model: string; personaName: string; }
export interface SwarmSessionVote { firstChoice: string; secondChoice: string; reasoning: string; voteSource?: VoteSource; rawReply?: string; }
export interface SwarmSessionRound {
  roundNum: number;
  outputs: Record<string, SwarmSessionOutput>;
  votes: Record<string, SwarmSessionVote>;
  scores: Record<string, number>;
  winnerId: string | null;
}
export interface SwarmSessionLabel {
  source: 'human';
  goldWinner: string;
  outcomeId: string;
  labelledAt: string;
  recordedVotes: number;
  recordedVoters: string[];
  skippedSyntheticVotes?: number;
}
export interface SwarmSessionRecord {
  schema: typeof SWARM_SESSION_SCHEMA;
  sessionId: string;
  createdAt: string;
  prompt: string;
  domain: string;
  mode: string;
  converged: boolean;
  convergenceRound: number | null;
  panel: Array<{ personaId: string; model: string }>;
  candidates: SwarmSessionCandidate[];
  rounds: SwarmSessionRound[];
  finalOutput: string;
  label?: SwarmSessionLabel;
}
export interface BuildSessionRecordInput { result: SwarmResult; prompt: string; sessionId: string; sessionDir: string; createdAt?: Date; }
export function createSessionId(now: Date = new Date()): string {
  const stamp = now.toISOString().replace(/[-:]/g, '').replace(/\.\d{3}Z$/, 'Z');
  return `${stamp}-${randomBytes(3).toString('hex')}`;
}
export function candidateDomain(code: string): string { return CodeValidator.detectDomain(code); }
export function candidateExtension(code: string): string {
  const domain = candidateDomain(code);
  if (domain === 'svg') return '.svg';
  if (domain === 'ascii' || domain === 'textgen') return '.txt';
  return '.js';
}
export function isP5Renderable(code: string): boolean { return candidateDomain(code) === 'p5'; }
function isErrorOutput(content: string): boolean { return content.trim().length === 0 || content.startsWith('[Generation error'); }
export function buildCandidates(
  result: SwarmResult, sessionDir: string, sessionId: string,
): SwarmSessionCandidate[] {
  const finalRound: RoundResult | undefined = result.rounds[result.rounds.length - 1];
  if (!finalRound) return [];
  const candidatesDir = candidateDir(sessionDir, sessionId);
  const candidates: SwarmSessionCandidate[] = [];
  for (const output of finalRound.outputs.values()) {
    if (isErrorOutput(output.content)) continue;
    const index = candidates.length + 1;
    candidates.push({
      index,
      personaId: output.personaId,
      personaName: output.personaName,
      model: output.model,
      lines: output.content.split('\n').length,
      sourcePath: path.join(candidatesDir, `candidate-${index}${candidateExtension(output.content)}`),
    });
  }
  return candidates;
}
function serializeRound(round: RoundResult): SwarmSessionRound {
  return {
    roundNum: round.roundNum,
    outputs: Object.fromEntries([...round.outputs.entries()].map(([id, out]) => [id, { content: out.content, model: out.model, personaName: out.personaName, }]),),
    votes: Object.fromEntries(
      [...round.votes.entries()].map(([id, vote]) => [id, {
        firstChoice: vote.firstChoice,
        secondChoice: vote.secondChoice,
        reasoning: vote.reasoning,
        ...(vote.voteSource ? { voteSource: vote.voteSource } : {}),
        ...(typeof vote.rawReply === 'string' ? { rawReply: vote.rawReply } : {}),
      }]),
    ),
    scores: Object.fromEntries(round.scores.entries()),
    winnerId: round.winnerId,
  };
}
export function inferVoteSource(
  voterId: string, vote: Pick<SwarmSessionVote, 'firstChoice' | 'reasoning'>,
): VoteSource {
  if (vote.firstChoice === voterId && vote.reasoning.startsWith('Heuristic ')) return 'heuristic';
  if (vote.reasoning.startsWith('Fallback vote')) return 'fallback';
  return 'llm';
}
export function buildSwarmSessionRecord(input: BuildSessionRecordInput): SwarmSessionRecord {
  const createdAt = input.createdAt ?? new Date();
  const prompt = input.prompt;
  return {
    schema: SWARM_SESSION_SCHEMA,
    sessionId: input.sessionId,
    createdAt: createdAt.toISOString(),
    prompt,
    domain: VotingEngine.inferDomain(prompt),
    mode: String(input.result.mode),
    converged: input.result.converged,
    convergenceRound: input.result.convergenceRound,
    panel: input.result.panelAssignment ?? [],
    candidates: buildCandidates(input.result, input.sessionDir, input.sessionId),
    rounds: input.result.rounds.map(serializeRound),
    finalOutput: input.result.finalOutput,
  };
}
export function candidateDir(sessionDir: string, sessionId: string): string { return path.join(path.resolve(sessionDir), sessionId, 'candidates'); }
export function sessionFilePath(sessionDir: string, sessionId: string): string {
  return path.join(path.resolve(sessionDir), `${sessionId}.json`);
}
export interface WriteSessionDeps { exportHtml?: (code: string, outputPath: string) => Promise<void>; }
export interface WriteSessionResult { record: SwarmSessionRecord; sessionPath: string; }
export async function writeSwarmSession(
  result: SwarmResult, prompt: string, sessionDir: string, deps: WriteSessionDeps = {},
): Promise<WriteSessionResult> {
  const createdAt = new Date();
  const sessionId = createSessionId(createdAt);
  const record = buildSwarmSessionRecord({ result, prompt, sessionId, sessionDir, createdAt });
  const finalRound = result.rounds[result.rounds.length - 1];
  const candidatesDir = candidateDir(sessionDir, sessionId);
  await mkdir(candidatesDir, { recursive: true });
  const viableOutputs = finalRound ? [...finalRound.outputs.values()].filter(output => !isErrorOutput(output.content)) : [];
  const exportHtml = deps.exportHtml ?? defaultExportHtml;
  for (let i = 0; i < record.candidates.length; i++) {
    const candidate = record.candidates[i];
    const output = viableOutputs[i];
    if (!candidate || !output) continue;
    await writeFile(candidate.sourcePath, output.content, 'utf-8');
    if (isP5Renderable(output.content)) {
      const previewPath = path.join(candidatesDir, `candidate-${candidate.index}.html`);
      try {
        await exportHtml(output.content, previewPath);
        candidate.previewPath = previewPath;
      } catch (err) {
        Logger.warn('SwarmSession', `candidate preview not exported: ${previewPath}:`, err);
      }
    }
  }
  await mkdir(path.resolve(sessionDir), { recursive: true });
  const sessionPath = sessionFilePath(sessionDir, sessionId);
  await writeFileAtomic(sessionPath, JSON.stringify(record, null, 2));
  return { record, sessionPath };
}
async function defaultExportHtml(code: string, outputPath: string): Promise<void> {
  const { Exporter } = await import('../export/Exporter.js');
  await new Exporter().exportHTML(code, outputPath);
}
export function parseSwarmSession(raw: unknown, source: string): SwarmSessionRecord {
  if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) {
    throw new Error(`Session ${source} is not a JSON object`);
  }
  const record = raw as Partial<SwarmSessionRecord>;
  if (record.schema !== SWARM_SESSION_SCHEMA) {
    throw new Error(`Session ${source} is not a ${SWARM_SESSION_SCHEMA} record`);
  }
  if (typeof record.sessionId !== 'string' || record.sessionId.trim() === '') {
    throw new Error(`Session ${source} has no sessionId`);
  }
  if (!Array.isArray(record.candidates) || !Array.isArray(record.rounds)) {
    throw new Error(`Session ${source} is missing candidates/rounds`);
  }
  return record as SwarmSessionRecord;
}
export async function loadSwarmSession(sessionDir: string, sessionId: string): Promise<SwarmSessionRecord> {
  const source = sessionFilePath(sessionDir, sessionId);
  let text: string;
  try {
    text = await readFile(source, 'utf-8');
  } catch (err) {
    if (isEnoent(err)) throw new Error(`Session ${sessionId} not found at ${source}`);
    throw err;
  }
  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch (err) {
    throw new Error(`Session ${source} is not valid JSON: ${(err as Error).message}`);
  }
  return parseSwarmSession(parsed, source);
}
export async function listSwarmSessions(sessionDir: string): Promise<SwarmSessionRecord[]> {
  let entries: string[];
  try {
    entries = await readdir(path.resolve(sessionDir));
  } catch { return []; }
  const records: SwarmSessionRecord[] = [];
  for (const name of entries) {
    if (!name.endsWith('.json')) continue;
    try {
      const text = await readFile(path.join(path.resolve(sessionDir), name), 'utf-8');
      records.push(parseSwarmSession(JSON.parse(text), name));
    } catch {
      // A foreign or half-written file must not hide the readable sessions.
    }
  }
  return records.sort((a, b) => (a.createdAt < b.createdAt ? 1 : a.createdAt > b.createdAt ? -1 : 0));
}
export async function writeSessionLabel(
  sessionDir: string, record: SwarmSessionRecord, label: SwarmSessionLabel,
): Promise<SwarmSessionRecord> {
  const sessionPath = sessionFilePath(sessionDir, record.sessionId);
  await mkdir(path.resolve(sessionDir), { recursive: true });
  return withFileLock(`${sessionPath}.lock`, async () => {
    const current = await loadSwarmSession(sessionDir, record.sessionId);
    const next: SwarmSessionRecord = { ...current, label };
    await writeFileAtomic(sessionPath, JSON.stringify(next, null, 2));
    return next;
  });
}
