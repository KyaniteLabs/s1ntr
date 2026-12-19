import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

// Loop defaults resolve gallery/ and compost/ against the working directory
// even when SINTER_PROJECT_ROOT points at a temporary object store. These
// suites run in Vitest forks, so each worker can own its working directory.
export async function enterProofWorkspace() {
  const previous = process.cwd();
  const root = await mkdtemp(join(tmpdir(), 'sinter-proof-loop-'));
  process.chdir(root);
  return async () => {
    process.chdir(previous);
    await rm(root, { recursive: true, force: true });
  };
}
