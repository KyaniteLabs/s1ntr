/**
 * The HTML gate reads markup the way a browser does. Every "runs" case below was loaded in
 * Chromium (build 1217) on 2026-12-24 and executed; while the gate read tags with patterns,
 * each one of them passed as valid. The "inert" cases did nothing there and must stay valid,
 * so the gate is not merely refusing whatever looks odd.
 */
import { describe, expect, it } from 'vitest';
import { CodeValidator } from '../../../src/core/CodeValidator.js';
import { HTMLValidator } from '../../../src/core/validators/HTMLValidator.js';
import {
  classifyInlineJsScriptBlock,
  decodeCharacterReferences,
  inlineScriptEnd,
  readHtmlAttributes,
  stripToMarkup,
  walkMarkup,
} from '../../../src/core/validators/types.js';

const FILLER = `<p>${'A slow orbit of coloured light, drawn one frame at a time. '.repeat(6)}</p>\n`;
const MOUNTS = '<canvas id="c" width="200" height="200"></canvas>\n<svg width="20" height="20"><rect width="20" height="20" fill="#123456"/></svg>\n';
const doc = (payload: string) => `<!DOCTYPE html>\n<html><head><meta charset="utf-8"><title>t</title></head><body>\n${MOUNTS}${FILLER}${payload}\n</body></html>\n`;

type Refusal = 'Dangerous eval' | 'Event handler attributes' | 'javascript: URLs' | 'Executable data: URLs' | 'meta refresh' | 'SMIL srcdoc' | 'validation depth';
const RUNS: Array<[string, Refusal, string]> = [
  ['a quote inside an attribute name hides the type', 'Dangerous eval', `<script a"type=text/plain>eval("1");</script>`],
  ['a < inside the tag hides the type', 'Dangerous eval', `<script x<type=text/plain>eval("1");</script>`],
  ["an apostrophe inside another attribute", 'Dangerous eval', `<script z'src=lib.js>eval("1");</script>`],
  ['a no-break space between type and =', 'Dangerous eval', `<script type\u00A0=text/plain>eval("1");</script>`],
  ['an = before the type', 'Dangerous eval', `<script =type=text/plain>eval("1");</script>`],
  ['a named entity for the slash in the mime type', 'Dangerous eval', `<script type="text&sol;javascript">eval("1");</script>`],
  ['a no-break space inside the type attribute', 'Dangerous eval', `<script type\u00A0="text/plain">eval("1");</script>`],
  ['a decimal entity in the mime type', 'Dangerous eval', `<script type="TEXT&#47;JAVASCRIPT">eval("1");</script>`],
  ['a hex entity in the mime type', 'Dangerous eval', `<script type="text&#x2F;javascript">eval("1");</script>`],
  ['named entities, one of them unknown to the gate', 'Dangerous eval', `<script type="text&sol;javascript&Tab;">eval("1");</script>`],
  ['the text " src=x" inside another attribute value', 'Dangerous eval', `<script data-note=" src=x">eval("1");</script>`],
  ['a script inside escaped script text, the call on its own line', 'Dangerous eval', `<script><!--<script></script>\neval("1")\n//--></script>`],
  ['the javascript type given first of two', 'Dangerous eval', `<script type="text/javascript" type="text/plain">eval("1");</script>`],
  ['a plain script tag', 'Dangerous eval', `<script>eval("1");</script>`],
  ['an empty comment, then an image handler', 'Event handler attributes', `<div><!--><img src=x onerror="y">--></div>`],
  ['an empty comment with one extra dash, then an image handler', 'Event handler attributes', `<div><!---><img src=x onerror="y">--></div>`],
  ['an empty comment inside a script, then an image handler outside it', 'Event handler attributes', `<script><!--><script></script><img src=x onerror="y">--></script>`],
  ['a comment closed with --!>, then an image handler', 'Event handler attributes', `<div><!-- x --!><img src=x onerror="y">--></div>`],
  ['> inside a quoted value, then a handler after it', 'Event handler attributes', `<img src=x alt="a>b"onerror="y">`],
  ['a handler written in mixed case', 'Event handler attributes', `<img src=x onErrOr="y">`],
  ['a javascript: link with entities in the scheme', 'javascript: URLs', `<a id="l" href="javas&#99;ript:y">x</a>`],
  ['a javascript: link with a tab in the scheme', 'javascript: URLs', `<a id="l" href="java\tscript:y">x</a>`],
  ['an img handler inside foreign svg title', 'Event handler attributes', `<svg><title><img src=x onerror="eval(1)"></title></svg>`],
  ['an entity-encoded newline in foreign svg script', 'Dangerous eval', `<svg><script>//&#10;eval("1")</script></svg>`],
  ['a closing tag with > inside a quoted attribute hides script', 'Dangerous eval', `</p a="><!--"><script>eval("1")</script>-->`],
  ['an iframe srcdoc running inline script', 'Dangerous eval', `<iframe srcdoc="<script>eval('1')</script>"></iframe>`],
  ['an iframe srcdoc with entity-encoded img handler', 'Event handler attributes', `<iframe srcdoc="&lt;img src=x onerror=y&gt;"></iframe>`],
  ['a script with executable data: URL', 'Executable data: URLs', `<script src="data:text/javascript,eval('1')"></script>`],
  ['a SMIL animate values list smuggling javascript:', 'javascript: URLs', `<svg><a><animate attributeName="href" values="#;&#106;avascript:y"/></a></svg>`],
  ['a meta refresh redirecting to javascript:', 'meta refresh', `<meta http-equiv="refresh" content="0;url=javascript:y">`],
];
const INERT: Array<[string, string]> = [
  ['an inert type even with a javascript language attribute', `<script type="text/plain" language="javascript">eval("1");</script>`],
  ['the inert type given first of two', `<script type="text/plain" type="text/javascript">eval("1");</script>`],
  ['an empty src: the inline body is never run', `<script src="">eval("1");</script>`],
  ['a json data block', `<script type="application/json">{"a":"eval(1)"}</script>`],
  ['a text block', `<script type="text/plain">eval(1)</script>`],
  ['a real comment around an image handler', `<div><!-- <img src=x onerror="y"> --></div>`],
  ['a script inside a real comment', `<!-- <script>eval("1");</script> -->`],
  ['markup-looking text inside a textarea', `<textarea><img src=x onerror="y"></textarea>`],
];

