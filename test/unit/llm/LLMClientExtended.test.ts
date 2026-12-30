import fs from 'fs/promises';
import os from 'os';
import path from 'path';
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { err } from 'neverthrow';
import { runWithGeneratorOverride } from '../../../src/llm/generatorOverrideContext.js';

// ============================================================================
// SECURITY NOTICE: All API keys in this file are FAKE test values.
// ============================================================================

import {
  LLMClient,
  sanitizeOutput,
  sanitizeOutputWithReasoning,
  isCodeComplete,
  LLMError,
  LLMTimeoutError,
  LLMAuthError,
  LLMRateLimitError,
} from '../../../src/llm/LLMClient.js';
import { RetryManager } from '../../../src/llm/RetryManager.js';

// The env() utility wraps process.env with LIMINAL_ prefix
// env('LLM_BASE_URL') => process.env.LIMINAL_LLM_BASE_URL

describe('sanitizeOutput', () => {
  it('extracts code from markdown fences', () => {
    const input = 'Here is the code:\n```javascript\nconst x = 1;\n```';
    const result = sanitizeOutput(input);

    expect(result.code).toBe('const x = 1;');
    expect(result.success).toBe(true);
    expect(result.isComplete).toBe(true);
  });

  it('strips <think/> tags before processing', () => {
    const input = '<think reasoning>some thought</think>const x = 1;';
    const result = sanitizeOutput(input);

    expect(result.code).toBe('const x = 1;');
    expect(result.success).toBe(true);
  });

  it('strips leading narrative text before code', () => {
    const input = "Here is my solution:\nLet me write some code.\nconst result = 42;";
    const result = sanitizeOutput(input);

    expect(result.code).toBe('const result = 42;');
    expect(result.success).toBe(true);
  });

  it('detects code starting with function keyword', () => {
    const input = "I'll create a function.\nfunction hello() { return 'world'; }";
    const result = sanitizeOutput(input);

    expect(result.code).toBe("function hello() { return 'world'; }");
    expect(result.success).toBe(true);
  });

  it('detects code starting with class keyword', () => {
    const input = 'class MyClass {\n  constructor() {}\n}';
    const result = sanitizeOutput(input);

    expect(result.code).toContain('class MyClass');
  });

  it('detects code starting with import keyword', () => {
    const input = "import { foo } from 'bar';\nconst x = foo;";
    const result = sanitizeOutput(input);

    expect(result.code).toContain("import { foo } from 'bar'");
  });

  it('detects HTML DOCTYPE as code start', () => {
    const input = 'Here is the HTML:\n<!DOCTYPE html><html></html>';
    const result = sanitizeOutput(input);

    expect(result.code).toContain('<!DOCTYPE html>');
  });

  it('detects HTML <html> as code start', () => {
    const input = '<html><body>Hello</body></html>';
    const result = sanitizeOutput(input);

    expect(result.code).toContain('<html>');
  });

  it('detects <script> as code start', () => {
    const input = '<script>console.log("hi")</script>';
    const result = sanitizeOutput(input);

    expect(result.code).toContain('<script>');
  });

  it('detects export keyword as code start', () => {
    const input = "Here's the module:\nexport const foo = 'bar';";
    const result = sanitizeOutput(input);

    expect(result.code).toBe("export const foo = 'bar';");
  });

  it('detects return keyword as code start', () => {
    const input = 'return 42;';
    const result = sanitizeOutput(input);

    expect(result.code).toBe('return 42;');
  });

  it('returns success=false for empty content', () => {
    const result = sanitizeOutput('');

    expect(result.code).toBe('');
    expect(result.success).toBe(false);
  });

  it('returns success=false for whitespace-only content after stripping', () => {
    const result = sanitizeOutput('   \n   ');

    expect(result.success).toBe(false);
  });

  it('handles multiple <think/> tags', () => {
    const input = '<think step 1>first</think><think step 2>second</think>const x = 1;';
    const result = sanitizeOutput(input);

    expect(result.code).toBe('const x = 1;');
    expect(result.success).toBe(true);
  });
});

describe('sanitizeOutputWithReasoning', () => {
  it('extracts reasoning from <think/> tags', () => {
    const input = '<think >analyze the problem</think>const x = 1;';
    const result = sanitizeOutputWithReasoning(input);

    expect(result.sanitized.code).toBe('const x = 1;');
    expect(result.sanitized.success).toBe(true);
    expect(result.extractedReasoning).toContain('analyze the problem');
  });

  it('extracts narrative before markdown fence as reasoning', () => {
    const input = "Let me think about this.\nHere's my approach:\n```javascript\nconst x = 1;\n```";
    const result = sanitizeOutputWithReasoning(input);

    expect(result.sanitized.code).toBe('const x = 1;');
    expect(result.extractedReasoning).toContain("Let me think about this.");
    expect(result.extractedReasoning).toContain("Here's my approach:");
  });

  it('combines think tags and narrative reasoning', () => {
    const input = '<think>step 1</think>Narrative text here\n```js\ncode here\n```';
    const result = sanitizeOutputWithReasoning(input);

    expect(result.sanitized.code).toBe('code here');
    expect(result.extractedReasoning).toContain('step 1');
    expect(result.extractedReasoning).toContain('Narrative text here');
  });

  it('extracts reasoning from narrative-only content (no fences, no think tags)', () => {
    const input = "Here is my solution.\nLet me write some code.\nconst x = 42;";
    const result = sanitizeOutputWithReasoning(input);

    expect(result.sanitized.code).toBe('const x = 42;');
    expect(result.extractedReasoning).toContain("Here is my solution.");
    expect(result.extractedReasoning).toContain("Let me write some code.");
  });

  it('returns empty reasoning when there is only code', () => {
    const input = 'const x = 1;';
    const result = sanitizeOutputWithReasoning(input);

    expect(result.sanitized.code).toBe('const x = 1;');
    expect(result.extractedReasoning).toBe('');
  });

  // Live matrix 2026-11-10: a textgen poem lost its first two-thirds because
  // `for one brief second` read as a `for` loop and `moons;` as code.
  it('keeps a whole poem whose lines happen to look like code', () => {
    const poem = 'At 04:17 the racks are still keeping\nthe night\nDust gathers\n'
      + 'patient as buried moons;\nfor one brief second\n                 in the air.';
    const result = sanitizeOutputWithReasoning(poem);
    expect(result.sanitized.code).toBe(poem);
    expect(result.extractedReasoning).toBe('');
  });

  it('keeps an ASCII header line that precedes a code-shaped row', () => {
    const art = '.   *   .\n *  .  \n|   (\n \\   \'-.';
    const result = sanitizeOutputWithReasoning(art);
    expect(result.sanitized.code).toBe(art);
  });

  it('still strips explicit narration before a long non-code block', () => {
    const result = sanitizeOutputWithReasoning('Here is the poem:\nline one\nline two\nline three\nfor a while');
    expect(result.sanitized.code).toBe('line one\nline two\nline three\nfor a while');
    expect(result.extractedReasoning).toBe('Here is the poem:');
  });

  // Live matrix 2026-11-10: Sol's valid Three.js IIFE lost its `(() => {` opener
  // to the narrative split, and the validator rejected it as a syntax error.
  it.each([
    ['an IIFE opener', '(() => {\nconst scene = new THREE.Scene();\n})();'],
    ['a function-expression IIFE', '(function () {\n  const x = 1;\n})();'],
    ['an async entry point', 'async function main() {\n  const x = 1;\n}\nmain();'],
    ['a GLSL preprocessor guard', '#ifdef GL_ES\nprecision mediump float;\n#endif\nvoid main() {}'],
    ['a leading comment', '// crystalline lattice\nconst x = 1;'],
    ['a use-strict pragma', "'use strict';\nconst x = 1;"],
    ['a hydra source call', 's0.initCam()\nsrc(s0).out()'],
  ])('keeps %s as code instead of calling it reasoning', (_label, input) => {
    const result = sanitizeOutputWithReasoning(input);
    expect(result.sanitized.code).toBe(input);
    expect(result.extractedReasoning).toBe('');
  });

  it('still splits plain prose before a code-shaped opener', () => {
    const result = sanitizeOutputWithReasoning('Sure thing\n(() => {\nconst x = 1;\n})();');
    expect(result.sanitized.code).toBe('(() => {\nconst x = 1;\n})();');
    expect(result.extractedReasoning).toBe('Sure thing');
  });

  it('handles empty input', () => {
    const result = sanitizeOutputWithReasoning('');

    expect(result.sanitized.code).toBe('');
    expect(result.sanitized.success).toBe(false);
    expect(result.extractedReasoning).toBe('');
  });
});

describe('isCodeComplete', () => {
  it('returns true for balanced braces and parens', () => {
    expect(isCodeComplete('function hello() { return 42; }')).toBe(true);
  });

  it('returns false for unmatched opening braces', () => {
    expect(isCodeComplete('function hello() { return 42;')).toBe(false);
  });

  it('returns false for unmatched opening parens', () => {
    expect(isCodeComplete('const x = foo(')).toBe(false);
  });

  it('returns true for code with no braces or parens', () => {
    expect(isCodeComplete('const x = 1;')).toBe(true);
  });

  it('returns false for empty string (empty code is not complete)', () => {
    expect(isCodeComplete('')).toBe(false);
  });

  it('handles nested balanced structures', () => {
    expect(isCodeComplete('if (a) { foo(b => { return c; }); }')).toBe(true);
  });

  it('handles string containing braces as actual characters', () => {
    // This counts all { and } literally, including inside strings
    const code = 'const s = "{"';
    // 1 open, 0 close -> false
    expect(isCodeComplete(code)).toBe(false);
  });
});

