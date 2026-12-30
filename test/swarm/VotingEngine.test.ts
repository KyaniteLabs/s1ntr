import { describe, it, expect } from 'vitest';
/**
 * VotingEngine tests
 */

import { VotingEngine } from '../../src/swarm/VotingEngine.js';
import { DEFAULT_PERSONAS } from '../../src/swarm/personas.js';
import type { SwarmOutput, SwarmConfig } from '../../src/swarm/types.js';
import { SwarmMode } from '../../src/swarm/types.js';
import path from 'path';
import os from 'os';

describe('VotingEngine', () => {
  const mockConfig: SwarmConfig = {
    ollamaHost: 'http://localhost:11434',
    ollamaTimeout: 60,
    maxRounds: 10,
    convergenceThreshold: 3,
    musicalChairs: false,
    mode: SwarmMode.COMPETITIVE,
    personas: DEFAULT_PERSONAS,
    refinementConstraints: ['constraint1'],
    streamDir: path.join(os.tmpdir(), 'sinter-test-stream'),
  };

  describe('parseVote', () => {
    it('should parse structured vote with 1st and 2nd choice', () => {
      const candidateMap = new Map<string, string>([
        ['A', 'max'],
        ['B', 'rex'],
        ['C', 'sam'],
      ]);

      const result = VotingEngine.parseVote(
        '1st choice: B\n2nd choice: A\nSam had more emotion.',
        candidateMap
      );

      expect(result.first).toBe('rex');
      expect(result.second).toBe('max');
      expect(result.reasoning).toContain('emotion');
    });

    it('should parse vote with shorthand format', () => {
      const candidateMap = new Map<string, string>([
        ['A', 'max'],
        ['B', 'rex'],
      ]);

      const result = VotingEngine.parseVote('1st: A\n2nd: B\nMax was brief.', candidateMap);

      expect(result.first).toBe('max');
      expect(result.second).toBe('rex');
    });

    // Regression (#1295 gold-label gate): the voting prompt asks for JSON, but
    // the parser only looked for `1st: X` prose. Anything else fell through to
    // "first letter A-G occurring anywhere in the text", which is the "a" in
    // "was", "piece" or "clear": every JSON vote was recorded as candidate A.
    const candidates = new Map<string, string>([
      ['A', 'max'],
      ['B', 'rex'],
      ['C', 'sam'],
    ]);

    it('reads the JSON vote the prompt asks for', () => {
      const result = VotingEngine.parseVote(
        '{"first": "B", "second": "C", "reasoning": "B has the strongest composition."}',
        candidates
      );

      expect(result.first).toBe('rex');
      expect(result.second).toBe('sam');
      expect(result.reasoning).toBe('B has the strongest composition.');
    });

    it('reads a fenced, pretty-printed or lowercase JSON vote', () => {
      const fenced = VotingEngine.parseVote('```json\n{"first": "c", "second": "a"}\n```', candidates);

      expect(fenced.first).toBe('sam');
      expect(fenced.second).toBe('max');

      const pretty = VotingEngine.parseVote(
        '{\n  "first": "B",\n  "second": "C",\n  "reasoning": "Clean and precise."\n}',
        candidates
      );

      expect(pretty.first).toBe('rex');
      expect(pretty.second).toBe('sam');
      expect(pretty.reasoning).toBe('Clean and precise.');
    });

    it('reads a JSON vote that follows prose analysis, not the first "a" in the prose', () => {
      // Shape seen live (glm-5.3, session 20261123T054359Z-dc1099): the reply's
      // last line was exactly {"first":"B"}. Only that line survives in the
      // session record, so the line above it is reconstructed.
      const result = VotingEngine.parseVote(
        'B has the most physical depth; the chains swing naturally.\n{"first":"B"}',
        candidates
      );

      expect(result.first).toBe('rex');
      expect(result.second).toBeNull();
      expect(result.reasoning).toBe('B has the most physical depth; the chains swing naturally.');
    });

    it('reads a JSON vote that follows a think block, not a letter in the reasoning', () => {
      const result = VotingEngine.parseVote(
        '<think>I weighed a, b and c; all are clear.</think>\n{"first":"C"}',
        candidates
      );

      expect(result.first).toBe('sam');
      expect(result.reasoning).toBe('No reasoning provided');
      // A reply that ran out of budget inside its reasoning states no vote.
      expect(VotingEngine.parseVote('<think>I weighed a, b and c and would pick B', candidates).first).toBeNull();
    });

    it('resolves a number, a persona id or a labelled piece in a JSON vote', () => {
      expect(VotingEngine.parseVote('{"first": 2, "second": 1}', candidates)).toMatchObject({
        first: 'rex',
        second: 'max',
      });
      expect(VotingEngine.parseVote('{"first": "sam"}', candidates).first).toBe('sam');
      expect(VotingEngine.parseVote('{"first": "Piece C"}', candidates).first).toBe('sam');
      expect(VotingEngine.parseVote('{"first": "E"}', candidates).first).toBeNull();
    });

    it('reads a stated prose choice, not the first letter that occurs in it', () => {
      const result = VotingEngine.parseVote('I choose C because it was interesting.', candidates);

      expect(result.first).toBe('sam');
      expect(result.second).toBeNull();
      expect(VotingEngine.parseVote('My choice is B.', candidates).first).toBe('rex');
      // "A" as the article at the start of a sentence is not a vote.
      expect(VotingEngine.parseVote('A solid composition with real depth.', candidates).first).toBeNull();
    });

    it('reads a bare candidate letter or index as the whole reply', () => {
      expect(VotingEngine.parseVote('B', candidates).first).toBe('rex');
      expect(VotingEngine.parseVote('**C**', candidates).first).toBe('sam');
      expect(VotingEngine.parseVote('2', candidates).first).toBe('rex');
    });

    it('abstains when the reply states no choice', () => {
      // "clear" contains an "a": the old any-letter fallback recorded this as a vote for A.
      const result = VotingEngine.parseVote('No clear choice here.', candidates);

      expect(result.first).toBeNull();
      expect(result.second).toBeNull();
    });

    it('should extract reasoning from last line', () => {
      const candidateMap = new Map<string, string>([
        ['A', 'max'],
        ['B', 'rex'],
      ]);

      const result = VotingEngine.parseVote('1st: A\n2nd: B\nBrief and precise.', candidateMap);

      expect(result.reasoning).toBe('Brief and precise.');
    });

    it('should handle case-insensitive letters', () => {
      const candidateMap = new Map<string, string>([
        ['A', 'max'],
        ['B', 'rex'],
      ]);

      const result = VotingEngine.parseVote('1st choice: a\n2nd choice: b\nLower case.', candidateMap);

      expect(result.first).toBe('max');
      expect(result.second).toBe('rex');
    });
  });

  describe('conductVoting', () => {
    const makeOutputs = (contents: Record<string, string>): Map<string, SwarmOutput> => {
      const outputs = new Map<string, SwarmOutput>();
      for (const [id, content] of Object.entries(contents)) {
        outputs.set(id, {
          personaId: id,
          personaName: id,
          content,
          model: 'test-model',
          tokensUsed: content.length,
          latencyMs: 100,
          roundNum: 1,
        });
      }
      return outputs;
    };

    it('should use fallback voting when no Ollama caller provided', async () => {
      const outputs = makeOutputs({
        max: 'Brief.',
        rex: 'Contrarian view.',
        sam: 'A story unfolds.',
      });

      const result = await VotingEngine.conductVoting(
        outputs,
        DEFAULT_PERSONAS.slice(0, 3),
        1,
        mockConfig
      );

      expect(result.winnerId).toBe('max');
      expect(result.scores.size).toBeGreaterThan(0);
      expect(result.votes.size).toBe(3);
    });

    it('should use provided Ollama caller for voting', async () => {
      const mockOllama = async (_model: string, _prompt: string): Promise<string> => {
        // All voters choose A (max)
        return '1st choice: A\n2nd choice: B\nMax was the best.';
      };

      const outputs = makeOutputs({
        max: 'Brief.',
        rex: 'Contrarian.',
        sam: 'Story time.',
      });

      const result = await VotingEngine.conductVoting(
        outputs,
        DEFAULT_PERSONAS.slice(0, 3),
        1,
        mockConfig,
        mockOllama
      );

      expect(result.winnerId).toBe('max');
    });

    it('should apply weighted scoring correctly', async () => {
      // Nova has votingPower 2, Max has 2 — both are voters AND candidates
      const nova = DEFAULT_PERSONAS.find(p => p.id === 'nova')!;
      const max = DEFAULT_PERSONAS.find(p => p.id === 'max')!;
      const voters = [nova, max];

      const mockOllama = async (_model: string, _prompt: string): Promise<string> => {
        return '1st choice: A\n2nd choice: B\nGood choice.';
      };

      // A = nova, B = max (voters are also in outputs)
      const outputs = makeOutputs({
        nova: 'Bridging worlds together.',
        max: 'Brief.',
      });

      const result = await VotingEngine.conductVoting(outputs, voters, 1, mockConfig, mockOllama);

      // Nova (power 2) votes A (nova): 2*2=4, B (max): 2*1=2
      // Max (power 2) votes A (nova): 2*2=4, B (max): 2*1=2
      // nova total: 8, max total: 4
      expect(result.scores.get('nova')).toBe(8);
      expect(result.scores.get('max')).toBe(4);
      expect(result.winnerId).toBe('nova');
    });

    it('should handle Ollama errors gracefully', async () => {
      const mockOllama = async (): Promise<string> => {
        throw new Error('Ollama not running');
      };

      const outputs = makeOutputs({
        kai: 'Systems connect.',
        nova: 'Bridging worlds.',
      });

      const result = await VotingEngine.conductVoting(
        outputs,
        DEFAULT_PERSONAS.slice(0, 2),
        1,
        mockConfig,
        mockOllama
      );

      // Should still have votes even if they errored
      expect(result.votes.size).toBe(2);
    });

    describe('vote parsing (regression: vote-parse collapse)', () => {
      // Equal power so a 1-1-1 scatter is a three-way tie, as it was live.
      const voters = DEFAULT_PERSONAS.slice(0, 3).map(p => ({ ...p, votingPower: 2 }));
      const [a, b, c] = voters.map(v => v.id);

      it('records each JSON vote on its own candidate instead of all on the first', async () => {
        // Last lines are verbatim from session 20261123T054359Z-dc1099. The old
        // parser read the "a" in the line above and recorded all three as a vote
        // for candidate A (scores 12-0-0, a unanimous winner).
        const replies = [
          'A calm grid with real restraint.\n{"first":"A"}',
          'B has the most physical depth.\n{"first":"B"}',
          'C leads with the math itself.\n{"first":"C"}',
        ];
        let call = 0;
        const result = await VotingEngine.conductVoting(
          makeOutputs({ [a]: 'grid', [b]: 'physics', [c]: 'math' }),
          voters, 1, mockConfig,
          async () => replies[call++],
        );

        expect(Object.fromEntries(result.votes)).toMatchObject({
          [a]: { firstChoice: a, voteSource: 'llm' },
          [b]: { firstChoice: b, voteSource: 'llm' },
          [c]: { firstChoice: c, voteSource: 'llm' },
        });
        expect(result.scores.get(a)).toBe(result.scores.get(b));
        expect(result.scores.get(b)).toBe(result.scores.get(c));
        expect(result.decision).toMatchObject({
          basis: 'tie-insertion-order', validVotes: 3, tiedIds: [a, b, c],
        });
      });

      it('counts a reply with no choice as an abstention, not as a vote for the first candidate', async () => {
        const result = await VotingEngine.conductVoting(
          makeOutputs({ [a]: 'grid', [b]: 'physics', [c]: 'math' }),
          voters, 1, mockConfig,
          async () => 'No clear choice here.',
        );

        expect([...result.votes.values()].every(vote => vote.firstChoice === '')).toBe(true);
        expect(result.decision).toMatchObject({
          basis: 'no-valid-votes-fallback', validVotes: 0, abstainedVoterIds: [a, b, c],
        });
      });

      it("keeps each voter's raw reply beside the vote parsed from it", async () => {
        // `reasoning` is a field read out of the reply, so it cannot stand in
        // for the reply a human audits a recorded vote against.
        const replies = [
          '<think>A is calm, B is loud.</think>\n```json\n{"first": "A", "second": "C", "reasoning": "A keeps the grid quiet."}\n```',
          'B reads best up close.\n{"first": "B", "second": "A", "reasoning": "B has the most depth."}',
          '{"first": "C", "reasoning": "C leads with the math."}',
        ];
        let call = 0;
        const result = await VotingEngine.conductVoting(
          makeOutputs({ [a]: 'grid', [b]: 'physics', [c]: 'math' }),
          voters, 1, mockConfig,
          async () => replies[call++],
        );

        const votes = Object.fromEntries(result.votes);
        expect(votes).toMatchObject({
          [a]: { firstChoice: a, secondChoice: c, voteSource: 'llm', rawReply: replies[0] },
          [b]: { firstChoice: b, secondChoice: a, voteSource: 'llm', rawReply: replies[1] },
          [c]: { firstChoice: c, secondChoice: '', voteSource: 'llm', rawReply: replies[2] },
        });
        // The reason text stays the model's own, not the raw reply.
        expect(votes[a].reasoning).toBe('A keeps the grid quiet.');
        // The stored reply is the whole reply, think block and fence included.
        expect(votes[a].rawReply).toContain('<think>');
        expect(votes[a].reasoning).not.toContain('<think>');
      });

      it('stores an empty reply as an empty string, not as absent', async () => {
        const result = await VotingEngine.conductVoting(
          makeOutputs({ [a]: 'grid', [b]: 'physics', [c]: 'math' }),
          voters, 1, mockConfig,
          async () => '',
        );

        const vote = result.votes.get(a)!;
        expect(vote.firstChoice).toBe('');
        expect(vote.rawReply).toBe('');
      });

      it('leaves the raw reply absent when the call failed', async () => {
        // No reply was made, so nothing may be passed off as the voter's words.
        const result = await VotingEngine.conductVoting(
          makeOutputs({ [a]: 'grid', [b]: 'physics', [c]: 'math' }),
          voters, 1, mockConfig,
          async () => { throw new Error('Ollama not running'); },
        );

        expect([...result.votes.values()].every(vote => vote.firstChoice === '')).toBe(true);
        expect([...result.votes.values()].every(vote => vote.rawReply === undefined)).toBe(true);
      });
    });

    describe('decision receipt (#1297)', () => {
      const ids = (ps: { id: string }[]) => ps.map(p => p.id);

      it('labels the no-caller path as a fallback with zero valid votes', async () => {
        const voters = DEFAULT_PERSONAS.slice(0, 3);
        const result = await VotingEngine.conductVoting(
          makeOutputs({ [voters[0].id]: 'a', [voters[1].id]: 'b', [voters[2].id]: 'c' }), voters, 1, mockConfig,
        );
        expect(result.decision).toEqual({
          basis: 'no-caller-fallback', electedByVote: false, declaredVoters: 3, validVotes: 0,
          abstainedVoterIds: ids(voters), tiedIds: [], calibratedVoterIds: [],
        });
      });

      it('marks a unique top score from parsed votes as a weighted majority', async () => {
        const voters = DEFAULT_PERSONAS.slice(0, 3);
        const result = await VotingEngine.conductVoting(
          makeOutputs({ [voters[0].id]: 'a', [voters[1].id]: 'b', [voters[2].id]: 'c' }), voters, 1, mockConfig,
          async () => '1st choice: A\n2nd choice: B\nA.',
        );
        expect(result.winnerId).toBe(voters[0].id);
        expect(result.decision).toEqual({
          basis: 'weighted-majority', electedByVote: true, declaredVoters: 3, validVotes: 3,
          abstainedVoterIds: [], tiedIds: [], calibratedVoterIds: [],
        });
      });

      it('reports a tie instead of passing insertion order off as a vote', async () => {
        const nova = DEFAULT_PERSONAS.find(p => p.id === 'nova')!;
        const max = DEFAULT_PERSONAS.find(p => p.id === 'max')!;
        let call = 0;
        // nova votes A only, max votes B only: equal power, equal scores.
        const replies = ['1st choice: A\nA.', '1st choice: B\nB.'];
        const result = await VotingEngine.conductVoting(
          makeOutputs({ nova: 'Bridging.', max: 'Brief.' }), [nova, max], 1, mockConfig,
          async () => replies[call++],
        );
        expect(result.scores.get('nova')).toBe(result.scores.get('max'));
        expect(result.winnerId).toBe('nova');
        expect(result.decision.basis).toBe('tie-insertion-order');
        expect(result.decision.electedByVote).toBe(false);
        expect(result.decision.tiedIds).toEqual(['nova', 'max']);
      });

      it('counts call errors as abstentions and labels the viable-output fallback', async () => {
        const voters = DEFAULT_PERSONAS.slice(0, 2);
        const result = await VotingEngine.conductVoting(
          makeOutputs({ [voters[0].id]: '[Generation error: x]', [voters[1].id]: 'real output' }), voters, 1, mockConfig,
          async () => { throw new Error('Ollama not running'); },
        );
        expect(result.winnerId).toBe(voters[1].id);
        expect(result.decision).toEqual({
          basis: 'no-valid-votes-fallback', electedByVote: false, declaredVoters: 2, validVotes: 0,
          abstainedVoterIds: ids(voters), tiedIds: [], calibratedVoterIds: [],
        });
      });

      it('names only voters whose weight came from recorded outcomes in the prompt domain (#1295)', async () => {
        const voters = DEFAULT_PERSONAS.slice(0, 2);
        const prompt = 'zz-calibration-probe';
        const domain = VotingEngine.inferDomain(prompt);
        VotingEngine.recordOutcome(voters[1].id, domain, voters[0].id, voters[0].id);
        VotingEngine.recordOutcome(voters[0].id, 'some-other-domain-1295', voters[0].id, voters[0].id);
        const result = await VotingEngine.conductVoting(
          makeOutputs({ [voters[0].id]: 'a', [voters[1].id]: 'b' }), voters, 1, mockConfig,
          async () => '1st choice: A\nA.', prompt,
        );
        expect(result.decision.calibratedVoterIds).toEqual([voters[1].id]);
      });

      it('keeps voters without an output in the declared denominator as abstentions', async () => {
        const voters = DEFAULT_PERSONAS.slice(0, 3);
        const result = await VotingEngine.conductVoting(
          makeOutputs({ [voters[0].id]: 'a', [voters[1].id]: 'b' }), voters, 1, mockConfig,
          async () => '1st choice: A\nA.',
        );
        expect(result.decision.declaredVoters).toBe(3);
        expect(result.decision.validVotes).toBe(2);
        expect(result.decision.abstainedVoterIds).toEqual([voters[2].id]);
      });
    });
  });
});
