import { type RoutineStage, type AgoraMessage, type AgoraResult, createMessage, summarizeExchange, } from './AgoraProtocol.js';
export interface ChannelConfig { maxHistory?: number; compressThreshold?: number; }
export interface ExchangeRecord { round: number; messages: AgoraMessage[]; result?: AgoraResult; }
export interface ChannelStats { totalMessages: number; roundsTracked: number; compressionRatio: number; }
const DEFAULT_CHANNEL_CONFIG: Required<ChannelConfig> = { maxHistory: 50, compressThreshold: 3, };
export class RoutineChannel {
  private readonly maxHistory: number;
  private readonly compressThreshold: number;
  private readonly history = new Map<number, ExchangeRecord>();
  private compressedCount = 0;
  constructor(config?: ChannelConfig) {
    const resolved = { ...DEFAULT_CHANNEL_CONFIG, ...config };
    this.maxHistory = resolved.maxHistory;
    this.compressThreshold = resolved.compressThreshold;
  }
  broadcast(
    fromId: string, stage: RoutineStage, content: string, round: number, recipientIds: string[] = [],
  ): AgoraMessage {
    const msg = createMessage(fromId, recipientIds, stage, content, round);
    this.storeMessage(round, msg);
    return msg;
  }
  directMessage(
    fromId: string, toId: string, stage: RoutineStage, content: string, round: number,
  ): AgoraMessage {
    const msg = createMessage(fromId, [toId], stage, content, round);
    this.storeMessage(round, msg);
    return msg;
  }
  getHistory(round?: number): ExchangeRecord[] {
    if (round !== undefined) {
      const record = this.history.get(round);
      return record ? [record] : [];
    }
    return [...this.history.values()].sort((a, b) => a.round - b.round);
  }
  getCompressedExchange(round: number): AgoraResult | undefined {
    const record = this.history.get(round);
    if (!record || record.messages.length < this.compressThreshold) { return undefined; }
    return summarizeExchange(record.messages);
  }
  clear(): void {
    this.history.clear();
    this.compressedCount = 0;
  }
  stats(): ChannelStats {
    let totalMessages = 0;
    let roundsWithCompression = 0;
    for (const record of this.history.values()) {
      totalMessages += record.messages.length;
      if (record.messages.length >= this.compressThreshold) { roundsWithCompression++; }
    }
    const compressionRatio = roundsWithCompression > 0 ? totalMessages / roundsWithCompression : totalMessages;
    return { totalMessages, roundsTracked: this.history.size, compressionRatio, };
  }
  private storeMessage(round: number, msg: AgoraMessage): void {
    let record = this.history.get(round);
    if (!record) {
      record = { round, messages: [] };
      this.history.set(round, record);
    }
    record.messages.push(msg);
    this.evictIfNeeded();
  }
  private evictIfNeeded(): void {
    while (this.history.size > this.maxHistory) {
      const oldestRound = Math.min(...this.history.keys());
      const evicted = this.history.get(oldestRound);
      if (evicted && evicted.messages.length >= this.compressThreshold) { this.compressedCount++; }
      this.history.delete(oldestRound);
    }
  }
}