describe('LLMClient constructor and config', () => {
  beforeEach(() => {
    LLMClient.clearGlobalCache();
    delete process.env.LIMINAL_LLM_BASE_URL;
    delete process.env.LIMINAL_LLM_API_KEY;
    delete process.env.LIMINAL_LLM_MODEL;
    delete process.env.OPENAI_API_KEY;
    delete process.env.GLM_API_KEY;
    delete process.env.MINIMAX_API_KEY;
  });

  afterEach(() => {
    LLMClient.clearGlobalCache();
    delete process.env.LIMINAL_LLM_BASE_URL;
    delete process.env.LIMINAL_LLM_API_KEY;
    delete process.env.LIMINAL_LLM_MODEL;
    delete process.env.OPENAI_API_KEY;
    delete process.env.GLM_API_KEY;
    delete process.env.MINIMAX_API_KEY;
  });

  it('creates client with minimal config using defaults', () => {
    const client = new LLMClient();
    const config = client.getConfig();

    expect(config.baseUrl).toBe('http://localhost:1234/v1');
    expect(config.model).toBe('auto');
    expect(config.temperature).toBe(0.7);
    expect(config.maxTokens).toBe(4096);
  });

  it('uses provided baseUrl over defaults', () => {
    const client = new LLMClient({ baseUrl: 'https://api.custom.com/v1' });
    const config = client.getConfig();

    expect(config.baseUrl).toBe('https://api.custom.com/v1');
  });

  it('uses provided model over defaults', () => {
    const client = new LLMClient({ model: 'my-custom-model' });
    const config = client.getConfig();

    expect(config.model).toBe('my-custom-model');
  });

  it('uses provided apiKey', () => {
    const client = new LLMClient({ apiKey: 'test-key-123' });
    const config = client.getConfig();

    expect(config.apiKey).toBe('test-key-123');
  });

  it('uses provided temperature', () => {
    const client = new LLMClient({ temperature: 0.3 });
    const config = client.getConfig();

    expect(config.temperature).toBe(0.3);
  });

  it('uses provided maxTokens', () => {
    const client = new LLMClient({ maxTokens: 8192 });
    const config = client.getConfig();

    expect(config.maxTokens).toBe(8192);
  });

  it('reads LIMINAL_LLM_BASE_URL from environment when no config provided', () => {
    process.env.LIMINAL_LLM_BASE_URL = 'https://env-url.com/v1';

    const client = new LLMClient();
    const config = client.getConfig();

    expect(config.baseUrl).toBe('https://env-url.com/v1');
  });

  it('reads LIMINAL_LLM_MODEL from environment when no config provided', () => {
    process.env.LIMINAL_LLM_MODEL = 'env-model';

    const client = new LLMClient();
    const config = client.getConfig();

    expect(config.model).toBe('env-model');
  });

  it('reads LIMINAL_LLM_API_KEY from environment when no config provided', () => {
    process.env.LIMINAL_LLM_API_KEY = 'env-key-456';

    const client = new LLMClient();
    const config = client.getConfig();

    expect(config.apiKey).toBe('env-key-456');
  });

  it('keeps the generic bearer bound to its configured endpoint', () => {
    process.env.LIMINAL_LLM_BASE_URL = 'https://generic-route.invalid/v1';
    process.env.LIMINAL_LLM_API_KEY = 'generic-test-key';
    expect(new LLMClient({ baseUrl: 'https://explicit-route.invalid/v1' }).getConfig().apiKey).toBeUndefined();
    expect(new LLMClient({ baseUrl: 'https://GENERIC-ROUTE.invalid:443/v1/' }).getConfig().apiKey)
      .toBe('generic-test-key');
  });

  it('does not mix a branded route with a generic credential in another namespace', () => {
    vi.stubEnv('SINTER_LLM_BASE_URL', 'https://branded-route.invalid/v1');
    vi.stubEnv('LLM_BASE_URL', 'https://bare-route.invalid/v1');
    vi.stubEnv('LLM_API_KEY', 'bare-route-key');
    try {
      expect(new LLMClient().getConfig()).toMatchObject({ baseUrl: 'https://branded-route.invalid/v1' });
      expect(new LLMClient().getConfig().apiKey).toBeUndefined();
    } finally {
      vi.unstubAllEnvs();
    }
  });

  it('keeps a Harness bearer off a separately selected Studio route before role loading', () => {
    vi.stubEnv('SINTER_HARNESS_BASE_URL', 'https://harness-route.invalid/v1');
    vi.stubEnv('SINTER_HARNESS_API_KEY', 'harness-test-key');
    vi.stubEnv('SINTER_STUDIO_BASE_URL', 'https://studio-route.invalid/v1');
    try {
      expect(new LLMClient({ role: 'studio' }).getConfig().apiKey).toBeUndefined();
      expect(new LLMClient({ role: 'harness' }).getConfig().apiKey).toBe('harness-test-key');
    } finally {
      vi.unstubAllEnvs();
    }
  });

  it('reads OPENAI_API_KEY as fallback for apiKey', () => {
    process.env.OPENAI_API_KEY = 'openai-key-789';

    const client = new LLMClient({ baseUrl: 'https://api.openai.com/v1' });
    const config = client.getConfig();

    expect(config.apiKey).toBe('openai-key-789');
  });

  it('does not use MINIMAX_API_KEY for OpenAI endpoints', () => {
    process.env.MINIMAX_API_KEY = 'minimax-key';

    const client = new LLMClient({ baseUrl: 'https://api.openai.com/v1', model: 'gpt-5.4' });
    const config = client.getConfig();

    expect(config.apiKey).toBeUndefined();
  });

  it('uses GLM_API_KEY for the Z.ai Anthropic endpoint instead of generic MiniMax keys', () => {
    process.env.GLM_API_KEY = 'glm-key';
    process.env.MINIMAX_API_KEY = 'minimax-key';
    process.env.LIMINAL_LLM_API_KEY = 'generic-minimax-key';

    const client = new LLMClient({ baseUrl: 'https://api.z.ai/api/anthropic', model: 'glm-5.1' });
    const config = client.getConfig();

    expect(config.apiKey).toBe('glm-key');
  });

  it('explicit config takes priority over environment variables', () => {
    process.env.LIMINAL_LLM_BASE_URL = 'https://env-url.com/v1';
    process.env.LIMINAL_LLM_MODEL = 'env-model';

    const client = new LLMClient({
      baseUrl: 'https://explicit-url.com/v1',
      model: 'explicit-model',
    });
    const config = client.getConfig();

    expect(config.baseUrl).toBe('https://explicit-url.com/v1');
    expect(config.model).toBe('explicit-model');
  });

  it('env endpoint beats the cached role config, and never inherits the cached key (W1.5)', async () => {
    const projectDir = await fs.mkdtemp(path.join(os.tmpdir(), 'sinter-role-envbeat-'));
    await fs.mkdir(path.join(projectDir, 'config'), { recursive: true });
    await fs.writeFile(
      path.join(projectDir, 'config', 'sinter.json'),
      JSON.stringify({
        llm: {
          baseUrl: 'https://api.z.ai/api/anthropic',
          model: 'glm-5v-turbo',
          apiKey: 'fake-glm-key',
        },
      }),
    );

    try {
      // Cache the file-derived role first (env not yet set), then set env —
      // env is explicit user intent and must beat the cached file values.
      await LLMClient.loadRoles(projectDir);
      process.env.LIMINAL_LLM_BASE_URL = 'http://localhost:1234/v1';
      process.env.LIMINAL_LLM_MODEL = 'env-model';

      const client = new LLMClient({ role: 'generator' });
      const config = client.getConfig();

      expect(config.baseUrl).toBe('http://localhost:1234/v1');
      expect(config.model).toBe('env-model');
      expect(config.apiKey).not.toBe('fake-glm-key');
      expect(config.apiKey).toBeUndefined();
    } finally {
      await fs.rm(projectDir, { recursive: true, force: true });
    }
  });

  it('does not inherit a cached Studio credential when choosing a keyless local endpoint', async () => {
    const projectDir = await fs.mkdtemp(path.join(os.tmpdir(), 'sinter-studio-endpoint-'));
    const prevTrust = process.env.SINTER_TRUST_PROJECT_API_KEY;
    process.env.SINTER_TRUST_PROJECT_API_KEY = '1';
    try {
      await fs.mkdir(path.join(projectDir, 'config'), { recursive: true });
      await fs.writeFile(path.join(projectDir, 'config', 'sinter.json'), JSON.stringify({ roles: {
        studio: { baseUrl: 'https://api.openai.com/v1', model: 'studio-cloud', apiKey: 'fake-studio-key' },
      } }));
      await LLMClient.loadRoles(projectDir);
      expect(new LLMClient({ role: 'studio' }).getConfig().apiKey).toBe('fake-studio-key');
      const local = new LLMClient({ role: 'studio', provider: 'lmstudio', model: 'chosen-local',
        baseUrl: 'http://127.0.0.1:1234/v1' }).getConfig();
      expect(local.baseUrl).toBe('http://127.0.0.1:1234/v1');
      expect(local.apiKey).toBeUndefined();
    } finally {
      if (prevTrust === undefined) delete process.env.SINTER_TRUST_PROJECT_API_KEY;
      else process.env.SINTER_TRUST_PROJECT_API_KEY = prevTrust;
      await fs.rm(projectDir, { recursive: true, force: true });
    }
  });

  it('keeps cloud credentials and authorization headers out of a keyless local generator override', () => {
    const local = runWithGeneratorOverride({ baseUrl: 'http://127.0.0.1:1234/v1', model: 'local' },
      () => new LLMClient({ role: 'generator', provider: 'openai', baseUrl: 'https://api.openai.com/v1',
        model: 'cloud', apiKey: 'fake-cloud-key', headers: { Authorization: 'Bearer fake-cloud-key' } }).getConfig());
    expect(local).toMatchObject({ baseUrl: 'http://127.0.0.1:1234/v1', model: 'local' });
    expect(local.apiKey).toBeUndefined();
    expect(local.headers).toBeUndefined();
  });

  it('accepts deprecated apiStyle without error', () => {
    const client = new LLMClient({ apiStyle: 'ollama' });
    const config = client.getConfig();

    expect(config.apiStyle).toBe('ollama');
  });

  it('preserves provider template metadata without treating it as dropped config', () => {
    const client = new LLMClient({
      provider: 'glm',
      name: 'GLM',
      description: 'Cloud provider',
      baseUrl: 'https://api.z.ai/api/anthropic',
      model: 'GLM-5v-turbo',
    });
    const config = client.getConfig();

    expect(config.provider).toBe('glm');
    expect(config.name).toBe('GLM');
    expect(config.description).toBe('Cloud provider');
  });

  it('accepts custom endpointPath', () => {
    const client = new LLMClient({ endpointPath: '/v1/custom/completions' });
    const config = client.getConfig();

    expect(config.endpointPath).toBe('/v1/custom/completions');
  });

  it('accepts custom headers', () => {
    const headers = { 'X-Custom-Header': 'value' };
    const client = new LLMClient({ headers });
    const config = client.getConfig();

    expect(config.headers).toEqual(headers);
  });

  it('accepts transformRequest callback', () => {
    const transformRequest = (body: unknown) => body;
    const client = new LLMClient({ transformRequest });
    const config = client.getConfig();

    expect(config.transformRequest).toBe(transformRequest);
  });

  it('accepts parseResponse callback', () => {
    const parseResponse = (data: unknown) => ({ content: 'test' });
    const client = new LLMClient({ parseResponse });
    const config = client.getConfig();

    expect(config.parseResponse).toBe(parseResponse);
  });
});

