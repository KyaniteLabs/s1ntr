/**
 * M11: Accessibility Guardrails
 * 
 * Validates creative output for accessibility:
 * - Photosensitivity: no more than 3 flashes in any second (WCAG 2.3.1)
 * - Color blindness: Avoid problematic color combinations
 * - Contrast: Sufficient for low vision
 * - Motion: Respects prefers-reduced-motion
 * - Audio: No sudden loud noises
 */
import { closeOrKillBrowser, launchChromium } from '../utils/playwrightBrowser.js';
import { getChromeArgs } from '../security/SandboxConfig.js';
import { generateHTML } from '../utils/generateHTML.js';
import { formatError } from '../utils/errors.js';
import { judgePhotosensitivity, startLuminanceCapture, type PhotosensitivityVerdict } from './FlashMeasure.js';
import { inlineVendorAssets } from '../utils/vendorAssets.js';
import { resolveChromiumExecutablePath } from '../utils/browserAssetFallbacks.js';
import { missingChromiumError } from '../utils/browserPreflight.js';
import { prepareBrowserScratch } from '../utils/scratchSpace.js';
export interface AccessibilityResult {
  accessible: boolean;
  checks: { photosensitivity: boolean; colorBlindnessSafe: boolean; sufficientContrast: boolean; motionSafe: boolean; audioSafe: boolean; };
  photosensitivity: PhotosensitivityVerdict;
  issues: string[];
  warnings: string[];
}
export interface AccessibilityOptions { checkDurationMs?: number; disableSandbox?: boolean; }
const VIEWPORT = { width: 800, height: 600 };
const HTML_PAGE_GUARDS = `(() => {
  const blocked = class { constructor() { throw new Error('LIMINAL_NETWORK_DENIED'); } };
  for (const name of ['WebSocket', 'RTCPeerConnection', 'webkitRTCPeerConnection', 'EventSource', 'WebTransport']) {
    try { Object.defineProperty(globalThis, name, { value: blocked, configurable: false }); } catch (err) { console.debug('[sinter] best-effort step failed (src/guardrails/AccessibilityGuardrails.ts):', err); }
  }
  try { Object.defineProperty(window, 'open', { value: () => null, configurable: false }); } catch (err) { console.debug('[sinter] best-effort step failed (src/guardrails/AccessibilityGuardrails.ts):', err); }
  try { if (navigator.sendBeacon) Object.defineProperty(navigator, 'sendBeacon', { value: () => false }); } catch (err) { console.debug('[sinter] best-effort step failed (src/guardrails/AccessibilityGuardrails.ts):', err); }
  try { if (navigator.serviceWorker) Object.defineProperty(navigator.serviceWorker, 'register',
    { value: () => Promise.reject(new Error('LIMINAL_NETWORK_DENIED')) }); } catch (err) { console.debug('[sinter] best-effort step failed (src/guardrails/AccessibilityGuardrails.ts):', err); }
})();`;
const DEFAULT_OPTIONS: Required<AccessibilityOptions> = { checkDurationMs: 2000, disableSandbox: false, };
export class AccessibilityGuardrails {
  private options: Required<AccessibilityOptions>;
  constructor(options?: AccessibilityOptions) { this.options = { ...DEFAULT_OPTIONS, ...options }; }
  async check(code: string, domain: string): Promise<AccessibilityResult> {
    if (domain !== 'p5' && domain !== 'html') {
      throw new Error(`AccessibilityGuardrails checks p5 sketches and html pages only, not ${domain}`);
    }
    const executablePath = resolveChromiumExecutablePath();
    if (!executablePath) throw missingChromiumError();
    prepareBrowserScratch();
    const browser = await launchChromium({ headless: true, executablePath, args: getChromeArgs({ forceDisableSandbox: this.options.disableSandbox }), });
    const issues: string[] = [];
    const warnings: string[] = [];
    try {
      const page = await browser.newPage();
      await page.setViewportSize(VIEWPORT);
      const rawHtml = await inlineVendorAssets(domain === 'html' ? code : generateHTML({ code, title: 'Accessibility Check', bodyStyle: 'margin: 0; padding: 0; overflow: hidden;', fullscreen: true, }));
      const guardTag = `<script>${HTML_PAGE_GUARDS}</script>`;
      const leadingPrefix = /^\s*(?:<!doctype[^>]*>)?\s*(?:<html[^>]*>)?\s*(?:<head[^>]*>)?/i.exec(rawHtml)?.[0] ?? '';
      const html = leadingPrefix
        ? `${leadingPrefix}${guardTag}${rawHtml.slice(leadingPrefix.length)}`
        : `${guardTag}${rawHtml}`;
      if (typeof page.addInitScript === 'function') { await page.addInitScript(HTML_PAGE_GUARDS); }
      if (typeof page.evaluate === 'function') { await page.evaluate(HTML_PAGE_GUARDS); }
      if (typeof page.on === 'function') { page.on('popup', (popup) => { void popup?.close().catch(() => undefined); }); }
      if (typeof page.route === 'function') {
        await page.route('**/*', (route) => {
          const url = route.request().url();
          const settle = /^(data|blob|about):/.test(url) ? route.continue() : route.abort();
          void Promise.resolve(settle).catch(() => undefined);
        });
      }
      const recording = await startLuminanceCapture(page);
      try {
        await page.setContent(html, { waitUntil: 'load' });
        if (domain === 'p5') await page.waitForSelector('canvas', { timeout: 10000 });
        await new Promise(r => setTimeout(r, this.options.checkDurationMs));
      } catch (error) {
        await recording.stop();
        throw error;
      }
      const capture = await recording.stop();
      const codeAnalysis = this.analyzeCode(code);
      const photosensitivity = judgePhotosensitivity(capture);
      const photosensitivityPass = photosensitivity.pass;
      if (photosensitivity.issue) { issues.push(photosensitivity.issue); }
      const colorBlindnessPass = codeAnalysis.protanopiaSafe && codeAnalysis.deuteranopiaSafe;
      if (!colorBlindnessPass) { warnings.push('Code may have color accessibility issues for red/green color blindness'); }
      const contrastPass = !codeAnalysis.lowContrastPatterns.some((p: string) => code.toLowerCase().includes(p));
      if (!contrastPass) { warnings.push('Potential low contrast detected - consider accessibility'); }
      const hasRapidMotion = /\bspeed\s*[=:]\s*[5-9]|\bfast\b|\brapid\b/.test(code.toLowerCase());
      const hasReducedMotionCheck = code.includes('prefers-reduced-motion') || code.includes('matchMedia');
      const motionPass = !hasRapidMotion || hasReducedMotionCheck;
      if (hasRapidMotion && !hasReducedMotionCheck) { warnings.push('Rapid motion detected without prefers-reduced-motion support'); }
      const hasAudio = /\baudio\b|\bsound\b|\bTone\b|\bosc\(/.test(code);
      const hasVolumeControl = code.includes('volume') || code.includes('gain');
      const audioPass = !hasAudio || hasVolumeControl;
      if (hasAudio && !hasVolumeControl) { warnings.push('Audio present without explicit volume control'); }
      return {
        accessible: photosensitivityPass, // Hard fail only on photosensitivity
        checks: { photosensitivity: photosensitivityPass, colorBlindnessSafe: colorBlindnessPass, sufficientContrast: contrastPass, motionSafe: motionPass, audioSafe: audioPass, },
        photosensitivity,
        issues,
        warnings,
      };
    } catch (error) {
      issues.push(formatError('Accessibility check', error));
      return {
        accessible: false,
        checks: { photosensitivity: false, colorBlindnessSafe: false, sufficientContrast: false, motionSafe: false, audioSafe: false, },
        photosensitivity: { pass: false, issue: `Photosensitivity not measured: ${issues[0]}`, measurement: null },
        issues,
        warnings,
      };
    } finally {
      await closeOrKillBrowser(browser, 3_000);
    }
  }
  private analyzeCode(code: string): { protanopiaSafe: boolean; deuteranopiaSafe: boolean; lowContrastPatterns: string[]; } {
    const codeLower = code.toLowerCase();
    const hasRedGreenCombo = 
      (/\bred\b/.test(codeLower) && /\bgreen\b/.test(codeLower)) ||
      (/#ff0000|rgb\(255,\s*0,\s*0\)/.test(code) && /#00ff00|rgb\(0,\s*255,\s*0\)/.test(code));
    const usesPatternsOrShapes = 
      /\bshape\b|\bpattern\b|\bstroke\b|\bstrokeweight\b|\bline\b/.test(codeLower);
    return {
      protanopiaSafe: !hasRedGreenCombo || usesPatternsOrShapes,
      deuteranopiaSafe: !hasRedGreenCombo || usesPatternsOrShapes,
      lowContrastPatterns: ['lightgray', 'lightgrey', 'rgba(255,255,255,0.1)', 'rgba(0,0,0,0.1)',],
    };
  }
}
