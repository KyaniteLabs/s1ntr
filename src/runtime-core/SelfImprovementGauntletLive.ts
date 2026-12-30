import type { LLMClient } from '../llm/LLMClient.js';
import { Status } from '../types/status.js';
import { LLMModeSelfImprovementRuntime, type SelfImprovementRuntime, type SelfImprovementRuntimeResult, } from './SelfImprovementRuntime.js';
export const LIVE_GAUNTLET_DESCRIPTION =
  'Tighten the bounded runtime-core self-improvement task packet shaping and expansion budget determinism';
export interface LiveGauntletEditDetection { hasUncommittedChange: boolean; changedFiles: string[]; }
export interface LiveSelfImprovementGauntletOptions {
  llm: LLMClient;
  runtime?: SelfImprovementRuntime;
  description?: string;
  requiresMutation?: boolean;
  detectSandboxEdits: () => Promise<LiveGauntletEditDetection> | LiveGauntletEditDetection;
}
export interface LiveSelfImprovementGauntletResult {
  verified: boolean;
  description: string;
  modelName: string;
  status: Status | string;
  stepCount: number;
  mutatedFiles: string[];
  successfulMutatedFiles: string[];
  sandboxChangedFiles: string[];
  reason: string;
  runtimeResult: SelfImprovementRuntimeResult;
}
export async function runLiveSelfImprovementGauntlet(
  options: LiveSelfImprovementGauntletOptions,
): Promise<LiveSelfImprovementGauntletResult> {
  const runtime = options.runtime ?? new LLMModeSelfImprovementRuntime();
  const description = options.description ?? LIVE_GAUNTLET_DESCRIPTION;
  const requiresMutation = options.requiresMutation ?? true;
  const runtimeResult = await runtime.run({ llm: options.llm, description, requiresMutation });
  const session = runtimeResult.session;
  const mutatedFiles = Array.from(session.mutatedFiles ?? []);
  const successfulMutatedFiles = Array.from(session.successfulMutatedFiles ?? []);
  const detection = await options.detectSandboxEdits();
  const sandboxChangedFiles = detection.changedFiles;
  const runtimeMutated = mutatedFiles.length > 0;
  const runtimeSucceeded = String(session.status) === Status.SUCCESS;
  const verificationPassed = session.lastVerification?.passed === true;
  const sandboxSet = new Set(sandboxChangedFiles);
  const matchedMutations = successfulMutatedFiles.filter((file) => sandboxSet.has(file));
  const sandboxMutated = detection.hasUncommittedChange && sandboxChangedFiles.length > 0;
  const verified = runtimeSucceeded && runtimeMutated && sandboxMutated && verificationPassed && matchedMutations.length > 0;
  let reason: string;
  if (verified) {
    reason = `Bounded self-improvement edited ${matchedMutations.join(', ')} in the sandbox and the runtime tracked ${mutatedFiles.length} mutation(s).`;
  } else if (!runtimeMutated && !sandboxMutated) {
    reason = `No edit produced: runtime tracked no mutation and the sandbox has no uncommitted change (status=${session.status}).`;
  } else if (!runtimeMutated) {
    reason = `Sandbox changed (${sandboxChangedFiles.join(', ')}) but the runtime reported no in-process mutation (status=${session.status}).`;
  } else if (!sandboxMutated) {
    reason = `Runtime tracked mutation(s) (${mutatedFiles.join(', ')}) but the sandbox shows no matching uncommitted change (status=${session.status}).`;
  } else if (!runtimeSucceeded) {
    reason = `Runtime session did not succeed (status=${session.status}) despite mutations (${mutatedFiles.join(', ')}).`;
  } else if (!verificationPassed) {
    reason = `Runtime verification did not pass (passed=${String(session.lastVerification?.passed)}) for mutations (${mutatedFiles.join(', ')}).`;
  } else {
    reason = `Successful mutated files (${successfulMutatedFiles.join(', ') || 'none'}) do not match sandbox changes (${sandboxChangedFiles.join(', ')}).`;
  }
  return {
    verified,
    description,
    modelName: runtimeResult.modelName,
    status: session.status,
    stepCount: session.stepCount,
    mutatedFiles,
    successfulMutatedFiles,
    sandboxChangedFiles,
    reason,
    runtimeResult,
  };
}
