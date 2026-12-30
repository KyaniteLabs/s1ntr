import { existsSync, readdirSync } from 'node:fs';
import { readValidatedJsonSync, writeValidatedJsonSync } from '../utils/safeJsonStore.js';
import { join } from 'node:path';
import { ProjectStore } from '../compost/ProjectStore.js';
import type { SinterObjectRef, WriteArtifactInput, SinterRunRecord } from './types.js';
function parseSinterObjectRef(raw: unknown): SinterObjectRef {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) throw new SyntaxError('ref must be a JSON object');
  const ref = raw as Partial<SinterObjectRef>;
  if (typeof ref.uri !== 'string' || typeof ref.kind !== 'string') throw new SyntaxError('invalid ref fields');
  return raw as SinterObjectRef;
}
function parseSinterManifest(raw: unknown): Record<string, unknown> {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) throw new SyntaxError('manifest must be a JSON object');
  return raw as Record<string, unknown>;
}
export class SinterFS {
  private projectStore: ProjectStore;
  private projectRoot: string;
  private constructor(projectStore: ProjectStore, projectRoot: string) {
    this.projectStore = projectStore;
    this.projectRoot = projectRoot;
  }
  static open(projectRoot: string): SinterFS {
    const store = new ProjectStore({ projectRoot });
    store.init();
    return new SinterFS(store, projectRoot);
  }
  getProjectRoot(): string { return this.projectRoot; }
  getProjectStore(): ProjectStore { return this.projectStore; }
  writeArtifact(input: WriteArtifactInput): SinterObjectRef {
    const stored = this.projectStore.storeAssetContent(input.content, input.filename, input.kind);
    const ref: SinterObjectRef = {
      uri: `sinter://artifact/${stored.hash}`,
      hash: stored.hash,
      kind: input.kind,
      path: stored.storedPath,
    };
    if (input.metadata) {
      const eventStore = this.projectStore.getEventStore();
      eventStore.append('config_change', { action: 'artifact_write', hash: stored.hash, kind: input.kind, filename: input.filename, metadata: input.metadata, });
    }
    return ref;
  }
  readArtifact(ref: SinterObjectRef): Buffer | null {
    if (ref.hash) { return this.projectStore.getAssetContent(ref.hash); }
    return null;
  }
  recordRun(record: SinterRunRecord): void {
    const eventStore = this.projectStore.getEventStore();
    eventStore.append('run_record', { ...record });
  }
  writeRef(name: string, ref: SinterObjectRef): void {
    this.validateRefName(name);
    const path = join(this.projectRoot, '.sinter', 'refs', `${name}.json`);
    writeValidatedJsonSync(path, ref, parseSinterObjectRef, { indent: 2 });
    const eventStore = this.projectStore.getEventStore();
    eventStore.append('config_change', { action: 'ref_write', name, uri: ref.uri, });
  }
  readRef(name: string): SinterObjectRef | null {
    this.validateRefName(name);
    const path = join(this.projectRoot, '.sinter', 'refs', `${name}.json`);
    return readValidatedJsonSync<SinterObjectRef | null>(path, parseSinterObjectRef, () => null, { tag: 'SinterFS' });
  }
  listRefs(prefix: string): string[] {
    this.validateRefName(prefix);
    return this.listJsonNames('refs', prefix);
  }
  listManifests(prefix: string): string[] {
    this.validateRefName(prefix);
    return this.listJsonNames('manifests', prefix);
  }
  private listJsonNames(kind: 'refs' | 'manifests', prefix: string): string[] {
    const base = join(this.projectRoot, '.sinter', kind, prefix);
    if (!existsSync(base)) { return []; }
    const names: string[] = [];
    const walk = (dir: string, rel: string): void => {
      for (const e of readdirSync(dir, { withFileTypes: true })) {
        const childRel = rel ? `${rel}/${e.name}` : e.name;
        if (e.isDirectory()) { walk(join(dir, e.name), childRel); } else if (e.isFile() && e.name.endsWith('.json')) {
          names.push(`${prefix}/${childRel.slice(0, -'.json'.length)}`);
        }
      }
    };
    walk(base, '');
    return names;
  }
  writeManifest(name: string, data: Record<string, unknown>): void {
    this.validateRefName(name);
    const path = join(this.projectRoot, '.sinter', 'manifests', `${name}.json`);
    writeValidatedJsonSync(path, data, parseSinterManifest, { indent: 2 });
  }
  readManifest(name: string): Record<string, unknown> | null {
    this.validateRefName(name);
    const path = join(this.projectRoot, '.sinter', 'manifests', `${name}.json`);
    return readValidatedJsonSync<Record<string, unknown> | null>(path, parseSinterManifest, () => null, { tag: 'SinterFS' });
  }
  close(): void { this.projectStore.close(); }
  private validateRefName(name: string): void {
    if (name.includes('..')) {
      throw new Error(`Invalid ref name: path traversal not allowed ("${name}")`);
    }
    if (name.startsWith('/')) {
      throw new Error(`Invalid ref name: absolute paths not allowed ("${name}")`);
    }
  }
}
