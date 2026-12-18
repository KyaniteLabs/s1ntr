import { describe, expect, it } from 'vitest';
import { JSDOM } from 'jsdom';
import { GenericWrapper } from '../../../src/core/wrappers/GenericWrapper';
import { musicRuntimeScript, STRUDEL_SAMPLE_BANKS } from '../../../src/core/wrappers/musicRuntime';

async function banksFor(code: string, injected = false) {
  const calls: string[] = [];
  let html = GenericWrapper.wrap(code, { domain: 'strudel' });
  if (injected) html = html.replace('<head>', '<head>' + musicRuntimeScript());
  // Boot runs entirely in the head. Leave out the canvas and playback UI.
  const dom = new JSDOM(html.split('</head>')[0] + '</head></html>', {
    runScripts: 'dangerously',
    beforeParse(window) {
      Object.assign(window, { AudioContext: class {}, strudel: {
        initStrudel: async () => undefined,
        samples: async (url: string) => { calls.push(url); },
      } });
      if (injected) {
        // The renderer starts before the vendor tag loads.
        const sd = Reflect.get(window, 'strudel');
        Object.defineProperty(window, 'strudel', { get: () =>
          window.document.querySelector('script[src*="strudel"]') ? sd : undefined });
      }
    },
  });
  try {
    const boot = Reflect.get(dom.window, '__sinterStrudelBoot');
    expect(boot).toBeDefined();
    await boot;
    return calls;
  } finally { dom.window.close(); }
}

describe('Strudel sample bank selection', () => {
  it.each([true, false])('plays explicit synth voices offline, injected=%s', async injected => {
    expect(await banksFor('stack(note("c4 ~ g4").s("sine").gain(0.2),note("c2").sound("triangle")).slow(2)', injected)).toEqual([]);
  });
  it.each(['s("bd")', 'stack(note("a").s("sine"), s("bd"))', 'note("a").s(mySound)',
    'note("a").s("piano")', 'note("a").s("sine").s("hh")', 'note("a").s("sine").layer(fx)',
    'note("c4").s("sine"); s("bd")'])('keeps sample banks for %s', async code => {
    expect(await banksFor(code)).toEqual(STRUDEL_SAMPLE_BANKS);
  });
});

it('retains the synth declaration after the renderer inlines the vendored script', async () => {
  const { inlineVendorAssets } = await import('../../../src/utils/vendorAssets');
  const html = GenericWrapper.wrap('note("g4").s("triangle")', { domain: 'strudel' });
  const page = new JSDOM(await inlineVendorAssets(html));
  try {
    expect(page.window.document.querySelector('[data-sinter-synth-only]')).not.toBeNull();
    expect(page.window.document.querySelector('script[src*="strudel"]')).toBeNull();
  } finally { page.window.close(); }
});
