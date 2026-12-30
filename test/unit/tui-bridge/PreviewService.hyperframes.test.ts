import { describe, expect, it } from 'vitest';
import { toPreviewHtml } from '../../../src/tui-bridge/PreviewService.js';

const PAGE = '<!DOCTYPE html><html><head><script src="/vendor/gsap/3.15.0/gsap.min.js"></script></head><body>'
  + '<div data-composition-id="demo"><div class="clip" data-start="0" data-duration="3" data-track-index="0"></div></div>'
  + '<script>const tl = gsap.timeline({ paused: true }); window.__timelines = { demo: tl };</script></body></html>';

describe('HyperFrames preview parity with the judge (#1737)', () => {
  it('gives a full-page piece the preview runner instead of a paused raw stage', () => {
    const html = toPreviewHtml(PAGE, 'hyperframes');
    expect(html).toContain('data-hyperframes-preview-shell');
    expect(html).toContain('data-hyperframes-preview-runner');
    expect(html).toContain('timeline.repeat(-1)');
  });

  it('does not wrap a page that already carries the shell twice', () => {
    const once = toPreviewHtml(PAGE, 'hyperframes');
    expect(toPreviewHtml(once, 'hyperframes').match(/<main data-hyperframes-preview-shell[^>]*>/g)?.length).toBe(1);
  });
});
