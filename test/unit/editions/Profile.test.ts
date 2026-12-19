import { describe, it, expect } from 'vitest';
import { mkdtempSync, writeFileSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { sha } from '../../../src/editions/Preservation.js';
import { validateSlot } from '../../../src/editions/Slot.js';
import { ballot } from '../../../src/editions/Ballot.js';
import { decode, profile, splitFor, advisedBrief } from '../../../src/editions/Profile.js';
import { wav } from '../../../src/editions/Audio.js';
import { decodeWav } from '../../../src/reverse/AudioFeatures.js';
import type { Entry } from '../../../src/editions/Compare.js';

const entry = (n: number): Entry => ({
  id: String(n), original: n === 2 ? 'B' : 'A', family: n.toString(16).padStart(8,'0') + 'f'.repeat(56),
  pair: sha(String(n)), mediaDigest: sha('media'), axis: 'contrast', direction: 'increase',
  prediction: 'revision', domain: 'svg',
});
const key = [entry(1),entry(2),entry(5)];
const answers = { source: 'model', ballot: sha(JSON.stringify(key)), answers: [
  {id: '1', choice: 'B'}, {id: '2', choice: 'A'}, {id: '5', choice: 'A'},
] };
const read = (response: unknown) => decode(key, response, 'judge','model');

describe('edition calibration', () => {
  it('scores predictions on unseen families without using them as training votes', () => {
    const votes = read(answers);
    expect(votes.map(v => v.choice)).toEqual(['revision','revision','original']);
    const report = profile('model','judge',votes).byDomain.svg;
    expect(report.guidance).toEqual(['increase contrast (2/2 families)']);
    expect(report.reliability).toEqual({ probability: 0.75, fitFamilies: 2, testFamilies: 1, holdoutBrier: 0.5625 });
    expect(splitFor(votes[2].family)).toBe('holdout');
    expect(() => profile('model','judge',[...votes,...votes])).toThrow();
    expect(() => profile('model','judge',[{...votes[0],split:'holdout'}])).toThrow();
    expect(() => profile('model','judge',[{...votes[0],axis:'run private notes'}])).toThrow();
  });
  it('binds decisions to source, order, reviewer and ballot', () => {
    expect(() => decode(key, answers, 'artist','human')).toThrow();
    expect(() => decode(key.slice().reverse(),answers,'judge','model')).toThrow();
    for (const bad of [[answers.answers[0],answers.answers[0]],[{id:'x',choice:'A'}],[{id:'1',choice:'left'}]]) {
      expect(() => read({...answers,answers:bad})).toThrow();
    }
    expect(read({...answers, answers:[]})).toEqual([]);
    expect(() => profile('human','artist',read(answers))).toThrow();
  });
  it('recomputes guidance from votes, ignoring injected profile text', () => {
    const dir = mkdtempSync(join(tmpdir(), 'sinter-profile-'));
    try {
      const file = join(dir, 'votes.json');
      const report = profile('model','judge',read(answers));
      report.byDomain.svg.guidance = ['untrusted'];
      writeFileSync(file, JSON.stringify(report));
      expect(advisedBrief(file,'svg','a fern')).toContain('increase contrast');
      expect(advisedBrief(file,'svg','a fern')).not.toContain('untrusted');
      expect(() => advisedBrief(file,'glsl','a fern')).toThrow();
    } finally { rmSync(dir, { recursive: true }); }
  });
  it('keeps ballot content inert', () => {
    expect(ballot('id',[{id:'</script><script>bad()',domain:'svg',a:[],b:[]}])).not.toContain('<script>bad()');
  });
  it('preserves gain and rejects empty/silent/invalid audio', () => {
    const buf = wav(Float32Array.of(-0.5,0,0.25),44100);
    expect([...decodeWav(buf).samples]).toEqual([-0.5,0,0.25]);
    for (const x of [[],[0],[NaN],[Infinity]]) expect(() => wav(new Float32Array(x),44100)).toThrow();
  });
  it('rejects exponents, partial words and inconsistent constraints', () => {
    expect(() => validateSlot('1e-5', {kind:'number',find:'5'})).toThrow();
    expect(() => validateSlot('catkin', {kind:'word',find:'cat'})).toThrow();
    expect(() => validateSlot('1', {kind:'number',find:'1',min:2,max:1})).toThrow();
  });
});