describe('the HTML gate refuses what a browser would run', () => {
  it.each(RUNS)('%s', (_name, refusal, payload) => {
    const html = doc(payload);
    const throughCode = CodeValidator.validate(html, 'html');
    const throughHtml = HTMLValidator.validate(html);
    expect(throughHtml.valid, throughHtml.errors.join('\n')).toBe(false);
    expect(throughHtml.errors.join('\n')).toContain(refusal);
    expect(throughCode.valid, throughCode.errors.join('\n')).toBe(false);
    expect(throughCode.errors.join('\n')).toContain(refusal);
  });

  it.each(INERT)('%s stays valid', (_name, payload) => {
    const html = doc(payload);
    expect(HTMLValidator.validate(html)).toMatchObject({ valid: true });
    expect(CodeValidator.validate(html, 'html')).toMatchObject({ valid: true });
  });

  it('refuses the same script spelling when it sits in a page of another domain', () => {
    const hostile = `<script type\u00A0="text/plain">eval("1");</script>`;
    const pages = {
      p5: `<script src="https://cdn.jsdelivr.net/npm/p5@1/lib/p5.min.js"></script>\n<script>function setup(){} function draw(){}</script>\n${hostile}`,
      dataviz: `<script src="https://cdn.jsdelivr.net/npm/d3@7/dist/d3.min.js"></script>\n<script>d3.select("body");</script>\n${hostile}`,
      custom: `<canvas id="c"></canvas>\n${hostile}`,
      nbe: `<canvas id="c"></canvas>\n${hostile}`,
    };
    for (const [domain, body] of Object.entries(pages)) {
      const result = CodeValidator.validate(doc(body), domain as Parameters<typeof CodeValidator.validate>[1]);
      expect(result.errors.join('\n'), domain).toContain('Dangerous eval() detected');
    }
  });
});

