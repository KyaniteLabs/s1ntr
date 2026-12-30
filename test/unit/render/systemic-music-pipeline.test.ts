import { describe, expect, it, vi } from 'vitest';
import { JSDOM, VirtualConsole } from 'jsdom';
import { GenericWrapper } from '../../../src/core/wrappers/GenericWrapper.js';
import { normalizeToneModuleSyntax } from '../../../src/core/wrappers/toneModuleSyntax.js';
import { ToneGenerator } from '../../../src/generators/tone/ToneGenerator.js';
import { audioFloorFailure, measureAudio } from '../../../src/render/AudioFloor.js';
import { AudioScorer } from '../../../src/render/AudioScorer.js';
import {
  encodePcmToWavBase64,
  evaluateAudioWithMultimodalJudge,
  isAudioCapableClient,
} from '../../../src/aesthetic/critics/AudioMultimodalCritic.js';

const RATE = 44_100;

function evolvingProgression(seconds = 6, amp = 0.25): Float32Array {
  const n = Math.round(RATE * seconds);
  const out = new Float32Array(n);
  const chords = [
    [220, 261.63, 329.63, 440],
    [174.61, 220, 261.63, 349.23],
    [261.63, 329.63, 392.0, 523.25],
    [196.0, 246.94, 293.66, 392.0],
  ];
  for (let i = 0; i < n; i++) {
    const t = i / RATE;
    const chord = chords[Math.floor(t / 1.5) % chords.length];
    const pulse = 0.35 + 0.65 * Math.exp(-((t * 2) % 1) * 3.5);
    let s = 0;
    for (const f of chord) s += Math.sin(2 * Math.PI * f * t);
    const hat = ((t * 4) % 1) < 0.08 ? 0.25 * Math.sin(2 * Math.PI * 1760 * t) : 0;
    out[i] = amp * (0.25 * s * pulse + hat);
  }
  return out;
}

function minimalHouseLoop120Bpm(seconds = 6): Float32Array {
  // 120 BPM kick + offbeat hat over a held Am chord (repeats every 1.0s)
  const n = Math.round(RATE * seconds);
  const out = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    const t = i / RATE;
    const beatPhase = (t * 2) % 1;
    const kick = Math.exp(-beatPhase * 18) * Math.sin(2 * Math.PI * (55 + 90 * Math.exp(-beatPhase * 25)) * t);
    const hatPhase = (t * 4) % 1;
    const hat = beatPhase > 0.45 && beatPhase < 0.58 ? 0.2 * Math.exp(-hatPhase * 25) * Math.sin(2 * Math.PI * 3200 * t) : 0;
    const pad = 0.14 * (Math.sin(2 * Math.PI * 220 * t) + Math.sin(2 * Math.PI * 261.63 * t) + Math.sin(2 * Math.PI * 329.63 * t));
    out[i] = 0.55 * kick + hat + pad;
  }
  return out;
}

function heavySubWithAudibleChords(seconds = 6): Float32Array {
  // 55 Hz sub bass + chords 14 dB lower (~0.2x amplitude) — clearly audible on phone speakers
  const n = Math.round(RATE * seconds);
  const out = new Float32Array(n);
  const chords = [
    [220, 261.63, 329.63],
    [196, 246.94, 293.66],
    [174.61, 220, 261.63],
  ];
  for (let i = 0; i < n; i++) {
    const t = i / RATE;
    const sub = 0.7 * Math.sin(2 * Math.PI * 55 * t);
    const chord = chords[Math.floor(t / 2) % chords.length];
    let mid = 0;
    for (const f of chord) mid += Math.sin(2 * Math.PI * f * t);
    out[i] = sub + 0.05 * mid;
  }
  return out;
}

function twoSecondsMusicThreeSecondsTail(): Float32Array {
  const n = Math.round(RATE * 5);
  const out = new Float32Array(n);
  const active = evolvingProgression(2, 0.35);
  out.set(active, 0);
  return out;
}

