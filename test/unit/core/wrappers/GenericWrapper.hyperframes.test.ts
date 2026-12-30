import { describe, expect, it, vi } from 'vitest';
import { GenericWrapper } from '../../../../src/core/wrappers/GenericWrapper.js';

const PIECE = '<div data-composition-id="demo"><h1 class="clip" data-start="0" data-duration="3" data-track-index="0">Title</h1></div>'
  + '<script>const tl = gsap.timeline({ paused: true }); window.__timelines = { demo: tl };</script>';
const VENDORED_GSAP = '/vendor/gsap/3.15.0/gsap.min.js';

type FakeTimeline = { progress: ReturnType<typeof vi.fn>; repeat: ReturnType<typeof vi.fn>; play: ReturnType<typeof vi.fn> };

const fakeTimeline = (repeats: number): FakeTimeline => ({ progress: vi.fn(), repeat: vi.fn(() => repeats), play: vi.fn() });

function wrapStage(code: string): string {
  return GenericWrapper.wrap(code, { domain: 'hyperframes', title: 'HyperFrames Preview' });
}

/** The stage iframe's document, as the browser parses the escaped srcdoc attribute. */
function stageDocument(shell: string): string {
  return (/<iframe class="hyperframes-stage"[^>]*srcdoc="([^"]*)"/.exec(shell)?.[1] ?? '')
    .replace(/&quot;/g, '"').replace(/&#39;/g, "'").replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&amp;/g, '&');
}

/** Runs the injected preview runner against a fake page; flush() fires every timer it scheduled. */
function bootPreviewRunner(shell: string, timelines: Record<string, FakeTimeline>) {
  const script = /<script data-hyperframes-preview-runner>([\s\S]*?)<\/script>/.exec(stageDocument(shell))?.[1] ?? '';
  const loadHandlers: Array<() => void> = [];
  const timers: Array<() => void> = [];
  const window = { innerWidth: 800, innerHeight: 600, __timelines: timelines,
    addEventListener: (type: string, handler: () => void) => { if (type === 'load') loadHandlers.push(handler); } };
  const document = { querySelector: () => null, documentElement: { style: {} }, body: { style: {} } };
  new Function('window', 'document', 'setTimeout', script)(window, document, (run: () => void) => { timers.push(run); });
  for (const fire of loadHandlers) fire();
  return { window, flush: () => { for (const run of timers.splice(0)) run(); } };
}

describe('HyperFrames preview stage (#1737)', () => {
  it.each([
    'https://cdn.jsdelivr.net/npm/gsap@3.12.5/dist/gsap.min.js',
    'https://unpkg.com/gsap@3.9.1/dist/gsap.min.js',
    'https://cdnjs.cloudflare.com/ajax/libs/gsap/3.10.4/gsap.min.js',
  ])('serves a pinned CDN gsap (%s) from the vendored bundle inside the stage iframe', src => {
    const stage = stageDocument(wrapStage(PIECE.replace('<script>', `<script src="${src}"></script><script>`)));
    expect(stage).toContain(`src="${VENDORED_GSAP}"`);
    expect(stage).not.toContain(src);
  });

  it('loads the vendored gsap before a piece that assumes it is global', () => {
    const stage = stageDocument(wrapStage(PIECE));
    expect(stage.indexOf(`src="${VENDORED_GSAP}"`)).toBeGreaterThanOrEqual(0);
    expect(stage.indexOf(`src="${VENDORED_GSAP}"`)).toBeLessThan(stage.indexOf('gsap.timeline'));
  });

  it('keeps a piece already on the vendored bundle free of a second gsap', () => {
    const stage = stageDocument(wrapStage(PIECE.replace('<script>', `<script src="${VENDORED_GSAP}"></script><script>`)));
    expect(stage.match(new RegExp(VENDORED_GSAP.replace(/[./]/g, '\\$&'), 'g'))?.length).toBe(1);
  });

  it('loops a timeline that plays once, so a wall of pieces keeps moving', () => {
    const timeline = fakeTimeline(0);
    bootPreviewRunner(wrapStage(PIECE), { demo: timeline }).flush();
    expect(timeline.repeat).toHaveBeenCalledWith(-1);
    expect(timeline.play).toHaveBeenCalledWith(0);
    expect(timeline.progress).toHaveBeenCalledOnce();
  });

  it('leaves the repeat a piece declared alone', () => {
    const timeline = fakeTimeline(2);
    bootPreviewRunner(wrapStage(PIECE), { demo: timeline }).flush();
    expect(timeline.repeat).not.toHaveBeenCalledWith(-1);
    expect(timeline.play).toHaveBeenCalledWith(0);
  });

  it('starts a timeline that registers after the page load tick', () => {
    const state = bootPreviewRunner(wrapStage(PIECE), {});
    state.flush();
    const timeline = fakeTimeline(0);
    state.window.__timelines.demo = timeline;
    state.flush();
    expect(timeline.play).toHaveBeenCalledWith(0);
  });
});
