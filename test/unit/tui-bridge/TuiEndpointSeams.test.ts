import { JSDOM } from 'jsdom';
import { describe, expect, it, vi } from 'vitest';
import { TuiControlEndpoints } from '../../../src/tui-bridge/endpoints/TuiControlEndpoints.js';
import { TuiMicPreviewEndpoints } from '../../../src/tui-bridge/endpoints/TuiMicPreviewEndpoints.js';

describe('TUI bridge endpoint seams', () => {
  it('keeps control actions behind a focused endpoint seam', async () => {
    const bridge = {
      confirmAction: vi.fn(async () => undefined),
      cancelAction: vi.fn(),
      cancelRun: vi.fn(),
    };
    const llm = { getConfig: () => ({ model: 'local' }) } as never;
    const controls = new TuiControlEndpoints(bridge, () => llm);

    await expect(controls.confirmAction('s1', 'a1')).resolves.toEqual({ ok: true });
    expect(bridge.confirmAction).toHaveBeenCalledWith('s1', 'a1', llm);
    expect(controls.cancelAction('s1', 'a1')).toEqual({ ok: true });
    expect(controls.cancelRun('s1')).toEqual({ ok: true });
  });

  it('prepares mic preview command receipts without opening a browser', () => {
    const events: Array<{ sessionId: string; event: any }> = [];
    const responses: string[] = [];
    const mic = new TuiMicPreviewEndpoints({
      getStatus: vi.fn(() => ({ sessionId: 's1' } as never)),
      publishEvent: vi.fn((sessionId: string, event: any) => events.push({ sessionId, event })),
      emitCommandResponse: vi.fn((_sessionId: string, message: string) => responses.push(message)),
    }, () => 'http://127.0.0.1:3333');

    expect(mic.handleCommand('s1', { mode: 'chat', text: '/mic' })).toBe(true);
    expect(events.map((item) => item.event.type)).toEqual(['preview.started', 'preview.content', 'activity.updated']);
    expect(events[1].event.content).toContain('Mic preview controls');
    expect(events[2].event.message).toContain('browser auto-open');
    expect(responses[0]).toContain('open this URL manually');
  });

  it('maps mic preview updates to image or music preview events with honest content', () => {
    const events: any[] = [];
    const mic = new TuiMicPreviewEndpoints({
      getStatus: vi.fn(() => ({ sessionId: 's1' } as never)),
      publishEvent: vi.fn((_sessionId: string, event: any) => events.push(event)),
      emitCommandResponse: vi.fn(),
    }, () => 'http://127.0.0.1:3333');

    mic.applyUpdate('s1', { imageBase64: 'abc', done: false });
    mic.applyUpdate('s1', { content: 'RMS: 0.42', done: true });

    expect(events).toEqual([
      { type: 'preview.content', content: 'abc', previewType: 'image' },
      { type: 'preview.completed', content: 'RMS: 0.42', previewType: 'music' },
    ]);
  });
});

describe('microphone page delivery', () => {
  function fixture() {
    const mic = new TuiMicPreviewEndpoints({
      getStatus: vi.fn(() => ({ sessionId: 'demo' } as never)),
      publishEvent: vi.fn(), emitCommandResponse: vi.fn(),
    }, () => 'http://127.0.0.1:3333');
    const dom = new JSDOM(mic.renderPage('demo'), {
      url: 'http://127.0.0.1:3333/demo/mic-preview', runScripts: 'dangerously', pretendToBeVisual: true,
      beforeParse(window) {
        const brush = { addColorStop: vi.fn() };
        const ctx = new Proxy({}, { get: () => () => brush });
        Object.defineProperty(window.HTMLCanvasElement.prototype, 'getContext', { value: () => ctx });
      },
    });
    return dom.window;
  }

  it('keeps failed bridge updates visible and clears the error only after successful delivery', async () => {
    const window = fixture();
    try {
      const post = vi.fn().mockResolvedValueOnce(new Response(null, { status: 503 }))
        .mockRejectedValueOnce(new Error('offline')).mockResolvedValueOnce(new Response());
      window.fetch = post;
      await window.send('frame');
      expect(window.document.body.textContent).toContain('HTTP 503');
      await window.send('frame');
      expect(window.document.body.textContent).toContain('offline');
      await window.send('complete', true);
      expect(window.document.getElementById('delivery')?.textContent).toBe('');
    } finally { window.close(); }
  });

  it('sends completion after an in-flight preview and drops superseded live frames', async () => {
    const window = fixture();
    try {
      let finish!: (reply: Response) => void;
      const pending = new Promise<Response>(resolve => { finish = resolve; });
      const post = vi.fn().mockReturnValueOnce(pending).mockResolvedValue(new Response());
      window.fetch = post;
      const live = window.send('live');
      const duplicate = window.send('duplicate');
      const final = window.send('done', true);
      expect(post).toHaveBeenCalledTimes(1);
      finish(new Response());
      await Promise.all([live, duplicate, final]);
      expect(post).toHaveBeenCalledTimes(2);
      expect(JSON.parse(post.mock.calls[1][1].body)).toMatchObject({ content: 'done', done: true });
    } finally { window.close(); }
  });

  it('prevents double capture during permission prompts and releases the control on denial', async () => {
    const window = fixture();
    try {
      window.fetch = vi.fn().mockResolvedValue(new Response());
      const request = vi.fn().mockRejectedValue(new Error('permission denied'));
      Object.defineProperty(window.navigator, 'mediaDevices', { value: { getUserMedia: request } });
      const start = window.document.getElementById('start') as HTMLButtonElement;
      start.click();
      start.click();
      expect(request).toHaveBeenCalledTimes(1);
      await vi.waitFor(() => expect(start.disabled).toBe(false));
      expect(window.document.getElementById('out')?.textContent).toContain('permission was denied');
    } finally { window.close(); }
  });
});