function staticDrone(seconds = 6, freq = 220): Float32Array {
  const n = Math.round(RATE * seconds);
  const out = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    const t = i / RATE;
    out[i] = 0.4 * Math.sin(2 * Math.PI * freq * t) + 0.15 * Math.sin(2 * Math.PI * freq * 2 * t);
  }
  return out;
}

function subOnlyHum(seconds = 5): Float32Array {
  const n = Math.round(RATE * seconds);
  const out = new Float32Array(n);
  for (let i = 0; i < n; i++) out[i] = 0.5 * Math.sin(2 * Math.PI * 65 * (i / RATE));
  return out;
}

function piercingWhine(seconds = 5): Float32Array {
  const n = Math.round(RATE * seconds);
  const out = new Float32Array(n);
  for (let i = 0; i < n; i++) out[i] = 0.4 * Math.sin(2 * Math.PI * 6200 * (i / RATE));
  return out;
}

function silenceGapGamer(): Float32Array {
  // 1s ping + 5.5s internal dead silence + 1s ping
  const n = Math.round(RATE * 7.5);
  const out = new Float32Array(n);
  for (let i = 0; i < Math.round(RATE * 1.0); i++) out[i] = 0.4 * Math.sin(2 * Math.PI * 440 * (i / RATE));
  for (let i = Math.round(RATE * 6.5); i < n; i++) out[i] = 0.4 * Math.sin(2 * Math.PI * 660 * (i / RATE));
  return out;
}

