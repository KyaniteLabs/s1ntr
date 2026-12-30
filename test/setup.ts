/**
 * Global test setup — isolate tests from user's environment.
 *
 * Saves and clears all LLM-related env vars before tests run,
 * restores them after all tests complete. This prevents generators
 * from attempting real LLM calls when the server isn't running.
 */

import { beforeAll, afterAll, beforeEach } from 'vitest';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const nativeFetch = globalThis.fetch?.bind(globalThis);
if (nativeFetch) {
  (globalThis as typeof globalThis & { __liminalNativeFetch?: typeof fetch }).__liminalNativeFetch = nativeFetch;
}

function installQuietCanvasFallbacks(): void {
  if (typeof HTMLCanvasElement === 'undefined') return;

  function quietToDataURL(): string {
    return null as unknown as string;
  }

  Object.defineProperty(HTMLCanvasElement.prototype, 'getContext', {
    configurable: true,
    writable: true,
    value: () => null,
  });

  Object.defineProperty(HTMLCanvasElement.prototype, 'toDataURL', {
    configurable: true,
    writable: true,
    // toDataURL is unsupported in jsdom without canvas. Preserve that null
    // behavior without invoking jsdom's not-implemented logger.
    value: quietToDataURL,
  });
}

installQuietCanvasFallbacks();

function installQuietAudioFallbacks(): void {
  if (typeof (globalThis as any).AudioContext === 'undefined') {
    (globalThis as any).AudioContext = class QuietAudioContext {
      close() { return Promise.resolve(); }
      createGain() { return { gain: { value: 0 }, connect: () => {}, disconnect: () => {} }; }
      createOscillator() { return { connect: () => {}, start: () => {}, stop: () => {}, disconnect: () => {} }; }
      createAnalyser() { return { connect: () => {}, disconnect: () => {} }; }
      get destination() { return {}; }
      get currentTime() { return 0; }
      get sampleRate() { return 44100; }
      get state() { return 'running'; }
      resume() { return Promise.resolve(); }
    };
  }
  if (typeof (globalThis as any).OfflineAudioContext === 'undefined') {
    (globalThis as any).OfflineAudioContext = class QuietOfflineAudioContext {
      constructor(_channels?: number, _length?: number, _sampleRate?: number) {}
      startRendering() { return Promise.resolve({ getChannelData: () => new Float32Array(0) } as any); }
      createGain() { return { gain: { value: 0 }, connect: () => {}, disconnect: () => {} }; }
      get destination() { return {}; }
      get currentTime() { return 0; }
      get sampleRate() { return 44100; }
    };
  }
}

installQuietAudioFallbacks();

// Environment variables to isolate
const LEGACY_LLM_ENV_KEYS = [
  'LIMINAL_LLM_PROVIDER',
  'LIMINAL_LLM_API_KEY',
  'LIMINAL_LLM_BASE_URL',
  'LIMINAL_LLM_MODEL',
  'LIMINAL_HARNESS_API_KEY',
  'LIMINAL_HARNESS_BASE_URL',
  'LIMINAL_HARNESS_MODEL',
  'LIMINAL_EVALUATOR_API_KEY',
  'LIMINAL_EVALUATOR_BASE_URL',
  'LIMINAL_EVALUATOR_MODEL',
  'ATELIER_LLM_API_KEY',
  'ATELIER_LLM_BASE_URL',
  'OPENAI_API_KEY',
  'ANTHROPIC_API_KEY',
  'ANTHROPIC_AUTH_TOKEN',
  'ANTHROPIC_BASE_URL',
  'GLM_API_KEY',
  'KIMI_API_KEY',
  'MOONSHOT_API_KEY',
  'GEMINI_API_KEY',
  'GOOGLE_API_KEY',
  'OPENROUTER_API_KEY',
  'MINIMAX_API_KEY',
  'MISTRAL_API_KEY',
  'DEEPSEEK_API_KEY',
  'ZAI_API_KEY',
  'Z_AI_API_KEY',
  'MINIMAX_CODE_API_KEY',
  'DEEPINFRA_API_KEY',
  'XAI_API_KEY',
  'GROK_API_KEY',
  'KILO_API_KEY',
  'CODEX_PROXY_API_KEY',
  'CODEX_PROXY_BASE_URL',
  'LIMINAL_CODEX_PROXY_BASE_URL',
  'LMSTUDIO_API_KEY',
  'OLLAMA_API_KEY',
  'OLLAMA_HOST',
  'OLLAMA_BASE_URL',
  'OLLAMA_URL',
  'SINTER_CONFIG_PATH',
  'LIMINAL_CONFIG_PATH',
  'LIMINAL_REASONING_URL',
  'LLM_PROVIDER',
  'LLM_API_KEY',
  'LLM_BASE_URL',
  'LLM_MODEL',
  'HARNESS_API_KEY',
  'HARNESS_BASE_URL',
  'HARNESS_MODEL',
  'EVALUATOR_API_KEY',
  'EVALUATOR_BASE_URL',
  'EVALUATOR_MODEL',
  'LIMINAL_EVALUATOR_DECISION_MODEL',
  'LIMINAL_EVALUATOR_DECISION_BASE_URL',
  'LIMINAL_EVALUATOR_DECISION_TIMEOUT',
  'EVALUATOR_DECISION_MODEL',
  'EVALUATOR_DECISION_BASE_URL',
  'EVALUATOR_DECISION_TIMEOUT',
] as const;