describe('LLMClient getSafeConfig', () => {
  beforeEach(() => {
    delete process.env.OPENAI_API_KEY;
    delete process.env.LIMINAL_LLM_API_KEY;
  });

  afterEach(() => {
    delete process.env.OPENAI_API_KEY;
    delete process.env.LIMINAL_LLM_API_KEY;
  });

  it('redacts API key in safe config', () => {
    const client = new LLMClient({ apiKey: 'test-key' });
    const safeConfig = client.getSafeConfig();

    expect(safeConfig.apiKey).toBe('[REDACTED]');
    expect(safeConfig.baseUrl).toBe('http://localhost:1234/v1');
  });

  it('returns undefined apiKey when no key is set', () => {
    const client = new LLMClient();
    const safeConfig = client.getSafeConfig();

    expect(safeConfig.apiKey).toBeUndefined();
  });
});

describe('LLMClient complete failure provenance', () => {
  it('returns provider, model, endpoint, status, retryability, and body on provider errors', async () => {
    const client = new LLMClient({
      baseUrl: 'https://api.openai.com/v1',
      model: 'gpt-5.4-mini',
      apiKey: 'fake-test-key',
    });
    const endpoint = 'https://api.openai.com/v1/chat/completions';
    const providerError = new LLMError(
      'OpenAI API error 400: bad request',
      'openai',
      400,
      false,
      {
        model: 'gpt-5.4-mini',
        endpoint,
        responseBody: '{"error":"bad request","api_key":"[REDACTED]"}',
      },
    );
    const provider = {
      name: 'openai',
      getModel: vi.fn(() => 'gpt-5.4-mini'),
      generate: vi.fn(async () => err(providerError)),
    };

    vi.spyOn(client as any, 'resolveModel').mockResolvedValue('gpt-5.4-mini');
    vi.spyOn(client as any, 'getProvider').mockResolvedValue(provider);

    const response = await client.complete({
      systemPrompt: 'system',
      prompt: 'hello',
    });

    expect(response.success).toBe(false);
    expect(response.provider).toBe('openai');
    expect(response.model).toBe('gpt-5.4-mini');
    expect(response.endpoint).toBe(endpoint);
    expect(response.statusCode).toBe(400);
    expect(response.retryable).toBe(false);
    expect(response.responseBody).toContain('[REDACTED]');
  });
});

describe('LLMClient getRole', () => {
  it('returns undefined when no role is set', () => {
    const client = new LLMClient();
    expect(client.getRole()).toBeUndefined();
  });

  it('returns the configured role', () => {
    const client = new LLMClient({ role: 'generator' });
    expect(client.getRole()).toBe('generator');
  });

  it('returns evaluator role when configured', () => {
    const client = new LLMClient({ role: 'evaluator' });
    expect(client.getRole()).toBe('evaluator');
  });

  it('returns harness role when configured', () => {
    const client = new LLMClient({ role: 'harness' });
    expect(client.getRole()).toBe('harness');
  });
});

describe('LLMClient cache management', () => {
  it('getCacheStats returns enabled=true and size=0 for fresh client', () => {
    const client = new LLMClient();
    const stats = client.getCacheStats();

    expect(stats.enabled).toBe(true);
    expect(stats.size).toBe(0);
  });

  it('disableCache sets enabled to false', () => {
    const client = new LLMClient();
    client.disableCache();

    const stats = client.getCacheStats();
    expect(stats.enabled).toBe(false);
  });

  it('enableCache re-enables caching', () => {
    const client = new LLMClient();
    client.disableCache();
    client.enableCache();

    const stats = client.getCacheStats();
    expect(stats.enabled).toBe(true);
  });

  it('clearCache resets cache', () => {
    const client = new LLMClient();
    client.clearCache();

    const stats = client.getCacheStats();
    expect(stats.size).toBe(0);
    expect(stats.enabled).toBe(true);
  });
});

describe('LLMClient clearGlobalCache', () => {
  it('clears global static caches without error', () => {
    LLMClient.clearGlobalCache();
    expect(true).toBe(true);
  });
});

describe('LLMClient opaque provider failure (#1597)', () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('names the provider and the elapsed time when a provider answers success:false with no error', async () => {
    const client = new LLMClient({ provider: 'glm', model: 'glm-5.3' } as any);
    const internal = client as any;
    let now = 1_000_000;
    vi.spyOn(Date, 'now').mockImplementation(() => now);
    vi.spyOn(RetryManager, 'executeWithRetry').mockImplementation(async (fn: () => Promise<unknown>) => fn());
    internal.resolveModel = vi.fn(async () => 'glm-5.3');
    internal.syncResolvedModel = vi.fn();
    internal.detectProvider = vi.fn(() => 'glm');
    internal.generateWithBreaker = vi.fn(async (_provider: string, fn: () => Promise<unknown>) => fn());
    internal.getProvider = vi.fn(async () => ({
      name: 'glm',
      getModel: () => 'glm-5.3',
      getConfig: () => ({ baseUrl: 'https://api.z.ai/api/anthropic', model: 'glm-5.3' }),
    }));
    internal.getFallbackProviders = vi.fn(() => []);
    internal.executeProviderAttempt = vi.fn(async () => {
      now += 7_000; // the provider sat on the request for 7 s, then said nothing useful
      return { success: false };
    });

    const failure = await client.generate('sys', 'user').then(() => null, (e: Error) => e);
    expect(failure).toBeInstanceOf(Error);
    expect(failure!.message).toMatch(/glm/);
    expect(failure!.message).toMatch(/7(\.0)?s/);
    expect(failure!.message).not.toBe('Provider returned unsuccessful response');
  });

  it('names the provider on the mapProviderResponse path too', () => {
    const client = new LLMClient({ provider: 'glm', model: 'glm-5.3' } as any);
    const mapped = (client as any).mapProviderResponse({ success: false });
    expect(mapped.success).toBe(false);
    expect(mapped.error).toMatch(/glm/);
    expect(mapped.error).not.toBe('Provider returned unsuccessful response');
  });
});

