import { AsyncLocalStorage } from 'node:async_hooks';
export interface GeneratorOverride { baseUrl: string; model: string; apiKey?: string; }
const storage = new AsyncLocalStorage<GeneratorOverride | undefined>();
export function runWithGeneratorOverride<T>(override: GeneratorOverride | null | undefined, fn: () => T): T { return storage.run(override ?? undefined, fn); }
export function getActiveGeneratorOverride(): GeneratorOverride | undefined { return storage.getStore(); }
