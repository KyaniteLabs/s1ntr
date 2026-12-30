import { mkdirSync, readFileSync, renameSync } from 'node:fs';
import { mkdir, readFile, rename } from 'node:fs/promises';
import { dirname } from 'node:path';
import { writeFileAtomic, writeFileAtomicSync } from './atomicWrite.js';
import { isEnoent } from './errors.js';
import { canonicalStorePath, nextQuarantinePath, withFileLock, withFileLockSync } from './fileLock.js';
import { Logger } from './Logger.js';

export interface ReadValidatedJsonOptions {
  tag?: string;
  quarantineSep?: '-' | '.';
  holdsLock?: boolean;
}

export interface WriteValidatedJsonOptions {
  holdsLock?: boolean;
  indent?: number;
  trailingNewline?: boolean;
  mode?: number;
}

function serializeJson<T>(value: T, options?: WriteValidatedJsonOptions): string {
  const body = options?.indent !== undefined
    ? JSON.stringify(value, null, options.indent)
    : JSON.stringify(value);
  return options?.trailingNewline ? `${body}\n` : body;
}

function unquarantinedCorruptError(filePath: string, cause?: unknown): Error {
  return cause !== undefined
    ? new Error(`UNQUARANTINED_CORRUPT_STATE: refusing to overwrite ${filePath}`, { cause })
    : new Error(`UNQUARANTINED_CORRUPT_STATE: refusing to overwrite ${filePath}`);
}

export async function readValidatedJson<T>(
  filePath: string,
  parse: (raw: unknown) => T,
  onMissing: () => T,
  options: ReadValidatedJsonOptions = {},
): Promise<T> {
  const targetPath = canonicalStorePath(filePath);
  const tag = options.tag ?? 'safeJsonStore';
  const sep = options.quarantineSep ?? '-';
  let rawText: string;
  try {
    rawText = await readFile(targetPath, 'utf-8');
  } catch (err) {
    if (isEnoent(err)) return onMissing();
    throw err;
  }
  try {
    return parse(JSON.parse(rawText));
  } catch {
    const quarantineUnderLock = async (): Promise<T> => {
      let latestRaw: string;
      try {
        latestRaw = await readFile(targetPath, 'utf-8');
      } catch (readErr) {
        if (isEnoent(readErr)) return onMissing();
        throw readErr;
      }
      try {
        return parse(JSON.parse(latestRaw));
      } catch {
        const target = nextQuarantinePath(targetPath, sep);
        try {
          await rename(targetPath, target);
          Logger.warn(tag, `Quarantined corrupt JSON state ${targetPath} to ${target}`);
        } catch (renameErr) {
          if (!isEnoent(renameErr)) throw renameErr;
        }
        return onMissing();
      }
    };
    if (options.holdsLock) return quarantineUnderLock();
    await mkdir(dirname(targetPath), { recursive: true });
    return withFileLock(`${targetPath}.lock`, quarantineUnderLock);
  }
}

export async function writeValidatedJson<T>(
  filePath: string,
  value: T,
  parseExisting: (raw: unknown) => unknown,
  options: WriteValidatedJsonOptions = {},
): Promise<void> {
  const targetPath = canonicalStorePath(filePath);
  const exec = async (): Promise<void> => {
    let existingRaw: string | undefined;
    try {
      existingRaw = await readFile(targetPath, 'utf-8');
    } catch (readErr) {
      if (!isEnoent(readErr)) throw readErr;
    }
    if (existingRaw !== undefined) {
      try {
        parseExisting(JSON.parse(existingRaw));
      } catch (parseErr) {
        throw unquarantinedCorruptError(targetPath, parseErr);
      }
    }
    await mkdir(dirname(targetPath), { recursive: true });
    const payload = serializeJson(value, options);
    await writeFileAtomic(targetPath, payload, options.mode !== undefined ? { mode: options.mode } : undefined);
  };
  if (options.holdsLock) {
    await exec();
    return;
  }
  await mkdir(dirname(targetPath), { recursive: true });
  await withFileLock(`${targetPath}.lock`, exec);
}

export function readValidatedJsonSync<T>(
  filePath: string,
  parse: (raw: unknown) => T,
  onMissing: () => T,
  options: ReadValidatedJsonOptions = {},
): T {
  const targetPath = canonicalStorePath(filePath);
  const tag = options.tag ?? 'safeJsonStore';
  const sep = options.quarantineSep ?? '-';
  let rawText: string;
  try {
    rawText = readFileSync(targetPath, 'utf-8');
  } catch (err) {
    if (isEnoent(err)) return onMissing();
    throw err;
  }
  try {
    return parse(JSON.parse(rawText));
  } catch {
    const quarantineUnderLock = (): T => {
      let latestRaw: string;
      try {
        latestRaw = readFileSync(targetPath, 'utf-8');
      } catch (readErr) {
        if (isEnoent(readErr)) return onMissing();
        throw readErr;
      }
      try {
        return parse(JSON.parse(latestRaw));
      } catch {
        const target = nextQuarantinePath(targetPath, sep);
        try {
          renameSync(targetPath, target);
          Logger.warn(tag, `Quarantined corrupt JSON state ${targetPath} to ${target}`);
        } catch (renameErr) {
          if (!isEnoent(renameErr)) throw renameErr;
        }
        return onMissing();
      }
    };
    if (options.holdsLock) return quarantineUnderLock();
    mkdirSync(dirname(targetPath), { recursive: true });
    return withFileLockSync(`${targetPath}.lock`, quarantineUnderLock);
  }
}

export function writeValidatedJsonSync<T>(
  filePath: string,
  value: T,
  parseExisting: (raw: unknown) => unknown,
  options: WriteValidatedJsonOptions = {},
): void {
  const targetPath = canonicalStorePath(filePath);
  const exec = (): void => {
    let existingRaw: string | undefined;
    try {
      existingRaw = readFileSync(targetPath, 'utf-8');
    } catch (readErr) {
      if (!isEnoent(readErr)) throw readErr;
    }
    if (existingRaw !== undefined) {
      try {
        parseExisting(JSON.parse(existingRaw));
      } catch (parseErr) {
        throw unquarantinedCorruptError(targetPath, parseErr);
      }
    }
    mkdirSync(dirname(targetPath), { recursive: true });
    const payload = serializeJson(value, options);
    writeFileAtomicSync(targetPath, payload, options.mode !== undefined ? { mode: options.mode } : undefined);
  };
  if (options.holdsLock) {
    exec();
    return;
  }
  mkdirSync(dirname(targetPath), { recursive: true });
  withFileLockSync(`${targetPath}.lock`, exec);
}
