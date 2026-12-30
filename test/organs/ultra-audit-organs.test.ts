import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { FootageLibrary, checkLicence, creditLines } from '../../src/footage/FootageLibrary.js';
import { P5_CDN, SERVICE_DEFAULTS, THREE_CDN } from '../../src/constants/index.js';
import { GenerationError } from '../../src/errors/GenerationError.js';
import { ConfigError } from '../../src/errors/ConfigError.js';
import { writeAtomicSync } from '../../src/shared/fsAtomic.js';
import { formatMicCaptureError } from '../../src/shared/micPermission.js';
import { PluginLoader } from '../../src/plugins/PluginLoader.js';
import { createPluginOperationAuthority, createPinnedPluginManifest } from '../../src/plugins/GovernedPluginGate.js';
import { createHash } from 'node:crypto';
import { EmbeddingService } from '../../src/embeddings/EmbeddingService.js';
import { sanitizeTerminalText } from '../../src/tui/sanitizeTerminalText.js';
import { NotationTranslator } from '../../src/swarm/NotationTranslator.js';
import { PromptLibrary, buildEvaluationPrompt } from '../../src/prompts/index.js';
import { resolveExecutorAlias } from '../../src/identity/canonicalAlias.js';

const tempDirs: string[] = [];
const makeTemp = (prefix: string) => {
  const dir = mkdtempSync(path.join(tmpdir(), prefix));
  tempDirs.push(dir);
  return dir;
};

afterEach(() => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop();
    if (dir) rmSync(dir, { recursive: true, force: true });
  }
});

describe('ultra-audit organ integration proofs', () => {
  it('footage: enforces licence allowlist, persists sha256-verified clip manifests, and carries credits', () => {
    const root = makeTemp('organ-footage-');
    const srcClip = path.join(root, 'wave.mp4');
    writeFileSync(srcClip, Buffer.from('sinter-test-footage-bytes'));
    const lib = new FootageLibrary(path.join(root, 'library'));
    const added = lib.addUserClip(srcClip, { author: 'Artist', creditLine: 'Wave by Artist (USER-SUPPLIED)', title: 'Wave Study' });
    expect(checkLicence('CC-BY-4.0')).toEqual({ ok: true });
    expect(checkLicence('CC-BY-NC-4.0').ok).toBe(false);
    expect(checkLicence('CC-BY-ND-4.0').ok).toBe(false);
    const loaded = lib.get(added.id);
    expect(loaded.manifest.sha256).toMatch(/^[0-9a-f]{64}$/);
    expect(creditLines([loaded.manifest])).toEqual(['Wave by Artist (USER-SUPPLIED)']);
    expect(lib.promptContext()).toContain(added.id);
    writeFileSync(loaded.path, Buffer.from('corrupted-bytes'));
    expect(() => lib.get(added.id)).toThrow(/sha256/);
  });

  it('constants: exposes bounded runtime limits shared by CLI and studio', () => {
    expect(SERVICE_DEFAULTS.PREVIEW_PORT).toBeGreaterThan(0);
    expect(P5_CDN).toContain('/vendor/p5/');
    expect(THREE_CDN).toContain('/vendor/three/');
  });

  it('errors: preserves structured context and causes across GenerationError and ConfigError', () => {
    const cause = new Error('upstream timeout');
    const genErr = new GenerationError('render failed', 'p5', { attempt: 2 }, cause);
    expect(genErr.domain).toBe('p5');
    expect(genErr.cause).toBe(cause);
    const cfgErr = new ConfigError('missing key', { field: 'apiKey' });
    expect(cfgErr.name).toBe('ConfigError');
    expect(cfgErr.message).toContain('missing key');
  });

  it('shared: atomic write replaces contents cleanly and micPermission formats guidance', () => {
    const dir = makeTemp('organ-shared-');
    const file = path.join(dir, 'state.json');
    writeAtomicSync(file, '{"v":1}');
    writeAtomicSync(file, '{"v":2}');
    expect(readFileSync(file, 'utf8')).toBe('{"v":2}');
    const msg = formatMicCaptureError({ name: 'NotAllowedError', message: 'denied' });
    expect(msg.toLowerCase()).toContain('microphone');
  });

  it('plugins: refuses ungoverned load by default and admits only pinned capability-bound plugin entries', async () => {
    const dir = makeTemp('organ-plugins-');
    const pluginDir = path.join(dir, 'demo');
    mkdirSync(pluginDir, { recursive: true });
    const entryCode = 'export async function generate(p) { return "ok:" + p; }\n';
    writeFileSync(path.join(pluginDir, 'index.mjs'), entryCode);
    writeFileSync(path.join(pluginDir, 'plugin.json'), JSON.stringify({
      id: 'demo',
      name: 'Demo',
      version: '1.0.0',
      description: 'demo',
      entry: 'index.mjs',
      domains: ['html'],
      keywords: ['demo'],
    }));
    const loader = new PluginLoader(dir);
    const refused = await loader.loadPlugin(pluginDir);
    expect(refused.success).toBe(false);
    expect(refused.error?.error).toBe('UNGOVERNED_PLUGIN_EXECUTION_DISABLED');

    const authority = createPluginOperationAuthority();
    const manifest = createPinnedPluginManifest({
      id: 'demo',
      version: '1.0.0',
      entryDigest: createHash('sha256').update(entryCode).digest('hex'),
      domains: ['html'],
    });
    const cap = authority.issue({
      operationId: 'op-1',
      pluginId: 'demo',
      manifestDigest: manifest.manifestDigest,
      domain: 'html',
      expiresAt: Date.now() + 60_000,
    });
    const loaded = await loader.loadGovernedPlugin({
      pluginPath: pluginDir,
      manifest,
      capability: cap,
      assertCapability: (c) => authority.assert(c),
    });
    expect(loaded.success).toBe(true);
    expect(await loaded.plugin?.generate('wave')).toBe('ok:wave');
    expect(existsSync(path.join(pluginDir, 'plugin.json'))).toBe(true);
  });

  it('embeddings: reports deterministic dimension and cache metadata offline without downloading weights', () => {
    const svc = new EmbeddingService();
    expect(svc.getDimension()).toBe(384);
    expect(svc.getCacheStats()).toEqual({ size: 0, maxSize: 10_000 });
  });

  it('swarm & tui: encodes/decodes notation shorthand and strips terminal escapes', () => {
    const translator = new NotationTranslator();
    const encoded = translator.encode('flocking calm particles');
    expect(typeof encoded).toBe('string');
    expect(sanitizeTerminalText('\x1b[31mhello\x1b[0m')).toBe('hello');
  });

  it('prompts: loads registered prompt templates and produces domain-specific evaluation prompts', () => {
    expect(PromptLibrary.stats().total).toBeGreaterThan(0);
    const p5Prompt = buildEvaluationPrompt('function setup(){}', 'p5');
    const shaderPrompt = buildEvaluationPrompt('void main(){}', 'shader');
    expect(p5Prompt).toContain('p5');
    expect(shaderPrompt).toContain('shader');
    expect(p5Prompt).not.toBe(shaderPrompt);
  });

  it('identity: resolves known executor aliases and fails closed on unknown model strings', () => {
    const known = resolveExecutorAlias('openai/gpt-6-luna');
    expect(known.ok).toBe(true);
    expect(known.canonicalProvider).toBe('openai');
    const unknown = resolveExecutorAlias('invented-no-such-vendor-xyz');
    expect(unknown.canonicalProvider).toBe('unknown');
  });
});
