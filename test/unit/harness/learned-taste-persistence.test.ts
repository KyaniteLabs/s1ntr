import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, it, expect, vi } from 'vitest';

afterEach(() => {
  vi.unstubAllEnvs();
  vi.resetModules();
});

it('keeps rejected Studio traits negative across a save, reload and generation', async () => {
  const home = mkdtempSync(join(tmpdir(), 'studio-taste-'));
  vi.stubEnv('HOME', home);
  vi.stubEnv('USERPROFILE', home);
  vi.resetModules();
  try {
    const { harnessMemory: writer } = await import('../../../src/harness/HarnessMemory.js');
    const { recordTasteSignal } = await import('../../../src/learning/StudioReflection.js');
    await writer.initialize();
    try {
      recordTasteSignal({
        sessionId: 'pond', likes: ['teal glow'], dislikes: ['busy patterns'],
        intentSummary: 'Quiet pond', satisfaction: 0.9,
      });
      expect((await writer.save()).isOk()).toBe(true);
    } finally {
      await writer.shutdown();
    }

    vi.resetModules();
    const { harnessMemory: reader } = await import('../../../src/harness/HarnessMemory.js');
    const { getLearnedTasteLikes } = await import('../../../src/harness/learnedTaste.js');
    const { promptForCreativeDomain } = await import('../../../src/tui-bridge/CreativeIntentHelpers.js');
    const { Domain } = await import('../../../src/types/domains.js');
    await reader.initialize();
    try {
      expect(reader.getEpisodesByDomain('session-taste')).toContainEqual(expect.objectContaining({
        tags: ['session-taste', 'studio-reflection', 'dislike', 'busy patterns'],
      }));
      expect(getLearnedTasteLikes()).toEqual(['teal glow']);
      const prompt = promptForCreativeDomain('a pond', Domain.ASCII, false);
      expect(prompt).toContain('Lean toward the artist\'s learned taste from past sessions: teal glow.');
      expect(prompt).toContain('Avoid busy patterns.');
    } finally {
      await reader.shutdown();
    }
  } finally {
    rmSync(home, { recursive: true, force: true });
  }
});
