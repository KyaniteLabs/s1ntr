import { describe, it, expect, vi } from 'vitest';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';
import { CinemaGenerator } from '../../../src/generators/cinema/CinemaGenerator.js';
import { CINEMA_STYLE_CATALOG, deriveCinemaDirection, matchCinemaStyles, getCinemaStyle } from '../../../src/generators/cinema/CinemaStyleCatalog.js';
import { CinemaValidator } from '../../../src/core/validators/CinemaValidator.js';
import { HTMLWrapper } from '../../../src/utils/htmlWrapper.js';
import { cinemaConfidence } from '../../../src/generators/registerGenerators.js';
import { LLMClient } from '../../../src/llm/LLMClient.js';
import { contrastRatio } from '../../../src/aesthetic/ColorTheoryEngine.js';

const SPARSE_VALID_CINEMA = `
// minimal valid draft
const stage = SinterCinema.create({ width: 640, height: 360, fps: 24, duration: 4, seed: 1, style: 'crt-1984', palette: ['#0c1020', '#eef4ff'] });
stage.act('a1', 0, 2, { transition: 'cut' }, (ctx, s) => {
  ctx.fillStyle = s.palette[1];
  ctx.fillRect(20, 20, 100, 100);
});
stage.act('a2', 2, 4, { transition: 'dissolve' }, (ctx, s) => {
  ctx.fillStyle = s.palette[1];
  ctx.fillRect(100, 60, 120, 80);
});
`;

const RICH_CINEMA = `
// BLUEPRINT: 3-act retro CRT telemetry title sequence
// PALETTE: ['#0c1020', '#eef4ff', '#ff4fd8', '#33e6d6']
// LAYERS: bg perspective grid | mid copper bars & starfield | fg hero + title | hud reticles & dimensions
// ACTS: boot (0-3s) -> scan (3-6.5s) -> lock (6.5-10s)
const stage = SinterCinema.create({ width: 1280, height: 720, fps: 30, duration: 10, seed: 42, style: 'crt-1984', palette: ['#0c1020', '#eef4ff', '#ff4fd8', '#33e6d6'], bpm: 112 });
stage.act('boot', 0, 3.2, { transition: 'cut' }, (ctx, s) => {
  s.cam.begin(ctx, { zoom: 1 + s.ease.outExpo(s.p) * 0.08, shake: 0.5 }, s.t);
  s.draw.bauhausGrid(s.layers.bg, { cols: 12, rows: 8, margin: 40, stroke: s.palette[3], alpha: 0.16, diagonals: true });
  s.draw.perspectiveGrid(s.layers.mid, s.t, { horizonY: 420, lines: 16, speed: 0.6, color: s.palette[2] });
  s.draw.starfield3D(s.layers.mid, s.t, { count: 160, speed: 0.5, color: s.palette[1], warp: 0.5 });
  for (let i = 0; i < 6; i++) {
    const r = 40 + i * 24;
    s.layers.fg.strokeStyle = s.rgba(s.palette[3], 0.3 + i * 0.08);
    s.layers.fg.beginPath(); s.layers.fg.arc(640, 320, r, 0, Math.PI * 2); s.layers.fg.stroke();
  }
  s.draw.swissTitle(s.layers.fg, 'SIGNAL 84', 640, 340, { size: 88, color: s.palette[1], accentColor: s.palette[2], align: 'center', progress: s.p, mode: 'telemetry' });
  s.draw.reticle(s.layers.hud, 1120, 120, 48, { rings: 3, ticks: 24, angle: s.t * 0.6, color: s.palette[3], label: 'ACT I' });
  s.cam.end(ctx);
});
stage.act('scan', 3.2, 6.6, { transition: 'slit-scan', transitionDuration: 0.45 }, (ctx, s) => {
  const g = s.layers.bg.createLinearGradient(0, 0, 0, s.height);
  g.addColorStop(0, '#0c1020'); g.addColorStop(1, '#1d1035');
  s.layers.bg.fillStyle = g; s.layers.bg.fillRect(0, 0, s.width, s.height);
  s.draw.copperBars(s.layers.mid, s.t, { count: 7, barHeight: 32, yBase: 360, spread: 140, palette: s.palette.slice(1) });
  s.draw.scanimateRibbon(s.layers.mid, 360, s.width, s.height, s.t, { strands: 9, amp: 120, colors: [s.palette[2], s.palette[3], s.palette[1]] });
  const pts = s.draw.lissajous(640, 360, 220, 140, 3, 2, s.t * 1.1, 220);
  s.draw.phosphorPath(s.layers.fg, pts, { color: s.palette[3], coreColor: '#ffffff', width: 2.5, glow: 1.0, closed: true });
  s.draw.blueprintDimension(s.layers.hud, 300, 620, 980, 620, 'TELEMETRY LOCK', { color: s.palette[1], offset: 16 });
  s.draw.reticle(s.layers.hud, 160, 120, 40, { rings: 2, ticks: 16, angle: -s.t * 0.5, color: s.palette[2], label: 'SYNC' });
});
stage.act('lock', 6.6, 10, { transition: 'iris', transitionDuration: 0.5 }, (ctx, s) => {
  s.draw.halftoneField(s.layers.bg, 0, 0, s.width, s.height, (u, v) => Math.max(0, 1 - Math.hypot(u - 0.5, v - 0.5) * 1.4), { step: 20, maxR: 6, color: s.rgba(s.palette[3], 0.22) });
  s.draw.ornamentGuilloche(s.layers.mid, 640, 360, 190, 56, 94, 8, { color: s.palette[2], width: 2, progress: s.ease.outQuart(s.p) });
  s.draw.crossHatch(s.layers.mid, 120, 120, 1040, 480, { spacing: 24, angle: 0.6, color: s.rgba(s.palette[1], 0.08) });
  s.draw.cutoutPolygon(s.layers.fg, [[260, 230], [1020, 210], [1000, 490], [280, 500]], { fill: s.palette[0], inkColor: s.palette[2], inkOffset: [-8, 6], seed: 88 });
  s.draw.swissTitle(s.layers.fg, 'S1NTR CINEMA', 640, 375, { size: 92, color: s.palette[1], accentColor: s.palette[3], align: 'center', progress: s.p, mode: 'mask-rise' });
  s.draw.swissTitle(s.layers.hud, 'ARCHIVE 1984', 640, 445, { size: 22, color: s.palette[3], accentColor: s.palette[2], align: 'center', progress: Math.min(1, s.p * 1.4), mode: 'telemetry' });
});
stage.score({ bpm: 112, rootMidi: 45, scale: [0,2,3,5,7,10], progression: [0,5,3,4], voices: [{ type: 'kick', pattern: [1,0,0,0], gain: 0.4 }, { type: 'bass', pattern: [1,0,1,1,0,1,1,0], gain: 0.32 }, { type: 'pad', gain: 0.2 }] });
`;