describe('reading a tag the way a browser does', () => {
  const attributes = (tag: string) => readHtmlAttributes(tag, tag.indexOf('script') + 6)?.attributes.map(({ name, value }) => [name, value]);
  const kind = (tag: string) => classifyInlineJsScriptBlock(readHtmlAttributes(tag, 7)?.attributes ?? []);

  it('keeps quotes, < and a leading = inside a name, and reads a value only after =', () => {
    expect(attributes(`<script a"type=text/plain src="x > y" data-q='a>b' />`)).toEqual([['a"type', 'text/plain'], ['src', 'x > y'], ['data-q', 'a>b']]);
    expect(attributes('<script =type=text/plain>')).toEqual([['=type', 'text/plain']]);
    expect(attributes('<script\t type = "text/javascript" >')).toEqual([['type', 'text/javascript']]);
  });

  it('keeps the first of a repeated name, and answers null when the tag never closes', () => {
    expect(attributes('<script type="text/plain" type="text/javascript">')).toEqual([['type', 'text/plain']]);
    expect(readHtmlAttributes('<script a="x', 7)).toBeNull();
    expect(readHtmlAttributes('<script a=', 7)).toBeNull();
  });

  it('decodes numeric references exactly, the few named ones that matter, and flags any other named one', () => {
    expect(decodeCharacterReferences('text&#47;javascript&#x3A;')).toEqual({ text: 'text/javascript:', understood: true });
    expect(decodeCharacterReferences('text&sol;javascript')).toEqual({ text: 'text/javascript', understood: true });
    expect(decodeCharacterReferences('&#0; &#x110000;')).toEqual({ text: '\ufffd \ufffd', understood: true });
    expect(decodeCharacterReferences('text&bogus;x')).toEqual({ text: 'text&bogus;x', understood: false });
  });

  it('files a script as code, data or module by its attributes, and reads as code whatever it did not understand', () => {
    expect(kind('<script>')).toBe('script');
    expect(kind('<script type="module">')).toBe('module');
    expect(kind('<script type="application/json">')).toBe('data');
    expect(kind('<script src="">')).toBe('data');
    expect(kind('<script type="text&sol;javascript">')).toBe('script');
    expect(kind('<script type="text&unknown;">')).toBe('script');
  });

  it('finds where a script body ends through escaped and double-escaped text', () => {
    const doubleEscaped = '<script><!--<script></script>\neval(1)\n//--></script><p>after</p>';
    expect(inlineScriptEnd(doubleEscaped, 8)).toBe(doubleEscaped.indexOf('</script><p>after'));
    expect(inlineScriptEnd('<script><!-->x</script>', 8)).toBe(14);
    expect(inlineScriptEnd('<script><!--->x</script>', 8)).toBe(15);
    expect(inlineScriptEnd('<script>never closed', 8)).toBe(-1);
  });

  it('walks the page once: which tags there are, which scripts run, and what is only text', () => {
    const html = '<p a="1">hi</p><!--><img src=x onerror=y><!-- real <img onerror=z> --><script type="application/json">{"<p>":1}</script><style>p<</style>';
    const walk = walkMarkup(html);
    expect(walk.tags.map((tag) => tag.name)).toEqual(['p', 'img', 'script', 'style']);
    expect(walk.scripts.map((script) => script.kind)).toEqual(['data']);
    expect(stripToMarkup(html)).toBe('<p a="1">hi</p> <img src=x onerror=y> <script type="application/json"> </script><style> </style>');
  });
});
