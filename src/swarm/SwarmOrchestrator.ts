import type { SwarmCallOptions, SwarmConfig, SwarmMode, SwarmOllamaCaller, SwarmOutput, SwarmResult, RoundResult, SwarmPersona, Vote } from './types.js';
import type { ProjectDNA } from '../scavenger/types.js';
import type { MinedFragment } from './types.js';
import { DEFAULT_PERSONAS } from './personas.js';
import { DEFAULT_REFINEMENT_CONSTRAINTS } from './types.js';
import { ALL_EXPERTS, type ExpertDescription } from './ExpertPersonas.js';
import { VotingEngine, type VotingDecision } from './VotingEngine.js';
import { HeuristicScorer } from './HeuristicScorer.js';
import { MiningEngine } from './MiningEngine.js';
import { SERVICE_DEFAULTS } from '../constants/index.js';
import { TIMEOUT_DEFAULT_MS, TOKEN_LIMIT_LARGE, TRUNCATE_MEDIUM } from '../constants/limits.js';
import { SymbolicCreativeLanguage, type CreativeSymbol } from '../brain/SymbolicCreativeLanguage.js';
import { RoutineChannel, type ChannelConfig } from './RoutineChannel.js';
import { writeSwarmSession } from './SwarmSession.js';
import { eventBus, EventTypes } from '../core/EventBus.js';
import fs from 'fs/promises';
import path from 'path';
import { Logger } from '../utils/Logger.js';
import { abortable, combineAbortSignals, isAbortError, throwIfAborted } from '../utils/abort.js';
import { createHash } from 'node:crypto';
import { classifyTaintedExplorationInput, formatClassifiedCreativeInput } from '../runtime-core/CreativeInputClassification.js';
import { pickCodeBlock, splitThinking } from '../llm/ModelOutput.js';
const classifiedExploration = (content: string): string => formatClassifiedCreativeInput(classifyTaintedExplorationInput(content, [createHash('sha256').update(content).digest('hex')], 'unknown'));
const DEFAULT_SWARM_CONFIG: SwarmConfig = {
  ollamaHost: SERVICE_DEFAULTS.OLLAMA_URL,
  ollamaTimeout: TIMEOUT_DEFAULT_MS / 1000,
  maxRounds: 10,
  convergenceThreshold: 3,
  musicalChairs: false,
  mode: 'hybrid' as SwarmMode,
  personas: DEFAULT_PERSONAS,
  refinementConstraints: DEFAULT_REFINEMENT_CONSTRAINTS,
  streamDir: './stream',
  skipRouting: false,
};
export interface SwarmOrchestratorOptions {
  callOllama?: SwarmOllamaCaller;
  signal?: AbortSignal;
  onProgress?: (data: { round: number; totalRounds: number; winnerId: string | null; converged: boolean }) => void;
  onFragmentsMined?: (fragments: MinedFragment[]) => void;
  calibrationLedgerPath?: string;
}
export interface RoutingResult { selectedExperts: ExpertDescription[]; scores: Map<string, number>; reasoning: string; }
export class SwarmOrchestrator {
  private config: SwarmConfig;
  private personas: SwarmPersona[];
  private callOllama: SwarmOllamaCaller;
  private signal?: AbortSignal;
  private dna: ProjectDNA | null = null;
  private readonly creativeLanguage = new SymbolicCreativeLanguage(100);
  private readonly routineChannel: RoutineChannel;
  private lastRoundSymbolIds: Map<string, string[]> = new Map();
  setDNA(dna: ProjectDNA | null): void { this.dna = dna; }
  constructor(config?: Partial<SwarmConfig>, options?: SwarmOrchestratorOptions) {
    this.config = { ...DEFAULT_SWARM_CONFIG, ...config };
    this.personas = [...this.config.personas];
    this.callOllama = options?.callOllama ?? this.defaultOllamaCaller.bind(this);
    this.signal = options?.signal;
    const calibrationLedgerPath = options?.calibrationLedgerPath ?? this.config.calibrationLedgerPath;
    if (calibrationLedgerPath) { VotingEngine.attachLedger(calibrationLedgerPath); }
    this._onProgress = options?.onProgress;
    this._onFragmentsMined = options?.onFragmentsMined;
    const channelConfig: ChannelConfig = { maxHistory: 20, compressThreshold: 3 };
    this.routineChannel = new RoutineChannel(channelConfig);
  }
  routePromptToExperts(prompt: string): RoutingResult {
    const promptLower = prompt.toLowerCase();
    const scores = new Map<string, number>();
    for (const expert of ALL_EXPERTS) {
      let score = 0;
      const matchedKeywords: string[] = [];
      for (const keyword of expert.keywords) {
        if (promptLower.includes(keyword.toLowerCase())) {
          score += 2;
          matchedKeywords.push(keyword);
        }
        // Partial match for compound keywords
        else if (keyword.includes(' ')) {
          const parts = keyword.split(' ');
          const partialMatches = parts.filter(part => part.length > 3 && promptLower.includes(part.toLowerCase())).length;
          if (partialMatches > 0) {
            score += partialMatches * 0.5;
            matchedKeywords.push(keyword);
          }
        }
      }
      const descWords = expert.description.toLowerCase().split(/\s+/);
      const promptWords = new Set(promptLower.split(/\s+/));
      for (const word of descWords) {
        if (word.length > 4 && promptWords.has(word)) { score += 0.5; }
      }
      scores.set(expert.id, score);
    }
    const sortedExperts = [...scores.entries()] .sort((a, b) => b[1] - a[1]);
    const positiveScorers = sortedExperts.filter(([, score]) => score > 0);
    let selectedIds: string[];
    if (positiveScorers.length === 0) { selectedIds = sortedExperts.slice(0, 2).map(([id]) => id); } else {
      let selectedCount = 2;
      if (positiveScorers.length >= 3 && positiveScorers[0] && positiveScorers[1]) {
        const scoreDiff = positiveScorers[1][1] - (positiveScorers[2]?.[1] ?? 0);
        if (scoreDiff < 2) { selectedCount = 3; }
      }
      selectedIds = positiveScorers.slice(0, selectedCount).map(([id]) => id);
      for (const [id] of sortedExperts) {
        if (selectedIds.length >= 2) break;
        if (!selectedIds.includes(id)) selectedIds.push(id);
      }
    }
    const selectedExperts = selectedIds .map(id => ALL_EXPERTS.find(e => e.id === id)) .filter((expert): expert is ExpertDescription => expert !== undefined);
    const reasoningParts: string[] = [];
    for (const expert of selectedExperts) {
      const score = scores.get(expert.id) ?? 0;
      const matches = expert.keywords.filter(kw => promptLower.includes(kw.toLowerCase())).slice(0, 3);
      reasoningParts.push(`${expert.name}: score=${score.toFixed(1)}, keywords=[${matches.join(', ')}]`);
    }
    return {
      selectedExperts,
      scores,
      reasoning: `Selected ${selectedExperts.length} experts: ${reasoningParts.join('; ')}`,
    };
  }
  getRoutedPersonas(prompt: string): SwarmPersona[] {
    const routing = this.routePromptToExperts(prompt);
    return routing.selectedExperts.map(expert => {
      const existing = this.personas.find(p => p.id === expert.id);
      if (existing) { return existing; }
      return {
        id: expert.id,
        name: expert.name,
        displayName: expert.name,
        model: 'qwen2.5-coder:7b',
        temperature: 0.7,
        maxTokens: TOKEN_LIMIT_LARGE,
        systemPrompt: expert.systemPrompt,
        voice: expert.description,
        thinkingStyle: `Creative approach: ${expert.description}`,
        votingBias: `Votes for outputs matching ${expert.name.toLowerCase()} aesthetic`,
        constraints: [
          `Emphasize ${expert.keywords[0] ?? 'core'} aesthetics`,
          `Consider ${expert.keywords[1] ?? 'design'} principles`,
        ],
        votingPower: 2,
      };
    });
  }
  private extractCodeFromResponse(rawResponse: string): string {
    const content = rawResponse.trim();
    let cleanCode = '';
    const block = pickCodeBlock(splitThinking(content).answer, ['javascript', 'js']);
    if (block) { cleanCode = block.body.trim(); } else {
      const lines = content.split('\n');
      let codeStartIndex = -1;
      const codePatterns = [
        /^(let|const|var|function|class|if|for|while|setup|draw|import|export|return)\b/,
        /^(precision|void|vec[234]|float|int|bool|uniform|attribute|varying)\b/,
        /^<!DOCTYPE html>/i,
        /^<html/i,
        /^<head/i,
        /^<body/i,
        /^<script/i,
      ];
      const skipPatterns = [
        /^(\/\/\s*)?(The user wants?|I need to|I'll create|I will create|Let me create|Based on|Here's a|This sketch|Creating a|Generating a|I'm going to|The previous|Looking at|To improve|For this|Key elements|I'll write)/i,
        /^[\d.\-\s]+/, // Numbered list items like "1. ", "2. ", "- ", etc.
        /^(Has|Uses|Responds|I'll|I'll create|Maybe|Let me|I should|The code|This will)/i, // Common reasoning phrases
      ];
      for (let i = 0; i < lines.length; i++) {
        const line = lines[i].trim();
        if (!line) continue;
        const isCode = codePatterns.some(pattern => pattern.test(line));
        if (isCode) {
          codeStartIndex = i;
          break;
        }
        const isSkip = skipPatterns.some(pattern => pattern.test(line));
        if (!isSkip) {
          codeStartIndex = i;
          break;
        }
      }
      if (codeStartIndex >= 0) { cleanCode = lines.slice(codeStartIndex).join('\n').trim(); } else { cleanCode = content; }
    }
    const finalLines = cleanCode.split('\n');
    let finalCodeStart = 0;
    const finalCodePatterns = [
      /^(let|const|var|function|class|if|for|while|setup|draw|import|export|return)\b/,
      /^(precision|void|vec[234]|float|int|bool|uniform|attribute|varying)\b/,
      /^<!DOCTYPE html>/i,
      /^<html/i,
      /^<head/i,
      /^<body/i,
      /^<script/i,
    ];
    for (let i = 0; i < Math.min(20, finalLines.length); i++) {
      const line = finalLines[i].trim();
      if (finalCodePatterns.some(pattern => pattern.test(line))) {
        finalCodeStart = i;
        break;
      }
    }
    const finalCode = finalCodeStart > 0 ? finalLines.slice(finalCodeStart).join('\n') : cleanCode;
    return finalCode;
  }
  private async defaultOllamaCaller(
    model: string, systemPrompt: string, userPrompt: string, options?: SwarmCallOptions
  ): Promise<string> {
    const url = `${this.config.ollamaHost}/api/chat`;
    const signal = combineAbortSignals(options?.signal, AbortSignal.timeout(this.config.ollamaTimeout * 1000),);
    const response = await fetch(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        model,
        messages: [{ role: 'system', content: systemPrompt }, { role: 'user', content: userPrompt }],
        stream: false,
        options: { temperature: options?.temperature ?? 0.7, num_predict: options?.num_predict ?? 100, },
      }),
      signal,
    });
    if (!response.ok) {
      await response.body?.cancel?.().catch(() => undefined);
      throw new Error(`Ollama API error: ${response.status} ${response.statusText}`);
    }
    const data = await response.json() as { message?: { content?: string } };
    const rawResponse = data.message?.content ?? '';
    return this.extractCodeFromResponse(rawResponse);
  }
  async run(prompt: string, mode?: SwarmMode): Promise<SwarmResult> {
    throwIfAborted(this.signal);
    const startTime = Date.now();
    const effectiveMode = mode ?? this.config.mode;
    let currentSeed = prompt;
    const rounds: RoundResult[] = [];
    const prevWinnerOutputs: string[] = [];
    let consecutiveWins = 0;
    let lastWinner: string | null = null;
    let converged = false;
    let convergenceRound: number | null = null;
    const selectedPersonas = this.config.skipRouting ? this.personas : this.getRoutedPersonas(prompt);
    if (!this.config.skipRouting) {
      const routing = this.routePromptToExperts(prompt);
      Logger.info('SwarmOrchestrator', `Routing: ${routing.reasoning}`);
    }
    Logger.info('SwarmOrchestrator', `Using ${selectedPersonas.length} personas for generation`);
    const routedPersonas = this.config.musicalChairs ? SwarmOrchestrator.shuffleModels(selectedPersonas) : selectedPersonas;
    const panelAssignment = routedPersonas.map(p => ({ personaId: p.id, model: p.model }));
    const musicalChairsEffective = this.config.musicalChairs ? new Set(selectedPersonas.map(p => p.model)).size >= 2 : undefined;
    if (musicalChairsEffective === false) { Logger.warn('SwarmOrchestrator', 'musicalChairs requested but the panel shares a single model; shuffle has no effect'); }
    if (this.dna) {
      currentSeed = `${currentSeed}\n\n---\nDomain Knowledge:\n${this.dna.coreLogic}\n\nConstraints: ${this.dna.constraints.join('; ')}`;
    }
    for (let roundNum = 1; roundNum <= this.config.maxRounds; roundNum++) {
      throwIfAborted(this.signal);
      const constraint = this.config.refinementConstraints[(roundNum - 1) % this.config.refinementConstraints.length];
      const vocabularyHint = this.buildVocabularyHint(roundNum);
      const enrichedSeed = vocabularyHint
        ? `${currentSeed}\n\nDiscovered techniques: ${vocabularyHint}`
        : currentSeed;
      const isFinalRound = roundNum === this.config.maxRounds;
      const result = await this.runRound(enrichedSeed, roundNum, effectiveMode, constraint, isFinalRound, prevWinnerOutputs, routedPersonas);
      throwIfAborted(this.signal);
      rounds.push(result);
      if (result.winnerId && result.winnerContent) {
        const allExpertIds = [...result.outputs.keys()];
        const nonWinnerIds = allExpertIds.filter(id => id !== result.winnerId);
        this.routineChannel.broadcast(result.winnerId, 'propose', result.winnerContent, roundNum, nonWinnerIds,);
        for (const expertId of nonWinnerIds) {
          const expertOutput = result.outputs.get(expertId);
          if (expertOutput && expertOutput.content && !expertOutput.content.startsWith('[Generation error')) { this.routineChannel.directMessage( expertId, result.winnerId, 'refine', expertOutput.content, roundNum, ); }
        }
      }
      this.discoverRoundVocabulary(result);
      const winnerSymbolIds = this.lastRoundSymbolIds.get(result.winnerId ?? '') ?? [];
      const composedExpression =
        result.winnerId && winnerSymbolIds.length > 0 ? this.creativeLanguage.composeFromSymbols(winnerSymbolIds, 'parallel') : null;
      if (composedExpression) {
        result.composedExpression = {
          expression: composedExpression.expression,
          estimatedEffectiveness: composedExpression.estimatedEffectiveness,
          strategy: composedExpression.strategy,
          symbolCount: composedExpression.symbols.length,
          creativeInput: classifyTaintedExplorationInput(composedExpression.expression, [createHash('sha256').update(result.winnerContent).digest('hex')], 'unknown'),
        };
        prevWinnerOutputs.push(composedExpression.expression);
      }
      this.creativeLanguage.pruneVocabulary();
      if (result.winnerContent) { prevWinnerOutputs.push(result.winnerContent); }
      if (effectiveMode === 'competitive' || effectiveMode === 'hybrid') {
        if (result.winnerId === lastWinner) {
          consecutiveWins++;
          if (consecutiveWins >= this.config.convergenceThreshold) {
            converged = true;
            convergenceRound = roundNum;
          }
        } else {
          consecutiveWins = 1;
          lastWinner = result.winnerId;
        }
      }
      eventBus.emit(EventTypes.SWARM_ROUND, 'SwarmOrchestrator', {
        round: roundNum,
        totalRounds: this.config.maxRounds,
        outputs: Object.fromEntries(result.outputs),
        votes: Object.fromEntries(result.votes),
        winner: result.winnerId,
        converged,
        vocabularySize: this.creativeLanguage.getQualityReport().totalSymbols,
        timestamp: Date.now(),
      } as unknown as Record<string, unknown>);
      if (converged) {
        if (result.winnerId && result.winnerContent) {
          const allExpertIds = [...result.outputs.keys()];
          const nonWinnerIds = allExpertIds.filter(id => id !== result.winnerId);
          this.routineChannel.broadcast(result.winnerId, 'merge', result.winnerContent, roundNum, nonWinnerIds,);
        }
        break;
      }
      currentSeed = this.selectNextSeed(result, effectiveMode, constraint);
      this.onProgress?.({ round: roundNum, totalRounds: this.config.maxRounds, winnerId: result.winnerId, converged, });
      throwIfAborted(this.signal);
    }
    const allOutputs: SwarmOutput[] = [];
    for (const round of rounds) {
      for (const output of round.outputs.values()) { allOutputs.push(output); }
    }
    const finalOutput = rounds.length > 0 ? rounds[rounds.length - 1].winnerContent : '';
    const result: SwarmResult = {
      rounds,
      converged,
      convergenceRound,
      finalOutput,
      totalDurationMs: Date.now() - startTime,
      mode: effectiveMode,
      allOutputs,
      panelAssignment,
      ...(musicalChairsEffective !== undefined ? { musicalChairsEffective } : {}),
    };
    throwIfAborted(this.signal);
    const sessionMeta = await this.saveSession(result, prompt);
    if (sessionMeta) { Object.assign(result, sessionMeta); }
    throwIfAborted(this.signal);
    const fragments = MiningEngine.mineResult(result);
    if (fragments.length > 0) { this._onFragmentsMined?.(fragments); }
    return result;
  }
  async runRound(
    seed: string, roundNum: number, mode: SwarmMode, constraint: string, isFinalRound: boolean, prevWinnerOutputs: string[], personas?: SwarmPersona[]
  ): Promise<RoundResult> {
    throwIfAborted(this.signal);
    const effectiveSeed = `${seed}\n\nConstraint: ${constraint}`;
    const activePersonas = personas ?? this.personas;
    let outputs: Map<string, SwarmOutput>;
    if (mode === 'ring') { outputs = await this.generateRing(effectiveSeed, roundNum, activePersonas); } else { outputs = await this.generateParallel(effectiveSeed, roundNum, activePersonas); }
    throwIfAborted(this.signal);
    let votingResult: { scores: Map<string, number>; winnerId: string; votes: Map<string, Vote>; decision?: VotingDecision };
    if (isFinalRound) { votingResult = await VotingEngine.conductVoting( outputs, activePersonas, roundNum, this.config, this.callOllama, seed, this.signal, ); } else { votingResult = HeuristicScorer.score( outputs, activePersonas, constraint, prevWinnerOutputs ); }
    throwIfAborted(this.signal);
    const winnerOutput = outputs.get(votingResult.winnerId);
    if (!winnerOutput) {
      Logger.error('SwarmOrchestrator', `Winner ${votingResult.winnerId} not found in outputs. Available: ${[...outputs.keys()].join(', ')}`);
      throw new Error(`Winner ${votingResult.winnerId} not found in outputs`);
    }
    return {
      admissionStatus: 'exploratory',
      roundNum,
      seed,
      outputs,
      votes: votingResult.votes,
      scores: votingResult.scores,
      winnerId: votingResult.winnerId,
      winnerContent: winnerOutput.content,
      constraint,
      ...(votingResult.decision ? { votingDecision: votingResult.decision } : {}),
    };
  }
  private async generateParallel(
    seed: string, roundNum: number, personas: SwarmPersona[]
  ): Promise<Map<string, SwarmOutput>> {
    const promises = personas.map(async (persona) => {
      const startTime = Date.now();
      try {
        throwIfAborted(this.signal);
        const userPrompt = `Prompt: ${classifiedExploration(seed)}\n\n${persona.constraints.map(c => `Constraint: ${c}`).join('\n')}`;
        const content = await abortable(this.callOllama(persona.model, persona.systemPrompt, userPrompt, { temperature: 0.7, num_predict: persona.maxTokens, signal: this.signal, },), this.signal,);
        throwIfAborted(this.signal);
        const cleanContent = this.extractCodeFromResponse(content);
        return {
          personaId: persona.id,
          personaName: persona.displayName,
          content: cleanContent,
          model: persona.model,
          tokensUsed: content.length, // Approximate
          latencyMs: Date.now() - startTime,
          roundNum,
        };
      } catch (error) {
        if (isAbortError(error)) throw error;
        return {
          personaId: persona.id,
          personaName: persona.displayName,
          content: `[Generation error: ${error instanceof Error ? error.message : 'unknown'}]`,
          model: persona.model,
          tokensUsed: 0,
          latencyMs: Date.now() - startTime,
          roundNum,
        };
      }
    });
    const results = await Promise.all(promises);
    throwIfAborted(this.signal);
    const outputs = new Map<string, SwarmOutput>();
    for (const result of results) { outputs.set(result.personaId, result); }
    return outputs;
  }
  private async generateRing(
    seed: string, roundNum: number, personas: SwarmPersona[]
  ): Promise<Map<string, SwarmOutput>> {
    const outputs = new Map<string, SwarmOutput>();
    let currentChain = seed;
    for (const persona of personas) {
      const startTime = Date.now();
      try {
        throwIfAborted(this.signal);
        const chainContext = currentChain.length > TRUNCATE_MEDIUM ? currentChain.slice(-TRUNCATE_MEDIUM) : currentChain;
        const userPrompt = `Context from previous outputs:\n${classifiedExploration(chainContext)}\n\n${persona.constraints.map(c => `Constraint: ${c}`).join('\n')}`;
        const content = await abortable(this.callOllama(persona.model, persona.systemPrompt, userPrompt, { temperature: 0.7, num_predict: persona.maxTokens, signal: this.signal, },), this.signal,);
        throwIfAborted(this.signal);
        const cleanContent = this.extractCodeFromResponse(content);
        outputs.set(persona.id, { personaId: persona.id, personaName: persona.displayName, content: cleanContent, model: persona.model, tokensUsed: content.length, latencyMs: Date.now() - startTime, roundNum, });
        currentChain += `\n\n${persona.displayName}: ${cleanContent}`;
      } catch (error) {
        if (isAbortError(error)) throw error;
        outputs.set(persona.id, {
          personaId: persona.id,
          personaName: persona.displayName,
          content: `[Generation error: ${error instanceof Error ? error.message : 'unknown'}]`,
          model: persona.model,
          tokensUsed: 0,
          latencyMs: Date.now() - startTime,
          roundNum,
        });
      }
    }
    return outputs;
  }
  private selectNextSeed(result: RoundResult, mode: SwarmMode, constraint: string): string {
    if (mode === 'competitive') {
      return `Rewrite this: ${result.winnerContent}\n\nConstraint: ${constraint}`;
    }
    if (mode === 'hybrid') {
      const sortedScores = [...result.scores.entries()].sort((a, b) => b[1] - a[1]);
      if (sortedScores.length === 0) {
        Logger.error('SwarmOrchestrator', 'No scores available for hybrid mode seed selection');
        throw new Error('No scores available for hybrid mode seed selection');
      }
      const topOutputs = sortedScores.slice(0, 2).map(([personaId]) => result.outputs.get(personaId)?.content ?? '');
      const combined = topOutputs.join('\n\n---\n\n');
      return `Synthesize and evolve these ideas into one cohesive piece:\n\n${combined}\n\nConstraint: ${constraint}`;
    }
    if (mode === 'ring') {
      const chainParts: string[] = [];
      for (const output of result.outputs.values()) {
        chainParts.push(`${output.personaName}: ${output.content}`);
      }
      return `Continue evolving this chain:\n\n${chainParts.join('\n\n')}\n\nConstraint: ${constraint}`;
    }
    const sortedScores = [...result.scores.entries()].sort((a, b) => b[1] - a[1]);
    if (sortedScores.length === 0) {
      Logger.error('SwarmOrchestrator', 'No scores available for mesh mode seed selection');
      throw new Error('No scores available for mesh mode seed selection');
    }
    const topOutputs = sortedScores.slice(0, 3).map(([personaId]) => result.outputs.get(personaId)?.content ?? '');
    const combined = topOutputs.join('\n\n---\n\n');
    return `Weave these fragments into something new:\n\n${combined}\n\nConstraint: ${constraint}`;
  }
  private static shuffleModels(panel: SwarmPersona[]): SwarmPersona[] {
    const models = panel.map(p => p.model);
    for (let i = models.length - 1; i > 0; i--) {
      const j = Math.floor(Math.random() * (i + 1));
      [models[i], models[j]] = [models[j], models[i]];
    }
    return panel.map((p, i) => ({ ...p, model: models[i] }));
  }
  private async saveSession(
    result: SwarmResult, prompt: string,
  ): Promise<{ sessionId: string; sessionPath: string } | undefined> {
    await this.saveLegacyStreamSession(result);
    if (!this.config.sessionDir) return undefined;
    const written = await writeSwarmSession(result, prompt, this.config.sessionDir);
    return { sessionId: written.record.sessionId, sessionPath: written.sessionPath };
  }
  private async saveLegacyStreamSession(result: SwarmResult): Promise<void> {
    try {
      await fs.mkdir(this.config.streamDir, { recursive: true });
      const sessionId = new Date() .toISOString()
        .replace(/[-:T]/g, '')
        .slice(0, 15);
      const sessionData = {
        session_id: sessionId,
        timestamp: new Date().toISOString(),
        total_rounds: result.rounds.length,
        final_output: result.finalOutput,
        converged: result.converged,
        mode: result.mode,
        total_duration_ms: result.totalDurationMs,
        rounds: result.rounds.map(round => ({
          round_num: round.roundNum,
          seed: round.seed,
          outputs: Object.fromEntries(
            [...round.outputs.entries()].map(([id, out]) => [id, {
              persona_id: out.personaId,
              persona_name: out.personaName,
              content: out.content,
              model: out.model,
              tokens_used: out.tokensUsed,
              latency_ms: out.latencyMs,
              round_num: out.roundNum,
            }])
          ),
          votes: Object.fromEntries(
            [...round.votes.entries()].map(([id, vote]) => [id, {
              voter_id: vote.voterId,
              first_choice: vote.firstChoice,
              second_choice: vote.secondChoice,
              reasoning: vote.reasoning,
              ...(typeof vote.rawReply === 'string' ? { raw_reply: vote.rawReply } : {}),
            }])
          ),
          scores: Object.fromEntries(round.scores.entries()),
          winner_id: round.winnerId,
          winner_content: round.winnerContent,
          constraint: round.constraint,
        })),
      };
      const filePath = path.join(this.config.streamDir, `evolution_${sessionId}.json`);
      await fs.writeFile(filePath, JSON.stringify(sessionData, null, 2));
    } catch (err) {
      Logger.warn('SwarmOrchestrator', `Failed to save swarm session: ${err instanceof Error ? err.message : err}`);
    }
  }
  private _onProgress?: (data: { round: number; totalRounds: number; winnerId: string | null; converged: boolean }) => void;
  private _onFragmentsMined?: (fragments: MinedFragment[]) => void;
  get onProgress() { return this._onProgress; }
  set onProgress(fn: ((data: { round: number; totalRounds: number; winnerId: string | null; converged: boolean }) => void) | undefined) { this._onProgress = fn; }
  private buildVocabularyHint(roundNum: number): string {
    if (roundNum <= 1) return '';
    const vocab = this.creativeLanguage.getVocabulary();
    const effective = vocab.filter(s => s.effectiveness > 0.3);
    if (effective.length === 0) return '';
    const topEntries = effective.slice(0, 5);
    return topEntries
      .map(s => `${s.name}(${s.effectiveness.toFixed(2)})`)
      .join(', ');
  }
  private discoverRoundVocabulary(result: RoundResult): void {
    this.lastRoundSymbolIds.clear();
    for (const [personaId, output] of result.outputs.entries()) {
      const content = output.content;
      if (!content || content.startsWith('[Generation error')) continue;
      const discovered = this.creativeLanguage.discoverSymbols(content, 'visual');
      const symbolIds = discovered.map(s => s.id);
      if (symbolIds.length > 0) { this.lastRoundSymbolIds.set(personaId, symbolIds); }
    }
    const report = this.creativeLanguage.getQualityReport();
    Logger.info('SwarmOrchestrator', `Vocabulary: ${report.totalSymbols} symbols, avg effectiveness=${report.avgEffectiveness.toFixed(2)}`);
  }
  getVocabulary(): CreativeSymbol[] { return this.creativeLanguage.getVocabulary(); }
  getVocabularyReport() { return this.creativeLanguage.getQualityReport(); }
  getRoutineChannel(): RoutineChannel { return this.routineChannel; }
  getRoundCompressedSummary(round: number) { return this.routineChannel.getCompressedExchange(round); }
}
