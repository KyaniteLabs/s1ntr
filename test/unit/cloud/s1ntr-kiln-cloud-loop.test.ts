import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import {
  AUDIO_PREPRESS_DOMAINS as PREPRESS_AUDIO_DOMAINS,
  evaluatePrepressPhysics as evaluateSharedPrepressPhysics,
} from '../../../src/render/PrepressPhysics.js';
import {
  AUDIO_PREPRESS_DOMAINS as RUNNER_AUDIO_DOMAINS,
  evaluatePrepressPhysics as evaluateRunnerPrepressPhysics,
} from '../../../src/render/RenderRunner.js';
import {
  AUDIO_PREPRESS_DOMAINS,
  buildSeededPrompt,
  checkHtmlStructuralCompleteness,
  classifyTruncationReason,
  computeComposite,
  computeOptimalConcurrency,
  evaluatePrepressPhysics,
  extractArtifactCode,
  extractBalancedJson,
  isMainModule,
  makeBlindPair,
  parseArgs,
  parseJudgeJson,
  resolveBlindWinner,
  runBoundedPool,
  selectTurnSeats,
  stripThinkBlocks,
  updateSeedAttribution,
} from '../../../scripts/cloud/s1ntr-kiln-cloud-loop.mjs';

describe('s1ntr-kiln-cloud-loop', () => {
  it('strips reasoning tags before artifact extraction', () => {
    const raw = '<think>internal draft</think>\n```html\n<!doctype html><html><body><svg></svg></body></html>\n```';
    expect(stripThinkBlocks(raw)).not.toContain('internal draft');
    const extracted = extractArtifactCode(raw, 'svg');
    expect(extracted.kind).toBe('html');
    expect(extracted.html).toContain('<!doctype html>');
  });

  it('wraps standalone SVG markup into a 1024x1024 HTML viewport', () => {
    const raw = '<svg viewBox="0 0 100 100"><circle cx="50" cy="50" r="35"/></svg>';
    const extracted = extractArtifactCode(raw, 'svg');
    expect(extracted.kind).toBe('svg-wrapped');
    expect(extracted.html).toContain('width: 1024px');
    expect(extracted.html).toContain('<circle');
  });

  it('alternates distinct generator and judge seats so no model judges itself', () => {
    const a = { id: 'model-a', url: 'http://127.0.0.1:1/v1' };
    const b = { id: 'model-b', url: 'http://127.0.0.1:2/v1' };
    const t1 = selectTurnSeats(1, a, b);
    const t2 = selectTurnSeats(2, a, b);
    expect(t1.generator.id).toBe('model-a');
    expect(t1.judge.id).toBe('model-b');
    expect(t2.generator.id).toBe('model-b');
    expect(t2.judge.id).toBe('model-a');
    expect(() => selectTurnSeats(1, a, a)).toThrow();
  });

  it('randomizes and resolves blind X/Y pairs deterministically', () => {
    const pair = makeBlindPair('code-r1', 'code-r2', 3, 1);
    expect(['r1', 'r2']).toContain(pair.order.X);
    expect(pair.order.X).not.toBe(pair.order.Y);
    expect(resolveBlindWinner('X', pair.order)).toBe(pair.order.X);
    expect(resolveBlindWinner('Y', pair.order)).toBe(pair.order.Y);
    expect(resolveBlindWinner('TIE', pair.order)).toBe('tie');
  });

  it('validates 1024x1024 prepress physics checks accurately', () => {
    expect(
      evaluatePrepressPhysics({ width: 1024, height: 1024, activeRatio: 0.42, borderInkRatio: 0.02, pageErrors: [], webglOk: true }).ok
    ).toBe(true);
    const bad = evaluatePrepressPhysics({
      width: 1024,
      height: 1024,
      activeRatio: 0.01,
      borderInkRatio: 0.65,
      pageErrors: ['ReferenceError: boom'],
      webglOk: false,
    });
    expect(bad.ok).toBe(false);
    expect(bad.reasons).toEqual(
      expect.arrayContaining(['page_errors:1', 'webgl_context_failed', 'blank_or_sparse:0.01', 'bleed_margin_violation:0.65'])
    );
  });

  it('parses bounded DARN + KILN judge JSON and expands scalar axes (F1b)', () => {
    const parsed = parseJudgeJson(
      '<think>ok</think>{"DARN":{"D":8,"A":9,"R":12,"N":7},"KILN":{"S":8,"C":7,"V":9,"B":10},"directives":["fix rim"]}'
    );
    expect(parsed?.axes.D).toBe(8);
    expect(parsed!.axes.R).toBe(10);
    expect(parsed!.axesCoerced).toBe(false);
    expect(parsed!.composite).toBe(computeComposite(parsed!.axes));
    expect(parsed!.directives).toEqual(['fix rim']);

    const scalar = parseJudgeJson('note {"DARN":5,"KILN":6,"directives":["add rim"],"rationale":"ok"} trailing {ignored}');
    expect(scalar?.axes.S).toBe(6);
    expect(scalar!.axesCoerced).toBe(true);
    expect(scalar!.axes).toEqual({ D: 5, A: 5, R: 5, N: 5, S: 6, C: 6, V: 6, B: 6 });
    expect(extractBalancedJson('prefix {"a":{"b":1}} suffix {other}')).toBe('{"a":{"b":1}}');
  });

  it('builds seeded vs control prompts and tracks seed attribution delta', () => {
    const seeds = [
      { id: 's1', content: 'thick die-cut outline' },
      { id: 's2', content: 'high contrast palette' },
      { id: 's3', content: 'halftone texture' },
    ];
    const ctrl = buildSeededPrompt('base brief', seeds, 1, 'control', 2);
    expect(ctrl.seedIds).toEqual([]);
    expect(ctrl.prompt).toBe('base brief');

    const seeded = buildSeededPrompt('base brief', seeds, 1, 'seeded', 2);
    expect(seeded.seedIds.length).toBe(2);
    expect(seeded.prompt).toContain('[seed:');

    let ledger = updateSeedAttribution(null, [], 6.0, NaN);
    ledger = updateSeedAttribution(ledger, seeded.seedIds, 8.0, 6.0);
    expect(ledger.arms.control).toEqual([6.0]);
    expect(ledger.arms.seeded).toEqual([8.0]);
    expect(ledger.seeds[seeded.seedIds[0]].meanDeltaVsControl).toBe(2.0);
  });

  it('computes optimal concurrency to saturate dual-server slots and runs bounded pools', async () => {
    expect(computeOptimalConcurrency(1, 1)).toBe(4);
    expect(computeOptimalConcurrency(4, 4)).toBe(12);
    expect(computeOptimalConcurrency(0, NaN)).toBe(4);

    let active = 0;
    let peak = 0;
    const out = await runBoundedPool([1, 2, 3, 4, 5, 6], 3, async (x) => {
      active += 1;
      peak = Math.max(peak, active);
      await new Promise((r) => setTimeout(r, 8));
      active -= 1;
      return x * 10;
    });
    expect(out).toEqual([10, 20, 30, 40, 50, 60]);
    expect(peak).toBe(3);
  });

  it('rejects unclosed HTML and unclosed code fences in extractArtifactCode', () => {
    const partialHtml = '<!doctype html><html><body><canvas id="c"></canvas><script>const x = 1;';
    const resHtml = extractArtifactCode(partialHtml, 'canvas2d');
    expect(resHtml.valid).toBe(false);
    expect(resHtml.truncated).toBe(true);
    expect(resHtml.html).toBe('');
    expect(resHtml.errors[0]).toContain('missing closing </html>');

    const unclosedFence = '```js\nfunction setup() { createCanvas(1024, 1024);';
    const resFence = extractArtifactCode(unclosedFence, 'p5');
    expect(resFence.valid).toBe(false);
    expect(resFence.truncated).toBe(true);
    expect(resFence.html).toBe('');
    expect(resFence.errors[0]).toContain('unclosed code fence');

    // Valid SVG accompanied by prose mentioning <html> must pass without truncation false positive.
    const svgWithHtmlProse = 'Note: unlike <html> docs, this is pure SVG:\n<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 100 100"><circle cx="50" cy="50" r="30"/></svg>';
    const resSvgProse = extractArtifactCode(svgWithHtmlProse, 'svg');
    expect(resSvgProse.truncated).not.toBe(true);
    expect(resSvgProse.valid).toBe(true);
    expect(resSvgProse.html).toContain('<svg');

    // Standalone SVG containing literal <html> inside <text> must NOT be flagged truncated
    // (the SVG sanitizer still rejects embedded HTML markup as unsafe content).
    const svgWithHtmlText = '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 100 100"><text x="10" y="50">Use <html> tags</text></svg>';
    const resSvg = extractArtifactCode(svgWithHtmlText, 'svg');
    expect(resSvg.truncated).not.toBe(true);
    expect(resSvg.valid).toBe(false);
    expect(resSvg.errors[0]).toMatch(/unsafe content/i);

    // Closing </html> appearing BEFORE <!doctype html> must still be caught as truncated.
    const reversedHtml = 'Previously ended with </html> but now:\n<!doctype html><html><body><div>cut off';
    const resReversed = extractArtifactCode(reversedHtml, 'canvas2d');
    expect(resReversed.valid).toBe(false);
    expect(resReversed.truncated).toBe(true);
    expect(resReversed.errors[0]).toContain('missing closing </html>');

    // Earlier closed fence followed by an unclosed trailing fence must still be rejected.
    const trailingFence = '```txt\nhello\n```\n```html\n<div>cut off';
    const resTrailing = extractArtifactCode(trailingFence, 'canvas2d');
    expect(resTrailing.valid).toBe(false);
    expect(resTrailing.truncated).toBe(true);
    expect(resTrailing.errors[0]).toContain('unclosed code fence');
  });

  it('fails closed on non-zero or non-finite clampedNegativeRectCount and clampedNegativeArcCount', () => {
    const badRect = evaluatePrepressPhysics({
      width: 1024, height: 1024, activeRatio: 0.4, borderInkRatio: 0.02,
      pageErrors: [], consoleErrors: [], webglOk: true,
      clampedNegativeRectCount: 2,
    });
    expect(badRect.ok).toBe(false);
    expect(badRect.reasons).toContain('negative_rect_dimension:2');

    const badArc = evaluatePrepressPhysics({
      width: 1024, height: 1024, activeRatio: 0.4, borderInkRatio: 0.02,
      pageErrors: [], consoleErrors: [], webglOk: true,
      clampedNegativeArcCount: Number.NaN,
    });
    expect(badArc.ok).toBe(false);
    expect(badArc.reasons).toContain('negative_arc_radius:NaN');
  });

  it('classifies finish_reason=length truncation and supports --gen-thinking flags with 8192 default', () => {
    expect(classifyTruncationReason({ finishReason: 'stop', text: '<html></html>' })).toBeNull();
    expect(classifyTruncationReason({ finishReason: 'length', text: '', reasoningText: 'thinking...' })).toBe('wire_protocol_budget:thinking_starvation');
    expect(classifyTruncationReason({ finishReason: 'length', text: '<html>partial', reasoningText: '' })).toBe('wire_protocol_budget:output_truncated');
    expect(classifyTruncationReason({ finishReason: 'length', text: '', reasoningText: '' })).toBe('wire_protocol_budget:output_truncated');

    expect(parseArgs([]).genMaxTokens).toBe(8192);
    expect(parseArgs([]).genThinking).toBe(false);
    expect(parseArgs(['--gen-thinking']).genThinking).toBe(true);
    expect(parseArgs(['--gen-thinking', '--no-gen-thinking']).genThinking).toBe(false);
  });

  it('resolves isMainModule across symlinks', async () => {
    const fs = await import('node:fs');
    const os = await import('node:os');
    const path = await import('node:path');
    const url = await import('node:url');
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'kiln-main-'));
    try {
      const target = path.join(dir, 'target.mjs');
      const link = path.join(dir, 'link.mjs');
      fs.writeFileSync(target, '// entry\n', 'utf8');
      fs.symlinkSync(target, link);
      expect(isMainModule(url.pathToFileURL(target).href, link)).toBe(true);
      expect(isMainModule(url.pathToFileURL(target).href, path.join(dir, 'other.mjs'))).toBe(false);
      expect(isMainModule(url.pathToFileURL(target).href, undefined)).toBe(false);
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });

  it('skips sticker-only ink checks for audio domains while enforcing errors, dimensions, geometry, and webglOk', () => {
    expect([...PREPRESS_AUDIO_DOMAINS]).toEqual(['strudel', 'tone', 'audio']);
    expect([...RUNNER_AUDIO_DOMAINS]).toEqual(['strudel', 'tone', 'audio']);
    expect([...AUDIO_PREPRESS_DOMAINS]).toEqual(['strudel', 'tone', 'audio']);

    const sparseBleedAudio = {
      width: 1024,
      height: 1024,
      activeRatio: 0.0,
      borderInkRatio: 0.99,
      pageErrors: [],
      consoleErrors: [],
      webglOk: null,
      clampedNegativeArcCount: 0,
      clampedNegativeRectCount: 0,
    };
    for (const domain of ['strudel', 'tone', 'audio']) {
      expect(evaluateSharedPrepressPhysics(sparseBleedAudio, domain)).toEqual({ ok: true, reasons: [] });
      expect(evaluateRunnerPrepressPhysics(sparseBleedAudio, domain)).toEqual({ ok: true, reasons: [] });
      expect(evaluatePrepressPhysics(sparseBleedAudio, domain)).toEqual({ ok: true, reasons: [] });
    }

    // Audio domains must still fail on errors, dimensions, negative geometry, and webglOk === false.
    const badAudio = {
      width: 300,
      height: 300,
      activeRatio: 0.4,
      borderInkRatio: 0.05,
      pageErrors: ['TypeError: boom'],
      consoleErrors: ['Failed to load'],
      webglOk: false,
      clampedNegativeArcCount: 1,
      clampedNegativeRectCount: 2,
    };
    const expectedReasons = [
      'invalid_dimensions',
      'page_errors:1',
      'console_errors:1',
      'negative_arc_radius:1',
      'negative_rect_dimension:2',
      'webgl_context_failed',
    ];
    expect(evaluateSharedPrepressPhysics(badAudio, 'tone')).toEqual({ ok: false, reasons: expectedReasons });
    expect(evaluateRunnerPrepressPhysics(badAudio, 'strudel')).toEqual({ ok: false, reasons: expectedReasons });
    expect(evaluatePrepressPhysics(badAudio, 'audio')).toEqual({ ok: false, reasons: expectedReasons });
    expect(evaluateSharedPrepressPhysics(null, 'strudel')).toEqual({ ok: false, reasons: ['missing_render_stats'] });

    // Non-audio domains still fail sticker ink checks below 0.03 and pass at 0.04.
    const sparseSvg = evaluateSharedPrepressPhysics(sparseBleedAudio, 'svg');
    expect(sparseSvg.ok).toBe(false);
    expect(sparseSvg.reasons).toEqual(['blank_or_sparse:0', 'bleed_margin_violation:0.99']);

    const failAt02 = { ...sparseBleedAudio, activeRatio: 0.02, borderInkRatio: 0.02 };
    const passAt04 = { ...sparseBleedAudio, activeRatio: 0.04, borderInkRatio: 0.02 };
    expect(evaluateSharedPrepressPhysics(failAt02, 'svg')).toEqual({ ok: false, reasons: ['blank_or_sparse:0.02'] });
    expect(evaluateRunnerPrepressPhysics(failAt02, 'svg')).toEqual({ ok: false, reasons: ['blank_or_sparse:0.02'] });
    expect(evaluatePrepressPhysics(failAt02, 'svg')).toEqual({ ok: false, reasons: ['blank_or_sparse:0.02'] });
    expect(evaluateSharedPrepressPhysics(passAt04, 'svg')).toEqual({ ok: true, reasons: [] });
    expect(evaluateRunnerPrepressPhysics(passAt04, 'svg')).toEqual({ ok: true, reasons: [] });
    expect(evaluatePrepressPhysics(passAt04, 'svg')).toEqual({ ok: true, reasons: [] });
  });

  it('catches unclosed svg, script, and style tags without false positives on strings, comments, or self-closing svg', () => {
    expect(checkHtmlStructuralCompleteness('<!doctype html><html><body><svg><circle/></svg><style>body{color:red}</style><script>const s = "<svg><script><style>"; // <svg\n/* <style */\nconst t = `<svg>`;</script></body></html>')).toEqual({
      ok: true,
      truncated: false,
      unclosed: [],
      errors: [],
    });
    expect(checkHtmlStructuralCompleteness('<!doctype html><html><body><svg viewBox="0 0 10 10" /><svga/><scriptable></scriptable><styles></styles><!-- <svg --></body></html>').ok).toBe(true);
    expect(checkHtmlStructuralCompleteness('<svg><svg></svg></svg>').ok).toBe(true);
    expect(checkHtmlStructuralCompleteness('<style>/* <style */ body::after{content:"<svg>"}</style>').ok).toBe(true);

    // JS regex literals containing quotes, backticks, or slash-star must not confuse script scanning.
    const regexHtml = '<!doctype html><html><body><script>const a = /\'/g; const b = /[\'"`]/g; const c = /\\/*/; const d = /`/g; function f(s){ return /<script>/i.test(s); } const q = 10 / 2 / 5;</script></body></html>';
    expect(checkHtmlStructuralCompleteness(regexHtml)).toEqual({
      ok: true,
      truncated: false,
      unclosed: [],
      errors: [],
    });

    // Abruptly closed HTML comments (<!--> and <!--->) must not swallow following tags.
    expect(checkHtmlStructuralCompleteness('<!doctype html><html><body><!--><svg></svg><!---><script>const x = 1;</script></body></html>')).toEqual({
      ok: true,
      truncated: false,
      unclosed: [],
      errors: [],
    });
    expect(checkHtmlStructuralCompleteness('<!doctype html><html><body><!--><svg><circle cx="1" cy="1" r="1"/></body></html>').unclosed).toEqual(['svg']);
    expect(checkHtmlStructuralCompleteness('<!doctype html><html><body><!---><script>const x = 1;</body></html>').unclosed).toEqual(['script']);

    const unclosedSvg = checkHtmlStructuralCompleteness('<!doctype html><html><body><svg><circle cx="1" cy="1" r="1"/></body></html>');
    expect(unclosedSvg).toEqual({
      ok: false,
      truncated: true,
      unclosed: ['svg'],
      errors: ['output_truncated: unclosed <svg>'],
    });
    expect(checkHtmlStructuralCompleteness('<svg><svg></svg>').unclosed).toEqual(['svg']);
    expect(checkHtmlStructuralCompleteness('<script>const x = 1;').errors).toEqual(['output_truncated: unclosed <script>']);
    expect(checkHtmlStructuralCompleteness('<style>body{margin:0').errors).toEqual(['output_truncated: unclosed <style>']);

    const extracted = extractArtifactCode('<!doctype html><html><body><svg><circle cx="1" cy="1" r="1"/></body></html>', 'svg');
    expect(extracted.valid).toBe(false);
    expect(extracted.truncated).toBe(true);
    expect(extracted.errors).toEqual(['output_truncated: unclosed <svg>']);
  });

  it('imports zero-dependency PrepressPhysics.js and configures headless WebAudio probe flags', () => {
    const src = readFileSync('scripts/cloud/s1ntr-kiln-cloud-loop.mjs', 'utf8');
    expect(src).toContain('../../dist/render/PrepressPhysics.js');
    expect(src).not.toContain('../../dist/render/RenderRunner.js');
    expect(src).toContain('--autoplay-policy=no-user-gesture-required');
    expect(src).toContain('window.__s1ntrAudioTap');
    expect(src).toContain('OfflineAudioContext.prototype.startRendering');
    expect(src).toContain('AudioNode.prototype.connect');
    expect(src).toContain('AudioNode.prototype.disconnect');
    expect(src).toContain('ctx instanceof OfflineAudioContext');
    expect(src).toContain('offlinePending');
  });
});
