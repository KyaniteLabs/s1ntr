import { createHash } from 'node:crypto';
import { rm } from 'node:fs/promises';
import path from 'node:path';
import { readValidatedJson, writeValidatedJson } from '../utils/safeJsonStore.js';
export interface GenerationCheckpoint {
  readonly kind: string;
  readonly identity: string;
  readonly settings?: string;
  readonly code: string;
  readonly reasoning?: string;
  readonly provenance?: unknown;
  readonly usage?: unknown;
  readonly savedAt: string;
}
export interface GenerationCheckpointStore {
  load(key: string): Promise<GenerationCheckpoint | null>;
  save(key: string, checkpoint: GenerationCheckpoint): Promise<void>;
  remove(key: string): Promise<void>;
}
export function generationCheckpointKey(parts: { readonly identity: string; readonly domain: string; readonly prompt: string; readonly kind: string; readonly settings?: string; }): string {
  return createHash('sha256') .update(JSON.stringify([parts.identity, parts.domain, parts.prompt, parts.kind, parts.settings ?? ''])) .digest('hex');
}
export function requestSettingsFingerprint(config: { readonly baseUrl?: string; readonly model?: string; readonly temperature?: number; readonly maxTokens?: number; readonly thinking?: unknown; readonly reasoningEffort?: unknown; }): string {
  const url = (config.baseUrl ?? '').trim().toLowerCase().replace(/\/+$/, '');
  return createHash('sha256').update(JSON.stringify([url, config.model ?? '', config.temperature ?? null, config.maxTokens ?? null, config.thinking ?? null, config.reasoningEffort ?? null])).digest('hex').slice(0, 16);
}
function parseGenerationCheckpoint(raw: unknown): GenerationCheckpoint {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) throw new SyntaxError('checkpoint must be a JSON object');
  const parsed = raw as Partial<GenerationCheckpoint>;
  if (typeof parsed.code !== 'string' || parsed.code.trim().length === 0 || typeof parsed.kind !== 'string' || typeof parsed.identity !== 'string') {
    throw new SyntaxError('invalid generation checkpoint fields');
  }
  return parsed as GenerationCheckpoint;
}
export class FileGenerationCheckpointStore implements GenerationCheckpointStore {
  constructor(private readonly directory: string) {}
  private file(key: string): string {
    if (!/^[A-Za-z0-9_-]+$/.test(key)) throw new Error(`GENERATION_CHECKPOINT_KEY_INVALID:${key}`);
    return path.join(this.directory, `${key}.json`);
  }
  async load(key: string): Promise<GenerationCheckpoint | null> {
    return readValidatedJson<GenerationCheckpoint | null>(this.file(key), parseGenerationCheckpoint, () => null, { tag: 'GenerationCheckpoints' });
  }
  async save(key: string, checkpoint: GenerationCheckpoint): Promise<void> {
    parseGenerationCheckpoint(checkpoint);
    await writeValidatedJson(this.file(key), checkpoint, parseGenerationCheckpoint, { mode: 0o600 });
  }
  async remove(key: string): Promise<void> { await rm(this.file(key), { force: true }); }
}
