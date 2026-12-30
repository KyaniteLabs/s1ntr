import { AsyncLocalStorage } from 'node:async_hooks';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { mkdir, readFile } from 'node:fs/promises';
import path from 'node:path';
import { writeFileAtomic } from '../utils/atomicWrite.js';
import { canonicalLockPath, quarantineCorruptFile } from '../utils/fileLock.js';
import { withDirLease } from '../utils/dirLease.js';
import { CampaignCandidateLedger, type CampaignCandidateInsertion, type CampaignCeilings, type CampaignManifest, } from './CampaignManifest.js';
export interface CampaignLedgerPersistence {
  read(key: string): Promise<string | null>;
  write(key: string, data: string): Promise<void>;
  claim<T>(key: string, operation: () => Promise<T>): Promise<T>;
  readSync(key: string): string | null;
}
export class FileCampaignLedgerPersistence implements CampaignLedgerPersistence {
  private readonly inProcessClaims = new Map<string, Promise<void>>();
  private readonly activeClaims = new AsyncLocalStorage<ReadonlySet<string>>();
  constructor(readonly directory: string) {}
  private filePath(key: string): string {
    return path.join(this.directory, `${createHash('sha256').update(key).digest('hex')}.json`);
  }
  async claim<T>(key: string, operation: () => Promise<T>): Promise<T> {
    const held = this.activeClaims.getStore();
    if (held?.has(key)) {
      return await operation();
    }
    const previous = this.inProcessClaims.get(key) ?? Promise.resolve();
    let release!: () => void;
    const current = new Promise<void>((resolve) => { release = resolve; });
    this.inProcessClaims.set(key, current);
    await previous;
    try {
      await mkdir(this.directory, { recursive: true });
      const lockPath = canonicalLockPath(`${this.filePath(key)}.lock`);
      const nextHeld = new Set(held);
      nextHeld.add(key);
      return await withDirLease(lockPath, () => this.activeClaims.run(nextHeld, operation), {
        timeoutMs: 30_000,
        maxWaitMs: 120_000,
        staleMs: 60_000,
        heartbeatMs: 20_000,
      });
    } finally {
      release();
      if (this.inProcessClaims.get(key) === current) this.inProcessClaims.delete(key);
    }
  }
  async read(key: string): Promise<string | null> {
    try {
      return await readFile(this.filePath(key), 'utf8');
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === 'ENOENT') return null;
      throw error;
    }
  }
  async write(key: string, data: string): Promise<void> {
    await this.claim(key, async () => {
      await mkdir(this.directory, { recursive: true });
      await writeFileAtomic(this.filePath(key), data);
    });
  }
  async quarantine(key: string): Promise<void> {
    await this.claim(key, async () => {
      try {
        await quarantineCorruptFile(this.filePath(key), '-', { skipDirectories: true });
      } catch (error) {
        if ((error as NodeJS.ErrnoException).code === 'ENOENT') return;
        throw error;
      }
    });
  }
  readSync(key: string): string | null {
    try {
      return readFileSync(this.filePath(key), 'utf8');
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === 'ENOENT') return null;
      throw error;
    }
  }
}
export interface CampaignStageCounterRecord extends CampaignCeilings { readonly stageId: string; readonly updatedAt: string; }
function validCounter(value: number): boolean { return Number.isSafeInteger(value) && value >= 0; }
export class CampaignStageCounters {
  private readonly persistence: FileCampaignLedgerPersistence;
  constructor(directory: string) { this.persistence = new FileCampaignLedgerPersistence(directory); }
  private key(stageId: string): string {
    return `counter:${stageId}`;
  }
  async increment(stageId: string, delta: CampaignCeilings): Promise<CampaignStageCounterRecord> {
    if (!stageId.trim() || Object.values(delta).some((value) => !validCounter(value))) { throw new Error('Campaign stage counter increment is invalid'); }
    return this.persistence.claim(this.key(stageId), async () => {
      const raw = await this.persistence.read(this.key(stageId));
      const current = raw ? JSON.parse(raw) as CampaignStageCounterRecord : null;
      const record = Object.freeze({
        stageId,
        providerCalls: (current?.providerCalls ?? 0) + delta.providerCalls,
        inputTokens: (current?.inputTokens ?? 0) + delta.inputTokens,
        outputTokens: (current?.outputTokens ?? 0) + delta.outputTokens,
        activeMinutes: (current?.activeMinutes ?? 0) + delta.activeMinutes,
        updatedAt: new Date().toISOString(),
      });
      if ([record.providerCalls, record.inputTokens, record.outputTokens, record.activeMinutes] .some((value) => !validCounter(value))) throw new Error('Campaign stage counter overflow');
      await this.persistence.write(this.key(stageId), `${JSON.stringify(record, null, 2)}\n`);
      return record;
    });
  }
  read(stageId: string): CampaignStageCounterRecord | null {
    const raw = this.persistence.readSync(this.key(stageId));
    return raw ? JSON.parse(raw) as CampaignStageCounterRecord : null;
  }
}
function insertionMatches(a: CampaignCandidateInsertion, b: CampaignCandidateInsertion): boolean {
  return a.briefId === b.briefId && a.candidateSlotId === b.candidateSlotId && a.artifactDigest === b.artifactDigest && a.status === b.status;
}
export class DurableCampaignCandidateLedger {
  private readonly ledgerKey: string;
  constructor(
    private readonly manifest: CampaignManifest, private readonly persistence: CampaignLedgerPersistence,
  ) {
    this.ledgerKey = `ledger:${manifest.manifestDigest}`;
  }
  async insert(insertion: CampaignCandidateInsertion): Promise<CampaignCandidateInsertion> {
    const validated = new CampaignCandidateLedger(this.manifest).insert(insertion);
    const key = `${insertion.briefId}:${insertion.candidateSlotId}`;
    return this.persistence.claim(this.ledgerKey, async () => {
      const map = await this.readMap();
      const existing = map.get(key);
      if (existing) {
        if (!insertionMatches(existing, insertion)) {
          throw new Error(`Campaign candidate slot ${key} already has an immutable result`);
        }
        return existing;
      }
      map.set(key, validated);
      await this.persistence.write(this.ledgerKey,
        `${JSON.stringify(Object.fromEntries(map.entries()), null, 2)}\n`);
      return validated;
    });
  }
  private async readMap(): Promise<Map<string, CampaignCandidateInsertion>> { return this.parseMap(await this.persistence.read(this.ledgerKey)); }
  private parseMap(raw: string | null): Map<string, CampaignCandidateInsertion> {
    if (!raw) return new Map();
    return new Map(Object.entries(JSON.parse(raw) as Record<string, CampaignCandidateInsertion>));
  }
  records(): readonly CampaignCandidateInsertion[] {
    const map = this.parseMap(this.persistence.readSync(this.ledgerKey));
    return this.manifest.briefs.flatMap((brief) => brief.candidateSlots.flatMap((slot) => {
      const record = map.get(`${brief.id}:${slot.id}`);
      return record ? [record] : [];
    }));
  }
  isComplete(): boolean { return this.records().length === this.manifest.briefs.flatMap((brief) => brief.candidateSlots).length; }
}