describe('LLMClient fallback diagnostics', () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('includes exhausted fallback reasons in generate() failures', async () => {
    const client = new LLMClient({ provider: 'lmstudio', model: 'primary-model' } as any);
    const internal = client as any;

    vi.spyOn(RetryManager, 'executeWithRetry').mockImplementation(async (fn: () => Promise<unknown>) => fn());

    internal.resolveModel = vi.fn(async () => 'primary-model');
    internal.syncResolvedModel = vi.fn();
    internal.detectProvider = vi.fn(() => 'lmstudio');
    internal.generateWithBreaker = vi.fn(async (_provider: string, fn: () => Promise<unknown>) => fn());
    internal.getProvider = vi.fn(async () => ({
      generate: vi.fn(async () => ({
        isErr: () => true,
        error: new LLMTimeoutError('lmstudio'),
      })),
    }));
    internal.getFallbackProviders = vi.fn(() => ([
      {
        getModel: () => 'glm-4.5',
        generate: vi.fn(async () => ({ isErr: () => true, error: new Error('GLM offline') })),
      },
      {
        getModel: () => 'local-backup',
        generate: vi.fn(async () => ({ isErr: () => true, error: new Error('LM Studio busy') })),
      },
    ]));

    await expect(client.generate('sys', 'user', undefined, true)).rejects.toThrow(
      /Fallbacks exhausted \(glm-4.5: GLM offline \| local-backup: LM Studio busy\)/,
    );
  });

  it('surfaces a pinned provider failure as-is instead of falling back to a doctrine seat (#1812)', async () => {
    // A role client needs host authority to reach transport at all.
    const { bootstrapExecutorAuthority } = await import('../../../src/identity/executorAuthorityBootstrap.js');
    const client = new LLMClient({
      role: 'generator', provider: 'kilo', baseUrl: 'https://api.kilo.ai/api/gateway', model: 'tencent/hy4', apiKey: 'test-kilo-key',
      harnessTransportAuthority: bootstrapExecutorAuthority({ rootDir: await fs.mkdtemp(path.join(os.tmpdir(), 'pinned-authority-')) }),
    } as any);
    const internal = client as any;

    vi.spyOn(RetryManager, 'executeWithRetry').mockImplementation(async (fn: () => Promise<unknown>) => fn());

    internal.resolveModel = vi.fn(async () => 'tencent/hy4');
    internal.syncResolvedModel = vi.fn();
    internal.detectProvider = vi.fn(() => 'kilo');
    internal.generateWithBreaker = vi.fn(async (_provider: string, fn: () => Promise<unknown>) => fn());
    internal.getProvider = vi.fn(async () => ({
      name: 'kilo',
      getModel: vi.fn(() => 'tencent/hy4'),
      getConfig: vi.fn(() => ({ baseUrl: 'https://api.kilo.ai/api/gateway', model: 'tencent/hy4' })),
      generate: vi.fn(async () => ({
        isErr: () => true,
        error: new LLMError('kilo API error 503: upstream provider did not send response headers', 'kilo', 503, true),
      })),
    }));

    // The real chain: no cliproxy luna seat is even registered for the pinned call.
    expect(internal.getFallbackProviders()).toHaveLength(0);

    const failure = await client.generate('sys', 'user', undefined, true).then(() => null, (e: Error) => e);
    expect(failure).toBeInstanceOf(Error);
    expect(failure!.message).toMatch(/503/);
    expect(failure!.message).not.toMatch(/Fallbacks exhausted|401/);
    expect(internal.getProvider).toHaveBeenCalledOnce();
  });

  it('engages the fallback seat when the primary answers HTTP 429 (quota spent)', async () => {
    const client = new LLMClient({ provider: 'minimax', model: 'minimax-m3' } as any);
    const internal = client as any;

    vi.spyOn(RetryManager, 'executeWithRetry').mockImplementation(async (fn: () => Promise<unknown>) => fn());

    internal.resolveModel = vi.fn(async () => 'minimax-m3');
    internal.syncResolvedModel = vi.fn();
    internal.detectProvider = vi.fn(() => 'minimax');
    internal.generateWithBreaker = vi.fn(async (_provider: string, fn: () => Promise<unknown>) => fn());
    internal.getProvider = vi.fn(async () => ({
      generate: vi.fn(async () => ({
        isErr: () => true,
        error: new LLMError('minimax API error 429: usage limit exceeded (2067)', 'minimax', 429, false),
      })),
    }));
    const glmFallback = {
      name: 'glm',
      getModel: vi.fn(() => 'glm-5.3'),
      getConfig: vi.fn(() => ({ baseUrl: 'https://api.z.ai/api/anthropic', model: 'glm-5.3' })),
      generate: vi.fn(async () => ({
        isErr: () => false,
        value: { success: true, content: 'function setup() { createCanvas(10, 10); }\nfunction draw() {}' },
      })),
    };
    internal.getFallbackProviders = vi.fn(() => [glmFallback]);

    const result = await client.generate('sys', 'user', undefined, true);

    expect(result.success).toBe(true);
    expect(result.code).toContain('createCanvas');
    expect(result.provenance?.fallbackUsed).toBe(true);
    expect(result.provenance?.fallbackTo).toBe('glm:glm-5.3');
  });

  describe('fallback usage accounting (#1704)', () => {
    const makeClient = () => {
      const client = new LLMClient({ provider: 'minimax', model: 'minimax-m3' } as any);
      const internal = client as any;
      vi.spyOn(RetryManager, 'executeWithRetry').mockImplementation(async (fn: () => Promise<unknown>) => fn());
      internal.resolveModel = vi.fn(async () => 'minimax-m3');
      internal.syncResolvedModel = vi.fn();
      internal.detectProvider = vi.fn(() => 'minimax');
      internal.generateWithBreaker = vi.fn(async (_provider: string, fn: () => Promise<unknown>) => fn());
      internal.getProvider = vi.fn(async () => ({
        name: 'minimax',
        getModel: vi.fn(() => 'minimax-m3'),
        getConfig: vi.fn(() => ({ baseUrl: 'https://api.minimax.io/v1', model: 'minimax-m3' })),
        generate: vi.fn(async () => ({
          isErr: () => false,
          value: { success: false, content: '', error: 'fetch failed', usage: { inputTokens: 100, outputTokens: 50 } },
        })),
      }));
      internal.getFallbackProviders = vi.fn(() => [{
        name: 'glm',
        getModel: vi.fn(() => 'glm-5.3'),
        getConfig: vi.fn(() => ({ baseUrl: 'https://api.z.ai/api/anthropic', model: 'glm-5.3' })),
        generate: vi.fn(async () => ({
          isErr: () => false,
          value: {
            success: true,
            content: 'function setup() { createCanvas(10, 10); }\nfunction draw() {}',
            usage: { inputTokens: 10, outputTokens: 5 },
          },
        })),
      }]);
      return client;
    };

    it('generate() sums the failed primary usage with the successful fallback usage', async () => {
      const result = await makeClient().generate('sys', 'user', undefined, true);
      expect(result.provenance?.fallbackUsed).toBe(true);
      expect(result.usage).toEqual({ inputTokens: 110, outputTokens: 55 });
    });

    it('complete() sums the failed primary usage with the successful fallback usage', async () => {
      const result = await makeClient().complete({ prompt: 'hello' });
      expect(result.fallbackUsed).toBe(true);
      expect(result.usage).toEqual({ inputTokens: 110, outputTokens: 55 });
    });
  });

  it('continues past a generate() fallback that returns Ok(success:false) to the next provider (K3 P0)', async () => {
    const client = new LLMClient({ provider: 'lmstudio', model: 'primary-model' } as any);
    const internal = client as any;

    vi.spyOn(RetryManager, 'executeWithRetry').mockImplementation(async (fn: () => Promise<unknown>) => fn());

    internal.resolveModel = vi.fn(async () => 'primary-model');
    internal.syncResolvedModel = vi.fn();
    internal.detectProvider = vi.fn(() => 'lmstudio');
    internal.generateWithBreaker = vi.fn(async (_provider: string, fn: () => Promise<unknown>) => fn());
    internal.getProvider = vi.fn(async () => ({
      generate: vi.fn(async () => ({
        isErr: () => true,
        error: new LLMTimeoutError('lmstudio'),
      })),
    }));
    // First fallback returns Ok but success:false (fake-success class) — the loop
    // must NOT accept it and must continue to the next provider.
    const fakeSuccessFallback = {
      name: 'openai',
      getModel: vi.fn(() => 'glm-4.5'),
      getConfig: vi.fn(() => ({ baseUrl: 'https://api.openai.com/v1', model: 'glm-4.5' })),
      generate: vi.fn(async () => ({
        isErr: () => false,
        value: { success: false, content: '', error: 'empty generation from provider' },
      })),
    };
    const goodFallback = {
      name: 'lmstudio',
      getModel: vi.fn(() => 'local-backup'),
      getConfig: vi.fn(() => ({ baseUrl: 'http://localhost:1234/v1', model: 'local-backup' })),
      generate: vi.fn(async () => ({
        isErr: () => false,
        value: {
          success: true,
          content: 'function setup() { createCanvas(10, 10); }\nfunction draw() {}',
        },
      })),
    };
    internal.getFallbackProviders = vi.fn(() => [fakeSuccessFallback, goodFallback]);

    const result = await client.generate('sys', 'user', undefined, true);

    // The good fallback was reached (loop did not stop on fake-success).
    expect(goodFallback.generate).toHaveBeenCalledOnce();
    expect(result.success).toBe(true);
    expect(result.code).toContain('createCanvas');
    // The fake-success provider must be recorded as the fallback we escaped from.
    expect(result.provenance?.fallbackUsed).toBe(true);
    expect(result.provenance?.fallbackTo).toBe('lmstudio:local-backup');
  });

  it('fails closed when every generate() fallback returns Ok(success:false) (K3 P0)', async () => {
    const client = new LLMClient({ provider: 'lmstudio', model: 'primary-model' } as any);
    const internal = client as any;

    vi.spyOn(RetryManager, 'executeWithRetry').mockImplementation(async (fn: () => Promise<unknown>) => fn());

    internal.resolveModel = vi.fn(async () => 'primary-model');
    internal.syncResolvedModel = vi.fn();
    internal.detectProvider = vi.fn(() => 'lmstudio');
    internal.generateWithBreaker = vi.fn(async (_provider: string, fn: () => Promise<unknown>) => fn());
    internal.getProvider = vi.fn(async () => ({
      generate: vi.fn(async () => ({
        isErr: () => true,
        error: new LLMTimeoutError('lmstudio'),
      })),
    }));
    internal.getFallbackProviders = vi.fn(() => ([
      {
        name: 'openai',
        getModel: vi.fn(() => 'glm-4.5'),
        getConfig: vi.fn(() => ({ baseUrl: 'https://api.openai.com/v1', model: 'glm-4.5' })),
        generate: vi.fn(async () => ({
          isErr: () => false,
          value: { success: false, content: '', error: 'glm empty generation' },
        })),
      },
      {
        name: 'lmstudio',
        getModel: vi.fn(() => 'local-backup'),
        getConfig: vi.fn(() => ({ baseUrl: 'http://localhost:1234/v1', model: 'local-backup' })),
        generate: vi.fn(async () => ({
          isErr: () => false,
          value: { success: false, content: '', error: 'local empty generation' },
        })),
      },
    ]));

    // Both fallbacks returned Ok. Without the success===false guard the loop
    // would have silently returned one of them as a hit. Fail closed instead.
    await expect(client.generate('sys', 'user', undefined, true)).rejects.toThrow(
      /Fallbacks exhausted \(glm-4.5: glm empty generation \| local-backup: local empty generation\)/,
    );
  });

  it('passes generate AbortSignal into the retry manager so retry backoff can stop', async () => {
    const client = new LLMClient({ provider: 'lmstudio', model: 'primary-model' } as any);
    const internal = client as any;
    const controller = new AbortController();
    const provider = {
      name: 'lmstudio',
      getModel: vi.fn(() => 'primary-model'),
      getConfig: vi.fn(() => ({ baseUrl: 'http://localhost:1234/v1', model: 'primary-model' })),
      generate: vi.fn(async () => ({
        isErr: () => false,
        value: {
          success: true,
          content: 'function setup() { createCanvas(10, 10); }',
        },
      })),
    };

    vi.spyOn(RetryManager, 'executeWithRetry').mockImplementation(async (fn: () => Promise<unknown>, options?: any) => {
      expect(options?.signal).toBe(controller.signal);
      return fn();
    });

    internal.resolveModel = vi.fn(async () => 'primary-model');
    internal.syncResolvedModel = vi.fn();
    internal.detectProvider = vi.fn(() => 'lmstudio');
    internal.generateWithBreaker = vi.fn(async (_provider: string, fn: () => Promise<unknown>) => fn());
    internal.getProvider = vi.fn(async () => provider);
    internal.getFallbackProviders = vi.fn(() => []);

    const result = await client.generate('sys', 'user', controller.signal, true);

    expect(result.success).toBe(true);
    expect(provider.generate).toHaveBeenCalledWith(
      expect.objectContaining({ signal: controller.signal }), undefined,
    );
  });

  it('passes complete AbortSignal into the retry manager so retry backoff can stop', async () => {
    const client = new LLMClient({ provider: 'lmstudio', model: 'primary-model' } as any);
    const internal = client as any;
    const controller = new AbortController();
    let retryOptions: unknown;
    const provider = {
      name: 'lmstudio',
      getModel: vi.fn(() => 'primary-model'),
      getConfig: vi.fn(() => ({ baseUrl: 'http://localhost:1234/v1', model: 'primary-model' })),
      generate: vi.fn(async () => ({
        isErr: () => false,
        value: {
          success: true,
          content: 'complete text',
        },
      })),
    };

    vi.spyOn(RetryManager, 'executeWithRetry').mockImplementation(async (fn: () => Promise<unknown>, options?: unknown) => {
      retryOptions = options;
      return fn();
    });

    internal.resolveModel = vi.fn(async () => 'primary-model');
    internal.syncResolvedModel = vi.fn();
    internal.detectProvider = vi.fn(() => 'lmstudio');
    internal.getProvider = vi.fn(async () => provider);
    internal.getFallbackProviders = vi.fn(() => []);

    const result = await client.complete({
      prompt: 'user',
      systemPrompt: 'sys',
      signal: controller.signal,
    });

    expect(result.success).toBe(true);
    expect(retryOptions).toEqual(expect.objectContaining({ signal: controller.signal }));
    expect(provider.generate).toHaveBeenCalledWith(
      expect.objectContaining({ signal: controller.signal }), undefined,
    );
  });

  it('reports Anthropic-compatible provenance with the effective /v1/messages request path', async () => {
    const client = new LLMClient({
      baseUrl: 'https://api.z.ai/api/anthropic',
      model: 'glm-5v',
      apiKey: 'test-key',
    } as any);
    const internal = client as any;
    const provider = {
      name: 'anthropic',
      getModel: vi.fn(() => 'glm-5v'),
      getConfig: vi.fn(() => ({ baseUrl: 'https://api.z.ai/api/anthropic', model: 'glm-5v' })),
      generate: vi.fn(async () => ({
        isErr: () => false,
        value: {
          success: true,
          content: 'function setup() { createCanvas(10, 10); }',
        },
      })),
    };

    vi.spyOn(RetryManager, 'executeWithRetry').mockImplementation(async (fn: () => Promise<unknown>) => fn());

    internal.resolveModel = vi.fn(async () => 'glm-5v');
    internal.syncResolvedModel = vi.fn();
    internal.detectProvider = vi.fn(() => 'anthropic');
    internal.generateWithBreaker = vi.fn(async (_provider: string, fn: () => Promise<unknown>) => fn());
    internal.getProvider = vi.fn(async () => provider);
    internal.getFallbackProviders = vi.fn(() => []);

    const result = await client.generate('sys', 'user', undefined, true);

    expect(result.success).toBe(true);
    expect(result.provenance?.endpoint).toBe('https://api.z.ai/api/anthropic/v1/messages');
    expect(result.provenance?.endpointStyle).toBe('anthropic');
  });

  it('includes exhausted fallback reasons in complete() failure payloads', async () => {
    const client = new LLMClient({ provider: 'lmstudio', model: 'primary-model' } as any);
    const internal = client as any;

    vi.spyOn(RetryManager, 'executeWithRetry').mockImplementation(async (fn: () => Promise<unknown>) => fn());

    internal.resolveModel = vi.fn(async () => 'primary-model');
    internal.syncResolvedModel = vi.fn();
    internal.detectProvider = vi.fn(() => 'lmstudio');
    internal.generateWithBreaker = vi.fn(async (_provider: string, fn: () => Promise<unknown>) => fn());
    internal.getProvider = vi.fn(async () => ({
      generate: vi.fn(async () => ({
        isErr: () => true,
        error: new LLMTimeoutError('lmstudio'),
      })),
    }));
    internal.getFallbackProviders = vi.fn(() => ([
      {
        getModel: () => 'glm-4.5',
        generate: vi.fn(async () => ({ isErr: () => true, error: new Error('GLM offline') })),
      },
    ]));

    const result = await client.complete({ prompt: 'user', systemPrompt: 'sys' });

    expect(result.success).toBe(false);
    expect(result.error).toContain('Fallbacks exhausted (glm-4.5: GLM offline)');
  });

  it('throws instead of completing empty when fallback stream emits an error event', async () => {
    const client = new LLMClient({ provider: 'lmstudio', model: 'primary-model' } as any);
    const internal = client as any;

    internal.resolveModel = vi.fn(async () => 'primary-model');
    internal.syncResolvedModel = vi.fn();
    internal.detectProvider = vi.fn(() => 'lmstudio');
    internal.getProvider = vi.fn(async () => ({
      name: 'lmstudio',
      getModel: () => 'primary-model',
      async *stream() {
        yield { type: 'error' as const, error: 'network unavailable' };
      },
    }));
    internal.getFallbackProviders = vi.fn(() => ([
      {
        name: 'glm',
        getModel: () => 'glm-4.5',
        async *stream() {
          yield { type: 'error' as const, error: 'fallback network unavailable' };
        },
      },
    ]));

    const collectStream = async () => {
      const chunks: string[] = [];
      for await (const chunk of client.stream('sys', 'user')) {
        chunks.push(chunk);
      }
      return chunks;
    };

    await expect(collectStream()).rejects.toThrow(/Fallbacks exhausted \(glm-4.5: fallback network unavailable\)/);
  });

  it('throws instead of completing empty when fallback thinking stream emits an error event', async () => {
    const client = new LLMClient({ provider: 'lmstudio', model: 'primary-model' } as any);
    const internal = client as any;

    internal.resolveModel = vi.fn(async () => 'primary-model');
    internal.syncResolvedModel = vi.fn();
    internal.detectProvider = vi.fn(() => 'lmstudio');
    internal.getProvider = vi.fn(async () => ({
      name: 'lmstudio',
      getModel: () => 'primary-model',
      async *stream() {
        yield { type: 'error' as const, error: 'network unavailable' };
      },
    }));
    internal.getFallbackProviders = vi.fn(() => ([
      {
        name: 'glm',
        getModel: () => 'glm-4.5',
        async *stream() {
          yield { type: 'error' as const, error: 'fallback network unavailable' };
        },
      },
    ]));

    const collectStream = async () => {
      const chunks: string[] = [];
      for await (const event of client.streamWithThinking('sys', 'user')) {
        chunks.push(event.content);
      }
      return chunks;
    };

    await expect(collectStream()).rejects.toThrow(/Fallbacks exhausted \(glm-4.5: fallback network unavailable\)/);
  });
});

