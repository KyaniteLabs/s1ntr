/**
 * CLI glue for the exact-duration fit (#711): render the accepted tone/strudel source,
 * measure it against the brief, revise exactly once with the measured critique, and attach
 * the measured fit to the provenance record. Rendering needs a browser, so it is injectable
 * and the default renderer loads the headless renderer on demand.
 */
import { readFile } from 'node:fs/promises';
import { fitWithOneRevision, type FitRecord, type RenderedAudio } from '../reverse/RenderFit.js';
import type { ReverseBrief, ReverseProvenance } from '../reverse/ReverseBrief.js';

export const FIT_DOMAINS: readonly string[] = ['tone', 'strudel'];

/** The fit runs for audio-code domains when a target duration was given. */
export function shouldFit(domain: string | undefined, brief: ReverseBrief | null): boolean {
  return !!brief && brief.provenance.durationSec !== null && !!domain && FIT_DOMAINS.includes(domain);
}

export type AudioRenderer = (code: string, domain: string, durationSec: number) => Promise<RenderedAudio>;

/** Real-time capture of the piece in a headless browser (run on a machine that may run browsers). */
export const renderAudioWithBrowser: AudioRenderer = (code, domain, durationSec) =>
  captureAudioWithBrowser(code, domain, durationSec, false);

/** Compare may read untrusted exported artifacts; never execute them in the standard renderer. */
export const renderOfflineAudioWithBrowser: AudioRenderer = (code, domain, durationSec) =>
  captureAudioWithBrowser(code, domain, durationSec, true);

async function captureAudioWithBrowser(code: string, domain: string, durationSec: number,
  offline: boolean): Promise<RenderedAudio> {
  const { HeadlessRenderer } = await import('../render/HeadlessRenderer.js');
  const renderer = new HeadlessRenderer(offline);
  try {
    await renderer.initialize();
    const stabilizationTime = Math.ceil(durationSec * 1000) + 1500;
    const result = await renderer.render(code, { domain: domain as 'tone' | 'strudel',
      ...(offline ? { networkPolicy: 'isolated' as const } : {}),
      stabilizationTime, timeout: stabilizationTime + 30000,
      // Capture and audio readback can take several times the requested duration.
      maximumDurationMs: Math.max(60000, stabilizationTime * 4) });
    if (offline && (!result.containment?.networkIsolated || !result.containment.permissionsDenied
      || !result.containment.cleanupSucceeded || !result.containment.assetDigests?.length)) {
      throw new Error('EDITION_AUDIO_CONTAINMENT_REQUIRED: comparison needs an isolated, sandboxed browser with pinned local assets');
    }
    if (!result.audio?.success || (offline && (!result.success || result.errors.length > 0))) {
      throw new Error(`REVERSE_RENDER_FAILED: ${domain}: ${result.audio?.error ?? result.error ?? 'no audio was captured'}`);
    }
    return { samples: result.audio.samples, sampleRate: result.audio.sampleRate };
  } finally {
    await renderer.close();
  }
}

export interface ReverseFitInput<Take extends { sourcePath: string } = { sourcePath: string }> {
  readonly domain: string;
  readonly brief: ReverseBrief;
  readonly sourcePath: string;
  /** Generates again with the critique appended; returns the new accepted source path. */
  readonly regenerate: (critique: string) => Promise<Take>;
  readonly render?: AudioRenderer;
}

export interface ReverseFitResult<Take extends { sourcePath: string } = { sourcePath: string }> {
  /** The revised take (with its own Create result) when one was made; the caller reports and exits from it, not from the first Create (Sol L3-17). */
  readonly revisedTake?: Take;
  readonly fit: FitRecord;
  /** The source that the fit passed on, or the last one tried. */
  readonly sourcePath: string;
  readonly provenance: ReverseProvenance;
}

export async function runReverseFit<Take extends { sourcePath: string } = { sourcePath: string }>(
  input: ReverseFitInput<Take>): Promise<ReverseFitResult<Take>> {
  const { brief, domain } = input;
  const durationSec = brief.provenance.durationSec;
  if (durationSec === null) throw new Error('REVERSE_FIT_NEEDS_DURATION: pass --duration to fit the render to a length');
  const render = input.render ?? renderAudioWithBrowser;
  const arc = brief.provenance.arc;
  let sourcePath = input.sourcePath;
  let revisedTake: Take | undefined;
  const fit = await fitWithOneRevision({
    arc, durationSec, ending: arc?.ending ?? 'hit',
    render: async () => render(await readFile(sourcePath, 'utf8'), domain, durationSec),
    revise: async (critique) => {
      // The critique says "your previous attempt"; the regenerate call starts fresh, so show it.
      const previous = await readFile(input.sourcePath, 'utf8');
      const withSource = `${critique}\n\nThe previous attempt, to revise:\n\`\`\`\n${previous}\n\`\`\``;
      revisedTake = await input.regenerate(withSource);
      sourcePath = revisedTake.sourcePath;
    },
  });
  return { fit, sourcePath, ...(revisedTake ? { revisedTake } : {}), provenance: { ...brief.provenance, fit } };
}

/** One-line summary of the last measurement for the terminal. */
export function describeFit(fit: FitRecord): string {
  const m = fit.attempts[fit.attempts.length - 1];
  const r = m.correlation === null ? 'n/a' : m.correlation;
  return `${fit.passed ? 'fits' : 'does not fit'}: length ${m.lengthSec} s (target ${fit.targetSec} s), `
    + `envelope r = ${r}, ending ${m.ending.ok ? 'ok' : 'weak'}${fit.revised ? ', revised once' : ''}`;
}
