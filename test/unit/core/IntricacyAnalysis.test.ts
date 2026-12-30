import { describe, it, expect } from 'vitest';
import { analyzeCodeIntricacy } from '../../../src/core/IntricacyAnalysis.js';

const TOY_P5 = `
function setup() { createCanvas(400, 400); }
function draw() { background(0); circle(200, 200, 50); }
`;

const CRAFT_P5 = `
// BLUEPRINT: layered observatory
// PALETTE: #f3eee4 #e27a3a #1d3a49 #f2c14e
// LAYERS: bg | mid | fg | hud
function setup() { createCanvas(800, 600); randomSeed(7); noiseSeed(7); }
function draw() {
  const t = millis() / 1000;
  background('#f3eee4');
  push();
  for (let i = 0; i < 48; i++) {
    const n = noise(i * 0.2, t * 0.3);
    stroke('#1d3a49');
    line(i * 16, 100 + Math.sin(t + i) * 20, i * 16, 200 + n * 80);
  }
  pop();
  push();
  const g = drawingContext.createLinearGradient(0, 0, 800, 600);
  g.addColorStop(0, '#e27a3a'); g.addColorStop(1, '#f2c14e');
  drawingContext.fillStyle = g;
  drawingContext.shadowBlur = 12;
  circle(400, 300, 140 + Math.cos(t * 0.8) * 8);
  pop();
  for (let r = 0; r < 16; r++) {
    fill(rgba(29, 58, 73, 0.5));
    rect(40 + r * 44, 480 + Math.sin(t * 1.4 + r) * 12, 24, 3);
  }
  for (let k = 0; k < 20; k++) {
    circle(80 + k * 32, 80 + Math.cos(t + k * 0.4) * 10, 4);
  }
  const waveA = Math.sin(t * 0.4);
  const waveB = Math.cos(t * 1.9);
  const hue = '#3b6070';
  stroke(hue);
  strokeWeight(1.5);
  noFill();
  rect(20, 20, 760, 560);
  line(20, 300 + waveA * 20, 780, 300 + waveB * 20);
  for (let j = 0; j < 12; j++) {
    const x = 60 + j * 58;
    line(x, 540, x, 558);
    circle(x, 530 + Math.sin(t * 2 + j) * 4, 3);
  }
  fill('#162b36');
  arc(400, 300, 220, 220, waveA, waveA + Math.PI);
  stroke('#f2c14e');
  drawingContext.setLineDash([4, 6]);
  circle(400, 300, 260);
  drawingContext.setLineDash([]);
  text('OBSERVATORY', 40, 56);
  const p = { x: 400 + waveA * 60, y: 300 + waveB * 60 };
  circle(p.x, p.y, 12);
  circle(p.x - 16, p.y + 12, 5);
  circle(p.x + 16, p.y - 12, 5);
  const scaleFactor = 0.8 + waveA * 0.2;
  rect(390, 290, 20 * scaleFactor, 20 * scaleFactor);
  // subtle grain specks
  for (let m = 0; m < 30; m++) {
    point((m * 97) % 800, (m * 53) % 600);
  }
  pop();
}
`;

describe('analyzeCodeIntricacy', () => {
  it('handles empty and non-string input cleanly', () => {
    const empty = analyzeCodeIntricacy('', 'cinema');
    expect(empty.score).toBe(0);
    expect(empty.passed).toBe(false);
    expect(empty.deficits).toEqual(['empty source artifact']);
  });

  it('flags a bare single-primitive toy p5 sketch with targeted elevation guidance', () => {
    const res = analyzeCodeIntricacy(TOY_P5, 'p5');
    expect(res.passed).toBe(false);
    expect(res.score).toBeLessThan(res.threshold);
    expect(res.elevationDirective).toContain('CRAFT ELEVATION NEEDED');
    expect(res.deficits.join(' ')).toContain('micro-detail');
  });

  it('passes a multi-layer, multi-rate p5 composition', () => {
    const res = analyzeCodeIntricacy(CRAFT_P5, 'p5');
    expect(res.passed).toBe(true);
    expect(res.score).toBeGreaterThanOrEqual(res.threshold);
    expect(res.layerSignals).toBeGreaterThanOrEqual(3);
    expect(res.microDetailSignals).toBeGreaterThanOrEqual(5);
  });

  it('requires at least 2 acts for cinema even when text is long', () => {
    const oneAct = `
      const stage = SinterCinema.create({ width: 1280, height: 720, duration: 10 });
      stage.act('only', 0, 10, { transition: 'cut' }, (ctx, s) => {
        s.draw.bauhausGrid(s.layers.bg, { cols: 12, rows: 8 });
        s.draw.swissTitle(s.layers.fg, 'ONE', 100, 100, { progress: s.p });
        s.draw.reticle(s.layers.hud, 200, 200, 40);
        s.draw.halftoneField(s.layers.mid, 0, 0, 400, 400, () => 0.5);
        for (let i = 0; i < 4; i++) { s.layers.fg.fillStyle = '#ff5e3a'; s.layers.fg.fillRect(i * 40, 20, 20, 20); }
      });
      stage.score({ bpm: 110, voices: [{ type: 'pad', gain: 0.2 }] });
    `;
    const res = analyzeCodeIntricacy(oneAct, 'cinema');
    expect(res.passed).toBe(false);
    expect(res.deficits.join(' ')).toContain('expand from 1 act');
  });
});
