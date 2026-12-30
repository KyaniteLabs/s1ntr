import { VideoRenderError } from './VideoRenderer.js';
export async function withRenderBudget<T>(
  label: string, timeoutMs: number, work: (signal: AbortSignal) => Promise<T>, onTimeout?: () => void | Promise<void>,
): Promise<T> {
  const controller = new AbortController();
  let timer: ReturnType<typeof setTimeout> | undefined;
  const expired = new Promise<never>((_, reject) => {
    timer = setTimeout(() => {
      controller.abort();
      const stop = onTimeout ? 'render process group killed' : 'cooperative abort signalled; no hard stop registered';
      reject(new VideoRenderError('RENDER_TIMEOUT', `${label} exceeded its ${timeoutMs} ms budget; ${stop}`));
    }, timeoutMs);
  });
  const running = work(controller.signal);
  running.catch(() => {});
  try {
    return await Promise.race([running, expired]);
  } catch (err) {
    if (err instanceof VideoRenderError && err.code === 'RENDER_TIMEOUT') {
      try { await onTimeout?.(); } catch { /* the kill is best effort; the timeout is what we report */ }
    }
    throw err;
  } finally {
    clearTimeout(timer);
  }
}
export function killProcessGroup(pid: number | undefined | null): boolean {
  if (!pid || pid <= 1) return false;
  try { process.kill(-pid, 'SIGKILL'); return true; } catch { /* group gone or not a leader */ }
  try { process.kill(pid, 'SIGKILL'); return true; } catch { return false; }
}