function fakeClient(replies: string[]): LLMClient {
  let idx = 0;
  const client = new LLMClient({ model: 'qwen2.5-coder-7b', baseUrl: 'http://localhost:11434/v1', maxTokens: 8192 });
  vi.spyOn(client, 'complete').mockImplementation(async () => ({
    success: true,
    text: replies[Math.min(idx++, replies.length - 1)] ?? '',
    provider: 'ollama',
    model: 'qwen2.5-coder-7b',
    endpoint: 'http://localhost:11434/v1/chat/completions',
    endpointStyle: 'openai',
    fallbackUsed: false,
  }));
  return client;
}

describe('CinemaStyleCatalog and routing', () => {
  it('exposes 12 distinct era styles and matches classic prompts accurately', () => {
    expect(CINEMA_STYLE_CATALOG).toHaveLength(12);
    expect(new Set(CINEMA_STYLE_CATALOG.map((s) => s.id)).size).toBe(12);
    expect(matchCinemaStyles('1959 Saul Bass cut paper jazz title sequence').primary.id).toBe('saul-bass-1959');
    expect(matchCinemaStyles('1968 Tektronix vector oscilloscope Lissajous film').primary.id).toBe('oscilloscope-1968');
    expect(matchCinemaStyles('late-night VHS broadcast with tracking glitch').primary.id).toBe('vhs-broadcast');
    expect(matchCinemaStyles('1991 Amiga demoscene copper bars cracktro').primary.id).toBe('demoscene-1991');
    expect(getCinemaStyle('silent-16mm-1924')?.era).toBe('1924');
    expect(getCinemaStyle('missing-style')).toBeUndefined();
  });

  it('routes pure-code video prompts to cinema while yielding to datamosh/blender/tone', () => {
    expect(cinemaConfidence('make a code-only video title sequence in Saul Bass style')).toBe(0.96);
    expect(cinemaConfidence('retro video with CRT scanlines')).toBe(0.92);
    expect(cinemaConfidence('target creative domain: cinema')).toBe(0.99);
    expect(cinemaConfidence('datamosh video glitch')).toBe(0);
    expect(cinemaConfidence('blender 3d scene')).toBe(0);
    expect(cinemaConfidence('tone.js synth pad')).toBe(0);
  });
});

