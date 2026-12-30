import { P5_SENSOR_POLICY_SCRIPT, SECURITY_HEADERS } from './SecurityHeaders.js';
import { VENDOR_ASSETS } from '../../utils/vendorAssets.js';
import { scriptSafe } from '../../utils/scriptEmbed.js';
import { buildHauteAtelierWrapperStyleBlock, resolveActiveHauteAtelierTheme, type HauteAtelierPolarity, type HauteAtelierSystemId, } from '../../config/HauteAtelierThemes.js';
import { isAlreadyWrapped } from '../validators/types.js';
const P5_CDN = VENDOR_ASSETS.p5;
const P5_SOUND_CDN = VENDOR_ASSETS.p5Sound;
export interface P5WrapOptions { title?: string; includeP5Sound?: boolean; theme?: HauteAtelierSystemId; polarity?: HauteAtelierPolarity; }
export interface P5EmbedOptions { containerId?: string; includeP5Sound?: boolean; }
function isInstanceModeSketch(code: string): boolean {
  return /\bnew\s+p5\s*\(\s*(?:function\s*\(|\(?[A-Za-z_$][\w$]*\)?\s*=>)/.test(code);
}
function escapeTitleHtml(value: string): string {
  return value.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&#39;');
}
export class P5Wrapper {
  static isInstanceMode(code: string): boolean { return isInstanceModeSketch(code); }
  static wrapEmbed(code: string, options: P5EmbedOptions = {}): string {
    const containerExpr = options.containerId ? `document.getElementById(${JSON.stringify(options.containerId)})` : 'container';
    const safeCode = scriptSafe(code);
    const body = isInstanceModeSketch(code)
      ? safeCode
      : `new p5(function(p) {\n${safeCode}\n}, ${containerExpr});`;
    const sound = options.includeP5Sound ? `<script src="${P5_SOUND_CDN}"></script>\n` : '';
    return `${sound}<script>\n(function(container) {\n  if (container) {\n    container.style.position = container.style.position || 'relative';\n    container.style.overflow = container.style.overflow || 'hidden';\n  }\n${body}\n})(${options.containerId ? `document.getElementById(${JSON.stringify(options.containerId)})` : 'document.currentScript && document.currentScript.parentElement'});\n</script>`;
  }
  static detect(code: string): boolean {
    const hasSetup = /function\s+setup\s*\(/.test(code);
    const hasDraw = /function\s+draw\s*\(/.test(code);
    const hasCreateCanvas = /createCanvas\s*\(/.test(code);
    const hasP5Functions = /\b(background|fill|stroke|ellipse|rect|line|point)\s*\(/.test(code);
    return (hasSetup || hasDraw || hasCreateCanvas || hasP5Functions) && !this.isOtherDomain(code);
  }
  private static isOtherDomain(code: string): boolean {
    const hasStrudel = /\bstack\s*\(|\bs\s*\(\s*["']/.test(code);
    const hasHydra = /\bosc\s*\(|\bshape\s*\(|\.kaleid\s*\(|\.out\s*\(/.test(code);
    const hasTone = /\bTone\.|\bSynth\b|\bTransport\b/.test(code);
    const hasThree = /\bTHREE\.|\bScene\s*\(|\bCamera\s*\(/.test(code);
    const hasShader = /gl_FragColor|uniform\s+vec/.test(code);
    const hasRevideoOrVideo = /@revideo\/(core|2d)|\bmakeScene\s*\(/.test(code);
    const hasASCII = /[█▓▒░@#%*+=~^_/\\|-]{8,}/.test(code) && !/\b(function|const|let|var|import|export)\b/.test(code);
    return hasStrudel || hasHydra || hasTone || hasThree || hasShader || hasRevideoOrVideo || hasASCII;
  }
  static wrap(code: string, options: P5WrapOptions = {}): string {
    const { title = 'p5.js Sketch', includeP5Sound = false } = options;
    if (isAlreadyWrapped(code)) { return code; }
    const activeTheme = resolveActiveHauteAtelierTheme({ system: options.theme, polarity: options.polarity });
    const haStyle = buildHauteAtelierWrapperStyleBlock(activeTheme.system, activeTheme.polarity);
    const safeCode = scriptSafe(code);
    const usesWebAudio = /AudioContext|createOscillator|p5\.sound/i.test(code);
    const soundComment = usesWebAudio
      ? '\n    <!-- Sound may require user click to start (browser policy). -->'
      : '';
    const p5SoundScript = includeP5Sound
      ? `\n    <script src="${P5_SOUND_CDN}"></script>`
      : '';
    return `<!DOCTYPE html>
<html lang="en">
<head>
    <meta charset="UTF-8">
    <meta name="viewport" content="width=device-width, initial-scale=1.0">
    ${SECURITY_HEADERS.trim()}
    <title>${escapeTitleHtml(title)}</title>
    ${P5_SENSOR_POLICY_SCRIPT.trim()}
    <script src="${P5_CDN}"></script>${p5SoundScript}
    ${haStyle}
    <style>
        html, body { margin: 0; padding: 0; width: 100%; height: 100%; background: var(--ha-bg); }
        body { display: flex; justify-content: center; align-items: center; min-height: 100vh; overflow: hidden; }
        main { width: 100vw; height: 100vh; display: flex; justify-content: center; align-items: center; overflow: hidden; }
        /* Contain the canvas so a square sketch is not cropped by a wide frame. */
        main canvas { width: 100% !important; height: 100% !important; object-fit: contain; display: block; }
    </style>
</head>
<body data-sinter-theme="${activeTheme.system}" data-sinter-mode="${activeTheme.polarity}">${soundComment}
    <main>
        <script>
${safeCode}
        </script>
    </main>
</body>
</html>`;
  }
}
export default P5Wrapper;