// Canonical SINTER names take precedence at runtime, so isolate both brands.
const LLM_ENV_KEYS = [...new Set(LEGACY_LLM_ENV_KEYS.flatMap(key =>
  key.startsWith('LIMINAL_') ? [key, key.replace(/^LIMINAL_/, 'SINTER_')] : [key],
))];

// CI-specific variables that tests might depend on
const CI_ENV_KEYS = [
  'CI',
  'GITHUB_ACTIONS',
  'GITLAB_CI',
  'CIRCLECI',
  'TRAVIS',
  'JENKINS_URL',
] as const;

const saved: Record<string, string | undefined> = {};
let originalTestEnv: string | undefined;

// Per-file throwaway root for the Sinter object store. Without this, any test
// that runs a loop / preview server writes `.sinter/objects` and
// `.sinter/refs/gallery/<project>` into the repo working tree (that is how
// test-fixture refs leaked into the tracked tree). resolveSinterProjectRoot()
// in src/fs/projectRoot.ts reads SINTER_PROJECT_ROOT and falls back to cwd.
let sinterRootDir: string | undefined;
let savedSinterRoot: string | undefined;
let savedEventLedgerPath: string | undefined;

beforeAll(() => {
  // Always clear LLM environment variables so ordinary unit tests never see
  // real credentials or make accidental live calls. Original values are saved
  // to a global property that live suites can opt into reading locally —
  // they no longer leak into the process.env of every test.
  const originalLLMEnv: Record<string, string | undefined> = {};
  for (const key of LLM_ENV_KEYS) {
    saved[key] = process.env[key];
    originalLLMEnv[key] = process.env[key];
    delete process.env[key];
  }
  // Live suites that need credentials read from this snapshot instead of
  // relying on global env preservation (which leaked credentials to unit tests).
  ;(globalThis as typeof globalThis & { __liminalOriginalLLMEnv?: Record<string, string | undefined> }).__liminalOriginalLLMEnv = originalLLMEnv;

  // Save CI environment state
  for (const key of CI_ENV_KEYS) {
    saved[key] = process.env[key];
  }

  // Save test environment marker
  originalTestEnv = process.env.NODE_ENV;
  process.env.NODE_ENV = 'test';
  process.env.VITEST = 'true';

  // Redirect the Sinter object store to a throwaway dir so loop/preview runs
  // never write the content-addressable store into the repo tree.
  savedSinterRoot = process.env.SINTER_PROJECT_ROOT;
  sinterRootDir = mkdtempSync(join(tmpdir(), 'sinter-test-root-'));
  process.env.SINTER_PROJECT_ROOT = sinterRootDir;
  // Telemetry events default to ~/.sinter/telemetry/events. Without this, a unit run wrote fake
  // generation.scored rows (model test-model, score 0.92) into the operator's real ledger.
  savedEventLedgerPath = process.env.SINTER_EVENT_LEDGER_PATH;
  process.env.SINTER_EVENT_LEDGER_PATH = join(sinterRootDir, 'telemetry', 'events');
});

beforeEach(() => {
  installQuietCanvasFallbacks();
  installQuietAudioFallbacks();

  // Always clear LLM env vars — live suites manage their own credentials
  // locally instead of relying on global process.env preservation.
  for (const key of LLM_ENV_KEYS) {
    delete process.env[key];
  }

  // Ensure test environment is set
  process.env.NODE_ENV = 'test';
  process.env.VITEST = 'true';
});

afterAll(() => {
  // Restore LLM environment variables
  for (const key of LLM_ENV_KEYS) {
    if (saved[key] !== undefined) {
      process.env[key] = saved[key];
    } else {
      delete process.env[key];
    }
  }
  delete (globalThis as typeof globalThis & {
    __liminalOriginalLLMEnv?: Record<string, string | undefined>;
  }).__liminalOriginalLLMEnv;
  
  // Restore CI environment variables
  for (const key of CI_ENV_KEYS) {
    if (saved[key] !== undefined) {
      process.env[key] = saved[key];
    }
  }
  
  // Restore original test environment
  if (originalTestEnv !== undefined) {
    process.env.NODE_ENV = originalTestEnv;
  } else {
    delete process.env.NODE_ENV;
  }

  // Restore Sinter store root and remove the throwaway directory.
  if (savedSinterRoot !== undefined) {
    process.env.SINTER_PROJECT_ROOT = savedSinterRoot;
  } else {
    delete process.env.SINTER_PROJECT_ROOT;
  }
  if (savedEventLedgerPath !== undefined) {
    process.env.SINTER_EVENT_LEDGER_PATH = savedEventLedgerPath;
  } else {
    delete process.env.SINTER_EVENT_LEDGER_PATH;
  }
  if (sinterRootDir) {
    rmSync(sinterRootDir, { recursive: true, force: true });
    sinterRootDir = undefined;
  }

  // Keep VITEST=true during cleanup to prevent side effects
});

// Global test timeout configuration
export const TEST_TIMEOUT = 30000;
export const E2E_TIMEOUT = 120000;
