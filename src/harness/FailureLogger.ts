import { randomBytes } from 'node:crypto';
import { existsSync, readdirSync, readFileSync, unlinkSync, copyFileSync, constants } from 'fs';
import * as fsNs from 'fs';
import { join } from 'path';
import { homedir } from 'os';
import { writeAtomicSync } from '../shared/fsAtomic.js';
import { isEnoent } from '../utils/errors.js';
import { ensureDir } from '../utils/fs.js';
import { Logger } from '../utils/Logger.js';
export const MAX_FAILURE_RECORDS = 500;
export const MAX_UNWRITTEN_FAILURES = 100;
export type FailureLogWriteResult = | { written: true; path: string; id: string } | { written: false; id: string; error: string };
export const OWNED_FAILURE_RECORD_PATTERN = /^\d+-[a-z0-9]{9,12}\.json$/;
function getOptionalLstatSync(): typeof import('node:fs').lstatSync | undefined {
  try {
    return typeof fsNs.lstatSync === 'function' ? fsNs.lstatSync : undefined;
  } catch {
    return undefined;
  }
}
export function archiveFailureRecord(logDir: string, filename: string): void {
  if (!OWNED_FAILURE_RECORD_PATTERN.test(filename)) throw new Error('not an owned failure record');
  const source = join(logDir, filename);
  const archive = join(logDir, 'archive');
  const lstat = getOptionalLstatSync();
  if (lstat) {
    const dirSt = lstat(logDir);
    if (dirSt.isSymbolicLink() || !dirSt.isDirectory()) {
      throw Object.assign(new Error('ELOOP: failures directory must be a real directory'), { code: 'ELOOP' });
    }
    const srcSt = lstat(source);
    if (srcSt.isSymbolicLink() || !srcSt.isFile()) {
      throw Object.assign(new Error('ELOOP: active failure record must be a regular file'), { code: 'ELOOP' });
    }
    try {
      const archSt = lstat(archive);
      if (archSt.isSymbolicLink() || !archSt.isDirectory()) {
        throw Object.assign(new Error('ELOOP: failures archive must be a real directory'), { code: 'ELOOP' });
      }
    } catch (err) {
      if ((err as NodeJS.ErrnoException)?.code !== 'ENOENT') throw err;
    }
  }
  ensureDir(archive);
  const target = join(archive, filename);
  if (lstat) {
    try {
      const tgtSt = lstat(target);
      if (tgtSt.isSymbolicLink() || !tgtSt.isFile()) {
        throw Object.assign(new Error('ELOOP: archive target must be a regular file'), { code: 'ELOOP' });
      }
    } catch (err) {
      if ((err as NodeJS.ErrnoException)?.code !== 'ENOENT') throw err;
    }
  }
  try {
    copyFileSync(source, target, constants.COPYFILE_EXCL);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== 'EEXIST') throw error;
  }
  if (!readFileSync(source).equals(readFileSync(target))) { throw new Error('archive differs; active failure record retained'); }
  unlinkSync(source);
}
export interface FailureRecord {
  id?: string;
  timestamp: string;
  sessionId: string;
  model: string;
  domain: string;
  prompt: string;
  code?: string;
  error: string;
  errorType: 'timeout' | 'validation' | 'generation' | 'runtime' | 'degraded' | 'other';
  provider?: string;
  validationErrors?: string[];
  thinking?: string;
  reasoning?: string;
  duration: number;
  iteration?: number;
  codeLength?: number;
  count?: number;
  trigger?: { rule: string; firstError: string };
}
export class FailureLogger {
  private logDir: string;
  private sessionId: string;
  private unwritten: FailureRecord[] = [];
  constructor(logDir?: string) {
    this.logDir = logDir ?? join(homedir(), '.sinter', 'failures');
    this.sessionId = `${Date.now()}-${Math.random().toString(36).substr(2, 9)}`;
    this.ensureDir();
    this.prune();
  }
  private ensureDir(): void { ensureDir(this.logDir); }
  private prune(files?: string[]): void {
    let currentFiles: string[];
    try {
      currentFiles = files ?? readdirSync(this.logDir);
    } catch (error) {
      Logger.warn('Meta-Harness', `Failed to scan failure records for pruning: ${String(error)}`);
      return;
    }
    const ownedRecords = currentFiles
      .filter(filename => OWNED_FAILURE_RECORD_PATTERN.test(filename))
      .sort((a, b) => {
        const timeDifference = Number(a.split('-', 1)[0]) - Number(b.split('-', 1)[0]);
        return timeDifference || a.localeCompare(b);
      });
    for (const filename of ownedRecords.slice(0, -MAX_FAILURE_RECORDS)) {
      try {
        archiveFailureRecord(this.logDir, filename);
      } catch (error) {
        Logger.warn('Meta-Harness', `Failed to prune failure record ${filename}: ${String(error)}`);
      }
    }
  }
  log(failure: Omit<FailureRecord, 'timestamp' | 'sessionId' | 'id'>): FailureLogWriteResult {
    const record: FailureRecord = {
      ...failure,
      id: `${Date.now()}-${randomBytes(5).toString('hex')}`,
      timestamp: new Date().toISOString(),
      sessionId: this.sessionId,
    };
    const filename = `${record.id}.json`;
    const filepath = join(this.logDir, filename);
    try {
      writeAtomicSync(filepath, JSON.stringify(record, null, 2));
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      this.unwritten.push(record);
      if (this.unwritten.length > MAX_UNWRITTEN_FAILURES) this.unwritten.shift();
      Logger.warn('Meta-Harness', `Failed to write failure record ${record.id} (retained in memory): ${message}`);
      return { written: false, id: record.id!, error: message };
    }
    this.prune();
    Logger.info('Meta-Harness', `Failure logged: ${filepath}`);
    return { written: true, path: filepath, id: record.id! };
  }
  update(id: string, patch: Partial<FailureRecord>): boolean {
    const filepath = join(this.logDir, `${id}.json`);
    try {
      const current = JSON.parse(readFileSync(filepath, 'utf-8')) as FailureRecord;
      writeAtomicSync(filepath, JSON.stringify({ ...current, ...patch }, null, 2));
      return true;
    } catch (error) {
      if (!isEnoent(error) && !(error instanceof SyntaxError)) {
        Logger.warn('Meta-Harness', `Failed to update failure record ${id}: ${error instanceof Error ? error.message : String(error)}`);
        return false;
      }
      Logger.warn('Meta-Harness', `Failed to update failure record ${id}: ${error instanceof Error ? error.message : String(error)}`);
      const pending = this.unwritten.find(record => record.id === id);
      if (pending) Object.assign(pending, patch);
      return pending !== undefined;
    }
  }
  getUnwrittenFailures(): readonly FailureRecord[] { return [...this.unwritten]; }
  getRecentFailures(count: number = 100): FailureRecord[] {
    if (!existsSync(this.logDir)) return [];
    const files = readdirSync(this.logDir) .filter(f => f.endsWith('.json'))
      .sort((a, b) => {
        const diff = Number(b.split('-', 1)[0]) - Number(a.split('-', 1)[0]);
        return Number.isFinite(diff) && diff !== 0 ? diff : b.localeCompare(a);
      })
      .slice(0, count);
    const records: FailureRecord[] = [];
    for (const f of files) {
      try {
        const content = readFileSync(join(this.logDir, f), 'utf-8');
        records.push(JSON.parse(content) as FailureRecord);
      } catch (error) {
        Logger.warn('Meta-Harness', `Skipping unreadable failure record ${f}: ${error instanceof Error ? error.message : String(error)}`);
      }
    }
    return records;
  }
  getSessionId(): string { return this.sessionId; }
}
export const failureLogger = new FailureLogger();