describe('LLMClient tool loop diagnostics', () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('surfaces invalid JSON tool arguments instead of silently calling tools with {}', async () => {
    const client = new LLMClient({ provider: 'lmstudio', model: 'primary-model' } as any);
    const internal = client as any;

    internal.generateWithTools = vi
      .fn()
      .mockResolvedValueOnce({
        success: true,
        content: '',
        toolCalls: [
          { id: 'tool-1', name: 'searchDocs', arguments: '{not-json}' },
        ],
        finishReason: 'tool_calls',
      })
      .mockResolvedValueOnce({
        success: true,
        content: 'final answer',
        toolCalls: [],
        finishReason: 'stop',
      });

    const toolExecutor = vi.fn(async () => 'should not run');

    const result = await client.generateWithToolLoop({
      systemPrompt: 'sys',
      userPrompt: 'user',
      tools: [],
      toolExecutor,
      maxIterations: 2,
    });

    expect(result.success).toBe(true);
    expect(result.content).toBe('final answer');
    expect(toolExecutor).not.toHaveBeenCalled();

    const secondCall = internal.generateWithTools.mock.calls[1]?.[0];
    expect(secondCall.toolResults).toEqual([
      expect.objectContaining({
        toolCallId: 'tool-1',
        isError: true,
        result: expect.stringContaining('Tool searchDocs arguments invalid:'),
      }),
    ]);
  });
});

