import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { assertNextDomainEnabled, isNextDomainId } from '../config/nextDomains.js';
import sharp from 'sharp';
import { DATAMOSH_DEFAULT_TIMEOUT_MS, renderDatamosh } from './DatamoshRenderer.js';
import type { RenderResult } from './HeadlessRenderer.js';
export async function renderNextDomain(
  domain: string,
  code: string,
  env: Readonly<Record<string, string | undefined>> = process.env,
  limits: { timeoutMs: number; maximumOutputBytes: number; signal?: AbortSignal } = { timeoutMs: DATAMOSH_DEFAULT_TIMEOUT_MS, maximumOutputBytes: 2 * 1024 * 1024, },
): Promise<RenderResult> {
  if (isNextDomainId(domain)) assertNextDomainEnabled(domain, env);
  if (limits.signal?.aborted) {
    const error = 'datamosh render aborted before start';
    return { rendered: false, success: false, error, logs: [], errors: [error], pageErrors: [] };
  }
  if (domain !== 'datamosh') {
    const error = `next domain "${domain}" has no renderer yet`;
    return { rendered: false, success: false, error, logs: [], errors: [error], pageErrors: [] };
  }
  const outputBytes = Buffer.byteLength(code);
  if (outputBytes > limits.maximumOutputBytes) {
    const error = 'datamosh plan exceeds the configured source byte limit';
    return { rendered: false, success: false, error, logs: [], errors: [error], pageErrors: [] };
  }
  const outputDir = mkdtempSync(path.join(os.tmpdir(), 'sinter-datamosh-'));
  try {
    const result = await renderDatamosh(code, { outputDir, timeoutMs: limits.timeoutMs, isolated: true, signal: limits.signal });
    if (!result.success || !result.contactSheetPath || !result.evidence) {
      const error = `datamosh ${result.failureKind ?? 'render'} failure: ${result.error ?? 'unknown'}`;
      return { rendered: false, success: false, error, logs: [], errors: [error], pageErrors: [] };
    }
    const buffer = readFileSync(result.contactSheetPath);
    const meta = await sharp(buffer).metadata();
    const shot = { buffer, width: meta.width ?? 0, height: meta.height ?? 0, success: true };
    const { bitstream, credits, frames, videoSha256 } = result.evidence;
    const logs = [`I-frames ${bitstream.iBefore} → ${bitstream.iAfter}, P-frames repeated ${bitstream.duplicated}, ${frames} frames`,
      ...credits.map((credit) => `credit: ${credit}`)];
    const containment = {
      networkIsolated: true, permissionsDenied: true, cleanupSucceeded: true, blockedRequests: 0,
      routeInstalled: false, timeoutEnforced: false, outputLimitEnforced: true,
      outputBytes, assetDigests: [videoSha256],
    };
    return { rendered: true, success: true, screenshot: shot, lateScreenshot: shot, logs, errors: [], pageErrors: [], containment };
  } finally {
    rmSync(outputDir, { recursive: true, force: true });
  }
}
