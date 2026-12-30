import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import fs from 'fs/promises';
import path from 'path';
import os from 'os';

// ── Hoisted mocks ──────────────────────────────────────────────────
const mockCreateRenderJob = vi.hoisted(() => vi.fn((config) => ({ ...config, id: 'test-job-id' })));
// executeRenderJob(job, projectDir, outputPath, onProgress?, abortSignal?) → Promise<void>
const mockExecuteRenderJob = vi.hoisted(() => vi.fn(async () => undefined));

let shouldThrowOnImport = false;

vi.mock('@hyperframes/producer', () => {
  if (shouldThrowOnImport) {
    throw new Error('Cannot find module @hyperframes/producer');
  }
  return {
    createRenderJob: mockCreateRenderJob,
    executeRenderJob: mockExecuteRenderJob,
  };
});

// ── System under test ──────────────────────────────────────────────
import { HyperFramesRenderer } from '../../../src/render/HyperFramesRenderer.js';

describe('HyperFramesRenderer', () => {
  let renderer: HyperFramesRenderer;
  let probed: { width: number; height: number; duration: number };
  let tempDir: string;

  beforeEach(async () => {
    shouldThrowOnImport = false;
    mockCreateRenderJob.mockClear();
    mockExecuteRenderJob.mockClear();
    mockCreateRenderJob.mockImplementation((config) => ({ ...config, id: 'test-job-id' }));
    // A real producer writes the file; the renderer now refuses success without one (Sol L3-11).
    mockExecuteRenderJob.mockImplementation((async (_job: unknown, _dir: string, out: string) => { await fs.writeFile(out, 'mp4-bytes'); }) as never);
    tempDir = await fs.mkdtemp(path.join(os.tmpdir(), 'hfr-test-'));
    probed = { width: 1280, height: 720, duration: 7 };
    renderer = new HyperFramesRenderer({ tempDir, probeMedia: async () => probed });
  });

  afterEach(async () => {
    await fs.rm(tempDir, { recursive: true, force: true }).catch(() => {});
  });

  it('returns VideoRenderResult with correct outputPath, measured duration and dimensions on success', async () => {
    const outputPath = path.join(tempDir, 'out.mp4');

    const result = await renderer.render('<html><body>scene</body></html>', outputPath, {
      fps: 60,
      width: 1280,
      height: 720,
      duration: 7,
    });

    expect(result.outputPath).toBe(outputPath);
    expect(result.duration).toBe(7);
    expect(result.width).toBe(1280);
    expect(result.height).toBe(720);
    expect(result.format).toBe('mp4');
  });

  it('L3-11: a producer that resolves without writing a file is a failure, not a success', async () => {
    mockExecuteRenderJob.mockImplementation((async () => undefined) as never);
    const outputPath = path.join(tempDir, 'existing.mp4');
    await fs.writeFile(outputPath, 'earlier export');
    await expect(renderer.render('<html></html>', outputPath)).rejects.toThrow('wrote no output');
    expect(await fs.readFile(outputPath, 'utf8')).toBe('earlier export');
    expect(await fs.readdir(tempDir)).toEqual(['existing.mp4']);
  });

  it('L3-11: returned metadata is what the file is, not what the caller asked for', async () => {
    probed = { width: 1080, height: 1920, duration: 4.5 };
    const result = await renderer.render('<html></html>', path.join(tempDir, 'out.mp4'), { width: 1920, height: 1080, duration: 99 });
    expect(result).toMatchObject({ width: 1080, height: 1920, duration: 4.5 });
  });

  it('preserves the previous export when probing fails', async () => {
    const bad = new HyperFramesRenderer({ tempDir, probeMedia: async () => { throw new Error('not readable video'); } });
    const output = path.join(tempDir, 'out.mp4');
    await fs.writeFile(output, 'earlier export');
    await expect(bad.render('<html></html>', output)).rejects.toThrow('not readable video');
    expect(await fs.readFile(output, 'utf8')).toBe('earlier export');
  });

  it('charges probing to the same render budget and preserves the previous export', async () => {
    const output = path.join(tempDir, 'existing.mp4');
    await fs.writeFile(output, 'earlier export');
    let probeSignal: AbortSignal | undefined;
    const hanging = new HyperFramesRenderer({ tempDir, probeMedia: async (_file, signal) => {
      probeSignal = signal;
      return new Promise<never>(() => {});
    } });
    await expect(hanging.render('<html></html>', output, { timeoutMs: 400 }))
      .rejects.toThrow(/hyperframes render exceeded its 400 ms budget/);
    expect(probeSignal?.aborted).toBe(true);
    expect(await fs.readFile(output, 'utf8')).toBe('earlier export');
    expect(await fs.readdir(tempDir)).toEqual(['existing.mp4']);
  });

  it('aborts only the current producer on timeout', async () => {
    let signalSeen: AbortSignal | undefined;
    mockExecuteRenderJob.mockImplementation((async (_job, _dir, _path, _progress, signal) => {
      signalSeen = signal;
      await new Promise<void>(resolve => signal.addEventListener('abort', () => resolve(), { once: true }));
    }) as never);
    await expect(renderer.render('<html></html>', path.join(tempDir, 'out.mp4'), { timeoutMs: 400 }))
      .rejects.toThrow(/hyperframes render exceeded its 400 ms budget/);
    expect(signalSeen?.aborted).toBe(true);
    expect(await fs.readdir(tempDir)).toEqual([]);
  });

  it('throws with install instructions when @hyperframes/producer is missing', async () => {
    shouldThrowOnImport = true;
    vi.resetModules();

    vi.doMock('@hyperframes/producer', () => {
      throw new Error('Cannot find module @hyperframes/producer');
    });

    const { HyperFramesRenderer: FreshRenderer } = await import(
      '../../../src/render/HyperFramesRenderer.js'
    );
    const freshRenderer = new FreshRenderer({ tempDir });
    const outputPath = path.join(tempDir, 'out.mp4');

    await expect(freshRenderer.render('<html></html>', outputPath)).rejects.toThrow(
      'Install with: pnpm add @hyperframes/producer'
    );

    // Restore for remaining tests
    vi.resetModules();
    vi.doMock('@hyperframes/producer', () => ({
      createRenderJob: mockCreateRenderJob,
      executeRenderJob: mockExecuteRenderJob,
    }));
    await import('../../../src/render/HyperFramesRenderer.js');
  });

  it('writeComposition creates an HTML file in a temp dir', async () => {
    const html = '<html><body><h1>Hello</h1></body></html>';
    const compDir = await renderer.writeComposition(html);

    const indexFile = path.join(compDir, 'index.html');
    const contents = await fs.readFile(indexFile, 'utf-8');
    expect(contents).toBe(html);

    // Cleanup
    await fs.rm(compDir, { recursive: true, force: true });
  });

  it('cleanup removes the temp dir', async () => {
    const html = '<html></html>';
    const compDir = await renderer.writeComposition(html);

    await fs.access(compDir); // dir exists
    await renderer.cleanup(compDir);

    await expect(fs.access(compDir)).rejects.toThrow();
  });

  it('injects asset elements into HTML when opts.assets are provided', async () => {
    const outputPath = path.join(tempDir, 'out.mp4');

    // executeRenderJob(job, projectDir, outputPath) — capture HTML from projectDir arg
    let capturedHtml = '';
    mockExecuteRenderJob.mockImplementation(async (_job, projectDir: string, out: string) => {
      const indexPath = path.join(projectDir, 'index.html');
      capturedHtml = await fs.readFile(indexPath, 'utf-8');
      await fs.writeFile(out, 'mp4-bytes');
      return undefined;
    });

    const clipPath = path.join(tempDir, 'clips/intro.mp4');
    const imagePath = path.join(tempDir, 'images/logo.png');
    const audioPath = path.join(tempDir, 'audio/bgm.wav');
    const assets = [
      { path: clipPath, type: 'video' as const, startAt: 0, duration: 5 },
      { path: imagePath, type: 'image' as const, startAt: 2, duration: 3 },
      { path: audioPath, type: 'audio' as const, startAt: 0, duration: 10 },
    ];

    await renderer.render('<html><body>scene</body></html>', outputPath, { assets, duration: 3 });

    // Video element with data attributes — paths converted to file:// URLs
    expect(capturedHtml).toContain(`<video src="file://${clipPath}"`);
    expect(capturedHtml).toContain('data-start="0"');
    expect(capturedHtml).toContain('data-duration="5"');
    expect(capturedHtml).toContain('data-track-index="0"');

    // Image element
    expect(capturedHtml).toContain(`<img src="file://${imagePath}"`);
    expect(capturedHtml).toContain('data-track-index="1"');

    // Audio element
    expect(capturedHtml).toContain(`<audio src="file://${audioPath}"`);
    expect(capturedHtml).toContain('data-track-index="2"');

    // Injection container
    expect(capturedHtml).toContain('id="sinter-injected-assets"');

    // Paths outside cwd and tmpdir are rejected
    await expect(
      renderer.render('<html><body>scene</body></html>', outputPath, {
        assets: [{ path: '/etc/passwd', type: 'image' as const, startAt: 0, duration: 1 }],
        duration: 1,
      })
    ).rejects.toThrow(/escapes allowed directory|PathSanitizationError/i);
  });

  it('passes fps, quality and format to createRenderJob; calls executeRenderJob with (job, projectDir, outputPath)', async () => {
    const outputPath = path.join(tempDir, 'out.mp4');

    await renderer.render('<html></html>', outputPath);

    const callConfig = mockCreateRenderJob.mock.calls[0][0] as {
      fps: number;
      quality: string;
      format: string;
    };
    expect(callConfig.fps).toBe(30);
    expect(callConfig.quality).toBe('standard');
    expect(callConfig.format).toBe('mp4');
    // outputResolution is intentionally absent — engine reads dimensions from the HTML
    expect('outputResolution' in callConfig).toBe(false);

    // executeRenderJob called with (job, projectDir: string, outputPath: string)
    expect(mockExecuteRenderJob).toHaveBeenCalledOnce();
    const [_job, projectDir, calledOutputPath] = mockExecuteRenderJob.mock.calls[0] as [unknown, string, string];
    expect(typeof projectDir).toBe('string');
    expect(path.dirname(path.dirname(calledOutputPath))).toBe(tempDir);
    expect(path.basename(calledOutputPath)).toBe(path.basename(outputPath));
    expect(await fs.readFile(outputPath, 'utf8')).toBe('mp4-bytes');
    await expect(fs.access(calledOutputPath)).rejects.toThrow();
  });

  it('passes format derived from output extension to createRenderJob', async () => {
    const outputPath = path.join(tempDir, 'out.webm');
    await renderer.render('<html></html>', outputPath);

    const callConfig = mockCreateRenderJob.mock.calls[0][0] as { format: string };
    expect(callConfig.format).toBe('webm');
  });

  it('wires resolved Chromium chromePath into producerConfig when producer has none', async () => {
    vi.resetModules();
    const createJob = vi.fn((config) => ({ ...config, id: 'chrome-job' }));
    const executeJob = vi.fn(async (_job: unknown, _dir: string, out: string) => { await fs.writeFile(out, 'mp4'); });
    const resolveConfigMock = vi.fn(() => ({ browserGpuMode: 'auto', chromePath: undefined }));
    vi.doMock('@hyperframes/producer', () => ({
      createRenderJob: createJob,
      executeRenderJob: executeJob,
      resolveConfig: resolveConfigMock,
    }));

    const { HyperFramesRenderer: FreshRenderer } = await import('../../../src/render/HyperFramesRenderer.js');
    const resolveChrome = vi.fn(() => '/opt/test/chromium');
    const configured = new FreshRenderer({ tempDir, probeMedia: async () => probed, resolveChromePath: resolveChrome });
    await configured.render('<html></html>', path.join(tempDir, 'out.mp4'));

    expect(resolveChrome).toHaveBeenCalledOnce();
    expect(createJob).toHaveBeenCalledWith(expect.objectContaining({
      producerConfig: { browserGpuMode: 'auto', chromePath: '/opt/test/chromium' },
    }));

    vi.resetModules();
    vi.doMock('@hyperframes/producer', () => ({
      createRenderJob: mockCreateRenderJob,
      executeRenderJob: mockExecuteRenderJob,
    }));
    await import('../../../src/render/HyperFramesRenderer.js');
  });

  it('does not override explicit producerConfig chromePath when resolveConfig already provides one', async () => {
    vi.resetModules();
    const createJob = vi.fn((config) => ({ ...config, id: 'explicit-chrome-job' }));
    const executeJob = vi.fn(async (_job: unknown, _dir: string, out: string) => { await fs.writeFile(out, 'mp4'); });
    const resolveConfigMock = vi.fn(() => ({ browserGpuMode: 'auto', chromePath: '/explicit/chrome' }));
    vi.doMock('@hyperframes/producer', () => ({
      createRenderJob: createJob,
      executeRenderJob: executeJob,
      resolveConfig: resolveConfigMock,
    }));

    const { HyperFramesRenderer: FreshRenderer } = await import('../../../src/render/HyperFramesRenderer.js');
    const resolveChrome = vi.fn(() => '/opt/test/chromium');
    const configured = new FreshRenderer({ tempDir, probeMedia: async () => probed, resolveChromePath: resolveChrome });
    await configured.render('<html></html>', path.join(tempDir, 'out.mp4'));

    expect(resolveChrome).not.toHaveBeenCalled();
    expect(createJob.mock.calls[0][0]).not.toHaveProperty('producerConfig');

    vi.resetModules();
    vi.doMock('@hyperframes/producer', () => ({
      createRenderJob: mockCreateRenderJob,
      executeRenderJob: mockExecuteRenderJob,
    }));
    await import('../../../src/render/HyperFramesRenderer.js');
  });
});
