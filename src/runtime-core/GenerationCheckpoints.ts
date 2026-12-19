/**
 * Generation checkpoints: every completed provider reply in one generate()
 * turn is saved before the next call (strict retry, escalation, repair). When
 * a later call fails, the run still fails, but a rerun with the same brief and
 * seat reuses the saved replies instead of paying for them again. A turn that
 * succeeds clears its checkpoints, so the next run samples fresh.
 */

import { createHash } from 'node:crypto';
import { mkdir, readFile, rm } from 'node:fs/promises';
import path from 'node:path';

import { writeFileAtomic } from '../utils/atomicWrite.js';
import { isEnoent } from '../utils/errors.js';
import { Logger } from '../utils/Logger.js';

export interface GenerationCheckpoint {
  readonly kind: string;
  readonly identity: string;
  /** Fingerprint of the effective request settings (endpoint, sampling, thinking) the reply was made under. */
  readonly settings?: string;
  readonly code: string;
  /** Carries library declarations that follow a closed code fence. */
  readonly explanation?: string;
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

/**
 * Stable across reruns of the SAME request: seat, domain, brief, call kind and the effective request settings.
 * Changing the endpoint, model, sampling or thinking budget under the same provider/model label is a different
 * request and must not reuse an old reply (Sol G05).
 */
export function generationCheckpointKey(parts: {
  readonly identity: string; readonly domain: string; readonly prompt: string; readonly kind: string;
  readonly settings?: string;
}): string {
  return createHash('sha256')
    .update(JSON.stringify([parts.identity, parts.domain, parts.prompt, parts.kind, parts.settings ?? '']))
    .digest('hex');
}

/** Normalised fingerprint of what shapes the wire request apart from the prompt text. */
export function requestSettingsFingerprint(config: {
  readonly baseUrl?: string; readonly endpointPath?: string; readonly model?: string; readonly temperature?: number; readonly maxTokens?: number;
  readonly thinking?: unknown; readonly reasoningEffort?: unknown;
}): string {
  // Only HTTP host names and schemes are case insensitive. A provider may
  // route /Model and /model to different deployments, as may a CLI seat.
  const base = (config.baseUrl ?? '').trim();
  let url = base;
  if (/^https?:\/\//i.test(base) && URL.canParse(base)) {
    const parsed = new URL(base);
    url = parsed.search || parsed.hash ? parsed.href : parsed.href.replace(/\/+$/, '');
  }
  const parts = [url, config.model ?? '', config.temperature ?? null, config.maxTokens ?? null,
    config.thinking ?? null, config.reasoningEffort ?? null];
  // Keep existing keys stable when no endpoint override is present.
  if (config.endpointPath) parts.push(config.endpointPath);
  return createHash('sha256').update(JSON.stringify(parts)).digest('hex').slice(0, 16);
}

export class FileGenerationCheckpointStore implements GenerationCheckpointStore {
  constructor(private readonly directory: string) {}

  private file(key: string): string {
    if (!/^[A-Za-z0-9_-]+$/.test(key)) throw new Error(`GENERATION_CHECKPOINT_KEY_INVALID:${key}`);
    return path.join(this.directory, `${key}.json`);
  }

  async load(key: string): Promise<GenerationCheckpoint | null> {
    let raw: string;
    try {
      raw = await readFile(this.file(key), 'utf8');
    } catch (error) {
      // A read failure must not silently trigger another billable request.
      if (isEnoent(error)) return null;
      throw error;
    }
    try {
      const parsed = JSON.parse(raw) as Partial<GenerationCheckpoint> | null;
      if (parsed && typeof parsed.code === 'string' && parsed.code.trim()
        && typeof parsed.kind === 'string' && typeof parsed.identity === 'string'
        && (parsed.explanation === undefined || typeof parsed.explanation === 'string')
        && (parsed.reasoning === undefined || typeof parsed.reasoning === 'string')) {
        return parsed as GenerationCheckpoint;
      }
    } catch (error) {
      if (!(error instanceof SyntaxError)) throw error;
    }
    Logger.warn('GenerationCheckpoints', 'Ignoring a corrupt generation checkpoint', key);
    return null;
  }

  async save(key: string, checkpoint: GenerationCheckpoint): Promise<void> {
    const target = this.file(key);
    await mkdir(this.directory, { recursive: true, mode: 0o700 });
    await writeFileAtomic(target, JSON.stringify(checkpoint), { mode: 0o600 });
  }

  async remove(key: string): Promise<void> {
    await rm(this.file(key), { force: true });
  }
}
