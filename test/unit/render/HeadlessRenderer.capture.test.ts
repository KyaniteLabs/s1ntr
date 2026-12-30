import { describe, expect, it, vi } from 'vitest';
import type { Page } from 'playwright';
import { HeadlessRenderer } from '../../../src/render/HeadlessRenderer.js';

type Box = { x: number; y: number; width: number; height: number } | null;
type Capture = (page: Page, opts: { width: number; height: number; omitBackground: boolean }) => Promise<{
  buffer: Buffer; width: number; height: number; success: boolean; error?: string;
}>;

const OPTS = { width: 800, height: 600, omitBackground: false };

type Stage = { composition?: Box | null; canvases?: Box[] };

const stillElement = () => vi.fn(async (): Promise<never> => { throw new Error('element screenshots wait for a still element'); });

/** A document the capture can search: the page itself, or a preview shell's stage iframe. */
function stageDocument(stage: Stage, elementScreenshot: ReturnType<typeof stillElement>) {
  const canvases = (stage.canvases ?? []).map(box => ({ boundingBox: async () => box, screenshot: elementScreenshot }));
  return {
    locator: (selector: string) => selector === '[data-composition-id]'
      ? { first: () => ({ count: async () => (stage.composition ? 1 : 0), boundingBox: async () => stage.composition ?? null }) }
      : { count: async () => canvases.length, nth: (index: number) => canvases[index] },
  };
}

function fakePage(box: Box | 'no-canvas', screenshot = vi.fn(async () => Buffer.from([7]))) {
  const elementScreenshot = stillElement();
  const page = {
    frames: () => [stageDocument(box === 'no-canvas' ? { canvases: [] } : { canvases: [box] }, elementScreenshot)],
    addStyleTag: vi.fn(async () => {}),
    viewportSize: () => ({ width: 825, height: 620 }),
    screenshot,
  } as unknown as Page;
  return { page, screenshot, elementScreenshot };
}

/** A preview shell page: the shell's own document first, then its stage iframe. */
function shellPage(shell: Stage, stage: Stage) {
  const elementScreenshot = stillElement();
  const screenshot = vi.fn(async () => Buffer.from([7]));
  const style = vi.fn(async () => {});
  const page = {
    frames: () => [stageDocument(shell, elementScreenshot), stageDocument(stage, elementScreenshot)],
    addStyleTag: style, viewportSize: () => ({ width: 825, height: 620 }), screenshot,
  } as unknown as Page;
  return { page, screenshot, style, elementScreenshot };
}

const capture = (page: Page) =>
  ((new HeadlessRenderer() as unknown as { captureScreenshot: Capture }).captureScreenshot)(page, OPTS);

describe('HeadlessRenderer.captureScreenshot', () => {
  it('clips a page screenshot to the canvas instead of waiting for an animated canvas to hold still', async () => {
    const { page, screenshot, elementScreenshot } = fakePage({ x: 10, y: 20, width: 300, height: 200 });
    const shot = await capture(page);
    expect(shot).toEqual({ buffer: Buffer.from([7]), width: 300, height: 200, success: true });
    expect(screenshot.mock.calls[0]).toEqual([{ type: 'png', omitBackground: false, clip: { x: 10, y: 20, width: 300, height: 200 } }]);
    expect(elementScreenshot).not.toHaveBeenCalled();
  });

  it('trims a scaled canvas that spills past the viewport to the visible area', async () => {
    // A CSS scale(1.022) grows the box beyond an 825x620 viewport on every side.
    const { page, screenshot } = fakePage({ x: -9, y: -7, width: 843, height: 634 });
    const shot = await capture(page);
    expect(shot.width).toBe(825);
    expect(shot.height).toBe(620);
    expect(screenshot.mock.calls[0]).toEqual([{ type: 'png', omitBackground: false, clip: { x: 0, y: 0, width: 825, height: 620 } }]);
  });

  it.each([
    ['there is no canvas', 'no-canvas' as const],
    ['the canvas has no layout box', null],
    ['the canvas is zero-sized', { x: 0, y: 0, width: 0, height: 0 }],
  ])('falls back to the whole viewport when %s', async (_label, box) => {
    const { page, screenshot } = fakePage(box);
    const shot = await capture(page);
    expect(shot).toEqual({ buffer: Buffer.from([7]), width: 800, height: 600, success: true });
    expect(screenshot.mock.calls[0]).toEqual([{ type: 'png', fullPage: false, omitBackground: false }]);
  });

  it('pierces the preview shell to its stage iframe instead of stopping at the first main-frame canvas (#1745)', async () => {
    const { page, screenshot, elementScreenshot } = shellPage(
      { canvases: [{ x: 0, y: 0, width: 825, height: 620 }] },
      { composition: { x: 40, y: 24, width: 760, height: 440 } });
    const shot = await capture(page);
    expect(shot).toEqual({ buffer: Buffer.from([7]), width: 760, height: 440, success: true });
    expect(screenshot.mock.calls[0]).toEqual([{ type: 'png', omitBackground: false, clip: { x: 40, y: 24, width: 760, height: 440 } }]);
    expect(elementScreenshot).not.toHaveBeenCalled();
  });

  it('hides the shell controls before every capture, the first frame and the late frame alike (#1745)', async () => {
    const { page, style } = shellPage({ canvases: [] }, { composition: { x: 0, y: 0, width: 400, height: 300 } });
    await capture(page);
    await capture(page);
    expect(style).toHaveBeenCalledTimes(2);
    expect(style).toHaveBeenCalledWith({ content: expect.stringContaining('[data-sinter-controls]') });
  });

  it('reports a failed capture with its reason instead of throwing', async () => {
    const { page } = fakePage({ x: 0, y: 0, width: 100, height: 100 },
      vi.fn(async () => { throw new Error('Timeout 30000ms exceeded'); }));
    const shot = await capture(page);
    expect(shot).toEqual({ buffer: Buffer.alloc(0), width: 0, height: 0, success: false, error: 'Timeout 30000ms exceeded' });
  });
});
