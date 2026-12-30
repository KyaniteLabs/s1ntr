import type { RenderDomain } from './HeadlessRenderer.js';
export const CSP_COSMETIC_BLOCK = /^(?:Loading|Refused to load) the (?:stylesheet|font) '[^']*' (?:because it )?violates the following Content Security Policy directive/;
export const PLAY_BUTTON: Partial<Record<RenderDomain, string>> = { tone: '#start, #sinter-tone-start', strudel: '#sinter-strudel-play', };
export type PlaybackState = 'playing' | 'booting' | 'idle' | 'failed' | 'waiting';
export function readPlaybackState(domain: string): PlaybackState {
  if (domain === 'strudel') {
    const status = document.getElementById('sinter-strudel-status')?.textContent ?? '';
    if (/^Playing/.test(status)) return 'playing';
    if (/error/i.test(status)) return 'failed';
    if (/booting/i.test(status)) return 'booting';
    if (/^Ready/.test(status)) return 'idle';
    return 'waiting';
  }
  const page = window as unknown as { Tone?: { context?: { state?: string } }; __audioCaptureDestinations?: Array<{ context: { state: string } }>; };
  const running = page.Tone?.context?.state === 'running' || (page.__audioCaptureDestinations ?? []).some((node) => node.context.state === 'running');
  return running ? 'playing' : 'waiting';
}
