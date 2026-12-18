export type Vote = {
  artist: string; domain: string; family: string; pair: string;
  choice: 'original' | 'revision' | 'both' | 'neither';
  prediction: 'original' | 'revision' | 'tie';
  axis: string; direction: 'increase' | 'decrease' | 'change';
  split: 'fit' | 'holdout';
};

export type Summary = {
  total: number; decisive: number; both: number; neither: number;
  agreements: number; misses: number; ties: number;
  accuracy: number | null; families: number;
};

const isDecisive = (vote: Vote): boolean =>
  vote.choice === 'original' || vote.choice === 'revision';

function summarize(votes: readonly Vote[]): Summary {
  const families = new Set<string>();
  let decisive = 0, both = 0, neither = 0, agreements = 0, misses = 0, ties = 0;
  for (const vote of votes) {
    families.add(vote.family);
    if (vote.choice === 'both') both++;
    else if (vote.choice === 'neither') neither++;
    else {
      decisive++;
      if (vote.prediction === 'tie') ties++;
      else if (vote.prediction === vote.choice) agreements++;
      else misses++;
    }
  }
  return { total: votes.length, decisive, both, neither, agreements, misses, ties,
    accuracy: decisive === 0 ? null : agreements / decisive, families: families.size };
}

export function calibrate(
  votes: readonly Vote[],
  artist: string,
  domain: string,
): { fit: Summary; holdout: Summary; guidance: string[] } {
  const scoped = votes.filter(vote => vote.artist === artist && vote.domain === domain);
  const seenPairs = new Set<string>();
  const familySplits = new Map<string, Vote['split']>();
  for (const vote of scoped) {
    if (seenPairs.has(vote.pair)) throw new Error(`Duplicate pair id: ${vote.pair}`);
    seenPairs.add(vote.pair);
    const split = familySplits.get(vote.family);
    if (split !== undefined && split !== vote.split)
      throw new Error(`Family crosses fit and holdout: ${vote.family}`);
    familySplits.set(vote.family, vote.split);
  }
  const fitVotes = scoped.filter(vote => vote.split === 'fit');
  const holdoutVotes = scoped.filter(vote => vote.split === 'holdout');
  const byAxis = new Map<string, Map<string, number>>();
  for (const vote of fitVotes) {
    if (!isDecisive(vote) || vote.direction === 'change') continue;
    const choiceSign = vote.choice === 'revision' ? 1 : -1;
    const axisSign = vote.direction === 'increase' ? choiceSign : -choiceSign;
    let familyScores = byAxis.get(vote.axis);
    if (familyScores === undefined) {
      familyScores = new Map<string, number>();
      byAxis.set(vote.axis, familyScores);
    }
    familyScores.set(vote.family, (familyScores.get(vote.family) ?? 0) + axisSign);
  }
  const guidance: string[] = [];
  for (const axis of [...byAxis.keys()].sort()) {
    const familyScores = byAxis.get(axis);
    if (familyScores === undefined) continue;
    let increase = 0, decrease = 0;
    for (const score of familyScores.values()) {
      if (score > 0) increase++;
      else if (score < 0) decrease++;
    }
    const directional = increase + decrease;
    if (increase >= 2 && increase * 3 >= directional * 2)
      guidance.push(`increase ${axis} (${increase}/${directional} families)`);
    if (decrease >= 2 && decrease * 3 >= directional * 2)
      guidance.push(`decrease ${axis} (${decrease}/${directional} families)`);
  }
  return { fit: summarize(fitVotes), holdout: summarize(holdoutVotes), guidance };
}
