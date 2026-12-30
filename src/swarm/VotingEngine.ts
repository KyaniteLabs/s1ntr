import type { SwarmPersona, SwarmOutput, SwarmConfig, SwarmOllamaCaller, Vote } from './types.js';
import { PromptLibrary } from '../prompts/index.js';
import { isAbortError } from '../utils/abort.js';
import { existsSync, readFileSync, mkdirSync } from 'node:fs';
import { dirname } from 'node:path';
import { writeValidatedJsonSync } from '../utils/safeJsonStore.js';
import { withFileLockSync } from '../utils/fileLock.js';
function parseVotingLedgerSchema(raw: unknown): { schema: string; records: unknown[]; outcomes: unknown[] } {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    throw new Error(`VotingEngine ledger does not match schema ${LEDGER_SCHEMA}`);
  }
  const ledger = raw as { schema?: unknown; records?: unknown; outcomes?: unknown };
  if (ledger.schema !== LEDGER_SCHEMA || !Array.isArray(ledger.records) || !Array.isArray(ledger.outcomes)) {
    throw new Error(`VotingEngine ledger does not match schema ${LEDGER_SCHEMA}`);
  }
  return ledger as { schema: string; records: unknown[]; outcomes: unknown[] };
}
import { fencedBlocks, proseOutsideFences, splitThinking } from '../llm/ModelOutput.js';
export type CalibrationSource = 'human' | 'external-oracle';
export interface CalibrationOptions { source: CalibrationSource; outcomeId: string; }
const LEDGER_SCHEMA = 'liminal.voting-calibration.v1';
export type VotingDecisionBasis = | 'weighted-majority' | 'tie-insertion-order' | 'no-valid-votes-fallback' | 'no-caller-fallback';
export interface VotingDecision {
  basis: VotingDecisionBasis;
  electedByVote: boolean;
  declaredVoters: number;
  validVotes: number;
  abstainedVoterIds: string[];
  tiedIds: string[];
  calibratedVoterIds: string[];
}
export interface VotingResult { scores: Map<string, number>; winnerId: string; votes: Map<string, Vote>; decision: VotingDecision; }
export interface ExpertPerformance { expertId: string; domain: string; correctVotes: number; totalVotes: number; lastUpdated: Date; }
const FIRST_CHOICE_KEYS = new Set(['first', 'firstchoice', '1st', '1stchoice', 'firstpick', 'topchoice', 'choice1', 'winner', 'best']);
const SECOND_CHOICE_KEYS = new Set(['second', 'secondchoice', '2nd', '2ndchoice', 'secondpick', 'choice2', 'runnerup']);
const REASONING_KEYS = new Set(['reasoning', 'reason', 'rationale', 'explanation', 'justification', 'why']);
const normaliseKey = (key: string): string => key.toLowerCase().replace(/[^a-z0-9]/g, '');
function unfenced(answer: string): string {
  const lines = answer.split(/\r?\n/);
  const kept: string[] = [];
  let cursor = 0;
  for (const block of fencedBlocks(answer)) {
    kept.push(...lines.slice(cursor, block.start), block.body);
    cursor = block.end;
  }
  kept.push(...lines.slice(cursor));
  return kept.join('\n');
}
function jsonObjectsIn(text: string): Record<string, unknown>[] {
  const objects: Record<string, unknown>[] = [];
  for (let start = text.indexOf('{'); start !== -1; start = text.indexOf('{', start + 1)) {
    let depth = 0;
    let quoted = false;
    for (let i = start; i < text.length; i++) {
      const char = text[i];
      if (quoted) {
        if (char === '\\') i++;
        else if (char === '"') quoted = false;
      } else if (char === '"') { quoted = true; } else if (char === '{') { depth++; } else if (char === '}' && --depth === 0) {
        try {
          const value: unknown = JSON.parse(text.slice(start, i + 1));
          if (value !== null && typeof value === 'object' && !Array.isArray(value)) { objects.push(value as Record<string, unknown>); }
        } catch {
          // Not JSON: the next opening brace may still be.
        }
        break;
      }
    }
  }
  return objects;
}
function choiceField(object: Record<string, unknown>, keys: Set<string>): unknown {
  for (const [key, value] of Object.entries(object)) {
    if (keys.has(normaliseKey(key))) return value;
  }
  return undefined;
}
function resolveChoice(value: unknown, candidateMap: Map<string, string>, maxLetter: string): string | null {
  if (typeof value !== 'string' && typeof value !== 'number') return null;
  const raw = String(value).trim();
  if (!raw || /^(?:n\/a|none|null|abstain|tie|undecided)\b/i.test(raw)) return null;
  const inRange = (letter: string): string | null => {
    const upper = letter.toUpperCase();
    return upper >= 'A' && upper <= maxLetter.toUpperCase() ? candidateMap.get(upper) ?? null : null;
  };
  if (/^\d+$/.test(raw)) return inRange(String.fromCharCode(64 + Number(raw)));
  const persona = [...candidateMap.values()].find(id => id.toLowerCase() === raw.toLowerCase());
  if (persona) return persona;
  for (const match of raw.matchAll(/(?:^|[^A-Za-z])([A-Za-z])(?![A-Za-z'])/g)) {
    const resolved = inRange(match[1]);
    if (resolved) return resolved;
  }
  return null;
}
function lastProseLine(text: string): string | null {
  const lines = text .split('\n')
    .map(line => line.replace(/\{[^{}]*\}/g, '').trim())
    .filter(line => line && !/^[{}[\]]|^"[^"]*"\s*:?$/.test(line));
  return lines.length > 0 ? lines[lines.length - 1] : null;
}
export class VotingEngine {
  private static performanceHistory: Map<string, ExpertPerformance> = new Map();
  private static seenOutcomes: Set<string> = new Set();
  private static ledgerPath: string | null = null;
  private static readonly DEFAULT_ACCURACY = 0.5;
  private static readonly MAX_CALIBRATION_FACTOR = 2;
  private static readonly MIN_CANDIDATES = 3;
  private static getPerformanceKey(expertId: string, domain: string): string {
    return `${expertId}:${domain}`;
  }
  static attachLedger(path: string): void {
    this.loadLedger(path);
    this.ledgerPath = path;
  }
  private static transact<T>(mutate: () => { changed: boolean; value: T }): T {
    const path = this.ledgerPath;
    if (!path) return mutate().value;
    mkdirSync(dirname(path), { recursive: true });
    return withFileLockSync(`${path}.lock`, () => {
      this.loadLedger(path);
      const { changed, value } = mutate();
      if (changed) this.persist();
      return value;
    });
  }
  private static loadLedger(path: string): void {
    const nextHistory = new Map<string, ExpertPerformance>();
    const nextOutcomes = new Set<string>();
    if (existsSync(path)) {
      let parsed: unknown;
      try {
        parsed = JSON.parse(readFileSync(path, 'utf-8'));
      } catch (err) {
        throw new Error(`VotingEngine ledger ${path} is not valid JSON: ${(err as Error).message}`);
      }
      const ledger = parsed as { schema?: unknown; records?: unknown; outcomes?: unknown };
      if (!ledger || typeof ledger !== 'object' || Array.isArray(ledger)
        || ledger.schema !== LEDGER_SCHEMA || !Array.isArray(ledger.records) || !Array.isArray(ledger.outcomes)) {
        throw new Error(`VotingEngine ledger ${path} does not match schema ${LEDGER_SCHEMA}`);
      }
      for (const r of ledger.records as Array<Record<string, unknown>>) {
        if (!r || typeof r !== 'object' || Array.isArray(r)) {
          throw new Error(`VotingEngine ledger ${path} has an invalid record`);
        }
        const { expertId, domain, correctVotes, totalVotes } = r;
        if (typeof expertId !== 'string' || typeof domain !== 'string' || !Number.isInteger(correctVotes) || !Number.isInteger(totalVotes)
          || (correctVotes as number) < 0 || (correctVotes as number) > (totalVotes as number)) {
          throw new Error(`VotingEngine ledger ${path} has an invalid record`);
        }
        nextHistory.set(this.getPerformanceKey(expertId, domain), { expertId, domain, correctVotes: correctVotes as number, totalVotes: totalVotes as number, lastUpdated: new Date(typeof r.lastUpdated === 'string' ? r.lastUpdated : 0), });
      }
      for (const id of ledger.outcomes) {
        if (typeof id === 'string') nextOutcomes.add(id);
      }
    }
    this.performanceHistory.clear();
    for (const [k, v] of nextHistory) this.performanceHistory.set(k, v);
    this.seenOutcomes.clear();
    for (const id of nextOutcomes) this.seenOutcomes.add(id);
  }
  static detachLedger(): void { this.ledgerPath = null; }
  static hasOutcome(outcomeId: string): boolean {
    if (typeof outcomeId !== 'string' || outcomeId.trim() === '') return false;
    if (this.seenOutcomes.has(outcomeId)) return true;
    const roundPrefix = `${outcomeId}#r`;
    const recordPrefix = `${outcomeId}:`;
    for (const key of this.seenOutcomes) {
      if (key.startsWith(roundPrefix) || key.startsWith(recordPrefix)) return true;
    }
    return false;
  }
  private static persist(): void {
    if (!this.ledgerPath) return;
    writeValidatedJsonSync(
      this.ledgerPath,
      { schema: LEDGER_SCHEMA, records: [...this.performanceHistory.values()].map(r => ({ ...r, lastUpdated: r.lastUpdated.toISOString() })), outcomes: [...this.seenOutcomes], },
      parseVotingLedgerSchema,
      { holdsLock: true, indent: 2 },
    );
  }
  static recordOutcome(
    expertId: string, domain: string, votedFor: string, actualWinner: string, options?: CalibrationOptions,
  ): boolean {
    if (options) this.assertGold(options);
    return this.transact(() => {
      if (options) {
        const key = `${options.outcomeId}:${expertId}`;
        if (this.seenOutcomes.has(key)) return { changed: false, value: false };
        this.seenOutcomes.add(key);
      }
      this.applyOutcome(expertId, domain, votedFor === actualWinner);
      return { changed: true, value: true };
    });
  }
  private static assertGold(options: CalibrationOptions): void {
    if (options.source !== 'human' && options.source !== 'external-oracle') {
      throw new Error(`VotingEngine: calibration source must be 'human' or 'external-oracle' (got ${String(options.source)})`);
    }
    if (typeof options.outcomeId !== 'string' || options.outcomeId.trim() === '') { throw new Error('VotingEngine: calibration outcomeId must be a non-empty string'); }
  }
  private static applyOutcome(expertId: string, domain: string, isCorrect: boolean): void {
    const key = this.getPerformanceKey(expertId, domain);
    const existing = this.performanceHistory.get(key);
    if (existing) {
      existing.correctVotes += isCorrect ? 1 : 0;
      existing.totalVotes += 1;
      existing.lastUpdated = new Date();
    } else { this.performanceHistory.set(key, { expertId, domain, correctVotes: isCorrect ? 1 : 0, totalVotes: 1, lastUpdated: new Date(), }); }
  }
  static getExpertAccuracy(expertId: string, domain: string): number {
    const record = this.performanceHistory.get(this.getPerformanceKey(expertId, domain));
    if (!record || record.totalVotes === 0) { return this.DEFAULT_ACCURACY; }
    return (record.correctVotes + 1) / (record.totalVotes + 2);
  }
  static getCalibrationFactor(expertId: string, domain: string, candidates: number = this.MIN_CANDIDATES): number {
    const k = Math.max(this.MIN_CANDIDATES, Math.floor(Number.isFinite(candidates) ? candidates : 0));
    const logOdds = (p: number) => Math.log(((k - 1) * p) / (1 - p));
    const factor = logOdds(this.getExpertAccuracy(expertId, domain)) / logOdds(this.DEFAULT_ACCURACY);
    return Math.min(this.MAX_CALIBRATION_FACTOR, Math.max(0, factor));
  }
  static getCalibratedWeight(expert: SwarmPersona, domain: string, candidates?: number): number { return expert.votingPower * this.getCalibrationFactor(expert.id, domain, candidates); }
  static inferDomain(prompt: string): string {
    const promptLower = prompt.toLowerCase();
    const domainKeywords: Record<string, string[]> = { geometric: ['geometric', 'grid', 'lines', 'shapes', 'circles', 'minimal', 'bauhaus'], organic: ['nature', 'organic', 'flowing', 'water', 'plants', 'leaves', 'fluid'], mathematical: ['fractal', 'math', 'recursive', 'fibonacci', 'spiral', 'mandala'], interactive: ['interactive', 'physics', 'gravity', 'collision', 'mouse', 'drag'], audio: ['audio', 'music', 'sound', 'frequency', 'beat', 'rhythm', 'synth'], };
    let bestDomain = 'general';
    let bestScore = 0;
    for (const [domain, keywords] of Object.entries(domainKeywords)) {
      const score = keywords.filter(kw => promptLower.includes(kw)).length;
      if (score > bestScore) {
        bestScore = score;
        bestDomain = domain;
      }
    }
    return bestDomain;
  }
  static getAllPerformanceRecords(): ExpertPerformance[] { return Array.from(this.performanceHistory.values()); }
  static clearPerformanceHistory(): void {
    this.performanceHistory.clear();
    this.seenOutcomes.clear();
    this.ledgerPath = null;
  }
  static parseVote(
    voteText: string, candidateMap: Map<string, string>, maxLetter: string = 'G'
  ): { first: string | null; second: string | null; reasoning: string } {
    const { answer } = splitThinking(voteText);
    const text = unfenced(answer);
    const objects = jsonObjectsIn(text).reverse();
    const fromJson = (keys: Set<string>): string | null => {
      for (const object of objects) {
        const resolved = resolveChoice(choiceField(object, keys), candidateMap, maxLetter);
        if (resolved) return resolved;
      }
      return null;
    };
    let first = fromJson(FIRST_CHOICE_KEYS);
    let second = fromJson(SECOND_CHOICE_KEYS);
    const letter = `[A-${maxLetter}]`;
    const notGlued = `(?![A-Za-z'])`;
    const tagged = (ordinal: string): string | null => {
      const match = text.match(
        new RegExp(`(?:${ordinal})\\s*(?:choice|pick|preference)?\\s*(?:is|:|=)?\\s*["'\`*]*\\s*(?:piece\\s+|option\\s+|candidate\\s+)?(${letter})${notGlued}`, 'i')
      );
      return match ? candidateMap.get(match[1].toUpperCase()) ?? null : null;
    };
    first ??= tagged('1st|first');
    second ??= tagged('2nd|second');
    if (!first) {
      const stated = text.match(
        new RegExp(`\\b(?:i(?:'d| would)?\\s+(?:choose|pick|prefer|select|vote[ds]?\\s+for)|(?:my|the)\\s+(?:vote|pick|winner|choice|favo[u]rite)\\s+(?:is|goes\\s+to)|winner\\s*(?:is|:)|best\\s*(?:is|:))\\s*["'\`*]*\\s*(?:piece\\s+)?(${letter})${notGlued}`, 'i')
      );
      const statedAfter = text.match(new RegExp(`(${letter})${notGlued}\\s+is\\s+my\\s+(?:1st|first)\\s+(?:choice|pick)`, 'i'));
      const choice = stated ?? statedAfter;
      if (choice) first = candidateMap.get(choice[1].toUpperCase()) ?? null;
    }
    if (!first) {
      const named = new Set(
        [...text.matchAll(new RegExp(`\\bpiece\\s+(${letter})${notGlued}`, 'gi'))].map(m => m[1].toUpperCase())
      );
      if (named.size === 1) first = candidateMap.get([...named][0]) ?? null;
    }
    if (!first) {
      const bare = text.replace(/[^A-Za-z0-9]/g, '');
      if (/^(?:[A-Za-z]|\d+)$/.test(bare)) first = resolveChoice(bare, candidateMap, maxLetter);
    }
    const jsonReasoning = objects .map(object => choiceField(object, REASONING_KEYS)) .find((value): value is string => typeof value === 'string' && value.trim().length > 0);
    return { first, second, reasoning: jsonReasoning?.trim() || lastProseLine(proseOutsideFences(answer)) || 'No reasoning provided', };
  }
  static async conductVoting(
    outputs: Map<string, SwarmOutput>, personas: SwarmPersona[], _roundNum: number, _config: SwarmConfig, callOllama?: SwarmOllamaCaller, prompt?: string, signal?: AbortSignal,
  ): Promise<VotingResult> {
    const candidateMap = new Map<string, string>();
    const candidatesText: string[] = [];
    let idx = 0;
    for (const [personaId, output] of outputs) {
      const letter = String.fromCharCode(65 + idx);
      candidateMap.set(letter, personaId);
      candidatesText.push(`Piece ${letter} (${personaId}): ${output.content}`);
      idx++;
    }
    const candidatesStr = candidatesText.join('\n\n');
    const votes = new Map<string, Vote>();
    const domain = prompt ? this.inferDomain(prompt) : 'general';
    if (!callOllama) {
      const firstPersonaId = outputs.keys().next().value ?? '';
      for (const voter of personas) {
        votes.set(voter.id, { voterId: voter.id, firstChoice: firstPersonaId, secondChoice: '', reasoning: 'Fallback vote (no Ollama connection)', voteSource: 'fallback', });
      }
      const scores = new Map<string, number>();
      scores.set(firstPersonaId, personas.reduce((sum, p) => sum + p.votingPower * 2, 0));
      return {
        scores,
        winnerId: firstPersonaId,
        votes,
        decision: {
          basis: 'no-caller-fallback',
          electedByVote: false,
          declaredVoters: personas.length,
          validVotes: 0,
          abstainedVoterIds: personas.map(p => p.id),
          tiedIds: [],
          calibratedVoterIds: [],
        },
      };
    }
    const results = await Promise.all(
      personas.filter(v => outputs.has(v.id)).map(async voter => {
        const rendered = PromptLibrary.render('swarm.voting', { displayName: voter.displayName, voice: voter.voice, votingBias: voter.votingBias, candidates: candidatesStr, });
        try {
          const voteText = await callOllama(voter.model, rendered.system, rendered.user, { temperature: 0.7, num_predict: voter.maxTokens, signal, });
          const parsed = this.parseVote(voteText, candidateMap);
          return [voter.id, { voterId: voter.id, firstChoice: parsed.first ?? '', secondChoice: parsed.second ?? '', reasoning: parsed.reasoning, voteSource: 'llm', rawReply: voteText, }] as const;
        } catch (error) {
          if (isAbortError(error)) throw error;
          return [voter.id, {
            voterId: voter.id,
            firstChoice: '',
            secondChoice: '',
            reasoning: `Voting error: ${error instanceof Error ? error.message : 'unknown'}`,
          }] as const;
        }
      })
    );
    for (const [id, vote] of results) { votes.set(id, vote); }
    const scores = new Map<string, number>();
    for (const persona of personas) { scores.set(persona.id, 0); }
    const castVoters = personas.filter(p => votes.get(p.id)?.firstChoice);
    const familySize = new Map<string, number>();
    for (const p of castVoters) familySize.set(p.model, (familySize.get(p.model) ?? 0) + 1);
    const familyCount = Math.max(1, familySize.size);
    for (const [voterId, vote] of votes) {
      const voter = personas.find(p => p.id === voterId);
      if (!voter) continue;
      const correlationFactor = castVoters.length / familyCount / (familySize.get(voter.model) ?? 1);
      const calibratedWeight = this.getCalibratedWeight(voter, domain, outputs.size) * correlationFactor;
      if (vote.firstChoice) { scores.set(vote.firstChoice, (scores.get(vote.firstChoice) ?? 0) + calibratedWeight * 2); }
      if (vote.secondChoice) { scores.set(vote.secondChoice, (scores.get(vote.secondChoice) ?? 0) + calibratedWeight * 1); }
    }
    let winnerId = '';
    let maxScore = -1;
    for (const [personaId, score] of scores) {
      if (score > maxScore) {
        maxScore = score;
        winnerId = personaId;
      }
    }
    const validVoterIds = new Set([...votes.values()].filter(v => v.firstChoice && personas.some(p => p.id === v.voterId)).map(v => v.voterId),);
    const abstainedVoterIds = personas.map(p => p.id).filter(id => !validVoterIds.has(id));
    const tiedIds = maxScore > 0 ? [...scores].filter(([, s]) => s === maxScore).map(([id]) => id) : [];
    let basis: VotingDecisionBasis = tiedIds.length > 1 ? 'tie-insertion-order' : 'weighted-majority';
    if (maxScore <= 0) {
      const viableOutput = [...outputs.values()].find(output => output.content.trim().length > 0 && !output.content.startsWith('[Generation error'));
      winnerId = viableOutput?.personaId ?? winnerId;
      basis = 'no-valid-votes-fallback';
    }
    return {
      scores,
      winnerId,
      votes,
      decision: {
        basis,
        electedByVote: basis === 'weighted-majority',
        declaredVoters: personas.length,
        validVotes: validVoterIds.size,
        abstainedVoterIds,
        tiedIds: basis === 'tie-insertion-order' ? tiedIds : [],
        calibratedVoterIds: personas .filter(p => (this.performanceHistory.get(this.getPerformanceKey(p.id, domain))?.totalVotes ?? 0) > 0) .map(p => p.id),
      },
    };
  }
  static calibrateFromResult(
    result: { rounds: Array<{ votes: Map<string, Vote> }> }, goldWinner: string, prompt: string, options: CalibrationOptions,
  ): number {
    this.assertGold(options);
    if (typeof goldWinner !== 'string' || goldWinner === '') { throw new Error('VotingEngine: goldWinner must be a non-empty expert id'); }
    const domain = this.inferDomain(prompt);
    return this.transact(() => {
      let recorded = 0;
      result.rounds.forEach((round, i) => {
        for (const [voterId, vote] of round.votes) {
          if (!vote.firstChoice) continue;
          if (vote.voteSource !== undefined && vote.voteSource !== 'llm') continue;
          const key = `${options.outcomeId}#r${i}:${voterId}`;
          if (this.seenOutcomes.has(key)) continue;
          this.seenOutcomes.add(key);
          this.applyOutcome(voterId, domain, vote.firstChoice === goldWinner);
          recorded++;
        }
      });
      return { changed: recorded > 0, value: recorded };
    });
  }
}
