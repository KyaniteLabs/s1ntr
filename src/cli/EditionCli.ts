import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { artifact, verifyPair } from '../editions/Artifact.js';
import { checkPlan, editable, sha, type Plan } from '../editions/Preservation.js';
import { runProductionCliGenerate, type ProductionCliGenerateResult } from './LiminalProductionGenerate.js';

import { compare } from '../editions/Compare.js';
import { profile, decode, advisedBrief } from '../editions/Profile.js';

function printLine(text: string): void { process.stdout.write(text + '\n'); }

const usage = `sinter editions inspect <artifact>
sinter editions edit <artifact> <plan.json> <new-run>
sinter editions undo <parent-artifact> <revision-artifact> <new-source-file>
sinter editions compare <new-directory> <parent-artifact> <revision-artifact> [...]
sinter editions judge <comparison-directory> <new-model-answers.json>
sinter editions profile <human|model> <reviewer> <new-profile.json> <key.json> <answers.json> [...]
sinter editions compose <domain> <profile.json> <new-run> "<brief>"`;
type Evaluation = ProductionCliGenerateResult['result']['evaluation'];

/** A render is evidence even when the evaluator rejects the result. Preserve both. */
export function reportAdmission(
  evaluation: Pick<Evaluation, 'admissionEligible' | 'rejectionReasons' | 'score' | 'scoreState'>,
  artifactDetails: Record<string, unknown>,
  emit: (text: string) => void = printLine,
): 0 | 3 {
  const accepted = evaluation.admissionEligible === true && evaluation.scoreState !== 'unscored';
  emit(JSON.stringify({
    ...artifactDetails,
    score: evaluation.scoreState === 'unscored' ? null : evaluation.score,
    admissionEligible: accepted,
    rejectionReasons: evaluation.rejectionReasons,
  }));
  return accepted ? 0 : 3;
}

export async function runEditions(args: string[]): Promise<void | 0 | 3> {
  const [command, path, file, dest] = args;
  if (!command || ['help', '--help'].includes(command)) return printLine(usage);
  if (command === 'compare' && args.length >= 4) return compare(path, args.slice(2));
  if (command === 'judge' && args.length === 3) {
    const { judge } = await import('../editions/Judge.js');
    return judge(path, file);
  }
  if (command === 'profile' && args.length >= 6 && args.length % 2 === 0) {
    const read = (name: string) => JSON.parse(readFileSync(name, 'utf8'));
    const votes = [];
    const inputs = [];
    let model: string | undefined;
    for (let i = 4; i < args.length; i += 2) {
      const entries = read(args[i]), responses = read(args[i+1]);
      if (path === 'model') {
        if (!responses.model || typeof responses.model !== 'string' || (model && model !== responses.model)) {
          throw new Error('Expected comparisons from one model');
        }
        model = responses.model;
      }
      const decoded = decode(entries, responses, file, path);
      inputs.push({ ballot: responses.ballot, submitted: decoded.length, omitted: entries.length - decoded.length });
      votes.push(...decoded);
    }
    const result = profile(path, file, votes);
    writeFileSync(dest, JSON.stringify({ ...result, inputs, model }, null, 2), { flag: 'wx', mode: 0o600 });
    printLine(JSON.stringify(result.byDomain));
    return;
  }
  if (command === 'compose' && args.length === 5) {
    const prompt = advisedBrief(file, path, args[4]);
    const outputRoot = resolve(dest);
    mkdirSync(outputRoot);
    const run = await runProductionCliGenerate({ prompt, domain: path, outputRoot, stateRoot: outputRoot });
    if (!run.artifactsPresent || run.result.evidence.status !== 'rendered' || run.result.evidence.runtimeErrors.length) {
      throw new Error('Composition did not render cleanly');
    }
    return reportAdmission(run.result.evaluation, { artifact: dirname(run.sourcePath), source: run.sourcePath });
  }
  if (command === 'inspect' && args.length === 2) {
    const { source, domain, digest, family } = artifact(path);
    return printLine(JSON.stringify({ domain, sourceDigest: digest, family, editable: editable(source, domain).text }, null, 2));
  }
  if (command === 'undo' && args.length === 4) {
    const parent = artifact(path);
    verifyPair(parent, artifact(file));
    writeFileSync(dest, parent.source, { flag: 'wx' });
    return;
  }
  if (command === 'edit' && args.length === 4) {
    const parent = artifact(path);
    const plan: Plan = JSON.parse(readFileSync(file, 'utf8'));
    const preservation = { ...parent, plan };
    checkPlan(preservation);
    const outputRoot = resolve(dest);
    mkdirSync(outputRoot);
    const { domain } = parent;
    const id = sha(JSON.stringify([domain, plan, parent.family, parent.libraries]));
    const prompt = plan.request + '\nPreserve everything outside the requested change. Edition ' + id;
    const run = await runProductionCliGenerate({ preservation, outputRoot, stateRoot: outputRoot, prompt, domain, attemptId: id });
    const { evidence } = run.result;
    if (!run.artifactsPresent || evidence.status !== 'rendered' || evidence.runtimeErrors.length) {
      throw new Error('Edition did not render cleanly: ' + JSON.stringify(evidence.runtimeErrors));
    }
    const child = artifact(dirname(run.sourcePath));
    verifyPair(parent, child);
    return reportAdmission(run.result.evaluation, { artifact: child.dir, digest: child.digest, edition: child.edition });
  }
  throw new Error(usage);
}
