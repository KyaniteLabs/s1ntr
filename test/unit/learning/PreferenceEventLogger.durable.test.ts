import { afterEach, expect, it, vi } from 'vitest';
import { promises as fs } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { PreferenceEventLogger } from '../../../src/learning/PreferenceEventLogger.js';
const prefDir = path.join(os.tmpdir(), `liminal-prefs-${process.pid}`);
afterEach(async () => { vi.restoreAllMocks(); vi.useRealTimers(); await fs.rm(prefDir, {recursive:true,force:true}); });
it('retains concurrent same-millisecond preferences after reload', async () => {
  vi.useFakeTimers({toFake:['Date']}); vi.setSystemTime(new Date('2026-11-11T12:00:00Z'));
  const logger = new PreferenceEventLogger({prefDir});
  await Promise.all(['first','second'].map(artifactId => logger.log({action:'pin',artifactId})));
  const reloaded = new PreferenceEventLogger({prefDir});
  expect((await reloaded.getEvents()).map(e => e.artifactId).sort()).toEqual(['first','second']);
  expect((await logger.getEvents()).map(e => e.artifactId).sort()).toEqual(['first','second']);
});
it('does not report a preference in memory after persistence fails', async () => {
  const logger = new PreferenceEventLogger({prefDir});
  await logger.getEvents();
  await fs.writeFile(prefDir, 'not a directory');
  await expect(logger.log({action:'pin',artifactId:'unsaved'})).rejects.toMatchObject({code:'EEXIST'});
  expect(await logger.getEvents()).toEqual([]);
});

it('isolates malformed JSON values and rejects incomplete or circular comparisons before writing', async () => {
  const logger = new PreferenceEventLogger({ prefDir });
  await logger.log({ action: 'pin', artifactId: 'valid' });
  const invalid = [
    null, {}, { action: 'bad', artifactId: 'id' }, { action: 'pin', artifactId: '' },
    { action: 'pairwise-b', artifactId: 'solo' },
    { action: 'pairwise-a', artifactId: 'self', comparedTo: 'self' },
    { action: 'favorite', artifactId: 'date', capturedAt: 'invalid' },
  ];
  for (const [idx, value] of invalid.entries()) {
    const row = value && { capturedAt: new Date().toISOString(), ...value };
    await fs.writeFile(path.join(prefDir, 'invalid-' + idx + '.json'), JSON.stringify(row));
  }
  const reloaded = new PreferenceEventLogger({ prefDir });
  expect((await reloaded.getEvents()).map(e => e.artifactId)).toEqual(['valid']);
  expect(await reloaded.getCorruptedFiles()).toHaveLength(invalid.length);
  await expect(logger.log({ action: 'pairwise-a', artifactId: 'solo' })).rejects.toThrow(/invalid preference/i);
  await expect(logger.log({ action: 'pairwise-b', artifactId: 'self', comparedTo: 'self' })).rejects.toThrow(/invalid preference/i);
  expect(await logger.getEvents()).toHaveLength(1);
});

it('keeps pairwise orientation in timestamp order and returns detached snapshots', async () => {
  const logger = new PreferenceEventLogger({ prefDir });
  const first = await logger.log({ action: 'pairwise-b', artifactId: 'A', comparedTo: 'B' });
  first.artifactId = 'mutated';
  await logger.log({ action: 'pairwise-a', artifactId: 'A', comparedTo: 'B' });
  const events = await logger.getEvents();
  events[0].artifactId = 'changed';
  events.pop();
  expect((await logger.exportDataset()).pairwiseComparisons).toEqual([
    {winner: 'B', loser: 'A'}, {winner: 'A', loser: 'B'},
  ]);
});
