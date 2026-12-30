import { describe, it, expect, vi } from 'vitest';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { CanvasRecorder } from '../../src/render/CanvasRecorder.js';
import { Domain } from '../../src/types/domains.js';
import { ExportError } from '../../src/errors/ExportError.js';
import { VideoExporter } from '../../src/export/VideoExporter.js';
import { Logger } from '../../src/utils/Logger.js';
import { resolveChromiumExecutablePath } from '../../src/utils/browserAssetFallbacks.js';

const execFileAsync = promisify(execFile);

const CINEMA_FIXTURE = `
const stage = SinterCinema.create({
  width: 320,
  height: 180,
  fps: 6,
  duration: 2,
  seed: 42,
  style: 'saul-bass-1959',
  palette: ['#f2e4c9', '#191614', '#d9482b', '#e6a82e'],
  bpm: 120,
});
stage.act('open', 0, 1.0, { transition: 'cut' }, (ctx, s) => {
  s.draw.bauhausGrid(s.layers.bg, { cols: 8, rows: 4, margin: 12, stroke: s.palette[1], alpha: 0.2 });
  s.draw.cutoutPolygon(s.layers.mid, [[20, 20], [180, 30], [160, 140], [30, 150]], { fill: s.palette[2], inkColor: s.palette[1], seed: 7 });
  s.draw.swissTitle(s.layers.fg, 'ACT ONE', 160, 100, { size: 32, color: s.palette[1], accentColor: s.palette[2], align: 'center', progress: s.p, mode: 'mask-rise' });
});
stage.act('close', 1.0, 2.0, { transition: 'wipe', transitionDuration: 0.25 }, (ctx, s) => {
  s.layers.bg.fillStyle = s.palette[1];
  s.layers.bg.fillRect(0, 0, s.width, s.height);
  s.draw.ornamentGuilloche(s.layers.mid, 160, 90, 60, 18, 28, 4, { color: s.palette[3], width: 1.5, progress: s.p });
  s.draw.swissTitle(s.layers.fg, 'ACT TWO', 160, 100, { size: 32, color: s.palette[0], accentColor: s.palette[3], align: 'center', progress: s.p, mode: 'split-stagger' });
});
stage.score({
  bpm: 120,
  rootMidi: 48,
  scale: [0, 2, 4, 7, 9],
  progression: [0, 3],
  voices: [
    { type: 'kick', pattern: [1, 0, 0, 0], gain: 0.35 },
    { type: 'pad', gain: 0.2 },
  ],
});
`;

