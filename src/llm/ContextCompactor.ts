import type { LLMClient } from './LLMClient.js';
import { CapabilityRegistry } from './CapabilityRegistry.js';
import { Logger } from '../utils/Logger.js';
import { TRUNCATE_MEDIUM } from '../constants/limits.js';
interface CompactorMessage { role: 'system' | 'user' | 'assistant'; content: string; timestamp?: string; }
interface CompactorOptions { maxMessages?: number; recentThreshold?: number; llmClient?: LLMClient; tokenThresholdRatio?: number; }
export class ContextCompactor {
  private maxMessages: number;
  private recentThreshold: number;
  private llmClient?: LLMClient;
  private tokenThresholdRatio: number;
  constructor(options: CompactorOptions = {}) {
    this.maxMessages = options.maxMessages || 20;
    this.recentThreshold = options.recentThreshold || 10;
    this.llmClient = options.llmClient;
    this.tokenThresholdRatio = options.tokenThresholdRatio || 0.65;
  }
  async compact(messages: CompactorMessage[]): Promise<CompactorMessage[]> {
    if (messages.length <= this.maxMessages) { return messages; }
    const systemMsgIndex = messages.findIndex(m => m.role === 'system');
    const systemMsg = systemMsgIndex >= 0 ? messages[systemMsgIndex] : null;
    const recentMsgs = messages.slice(-this.recentThreshold);
    const startIdx = systemMsgIndex >= 0 ? systemMsgIndex + 1 : 0;
    const endIdx = messages.length - this.recentThreshold;
    const middleMsgs = messages.slice(startIdx, endIdx);
    if (middleMsgs.length === 0) { return systemMsg ? [systemMsg, ...recentMsgs] : recentMsgs; }
    const summary = await this.summarize(middleMsgs);
    const result: CompactorMessage[] = [];
    if (systemMsg) { result.push(systemMsg); }
    if (summary) {
      result.push({
        role: 'system',
        content: `Previous conversation summary: ${summary}`,
        timestamp: new Date().toISOString(),
      });
    }
    result.push(...recentMsgs);
    return result;
  }
  private async summarize(messages: CompactorMessage[]): Promise<string> {
    if (!this.llmClient) { return this.extractiveSummary(messages); }
    try {
      const conversation = messages
        .map(m => `${m.role}: ${m.content.slice(0, TRUNCATE_MEDIUM)}`)
        .join('\n\n');
      const prompt = `Summarize this conversation briefly (2-3 sentences). Focus on key topics, decisions, and context needed to continue:\n\n${conversation}`;
      const response = await this.llmClient.complete({ prompt, maxTokens: 150, temperature: 0.3, });
      if (response.success && response.text) { return response.text.trim(); }
    } catch (err) { Logger.warn('ContextCompactor', 'LLM summarization failed, falling back to extractive summary:', err); }
    return this.extractiveSummary(messages);
  }
  private extractiveSummary(messages: CompactorMessage[]): string {
    const keyPoints: string[] = [];
    for (const msg of messages) {
      const content = msg.content.slice(0, 200);
      const firstSentence = content.split(/[.!?]/)[0];
      if (firstSentence.length > 20) {
        keyPoints.push(`${msg.role} discussed: ${firstSentence.trim()}`);
      }
      if (keyPoints.length >= 3) break;
    }
    return keyPoints.join('; ') || 'Previous conversation about creative coding';
  }
  needsCompaction(messages: CompactorMessage[]): boolean {
    if (messages.length > this.maxMessages) { return true; }
    if (this.llmClient) {
      const estimatedTokens = this.estimateTokens(messages);
      const contextWindow = CapabilityRegistry.getCapabilities(this.llmClient.getConfig().model).maxContextTokens;
      return estimatedTokens >= Math.floor(contextWindow * this.tokenThresholdRatio);
    }
    return false;
  }
  getStats(messages: CompactorMessage[], compacted: CompactorMessage[]) {
    const originalEstimatedTokens = this.estimateTokens(messages);
    const compactedEstimatedTokens = this.estimateTokens(compacted);
    return {
      originalCount: messages.length,
      compactedCount: compacted.length,
      reduction: messages.length - compacted.length,
      reductionPercent: Math.round(((messages.length - compacted.length) / messages.length) * 100),
      originalEstimatedTokens,
      compactedEstimatedTokens,
    };
  }
  private estimateTokens(messages: CompactorMessage[]): number {
    const totalChars = messages.reduce((sum, m) => sum + m.content.length, 0);
    return Math.ceil(totalChars / 4);
  }
}
