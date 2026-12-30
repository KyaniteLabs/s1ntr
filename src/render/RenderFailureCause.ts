import type { RenderResult } from './HeadlessRenderer.js';
export type RenderFailureCause = 'host-contention' | 'infra' | 'candidate';
export function classifyRenderFailure(
  result: Pick<RenderResult, 'success' | 'error' | 'pageErrors' | 'screenshot' | 'rendered' | 'setupDeadline'>,
): RenderFailureCause | undefined {
  if (result.success) return undefined;
  if (result.setupDeadline) return 'infra';
  const lowerError = (result.pageErrors ?? []) .reduce((message, thrown) => message.split(thrown).join(''), result.error || '') .toLowerCase();
  if (lowerError.includes('render_host_contention')) return 'host-contention';
  if (!result.screenshot?.success && (
    lowerError.includes('failed to initialize headless browser') || lowerError.includes('browser context not initialized')
    || lowerError.includes('executable')
    || lowerError.includes('sandbox unavailable')
    || lowerError.includes('playwright')
    || lowerError.includes('chromium')
    || lowerError.includes('browser')
    || lowerError.includes('spawn')
    || lowerError.includes('econnrefused'))) return 'infra';
  return 'candidate';
}
