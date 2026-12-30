import type { SinterFS } from '../fs/index.js';
export interface SessionTurnRecord {
  turnId: string;
  input: string;
  intent: string;
  delegatedTo: string;
  response: string;
  durationMs: number;
  artifactRefs?: string[];
  taskRefs?: string[];
  model?: string;
  timestamp: string;
}
export interface SessionManifest { sessionId: string; createdAt: string; updatedAt: string; turnCount: number; lastIntent?: string; lastDelegatedTo?: string; }
export class SessionGraph {
  private turns: SessionTurnRecord[] = [];
  private manifest: SessionManifest;
  constructor(
    private readonly sessionId: string, private readonly fs?: SinterFS,
  ) {
    const now = new Date().toISOString();
    this.manifest = { sessionId, createdAt: now, updatedAt: now, turnCount: 0, };
  }
  static load(fs: SinterFS, sessionId: string): SessionGraph | null {
    const manifestData = fs.readManifest(`session/${sessionId}/manifest`);
    if (!manifestData) return null;
    const graph = new SessionGraph(sessionId, fs);
    graph.manifest = manifestData as unknown as SessionManifest;
    const turns: SessionTurnRecord[] = [];
    for (const name of fs.listManifests(`session/${sessionId}/turn`)) {
      const data = fs.readManifest(name);
      if (data) turns.push(data as unknown as SessionTurnRecord);
    }
    turns.sort((a, b) => a.timestamp.localeCompare(b.timestamp));
    graph.turns = turns;
    return graph;
  }
  recordTurn(turn: Omit<SessionTurnRecord, 'timestamp'>): SessionTurnRecord {
    const fullTurn: SessionTurnRecord = { ...turn, timestamp: new Date().toISOString(), };
    this.turns.push(fullTurn);
    this.manifest.turnCount = this.turns.length;
    this.manifest.updatedAt = fullTurn.timestamp;
    this.manifest.lastIntent = fullTurn.intent;
    this.manifest.lastDelegatedTo = fullTurn.delegatedTo;
    if (this.fs) {
      this.persistTurn(fullTurn);
      this.persistManifest();
    }
    return fullTurn;
  }
  getTurns(): SessionTurnRecord[] { return [...this.turns]; }
  getManifest(): SessionManifest { return { ...this.manifest }; }
  getTurn(turnId: string): SessionTurnRecord | undefined { return this.turns.find(t => t.turnId === turnId); }
  getTurnsByIntent(intent: string): SessionTurnRecord[] { return this.turns.filter(t => t.intent === intent); }
  getTurnsByDelegation(target: string): SessionTurnRecord[] { return this.turns.filter(t => t.delegatedTo === target); }
  getAllArtifactRefs(): string[] { return this.turns.flatMap(t => t.artifactRefs ?? []); }
  getAllTaskRefs(): string[] { return this.turns.flatMap(t => t.taskRefs ?? []); }
  private persistTurn(turn: SessionTurnRecord): void {
    if (!this.fs) return;
    const name = `session/${this.sessionId}/turn/${turn.turnId}`;
    this.fs.writeManifest(name, turn as unknown as Record<string, unknown>);
  }
  private persistManifest(): void {
    if (!this.fs) return;
    const name = `session/${this.sessionId}/manifest`;
    this.fs.writeManifest(name, this.manifest as unknown as Record<string, unknown>);
  }
}
