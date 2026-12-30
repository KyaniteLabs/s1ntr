import { readFile } from 'node:fs/promises';
import { fitWithOneRevision, type FitRecord, type RenderedAudio } from '../reverse/RenderFit.js';
import type { ReverseBrief, ReverseProvenance } from '../reverse/ReverseBrief.js';
export const FIT_DOMAINS: readonly string[] = ['tone', 'strudel'];
export function shouldFit(domain: string | undefined, brief: ReverseBrief | null): boolean { return !!brief && brief.provenance.durationSec !== null && !!domain && FIT_DOMAINS.includes(domain); }
export type AudioRenderer = (code: string, domain: string, durationSec: number) => Promise<RenderedAudio>;
export const renderAudioWithBrowser: AudioRenderer = async (code, domain, durationSec) => {
  const { HeadlessRenderer } = await import('../render/HeadlessRenderer.js');
  const renderer = new HeadlessRenderer();
  try {
    await renderer.initialize();
    const stabilizationTime = Math.ceil(durationSec * 1000) + 1500;
    const result = await renderer.render(code, { domain: domain as 'tone' | 'strudel', stabilizationTime, timeout: stabilizationTime + 30000, maximumDurationMs: Math.max(60000, stabilizationTime * 4) });
    if (!result.audio?.success) {
      throw new Error(`REVERSE_RENDER_FAILED: ${domain}: ${result.audio?.error ?? result.error ?? 'no audio was captured'}`);
    }
    return { samples: result.audio.samples, sampleRate: result.audio.sampleRate };
  } finally {
    await renderer.close();
  }
};
export interface ReverseFitInput<Take extends { sourcePath: string } = { sourcePath: string }> {
  readonly domain: string;
  readonly brief: ReverseBrief;
  readonly sourcePath: string;
  readonly regenerate: (critique: string) => Promise<Take>;
  readonly render?: AudioRenderer;
}
export interface ReverseFitResult<Take extends { sourcePath: string } = { sourcePath: string }> {
  readonly revisedTake?: Take;
  readonly fit: FitRecord;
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
      const previous = await readFile(input.sourcePath, 'utf8');
      const withSource = `${critique}\n\nThe previous attempt, to revise:\n\`\`\`\n${previous}\n\`\`\``;
      revisedTake = await input.regenerate(withSource);
      sourcePath = revisedTake.sourcePath;
    },
  });
  return { fit, sourcePath, ...(revisedTake ? { revisedTake } : {}), provenance: { ...brief.provenance, fit } };
}
export function describeFit(fit: FitRecord): string {
  const m = fit.attempts[fit.attempts.length - 1];
  const r = m.correlation === null ? 'n/a' : m.correlation;
  return `${fit.passed ? 'fits' : 'does not fit'}: length ${m.lengthSec} s (target ${fit.targetSec} s), `
    + `envelope r = ${r}, ending ${m.ending.ok ? 'ok' : 'weak'}${fit.revised ? ', revised once' : ''}`;
}
