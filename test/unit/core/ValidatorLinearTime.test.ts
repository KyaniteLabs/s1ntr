/**
 * The validators are the first thing that touches a provider reply, so every pass over that
 * reply has to stay linear. Each input here is something a hostile or merely broken reply can
 * carry, and each one stalled a backtracking regex or an unguarded parse that used to sit
 * where the linear code is now.
 */
import { describe, expect, it } from 'vitest';
import { CodeValidator } from '../../../src/core/CodeValidator.js';
import { KineticValidator } from '../../../src/core/validators/KineticValidator.js';
import { P5Validator } from '../../../src/core/validators/P5Validator.js';
import { blankJsCommentsAndStrings, stringLiteralSpans } from '../../../src/core/validators/types.js';

const THROWER = 'function setup(){ createCanvas(100,100); }\nfunction draw(){ throw new Error("boom"); }';
// A string that opens, carries `escapes` escapes and never closes.
const neverCloses = (escapes: number) => `function setup(){ createCanvas(100,100); }\nconst poem = "a${'\\n'.repeat(escapes)}b\nfunction draw(){ background(0); }`;
const KINETIC = `<!DOCTYPE html><html><head><title>K</title><style>body{background:#111;color:#fff;}@keyframes k{from{opacity:0}to{opacity:1}}.box{animation:k 1s infinite;--note:"a${'\\n'.repeat(2_000)}b}</style></head><body><div class="box">hi</div><script>requestAnimationFrame(()=>{const el=document.querySelector(".box"); if(el) el.style.opacity="1";});</script></body></html>`;

describe('stringLiteralSpans', () => {
  const literals = (source: string, quotes?: string) => stringLiteralSpans(source, quotes).map(([start, end]) => source.slice(start, end));

  it('returns each closed literal, in order', () => {
    expect(literals(`const a = "it's"; const b = 'say "hi"'; const c = 1;`)).toEqual([`"it's"`, `'say "hi"'`]);
  });

  it('lets a backslash take the character after it, so an escaped quote does not close and an escaped backslash does', () => {
    expect(literals(String.raw`x = "a\"b" + 'c\\'; y = "d"`)).toEqual([String.raw`"a\"b"`, String.raw`'c\\'`, `"d"`]);
  });

  it('opens nothing for a quote that never closes, and still pairs the quotes after it', () => {
    expect(literals(`const a = "never, y = 'paired';`)).toEqual([`'paired'`]);
    expect(literals('`alone')).toEqual([]);
  });

  it('only sees the quote characters it is given', () => {
    expect(literals("'css' `not css' `", "'\"")).toEqual(["'css'"]);
  });
});

describe('P5Validator.sanitizeNonAsciiOperators', () => {
  it('keeps non-ASCII text inside strings and comments, and clears it from code', () => {
    const code = 'const label = "café ✓"; /* — */ let x = 1 → 2;\nconst note = "it’s"; // ✓';
    expect(P5Validator.sanitizeNonAsciiOperators(code)).toBe('const label = "café ✓"; /* — */ let x = 1   2;\nconst note = "it’s"; // ✓');
  });

  it('returns in bounded time on a string full of escapes that never closes', () => {
    const hostile = neverCloses(2_000);
    const t0 = performance.now();
    expect(P5Validator.sanitizeNonAsciiOperators(hostile)).toHaveLength(hostile.length);
    expect(performance.now() - t0).toBeLessThan(1_000);
  });

  it('handles twenty thousand literals in one input without copying the input per literal', () => {
    const many = `const a = [${'"x",'.repeat(20_000)}];\nfunction setup(){ createCanvas(100,100); }`;
    const t0 = performance.now();
    expect(P5Validator.sanitizeNonAsciiOperators(many)).toHaveLength(many.length);
    expect(performance.now() - t0).toBeLessThan(1_000);
  });
});

