import type { CreativeSession, Session, ConversationMessage, InterviewQuestion, CreativeBrief, Iteration, Suggestion } from './types.js';
import { buildCreativeBrief, type InterviewAnswers } from './CreativeBrief.js';
import { getNextQuestion } from './InterviewPhase.js';
import { RalphLoop } from '../core/RalphLoop.js';
import type { IterationContext } from '../core/LoopConfig.js';
import { GuidanceEngine } from './GuidanceEngine.js';
import { SemanticArtMemory } from '../brain/archive/SemanticArtMemory.js';
import { buildCreativePreferencePromptHints } from './CreativePreferenceGuide.js';
import { Logger } from '../utils/Logger.js';
type InterviewPhase = 'greeting' | 'discovery' | 'confirm' | 'generating';
export interface AgentResponse { message: string; type: 'question' | 'info' | 'error' | 'generating'; nextPhase?: InterviewPhase; }
export class ConversationManager {
  currentSession: CreativeSession | null = null;
  sessionHistory: Session[] = [];
  interviewPhase: InterviewPhase = 'greeting';
  interviewAnswers: Map<string, unknown> = new Map();
  guidance: GuidanceEngine;
  artBrain: SemanticArtMemory;
  constructor(artBrain?: SemanticArtMemory) {
    this.artBrain = artBrain || new SemanticArtMemory();
    this.guidance = new GuidanceEngine(this.artBrain);
  }
  startNewSession(): void {
    if (this.currentSession) {
      const exists = this.sessionHistory.find(s => s.sessionId === this.currentSession!.id);
      if (!exists) { this.sessionHistory.push({ sessionId: this.currentSession.id, createdAt: this.currentSession.startedAt, messages: [] }); }
    }
    const id = this.generateUniqueId();
    this.currentSession = { id, startedAt: new Date(), iterations: [], status: 'active' };
    this.interviewPhase = 'greeting';
    this.interviewAnswers.clear();
  }
  continueSession(sessionId: string): void {
    const session = this.sessionHistory.find(s => s.sessionId === sessionId);
    if (!session) {
      throw new Error(`Session ${sessionId} not found`);
    }
    this.currentSession = { id: sessionId, startedAt: session.createdAt, iterations: [], status: 'active' };
  }
  async processUserMessage(message: string): Promise<AgentResponse> {
    this.recordMessage('user', message);
    this.updateAnswers(message);
    const nextQuestion = getNextQuestion(this.interviewPhase, this.interviewAnswers);
    const response = await this.advancePhase(nextQuestion);
    this.recordMessage('assistant', response.message);
    return response;
  }
  getInterviewQuestion(): InterviewQuestion | null {
    if (this.interviewPhase === 'generating') { return null; }
    return getNextQuestion(this.interviewPhase, this.interviewAnswers);
  }
  buildCreativeBrief(): CreativeBrief { return buildCreativeBrief( Object.fromEntries(this.interviewAnswers) as InterviewAnswers ); }
  async generateFromBrief(brief: CreativeBrief): Promise<void> {
    if (!this.currentSession) { throw new Error('Cannot generate: no active session'); }
    let prompt = `Intent: ${brief.intent}\n`;
    if (brief.context) {
      prompt += `Context: ${brief.context}\n`;
    }
    if (brief.mood) {
      prompt += `Mood: ${brief.mood}\n`;
    }
    if (brief.constraints.length > 0) {
      const constraintsStr = Array.isArray(brief.constraints) ? brief.constraints.join(', ') : String(brief.constraints);
      prompt += `Constraints: ${constraintsStr}\n`;
    }
    if (brief.techniques.length > 0) {
      prompt += `\nTechniques to use:\n`;
      for (const technique of brief.techniques) {
        prompt += `- ${technique.name}: ${technique.description}\n`;
      }
    }
    const creativePreferenceHints = buildCreativePreferencePromptHints({ domain: brief.domain, prompt, answers: Object.fromEntries(this.interviewAnswers), });
    if (creativePreferenceHints.length > 0) {
      prompt += '\nCreative preferences:\n';
      for (const hint of creativePreferenceHints) {
        prompt += `- ${hint}\n`;
      }
    }
    const maxIterations = brief.complexity === 'simple' ? 5 : brief.complexity === 'medium' ? 10 : 15;
    const thoughts: string[] = [];
    const result = await RalphLoop.run(prompt, {
      chatMode: true,
      onThought: (thought: string) => {
        thoughts.push(thought);
        this.recordMessage('system', `[Generation] ${thought}`);
      },
      onIteration: (iterationContext: IterationContext) => {
        const iteration: Iteration = {
          version: iterationContext.iteration,
          code: iterationContext.code,
          domain: brief.domain,
          score: iterationContext.evaluation.score,
          timestamp: new Date(iterationContext.timestamp)
        };
        if (this.currentSession) { this.currentSession.iterations.push(iteration); }
      },
      onSuggestion: (suggestion: Suggestion) => {
        this.recordMessage('system', `[Suggestion] ${suggestion.title}: ${suggestion.description}`);
        void this.applySuggestion(suggestion);
      },
      guidanceEngine: this.guidance,
      collabDomain: brief.domain as import('../types/domains.js').Domain,
      maxIterations,
      timeoutMinutes: 10,
      project: this.currentSession.id,
      galleryDir: 'gallery'
    });
    this.recordMessage('system', `Generation complete: ${result.reason} (${result.iterations} iterations, score: ${result.finalScore.toFixed(2)})`);
  }
  async applySuggestion(suggestion: Suggestion): Promise<void> {
    if (!suggestion.action) return;
    const session = this.currentSession;
    try {
      await suggestion.action();
    } catch {
      Logger.warn('ConversationManager', 'Suggestion action failed; generation will continue.', { type: suggestion.type });
      if (session && this.currentSession === session) {
        this.recordMessage('system', `[Suggestion failed] ${suggestion.title}: action could not be applied. Generation will continue.`);
      }
    }
  }
  private generateUniqueId(): string {
    return `session-${Date.now()}-${Math.random().toString(36).substring(2, 11)}`;
  }
  appendMessage(role: ConversationMessage['role'], content: string): ConversationMessage { return this.recordMessage(role, content); }
  getCurrentSessionMessages(): ConversationMessage[] {
    if (!this.currentSession) return [];
    const session = this.sessionHistory.find(s => s.sessionId === this.currentSession?.id);
    return (session?.messages ?? []).map(message => ({ ...message, timestamp: new Date(message.timestamp), metadata: message.metadata ? { ...message.metadata } : undefined, }));
  }
  getConversationContext(options: { excludeLatest?: boolean } = {}): string {
    const messages = options.excludeLatest ? this.getCurrentSessionMessages().slice(0, -1) : this.getCurrentSessionMessages();
    if (messages.length === 0) return '';
    return messages
      .map((message) => `${message.role}: ${message.content}`)
      .join('\n\n') + '\n\n';
  }
  private recordMessage(role: 'user' | 'assistant' | 'system', content: string): ConversationMessage {
    const message: ConversationMessage = { id: this.generateUniqueId(), role, content, timestamp: new Date() };
    let session = this.sessionHistory.find(s => s.sessionId === this.currentSession?.id);
    if (!session) {
      if (!this.currentSession) { throw new Error('Cannot record message: no active session'); }
      session = { sessionId: this.currentSession.id, createdAt: new Date(), messages: [] };
      this.sessionHistory.push(session);
    }
    session.messages.push(message);
    return message;
  }
  private updateAnswers(message: string): void {
    const phaseQuestions: Record<InterviewPhase, string[]> = { greeting: ['intent'], discovery: ['context', 'mood', 'references', 'constraints', 'audioPreference', 'aestheticPreset'], confirm: ['confirmed'], generating: [] };
    const currentQuestions = phaseQuestions[this.interviewPhase];
    for (const questionId of currentQuestions) {
      if (!this.interviewAnswers.has(questionId)) {
        this.interviewAnswers.set(questionId, message);
        break;
      }
    }
  }
  private async advancePhase(nextQuestion: InterviewQuestion | null): Promise<AgentResponse> {
    const phaseOrder: InterviewPhase[] = ['greeting', 'discovery', 'confirm', 'generating'];
    const currentIndex = phaseOrder.indexOf(this.interviewPhase);
    if (!nextQuestion) {
      if (currentIndex < phaseOrder.length - 1) {
        const nextPhase = phaseOrder[currentIndex + 1];
        this.interviewPhase = nextPhase;
        const nextPhaseQuestion = getNextQuestion(nextPhase, this.interviewAnswers);
        if (nextPhaseQuestion) { return { message: nextPhaseQuestion.question, type: 'question', nextPhase }; }
        if (nextPhase === 'generating') {
          const brief = this.buildCreativeBrief();
          await this.generateFromBrief(brief);
          return { message: 'Generating your creation...', type: 'generating', nextPhase };
        }
      }
      return { message: 'Interview complete', type: 'info' };
    }
    if (nextQuestion.phase !== this.interviewPhase) {
      const nextPhase = nextQuestion.phase;
      this.interviewPhase = nextPhase;
      if (nextPhase === 'generating') {
        const brief = this.buildCreativeBrief();
        await this.generateFromBrief(brief);
        return { message: nextQuestion.question, type: 'generating', nextPhase };
      }
      return { message: nextQuestion.question, type: 'question', nextPhase };
    }
    return { message: nextQuestion.question, type: 'question' };
  }
}