describe('CinemaValidator and HTMLWrapper', () => {
  it('accepts valid multi-act deterministic cinema JS and wraps offline kits', () => {
    expect(CinemaValidator.validate(RICH_CINEMA)).toEqual({ valid: true, errors: [] });
    const html = HTMLWrapper.wrap(RICH_CINEMA, { domain: 'cinema', title: 'Signal 84' });
    expect(html).toContain('/vendor/sinter-kits/1.0.0/sinter-cinema.js');
    expect(html).toContain('/vendor/sinter-kits/1.0.0/sinter-flow.js');
    expect(html).toContain('http-equiv="Content-Security-Policy"');
    expect(HTMLWrapper.detectDomain(RICH_CINEMA)).toBe('cinema');
    expect(HTMLWrapper.detectDomain(html)).toBe('cinema');
  });

  it('rejects empty code, Math.random(), remote CDNs, fewer than 2 acts, and network calls', () => {
    expect(CinemaValidator.validate('').valid).toBe(false);
    expect(CinemaValidator.validate('const x = 1;').errors.join(' ')).toContain('SinterCinema.create');
    expect(CinemaValidator.validate(SPARSE_VALID_CINEMA.replace("stage.act('a2'", "// removed ('a2'")).errors.join(' ')).toContain('at least 2 acts');
    expect(CinemaValidator.validate(`${SPARSE_VALID_CINEMA}\nconst r = Math.random();`).errors.join(' ')).toContain('Math.random()');
    expect(CinemaValidator.validate(`${SPARSE_VALID_CINEMA}\nfetch('https://example.com');`).errors.join(' ')).toContain('network requests');
    const remoteHtml = `<!DOCTYPE html><html><head><title>Bad</title><script src="https://cdn.example.com/a.js"></script></head><body><script>${SPARSE_VALID_CINEMA}</script></body></html>`;
    expect(CinemaValidator.validate(remoteHtml).errors.join(' ')).toContain('zero-CDN');
  });
});

describe('CinemaGenerator craft-elevation and repair loops', () => {
  it('runs a craft-elevation pass when a small model returns an overly simple valid draft', async () => {
    const client = fakeClient([SPARSE_VALID_CINEMA, RICH_CINEMA]);
    const gen = new CinemaGenerator(client);
    const out = await gen.generate('1984 CRT synthwave telemetry video');
    expect(out).toBe(RICH_CINEMA.trim());
    expect(vi.mocked(client.complete).mock.calls).toHaveLength(2);
    const secondUserPrompt = vi.mocked(client.complete).mock.calls[1]![0].prompt;
    expect(secondUserPrompt).toContain('CRAFT ELEVATION NEEDED');
  });

  it('repairs an invalid first draft and throws when both attempts fail validation', async () => {
    const okRepair = fakeClient(['const broken = ;', RICH_CINEMA]);
    const repaired = await new CinemaGenerator(okRepair).generate('demoscene copper bar intro');
    expect(repaired).toBe(RICH_CINEMA.trim());

    const badBoth = fakeClient(['', 'const nope = 1;']);
    await expect(new CinemaGenerator(badBoth).generate('demoscene copper bar intro')).rejects.toThrow('CinemaGenerator: failed to produce a valid cinema script');

    const transportFail = new LLMClient({ model: 'qwen2.5-coder-7b', baseUrl: 'http://localhost:11434/v1', maxTokens: 8192 });
    vi.spyOn(transportFail, 'complete').mockResolvedValue({
      success: false,
      text: '',
      error: 'upstream 429',
      provider: 'ollama',
      model: 'qwen2.5-coder-7b',
      endpoint: 'http://localhost:11434/v1/chat/completions',
      endpointStyle: 'openai',
      fallbackUsed: false,
    });
    await expect(new CinemaGenerator(transportFail).generate('demoscene copper bar intro')).rejects.toThrow('upstream 429');
  });
});

