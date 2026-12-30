import { execFileSync } from 'node:child_process';
import { createContext, runInContext } from 'node:vm';
import sharp from 'sharp';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { Page } from 'playwright';
import { HeadlessRenderer } from '../../../src/render/HeadlessRenderer.js';

// The hydra gate fails a render as "blank output" when no frame shows a lit
// pixel. These tests run the renderer's real in-page probe against a fake
// canvas, so they check what the gate sees, not how it samples.

const W = 16;
const H = 12;
type Frame = Uint8Array; // RGBA, row 0 at the top as the viewer sees it

function blackFrame(): Frame {
  return new Uint8Array(W * H * 4);
}
function light(frame: Frame, x: number, y: number): Frame {
  frame.set([200, 120, 40, 255], (y * W + x) * 4);
  return frame;
}

function fakeCanvas(frame: Frame, kind: 'webgl' | '2d') {
  const gl = {
    RGBA: 0x1908,
    UNSIGNED_BYTE: 0x1401,
    // WebGL rows start at the bottom of the canvas.
    readPixels(x: number, y: number, w: number, h: number, _f: number, _t: number, out: Uint8Array) {
      for (let row = 0; row < h; row++) {
        for (let col = 0; col < w; col++) {
          const src = ((H - 1 - (y + row)) * W + (x + col)) * 4;
          out.set(frame.subarray(src, src + 4), (row * w + col) * 4);
        }
      }
    },
  };
  const ctx2d = {
    getImageData(x: number, y: number, w: number, h: number) {
      const data = new Uint8ClampedArray(w * h * 4);
      for (let row = 0; row < h; row++) {
        for (let col = 0; col < w; col++) {
          const src = ((y + row) * W + (x + col)) * 4;
          data.set(frame.subarray(src, src + 4), (row * w + col) * 4);
        }
      }
      return { data };
    },
  };
  return {
    width: W,
    height: H,
    getContext: (type: string) =>
      kind === 'webgl' ? (type.startsWith('webgl') ? gl : null) : type === '2d' ? ctx2d : null,
  };
}

async function screenshotPageShowing(frame: Frame): Promise<Page> {
  const png = await sharp(Buffer.from(frame), { raw: { width: W, height: H, channels: 4 } }).png().toBuffer();
  const screenshot = vi.fn().mockResolvedValue(png);
  return {
    locator: (sel: string) => {
      if (sel !== 'canvas') throw new Error(`unexpected selector ${sel}`);
      return { first: () => ({ screenshot }) };
    },
  } as unknown as Page;
}

const firstFrame = (page: Page, timeout = 150) =>
  (new HeadlessRenderer() as unknown as {
    waitForLitCanvasScreenshot: (p: Page, t: number) => Promise<boolean>;
  }).waitForLitCanvasScreenshot(page, timeout);

afterEach(() => vi.unstubAllGlobals());

describe('hydra first-frame gate', () => {
  it('sees a sketch whose center is black (ring, shape scrolled aside)', async () => {
    expect(await firstFrame(await screenshotPageShowing(light(blackFrame(), 2, 3)))).toBe(true);
  });

  it('sees a one-pixel line on the top row', async () => {
    const frame = blackFrame();
    for (let x = 0; x < W; x++) light(frame, x, 0);
    expect(await firstFrame(await screenshotPageShowing(frame))).toBe(true);
  });

  it('sees an off-center pixel on a 2d canvas', async () => {
    expect(await firstFrame(await screenshotPageShowing(light(blackFrame(), W - 1, H - 1)))).toBe(true);
  });

  it('still reports an all-black canvas as blank', async () => {
    expect(await firstFrame(await screenshotPageShowing(blackFrame()), 120)).toBe(false);
  });
});

describe('first-frame probe in the page', () => {
  // page.evaluate ships the probe as text. Under tsx (keepNames) a named
  // inner function becomes __name(...), which the page does not have, so
  // every sketch would read as blank. Run the text tsx produces in a bare
  // context that has only what a page would have.
  it('runs from the text tsx serializes, with no helpers from the module', async () => {
    const src = execFileSync(process.execPath, ['--import', 'tsx', '-e',
      "import('./src/render/HeadlessRenderer.ts').then((m) => process.stdout.write(m.probeFrameLit.toString()))"],
    { encoding: 'utf8', timeout: 60_000 });
    const canvas = fakeCanvas(light(blackFrame(), 2, 3), 'webgl');
    const page = createContext({
      document: { querySelector: (sel: string) => (sel === 'canvas' ? canvas : null) },
      requestAnimationFrame: (cb: () => void) => setTimeout(cb, 0),
      cancelAnimationFrame: (id: ReturnType<typeof setTimeout>) => clearTimeout(id),
      setTimeout, clearTimeout, Promise, Uint8Array,
    });
    expect(await runInContext(`(${src})(500)`, page)).toBe(true);
  }, 70_000);

  it('inlines preserveDrawingBuffer hook into setContent HTML for canvas domains', async () => {
    const page = {
      setViewportSize: vi.fn().mockResolvedValue(undefined),
      on: vi.fn(),
      setContent: vi.fn().mockResolvedValue(undefined),
      waitForFunction: vi.fn().mockResolvedValue(undefined),
      waitForTimeout: vi.fn().mockResolvedValue(undefined),
      close: vi.fn().mockResolvedValue(undefined),
      exposeFunction: vi.fn().mockResolvedValue(undefined),
      evaluate: vi.fn().mockResolvedValue(true),
    } as unknown as Page;
    const renderer = new HeadlessRenderer() as HeadlessRenderer & {
      context: { newPage: () => Promise<Page> };
      initialize: () => Promise<void>;
      waitForLitCanvasScreenshot: (p: Page, t: number) => Promise<boolean>;
      captureScreenshot: () => Promise<{ buffer: Buffer; width: number; height: number; success: boolean }>;
    };
    renderer.context = { newPage: vi.fn().mockResolvedValue(page) };
    renderer.initialize = vi.fn().mockResolvedValue(undefined);
    renderer.waitForLitCanvasScreenshot = vi.fn().mockResolvedValue(true);
    renderer.captureScreenshot = vi.fn().mockResolvedValue({ buffer: Buffer.from([1]), width: 100, height: 100, success: true });

    await renderer.render('void main(){gl_FragColor=vec4(1.0);}', { domain: 'glsl', waitForStabilization: false });
    const html = vi.mocked(page.setContent).mock.calls[0]?.[0] ?? '';
    expect(html).toContain('preserveDrawingBuffer:true');
  });
});
