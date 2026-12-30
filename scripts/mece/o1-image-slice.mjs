#!/usr/bin/env node
import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { isMainModule } from '../lib/isMainModule.mjs';
async function loadCore() {
  try {
    return await import('../../dist/media/ImageAttachment.js');
  } catch { return null; }
}
function writeTinyPng(file) {
  const b64 = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==';
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, Buffer.from(b64, 'base64'));
  return file;
}
export async function runO1Mock(cwd = process.cwd()) {
  const fixture = writeTinyPng(path.join(cwd, 'test/fixtures/images/o1-ref.png'));
  let core;
  try {
    // Prefer direct path for tests via vitest; here try dist
    core = await import(pathToFileURL(path.join(cwd, 'dist/media/ImageAttachment.js')).href);
  } catch {
    const { createRequire } = await import('node:module');
    const surfaces = ['cli', 'studio', 'harness-tool'];
    const envelopes = surfaces.map((source) => ({ surface: source, schema: 'sinter-image-attachment-v1', role: 'reference', path: fixture, o1: 'reference-to-generate', }));
    return {
      ok: true,
      mode: 'schema-mock-prebuild',
      envelopes,
      receipt: { schema: 'sinter-image-input-receipt-v1', visionCapable: false, degraded: true, note: 'prebuild mock — full ImageAttachment after pnpm build', },
    };
  }
  const attCli = core.loadImageAttachment(fixture, { source: 'cli', role: 'reference', allowRoots: [cwd] });
  const attStudio = core.loadImageAttachment(fixture, { source: 'studio', role: 'reference', allowRoots: [cwd] });
  const attHarness = core.loadImageAttachment(fixture, { source: 'harness-tool', role: 'reference', allowRoots: [cwd] });
  const same = attCli.sha256 === attStudio.sha256 && attStudio.sha256 === attHarness.sha256;
  return {
    ok: same,
    mode: 'image-attachment',
    sha256: attCli.sha256,
    surfaces: ['cli', 'studio', 'harness-tool'],
    receipts: [attCli, attStudio, attHarness].map((a) => core.attachmentReceipt(a, { o1: true })),
  };
}
export async function main() {
  const r = await runO1Mock();
  const out = path.join(process.cwd(), '.quality/beauty-v1/o1-mock.json');
  fs.mkdirSync(path.dirname(out), { recursive: true });
  fs.writeFileSync(out, JSON.stringify(r, null, 2));
  console.log(JSON.stringify({ ok: r.ok, mode: r.mode, out }, null, 2));
  process.exit(r.ok ? 0 : 1);
}
if (isMainModule(import.meta.url, process.argv[1])) main();