describe('LLMClient isConfigured', () => {
  const providerEnvKeys = [
    'LIMINAL_LLM_BASE_URL',
    'LIMINAL_LLM_API_KEY',
    'OPENAI_API_KEY',
    'MINIMAX_API_KEY',
    'GLM_API_KEY',
    'OPENROUTER_API_KEY',
    'MOONSHOT_API_KEY',
    'KIMI_API_KEY',
    'ANTHROPIC_AUTH_TOKEN',
  ];
  let savedEnv: Record<string, string | undefined>;

  beforeEach(() => {
    savedEnv = {};
    for (const key of providerEnvKeys) {
      savedEnv[key] = process.env[key];
      delete process.env[key];
    }
    process.env.NODE_ENV = 'test';
  });

  afterEach(() => {
    for (const key of providerEnvKeys) {
      if (savedEnv[key] === undefined) delete process.env[key];
      else process.env[key] = savedEnv[key];
    }
    delete process.env.NODE_ENV;
  });

  it('returns false in test environment with no keys', () => {
    expect(LLMClient.isConfigured()).toBe(false);
  });

  it('returns true when LIMINAL_LLM_BASE_URL is set', () => {
    process.env.LIMINAL_LLM_BASE_URL = 'http://localhost:1234/v1';
    expect(LLMClient.isConfigured()).toBe(true);
  });

  it('returns true when OPENAI_API_KEY is set', () => {
    process.env.OPENAI_API_KEY = 'sk-test';
    expect(LLMClient.isConfigured()).toBe(true);
  });

  it('returns true when LIMINAL_LLM_API_KEY is set', () => {
    process.env.LIMINAL_LLM_API_KEY = 'test-key';
    expect(LLMClient.isConfigured()).toBe(true);
  });

  it('returns true for any configured provider key from ProviderRuntime', () => {
    process.env.GLM_API_KEY = 'glm-key';
    expect(LLMClient.isConfigured()).toBe(true);
  });
});

describe('LLMError hierarchy', () => {
  it('LLMError stores provider and statusCode', () => {
    const err = new LLMError('test error', 'openai', 500, true);
    expect(err.message).toBe('test error');
    expect(err.provider).toBe('openai');
    expect(err.statusCode).toBe(500);
    expect(err.retryable).toBe(true);
    expect(err.name).toBe('LLMError');
    expect(err).toBeInstanceOf(Error);
  });

  it('LLMTimeoutError has retryable=true', () => {
    const err = new LLMTimeoutError('ollama');
    expect(err.message).toContain('Timeout');
    expect(err.provider).toBe('ollama');
    expect(err.retryable).toBe(true);
    expect(err.name).toBe('LLMTimeoutError');
  });

  it('LLMRateLimitError has statusCode 429', () => {
    const err = new LLMRateLimitError('openai', 30);
    expect(err.message).toContain('Rate limited');
    expect(err.statusCode).toBe(429);
    expect(err.retryable).toBe(true);
    expect(err.retryAfterSeconds).toBe(30);
    expect(err.name).toBe('LLMRateLimitError');
  });

  it('LLMRateLimitError without retryAfterSeconds', () => {
    const err = new LLMRateLimitError('openai');
    expect(err.retryAfterSeconds).toBeUndefined();
  });

  it('LLMAuthError has statusCode 401', () => {
    const err = new LLMAuthError('openai');
    expect(err.message).toContain('Authentication failed');
    expect(err.statusCode).toBe(401);
    expect(err.retryable).toBe(false);
    expect(err.name).toBe('LLMAuthError');
  });

  it('LLMTimeoutError is instanceof LLMError', () => {
    const err = new LLMTimeoutError('test');
    expect(err).toBeInstanceOf(LLMError);
  });

  it('LLMRateLimitError is instanceof LLMError', () => {
    const err = new LLMRateLimitError('test');
    expect(err).toBeInstanceOf(LLMError);
  });

  it('LLMAuthError is instanceof LLMError', () => {
    const err = new LLMAuthError('test');
    expect(err).toBeInstanceOf(LLMError);
  });
});

