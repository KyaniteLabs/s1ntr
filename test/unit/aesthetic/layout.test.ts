import { describe, it, expect } from 'vitest';
import { analyzeLayout } from '../../../src/aesthetic/critics/LayoutCritic.js';
import { DEFAULT_DESIGN_CONSTRAINTS } from '../../../src/aesthetic/types.js';

describe('LayoutCritic', () => {
  it('does not reward dead-center-only positioning with an asymmetry bonus', () => {
    const code = "createCanvas(400, 400); translate(width/2, height/2); ellipse(0, 0, 100);";
    const report = analyzeLayout(code, DEFAULT_DESIGN_CONSTRAINTS);
    expect(report.score).toBe(0.5);
  });

  it('rewards intentional asymmetric rule-of-thirds positioning', () => {
    const code = "createCanvas(800, 600); rect(width * 0.34, height * 0.38, 120, 80);";
    const report = analyzeLayout(code, DEFAULT_DESIGN_CONSTRAINTS);
    expect(report.score).toBe(0.65);
  });

  it('warns about positions outside canvas', () => {
    const code = "createCanvas(100, 100); rect(200, 200, 50, 50);";
    const report = analyzeLayout(code, DEFAULT_DESIGN_CONSTRAINTS);
    expect(report.violations.some(v => v.rule === 'out-of-bounds')).toBe(true);
  });

  it('gives neutral score when no createCanvas', () => {
    const code = "rect(10, 10, 50, 50);";
    const report = analyzeLayout(code, DEFAULT_DESIGN_CONSTRAINTS);
    expect(report.score).toBe(0.5);
  });
});
