import { writeFileSync, readFileSync, readdirSync, mkdirSync, existsSync } from 'fs';
import { writeFileAtomicSync } from '../utils/atomicWrite.js';
import { join } from 'path';
import { homedir } from 'os';
import { Logger } from '../utils/Logger.js';
import { hasFence } from '../llm/ModelOutput.js';
export type ThinkingSource = 'generator' | 'harness' | 'user';
export interface SeparatedThinking {
  id: string;
  timestamp: string;
  source: ThinkingSource;
  model: string;
  domain?: string;
  context: 'generation' | 'adaptation' | 'diagnosis' | 'improvement';
  thinking: string;
  code?: string;
  outcome?: 'success' | 'failure' | 'partial';
  insights?: string[];
  actionItems?: string[];
}
export class ThinkingMiner {
  mineGeneratorThinking(thinking: string): { insights: string[]; actionItems: string[]; patterns: string[]; } {
    const insights: string[] = [];
    const actionItems: string[] = [];
    const patterns: string[] = [];
    if (/confused|unclear|not sure|don't know/i.test(thinking)) {
      insights.push('Model confusion detected - prompt may be ambiguous');
      actionItems.push('Add clearer examples to prompt');
      patterns.push('confusion');
    }
    if (/optimization|performance|efficiency|scaling/i.test(thinking)) {
      insights.push('Model over-engineering for simple task');
      actionItems.push('Add "keep it simple" constraint');
      patterns.push('over_engineering');
    }
    if (/three\.js|webgl|shader/i.test(thinking) && !thinking.includes('p5')) {
      insights.push('Model thinking about wrong technology');
      actionItems.push('Clarify domain requirements');
      patterns.push('wrong_domain_thoughts');
    }
    if (hasFence(thinking)) {
      insights.push('Model putting code in thinking tags');
      actionItems.push('Add "output code after thinking" instruction');
      patterns.push('code_in_thinking');
    }
    if (/maybe|perhaps|could|might|possibly/i.test(thinking)) {
      insights.push('Model uncertain - lacks confidence');
      actionItems.push('Add "be confident" instruction');
      patterns.push('uncertainty');
    }
    if (/reconsider|on second thought|actually|wait/i.test(thinking)) {
      const matches = thinking.match(/(reconsider|on second thought|actually)/gi);
      if (matches && matches.length > 2) {
        insights.push('Model stuck in analysis paralysis');
        actionItems.push('Add "be decisive" instruction');
        patterns.push('infinite_reconsideration');
      }
    }
    return { insights, actionItems, patterns };
  }
  mineHarnessThinking(thinking: string): { insights: string[]; actionItems: string[]; systemChanges: string[]; } {
    const insights: string[] = [];
    const actionItems: string[] = [];
    const systemChanges: string[] = [];
    if (/architecture|refactor|restructure/i.test(thinking)) {
      insights.push('Harness identified architectural issue');
      systemChanges.push('Consider architectural change');
    }
    if (/pattern|always|every time|consistently/i.test(thinking)) {
      insights.push('Harness detected recurring pattern');
      actionItems.push('Create automated fix for pattern');
    }
    if (/need a tool|should add|missing tool/i.test(thinking)) {
      const toolMatch = thinking.match(/tool\s+(?:for|to)?\s+(\w+)/i);
      if (toolMatch) {
        insights.push(`Harness suggests new tool: ${toolMatch[1]}`);
        actionItems.push(`Create ${toolMatch[1]} tool`);
      }
    }
    if (/prompt|instruction|tell the model/i.test(thinking)) {
      insights.push('Harness identified prompt issue');
      actionItems.push('Update prompt template');
    }
    if (/validation|check|verify|test/i.test(thinking)) {
      insights.push('Harness identified validation gap');
      actionItems.push('Add validation step');
    }
    return { insights, actionItems, systemChanges };
  }
}
export class ThinkingRepository {
  private baseDir: string;
  private miner: ThinkingMiner;
  constructor(baseDir: string = join(homedir(), '.sinter', 'thinking-traces')) {
    this.baseDir = baseDir;
    this.miner = new ThinkingMiner();
    this.ensureDirs();
  }
  private ensureDirs(): void {
    const sources: ThinkingSource[] = ['generator', 'harness', 'user'];
    for (const source of sources) {
      const dir = join(this.baseDir, source);
      if (!existsSync(dir)) { mkdirSync(dir, { recursive: true }); }
    }
  }
  storeGeneratorThinking(params: { model: string; domain: string; thinking: string; code?: string; outcome?: 'success' | 'failure' | 'partial'; prompt?: string; }): SeparatedThinking {
    const mined = this.miner.mineGeneratorThinking(params.thinking);
    const entry: SeparatedThinking = {
      id: `${Date.now()}-${Math.random().toString(36).substr(2, 9)}`,
      timestamp: new Date().toISOString(),
      source: 'generator',
      model: params.model,
      domain: params.domain,
      context: 'generation',
      thinking: params.thinking,
      code: params.code,
      outcome: params.outcome,
      insights: mined.insights,
      actionItems: mined.actionItems,
    };
    this.saveEntry(entry);
    return entry;
  }
  storeHarnessThinking(params: { model: string; thinking: string; context: 'adaptation' | 'diagnosis' | 'improvement'; failureId?: string; }): SeparatedThinking {
    const mined = this.miner.mineHarnessThinking(params.thinking);
    const entry: SeparatedThinking = {
      id: `${Date.now()}-${Math.random().toString(36).substr(2, 9)}`,
      timestamp: new Date().toISOString(),
      source: 'harness',
      model: params.model,
      context: params.context,
      thinking: params.thinking,
      insights: mined.insights,
      actionItems: mined.actionItems,
    };
    this.saveEntry(entry);
    return entry;
  }
  private saveEntry(entry: SeparatedThinking): void {
    const dir = join(this.baseDir, entry.source);
    const filename = `${entry.id}.json`;
    const filepath = join(dir, filename);
    writeFileAtomicSync(filepath, JSON.stringify(entry, null, 2));
    const logFile = join(dir, `${entry.timestamp.slice(0, 10)}.jsonl`);
    const logLine = JSON.stringify(entry) + '\n';
    writeFileSync(logFile, logLine, { flag: 'a' });
  }
  getRecentInsights(source: ThinkingSource, limit: number = 10): { insight: string; actionItem: string; timestamp: string; }[] {
    const dir = join(this.baseDir, source);
    if (!existsSync(dir)) { return []; }
    const results: { insight: string; actionItem: string; timestamp: string }[] = [];
    try {
      const files = readdirSync(dir).filter(f => f.endsWith('.json'));
      for (const file of files) {
        try {
          const raw = readFileSync(join(dir, file), 'utf-8');
          const parsed: unknown = JSON.parse(raw);
          if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) continue;
          const entry = parsed as Partial<SeparatedThinking>;
          if (typeof entry.timestamp !== 'string') continue;
          if (entry.insights !== undefined && (!Array.isArray(entry.insights) || !entry.insights.every((x) => typeof x === 'string'))) continue;
          if (entry.actionItems !== undefined && (!Array.isArray(entry.actionItems) || !entry.actionItems.every((x) => typeof x === 'string'))) continue;
          const insights = entry.insights ?? [];
          const actionItems = entry.actionItems ?? [];
          for (let i = 0; i < insights.length; i++) { results.push({ insight: insights[i], actionItem: actionItems[i] || '', timestamp: entry.timestamp, }); }
        } catch (err) {
          Logger.debug('ThinkingSeparation', `Skipping malformed file:`, err);
        }
      }
    } catch (err) {
      Logger.debug('ThinkingSeparation', 'Directory read failed:', err);
      return [];
    }
    results.sort((a, b) => b.timestamp.localeCompare(a.timestamp));
    return results.slice(0, limit);
  }
  getActionableItems(): Map<ThinkingSource, string[]> {
    const items = new Map<ThinkingSource, string[]>();
    const sources: ThinkingSource[] = ['generator', 'harness'];
    for (const source of sources) {
      const collected: string[] = [];
      const dir = join(this.baseDir, source);
      if (!existsSync(dir)) {
        items.set(source, collected);
        continue;
      }
      try {
        const files = readdirSync(dir).filter(f => f.endsWith('.json'));
        for (const file of files) {
          try {
            const raw = readFileSync(join(dir, file), 'utf-8');
            const parsed: unknown = JSON.parse(raw);
            if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) continue;
            const entry = parsed as Partial<SeparatedThinking>;
            if (Array.isArray(entry.actionItems) && entry.actionItems.length > 0 && entry.actionItems.every((x) => typeof x === 'string')) { collected.push(...entry.actionItems); }
          } catch (err) {
            Logger.debug('ThinkingSeparation', `Skipping malformed file:`, err);
          }
        }
      } catch (err) { Logger.debug('ThinkingSeparation', 'Directory read failed:', err); }
      items.set(source, collected);
    }
    return items;
  }
}
export const thinkingMiner = new ThinkingMiner();
export const thinkingRepository = new ThinkingRepository();