describe('a string that never closes cannot stall the validators', () => {
  it.each(['p5', 'hydra', 'three'] as const)('%s rejects it in bounded time', (domain) => {
    const t0 = performance.now();
    expect(CodeValidator.validate(neverCloses(2_000), domain).valid).toBe(false);
    expect(performance.now() - t0).toBeLessThan(1_000);
  });

  it('kinetic rejects it in bounded time when it sits in the page style', () => {
    const t0 = performance.now();
    expect(CodeValidator.validate(KINETIC, 'kinetic').valid).toBe(false);
    expect(performance.now() - t0).toBeLessThan(1_000);
  });
});

describe('the check for an unconditional throw', () => {
  it('names the throw after a flood of comments, in bounded time', () => {
    // Over the parse limit the throw check answers without parsing; a raw parse of this input
    // takes seconds. The first call pays for the parser's warm-up, which is not what is measured.
    CodeValidator.validate(`${'/* a */'.repeat(1_000)}\n${THROWER}`, 'p5');
    const t0 = performance.now();
    const result = CodeValidator.validate(`${'/* a */'.repeat(300_000)}\n${THROWER}`, 'p5');
    const ms = performance.now() - t0;
    expect(result.errors.join('\n')).toContain('explicit throw');
    expect(ms).toBeLessThan(4_500);
  });

  it('does not count a throw that exists only in a comment or a string', () => {
    const code = 'function setup(){ createCanvas(100,100); }\n// don\'t throw here\nfunction draw(){ const advice = "never `throw` in draw()"; background(advice.length); }';
    expect(CodeValidator.validate(code, 'p5')).toMatchObject({ valid: true });
  });

  it('keeps https:// URLs and non-ASCII literals intact when sanitizing', () => {
    const code = 'const url = "https://example.com"; const label = "café — œuvre"; let x = 1 → 2;';
    expect(P5Validator.sanitizeNonAsciiOperators(code)).toBe('const url = "https://example.com"; const label = "café — œuvre"; let x = 1   2;');
  });

  it('still catches throw after a regex containing an apostrophe', () => {
    const code = 'function setup(){ createCanvas(100,100); }\nconst re = /\'/;\nfunction draw(){ throw new Error("boom"); }';
    const result = CodeValidator.validate(code, 'p5');
    expect(result.errors.join('\n')).toContain('explicit throw');
  });

  it('handles nested template literals without swallowing following code', () => {
    const code = 'function setup(){ createCanvas(100,100); }\nfunction draw(){ const s = `${`it\'s`}`; throw new Error(s); }';
    const result = CodeValidator.validate(code, 'p5');
    expect(result.errors.join('\n')).toContain('explicit throw');
  });

  it('handles 2,500 apostrophe comments without dropping comment stripping', () => {
    const comments = "// don't throw here\n".repeat(2_500);
    const code = `function setup(){ createCanvas(100,100); }\n${comments}function draw(){ background(0); }`;
    expect(blankJsCommentsAndStrings(code)).not.toContain('throw');
    expect(CodeValidator.validate(code, 'p5')).toMatchObject({ valid: true });
  });

  it('ignores apostrophes inside raw HTML title tags', () => {
    const html = `<!DOCTYPE html><html><head><meta charset="utf-8"><title>Artist's Proof</title></head><body><canvas id="c" width="200" height="200"></canvas><p>${'Artwork description here. '.repeat(10)}</p><script>function setup(){} function draw(){}</script></body></html>`;
    expect(CodeValidator.validate(html, 'html')).toMatchObject({ valid: true });
  });

  it('handles CSS comment markers inside quoted content without stripping rules', () => {
    const css = `.a::before{content:"/*";} .b{animation:k 1s infinite;} @keyframes k{from{opacity:0}to{opacity:1}}`;
    const strip = (KineticValidator as unknown as { stripCssCommentsAndStrings: (s: string) => string }).stripCssCommentsAndStrings;
    expect(strip(css)).toBe(`.a::before{content:"";} .b{animation:k 1s infinite;} @keyframes k{from{opacity:0}to{opacity:1}}`);
  });
});
