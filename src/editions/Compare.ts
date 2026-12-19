import { randomBytes, randomInt } from 'node:crypto';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { renderOfflineAudioWithBrowser } from '../cli/ReverseFit.js';
import type { LiminalCommandResult } from '../runtime-core/LiminalCommandService.js';
import { artifact, verifyPair } from './Artifact.js';
import { wav } from './Audio.js';
import { ballot, type Card } from './Ballot.js';
import { sha } from './Preservation.js';
import type { Vote } from './Calibration.js';

export type Entry = Omit<Vote, 'artist' | 'choice' | 'split'> & {
  id: string; original: 'A' | 'B'; mediaDigest: string;
};

type Art = ReturnType<typeof artifact>;
async function present(work: Art) {
  const { domain, dir, digest } = work;
  const data = (mime: string, bytes: Buffer) => 'data:' + mime + ';base64,' + bytes.toString('base64');
  const projections: Record<string, {result: LiminalCommandResult}> =
    JSON.parse(readFileSync(join(dir, '../../product-projections.json'), 'utf8'));
  const row = Object.values(projections).find(({ result }) =>
    result.domain === domain && result.artifacts.sourceDigest === digest
    && result.artifacts.provenanceDigest === sha(readFileSync(join(dir, 'provenance.txt')))
    && result.artifacts.playableDigest === sha(readFileSync(join(dir, 'playable.html'))));
  if (!row) throw new Error('No matching Create projection');
  const { evidence, evaluation } = row.result;
  if (evidence.status !== 'rendered' || evidence.runtimeErrors.length) throw new Error('Pair lacks clean evidence');
  const score = Number.isFinite(evaluation.score) && !evaluation.degraded && evaluation.scoreState !== 'unscored'
    ? evaluation.score : null;
  const media: string[] = [];
  if (domain === 'textgen' || domain === 'ascii') {
    media.push(data('text/plain', Buffer.from(work.source)));
  } else if (domain === 'strudel' || domain === 'tone') {
    const audio = await renderOfflineAudioWithBrowser(work.source, domain, 8);
    media.push(data('audio/wav', wav(audio.samples, audio.sampleRate)));
  } else if (domain === 'datamosh') {
    const mp4 = readFileSync(join(dir, 'mosh.mp4'));
    if (!evidence.containment?.assetDigests?.includes(sha(mp4))) throw new Error('Video mismatch');
    const still = readFileSync(join(dir, 'early-frame.png'));
    if (sha(still) !== evidence.earlyFrameDigest) throw new Error('Video still mismatch');
    media.push(data('video/mp4', mp4), data('image/png', still));
  } else {
    for (const side of ['early', 'late'] as const) {
      const frame = readFileSync(join(dir, side + '-frame.png'));
      if (sha(frame) !== evidence[side === 'early' ? 'earlyFrameDigest' : 'lateFrameDigest']) throw new Error('Frame mismatch');
      media.push(data('image/png', frame));
    }
  }
  return { media, score };
}

export async function compare(dir: string, paths: string[]): Promise<void> {
  if (!paths.length || paths.length % 2) throw new Error('Expected original and revision directories in pairs');
  const cards: Card[] = [];
  const entries: Entry[] = [];
  for (let i = 0; i < paths.length; i += 2) {
    const parent = artifact(paths[i]), child = artifact(paths[i+1]);
    const { axis, direction } = verifyPair(parent, child);
    const pair = sha([parent.digest, child.digest].sort().join(':'));
    if (entries.some(entry => entry.pair === pair)) throw new Error('Duplicate pair');
    const left = await present(parent), right = await present(child);
    if (left.media.every((v, j) => v === right.media[j])) throw new Error('Identical rendered evidence for ' + parent.domain);
    const prediction = left.score === null || right.score === null || left.score === right.score ? 'tie'
      : left.score > right.score ? 'original' : 'revision';
    const original = randomInt(2) ? 'A' : 'B';
    const id = randomBytes(16).toString('hex');
    const a = original === 'A' ? left.media : right.media;
    const b = original === 'A' ? right.media : left.media;
    if (parent.domain !== 'datamosh' && a.length === 2 && a[0] === a[1] && b[0] === b[1]) { a.pop(); b.pop(); }
    const card = { id, domain: parent.domain, a, b };
    cards.push(card);
    entries.push({ id, domain: parent.domain, pair, family: parent.family, axis, direction, original, prediction,
      mediaDigest: sha(JSON.stringify({ id, a, b })) });
  }
  const id = sha(JSON.stringify(entries));
  mkdirSync(dir, { mode: 0o700 });
  writeFileSync(join(dir, 'key.json'), JSON.stringify(entries, null, 2), { flag: 'wx', mode: 0o600 });
  writeFileSync(join(dir, 'review.html'), ballot(id, cards), { flag: 'wx', mode: 0o600 });
}
