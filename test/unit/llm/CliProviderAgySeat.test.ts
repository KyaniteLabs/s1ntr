import { realpathSync } from 'node:fs';
import { chmod, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { CliProvider } from '../../../src/llm/providers/CliProvider.js';
import type { ProviderRequest } from '../../../src/llm/ProviderTypes.js';

class TestAgyProvider extends CliProvider {
  run(request: ProviderRequest) { return this.generateImpl(request); }
}

const KEYS = ['PATH', 'SINTER_ARGV_FILE', 'SINTER_AGY_EFFORT'];
let saved: Record<string, string | undefined>;
let directory: string;
let argsFile: string;

const fixture = async () => {
  const executable = path.join(directory, 'agy');
  await writeFile(executable, '#!/bin/sh\npwd > "$SINTER_ARGV_FILE"\nprintf "%s\\n" "$@" >> "$SINTER_ARGV_FILE"\nprintf "art"\n');
  await chmod(executable, 0o700);
  return executable;
};
const recorded = async () => (await readFile(argsFile, 'utf8')).split('\n').slice(0, -1);
const request = { systemPrompt: '', userPrompt: 'art' } as ProviderRequest;

beforeEach(async () => {
  saved = Object.fromEntries(KEYS.map((key) => [key, process.env[key]]));
  for (const key of KEYS) delete process.env[key];
  directory = await mkdtemp(path.join(os.tmpdir(), 'sinter-agy-seat-'));
  argsFile = path.join(directory, 'args');
  process.env.SINTER_ARGV_FILE = argsFile;
});

afterEach(async () => {
  for (const key of KEYS) {
    if (saved[key] === undefined) delete process.env[key];
    else process.env[key] = saved[key];
  }
  await rm(directory, { recursive: true, force: true });
});

describe('cli://agy seat', () => {
  it('runs agy with slash-command expansion disabled and terminal sandbox enabled', async () => {
    await fixture();
    process.env.PATH = `${directory}:${saved.PATH ?? ''}`;
    const provider = new TestAgyProvider({ baseUrl: 'cli://agy/high', model: 'gemini-4-hydrogen-high' } as never);

    const result = await provider.run(request);

    expect(result.isOk() && result.value.content).toBe('art');
    const [cwd, ...args] = await recorded();
    expect(args).toEqual([
      '--model', 'gemini-4-hydrogen-high',
      '--effort', 'high',
      '--disable-slash-commands', '--sandbox', '-p', 'art',
    ]);
    expect(realpathSync(cwd)).toBe(realpathSync(os.tmpdir()));
  });
});
