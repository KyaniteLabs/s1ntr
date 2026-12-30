import path from 'node:path';
import { randomUUID } from 'node:crypto';
import { withEvaluatorScope } from '../core/EvaluatorScope.js';
import { createProductionLiminalRuntime, type ProductionLiminalRuntime } from '../runtime-core/ProductionLiminalRuntime.js';
export interface ProductionProviderEffectInput<T> {
  readonly idempotencyKey: string;
  readonly binding: unknown;
  readonly outputRoot?: string;
  readonly maxGeneratorAttempts?: number;
  readonly replayOnly?: boolean;
  readonly effect: () => Promise<T>;
}
type RuntimeFactory = (options: { root?: string }) => Promise<ProductionLiminalRuntime>;
export async function runProductionCliProviderEffect<T>(
  input: ProductionProviderEffectInput<T> & { readonly role?: 'generator' | 'evaluator' }, runtimeFactory: RuntimeFactory = createProductionLiminalRuntime,
): Promise<T> {
  if (input.outputRoot !== undefined && !path.isAbsolute(input.outputRoot)) { throw new Error('GOVERNED_PROVIDER_EFFECT_ROOT_NOT_ABSOLUTE'); }
  const runtime = await runtimeFactory(input.outputRoot === undefined ? {} : { root: input.outputRoot });
  try {
    const surface = (input.binding as { surface?: string } | null | undefined)?.surface;
    const maxGeneratorAttempts = input.maxGeneratorAttempts ?? (surface === 'gui-live-music' || surface === 'gui-live-visuals' ? 1 : undefined);
    const role = input.role ?? 'generator';
    return await runtime.port.runResearchProviderEffect({
      idempotencyKey: input.idempotencyKey,
      binding: input.binding,
      identity: runtime.identities[role],
      role,
      maxTransportAttempts: role === 'evaluator' ? 1 : maxGeneratorAttempts ?? 1,
      countActualAttempts: role === 'evaluator' || maxGeneratorAttempts !== undefined,
      ...(input.replayOnly ? { replayOnly: true } : {}),
      effect: input.effect,
    });
  } finally {
    await runtime.close();
  }
}
export async function runProductionCliCycleEffect<T>(
  input: ProductionProviderEffectInput<T> & { readonly maxGeneratorAttempts: number }, runtimeFactory: RuntimeFactory = createProductionLiminalRuntime,
): Promise<T> {
  if (input.outputRoot !== undefined && !path.isAbsolute(input.outputRoot)) { throw new Error('GOVERNED_PROVIDER_EFFECT_ROOT_NOT_ABSOLUTE'); }
  const runtime = await runtimeFactory(input.outputRoot === undefined ? {} : { root: input.outputRoot });
  try {
    return await runtime.port.runResearchProviderEffect({
      idempotencyKey: input.idempotencyKey,
      binding: input.binding,
      identity: runtime.identities.generator,
      role: 'generator',
      maxTransportAttempts: input.maxGeneratorAttempts,
      countActualAttempts: true,
      effect: () => withEvaluatorScope(call => runtime.port.runResearchProviderEffect({
        idempotencyKey: `${input.idempotencyKey}:evaluate:${randomUUID()}`,
        binding: { parent: input.binding, phase: 'evaluate' },
        identity: runtime.identities.evaluator,
        role: 'evaluator',
        maxTransportAttempts: 1,
        countActualAttempts: true,
        effect: call,
      }), input.effect),
    });
  } finally {
    await runtime.close();
  }
}
