import { SessionGraph } from './SessionGraph.js';
import type { SinterFS } from '../fs/SinterFS.js';
export interface SessionEntry { sessionId: string; createdAt: string; updatedAt: string; turnCount: number; lastIntent?: string; }
export class SessionResumer {
  private graphs = new Map<string, SessionGraph>();
  register(sessionId: string, graph: SessionGraph): void { this.graphs.set(sessionId, graph); }
  hydrate(fs: SinterFS): number {
    let loaded = 0;
    for (const name of fs.listManifests('session')) {
      const match = name.match(/^session\/(.+)\/manifest$/);
      if (!match) continue;
      const sessionId = match[1];
      if (this.graphs.has(sessionId)) continue;
      const graph = SessionGraph.load(fs, sessionId);
      if (graph) {
        this.graphs.set(sessionId, graph);
        loaded++;
      }
    }
    return loaded;
  }
  listSessions(): SessionEntry[] {
    const entries: SessionEntry[] = [];
    for (const [, graph] of this.graphs) {
      const manifest = graph.getManifest();
      entries.push({ sessionId: manifest.sessionId, createdAt: manifest.createdAt, updatedAt: manifest.updatedAt, turnCount: manifest.turnCount, lastIntent: manifest.lastIntent, });
    }
    return entries.sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
  }
  getSession(sessionId: string): SessionGraph | undefined { return this.graphs.get(sessionId); }
  remove(sessionId: string): boolean { return this.graphs.delete(sessionId); }
  get sessionCount(): number { return this.graphs.size; }
}
