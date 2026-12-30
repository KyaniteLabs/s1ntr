import fs from 'fs/promises';
import { writeFileAtomic } from '../utils/atomicWrite.js';
import { withFileLock } from '../utils/fileLock.js';
import { normalizePath, assertSafeSegment } from '../utils/normalizePath.js';
import { Logger } from '../utils/Logger.js';
import { CodeValidator } from '../core/CodeValidator.js';
import type { SwarmResult } from '../swarm/types.js';
export interface Iteration { version: number; code: string; timestamp: string; }
export interface OrganismIteration { version: number; type: 'organism'; musicCode: string; visualCode: string; timestamp: string; }
export interface VideoIteration { version: number; type: 'video'; code: string; videoPath: string; domain: 'revideo' | 'hyperframes'; timestamp: string; }
export interface CompositionIteration { version: number; type: 'composition'; code: string; title: string; layers: string[]; timestamp: string; }
export type GalleryIteration = Iteration | OrganismIteration | VideoIteration | CompositionIteration;
export function parseVersionContent(raw: string, version: number, timestamp: string): GalleryIteration | null {
  const trimmed = raw.trim();
  if (!trimmed) return null;
  try {
    const data = JSON.parse(trimmed);
    if (data && typeof data === 'object') {
      if (data.type === 'organism' && data.musicCode != null && data.visualCode != null) { return { version, type: 'organism', musicCode: String(data.musicCode), visualCode: String(data.visualCode), timestamp, }; }
      if (data.type === 'video' && data.videoPath != null && data.domain != null) { return { version, type: 'video', code: String(data.code ?? ''), videoPath: String(data.videoPath), domain: data.domain, timestamp, }; }
      if (data.type === 'composition' && (data.code != null || data.html != null)) {
        return {
          version,
          type: 'composition',
          code: String(data.code ?? data.html ?? ''),
          title: String(data.title ?? 'Composition'),
          layers: Array.isArray(data.layers) ? data.layers.map(String) : [],
          timestamp,
        };
      }
    }
  } catch {
    // Not JSON or invalid — treat as p5 code
  }
  return { version, code: raw, timestamp };
}
export class Gallery {
  private readonly galleryDir: string;
  constructor(galleryDir: string = 'gallery') { this.galleryDir = galleryDir; }
  async saveIteration(project: string, version: number, code: string, date = new Date()): Promise<void> {
    if (!project || typeof project !== 'string' || project.trim() === '') { throw new Error('Project name is required and must be a non-empty string'); }
    assertSafeSegment(project.trim(), 'Project name');
    if (!version || typeof version !== 'number' || version <= 0 || !Number.isInteger(version)) { throw new Error('Version must be a positive integer'); }
    if (!code || typeof code !== 'string' || code.trim() === '') { throw new Error('Code is required and must be a non-empty string'); }
    const dateStr = date.toISOString().split('T')[0];
    const projectDirName = `${dateStr}--${project.trim()}`;
    const projectDir = normalizePath(this.galleryDir, projectDirName);
    try {
      await fs.mkdir(projectDir, { recursive: true });
    } catch (error) {
      throw new Error(`Failed to create project directory: ${error instanceof Error ? error.message : 'Unknown error'}`);
    }
    const filename = `v${version}.js`;
    const filepath = normalizePath(projectDir, filename);
    try {
      await fs.writeFile(filepath, code, 'utf-8');
    } catch (error) {
      throw new Error(`Failed to save iteration: ${error instanceof Error ? error.message : 'Unknown error'}`);
    }
  }
  async saveVideoIteration(
    project: string, version: number, code: string, videoPath: string, domain: 'revideo' | 'hyperframes',
  ): Promise<void> {
    if (!project || typeof project !== 'string' || project.trim() === '') { throw new Error('Project name is required and must be a non-empty string'); }
    assertSafeSegment(project.trim(), 'Project name');
    if (!version || typeof version !== 'number' || version <= 0 || !Number.isInteger(version)) { throw new Error('Version must be a positive integer'); }
    const date = new Date();
    const dateStr = date.toISOString().split('T')[0];
    const projectDirName = `${dateStr}--${project.trim()}`;
    const projectDir = normalizePath(this.galleryDir, projectDirName);
    try {
      await fs.mkdir(projectDir, { recursive: true });
    } catch (error) {
      throw new Error(`Failed to create project directory: ${error instanceof Error ? error.message : 'Unknown error'}`);
    }
    const filename = `v${version}.json`;
    const filepath = normalizePath(projectDir, filename);
    const data = JSON.stringify({ type: 'video', code, videoPath, domain, timestamp: new Date().toISOString(), });
    try {
      await fs.writeFile(filepath, data, 'utf-8');
    } catch (error) {
      throw new Error(`Failed to save video iteration: ${error instanceof Error ? error.message : 'Unknown error'}`);
    }
  }
  async saveSwarmSession(project: string, result: SwarmResult): Promise<void> {
    if (!project || typeof project !== 'string' || project.trim() === '') { throw new Error('Project name is required and must be a non-empty string'); }
    assertSafeSegment(project.trim(), 'Project name');
    const validatedFinalOutput = result.finalOutput ? this.validateGalleryVersionCode(result.finalOutput) : '';
    const date = new Date();
    const dateStr = date.toISOString().split('T')[0];
    const projectDirName = `${dateStr}--${project.trim()}`;
    const projectDir = normalizePath(this.galleryDir, projectDirName);
    await fs.mkdir(projectDir, { recursive: true });
    const sessionPath = normalizePath(projectDir, 'swarm-session.json');
    const sessionData = {
      timestamp: date.toISOString(),
      converged: result.converged,
      convergenceRound: result.convergenceRound,
      mode: result.mode,
      totalDurationMs: result.totalDurationMs,
      rounds: result.rounds.map(round => ({
        roundNum: round.roundNum,
        winnerId: round.winnerId,
        constraint: round.constraint,
        scores: Object.fromEntries(round.scores.entries()),
        outputs: Object.fromEntries([...round.outputs.entries()].map(([id, out]) => [id, { personaName: out.personaName, content: out.content, model: out.model, }])),
      })),
    };
    await writeFileAtomic(sessionPath, JSON.stringify(sessionData, null, 2));
    if (validatedFinalOutput) {
      const history = await this.loadHistory(project);
      const nextVersion = (history.at(-1)?.version ?? 0) + 1;
      await this.saveIteration(project, nextVersion, validatedFinalOutput);
    }
  }
  async saveOrganism(project: string, version: number, musicCode: string, visualCode: string): Promise<void> {
    if (!project || typeof project !== 'string' || project.trim() === '') { throw new Error('Project name is required and must be a non-empty string'); }
    assertSafeSegment(project.trim(), 'Project name');
    if (!version || typeof version !== 'number' || version <= 0 || !Number.isInteger(version)) { throw new Error('Version must be a positive integer'); }
    if (!musicCode || typeof musicCode !== 'string') { throw new Error('musicCode is required and must be a string'); }
    if (!visualCode || typeof visualCode !== 'string') { throw new Error('visualCode is required and must be a string'); }
    const validatedMusicCode = this.validateOrganismCode(musicCode, 'strudel', 'musicCode');
    const validatedVisualCode = this.validateOrganismCode(visualCode, 'hydra', 'visualCode');
    const projectDir = await this.ensureProjectDir(project);
    const payload = { type: 'organism', musicCode: validatedMusicCode.trim() || validatedMusicCode, visualCode: validatedVisualCode.trim() || validatedVisualCode, };
    const filepath = normalizePath(projectDir, `v${version}.js`);
    await writeFileAtomic(filepath, JSON.stringify(payload));
  }
  async recordComposition(
    html: string, meta: { title: string; layers: string[] }, { reuseExisting = false } = {},
  ): Promise<{ slug: string; version: number }> {
    const title = meta.title.trim() || 'Composition';
    const slug = title.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 40) || 'composition';
    await fs.mkdir(this.galleryDir, { recursive: true });
    return withFileLock(normalizePath(this.galleryDir, `.composition-${slug}.lock`), async () => {
      const history = await this.loadHistory(slug);
      if (reuseExisting) {
        const match = history.find(entry => 'type' in entry && entry.type === 'composition' && entry.code === html.trim() && entry.title === title
          && entry.layers.length === meta.layers.length && entry.layers.every((layer, i) => layer === meta.layers[i]));
        if (match) return { slug, version: match.version };
      }
      const version = (history.at(-1)?.version ?? 0) + 1;
      await this.saveComposition(slug, version, html, { ...meta, title });
      return { slug, version };
    });
  }
  private validateGalleryVersionCode(code: string): string {
    const validation = CodeValidator.validate(code);
    if (!validation.valid) {
      throw new Error(`Gallery version validation failed: ${validation.errors.join('; ')}`);
    }
    return validation.cleanedCode;
  }
  private validateOrganismCode(code: string, domain: string, field: string): string {
    const validation = CodeValidator.validate(code, domain);
    if (!validation.valid) {
      throw new Error(`Gallery organism validation failed for ${field} (${domain}): ${validation.errors.join('; ')}`);
    }
    return validation.cleanedCode;
  }
  async saveComposition(
    project: string, version: number, html: string, meta: { title?: string; layers?: string[] } = {},
  ): Promise<void> {
    if (!project || typeof project !== 'string' || project.trim() === '') { throw new Error('Project name is required and must be a non-empty string'); }
    assertSafeSegment(project.trim(), 'Project name');
    if (!version || typeof version !== 'number' || version <= 0 || !Number.isInteger(version)) { throw new Error('Version must be a positive integer'); }
    if (!html || typeof html !== 'string' || html.trim() === '') { throw new Error('Composition html is required and must be a non-empty string'); }
    const projectDir = await this.ensureProjectDir(project);
    const payload = { type: 'composition', code: html.trim() || html, title: meta.title?.trim() || 'Composition', layers: Array.isArray(meta.layers) ? meta.layers.map(String) : [], };
    const filepath = normalizePath(projectDir, `v${version}.js`);
    await writeFileAtomic(filepath, JSON.stringify(payload));
  }
  private async ensureProjectDir(project: string): Promise<string> {
    const date = new Date();
    const dateStr = date.toISOString().split('T')[0];
    const projectDirName = `${dateStr}--${project.trim()}`;
    const projectDir = normalizePath(this.galleryDir, projectDirName);
    await fs.mkdir(projectDir, { recursive: true });
    return projectDir;
  }
  async loadHistory(project: string): Promise<GalleryIteration[]> {
    if (!project || typeof project !== 'string' || project.trim() === '') { throw new Error('Project name is required and must be a non-empty string'); }
    assertSafeSegment(project.trim(), 'Project name');
    try {
      const allDirs = await this.listProjectDirs();
      const targetProject = project.trim();
      const matchingDirs = allDirs
        .filter(d => d.replace(/^\d{4}-\d{2}-\d{2}--/, '') === targetProject)
        .sort();
      if (matchingDirs.length === 0) return [];
      const allIterations: GalleryIteration[] = [];
      for (const dirName of matchingDirs) {
        const iterations = await this.loadHistoryFromDir(dirName);
        allIterations.push(...iterations);
      }
      allIterations.sort((a, b) => a.version - b.version);
      const byVersion = new Map<number, GalleryIteration>();
      for (const iter of allIterations) {
        const existing = byVersion.get(iter.version);
        if (!existing || iter.timestamp > existing.timestamp) { byVersion.set(iter.version, iter); }
      }
      return Array.from(byVersion.values()).sort((a, b) => a.version - b.version);
    } catch (error) {
      Logger.error('Gallery', `Gallery.loadHistory("${project}") failed:`, error instanceof Error ? error.message : error);
      throw error;
    }
  }
  getProjectPath(project: string): string {
    assertSafeSegment(project.trim(), 'Project name');
    const date = new Date();
    const dateStr = date.toISOString().split('T')[0];
    return normalizePath(this.galleryDir, `${dateStr}--${project.trim()}`);
  }
  async hasIterations(project: string): Promise<boolean> {
    const history = await this.loadHistory(project);
    return history.length > 0;
  }
  async getLatestVersion(project: string): Promise<number> {
    const history = await this.loadHistory(project);
    if (history.length === 0) { return 0; }
    return Math.max(...history.map(iter => iter.version));
  }
  async listProjectDirs(): Promise<string[]> {
    try {
      const entries = await fs.readdir(this.galleryDir, { withFileTypes: true });
      const dirs = entries .filter(e => e.isDirectory()) .map(e => e.name)
        .filter(name => /^\d{4}-\d{2}-\d{2}--.+/.test(name));
      return dirs.sort((a, b) => b.localeCompare(a));
    } catch (error) {
      if (error && typeof error === 'object' && 'code' in error && error.code === 'ENOENT') return [];
      Logger.error('Gallery', 'Gallery.listProjectDirs() failed:', error instanceof Error ? error.message : error);
      throw error;
    }
  }
  async loadHistoryFromDir(projectDirName: string): Promise<GalleryIteration[]> {
    if (!projectDirName || typeof projectDirName !== 'string' || projectDirName.trim() === '') { return []; }
    let projectDir: string;
    try {
      projectDir = normalizePath(this.galleryDir, projectDirName.trim());
    } catch { return []; }
    try {
      const files = await fs.readdir(projectDir);
      const versionFiles = files.filter(f => /^v(\d+)\.(js|json)$/.test(f));
      const results = await Promise.allSettled(
        versionFiles.map(async (file) => {
          const match = file.match(/^v(\d+)\.(js|json)$/)!;
          const version = parseInt(match[1], 10);
          const filepath = normalizePath(projectDir, file);
          const [raw, stat] = await Promise.all([fs.readFile(filepath, 'utf-8'), fs.stat(filepath),]);
          return { file, version, raw, stat };
        })
      );
      const iterations: GalleryIteration[] = [];
      for (const result of results) {
        if (result.status !== 'fulfilled') {
          Logger.error('Gallery', 'Gallery.loadHistoryFromDir: failed to read:', result.reason instanceof Error ? result.reason.message : result.reason);
          continue;
        }
        const { version, raw, stat } = result.value;
        if (!raw || raw.trim() === '') continue;
        const timestamp = stat.mtime?.toISOString() ?? new Date().toISOString();
        const iter = parseVersionContent(raw, version, timestamp);
        if (iter) iterations.push(iter);
      }
      iterations.sort((a, b) => a.version - b.version);
      return iterations;
    } catch (error) {
      if (error && typeof error === 'object' && 'code' in error && error.code === 'ENOENT') return [];
      throw error;
    }
  }
  async cleanupOldProjects(maxProjects = 100, maxAgeDays = 90): Promise<number> {
    const dirs = await this.listProjectDirs();
    if (dirs.length === 0) return 0;
    const now = Date.now();
    const maxAgeMs = maxAgeDays * 24 * 60 * 60 * 1000;
    const toArchiveSet = new Set<string>();
    for (const dirName of dirs) {
      const dateMatch = dirName.match(/^(\d{4}-\d{2}-\d{2})--/);
      if (!dateMatch) continue;
      const dirDate = new Date(dateMatch[1]).getTime();
      const dirPath = normalizePath(this.galleryDir, dirName);
      let stat;
      try { stat = await fs.stat(dirPath); } catch (statError) {
        Logger.warn('Gallery', `Could not inspect project "${dirName}" for archiving`, statError);
        continue;
      }
      if (now - dirDate > maxAgeMs || now - stat.mtimeMs > maxAgeMs) { toArchiveSet.add(dirName); }
    }
    if (dirs.length - toArchiveSet.size > maxProjects) {
      const remaining = dirs.filter(d => !toArchiveSet.has(d)).sort();
      const excess = remaining.length - maxProjects;
      for (let i = 0; i < excess; i++) { toArchiveSet.add(remaining[i]); }
    }
    if (toArchiveSet.size === 0) return 0;
    const toArchive = Array.from(toArchiveSet);
    const archiveDir = normalizePath(this.galleryDir, '_archived');
    await fs.mkdir(archiveDir, { recursive: true });
    let archived = 0;
    for (const dirName of toArchive) {
      try {
        const dirPath = normalizePath(this.galleryDir, dirName);
        const destPath = normalizePath(archiveDir, dirName);
        await fs.rename(dirPath, destPath);
        archived++;
      } catch (archiveError) {
        Logger.warn('Gallery', `Could not archive project "${dirName}"`, archiveError);
      }
    }
    return archived;
  }
}