describe('LLMClient loadRoles', () => {
  beforeEach(() => {
    LLMClient.clearGlobalCache();
  });

  afterEach(() => {
    LLMClient.clearGlobalCache();
  });

  it('does not throw when config file is missing', async () => {
    await expect(LLMClient.loadRoles('/nonexistent/path')).resolves.toBeUndefined();
  });

  it('does not swallow a missing cliproxy credential', async () => {
    const previousBaseUrl = process.env.LIMINAL_GENERATOR_BASE_URL;
    const previousKey = process.env.CODEX_PROXY_API_KEY;
    process.env.LIMINAL_GENERATOR_BASE_URL = 'http://127.0.0.1:8317/v1';
    delete process.env.CODEX_PROXY_API_KEY;

    try {
      await expect(LLMClient.loadRoles('/nonexistent/path')).rejects.toThrow(
        'CODEX_PROXY_API_KEY_REQUIRED',
      );
    } finally {
      if (previousBaseUrl === undefined) delete process.env.LIMINAL_GENERATOR_BASE_URL;
      else process.env.LIMINAL_GENERATOR_BASE_URL = previousBaseUrl;
      if (previousKey === undefined) delete process.env.CODEX_PROXY_API_KEY;
      else process.env.CODEX_PROXY_API_KEY = previousKey;
    }
  });

  it('lazy-loads a configured generator role before the first role-scoped request', async () => {
    const originalCwd = process.cwd();
    const projectDir = await fs.mkdtemp(path.join(os.tmpdir(), 'sinter-role-lazy-'));
    await fs.mkdir(path.join(projectDir, 'config'), { recursive: true });
    await fs.writeFile(
      path.join(projectDir, 'config', 'sinter.json'),
      JSON.stringify({
        llm: {
          baseUrl: 'https://api.z.ai/api/anthropic',
          model: 'glm-5v-turbo',
          apiKey: 'fake-glm-key',
        },
      }),
    );

    const prevTrust = process.env.SINTER_TRUST_PROJECT_API_KEY;
    process.env.SINTER_TRUST_PROJECT_API_KEY = '1';
    try {
      process.chdir(projectDir);
      const client = new LLMClient({ role: 'generator' });
      expect(client.getConfig().baseUrl).toBe('http://localhost:1234/v1');

      const provider = {
        name: 'anthropic',
        getModel: vi.fn(() => 'glm-5v-turbo'),
        getConfig: vi.fn(() => ({
          baseUrl: 'https://api.z.ai/api/anthropic',
          model: 'glm-5v-turbo',
        })),
        generate: vi.fn(async () => ({
          isErr: () => false,
          value: { content: 'configured role response', success: true },
        })),
      };
      vi.spyOn(client as any, 'getProvider').mockResolvedValue(provider);

      const response = await client.complete({ prompt: 'hello' });

      expect(response.success).toBe(false);
      expect(response.error).toMatch(/host-owned completion authority is required/i);
      expect(provider.generate).not.toHaveBeenCalled();
      expect(client.getConfig()).toMatchObject({
        baseUrl: 'https://api.z.ai/api/anthropic',
        model: 'glm-5v-turbo',
        apiKey: 'fake-glm-key',
      });
      expect(response.endpoint).toBe('https://api.z.ai/api/anthropic/v1/messages');
    } finally {
      if (prevTrust === undefined) delete process.env.SINTER_TRUST_PROJECT_API_KEY;
      else process.env.SINTER_TRUST_PROJECT_API_KEY = prevTrust;
      process.chdir(originalCwd);
      await fs.rm(projectDir, { recursive: true, force: true });
    }
  });

  it('coerces empty systemPrompt so providers never receive blank system content (W4 K3 empty-artifact)', async () => {
    const client = new LLMClient({
      baseUrl: 'http://localhost:1234/v1',
      model: 'test-model',
      apiKey: 'fake-key',
    });
    const provider = {
      name: 'openai',
      getModel: vi.fn(() => 'test-model'),
      getConfig: vi.fn(() => ({ baseUrl: 'http://localhost:1234/v1', model: 'test-model' })),
      generate: vi.fn(async (req: { systemPrompt?: string }) => ({
        isErr: () => false,
        value: { content: 'ok', success: true, text: 'ok' },
      })),
      supportsToolUse: vi.fn(() => true),
    };
    vi.spyOn(client as any, 'getProvider').mockResolvedValue(provider);
    vi.spyOn(client as any, 'resolveModel').mockResolvedValue('test-model');

    await client.complete({ prompt: 'draw a circle', systemPrompt: '' });
    expect(provider.generate).toHaveBeenCalledTimes(1);
    const req = provider.generate.mock.calls[0][0] as { systemPrompt: string };
    expect(req.systemPrompt.trim().length).toBeGreaterThan(0);
    expect(req.systemPrompt).toBe('You are a helpful assistant.');

    provider.generate.mockClear();
    await client.generateWithTools({
      systemPrompt: '   ',
      userPrompt: 'draw a circle',
      tools: [],
    });
    expect(provider.generate).toHaveBeenCalledTimes(1);
    const toolReq = provider.generate.mock.calls[0][0] as { systemPrompt: string };
    expect(toolReq.systemPrompt.trim().length).toBeGreaterThan(0);
    expect(toolReq.systemPrompt).toBe('You are a helpful assistant.');
  });

  it('keeps runtime LLM endpoint overrides ahead of persisted role config', async () => {
    const originalCwd = process.cwd();
    const savedEnv = {
      LIMINAL_LLM_BASE_URL: process.env.LIMINAL_LLM_BASE_URL,
      LIMINAL_LLM_MODEL: process.env.LIMINAL_LLM_MODEL,
      LIMINAL_LLM_API_KEY: process.env.LIMINAL_LLM_API_KEY,
    };
    const projectDir = await fs.mkdtemp(path.join(os.tmpdir(), 'sinter-role-env-'));
    await fs.mkdir(path.join(projectDir, 'config'), { recursive: true });
    await fs.writeFile(
      path.join(projectDir, 'config', 'sinter.json'),
      JSON.stringify({
        llm: {
          baseUrl: 'https://api.z.ai/api/anthropic',
          model: 'glm-5v-turbo',
          apiKey: 'fake-glm-key',
        },
      }),
    );

    process.env.LIMINAL_LLM_BASE_URL = 'https://proof.example/v1';
    process.env.LIMINAL_LLM_MODEL = 'sinter-integration-proof-model';
    process.env.LIMINAL_LLM_API_KEY = 'proof-key';

    try {
      process.chdir(projectDir);
      const client = new LLMClient({ role: 'generator' });
      expect(client.getConfig()).toMatchObject({
        baseUrl: 'https://proof.example/v1',
        model: 'sinter-integration-proof-model',
        apiKey: 'proof-key',
      });

      const provider = {
        name: 'openai',
        getModel: vi.fn(() => 'sinter-integration-proof-model'),
        getConfig: vi.fn(() => ({
          baseUrl: 'https://proof.example/v1',
          model: 'sinter-integration-proof-model',
        })),
        generate: vi.fn(async () => ({
          isErr: () => false,
          value: { content: 'runtime role response', success: true },
        })),
      };
      vi.spyOn(client as any, 'getProvider').mockResolvedValue(provider);

      await expect(client.complete({ prompt: 'hello' })).resolves.toMatchObject({
        success: false,
        endpoint: 'https://proof.example/v1/chat/completions',
      });
      expect(provider.generate).not.toHaveBeenCalled();
      expect(client.getConfig()).toMatchObject({
        baseUrl: 'https://proof.example/v1',
        model: 'sinter-integration-proof-model',
        apiKey: 'proof-key',
      });
    } finally {
      process.chdir(originalCwd);
      for (const [key, value] of Object.entries(savedEnv)) {
        if (value === undefined) delete process.env[key];
        else process.env[key] = value;
      }
      await fs.rm(projectDir, { recursive: true, force: true });
    }
  });
});

