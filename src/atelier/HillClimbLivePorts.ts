import { defaultFingerprint, pairOracle, type DecisionOracle, type HillClimbPorts, type VerifyVerdict } from './HillClimb.js';
export interface ProposeClient {
  generate(
    systemPrompt: string, userPrompt: string, signal?: AbortSignal, bypassCache?: boolean,
  ): Promise<{ readonly success: boolean; readonly code: string; readonly error?: string; readonly fromCache?: boolean }>;
}
export type ArtifactValidator = (code: string) => { readonly valid: boolean; readonly cleanedCode: string; readonly errors: readonly string[] };
export type ArtifactScorer = (code: string) => Promise<number>;
export const P5_TARGETS: Readonly<Record<string, string>> = { palette: 'Change the colour palette and how colour is used: hue relationships, value contrast, saturation.', motion: 'Change the motion: timing, easing, rhythm, what moves and why.', composition: 'Change the composition: placement, scale, negative space, focal hierarchy.', texture: 'Change surface and material: grain, layering, line quality, finish.', structure: 'Change the generative structure: the rule or system that produces the forms.', };
export const MUTATE_SYSTEM_PROMPT = `You improve one generative p5.js sketch by changing ONE aspect of it.
Return ONLY the complete sketch as JavaScript (setup() and draw()), no prose, no markdown fences.
Keep everything you were not asked to change. The result must run as-is in p5.js.`;
export function mutationPrompt(input: { incumbent: string; target: string; widen: boolean; brief: string; instruction: string }): string {
  return [
    `Brief: ${input.brief}`,
    `Aspect to change (${input.target}): ${input.instruction}`,
    input.widen
      ? 'The last several small edits did not help. Make a BOLD change to this aspect, not a tweak.'
      : 'Make one focused change to this aspect that a viewer would notice.',
    '',
    'Current sketch:',
    input.incumbent,
  ].join('\n');
}
export interface LivePortsOptions {
  readonly generator: ProposeClient;
  readonly validate: ArtifactValidator;
  readonly decisionModel: DecisionOracle;
  readonly score: ArtifactScorer;
  readonly brief: string;
  readonly rubric: string;
  readonly judges?: number;
  readonly marginZ?: number;
  readonly minMargin?: number;
  readonly targets?: Readonly<Record<string, string>>;
}
const mean = (xs: readonly number[]): number => xs.reduce((a, b) => a + b, 0) / xs.length;
const variance = (xs: readonly number[]): number => { const m = mean(xs); return xs.reduce((a, x) => a + (x - m) ** 2, 0) / (xs.length - 1); };
export function verdictFromScores(
  incumbent: readonly number[], candidate: readonly number[], marginZ = 2, minMargin = 0.02,
): VerifyVerdict {
  if (incumbent.length < 2 || candidate.length < 2) throw new Error('HILLCLIMB_VERIFY_TOO_FEW_JUDGES: need >= 2 scores per side');
  const se = Math.sqrt(variance(incumbent) / incumbent.length + variance(candidate) / candidate.length);
  return { delta: mean(candidate) - mean(incumbent), margin: Math.max(minMargin, marginZ * se) };
}
export function buildLivePorts(options: LivePortsOptions): HillClimbPorts<string> {
  const judges = options.judges ?? 3;
  if (!Number.isInteger(judges) || judges < 2) throw new RangeError(`judges must be an integer >= 2, got ${judges}`);
  const targets = options.targets ?? P5_TARGETS;
  const scores = new Map<string, Promise<number[]>>();
  const scoreAll = (code: string): Promise<number[]> => {
    const key = defaultFingerprint(code);
    let pending = scores.get(key);
    if (!pending) {
      pending = (async () => {
        const out: number[] = [];
        for (let i = 0; i < judges; i++) {
          const s = await options.score(code);
          if (!Number.isFinite(s) || s < 0 || s > 1) throw new Error(`HILLCLIMB_SCORE_INVALID: judge returned ${s}`);
          out.push(s);
        }
        return out;
      })();
      pending.catch(() => scores.delete(key));
      scores.set(key, pending);
    }
    return pending;
  };
  return {
    async propose({ incumbent, target, widen }) {
      const user = mutationPrompt({ incumbent, target, widen, brief: options.brief, instruction: targets[target] ?? target });
      const response = await options.generator.generate(MUTATE_SYSTEM_PROMPT, user, undefined, true);
      if (!response.success) throw new Error(`HILLCLIMB_PROPOSE_FAILED: ${response.error ?? 'generator returned no success'}`);
      if (response.fromCache) throw new Error('HILLCLIMB_PROPOSE_CACHED: a proposal came from cache');
      const checked = options.validate(response.code);
      if (!checked.valid) throw new Error(`HILLCLIMB_PROPOSE_INVALID: ${checked.errors.join('; ') || 'validator rejected the sketch'}`);
      if (defaultFingerprint(checked.cleanedCode) === defaultFingerprint(incumbent)) { throw new Error('HILLCLIMB_PROPOSE_UNCHANGED: the proposal is identical to the incumbent'); }
      return checked.cleanedCode;
    },
    oracle: pairOracle(options.decisionModel, `${options.rubric}\nBrief: ${options.brief}`),
    async verify(incumbent, candidate) {
      const a = await scoreAll(incumbent);
      const b = await scoreAll(candidate);
      return verdictFromScores(a, b, options.marginZ, options.minMargin);
    },
  };
}