describe('CanvasRecorder deterministic cinema capture + procedural audio mux', () => {
  it('renders a multi-act SinterCinema piece to MP4 with h264 video, aac audio, and distinct act frames', async () => {
    const chromiumPath = resolveChromiumExecutablePath();
    if (!chromiumPath) {
      throw new Error('Chromium executable required for CanvasRecorder cinema render test');
    }
    const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'sinter-cinema-test-'));
    const outMp4 = path.join(tmpDir, 'cinema.mp4');
    try {
      const recorder = new CanvasRecorder({ fps: 6, duration: 2, width: 320, height: 180, timeoutMs: 90_000 });
      await recorder.record(CINEMA_FIXTURE, Domain.CINEMA, outMp4);

      const { stdout } = await execFileAsync('ffprobe', [
        '-v', 'error',
        '-show_entries', 'stream=codec_type,codec_name,width,height:format=duration',
        '-of', 'json',
        outMp4,
      ]);
      const probe = JSON.parse(stdout) as {
        streams: Array<{ codec_type: string; codec_name: string; width?: number; height?: number }>;
        format: { duration: string };
      };
      const videoStream = probe.streams.find((s) => s.codec_type === 'video');
      const audioStream = probe.streams.find((s) => s.codec_type === 'audio');
      expect(videoStream?.codec_name).toBe('h264');
      expect(videoStream?.width).toBe(320);
      expect(videoStream?.height).toBe(180);
      expect(audioStream?.codec_name).toBe('aac');
      expect(Number(probe.format.duration)).toBeGreaterThanOrEqual(1.8);

      const frameA = path.join(tmpDir, 'act1.raw');
      const frameB = path.join(tmpDir, 'act2.raw');
      await execFileAsync('ffmpeg', ['-nostdin', '-y', '-ss', '0.4', '-i', outMp4, '-frames:v', '1', '-f', 'rawvideo', '-pix_fmt', 'rgb24', frameA]);
      await execFileAsync('ffmpeg', ['-nostdin', '-y', '-ss', '1.6', '-i', outMp4, '-frames:v', '1', '-f', 'rawvideo', '-pix_fmt', 'rgb24', frameB]);
      const bufA = await fs.readFile(frameA);
      const bufB = await fs.readFile(frameB);
      expect(bufA.length).toBe(320 * 180 * 3);
      expect(bufB.length).toBe(320 * 180 * 3);
      let diffBytes = 0;
      for (let i = 0; i < bufA.length; i += 3) {
        if (Math.abs(bufA[i]! - bufB[i]!) + Math.abs(bufA[i + 1]! - bufB[i + 1]!) + Math.abs(bufA[i + 2]! - bufB[i + 2]!) > 30) {
          diffBytes++;
        }
      }
      expect(diffBytes / (320 * 180)).toBeGreaterThan(0.2);
    } finally {
      await fs.rm(tmpDir, { recursive: true, force: true });
    }
  }, 120_000);

  it('W2-D2/W2-D3/W2-D4: suppresses autoStart persist drift, cancels pre-seek RAF, and falls back to silent video on invalid RIFF payload', async () => {
    const chromiumPath = resolveChromiumExecutablePath();
    if (!chromiumPath) {
      throw new Error('Chromium executable required for CanvasRecorder cinema render test');
    }
    const sketch = `
let actCalls = 0;
let preStepFired = false;
let preSeekRafId = 0;
const stage = SinterCinema.create({
  width: 160,
  height: 90,
  fps: 6,
  duration: 1,
  seed: 7,
  style: 'oscilloscope-1968',
  autoStart: true,
});
stage.act('glow', 0, 1, (ctx, s) => {
  actCalls++;
  if (preStepFired) throw new Error('PRE_SEEK_RAF_FIRED');
  if (s.frame === 0 && actCalls !== 1) throw new Error('AUTOSTART_PRE_STEP_CALLS=' + actCalls);
  s.layers.fg.fillStyle = '#38ff9c';
  s.layers.fg.fillRect(20 + s.p * 80, 30, 30, 30);
});
const origClock = window.__sinterVirtualClock;
if (origClock) {
  const origSeek = origClock.seek.bind(origClock);
  let armed = false;
  origClock.seek = function (ms) {
    if (!armed) {
      armed = true;
      preSeekRafId = requestAnimationFrame(() => { preStepFired = true; });
    }
    return origSeek(ms);
  };
}
const origStep = window.__sinterStep;
window.__sinterStep = function (t, f, fps) {
  if (preSeekRafId) cancelAnimationFrame(preSeekRafId);
  return origStep(t, f, fps);
};
window.__sinterRenderWav = () => btoa('RIFF' + '0'.repeat(60));
`;
    const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'sinter-cinema-w2-'));
    const outMp4 = path.join(tmpDir, 'silent-fallback.mp4');
    try {
      const recorder = new CanvasRecorder({ fps: 6, duration: 1, width: 160, height: 90, timeoutMs: 90_000 });
      await recorder.record(sketch, Domain.CINEMA, outMp4);
      const { stdout } = await execFileAsync('ffprobe', [
        '-v', 'error',
        '-show_entries', 'stream=codec_type,codec_name:format=duration',
        '-of', 'json',
        outMp4,
      ]);
      const probe = JSON.parse(stdout) as { streams: Array<{ codec_type: string; codec_name: string }>; format: { duration: string } };
      expect(probe.streams.find((s) => s.codec_type === 'video')?.codec_name).toBe('h264');
      expect(probe.streams.find((s) => s.codec_type === 'audio')).toBeUndefined();
      expect(Number(probe.format.duration)).toBeGreaterThanOrEqual(0.8);
    } finally {
      await fs.rm(tmpDir, { recursive: true, force: true });
    }
  }, 120_000);

  it('W3-D4: preserves CSS1Compat and JS "<head>" string literals on pre-wrapped <HEAD> cinema HTML in Chromium', async () => {
    const chromiumPath = resolveChromiumExecutablePath();
    if (!chromiumPath) {
      throw new Error('Chromium executable required for CanvasRecorder cinema render test');
    }
    const html = `<!DOCTYPE html><html><HEAD><meta charset="utf-8"></HEAD><body><canvas id="c" width="160" height="90"></canvas><script>
window.__tag = "<head>";
window.__compat = document.compatMode;
if (window.__compat !== 'CSS1Compat') throw new Error('QUIRKS_MODE=' + window.__compat);
if (window.__tag !== '<head>') throw new Error('TAG_CORRUPTED=' + window.__tag);
const ctx = document.getElementById('c').getContext('2d');
window.__sinterStep = function(t) { ctx.fillStyle = t > 0.2 ? '#22cc88' : '#112233'; ctx.fillRect(0, 0, 160, 90); return true; };
</script></body></html>`;
    const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'sinter-cinema-w3-head-'));
    const outMp4 = path.join(tmpDir, 'head-compat.mp4');
    try {
      const recorder = new CanvasRecorder({ fps: 6, duration: 0.5, width: 160, height: 90, timeoutMs: 90_000 });
      await recorder.record(html, Domain.CINEMA, outMp4);
      const st = await fs.stat(outMp4);
      expect(st.size).toBeGreaterThan(1000);
    } finally {
      await fs.rm(tmpDir, { recursive: true, force: true });
    }
  }, 120_000);

  it('Comorbidity #4: rethrows ExportError deadline failure in addAudio without silent fallback or extra probe', async () => {
    const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'sinter-cinema-w3-deadline-'));
    const outMp4 = path.join(tmpDir, 'deadline.mp4');
    const wav = Buffer.alloc(46);
    wav.write('RIFF', 0, 'ascii'); wav.writeUInt32LE(38, 4); wav.write('WAVE', 8, 'ascii');
    wav.write('fmt ', 12, 'ascii'); wav.writeUInt32LE(16, 16); wav.writeUInt16LE(1, 20);
    wav.writeUInt16LE(1, 22); wav.writeUInt32LE(8000, 24); wav.writeUInt32LE(16000, 28);
    wav.writeUInt16LE(2, 32); wav.writeUInt16LE(16, 34); wav.write('data', 36, 'ascii');
    wav.writeUInt32LE(2, 40);
    const wavB64 = wav.toString('base64');
    const html = `<!DOCTYPE html><html><head></head><body><canvas width="160" height="90"></canvas><script>
window.__sinterStep = () => true;
window.__sinterRenderWav = () => ${JSON.stringify(wavB64)};
</script></body></html>`;
    const framesSpy = vi.spyOn(VideoExporter.prototype, 'framesToVideo').mockImplementation(async (_dir, out) => { await fs.writeFile(out, Buffer.alloc(16)); });
    const addAudioSpy = vi.spyOn(VideoExporter.prototype, 'addAudio').mockRejectedValue(new ExportError('FFmpeg killed (SIGKILL) after exceeding its 5 ms budget', { format: 'video' }));
    const probeSpy = vi.spyOn(VideoExporter.prototype, 'probe').mockResolvedValue({ width: 160, height: 90, durationSec: 0.5 });
    const warnSpy = vi.spyOn(Logger, 'warn').mockImplementation(() => {});
    try {
      const recorder = new CanvasRecorder({ fps: 6, duration: 0.5, width: 160, height: 90, timeoutMs: 90_000 });
      await expect(recorder.record(html, Domain.CINEMA, outMp4)).rejects.toThrow(/SIGKILL|exceeding its/);
      expect(probeSpy.mock.calls.map(([p]) => path.basename(String(p)))).toEqual(['video_silent.mp4']);
      expect(warnSpy.mock.calls.some((c) => String(c[1] ?? '').includes('exporting silent video instead'))).toBe(false);
    } finally {
      framesSpy.mockRestore();
      addAudioSpy.mockRestore();
      probeSpy.mockRestore();
      warnSpy.mockRestore();
      await fs.rm(tmpDir, { recursive: true, force: true });
    }
  }, 120_000);

  it('W4-D7/W4-D9/Comorbidity #3/Blind Spot #2: preserves CSS1Compat/CSP with </head> attr and pads 45-byte & 0.15s WAVs without truncating video', async () => {
    const chromiumPath = resolveChromiumExecutablePath();
    if (!chromiumPath) {
      throw new Error('Chromium executable required for CanvasRecorder cinema render test');
    }
    const wav45 = Buffer.alloc(45);
    wav45.write('RIFF', 0, 'ascii'); wav45.writeUInt32LE(37, 4); wav45.write('WAVE', 8, 'ascii');
    wav45.write('fmt ', 12, 'ascii'); wav45.writeUInt32LE(16, 16); wav45.writeUInt16LE(1, 20);
    wav45.writeUInt16LE(1, 22); wav45.writeUInt32LE(8000, 24); wav45.writeUInt32LE(8000, 28);
    wav45.writeUInt16LE(1, 32); wav45.writeUInt16LE(8, 34); wav45.write('data', 36, 'ascii');
    wav45.writeUInt32LE(1, 40); wav45[44] = 128;

    const samples = 1200; // 0.15s @ 8kHz mono 16-bit
    const wavShort = Buffer.alloc(44 + samples * 2);
    wavShort.write('RIFF', 0, 'ascii'); wavShort.writeUInt32LE(36 + samples * 2, 4); wavShort.write('WAVE', 8, 'ascii');
    wavShort.write('fmt ', 12, 'ascii'); wavShort.writeUInt32LE(16, 16); wavShort.writeUInt16LE(1, 20);
    wavShort.writeUInt16LE(1, 22); wavShort.writeUInt32LE(8000, 24); wavShort.writeUInt32LE(16000, 28);
    wavShort.writeUInt16LE(2, 32); wavShort.writeUInt16LE(16, 34); wavShort.write('data', 36, 'ascii');
    wavShort.writeUInt32LE(samples * 2, 40);

    const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'sinter-cinema-w4-'));
    try {
      const out45 = path.join(tmpDir, 'wav45.mp4');
      const html45 = `<!DOCTYPE html><html><head><meta name="x" content="</head>"><title>W4</title></head><body><canvas id="c" width="160" height="90"></canvas><script>
const s = "<head>";
if (document.compatMode !== 'CSS1Compat') throw new Error('QUIRKS=' + document.compatMode);
if (document.querySelectorAll('meta[http-equiv="Content-Security-Policy"]').length !== 1) throw new Error('CSP_COUNT');
if (s !== '<head>') throw new Error('STR_CORRUPTED');
const ctx = document.getElementById('c').getContext('2d');
window.__sinterStep = function(t) { ctx.fillStyle = t > 0.2 ? '#33aaee' : '#112244'; ctx.fillRect(0, 0, 160, 90); return true; };
window.__sinterRenderWav = () => ${JSON.stringify(wav45.toString('base64'))};
</script></body></html>`;
      await new CanvasRecorder({ fps: 10, duration: 0.6, width: 160, height: 90, timeoutMs: 90_000 }).record(html45, Domain.CINEMA, out45);
      const probe45 = JSON.parse((await execFileAsync('ffprobe', ['-v', 'error', '-show_entries', 'stream=codec_type,codec_name,width,height:format=duration', '-of', 'json', out45])).stdout) as { streams: Array<{ codec_type: string; codec_name: string; width?: number; height?: number }>; format: { duration: string } };
      expect(probe45.streams.find((st) => st.codec_type === 'video')?.codec_name).toBe('h264');
      expect(probe45.streams.find((st) => st.codec_type === 'audio')?.codec_name).toBe('aac');
      expect(Number(probe45.format.duration)).toBeGreaterThanOrEqual(0.5);

      const outShort = path.join(tmpDir, 'wavshort.mp4');
      const freeformHtml = `<!DOCTYPE html><html><head><meta charset="utf-8"></head><body><canvas id="c" width="160" height="90"></canvas><script>
if (!window.__sinterVirtualClock || typeof window.__sinterVirtualClock.seek !== 'function') throw new Error('MISSING_VCLOCK');
const ctx = document.getElementById('c').getContext('2d');
window.__sinterStep = function(t) { ctx.fillStyle = t > 0.3 ? '#ee6633' : '#224466'; ctx.fillRect(0, 0, 160, 90); return true; };
window.__sinterRenderWav = () => ${JSON.stringify(wavShort.toString('base64'))};
</script></body></html>`;
      await new CanvasRecorder({ fps: 10, duration: 0.8, width: 160, height: 90, timeoutMs: 90_000 }).record(freeformHtml, Domain.FREEFORM, outShort);
      const probeShort = JSON.parse((await execFileAsync('ffprobe', ['-v', 'error', '-show_entries', 'stream=codec_type,codec_name:format=duration', '-of', 'json', outShort])).stdout) as { streams: Array<{ codec_type: string; codec_name: string }>; format: { duration: string } };
      expect(probeShort.streams.find((st) => st.codec_type === 'video')?.codec_name).toBe('h264');
      expect(probeShort.streams.find((st) => st.codec_type === 'audio')?.codec_name).toBe('aac');
      expect(Number(probeShort.format.duration)).toBeGreaterThanOrEqual(0.7);
    } finally {
      await fs.rm(tmpDir, { recursive: true, force: true });
    }
  }, 120_000);
});