describe('LLMClient request provenance', () => {
  it('returns provider, model, endpoint style, and fallback=false on complete success', async () => {
    const client = new LLMClient({
      baseUrl: 'https://api.openai.com/v1',
      model: 'gpt-5.4-mini',
      apiKey: 'fake-test-key',
    });
    const provider = {
      name: 'openai',
      getModel: vi.fn(() => 'gpt-5.4-mini'),
      getConfig: vi.fn(() => ({ baseUrl: 'https://api.openai.com/v1', model: 'gpt-5.4-mini' })),
      generate: vi.fn(async () => ({
        isErr: () => false,
        value: { content: 'hello', success: true },
      })),
    };

    vi.spyOn(client as any, 'resolveModel').mockResolvedValue('gpt-5.4-mini');
    vi.spyOn(client as any, 'getProvider').mockResolvedValue(provider);

    const response = await client.complete({ prompt: 'hello' });

    expect(response.success).toBe(true);
    expect(response.provider).toBe('openai');
    expect(response.model).toBe('gpt-5.4-mini');
    expect(response.endpoint).toBe('https://api.openai.com/v1/chat/completions');
    expect(response.endpointStyle).toBe('openai');
    expect(response.fallbackUsed).toBe(false);
    expect(response.provenance).toMatchObject({ provider: 'openai', fallbackUsed: false });
  });

  it('records fallback decision provenance when complete succeeds through fallback', async () => {
    const client = new LLMClient({
      baseUrl: 'https://api.openai.com/v1',
      model: 'gpt-5.4-mini',
      apiKey: 'fake-test-key',
    });
    const primary = {
      name: 'openai',
      getModel: vi.fn(() => 'gpt-5.4-mini'),
      getConfig: vi.fn(() => ({ baseUrl: 'https://api.openai.com/v1', model: 'gpt-5.4-mini' })),
      generate: vi.fn(async () => err(new LLMRateLimitError('openai'))),
    };
    const fallback = {
      name: 'lmstudio',
      getModel: vi.fn(() => 'local-model'),
      getConfig: vi.fn(() => ({ baseUrl: 'http://localhost:1234/v1', model: 'local-model' })),
      generate: vi.fn(async () => ({
        isErr: () => false,
        value: { content: 'fallback text', success: true },
      })),
    };

    vi.spyOn(RetryManager, 'executeWithRetry').mockImplementation(async (fn: () => Promise<unknown>) => fn());
    vi.spyOn(client as any, 'resolveModel').mockResolvedValue('gpt-5.4-mini');
    vi.spyOn(client as any, 'getProvider').mockResolvedValue(primary);
    vi.spyOn(client as any, 'getFallbackProviders').mockReturnValue([fallback]);

    const response = await client.complete({ prompt: 'hello' });

    expect(response.success).toBe(true);
    expect(response.text).toBe('fallback text');
    expect(response.provider).toBe('lmstudio');
    expect(response.endpointStyle).toBe('openai');
    expect(response.fallbackUsed).toBe(true);
    expect(response.fallbackFrom).toBe('openai:gpt-5.4-mini');
    expect(response.fallbackTo).toBe('lmstudio:local-model');
    expect(response.provenance).toMatchObject({ fallbackUsed: true, fallbackTo: 'lmstudio:local-model' });
  });

  it('engages fallback chain when primary fails with HTTP 401 LLMAuthError', async () => {
    const { createLLMHttpError } = await import('../../../src/llm/errors.js');
    const authError = await createLLMHttpError({
      provider: 'minimax',
      model: 'MiniMax-M2.5',
      endpoint: 'https://api.minimax.io/v1/chat/completions',
      response: {
        status: 401,
        statusText: 'Unauthorized',
        text: async () => 'Invalid API key',
      } as Response,
      label: 'MiniMax API error',
    });
    expect(authError).toBeInstanceOf(LLMAuthError);
    expect(authError.statusCode).toBe(401);

    const client = new LLMClient({
      baseUrl: 'https://api.minimax.io/v1',
      model: 'MiniMax-M2.5',
      apiKey: 'bad-key',
    });
    const primary = {
      name: 'minimax',
      getModel: vi.fn(() => 'MiniMax-M2.5'),
      getConfig: vi.fn(() => ({ baseUrl: 'https://api.minimax.io/v1', model: 'MiniMax-M2.5' })),
      generate: vi.fn(async () => err(authError)),
    };
    const fallback = {
      name: 'lmstudio',
      getModel: vi.fn(() => 'local-model'),
      getConfig: vi.fn(() => ({ baseUrl: 'http://localhost:1234/v1', model: 'local-model' })),
      generate: vi.fn(async () => ({
        isErr: () => false,
        value: { content: 'fallback after auth failure', success: true },
      })),
    };

    vi.spyOn(RetryManager, 'executeWithRetry').mockImplementation(async (fn: () => Promise<unknown>) => fn());
    vi.spyOn(client as any, 'resolveModel').mockResolvedValue('MiniMax-M2.5');
    vi.spyOn(client as any, 'getProvider').mockResolvedValue(primary);
    vi.spyOn(client as any, 'getFallbackProviders').mockReturnValue([fallback]);

    const response = await client.complete({ prompt: 'hello' });

    expect(response.success).toBe(true);
    expect(response.text).toBe('fallback after auth failure');
    expect(response.fallbackUsed).toBe(true);
    expect(response.fallbackFrom).toBe('minimax:MiniMax-M2.5');
    expect(response.fallbackTo).toBe('lmstudio:local-model');
    expect(fallback.generate).toHaveBeenCalledTimes(1);
  });

  it('engages fallback chain when primary fails with HTTP 403 LLMAuthError', async () => {
    const { createLLMHttpError } = await import('../../../src/llm/errors.js');
    const authError = await createLLMHttpError({
      provider: 'openai',
      model: 'gpt-5.4-mini',
      endpoint: 'https://api.openai.com/v1/chat/completions',
      response: {
        status: 403,
        statusText: 'Forbidden',
        text: async () => 'Forbidden for this key',
      } as Response,
    });
    expect(authError).toBeInstanceOf(LLMAuthError);
    expect(authError.statusCode).toBe(403);

    const client = new LLMClient({
      baseUrl: 'https://api.openai.com/v1',
      model: 'gpt-5.4-mini',
      apiKey: 'fake-test-key',
    });
    const primary = {
      name: 'openai',
      getModel: vi.fn(() => 'gpt-5.4-mini'),
      getConfig: vi.fn(() => ({ baseUrl: 'https://api.openai.com/v1', model: 'gpt-5.4-mini' })),
      generate: vi.fn(async () => err(authError)),
    };
    const fallback = {
      name: 'lmstudio',
      getModel: vi.fn(() => 'local-model'),
      getConfig: vi.fn(() => ({ baseUrl: 'http://localhost:1234/v1', model: 'local-model' })),
      generate: vi.fn(async () => ({
        isErr: () => false,
        value: { content: 'fallback after 403', success: true },
      })),
    };

    vi.spyOn(RetryManager, 'executeWithRetry').mockImplementation(async (fn: () => Promise<unknown>) => fn());
    vi.spyOn(client as any, 'resolveModel').mockResolvedValue('gpt-5.4-mini');
    vi.spyOn(client as any, 'getProvider').mockResolvedValue(primary);
    vi.spyOn(client as any, 'getFallbackProviders').mockReturnValue([fallback]);

    const response = await client.complete({ prompt: 'hello' });

    expect(response.success).toBe(true);
    expect(response.text).toBe('fallback after 403');
    expect(response.fallbackUsed).toBe(true);
    expect(fallback.generate).toHaveBeenCalledTimes(1);
  });

  it('does not engage fallback when primary fails with non-fallbackable plain LLMError (400)', async () => {
    const client = new LLMClient({
      baseUrl: 'https://api.openai.com/v1',
      model: 'gpt-5.4-mini',
      apiKey: 'fake-test-key',
    });
    const primary = {
      name: 'openai',
      getModel: vi.fn(() => 'gpt-5.4-mini'),
      getConfig: vi.fn(() => ({ baseUrl: 'https://api.openai.com/v1', model: 'gpt-5.4-mini' })),
      generate: vi.fn(async () => err(new LLMError('bad request', 'openai', 400, false))),
    };
    const fallback = {
      name: 'lmstudio',
      getModel: vi.fn(() => 'local-model'),
      getConfig: vi.fn(() => ({ baseUrl: 'http://localhost:1234/v1', model: 'local-model' })),
      generate: vi.fn(async () => ({
        isErr: () => false,
        value: { content: 'should not reach', success: true },
      })),
    };

    vi.spyOn(RetryManager, 'executeWithRetry').mockImplementation(async (fn: () => Promise<unknown>) => fn());
    vi.spyOn(client as any, 'resolveModel').mockResolvedValue('gpt-5.4-mini');
    vi.spyOn(client as any, 'getProvider').mockResolvedValue(primary);
    vi.spyOn(client as any, 'getFallbackProviders').mockReturnValue([fallback]);

    const response = await client.complete({ prompt: 'hello' });

    expect(response.success).toBe(false);
    expect(response.error).toContain('bad request');
    expect(response.fallbackUsed).toBe(false);
    expect(response.statusCode).toBe(400);
    expect(fallback.generate).not.toHaveBeenCalled();
  });

  it('never reads or writes cache for harness role and never poisons primary cache with fallback output', async () => {
    const cacheMap = new Map<string, { code: string; scope?: string }>();
    const fakeCache = {
      enabled: true,
      get: vi.fn((sys: string, usr: string, scope?: string) => {
        const hit = cacheMap.get(`${scope}::${sys}::${usr}`);
        return hit ? hit.code : null;
      }),
      set: vi.fn((sys: string, usr: string, code: string, scope?: string) => {
        cacheMap.set(`${scope}::${sys}::${usr}`, { code, scope });
      }),
      clear: vi.fn(() => cacheMap.clear()),
      size: 0,
    };

    const tmpAuthDir = await fs.mkdtemp(path.join(os.tmpdir(), 'llmclient-harness-cache-'));
    try {
      const { bootstrapExecutorAuthority } = await import('../../../src/identity/executorAuthorityBootstrap.js');
      const authority = bootstrapExecutorAuthority({ rootDir: tmpAuthDir });
      const harnessClient = new LLMClient({
        role: 'harness',
        baseUrl: 'https://api.openai.com/v1',
        model: 'gpt-5.4-mini',
        apiKey: 'fake-test-key',
        harnessTransportAuthority: authority,
      }, { cache: fakeCache as never });
      const harnessPrimary = {
        name: 'openai',
        getModel: vi.fn(() => 'gpt-5.4-mini'),
        getConfig: vi.fn(() => ({ baseUrl: 'https://api.openai.com/v1', model: 'gpt-5.4-mini' })),
      };
      vi.spyOn(RetryManager, 'executeWithRetry').mockImplementation(async (fn: () => Promise<unknown>) => fn());
      vi.spyOn(harnessClient as any, 'resolveModel').mockResolvedValue('gpt-5.4-mini');
      vi.spyOn(harnessClient as any, 'getProvider').mockResolvedValue(harnessPrimary);
      vi.spyOn(harnessClient as any, 'executeProviderAttempt').mockResolvedValue({
        content: 'harness answer',
        success: true,
      });

      const hRes = await harnessClient.generate('sys', 'inspect');
      expect(hRes.error).toBeUndefined();
      expect(hRes.success).toBe(true);
      expect(fakeCache.get).not.toHaveBeenCalled();
      expect(fakeCache.set).not.toHaveBeenCalled();

      const genClient = new LLMClient({
        role: 'generator',
        baseUrl: 'https://api.openai.com/v1',
        model: 'gpt-5.4-mini',
        apiKey: 'fake-test-key',
        harnessTransportAuthority: authority,
      }, { cache: fakeCache as never });
      const primaryErr = {
        name: 'openai',
        getModel: vi.fn(() => 'gpt-5.4-mini'),
        getConfig: vi.fn(() => ({ baseUrl: 'https://api.openai.com/v1', model: 'gpt-5.4-mini' })),
        generate: vi.fn(async () => err(new LLMError('service down', 'openai', 503, true))),
      };
      const fallbackOk = {
        name: 'lmstudio',
        getModel: vi.fn(() => 'local-model'),
        getConfig: vi.fn(() => ({ baseUrl: 'http://localhost:1234/v1', model: 'local-model' })),
        generate: vi.fn(async () => ({
          isErr: () => false,
          value: { content: 'fallback output', success: true },
        })),
      };
      vi.spyOn(genClient as any, 'resolveModel').mockResolvedValue('gpt-5.4-mini');
      vi.spyOn(genClient as any, 'getProvider').mockResolvedValue(primaryErr);
      vi.spyOn(genClient as any, 'getFallbackProviders').mockReturnValue([fallbackOk]);
      const execSpy = vi.spyOn(genClient as any, 'executeProviderAttempt')
        .mockRejectedValueOnce(new LLMError('service down', 'openai', 503, true))
        .mockResolvedValueOnce({ content: 'fallback output', success: true })
        .mockResolvedValueOnce({ content: 'gen scoped output', success: true });

      const fbRes = await genClient.generate('sys', 'draw');
      expect(fbRes.error).toBeUndefined();
      expect(fbRes.success).toBe(true);
      expect(fbRes.provenance?.fallbackUsed).toBe(true);
      expect(fakeCache.set).not.toHaveBeenCalled();

      const okRes = await genClient.generate('sys', 'draw-ok');
      expect(okRes.success).toBe(true);
      expect(execSpy).toHaveBeenCalledTimes(3);
      expect(fakeCache.set).toHaveBeenCalledTimes(1);
      expect(String(fakeCache.set.mock.calls[0][3])).toContain('"generator"');
    } finally {
      await fs.rm(tmpAuthDir, { recursive: true, force: true });
    }
  });
});
