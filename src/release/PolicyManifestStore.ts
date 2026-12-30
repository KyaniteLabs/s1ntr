import { mkdir, readFile } from 'node:fs/promises';
import path from 'node:path';
import { writeFileAtomic } from '../utils/atomicWrite.js';
import { withFileLock } from '../utils/fileLock.js';
import { PolicyChangeManifest } from './PolicyChangeManifest.js';
export function policyManifestPath(cwd: string = process.cwd()): string { return process.env.SINTER_GARDEN_MANIFEST_PATH || path.join(cwd, '.sinter', 'garden', 'policy-manifest.json'); }
async function readManifest(file: string): Promise<PolicyChangeManifest> {
  try {
    return PolicyChangeManifest.fromJSON(JSON.parse(await readFile(file, 'utf8')));
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code === 'ENOENT') return new PolicyChangeManifest();
    throw err;
  }
}
export async function loadPolicyManifest(file: string = policyManifestPath()): Promise<PolicyChangeManifest> { return readManifest(file); }
export async function mutatePolicyManifest<T>(
  fn: (manifest: PolicyChangeManifest) => T | Promise<T>, file: string = policyManifestPath(),
): Promise<T> {
  await mkdir(path.dirname(file), { recursive: true });
  return withFileLock(`${file}.lock`, async () => {
    const manifest = await readManifest(file);
    const result = await fn(manifest);
    await writeFileAtomic(file, `${JSON.stringify(manifest.toJSON(), null, 2)}\n`);
    return result;
  });
}
