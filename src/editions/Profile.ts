import { readFileSync } from 'node:fs';
import { calibrate, type Vote } from './Calibration.js';
import { axes, sha } from './Preservation.js';
import type { Entry } from './Compare.js';
import { SUPPORTED_LIMINAL_PRODUCTION_DOMAINS } from '../runtime-core/LiminalProductionEffects.js';

const hash = /^[a-f0-9]{64}$/;
export const splitFor = (family: string): Vote['split'] =>
  parseInt(family.slice(0, 8), 16) % 5 === 0 ? 'holdout' : 'fit';

export function decode(entries: Entry[], response: unknown, artist: string, source: string): Vote[] {
  const submission = response as { source: string; ballot: string; answers: {id: string; choice: string; reason?: string}[] };
  if (submission?.source !== source || !Array.isArray(entries) || !entries.length || submission?.ballot !== sha(JSON.stringify(entries))
      || !Array.isArray(submission.answers)) throw new Error('Mismatched ballot');
  const index = new Map(entries.map(e => [e.id, e]));
  if (index.size !== entries.length) throw new Error('Duplicate card');
  return submission.answers.map(({ id, choice, reason }) => {
    const e = index.get(id);
    if (!e || !['A', 'B'].includes(e.original) || !['A', 'B', 'both', 'neither'].includes(choice)
      || (reason !== undefined && (typeof reason !== 'string' || reason.length > 280))) throw new Error('Invalid or repeated response');
    index.delete(id);
    const { domain, family, pair, axis, direction, prediction } = e;
    return { artist, domain, family, pair, axis, direction, prediction, split: splitFor(family),
      choice: choice === 'both' || choice === 'neither' ? choice : choice === e.original ? 'original' : 'revision' };
  });
}

// Estimate reliability per independent family, with a uniform Beta prior.
// Abstentions and ties supply no evidence. Never refit on the evaluation set.
function reliability(votes: Vote[]) {
  const groups = new Map<string, number[]>();
  for (const vote of votes) {
    if (vote.prediction === 'tie' || !['original','revision'].includes(vote.choice)) continue;
    const values = groups.get(vote.family) ?? [];
    values.push(Number(vote.prediction === vote.choice));
    groups.set(vote.family, values);
  }
  let n = 0, wins = 0;
  for (const [family, values] of groups) {
    if (splitFor(family) !== 'fit') continue;
    wins += values.reduce((a,b) => a + b, 0) / values.length;
    n++;
  }
  const probability = n ? (wins + 1) / (n + 2) : null;
  const errors: number[] = [];
  if (probability !== null) for (const [family, values] of groups) {
    if (splitFor(family) === 'holdout') errors.push(values.reduce((sum, y) => sum + (probability - y) ** 2, 0) / values.length);
  }
  return { fitFamilies: n, probability, testFamilies: errors.length,
    holdoutBrier: errors.length ? errors.reduce((a,b) => a+b, 0) / errors.length : null };
}

export function profile(source: string, artist: string, votes: Vote[]) {
  if (!['human','model'].includes(source) || !/^[a-zA-Z0-9._-]{1,96}$/.test(artist)
    || !Array.isArray(votes) || !votes.length) throw new Error('Expected rated pairs and a reviewer');
  const domains = new Set<string>([...SUPPORTED_LIMINAL_PRODUCTION_DOMAINS, 'datamosh']);
  const pairs = new Set<string>();
  for (const v of votes) {
    if (v.artist !== artist || !domains.has(v.domain) || !hash.test(v.family) || !hash.test(v.pair) || pairs.has(v.pair)
      || v.split !== splitFor(v.family) || !axes.some(axis => axis === v.axis)
      || !['increase','decrease','change'].includes(v.direction) || !['original','revision','both','neither'].includes(v.choice)
      || !['original','revision','tie'].includes(v.prediction)) throw new Error('Invalid or duplicate vote');
    pairs.add(v.pair);
  }
  const byDomain = Object.fromEntries([...new Set(votes.map(v => v.domain))].sort().map(domain => [
    domain, { ...calibrate(votes, artist, domain), reliability: reliability(votes.filter(v => v.domain === domain)) },
  ]));
  return { source, artist, votes, byDomain, digest: sha(JSON.stringify([source, artist, votes])) };
}

export function advisedBrief(file: string, domain: string, brief: string) {
  const stored = JSON.parse(readFileSync(file, 'utf8'));
  const current = profile(stored.source, stored.artist, stored.votes);
  if (current.digest !== stored.digest) throw new Error('Changed preference evidence');
  const advice = current.byDomain[domain]?.guidance;
  if (!advice?.length) throw new Error('Insufficient independent directional preferences in this domain');
  if (!brief.trim()) throw new Error('Empty brief');
  return brief + '\nOptional preferences from ' + current.source + ' comparisons, subordinate to the brief: ' + advice.join(', ');
}
