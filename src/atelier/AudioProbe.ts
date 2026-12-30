export interface AudioProbeResult { readonly events: number; readonly clicked: boolean; readonly error?: string; }
const INIT_SCRIPT = `
window.__sinterAudioEvents = 0;
(function () {
  try {
    var patch = function (proto) {
      var orig = proto.start;
      proto.start = function () { window.__sinterAudioEvents++; return orig.apply(this, arguments); };
    };
    if (window.AudioBufferSourceNode) patch(AudioBufferSourceNode.prototype);
    if (window.OscillatorNode) patch(OscillatorNode.prototype);
  } catch (e) { /* probe must never break the page */ }
})();
`;
export async function probeAudio(htmlPath: string): Promise<AudioProbeResult> {
  let browser: import('playwright').Browser | null = null;
  try {
    const { chromium } = await import('playwright');
    const { resolveChromiumExecutablePath } = await import('../utils/browserAssetFallbacks.js');
    const { launchPlaywrightChromium, sandboxOptOutArgs } = await import('../security/SandboxConfig.js');
    browser = await launchPlaywrightChromium(chromium, { headless: true, executablePath: resolveChromiumExecutablePath(), args: [...sandboxOptOutArgs(), '--autoplay-policy=no-user-gesture-required'] });
    const page = await browser.newPage({ viewport: { width: 800, height: 600 } });
    const { readFileSync } = await import('node:fs');
    const { inlineVendorAssets } = await import('../utils/vendorAssets.js');
    const { audioCapturePageInit } = await import('../render/HeadlessRenderer.js');
    const { musicRuntimeScript } = await import('../core/wrappers/musicRuntime.js');
    const raw = readFileSync(htmlPath, 'utf8');
    const inlined = await inlineVendorAssets(raw);
    const init = '<script>' + INIT_SCRIPT + '</script>' + musicRuntimeScript() + '<script>(' + audioCapturePageInit.toString() + ')();</script>';
    await page.setContent(init + inlined, { waitUntil: 'load', timeout: 20000 });
    let control = await page.waitForSelector('#sinter-tone-start, #sinter-strudel-play, button#play', { timeout: 2000 }).catch(() => null);
    if (!control) control = await page.$('button:has-text("Start preview"), button:has-text("Play")');
    if (!control) return { events: 0, clicked: false, error: 'NO_PLAY_CONTROL' };
    for (let attempt = 0; attempt < 4; attempt += 1) {
      await control.click();
      const stillBooting = await page.evaluate(() =>
        (document.getElementById('sinter-strudel-status')?.textContent ?? '').includes('booting')
        || (document.getElementById('status')?.textContent ?? '').includes('booting'))
        .catch(() => false);
      if (!stillBooting) break;
      await page.waitForTimeout(1200);
    }
    await page.waitForFunction(() => ((window as { __sinterAudioEvents?: number }).__sinterAudioEvents ?? 0) > 0, undefined, { timeout: 7000, polling: 200 },).catch(() => undefined);
    const events = await page.evaluate(() => (window as { __sinterAudioEvents?: number }).__sinterAudioEvents ?? 0);
    return { events, clicked: true };
  } catch (error) { return { events: 0, clicked: false, error: error instanceof Error ? error.message : String(error) }; } finally {
    await browser?.close().catch(() => {});
  }
}
