import { describe, expect, it } from 'vitest';
import { sanitizeSVG } from '../../../src/generators/svg/SVGSanitizer.js';
import { repairRejected } from '../../../src/core/recovery/DeterministicRepair.js';

describe('SVGSanitizer style preservation & hardening', () => {
  it('preserves benign <style> rules while scrubbing dangerous CSS constructs', () => {
    const dirty = `<svg viewBox="0 0 100 100">
      <style type="text/css" onclick="alert(1)">
        @/*obf*/import url("https://evil.test/x.css");
        .kiln { fill: #d32f2f; stroke: #ffffff; background: url(https://evil.test/p.png); }
        .grad { fill: url(#flame); behavior: url(evil.htc); }
        .xss { color: expression(alert(1)); }
      </style>
      <circle class="kiln" cx="50" cy="50" r="30"/>
    </svg>`;
    const clean = sanitizeSVG(dirty);
    expect(clean).toContain('<style type="text/css">');
    expect(clean).toContain('.kiln { fill: #d32f2f; stroke: #ffffff;');
    expect(clean).toContain('url(#flame)');
    expect(clean).not.toMatch(/@import|evil\.test|expression\s*\(|behavior:|onclick/i);
  });

  it('drops <style> completely when only unsafe CSS remained', () => {
    const clean = sanitizeSVG('<svg viewBox="0 0 100 100"><style>@import url("https://evil.test/a.css");</style><rect width="10" height="10"/></svg>');
    expect(clean).not.toContain('<style');
    expect(clean).toContain('<rect');
  });
});

describe('DeterministicRepair small-model SVG & HTML/Canvas2D repairs', () => {
  it('repairs blended <html xmlns="...svg">, circle aliases, and feComposite operator="sum"', () => {
    const raw = `<html xmlns="http://www.w3.org/2000/svg" viewBox="0 0 1024 1024">
      <defs><filter id="f"><feComposite in="SourceGraphic" in2="BackgroundImage" operator="sum"/></filter></defs>
      <circle x="512" y="512" radius="200" fill="#d32f2f"/>
    </html>`;
    const res = repairRejected(raw, 'svg');
    expect(res?.repairs).toEqual(['svg:rootTagBlend', 'svg:circleAliases', 'svg:feCompositeOperator']);
    expect(res!.code).toMatch(/^<svg\b/);
    expect(res!.code).toMatch(/<\/svg>$/);
    expect(res!.code).toContain('cx="512" cy="512" r="200"');
    expect(res!.code).toContain('operator="arithmetic" k1="0" k2="1" k3="1" k4="0"');
  });

  it('closes unclosed <canvas> before <script> (F2b) and wraps bare canvas sketches', () => {
    const unclosed = '<canvas id="c" width="512" height="512"><script>const ctx = document.getElementById("c").getContext("2d");</script>';
    const res = repairRejected(unclosed, 'canvas2d');
    expect(res?.repairs).toEqual(['html:unclosedCanvasBeforeScript', 'html:minimalShellWrap']);
    expect(res!.code).toContain('</canvas><script>');
    expect(res!.code).toMatch(/^<!DOCTYPE html><html>/);

    const bareJs = 'const ctx = document.getElementById("art").getContext("2d"); ctx.fillRect(0,0,10,10);';
    const wrapped = repairRejected(bareJs, 'canvas2d');
    expect(wrapped?.repairs).toEqual(['html:minimalShellWrap']);
    expect(wrapped?.code).toContain('<canvas id="art"');
    expect(wrapped?.code).toContain('<script>');
  });

  it('rewrites hallucinated new CanvasRenderingContext2D() and normalizes negative SVG rect dimensions', () => {
    const illegalCtx = 'const ctx = new CanvasRenderingContext2D(); const ctx2 = new CanvasRenderingContext2D(canvas);';
    const ctxRes = repairRejected(illegalCtx, 'canvas2d');
    expect(ctxRes?.repairs).toContain('html:noNewCanvasContext2D');
    expect(ctxRes?.code).not.toContain('new CanvasRenderingContext2D');
    expect(ctxRes?.code).toContain("getContext('2d')");

    const negSvg = '<svg viewBox="0 0 200 200"><rect x="40" y="120" width="-30" height="-80" fill="#d9653b"/></svg>';
    const svgRes = repairRejected(negSvg, 'svg');
    expect(svgRes?.repairs).toEqual(['svg:negativeRectDimensions']);
    expect(svgRes?.code).toContain('x="10"');
    expect(svgRes?.code).toContain('y="40"');
    expect(svgRes?.code).toContain('width="30"');
    expect(svgRes?.code).toContain('height="80"');

    const vbSvg = '<svg viewBox="1024 1024"><circle cx="512" cy="512" r="200"/></svg>';
    const vbRes = repairRejected(vbSvg, 'svg');
    expect(vbRes?.repairs).toEqual(['svg:twoNumberViewBox']);
    expect(vbRes?.code).toContain('viewBox="0 0 1024 1024"');
  });
});
