import { beforeEach, describe, expect, it, vi } from 'vitest';
const mocks = vi.hoisted(() => ({
  launch: vi.fn(), resolve: vi.fn(), close: vi.fn(), goto: vi.fn(),
  screenshot: vi.fn(), wait: vi.fn(), on: vi.fn(), newPage: vi.fn(), route: vi.fn(),
  frames: vi.fn(), style: vi.fn(), viewport: vi.fn(),
}));
vi.mock('playwright', () => ({ chromium: { launch: mocks.launch } }));
vi.mock('../../../src/utils/browserAssetFallbacks.js', () => ({ resolveChromiumExecutablePath: mocks.resolve }));
vi.mock('../../../src/utils/vendorAssets.js', () => ({ isVendorAssetPath: () => false, readVendorAsset: vi.fn() }));
import { capturePlayableScreenshot } from '../../../src/render/capturePlayableScreenshot.js';

type Box = { x: number; y: number; width: number; height: number };

/** A document the capture can search: the page, or a preview shell's stage iframe. */
function stageDocument(elements: { composition?: Box; canvases?: Array<Box | null> }) {
  const canvases = (elements.canvases ?? []).map(box => ({ boundingBox: vi.fn().mockResolvedValue(box) }));
  return {
    locator: (selector: string) => selector === '[data-composition-id]'
      ? { first: () => ({ count: vi.fn().mockResolvedValue(elements.composition ? 1 : 0),
        boundingBox: vi.fn().mockResolvedValue(elements.composition ?? null) }) }
      : { count: vi.fn().mockResolvedValue(canvases.length), nth: (index: number) => canvases[index] },
  };
}

const pageOver = (...documents: ReturnType<typeof stageDocument>[]) => ({
  goto: mocks.goto, route: mocks.route, screenshot: mocks.screenshot, waitForTimeout: mocks.wait, on: mocks.on,
  frames: () => documents, addStyleTag: mocks.style, viewportSize: mocks.viewport,
});

describe('score captures frame the art, not the chrome (#1745)', () => {
  beforeEach(() => {
    vi.resetAllMocks();
    mocks.resolve.mockReturnValue('/browser');
    mocks.viewport.mockReturnValue({ width: 800, height: 600 });
    mocks.launch.mockResolvedValue({ newPage: mocks.newPage, close: mocks.close });
  });

  it('clips to the canvas so a button bar next to it is not judged', async () => {
    mocks.newPage.mockResolvedValue(pageOver(stageDocument({ canvases: [{ x: 20, y: 80, width: 640, height: 360 }] })));
    await capturePlayableScreenshot('/tmp/page.html', '/tmp/shot.png');
    expect(mocks.screenshot).toHaveBeenCalledWith({ path: '/tmp/shot.png', timeout: 60_000,
      clip: { x: 20, y: 80, width: 640, height: 360 } });
    expect(mocks.style).toHaveBeenCalledWith({ content: expect.stringContaining('[data-sinter-controls]') });
  });

  it('prefers the declared composition root inside a preview shell iframe', async () => {
    mocks.newPage.mockResolvedValue(pageOver(stageDocument({ canvases: [null] }),
      stageDocument({ composition: { x: 16, y: 16, width: 768, height: 432 } })));
    await capturePlayableScreenshot('/tmp/page.html', '/tmp/shot.png');
    expect(mocks.screenshot).toHaveBeenCalledWith(expect.objectContaining({ clip: { x: 16, y: 16, width: 768, height: 432 } }));
  });

  it('picks the largest canvas when a piece has several', async () => {
    mocks.newPage.mockResolvedValue(pageOver(stageDocument({ canvases: [{ x: 0, y: 0, width: 10, height: 10 }, { x: 5, y: 5, width: 300, height: 200 }] })));
    await capturePlayableScreenshot('/tmp/page.html', '/tmp/shot.png');
    expect(mocks.screenshot).toHaveBeenCalledWith(expect.objectContaining({ clip: { x: 5, y: 5, width: 300, height: 200 } }));
  });

  it('clamps a stage that runs past the viewport', async () => {
    mocks.newPage.mockResolvedValue(pageOver(stageDocument({ composition: { x: -20, y: 560, width: 900, height: 300 } })));
    await capturePlayableScreenshot('/tmp/page.html', '/tmp/shot.png');
    expect(mocks.screenshot).toHaveBeenCalledWith(expect.objectContaining({ clip: { x: 0, y: 560, width: 800, height: 40 } }));
  });

  it('keeps the whole viewport for a DOM or text piece', async () => {
    mocks.newPage.mockResolvedValue(pageOver(stageDocument({ canvases: [] })));
    await capturePlayableScreenshot('/tmp/page.html', '/tmp/shot.png');
    expect(mocks.screenshot).toHaveBeenCalledWith({ path: '/tmp/shot.png', timeout: 60_000 });
  });
});
