export function pageScript<A>(fn: (arg: A) => void, arg: A): string {
  return `{const __name=(value)=>value;(${fn.toString()})(${JSON.stringify(arg)});}`;
}
