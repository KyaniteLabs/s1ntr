import fs from 'fs/promises';
import path from 'path';
import os from 'os';
import { writeFileAtomic } from '../utils/atomicWrite.js';
import { withFileLock } from '../utils/fileLock.js';
import { Logger } from '../utils/Logger.js';

interface HistoryEntry {
  prompt: string;
  timestamp: number;
}

interface HistoryData {
  recent: HistoryEntry[];
  favorites: string[];
}

const DEFAULT_HISTORY_PATH = path.join(os.homedir(), '.sinter', 'history.json');
const MAX_RECENT = 50;

export class PromptHistory {
  private filePath: string;

  constructor(filePath: string = DEFAULT_HISTORY_PATH) {
    this.filePath = filePath;
  }

  /**
   * Validate that data conforms to HistoryData structure
   */
  private isValidHistoryData(data: unknown): data is HistoryData {
    if (typeof data !== 'object' || data === null) return false;
    const obj = data as Record<string, unknown>;
    
    // Check recent array
    if (!Array.isArray(obj.recent)) return false;
    for (const entry of obj.recent) {
      if (typeof entry !== 'object' || entry === null) return false;
      const entryObj = entry as Record<string, unknown>;
      if (typeof entryObj.prompt !== 'string') return false;
      if (typeof entryObj.timestamp !== 'number') return false;
    }
    
    // Check favorites array
    if (!Array.isArray(obj.favorites)) return false;
    for (const fav of obj.favorites) {
      if (typeof fav !== 'string') return false;
    }
    
    return true;
  }

  /**
   * Load history from file
   */
  private async loadData(forUpdate = false): Promise<HistoryData> {
    try {
      const content = await fs.readFile(this.filePath, 'utf-8');
      const parsed = JSON.parse(content) as unknown;
      
      if (!this.isValidHistoryData(parsed)) {
        throw new Error('Invalid history data structure');
      }
      
      return parsed;
    } catch (err) {
      // First run: no history file yet is normal, not a warning with a stack trace.
      if ((err as NodeJS.ErrnoException)?.code === 'ENOENT') return { recent: [], favorites: [] };
      if (forUpdate) throw err;
      Logger.warn('PromptHistory', 'Failed to load history, using defaults:', err);
      return { recent: [], favorites: [] };
    }
  }

  /**
   * Update both lists under a single lock shared with other CLI processes.
   * @throws Error if save fails
   */
  private async update(mutate: (data: HistoryData) => boolean): Promise<void> {
    try {
      const dir = path.dirname(this.filePath);
      await fs.mkdir(dir, { recursive: true });
      await withFileLock(this.filePath + '.lock', async () => {
        const data = await this.loadData(true);
        if (mutate(data)) await writeFileAtomic(this.filePath, JSON.stringify(data, null, 2), { mode: 0o600 });
      });
    } catch (error) {
      const message = error instanceof Error ? error.message : 'Unknown error';
      throw new Error(`Failed to save prompt history: ${message}`, { cause: error });
    }
  }

  /**
   * Add a prompt to recent history
   */
  async add(prompt: string): Promise<void> {
    await this.update(data => {
      data.recent = data.recent.filter(e => e.prompt !== prompt);
      data.recent.unshift({ prompt, timestamp: Date.now() });
      data.recent = data.recent.slice(0, MAX_RECENT);
      return true;
    });
  }

  /**
   * Get recent prompts (just strings)
   */
  async getRecent(limit: number = 10): Promise<string[]> {
    const data = await this.loadData();
    return data.recent.slice(0, limit).map(e => e.prompt);
  }

  /**
   * Get recent history entries with timestamps
   */
  async getEntries(limit: number = 10): Promise<HistoryEntry[]> {
    const data = await this.loadData();
    return data.recent.slice(0, limit);
  }

  /**
   * Add a prompt to favorites
   */
  async addFavorite(prompt: string): Promise<void> {
    await this.update(data => {
      if (data.favorites.includes(prompt)) return false;
      data.favorites.push(prompt);
      return true;
    });
  }

  /**
   * Get all favorite prompts
   */
  async getFavorites(): Promise<string[]> {
    const data = await this.loadData();
    return data.favorites;
  }

  /**
   * Remove a prompt from favorites
   */
  async removeFavorite(prompt: string): Promise<void> {
    await this.update(data => {
      if (!data.favorites.includes(prompt)) return false;
      data.favorites = data.favorites.filter(f => f !== prompt);
      return true;
    });
  }

}
