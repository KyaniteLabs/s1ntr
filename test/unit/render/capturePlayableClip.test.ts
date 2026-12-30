import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
const mocks = vi.hoisted(() => ({ launch: vi.fn(), resolve: vi.fn(), close: vi.fn() }));
vi.mock('playwright', () => ({ chromium: { launch: mocks.launch } }));
vi.mock('../../../src/utils/browserAssetFallbacks.js', () => ({ resolveChromiumExecutablePath: mocks.resolve }));
import { capturePlayableClip, concatList } from '../../../src/render/capturePlayableClip.js';

const frames = (times: number[]) => times.map((t, i) => ({ file: `/f/${i}.jpg`, t }));
const durations = (list: string) => list.split('\n').filter(l => l.startsWith('duration'))
  .map(l => Number(l.split(' ')[1]));

describe('concatList: screencast frames to an exact-length clip (#1431)', () => {
  it('drops warmup frames and stretches the last frame to the requested length', () => {
    const list = concatList(frames([10, 10.5, 11, 12.5, 13]), 1, 2);
    expect(list.split('\n')[0]).toBe('ffconcat version 1.0');
    expect(list).not.toContain("'/f/0.jpg'");
    expect(list).toContain("file '/f/2.jpg'\nduration 1.5000");
    expect(list).toContain("file '/f/3.jpg'\nduration 0.5000");
    expect(durations(list).reduce((a, b) => a + b, 0)).toBeCloseTo(2, 6);
  });

  it('holds a static page (one painted frame) for the whole clip and repeats the final file', () => {
    const list = concatList(frames([5]), 2, 4);
    expect(durations(list)).toEqual([4]);
    expect(list.trimEnd().split('\n').at(-1)).toBe("file '/f/0.jpg'");
  });

  it('throws when the page never painted', () => {
    expect(() => concatList([], 2, 4)).toThrow('no frames');
  });
});

describe('capturePlayableClip guards', () => {
  let dir: string;
  beforeEach(() => {
    vi.resetAllMocks();
    dir = fs.mkdtempSync(path.join(os.tmpdir(), 'clip-test-'));
    fs.writeFileSync(path.join(dir, 'playable.html'), '<html></html>');
  });
  afterEach(() => fs.rmSync(dir, { recursive: true, force: true }));

  it.each([
    [{ seconds: 0 }, 'seconds must be 1..60'],
    [{ seconds: 61 }, 'seconds must be 1..60'],
    [{ width: 3840 }, 'width must be 16..1920'],
    [{ height: Number.NaN }, 'height must be 16..1080'],
  ])('rejects out-of-range TV options %j', async (options, message) => {
    await expect(capturePlayableClip(path.join(dir, 'playable.html'), path.join(dir, 'o.mp4'), options))
      .rejects.toThrow(`CLIP_INVALID_OPTION: ${message}`);
    expect(mocks.launch).not.toHaveBeenCalled();
  });

  it('fails closed on a missing playable without launching a browser', async () => {
    await expect(capturePlayableClip(path.join(dir, 'nope.html'), path.join(dir, 'o.mp4')))
      .rejects.toThrow('CLIP_CAPTURE_FAILED: playable not found');
    expect(mocks.launch).not.toHaveBeenCalled();
  });

  it('fails closed when no browser is installed', async () => {
    mocks.resolve.mockReturnValue(undefined);
    await expect(capturePlayableClip(path.join(dir, 'playable.html'), path.join(dir, 'o.mp4')))
      .rejects.toThrow('CLIP_CAPTURE_FAILED: browser unavailable');
  });

  it('reports the failing stage without leaking browser text, writes no manifest, and closes the browser', async () => {
    mocks.resolve.mockReturnValue('/browser');
    mocks.launch.mockResolvedValue({ close: mocks.close,
      newPage: vi.fn().mockRejectedValue(new Error('secret file:///home/path')) });
    const out = path.join(dir, 'o.mp4');
    const error = await capturePlayableClip(path.join(dir, 'playable.html'), out).catch(e => e as Error);
    expect(error.message).toBe('CLIP_CAPTURE_FAILED: navigation');
    expect(fs.existsSync(`${out}.json`)).toBe(false);
    expect(mocks.close).toHaveBeenCalledOnce();
  });
});
