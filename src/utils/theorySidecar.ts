import { writeFileSync } from 'node:fs';
import { Logger } from './Logger.js';
export function writeTheorySidecar(
  sourcePath: string, domain: string | undefined, theoryAssessment: readonly string[],
): boolean {
  const sidecarPath = `${sourcePath}.theory.json`;
  try {
    writeFileSync(sidecarPath, JSON.stringify({ domain, theoryAssessment, ts: new Date().toISOString() }, null, 1),);
    return true;
  } catch (err) {
    Logger.warn('theorySidecar', `theory sidecar not written (${sidecarPath}); artifact still saves:`, err);
    return false;
  }
}
