import type { ProductMode } from './ProductMode.js';
export interface WorkspaceConfig {
  name: string;
  createdAt: string;
  updatedAt: string;
  mode?: ProductMode;
  skillPreferences?: string[];
  favorites?: string[];
  sessionIds?: string[];
}
export class WorkspaceManager {
  private workspaces = new Map<string, WorkspaceConfig>();
  private activeWorkspace: string | null = null;
  create(name: string): WorkspaceConfig | undefined {
    if (this.workspaces.has(name)) return undefined;
    const now = new Date().toISOString();
    const config: WorkspaceConfig = { name, createdAt: now, updatedAt: now, skillPreferences: [], favorites: [], sessionIds: [], };
    this.workspaces.set(name, config);
    return config;
  }
  get(name: string): WorkspaceConfig | undefined { return this.workspaces.get(name); }
  switchTo(name: string): WorkspaceConfig | undefined {
    if (!this.workspaces.has(name)) return undefined;
    this.activeWorkspace = name;
    return this.workspaces.get(name);
  }
  getActive(): WorkspaceConfig | undefined {
    if (!this.activeWorkspace) return undefined;
    return this.workspaces.get(this.activeWorkspace);
  }
  get activeName(): string | null { return this.activeWorkspace; }
  list(): string[] { return [...this.workspaces.keys()]; }
  listConfigs(): WorkspaceConfig[] { return [...this.workspaces.values()].sort( (a, b) => b.updatedAt.localeCompare(a.updatedAt), ); }
  setMode(name: string, mode: ProductMode): boolean {
    const ws = this.workspaces.get(name);
    if (!ws) return false;
    ws.mode = mode;
    ws.updatedAt = new Date().toISOString();
    return true;
  }
  addSession(workspaceName: string, sessionId: string): boolean {
    const ws = this.workspaces.get(workspaceName);
    if (!ws) return false;
    if (!ws.sessionIds) ws.sessionIds = [];
    if (!ws.sessionIds.includes(sessionId)) {
      ws.sessionIds.push(sessionId);
      ws.updatedAt = new Date().toISOString();
    }
    return true;
  }
  addFavorite(workspaceName: string, artifactRef: string): boolean {
    const ws = this.workspaces.get(workspaceName);
    if (!ws) return false;
    if (!ws.favorites) ws.favorites = [];
    if (!ws.favorites.includes(artifactRef)) {
      ws.favorites.push(artifactRef);
      ws.updatedAt = new Date().toISOString();
    }
    return true;
  }
  get count(): number { return this.workspaces.size; }
}
