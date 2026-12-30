import fs from 'node:fs/promises';
import path from 'node:path';
import { renderBlender, type BlenderRenderOptions, type BlenderRenderResult } from './BlenderRenderer.js';
import { capturePlayableScreenshot } from './capturePlayableScreenshot.js';
import { canonicalDomainId } from '../types/domains.js';
import { writeFileAtomic } from '../utils/atomicWrite.js';
export {
  AUDIO_PREPRESS_DOMAINS,
  evaluatePrepressPhysics,
  type PrepressStats,
  type PrepressVerdict,
} from './PrepressPhysics.js';
export interface RenderArtifactInput { domain: string; source: string; outFile: string; signal?: AbortSignal; blenderOptions?: Omit<BlenderRenderOptions, 'signal'>; }
export interface RenderArtifactResult { domain: string; ok: boolean; outputPath?: string; error?: string; blender?: BlenderRenderResult; }
export async function renderArtifact(input: RenderArtifactInput): Promise<RenderArtifactResult> {
  const domain = canonicalDomainId(input.domain);
  if (input.signal?.aborted) { return { domain, ok: false, error: 'aborted' }; }
  if (domain === 'blender') {
    const res = await renderBlender(input.source, { ...input.blenderOptions, signal: input.signal, });
    let outputPath = res.pngPath;
    if (res.success && res.png && input.outFile && !res.pngPath) {
      await fs.mkdir(path.dirname(input.outFile), { recursive: true });
      await writeFileAtomic(input.outFile, res.png);
      outputPath = input.outFile;
    }
    return { domain, ok: res.success, outputPath, error: res.error, blender: res, };
  }
  try {
    await capturePlayableScreenshot(input.source, input.outFile);
    return { domain, ok: true, outputPath: input.outFile };
  } catch (error) { return { domain, ok: false, error: error instanceof Error ? error.message : String(error), }; }
}