describe('Systemic music pipeline fixes (2026-11-25)', () => {
  describe('1. Strudel boot-status & bounded chained tempo contract', () => {
    it('does not claim Ready. in static HTML before sample banks boot', () => {
      const html = GenericWrapper.wrap('setcpm(30)\nstack(s("bd*4"), note("a2 c3 e3"))', { domain: 'strudel' });
      expect(html).toContain('<div id="sinter-strudel-status" role="status">Loading samples…</div>');
    });

    it('applies bounded chained .bpm()/.cpm() and ignores out-of-range .tempo(1)/.bpm(0.5)', async () => {
      const cps: number[] = [];
      let resolveBoot!: () => void;
      const bootGate = new Promise<void>((r) => { resolveBoot = r; });
      function Pattern(this: unknown) { /* fake */ }
      const strudel = {
        Pattern,
        initStrudel: () => bootGate,
        samples: async () => undefined,
        getAudioContext: () => ({ state: 'running' }),
        evaluate: async () => ({}),
        hush: () => undefined,
      };
      const html = GenericWrapper.wrap('stack(s("bd")).bpm(96)', { domain: 'strudel' });
      const dom = new JSDOM(html, {
        runScripts: 'dangerously',
        pretendToBeVisual: true,
        virtualConsole: new VirtualConsole(),
        beforeParse(window) {
          const pen = new Proxy({}, { get: () => () => undefined, set: () => true });
          window.HTMLCanvasElement.prototype.getContext = (() => pen) as never;
          Object.assign(window, {
            __sinterDrawScope: () => undefined,
            setcps: (v: number) => { cps.push(v); },
            strudel,
          });
        },
      });
      await new Promise((r) => setTimeout(r, 0));
      expect(dom.window.document.getElementById('sinter-strudel-status')?.textContent).toBe('Loading samples…');
      const pat = {};
      const proto = (Pattern as unknown as { prototype: Record<string, (v: number) => unknown> }).prototype;
      expect(proto.bpm.call(pat, 96)).toBe(pat);
      expect(proto.cpm.call(pat, 30)).toBe(pat);
      // Out-of-range values must NOT freeze playback
      expect(proto.tempo.call(pat, 1)).toBe(pat);
      expect(proto.bpm.call(pat, 0.5)).toBe(pat);
      expect(proto.bpm.call(pat, 999)).toBe(pat);
      expect(cps).toEqual([96 / 240, 30 / 60]);

      resolveBoot();
      await new Promise((r) => setTimeout(r, 10));
      expect(dom.window.document.getElementById('sinter-strudel-status')?.textContent).toBe('Ready.');
      dom.window.close();
    });
  });

  describe('2. Tone.js module syntax, scoped DOM-orphan proxy, and unforgeable multi-wrap guard', () => {
    it('rewrites named/default Tone imports safely while preserving @tonejs/midi and module URL imports', () => {
      const named = `import { Synth, Transport as T } from 'tone';\nimport { Midi } from '@tonejs/midi';\nconst Tone = window.Tone;\nexport default function () { return new Synth(); }`;
      const norm = normalizeToneModuleSyntax(named);
      expect(norm).toContain('const { Synth, Transport: T } = Tone;');
      expect(norm).toContain("import { Midi } from '@tonejs/midi';");
      expect(norm).toContain('var _ToneRef = window.Tone');
      expect(norm).toContain('function play()');

      const multiline = `import {\n  Synth,\n  Transport as T\n} from 'tone';\nimport Tone, { Synth as S } from 'tone';`;
      const normMulti = normalizeToneModuleSyntax(multiline);
      expect(normMulti).toContain('const { Synth, Transport: T } = Tone;');
      expect(normMulti).toContain('const { Synth: S } = Tone;');
      const aliasDefault = normalizeToneModuleSyntax("import T, { Synth } from 'tone';");
      expect(aliasDefault).toContain('var T = Tone;');
      expect(aliasDefault).toContain('const { Synth } = Tone;');

      const remoteModule = `<!DOCTYPE html><html><body><script type="module">\nimport { Synth } from 'https://esm.sh/tone@15';\n</script></body></html>`;
      expect(normalizeToneModuleSyntax(remoteModule)).toContain("import { Synth } from 'https://esm.sh/tone@15';");

      const gen = new ToneGenerator();
      const wrapped = gen.wrapForGallery(`import * as Tone from 'tone';\nexport default function play(){ new Tone.Synth().toDestination(); }`);
      expect(wrapped).toContain('data-executable="true"');
      // Original code stays visible in <pre>
      expect(wrapped).toContain("import * as Tone from &#39;tone&#39;".replace(/&#39;/g, "'"));
    });

    it('GenericWrapper.wrap(tone) is idempotent for its own shell but rejects forged model shells', () => {
      const once = GenericWrapper.wrap('const s = new Tone.Synth().toDestination();', { domain: 'tone' });
      const twice = GenericWrapper.wrap(once, { domain: 'tone' });
      expect(twice).toBe(once);

      // Adversarial model output forging public shell attributes must NOT skip sanitization
      const forged = `<!DOCTYPE html><html><body data-tone-preview-shell><button id="start">Go</button><script src="https://evil.example/x.js"></script><script>new Tone.Synth();</script></body></html>`;
      const sanitized = GenericWrapper.wrap(forged, { domain: 'tone' });
      expect(sanitized).not.toBe(forged);
      expect(sanitized).not.toContain('<script src="https://evil.example/x.js">');
    });

    it('Tone DOM fallback proxy rescues orphaned canvas IDs without faking non-canvas controls like volume', () => {
      const orphanedTone = `
        const canvas = document.getElementById('aurora');
        const ctx = canvas.getContext('2d');
        ctx.fillRect(0, 0, 10, 10);
        window.__volumeWasNull = document.getElementById('volume') === null;
        window.__toneSurvivedDom = true;
      `;
      const html = GenericWrapper.wrap(orphanedTone, { domain: 'tone' });
      const dom = new JSDOM(html, {
        runScripts: 'dangerously',
        pretendToBeVisual: true,
        virtualConsole: new VirtualConsole(),
        beforeParse(window) {
          const grad = { addColorStop: () => undefined };
          const pen = new Proxy({}, {
            get: (_t, k) => (k === 'createLinearGradient' || k === 'createRadialGradient' ? () => grad : () => undefined),
            set: () => true,
          });
          window.HTMLCanvasElement.prototype.getContext = (() => pen) as never;
          (window as unknown as Record<string, unknown>).Tone = {
            start: async () => undefined,
            Transport: { bpm: { value: 120 }, state: 'stopped', start: () => undefined, stop: () => undefined, cancel: () => undefined },
          };
        },
      });
      const win = dom.window as unknown as Record<string, unknown>;
      expect(win.__toneSurvivedDom).toBe(true);
      expect(win.__volumeWasNull).toBe(true);
      dom.window.close();
    });

    it('DOM proxy does not fake canvas for similarly named non-canvas controls', () => {
      const orphanedTone = `
        window.__cutoffWasNull = document.getElementById('cutoff') === null;
        window.__chordWasNull = document.getElementById('chord') === null;
        window.__countWasNull = document.getElementById('count') === null;
        window.__fieldsetWasNull = document.getElementById('fieldset') === null;
        window.__visualToggleWasNull = document.getElementById('visualToggle') === null;
        window.__qsCutoffWasNull = document.querySelector('#cutoff') === null;
        window.__fieldSurvived = document.getElementById('field')?.getContext('2d') !== undefined;
        window.__qsStageSurvived = document.querySelector('#stage')?.getContext('2d') !== undefined;
      `;
      const html = GenericWrapper.wrap(orphanedTone, { domain: 'tone' });
      const dom = new JSDOM(html, {
        runScripts: 'dangerously',
        pretendToBeVisual: true,
        virtualConsole: new VirtualConsole(),
        beforeParse(window) {
          const pen = new Proxy({}, { get: () => () => undefined, set: () => true });
          window.HTMLCanvasElement.prototype.getContext = (() => pen) as never;
          (window as unknown as Record<string, unknown>).Tone = {
            start: async () => undefined,
            Transport: { bpm: { value: 120 }, state: 'stopped', start: () => undefined, stop: () => undefined, cancel: () => undefined },
          };
        },
      });
      const win = dom.window as unknown as Record<string, unknown>;
      expect(win.__cutoffWasNull).toBe(true);
      expect(win.__chordWasNull).toBe(true);
      expect(win.__countWasNull).toBe(true);
      expect(win.__fieldsetWasNull).toBe(true);
      expect(win.__visualToggleWasNull).toBe(true);
      expect(win.__qsCutoffWasNull).toBe(true);
      expect(win.__fieldSurvived).toBe(true);
      expect(win.__qsStageSurvived).toBe(true);
      dom.window.close();
    });

    it('wrapToneHTML maps #paper via getElementById and querySelector to fallbackCanvas without faking #paperwork', () => {
      const fullHtml = `<!DOCTYPE html><html><head><title>Paper Tone</title></head><body><script>
        const byId = document.getElementById('paper');
        const byQs = document.querySelector('#paper');
        window.__paperIdMatched = byId !== null && byId.id === 'sinter-tone-visualizer' && byId.getContext('2d') !== undefined;
        window.__paperQsMatched = byQs !== null && byQs.id === 'sinter-tone-visualizer' && byQs.getContext('2d') !== undefined;
        window.__paperworkWasNull = document.getElementById('paperwork') === null;
        window.__qsPaperworkWasNull = document.querySelector('#paperwork') === null;
      </script></body></html>`;
      const wrapped = GenericWrapper.wrap(fullHtml, { domain: 'tone' });
      const dom = new JSDOM(wrapped, {
        runScripts: 'dangerously',
        pretendToBeVisual: true,
        virtualConsole: new VirtualConsole(),
        beforeParse(window) {
          const pen = new Proxy({}, { get: () => () => undefined, set: () => true });
          window.HTMLCanvasElement.prototype.getContext = (() => pen) as never;
          (window as unknown as Record<string, unknown>).Tone = {
            start: async () => undefined,
            Transport: { bpm: { value: 120 }, state: 'stopped', start: () => undefined, stop: () => undefined, cancel: () => undefined },
          };
        },
      });
      const win = dom.window as unknown as Record<string, unknown>;
      expect(win.__paperIdMatched).toBe(true);
      expect(win.__paperQsMatched).toBe(true);
      expect(win.__paperworkWasNull).toBe(true);
      expect(win.__qsPaperworkWasNull).toBe(true);
      dom.window.close();
    });

    it('ToneGenerator.wrapForGallery provides #paper canvas and DOM proxy for orphaned canvas lookups', () => {
      const gen = new ToneGenerator();
      const html = gen.wrapForGallery(`
        const p = document.getElementById('paper');
        const a = document.getElementById('aurora');
        window.__galleryPaperOk = p !== null && p.id === 'paper' && p.getContext('2d') !== undefined;
        window.__galleryAuroraProxied = a !== null && a.id === 'paper' && a.getContext('2d') !== undefined;
        window.__galleryVolumeNull = document.getElementById('volume') === null;
      `);
      expect(html).toContain('<canvas id="paper"');
      const dom = new JSDOM(html, {
        runScripts: 'dangerously',
        pretendToBeVisual: true,
        virtualConsole: new VirtualConsole(),
        beforeParse(window) {
          const pen = new Proxy({}, { get: () => () => undefined, set: () => true });
          window.HTMLCanvasElement.prototype.getContext = (() => pen) as never;
          (window as unknown as Record<string, unknown>).Tone = {
            start: async () => undefined,
            Transport: { bpm: { value: 120 }, state: 'stopped', start: () => undefined, stop: () => undefined, cancel: () => undefined },
          };
        },
      });
      (dom.window as unknown as Record<string, unknown>).__sinterRunTonePatch?.(
        (dom.window as unknown as Record<string, unknown>).Tone,
      );
      const win = dom.window as unknown as Record<string, unknown>;
      expect(win.__galleryPaperOk).toBe(true);
      expect(win.__galleryAuroraProxied).toBe(true);
      expect(win.__galleryVolumeNull).toBe(true);
      dom.window.close();
    });

    it('evaluatePrepressPhysics fails closed on negative, non-finite, or positive clamped counts and accepts zero/undefined', async () => {
      const { evaluatePrepressPhysics } = await import('../../../src/render/RenderRunner.js');
      const base = { width: 1024, height: 1024, activeRatio: 0.4, borderInkRatio: 0.05, pageErrors: [], consoleErrors: [], webglOk: true };
      expect(evaluatePrepressPhysics({ ...base, clampedNegativeArcCount: undefined, clampedNegativeRectCount: undefined })).toEqual({ ok: true, reasons: [] });
      expect(evaluatePrepressPhysics({ ...base, clampedNegativeArcCount: 0, clampedNegativeRectCount: 0 })).toEqual({ ok: true, reasons: [] });
      expect(evaluatePrepressPhysics({ ...base, clampedNegativeRectCount: 3 })).toEqual({ ok: false, reasons: ['negative_rect_dimension:3'] });
      expect(evaluatePrepressPhysics({ ...base, clampedNegativeRectCount: -1 })).toEqual({ ok: false, reasons: ['negative_rect_dimension:-1'] });
      expect(evaluatePrepressPhysics({ ...base, clampedNegativeRectCount: Number.NaN })).toEqual({ ok: false, reasons: ['negative_rect_dimension:NaN'] });
      expect(evaluatePrepressPhysics({ ...base, clampedNegativeRectCount: Number.POSITIVE_INFINITY })).toEqual({ ok: false, reasons: ['negative_rect_dimension:Infinity'] });
      expect(evaluatePrepressPhysics({ ...base, clampedNegativeArcCount: 2 })).toEqual({ ok: false, reasons: ['negative_arc_radius:2'] });
      expect(evaluatePrepressPhysics({ ...base, clampedNegativeArcCount: -1 })).toEqual({ ok: false, reasons: ['negative_arc_radius:-1'] });
      expect(evaluatePrepressPhysics({ ...base, clampedNegativeArcCount: Number.NaN })).toEqual({ ok: false, reasons: ['negative_arc_radius:NaN'] });
      expect(evaluatePrepressPhysics({ ...base, clampedNegativeArcCount: Number.POSITIVE_INFINITY })).toEqual({ ok: false, reasons: ['negative_arc_radius:Infinity'] });
    });
  });

  describe('3. AudioFloor & AudioScorer anti-inversion gates (zero false positives on real music)', () => {
    it('passes evolving music, 120 BPM minimal house, heavy-sub+chords, and 2s+3s tail while rejecting real traps', () => {
      const good = evolvingProgression(6, 0.25);
      const goodHotFloat32 = evolvingProgression(6, 3.5);
      const house120 = minimalHouseLoop120Bpm(6);
      const subChords = heavySubWithAudibleChords(6);
      const tail2s3s = twoSecondsMusicThreeSecondsTail();

      const drone = staticDrone(6, 220);
      const sub = subOnlyHum(5);
      const whine = piercingWhine(5);
      const gapped = silenceGapGamer();

      // Legitimate music MUST pass
      expect(audioFloorFailure(measureAudio(good, RATE))).toBeNull();
      expect(audioFloorFailure(measureAudio(goodHotFloat32, RATE))).toBeNull();
      expect(audioFloorFailure(measureAudio(house120, RATE))).toBeNull();
      expect(audioFloorFailure(measureAudio(subChords, RATE))).toBeNull();
      expect(audioFloorFailure(measureAudio(tail2s3s, RATE))).toBeNull();

      // Broken audio traps MUST fail
      expect(audioFloorFailure(measureAudio(drone, RATE))).toMatch(/^static drone/);
      expect(audioFloorFailure(measureAudio(sub, RATE))).toMatch(/^sub-only/);
      expect(audioFloorFailure(measureAudio(whine, RATE))).toMatch(/^piercing high-frequency whine/);
      expect(audioFloorFailure(measureAudio(gapped, RATE))).toMatch(/^long silence gap/);

      const scorer = new AudioScorer();
      const sGood = scorer.score(good, RATE);
      const sHot = scorer.score(goodHotFloat32, RATE);
      const sDrone = scorer.score(drone, RATE);
      const sSub = scorer.score(sub, RATE);
      expect(sGood.score).toBeGreaterThan(sDrone.score);
      expect(sGood.score).toBeGreaterThan(sSub.score);
      expect(sHot.score).toBeGreaterThan(0.5);
      expect(sDrone.score).toBeLessThanOrEqual(0.35);
    });
  });

  describe('4. AudioMultimodalCritic capability gating, short-clip rejection, and WAV encoding', () => {
    it('encodes valid mono RIFF/WAVE base64 and caps maxSeconds at 60s', () => {
      const hot = evolvingProgression(4, 4.0);
      const wav = encodePcmToWavBase64(hot, RATE, { targetSampleRate: 16_000, maxSeconds: 999 });
      expect(wav.mimeType).toBe('audio/wav');
      expect(wav.sampleRate).toBe(16_000);
      expect(wav.durationSeconds).toBeLessThanOrEqual(60);
      const raw = Buffer.from(wav.dataBase64, 'base64');
      expect(raw.subarray(0, 4).toString('ascii')).toBe('RIFF');
      expect(raw.subarray(8, 12).toString('ascii')).toBe('WAVE');
    });

    it('rejects short clips (< 2048 samples) and floor failures with zero LLM calls', async () => {
      const generate = vi.fn();
      const geminiClient = { generate, getConfig: () => ({ provider: 'google', model: 'gemini-4-neon' }) };

      const shortReport = await evaluateAudioWithMultimodalJudge(new Float32Array(500), RATE, geminiClient);
      expect(shortReport.passed).toBe(false);
      expect(shortReport.usedMultimodalAudio).toBe(false);
      expect(shortReport.floorFailure).toMatch(/too short/);

      const subReport = await evaluateAudioWithMultimodalJudge(subOnlyHum(5), RATE, geminiClient);
      expect(subReport.passed).toBe(false);
      expect(subReport.usedMultimodalAudio).toBe(false);
      expect(subReport.floorFailure).toMatch(/^sub-only/);
      expect(generate).not.toHaveBeenCalled();
    });

    it('refuses to send WAV to text-only or non-audio providers (no hallucinated ears-on scores)', async () => {
      const generate = vi.fn();
      const textOnly = { generate, getConfig: () => ({ provider: 'openai', model: 'gpt-4o-mini' }) };
      const anthropic = { generate, getConfig: () => ({ provider: 'anthropic', model: 'claude-sonnet-4' }) };

      expect(isAudioCapableClient(textOnly)).toBe(false);
      expect(isAudioCapableClient(anthropic)).toBe(false);

      const report = await evaluateAudioWithMultimodalJudge(evolvingProgression(5, 0.3), RATE, textOnly);
      expect(generate).not.toHaveBeenCalled();
      expect(report.usedMultimodalAudio).toBe(false);
    });

    it('rejects routed gemini names and fallback responses instead of reporting hallucinated ears-on scores', async () => {
      const generate = vi.fn()
        .mockResolvedValue({
          success: true,
          code: JSON.stringify({
            musicality: 0.9, groove: 0.9, harmony: 0.9, soundDesign: 0.9, phoneSurvivability: 0.9,
            overall: 0.9, defects: [], summary: ' hallucinated verdict',
          }),
          provenance: { provider: 'openai', fallbackUsed: true },
        });
      const routed = {
        generate,
        getConfig: () => ({ provider: 'openrouter', model: 'google/gemini-4-neon' }),
      };
      expect(isAudioCapableClient(routed)).toBe(false);
      const routedReport = await evaluateAudioWithMultimodalJudge(evolvingProgression(5, 0.3), RATE, routed);
      expect(generate).not.toHaveBeenCalled();
      expect(routedReport.usedMultimodalAudio).toBe(false);

      const googleClient = { generate, getConfig: () => ({ provider: 'google', model: 'gemini-4-neon' }) };
      expect(isAudioCapableClient(googleClient)).toBe(true);
      const fallbackReport = await evaluateAudioWithMultimodalJudge(evolvingProgression(5, 0.3), RATE, googleClient);
      expect(generate).toHaveBeenCalledTimes(1);
      expect(fallbackReport.usedMultimodalAudio).toBe(false);
      expect(fallbackReport.summary).toMatch(/deterministic AudioScorer fallback/);

      generate.mockClear();
      generate.mockResolvedValue({
        success: true,
        code: JSON.stringify({ overall: 0.9, summary: 'routed verdict' }),
        provenance: { provider: 'openrouter', fallbackUsed: false },
      });
      const foreignProviderReport = await evaluateAudioWithMultimodalJudge(evolvingProgression(5, 0.3), RATE, googleClient);
      expect(foreignProviderReport.usedMultimodalAudio).toBe(false);
    });

    it('sends WAV inlineData to Gemini-capable judges and rejects non-numeric overall JSON values', async () => {
      const generate = vi.fn()
        .mockResolvedValueOnce({
          success: true,
          code: JSON.stringify({
            musicality: 0.92, groove: 0.88, harmony: 0.9, soundDesign: 0.86, phoneSurvivability: 0.95,
            overall: 0.91, defects: [], summary: 'Warm evolving minor chord progression.',
          }),
        })
        .mockResolvedValueOnce({
          success: true,
          code: JSON.stringify({ overall: null, summary: 'broken payload' }),
        });

      const geminiClient = { generate, getConfig: () => ({ provider: 'google', model: 'gemini-4-neon' }) };
      expect(isAudioCapableClient(geminiClient)).toBe(true);

      const okReport = await evaluateAudioWithMultimodalJudge(evolvingProgression(5, 0.3), RATE, geminiClient, {
        brief: 'dark CRT ambient groove',
      });
      expect(generate).toHaveBeenCalledTimes(1);
      const attachments = generate.mock.calls[0][4] as Array<{ mimeType: string; dataBase64: string }>;
      expect(attachments[0].mimeType).toBe('audio/wav');
      expect(okReport.usedMultimodalAudio).toBe(true);
      expect(okReport.passed).toBe(true);
      expect(okReport.score).toBe(0.91);

      // Non-numeric overall: null must NOT coerce to 0 as a valid multimodal verdict -> falls back cleanly
      const nullReport = await evaluateAudioWithMultimodalJudge(evolvingProgression(5, 0.3), RATE, geminiClient);
      expect(nullReport.usedMultimodalAudio).toBe(false);
    });
  });
});
