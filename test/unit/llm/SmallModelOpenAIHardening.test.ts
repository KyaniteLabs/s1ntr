import { afterEach, describe, expect, it, vi } from 'vitest';
import { CapabilityRegistry } from '../../../src/llm/CapabilityRegistry.js';
import { OpenAIProvider } from '../../../src/llm/providers/OpenAIProvider.js';
import type { StreamEvent } from '../../../src/llm/ProviderTypes.js';

afterEach(() => {
  vi.unstubAllGlobals();
  CapabilityRegistry.clearOverrides();
});

function sseResponse(chunks: string[]): Response {
  const enc = new TextEncoder();
  return new Response(new ReadableStream({
    start(controller) {
      for (const c of chunks) {
        controller.enqueue(enc.encode(`data: ${JSON.stringify({ choices: [{ delta: { content: c } }] })}\n\n`));
      }
      controller.enqueue(enc.encode('data: [DONE]\n\n'));
      controller.close();
    },
  }));
}

describe('Small-model CapabilityRegistry entries', () => {
  it.each([
    ['cascade-3-30b-a3b', 65_536, 1024],
    ['LiquidAI/LFM3-experimental', 128_000, 8192],
    ['MiniCPM5-15B-A2.5B', 128_000, 1024],
    ['nemotron-3.5-lightning', 128_000, 1024],
    ['Qwen4-35B-A3B-IQ2XXS', 32_768, 1024],
  ])('registers %s with reasoning_content and budget floor', (model, ctx, floor) => {
    const caps = CapabilityRegistry.getCapabilities(model);
    expect(caps.thinking).toBe(true);
    expect(caps.thinkingStyle).toBe('reasoning_content');
    expect(caps.maxContextTokens).toBe(ctx);
    expect(caps.thinkingBudgetFloor).toBe(floor);
  });

  it('registers phi-4 as think_tags and leaves qwen3-coder non-thinking', () => {
    expect(CapabilityRegistry.getCapabilities('phi-4-mini-reasoning').thinkingStyle).toBe('think_tags');
    expect(CapabilityRegistry.getCapabilities('qwen3-coder').thinking).toBe(false);
    expect(CapabilityRegistry.getCapabilities('qwen3-coder').thinkingBudgetFloor).toBeUndefined();
  });
});

describe('OpenAIProvider small/reasoning model hardening', () => {
  it('reserves thinking headroom and clamps to /props n_ctx for cascade-3', async () => {
    const bodies: Array<Record<string, unknown>> = [];
    vi.stubGlobal('fetch', vi.fn<typeof fetch>(async (url, init) => {
      if (String(url).endsWith('/props')) {
        return Response.json({ default_generation_settings: { n_ctx: 2048 } });
      }
      bodies.push(JSON.parse(String(init?.body)));
      return Response.json({
        choices: [{ finish_reason: 'stop', message: { reasoning_content: 'think', content: '{"ok":true}' } }],
      });
    }));

    const provider = new OpenAIProvider({ baseUrl: 'http://127.0.0.1:46810/v1', model: 'cascade-3-30b-a3b' });
    const res = await provider.generate({ systemPrompt: 'JSON only', userPrompt: 'score', maxTokens: 600 });
    expect(res.isOk() && res.value.success).toBe(true);
    expect(bodies[0].max_tokens).toBe(1624);

    // Crowded /props slot clamps safely below n_ctx.
    const crowded = await provider.generate({ systemPrompt: 'JSON only', userPrompt: 'x'.repeat(3000), maxTokens: 1500 });
    expect(crowded.isOk()).toBe(true);
    expect(Number(bodies[1].max_tokens)).toBeLessThan(1500);
    expect(Number(bodies[1].max_tokens)).toBeGreaterThan(0);
  });

  it('strips inline <think> tags on non-LFM3 reasoning models and flags thinking starvation', async () => {
    vi.stubGlobal('fetch', vi.fn<typeof fetch>(async (url) => {
      if (String(url).endsWith('/props')) return new Response('nope', { status: 404 });
      return Response.json({
        choices: [{ finish_reason: 'stop', message: { content: '<think>internal draft</think>\n{"D":7}' } }],
      });
    }));

    const provider = new OpenAIProvider({ baseUrl: 'http://127.0.0.1:46810/v1', model: 'cascade-3-30b-a3b' });
    const stripped = await provider.generate({ systemPrompt: 'JSON', userPrompt: 'score', maxTokens: 500 });
    expect(stripped.isOk() && stripped.value.content).toBe('{"D":7}');
    expect(stripped.isOk() && stripped.value.thinking?.text).toContain('internal draft');

    vi.stubGlobal('fetch', vi.fn<typeof fetch>(async (url) => {
      if (String(url).endsWith('/props')) return new Response('nope', { status: 404 });
      return Response.json({
        choices: [{ finish_reason: 'length', message: { reasoning_content: 'still thinking...', content: '' } }],
      });
    }));
    const starved = await provider.generate({ systemPrompt: 'JSON', userPrompt: 'score', maxTokens: 600 });
    expect(starved.isOk() && starved.value.success).toBe(false);
    expect(starved.isOk() && starved.value.failureClass).toBe('reasoning-exhausted');
    expect(starved.isOk() && starved.value.error).toContain('wire_protocol_budget:thinking_starvation');
  });

  it('streamImpl strips <think> for thinking models, guards api.openai.com reasoning object, and preserves jsonMode/imageInputs', async () => {
    const bodies: Array<Record<string, unknown>> = [];
    vi.stubGlobal('fetch', vi.fn<typeof fetch>(async (url, init) => {
      if (String(url).endsWith('/props')) return new Response('nope', { status: 404 });
      bodies.push(JSON.parse(String(init?.body)));
      return sseResponse(['<think>secret plan</think>', '{"score":8}']);
    }));

    const local = new OpenAIProvider({ baseUrl: 'http://127.0.0.1:46810/v1', model: 'cascade-3-30b-a3b' });
    const events: StreamEvent[] = [];
    for await (const ev of local.stream({
      systemPrompt: 'JSON',
      userPrompt: 'rate',
      jsonMode: true,
      imageInputs: [{ mimeType: 'image/png', dataBase64: 'AAAA', label: 'r1' }],
    })) {
      events.push(ev);
    }
    const content = events.filter((e) => e.type === 'content').map((e) => e.content).join('');
    expect(content).toBe('{"score":8}');
    expect(bodies[0].response_format).toEqual({ type: 'json_object' });
    expect(Array.isArray((bodies[0].messages as Array<{ content: unknown }>)[1].content)).toBe(true);

    // Direct OpenAI stream must NOT emit `reasoning` object (only `reasoning_effort`).
    const direct = new OpenAIProvider({ baseUrl: 'https://api.openai.com/v1', model: 'gpt-6.2-sol' });
    for await (const _ of direct.stream({
      systemPrompt: 'Hi',
      userPrompt: 'test',
      thinking: { enabled: true, effort: 'high' },
    })) { /* drain */ }
    expect(bodies[1].reasoning_effort).toBe('high');
    expect(bodies[1].reasoning).toBeUndefined();
  });
});
