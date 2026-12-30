import { AsyncLocalStorage } from 'node:async_hooks';
export type EvaluatorScope = <T>(call: () => Promise<T>) => Promise<T>;
const scopes = new AsyncLocalStorage<EvaluatorScope>();
export function withEvaluatorScope<T>(scope: EvaluatorScope, operation: () => Promise<T>): Promise<T> { return scopes.run(scope, operation); }
export function evaluatorCall<T>(call: () => Promise<T>): Promise<T> {
  const scope = scopes.getStore();
  return scope ? scope(call) : call();
}
