import fs from 'fs/promises';
import path from 'path';
import os from 'os';
import { withFileLock } from '../utils/fileLock.js';
import { readValidatedJson, writeValidatedJson } from '../utils/safeJsonStore.js';
interface HistoryEntry { prompt: string; timestamp: number; }
interface HistoryData { recent: HistoryEntry[]; favorites: string[]; }
const DEFAULT_HISTORY_PATH = path.join(os.homedir(), '.sinter', 'history.json');
const MAX_RECENT = 50;
function parseHistoryData(data: unknown): HistoryData {
  if (typeof data !== 'object' || data === null || Array.isArray(data)) {
    throw new SyntaxError('Invalid history data structure');
  }
  const obj = data as Record<string, unknown>;
  if (!Array.isArray(obj.recent)) throw new SyntaxError('Invalid history recent array');
  for (const entry of obj.recent) {
    if (typeof entry !== 'object' || entry === null || Array.isArray(entry)) {
      throw new SyntaxError('Invalid history entry');
    }
    const entryObj = entry as Record<string, unknown>;
    if (typeof entryObj.prompt !== 'string' || typeof entryObj.timestamp !== 'number' || !Number.isFinite(entryObj.timestamp)) {
      throw new SyntaxError('Invalid history entry fields');
    }
  }
  if (!Array.isArray(obj.favorites) || !obj.favorites.every((fav) => typeof fav === 'string')) {
    throw new SyntaxError('Invalid history favorites array');
  }
  return obj as unknown as HistoryData;
}
export class PromptHistory {
  private filePath: string;
  constructor(filePath: string = DEFAULT_HISTORY_PATH) { this.filePath = filePath; }
  private async loadData(holdsLock = false): Promise<HistoryData> {
    return readValidatedJson(this.filePath, parseHistoryData, () => ({ recent: [], favorites: [] }), { tag: 'PromptHistory', holdsLock });
  }
  private async mutate(fn: (data: HistoryData) => boolean): Promise<void> {
    try {
      await fs.mkdir(path.dirname(this.filePath), { recursive: true });
      await withFileLock(`${this.filePath}.lock`, async () => {
        const data = await this.loadData(true);
        if (!fn(data)) return;
        await writeValidatedJson(this.filePath, data, parseHistoryData, { holdsLock: true, indent: 2 });
      });
    } catch (error) {
      const message = error instanceof Error ? error.message : 'Unknown error';
      throw new Error(`Failed to save prompt history: ${message}`, { cause: error });
    }
  }
  async add(prompt: string): Promise<void> {
    await this.mutate((data) => {
      data.recent = data.recent.filter(e => e.prompt !== prompt);
      data.recent.unshift({ prompt, timestamp: Date.now() });
      if (data.recent.length > MAX_RECENT) { data.recent = data.recent.slice(0, MAX_RECENT); }
      return true;
    });
  }
  async getRecent(limit: number = 10): Promise<string[]> {
    const data = await this.loadData();
    return data.recent.slice(0, limit).map(e => e.prompt);
  }
  async getEntries(limit: number = 10): Promise<HistoryEntry[]> {
    const data = await this.loadData();
    return data.recent.slice(0, limit);
  }
  async addFavorite(prompt: string): Promise<void> {
    await this.mutate((data) => {
      if (data.favorites.includes(prompt)) return false;
      data.favorites.push(prompt);
      return true;
    });
  }
  async getFavorites(): Promise<string[]> {
    const data = await this.loadData();
    return data.favorites;
  }
  async removeFavorite(prompt: string): Promise<void> {
    await this.mutate((data) => {
      const next = data.favorites.filter(f => f !== prompt);
      if (next.length === data.favorites.length) return false;
      data.favorites = next;
      return true;
    });
  }
}