describe('Cinema v2 dynamic direction and runtime operators', () => {
  it('derives custom non-vintage OKLCH direction with distinct palettes, polarities, optics, and scores per brief', () => {
    const daylight = deriveCinemaDirection('An architectural study of light refracting through suspended glass polyhedra in high-key gallery daylight with crystalline FM and plucked string score');
    const nocturnal = deriveCinemaDirection('Deep abyssal ocean trench currents at midnight with bioluminescent drift and sub-bass pulse');

    expect(daylight.eraMatched).toBe(false);
    expect(daylight.styleId).toBe('custom');
    expect(daylight.polarity).toBe('light');
    expect(daylight.palette).toHaveLength(5);
    expect(contrastRatio(daylight.palette[0]!, daylight.palette[1]!)).toBeGreaterThanOrEqual(4.5);
    expect(daylight.optics.bloom).toBeGreaterThanOrEqual(0.25);
    expect(daylight.score.voices.some((v) => v.type === 'fm')).toBe(true);
    expect(daylight.score.voices.some((v) => v.type === 'pluck')).toBe(true);

    expect(nocturnal.eraMatched).toBe(false);
    expect(nocturnal.polarity).toBe('dark');
    expect(nocturnal.palette[0]).not.toBe(daylight.palette[0]);
    expect(nocturnal.optics.vignette).toBeGreaterThan(daylight.optics.vignette);
  });

  it('loads sinter-cinema v1.1.0, sinter-flow, and sinter-look deterministically without Math.random()', () => {
    const cinemaSrc = readFileSync('vendor/sinter-kits/1.0.0/sinter-cinema.js', 'utf8');
    const flowSrc = readFileSync('vendor/sinter-kits/1.0.0/sinter-flow.js', 'utf8');
    const lookSrc = readFileSync('vendor/sinter-kits/1.0.0/sinter-look.js', 'utf8');

    expect(flowSrc).not.toContain('Math.random()');
    expect(lookSrc).not.toContain('Math.random()');

    const ctx = vm.createContext({ Math, Float32Array, Uint8Array, ArrayBuffer, DataView, btoa: (s: string) => Buffer.from(s, 'binary').toString('base64') });
    vm.runInContext(cinemaSrc, ctx);
    vm.runInContext(flowSrc, ctx);
    const sc = (ctx as { SinterCinema: {
      VERSION: string;
      euclid: (n: number, k: number, r?: number) => number[];
      palette: { oklch: (l: number, c: number, h: number) => string; ramp: (a: string, b: string, n: number) => string[]; contrast: (a: string, b: string) => number };
      draw: { project3D: (pts: number[][], cfg: Record<string, number>) => Array<{ x: number; y: number; z: number; scale: number }> };
      renderWavBase64: (spec: Record<string, unknown>, dur: number, sr: number, seed: number) => string;
    } }).SinterCinema;

    expect(sc.VERSION).toBe('1.1.0');
    expect(sc.euclid(8, 3, 0)).toHaveLength(8);
    expect(sc.euclid(8, 3, 0).reduce((a, b) => a + b, 0)).toBe(3);
    expect(sc.palette.oklch(0.65, 0.14, 240)).toMatch(/^#[0-9a-f]{6}$/);
    expect(sc.palette.ramp('#102030', '#f0e0d0', 5)).toHaveLength(5);
    expect(sc.palette.contrast('#000000', '#ffffff')).toBe(21);
    const proj = sc.draw.project3D([[0, 0, 0], [1, 0, 0]], { cx: 640, cy: 360, fov: 600, dist: 4, scale: 1 });
    expect(proj[0]!.x).toBe(640);
    expect(proj[1]!.x).toBeGreaterThan(640);

    const wavA = sc.renderWavBase64({
      bpm: 100, rootMidi: 48, scale: [0, 2, 4, 6, 7, 9, 11], progression: [0, 3], arcSwell: 0.3,
      voices: [
        { type: 'warm-pad', gain: 0.2 },
        { type: 'fm', euclid: [8, 3, 0], modRatio: 2, modIndex: 2.1, gain: 0.22 },
        { type: 'pluck', euclid: [12, 5, 1], decay: 0.8, gain: 0.2 },
        { type: 'bell', euclid: [16, 2, 0], gain: 0.14 },
        { type: 'sub', euclid: [8, 2, 0], gain: 0.18 },
      ],
    }, 1, 8000, 42);
    const wavB = sc.renderWavBase64({
      bpm: 100, rootMidi: 48, scale: [0, 2, 4, 6, 7, 9, 11], progression: [0, 3], arcSwell: 0.3,
      voices: [
        { type: 'warm-pad', gain: 0.2 },
        { type: 'fm', euclid: [8, 3, 0], modRatio: 2, modIndex: 2.1, gain: 0.22 },
        { type: 'pluck', euclid: [12, 5, 1], decay: 0.8, gain: 0.2 },
        { type: 'bell', euclid: [16, 2, 0], gain: 0.14 },
        { type: 'sub', euclid: [8, 2, 0], gain: 0.18 },
      ],
    }, 1, 8000, 42);
    expect(wavA).toBe(wavB);
    expect(Buffer.from(wavA, 'base64').subarray(0, 4).toString('ascii')).toBe('RIFF');
  });
});
