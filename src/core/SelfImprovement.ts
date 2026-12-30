export interface ImprovementContext { depth: number; lastRequestTime?: number; }
export interface RequestImprovementOptions { maxDepth?: number; requestTimeoutMs?: number; rateLimitMs?: number; }
const DEFAULT_MAX_DEPTH = 3;
const DEFAULT_REQUEST_TIMEOUT_MS = 60_000;
export type ImprovementGenerator = (prompt: string, signal?: AbortSignal) => Promise<string>;
export async function requestImprovement(
  prompt: string, context: ImprovementContext, options: RequestImprovementOptions, generator: ImprovementGenerator
): Promise<string> {
  const maxDepth = options.maxDepth ?? DEFAULT_MAX_DEPTH;
  const requestTimeoutMs = options.requestTimeoutMs ?? DEFAULT_REQUEST_TIMEOUT_MS;
  const rateLimitMs = options.rateLimitMs;
  if (context.depth >= maxDepth) {
    throw new Error(`Max improvement depth exceeded (depth=${context.depth}, maxDepth=${maxDepth})`);
  }
  if (rateLimitMs != null && context.lastRequestTime != null) {
    const elapsed = Date.now() - context.lastRequestTime;
    if (elapsed < rateLimitMs) {
      throw new Error(`Rate limit: wait ${rateLimitMs - elapsed}ms before next improvement request`);
    }
  }
  context.lastRequestTime = Date.now();
  const controller = new AbortController();
  let timeoutId: ReturnType<typeof setTimeout>;
  const timeoutPromise = new Promise<never>((_, reject) => { timeoutId = setTimeout(() => { controller.abort(); reject(new DOMException('Request timeout', 'AbortError')); }, requestTimeoutMs); });
  try {
    const result = await Promise.race([generator(prompt, controller.signal), timeoutPromise]);
    return result;
  } finally {
    clearTimeout(timeoutId!);
  }
}
