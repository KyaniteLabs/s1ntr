import { expandShaderChunks } from '../../generators/glsl/ShaderChunks.js';
import { SECURITY_HEADERS } from './SecurityHeaders.js';
import { transliterateTypography } from '../../core/recovery/SourceRecovery.js';
import { VENDOR_ASSETS } from '../../utils/vendorAssets.js';
import { vendorPathForUrl } from '../../utils/browserAssetFallbacks.js';
import type { EngineDomainString } from '../../types/domains.js';
import { answerCode } from '../../llm/ModelOutput.js';
import { scriptSafe, scriptString } from '../../utils/scriptEmbed.js';
import { musicRuntimeScript } from './musicRuntime.js';
import { normalizeToneModuleSyntax } from './toneModuleSyntax.js';
import { extractInlineJsScriptBodies, injectIntoHtmlHead, parseJsFast, stripLeadingHtmlComments, stripToMarkup } from '../validators/types.js';
import { buildHauteAtelierWrapperStyleBlock, resolveActiveHauteAtelierTheme, type HauteAtelierPolarity, type HauteAtelierSystemId, } from '../../config/HauteAtelierThemes.js';
const STRUDEL_CDN = VENDOR_ASSETS.strudel;
const HYDRA_CDN = VENDOR_ASSETS.hydra;
export const HYDRA_PIECE_PRELUDE = "const go = () => {}; const o = typeof o0 !== 'undefined' ? o0 : undefined;";
const TONE_CDN = VENDOR_ASSETS.tone;
const STRUDEL_SECURITY_HEADERS = SECURITY_HEADERS
  // 'unsafe-eval' is REQUIRED: the strudel runtime transpiles pattern code via
  // new Function — without it the pattern evaluates hollow and plays silence
  // (proven by CSP bisection: every directive variant failed until this).
  // worker-src 'self': the vendored bundle spawns its clockworker from its own
  // /vendor/... URL. connect-src: sample banks stay REMOTE (see #924) — the
  // b-cdn manifests reference audio on raw.githubusercontent.com.
  .replace("script-src 'self' 'wasm-unsafe-eval' 'unsafe-inline'", "script-src 'self' 'wasm-unsafe-eval' 'unsafe-inline' 'unsafe-eval'")
  .replace("connect-src 'none'", "worker-src blob: 'self'; connect-src 'self' https://strudel.b-cdn.net https://raw.githubusercontent.com");
const HYDRA_SECURITY_HEADERS = SECURITY_HEADERS .replace("script-src 'self' 'wasm-unsafe-eval' 'unsafe-inline'", "script-src 'self' 'wasm-unsafe-eval' 'unsafe-inline' 'unsafe-eval'");
const TONE_SECURITY_HEADERS = SECURITY_HEADERS
  .replace("script-src 'self' 'wasm-unsafe-eval' 'unsafe-inline'", "script-src 'self' 'wasm-unsafe-eval' 'unsafe-inline' blob:")
  .replace("connect-src 'none'", "worker-src blob:; connect-src 'self' blob:")
  .replace("media-src 'self'", "font-src 'self'; media-src 'self' data: blob:");
const AUDIO_SCOPE_SCRIPT = `<script>
(function () {
  var scopes = window.__sinterScopes = [];
  var proto = window.AudioNode && window.AudioNode.prototype;
  if (proto && window.AudioDestinationNode) {
    var connect = proto.connect, taps = new WeakMap();
    proto.connect = function (target) {
      var out = connect.apply(this, arguments);
      try {
        if (target instanceof window.AudioDestinationNode) {
          var a = taps.get(target.context);
          if (!a) { a = target.context.createAnalyser(); a.fftSize = 2048; a.smoothingTimeConstant = 0.7; taps.set(target.context, a); scopes.push(a); }
          if (this !== a) connect.call(this, a);
        }
      } catch (e) { /* a scope must never break playback */ }
      return out;
    };
  }
  window.__sinterDrawScope = function (canvas) {
    var g = canvas.getContext('2d'), wave = new Float32Array(2048), spec = new Uint8Array(1024);
    function frame() {
      var cs = (typeof getComputedStyle === 'function' && typeof document !== 'undefined') ? getComputedStyle(document.documentElement) : null;
      var readVar = function (name, fallback) {
        if (!cs) return fallback;
        var val = cs.getPropertyValue(name);
        return val ? val.trim() || fallback : fallback;
      };
      var scopeBg = readVar('--ha-scope-bg', '#020617');
      var scopeInk = readVar('--ha-scope-ink', '#f8fafc');
      var scopeAccent = readVar('--ha-scope-accent', '#8fd2c8');
      var hueStart = parseFloat(readVar('--ha-scope-hue', '200'));
      var hueSpan = parseFloat(readVar('--ha-scope-span', '-166'));
      if (!Number.isFinite(hueStart)) hueStart = 200;
      if (!Number.isFinite(hueSpan)) hueSpan = -166;
      var w = canvas.width, h = canvas.height, rms = 0, live = scopes.filter(function (a) { return a.context.state === 'running'; });
      g.fillStyle = scopeBg; g.fillRect(0, 0, w, h);
      if (live.length) {
        live[0].getFloatTimeDomainData(wave); live[0].getByteFrequencyData(spec);
        for (var i = 0; i < wave.length; i++) rms += wave[i] * wave[i];
        rms = Math.sqrt(rms / wave.length);
      }
      var bars = 64, bw = w / bars;
      for (var b = 0; b < bars; b++) {
        var lo = Math.floor(Math.pow(512, b / bars)), hi = Math.max(lo + 1, Math.floor(Math.pow(512, (b + 1) / bars)));
        var m = 0; for (var k = lo; k < hi; k++) m = Math.max(m, spec[k]);
        var bh = (m / 255) * h * 0.9;
        g.fillStyle = 'hsl(' + (hueStart + (b / bars) * hueSpan) + ',48%,' + (44 + m / 10) + '%)';
        g.fillRect(b * bw + 1, h - bh, bw - 2, bh);
      }
      g.strokeStyle = scopeInk; g.lineWidth = 2; g.beginPath();
      for (var x = 0; x < w; x++) { var y = h / 2 - wave[Math.floor(x / w * wave.length)] * h * 0.45; x ? g.lineTo(x, y) : g.moveTo(x, y); }
      g.stroke();
      var silent = rms < 1e-4;
      g.fillStyle = silent ? scopeInk : scopeAccent; g.globalAlpha = silent ? 0.72 : 1; g.font = '600 ' + Math.max(11, h / 12) + 'px ui-monospace, monospace';
      g.fillText(silent ? 'silent' : 'live audio · rms ' + rms.toFixed(3), 10, Math.max(16, h / 8));
      g.globalAlpha = 1;
      canvas.dataset.audioRms = rms.toFixed(4);
      if (silent) wave.fill(0), spec.fill(0);
      requestAnimationFrame(frame);
    }
    frame();
  };
})();
</script>`;
export type GenericDomain = Extract<EngineDomainString, 'strudel' | 'hydra' | 'tone' | 'shader' | 'revideo' | 'ascii' | 'hyperframes'>;
export interface GenericWrapOptions {
  domain: GenericDomain;
  title?: string;
  autoPlay?: boolean;
  showPreview?: boolean;
  asciiWidth?: number;
  hydraResolution?: { width: number; height: number };
  compositionForeground?: boolean;
  theme?: HauteAtelierSystemId;
  polarity?: HauteAtelierPolarity;
}
export const SINTER_SHELL_MARKER = 'data-sinter-shell="v1"';
export const TONE_DOM_PROXY_SCRIPT = String.raw`<script>(function(){
  if (window.__sinterToneDomProxy) return;
  window.__sinterToneDomProxy = true;
  var origGetById = Document.prototype.getElementById;
  var origQS = Document.prototype.querySelector;
  var sharedCanvas = null;
  var inProxy = false;
  var CANVAS_ID_RE = /^(?:c|canvas|viz|visualizer|stage|field|aurora|scope|screen|visual|bg|backdrop|art|draw|paper)$/i;
  var CANVAS_SUB_RE = /(?:canvas|viz|stage|field|aurora|scope|visual|paper)(?![\w-])/i;
  function fallbackCanvas() {
    var existing = origGetById.call(document, 'paper')
      || origGetById.call(document, 'sinter-tone-visualizer')
      || origGetById.call(document, 'visualizer');
    if (existing) return existing;
    if (!sharedCanvas) {
      sharedCanvas = document.createElement('canvas');
      sharedCanvas.width = 800; sharedCanvas.height = 500; sharedCanvas.style.display = 'none';
      if (document.body) document.body.appendChild(sharedCanvas);
    }
    return sharedCanvas;
  }
  Document.prototype.getElementById = function(id) {
    var el = origGetById.call(this, id);
    if (el || inProxy) return el;
    var key = String(id);
    if (/^sinter-|^tone-artifact-surface$/.test(key)) return null;
    if (CANVAS_ID_RE.test(key) || CANVAS_SUB_RE.test(key)) {
      inProxy = true;
      try { return fallbackCanvas(); } finally { inProxy = false; }
    }
    return null;
  };
  Document.prototype.querySelector = function(sel) {
    var el = origQS.call(this, sel);
    if (el || inProxy) return el;
    var q = String(sel);
    if (/#sinter-|#tone-artifact-surface|\[data-tone-|\[data-sinter-/i.test(q)) return null;
    if (/(?:^|[\s,>+~])canvas(?![\w-])|#(?:viz|c|stage|field|aurora|canvas|visual|screen|paper)(?![\w-])/i.test(q)) {
      inProxy = true;
      try { return fallbackCanvas(); } finally { inProxy = false; }
    }
    return null;
  };
})();</script>`;
export class GenericWrapper {
  private static escapeHTML(value: string): string {
    return value
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');
  }
  private static isHTMLDocument(code: string): boolean {
    const stripped = stripLeadingHtmlComments(code).trim();
    return /^<!doctype\s+html\b/i.test(stripped) || /^<html\b/i.test(stripped) || /<body\b/i.test(stripToMarkup(code));
  }
  private static isHTMLFragment(code: string): boolean {
    if (!/<\/?(?:script|style|button|div|main|section|canvas|audio|body|html)\b/i.test(code)) return false;
    return !this.parsesAsScript(code);
  }
  private static parsesAsScript(code: string): boolean {
    for (const sourceType of ['script', 'module'] as const) {
      try {
        parseJsFast(code, { sourceType, allowAwaitOutsideFunction: true });
        return true;
      } catch {
        // try the next source type
      }
    }
    return false;
  }
  private static extractBodyFragment(html: string): string {
    const body = html.match(/<body\b[^>]*>([\s\S]*?)<\/body>/i)?.[1];
    if (body) return body;
    return html
      .replace(/<!doctype\s+html[^>]*>/gi, '')
      .replace(/<html\b[^>]*>|<\/html>/gi, '')
      .replace(/<head\b[\s\S]*?<\/head>/gi, '')
      .replace(/<body\b[^>]*>|<\/body>/gi, '');
  }
  private static extractInlineScripts(html: string): string[] {
    return extractInlineJsScriptBodies(html)
      .map(s => this.retargetToneDomWrites(s.body))
      .filter(script => script.trim().length > 0)
      .filter(script => !/\bdocument\.write\s*\(/.test(script));
  }
  private static retargetToneDomWrites(script: string): string {
    return script.replace(
      /\bdocument\.(?:body|documentElement)\.innerHTML\b/g,
      "document.getElementById('tone-artifact-surface').innerHTML",
    );
  }
  private static extractToneBpm(code: string): number | null {
    const bpmMatches = [...code.matchAll(/\b(?:Tone\.)?Transport\.bpm\.value\s*=\s*([0-9]+(?:\.[0-9]+)?)/g)];
    const lastBpmMatch = bpmMatches.at(-1);
    if (!lastBpmMatch) return null;
    const bpm = Number(lastBpmMatch[1]);
    if (!Number.isFinite(bpm) || bpm < 30 || bpm > 300) return null;
    return Math.round(bpm);
  }
  private static stripExecutableHTML(fragment: string): string {
    return fragment
      .replace(/<script\b[\s\S]*?<\/script>/gi, '')
      .replace(/<\/?script\b[^>]*>/gi, '')
      .replace(/<style\b[\s\S]*?<\/style>/gi, '')
      .replace(/<\/?(?:html|body)\b[^>]*>/gi, '')
      .trim();
  }
  private static stripLLMToolMarkup(code: string): string {
    return answerCode(code)
      .replace(/<tool_call\b[\s\S]*?<arg_value\b[^>]*>/gi, '')
      .replace(/<\/arg_value>(?:\\n|\s)*<\/tool_call>\s*$/gi, '')
      .replace(/<\/arg_value>[\s\S]*?<\/tool_call>\s*$/gi, '')
      .trim();
  }
  private static extractRevideoLabels(code: string): string[] {
    const labels = [
      ...[...code.matchAll(/<Txt\b[^>]*\btext\s*=\s*(?:\{\s*)?["'`]([^"'`]{2,90})["'`]/g)].map(match => match[1]),
      ...[...code.matchAll(/<Txt\b[^>]*>([^<]{2,90})<\/Txt>/g)].map(match => match[1]),
      ...[...code.matchAll(/["'`]([^"'`]{4,70})["'`]/g)].map(match => match[1]),
    ];
    const blocked = /^(?:@revideo\/|react|typescript|tsx|durationInFrames|width|height|fps|fill|font|fontFamily|layout|center|middle|white|black|transparent)$/i;
    return [...new Set(labels
      .map(label => label.replace(/\s+/g, ' ').trim())
      .filter(label => label.length >= 3 && !blocked.test(label) && !label.includes('@revideo/')))]
      .slice(0, 3);
  }
  static detectDomain(code: string): GenericDomain | null {
    if (this.isHyperframesCode(code)) return 'hyperframes';
    if (this.isStrudelCode(code)) return 'strudel';
    if (this.isHydraCode(code)) return 'hydra';
    if (this.isToneJSCode(code)) return 'tone';
    if (this.isShaderCode(code)) return 'shader';
    if (this.isRevideoCode(code)) return 'revideo';
    if (this.isASCIICode(code)) return 'ascii';
    return null;
  }
  private static isHyperframesCode(code: string): boolean {
    const hasComposition = /data-composition-id/i.test(code);
    const hasClipTiming = /class\s*=\s*["'][^"']*\bclip\b[^"']*["']/i.test(code) && /data-(?:start|duration|track-index)/i.test(code);
    const hasTimeline = /gsap\.(?:timeline|from|to)\s*\(/.test(code) || /window\.__timelines/.test(code);
    return hasComposition && hasClipTiming && hasTimeline;
  }
  private static isStrudelCode(code: string): boolean {
    const strudelPatterns = [
      /\bstack\s*\(/,
      /\bs\s*\(\s*["']/,  // s("bd")
      /\bnote\s*\(/,
      /\bsound\s*\(/,      // Strudel v2
      /\|>/,               // Strudel v2 pipe operator
      /\bstruct\s*\(/,     // Strudel v2
      /\.cpm\s*\(/,
      /\.fast\s*\(/,
      /\.slow\s*\(/,
    ];
    return strudelPatterns.some(p => p.test(code)) && !code.includes('function setup()') && !code.includes('void main()');
  }
  private static isHydraCode(code: string): boolean {
    const hydraPatterns = [
      /\bosc\s*\(/,
      /\bshape\s*\(/,
      /\bnoise\s*\(/,
      /\bvoronoi\s*\(/,
      /\.kaleid\s*\(/,
      /\.colorama\s*\(/,
      /\.modulate\s*\(/,
      /\.out\s*\(\s*o\d/,
      /\brender\s*\(/,
    ];
    return hydraPatterns.filter(p => p.test(code)).length >= 2;
  }
  private static isToneJSCode(code: string): boolean {
    const tonePatterns = [
      /\bTone\./,
      /\bSynth\b/,
      /\bPolySynth\b/,
      /\bMembraneSynth\b/,
      /\bReverb\b/,
      /\bDelay\b/,
      /\bTransport\b/,
      /\bSequence\b/,
      /\bPattern\b/,
      /\btriggerAttackRelease\b/,
    ];
    return tonePatterns.some(p => p.test(code));
  }
  private static isShaderCode(code: string): boolean {
    const hasVoidMain = /void\s+main\s*\(/.test(code);
    const hasFragColor = /gl_FragColor|out\s+vec4\s+fragColor/.test(code);
    const hasUniforms = /uniform\s+(vec2|vec3|vec4|float|int|mat)/.test(code);
    const hasPrecision = /precision\s+(highp|mediump|lowp)\s+float/.test(code);
    const glslIndicators = [hasVoidMain, hasFragColor, hasUniforms, hasPrecision] .filter(Boolean).length;
    return glslIndicators >= 2 && !code.includes('function setup()') && !code.includes('function draw()');
  }
  private static isRevideoCode(code: string): boolean {
    return /@revideo\/(core|2d)|\bmakeScene\s*\(|\bcreateRef\s*(?:<|\()|from\s+['"]@revideo\//.test(code);
  }
  private static isASCIICode(code: string): boolean {
    const lines = code.split('\n');
    const nonEmptyLines = lines.filter((line) => line.trim().length > 0);
    const hasMultipleLines = nonEmptyLines.length >= 3;
    const artChars = code.match(/[█▓▒░@#%*+=~^_/\\|(){}[\].,:;'"-]/g)?.length ?? 0;
    const visibleChars = code.replace(/\s/g, '').length || 1;
    const hasAsciiArtDensity = artChars >= 8 && artChars / visibleChars > 0.35;
    const noJSFunctions = !/\b(function|const|let|var|import|export)\b/.test(code);
    const noHTMLTags = !/<[a-z][\s\S]*>/i.test(code);
    return hasMultipleLines && hasAsciiArtDensity && noJSFunctions && noHTMLTags;
  }
  static wrap(code: string, options: GenericWrapOptions): string {
    const { domain } = options;
    const active = resolveActiveHauteAtelierTheme({ system: options.theme, polarity: options.polarity });
    switch (domain) {
      case 'strudel':
        return this.wrapStrudel(code, options.autoPlay ?? false, active);
      case 'hydra':
        return this.wrapHydra(code, options.hydraResolution ?? { width: 1280, height: 720 }, active);
      case 'tone':
        return this.wrapToneJS(code, active);
      case 'shader':
        return this.wrapShader(code, active);
      case 'revideo':
        return this.wrapRevideo(code, options.showPreview ?? false, active);
      case 'hyperframes':
        return this.wrapHyperframes(code, options.title ?? 'HyperFrames Preview', active);
      case 'ascii':
        return this.wrapASCII(code, options.asciiWidth ?? 60, options.compositionForeground ?? false, options.title, active);
      default:
        throw new Error(`Unknown domain: ${domain}`);
    }
  }
  private static wrapStrudel(
    code: string, _autoPlay = false, active = resolveActiveHauteAtelierTheme(),
  ): string {
    code = transliterateTypography(code);
    const visibleCode = this.escapeHTML(code);
    const haStyle = buildHauteAtelierWrapperStyleBlock(active.system, active.polarity);
    return `<!DOCTYPE html>
<html lang="en">
<head>
    <meta charset="UTF-8">
    <meta name="viewport" content="width=device-width, initial-scale=1.0">
    ${STRUDEL_SECURITY_HEADERS.trim()}
    <title>Strudel Pattern</title>
    ${AUDIO_SCOPE_SCRIPT}
    <script src="${STRUDEL_CDN}"></script>
    ${musicRuntimeScript()}
    ${haStyle}
    <style>
        * { box-sizing: border-box; }
        body {
            margin: 0;
            background: var(--ha-bg);
            background-image: var(--ha-weave), var(--ha-grain);
            color: var(--ha-text);
            font-family: var(--ha-font-mono);
            padding: 20px;
            min-height: 100vh;
        }
        [data-strudel-source-code] { min-height: 320px; margin: 0 0 14px; white-space: pre-wrap; word-break: break-word; color: var(--ha-text); background: var(--ha-shell); border: 1px solid var(--ha-line-strong); border-radius: var(--ha-radius); box-shadow: var(--ha-rabbet); padding: 16px; line-height: 1.5; }
        #sinter-strudel-play { display: block; width: 100%; margin: 0 0 12px; padding: 16px 20px; font: 700 17px var(--ha-font-display); letter-spacing: .03em; color: var(--ha-action-ink); background: linear-gradient(135deg, var(--ha-action-hi), var(--ha-action)); border: 1px solid var(--ha-action-deep); border-radius: var(--ha-radius-sm); box-shadow: var(--ha-rabbet); cursor: pointer; }
        #sinter-strudel-play:hover { filter: brightness(1.06); }
        #sinter-strudel-status { color: var(--ha-accent); font-size: 13px; margin: 0 0 12px; }
        .hint { margin: 0 0 12px; color: var(--ha-muted); font-family: var(--ha-font-body); }
        .eyebrow { color: var(--ha-accent); font-size: 12px; font-weight: 800; letter-spacing: .16em; text-transform: uppercase; margin-bottom: 10px; }
        @media (max-width: 860px) { [data-strudel-editor-shell] { grid-template-columns: 1fr; } }
    </style>
</head>
<body data-sinter-theme="${active.system}" data-sinter-mode="${active.polarity}">
    <h3 style="color: var(--ha-accent); font-family: var(--ha-font-display); margin-bottom: 8px;">Strudel Live Coding Pattern</h3>
    <p class="hint">Tap the play button — browser audio needs exactly one tap, then it runs on its own.</p>
    <button id="sinter-strudel-play" type="button" aria-label="Play pattern">&#9654; Play</button>
    <canvas id="sinter-audio-scope" width="1200" height="220" style="display:block;width:100%;height:160px;margin:0 0 12px;border-radius:var(--ha-radius);border:1px solid var(--ha-line-strong);"></canvas>
    <pre data-strudel-source-code><code>${visibleCode}</code></pre>
    <div id="sinter-strudel-status" role="status">Loading samples…</div>
    <script>
      (function () {
        window.__sinterDrawScope(document.getElementById('sinter-audio-scope'));
        var btn = document.getElementById('sinter-strudel-play');
        var status = document.getElementById('sinter-strudel-status');
        var ready = false;
        var bootFailed = false;
        // (shims removed — see artwork tail-strip above)
        // One boot shared with the judge's renderer: the music runtime
        // (musicRuntime.ts) starts Strudel and loads the sample banks.
        var booted = window.__sinterStrudelBoot || Promise.reject(new Error('music runtime did not start Strudel'));
        // Generated pieces often END with invented .start()/.out() calls. A
        // trailing .out() routes a pattern away from superdough (silence), so
        // strip it; invented tempo methods are no-ops in the music runtime. The JSON embed escapes < as \u003c so an
        // artwork containing a script-close tag (comment/prose) cannot
        // terminate the page's script early (H5).
        var artwork = ${JSON.stringify(code).replace(/</g, '\\u003c')}
          .replace(/\\s*\\.\\s*start\\s*\\(\\s*\\)\\s*;?\\s*$/, '')
          .replace(/\\s*\\.\\s*tempo\\s*\\([^)]*\\)\\s*;?\\s*$/, '')
          // A trailing .out() is Kabelsalat's signal-output method; on a Strudel
          // pattern it routes away from superdough and the piece is silent.
          .replace(/\\s*\\.\\s*out\\s*\\(\\s*\\)\\s*;?\\s*$/, '');
        booted.then(function () { ready = true; status.textContent = 'Ready.'; })
          .catch(function (err) { bootFailed = true; console.warn('Strudel boot error:', err); status.textContent = 'Boot error: ' + (err && err.message ? err.message : err); });
        btn.addEventListener('click', function () {
          // A failed boot stays failed; only a boot still running asks for patience.
          if (!ready) { if (!bootFailed) status.textContent = 'Still booting — try again in a second.'; return; }
          try {
            // Chrome autoplay policy: the context must resume inside the
            // gesture handler, before any async work.
            var ctx = strudel.getAudioContext();
            if (ctx && ctx.state === 'suspended') { ctx.resume(); }
            strudel.evaluate(artwork).then(function (pattern) {
              // Strudel's REPL catches a pattern error itself, logs it, and
              // resolves with no pattern: that is not playing.
              if (!pattern) throw new Error('the pattern did not evaluate');
              btn.innerHTML = '&#9632; Stop';
              status.textContent = 'Playing.';
              btn.onclick = function () { try { strudel.hush(); } catch (err) { console.debug('[sinter] best-effort step failed (src/core/wrappers/GenericWrapper.ts):', err); } btn.innerHTML = '&#9654; Play'; status.textContent = 'Stopped.'; btn.onclick = null; };
            }).catch(function (err) {
              console.error('Strudel playback error:', err);
              status.textContent = 'Playback error: ' + (err && err.message ? err.message : err);
            });
          } catch (err) {
            console.error('Strudel playback error:', err);
            status.textContent = 'Playback error: ' + (err && err.message ? err.message : err);
          }
        });
      })();
    </script>
</body>
</html>`;
  }
  private static wrapHydra(
    code: string, resolution: { width: number; height: number }, active = resolveActiveHauteAtelierTheme(),
  ): string {
    const safeCode = scriptSafe(code.replace(/\brender\s*\(\s*\)/g, 'render(o0)'));
    const haStyle = buildHauteAtelierWrapperStyleBlock(active.system, active.polarity);
    return `<!DOCTYPE html>
<html lang="en">
<head>
    <meta charset="UTF-8">
    <meta name="viewport" content="width=device-width, initial-scale=1.0">
    ${HYDRA_SECURITY_HEADERS.trim()}
    <title>Hydra Visual Synthesizer</title>
    <script src="${HYDRA_CDN}"></script>
    ${haStyle}
    <style>
        body {
            margin: 0;
            background: var(--ha-deep);
            overflow: hidden;
            display: flex;
            justify-content: center;
            align-items: center;
            min-height: 100vh;
        }
        canvas {
            width: 100vw;
            height: 100vh;
            display: block;
            object-fit: cover;
        }
        #error {
            position: absolute;
            top: 50%;
            left: 50%;
            transform: translate(-50%, -50%);
            color: var(--ha-text);
            font-family: var(--ha-font-mono);
            background: var(--ha-shell);
            border: 1px solid var(--ha-line-strong);
            padding: 20px;
            border-radius: var(--ha-radius);
            box-shadow: var(--ha-rabbet);
            display: none;
            max-width: 80%;
        }
    </style>
</head>
<body data-sinter-theme="${active.system}" data-sinter-mode="${active.polarity}">
    <canvas id="hydra-canvas"></canvas>
    <div id="error"></div>
    <script>
        const canvas = document.getElementById('hydra-canvas');
        const errorDiv = document.getElementById('error');

        try {
            const hydraWidth = window.innerWidth || ${resolution.width};
            const hydraHeight = window.innerHeight || ${resolution.height};
            canvas.width = hydraWidth;
            canvas.height = hydraHeight;

            // Signal that hydra is initialized and ready to render.
            window.__hydraReady = true;
            window.__hydraWidth = hydraWidth;
            window.__hydraHeight = hydraHeight;

            const hydra = new Hydra({
                canvas: canvas,
                detectAudio: false,
                enableStreamCapture: false,
                width: hydraWidth,
                height: hydraHeight
            });

            // Expose hydra globally so waitForFirstFrame can read pixel data.
            window.hydra = hydra;

            // Call setResolution synchronously after construction so all
            // internal buffers are allocated at the correct size.
            if (typeof setResolution === 'function') {
                setResolution(hydraWidth, hydraHeight);
            }

            window.addEventListener('resize', () => {
                const nextWidth = window.innerWidth || ${resolution.width};
                const nextHeight = window.innerHeight || ${resolution.height};
                canvas.width = nextWidth;
                canvas.height = nextHeight;
                window.__hydraWidth = nextWidth;
                window.__hydraHeight = nextHeight;
                if (typeof setResolution === 'function') setResolution(nextWidth, nextHeight);
            });
            ${HYDRA_PIECE_PRELUDE}

            ${safeCode}

        } catch (err) {
            console.error('Hydra error:', err);
            errorDiv.style.display = 'block';
            errorDiv.textContent = '';
            const strong = document.createElement('strong');
            strong.textContent = 'Hydra Error:';
            errorDiv.appendChild(strong);
            errorDiv.appendChild(document.createElement('br'));
            errorDiv.appendChild(document.createTextNode(err && err.message ? err.message : String(err)));
            setTimeout(() => { throw err; }, 0);
        }
    </script>
</body>
</html>`;
  }
  private static wrapShader(code: string, active = resolveActiveHauteAtelierTheme()): string {
    const normalizedCode = this.normalizeShaderForWebGL(code);
    const isGlsl300 = /^\s*#version\s+300\s+es\b/m.test(normalizedCode);
    const haStyle = buildHauteAtelierWrapperStyleBlock(active.system, active.polarity);
    return `<!DOCTYPE html>
<html lang="en">
<head>
    <meta charset="UTF-8">
    <meta name="viewport" content="width=device-width, initial-scale=1.0">
    ${SECURITY_HEADERS.trim()}
    <title>GLSL Shader</title>
    ${haStyle}
    <style>
        body { margin: 0; overflow: hidden; background: var(--ha-deep); }
        canvas { display: block; width: 100vw; height: 100vh; }
    </style>
</head>
<body data-sinter-theme="${active.system}" data-sinter-mode="${active.polarity}">
    <canvas id="glCanvas"></canvas>
    <script>
        const canvas = document.getElementById('glCanvas');
        const glOpts = { preserveDrawingBuffer: true };
        const gl = (${isGlsl300 ? 'true' : 'false'} ? canvas.getContext('webgl2', glOpts) : (canvas.getContext('webgl2', glOpts) || canvas.getContext('webgl', glOpts))) || canvas.getContext('webgl', glOpts);

        if (!gl) {
            throw new Error('WebGL not supported');
        }
        const usingWebGL2 = typeof WebGL2RenderingContext !== 'undefined' && gl instanceof WebGL2RenderingContext;

        function resize() {
            canvas.width = window.innerWidth;
            canvas.height = window.innerHeight;
            gl.viewport(0, 0, canvas.width, canvas.height);
        }
        window.addEventListener('resize', resize);
        resize();

        const fsSource = ${scriptString(normalizedCode)};
        const fragmentIs300 = usingWebGL2 && /^\\s*#version\\s+300\\s+es\\b/m.test(fsSource);
        const vsSource = fragmentIs300
            ? \`#version 300 es\nin vec4 aVertexPosition;\nvoid main() { gl_Position = aVertexPosition; }\`
            : \`attribute vec4 aVertexPosition; void main() { gl_Position = aVertexPosition; }\`;

        function loadShader(gl, type, source) {
            const shader = gl.createShader(type);
            gl.shaderSource(shader, source);
            gl.compileShader(shader);
            if (!gl.getShaderParameter(shader, gl.COMPILE_STATUS)) {
                const info = gl.getShaderInfoLog(shader) || 'unknown compile error';
                console.error('Shader compile error:', info);
                gl.deleteShader(shader);
                throw new Error('Shader compile error: ' + info);
            }
            return shader;
        }

        const vertexShader = loadShader(gl, gl.VERTEX_SHADER, vsSource);
        const fragmentShader = loadShader(gl, gl.FRAGMENT_SHADER, fsSource);

        const shaderProgram = gl.createProgram();
        gl.attachShader(shaderProgram, vertexShader);
        gl.attachShader(shaderProgram, fragmentShader);
        gl.linkProgram(shaderProgram);

        if (!gl.getProgramParameter(shaderProgram, gl.LINK_STATUS)) {
            const info = gl.getProgramInfoLog(shaderProgram) || 'unknown link error';
            console.error('Program link error:', info);
            throw new Error('Program link error: ' + info);
        }
        const positions = new Float32Array([-1.0, 1.0, 1.0, 1.0, -1.0, -1.0, 1.0, -1.0]);
        const positionBuffer = gl.createBuffer();
        gl.bindBuffer(gl.ARRAY_BUFFER, positionBuffer);
        gl.bufferData(gl.ARRAY_BUFFER, positions, gl.STATIC_DRAW);

        const vertexPosition = gl.getAttribLocation(shaderProgram, 'aVertexPosition');
        gl.enableVertexAttribArray(vertexPosition);
        gl.vertexAttribPointer(vertexPosition, 2, gl.FLOAT, false, 0, 0);

        const uResolution = gl.getUniformLocation(shaderProgram, 'u_resolution');
        const uTime = gl.getUniformLocation(shaderProgram, 'u_time');
        const uMouse = gl.getUniformLocation(shaderProgram, 'u_mouse');
        const uBeat = gl.getUniformLocation(shaderProgram, 'u_beat');

        let mouseX = 0, mouseY = 0;
        canvas.addEventListener('mousemove', (e) => {
            mouseX = e.clientX;
            mouseY = canvas.height - e.clientY;
        });

        let startTime = Date.now();
        function render() {
            const time = (Date.now() - startTime) / 1000;
            gl.useProgram(shaderProgram);
            gl.uniform2f(uResolution, canvas.width, canvas.height);
            gl.uniform1f(uTime, time);
            gl.uniform2f(uMouse, mouseX, mouseY);
            gl.uniform1f(uBeat, (window.sinterSignal && window.sinterSignal.beat) || 0);
            gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
            requestAnimationFrame(render);
        }
        render();
    </script>
</body>
</html>`;
  }
  private static normalizeShaderForWebGL(code: string): string {
    let normalized = expandShaderChunks(code)
      .replace(/\biTime\b/g, 'u_time')
      .replace(/\biResolution\b/g, 'u_resolution');
    for (const [bare, host] of [['time', 'u_time'], ['resolution', 'u_resolution'], ['mouse', 'u_mouse']]) {
      const declaresBare = new RegExp(`\\buniform\\s+(?:(?:lowp|mediump|highp)\\s+)?\\w+\\s+${bare}\\s*;`).test(normalized);
      const declaresHost = new RegExp(`\\buniform\\s+(?:(?:lowp|mediump|highp)\\s+)?\\w+\\s+${host}\\s*;`).test(normalized);
      if (declaresBare && !declaresHost) {
        normalized = normalized.replace(new RegExp(`\\b${bare}\\b`, 'g'), host);
      }
    }
    const isGlsl300 = /^\s*#version\s+300\s+es\b/m.test(normalized) || /\bout\s+(?:(?:lowp|mediump|highp)\s+)?vec4\s+[A-Za-z_$][\w$]*\s*;/.test(normalized);
    if (isGlsl300 && !/^\s*#version\s+300\s+es\b/m.test(normalized)) {
      normalized = `#version 300 es\n${normalized}`;
    }
    if (!/^\s*precision\s+(?:lowp|mediump|highp)\s+float\s*;/m.test(normalized)) {
      if (/^\s*#version\s+300\s+es\b/m.test(normalized)) {
        normalized = normalized.replace(/^(\s*#version\s+300\s+es[^\n]*\n?)/m, '$1precision highp float;\n');
      } else {
        normalized = `precision mediump float;\n${normalized}`;
      }
    }
    if (!/\bvoid\s+main\s*\(/.test(normalized) && /\bvoid\s+mainImage\s*\(/.test(normalized)) {
      const outMatch = normalized.match(/\bout\s+(?:(?:lowp|mediump|highp)\s+)?vec4\s+([A-Za-z_$][\w$]*)\s*;/);
      if (outMatch) {
        normalized += `\nvoid main() { mainImage(${outMatch[1]}, gl_FragCoord.xy); }\n`;
      } else if (isGlsl300) {
        normalized = normalized.replace(/^(\s*#version\s+300\s+es[^\n]*\n?)/m, '$1out vec4 __sinterFragColor;\n');
        normalized += '\nvoid main() { mainImage(__sinterFragColor, gl_FragCoord.xy); }\n';
      } else {
        normalized += '\nvoid main() { mainImage(gl_FragColor, gl_FragCoord.xy); }\n';
      }
    }
    return normalized;
  }
  private static wrapRevideo(
    code: string, _showPreview = false, active = resolveActiveHauteAtelierTheme(),
  ): string {
    const escaped = this.escapeHTML(code);
    const haStyle = buildHauteAtelierWrapperStyleBlock(active.system, active.polarity);
    const durationMatch = code.match(/durationInFrames[=:]\s*(\d+)/);
    const fpsMatch = code.match(/fps[=:]\s*(\d+)/);
    const widthMatch = code.match(/width[=:]\s*(\d+)/);
    const heightMatch = code.match(/height[=:]\s*(\d+)/);
    const duration = durationMatch ? parseInt(durationMatch[1]) : 150;
    const fps = fpsMatch ? parseInt(fpsMatch[1]) : 30;
    const width = widthMatch ? parseInt(widthMatch[1]) : 1920;
    const height = heightMatch ? parseInt(heightMatch[1]) : 1080;
    const durationSec = (duration / fps).toFixed(1);
    const labels = this.extractRevideoLabels(code);
    const title = this.escapeHTML(labels[0] ?? 'Revideo scene');
    const subtitle = this.escapeHTML(labels[1] ?? 'Generated motion timeline');
    const caption = this.escapeHTML(labels[2] ?? 'Not rendered: a stand-in drawn from the scene code');
    return `<!DOCTYPE html>
<html lang="en">
<head>
    <meta charset="UTF-8">
    <meta name="viewport" content="width=device-width, initial-scale=1.0">
    ${SECURITY_HEADERS.trim()}
    <title>Revideo Composition</title>
    ${haStyle}
    <style>
        * { box-sizing: border-box; }
        body { margin: 0; min-height: 100vh; background: var(--ha-bg); background-image: var(--ha-weave), var(--ha-grain); color: var(--ha-text); font-family: var(--ha-font-body); }
        main { width: min(1180px, calc(100vw - 32px)); margin: 0 auto; padding: 28px 0 36px; }
        .header { display: flex; justify-content: space-between; gap: 1rem; align-items: center; margin-bottom: 18px; flex-wrap: wrap; }
        .badge {
            display: inline-block;
            padding: 4px 10px;
            border-radius: var(--ha-radius-sm);
            border: 1px solid var(--ha-line-strong);
            background: var(--ha-surface-2);
            color: var(--ha-accent);
            font-family: var(--ha-font-mono);
            font-size: 0.78rem;
            margin-right: 0.5rem;
        }
        .meta { display: flex; gap: 1rem; flex-wrap: wrap; color: var(--ha-muted); font: 12px/1.4 var(--ha-font-mono); }
        .meta-value { color: var(--ha-text); font-weight: 700; }
        [data-revideo-timeline-preview] { display: grid; gap: 16px; }
        .revideo-stage { position: relative; aspect-ratio: ${width} / ${height}; min-height: 320px; overflow: hidden; border-radius: var(--ha-radius-sm); border: 1px solid var(--ha-line-strong); background: var(--ha-deep); display: grid; grid-template-rows: auto 1fr auto; }
        .sheet-head { display: flex; justify-content: space-between; gap: 12px; padding: 12px 16px; border-bottom: 1px solid var(--ha-line-strong); font: 600 11px/1.2 var(--ha-font-mono); text-transform: uppercase; letter-spacing: .08em; color: var(--ha-muted); }
        .sheet-body { display: grid; grid-template-columns: 1.5fr 1fr; gap: 18px; padding: 22px 18px; align-content: center; }
        .sheet-title h1 { margin: 8px 0 0; font-family: var(--ha-font-display); font-size: clamp(28px, 4.4vw, 56px); line-height: .96; letter-spacing: -.03em; color: var(--ha-text); }
        .subtitle { margin-top: 10px; color: var(--ha-muted); font-size: clamp(14px, 1.5vw, 19px); font-weight: 500; }
        .caption { margin-top: 6px; color: var(--ha-dim); font: 12px/1.4 var(--ha-font-mono); }
        .sheet-spec { border-left: 1px solid var(--ha-line-strong); padding-left: 16px; display: grid; gap: 8px; align-content: start; font: 12px/1.4 var(--ha-font-mono); color: var(--ha-text); }
        .sheet-spec div { display: flex; justify-content: space-between; border-bottom: 1px dashed var(--ha-line); padding-bottom: 4px; }
        .contact-strip { display: grid; grid-template-columns: repeat(4, 1fr); border-top: 1px solid var(--ha-line-strong); }
        .contact-cell { padding: 12px 14px; border-right: 1px solid var(--ha-line); font: 11px/1.3 var(--ha-font-mono); color: var(--ha-dim); display: grid; gap: 6px; }
        .contact-cell:last-child { border-right: 0; }
        .contact-frame { height: 42px; border: 1px dashed var(--ha-line-strong); background: var(--ha-slab-sunken); display: grid; place-items: center; font-size: 10px; color: var(--ha-muted); }
        .timeline { position: relative; height: 54px; border: 1px solid var(--ha-line-strong); border-radius: var(--ha-radius-sm); background: var(--ha-shell); overflow: hidden; }
        .track { position: absolute; left: 16px; right: 16px; top: 18px; height: 6px; background: var(--ha-accent); }
        .ticks { position: absolute; left: 16px; right: 16px; bottom: 10px; display: grid; grid-template-columns: repeat(8, 1fr); color: var(--ha-dim); font: 10px var(--ha-font-mono); }
        .timeline-playhead { position: absolute; top: 8px; bottom: 8px; width: 2px; background: var(--ha-text); animation: revideo-playhead ${durationSec}s linear infinite; }
        .frame-readout { position: absolute; right: 16px; top: 28px; color: var(--ha-muted); font: 11px var(--ha-font-mono); }
        .tag-rect { display: inline-block; padding: 3px 8px; border: 1px solid var(--ha-line-strong); border-radius: var(--ha-radius-sm); font: 600 11px var(--ha-font-mono); text-transform: uppercase; letter-spacing: .06em; color: var(--ha-text); background: var(--ha-shell); }
        details { margin-top: 16px; border: 1px solid var(--ha-line-strong); border-radius: var(--ha-radius-sm); background: var(--ha-shell); }
        summary { cursor: pointer; padding: 12px 14px; color: var(--ha-accent); font: 700 12px var(--ha-font-mono); }
        pre { white-space: pre-wrap; word-wrap: break-word; margin: 0; padding: 0 14px 14px; overflow-x: auto; color: var(--ha-text); font: 12px/1.5 var(--ha-font-mono); }
        .note { color: var(--ha-muted); font: 12px/1.4 var(--ha-font-mono); margin-top: 8px; }
        @keyframes revideo-playhead { from { left: 16px; } to { left: calc(100% - 16px); } }
    </style>
</head>
<body data-sinter-theme="${active.system}" data-sinter-mode="${active.polarity}">
    <main data-revideo-timeline-preview>
        <div class="header">
            <div>
                <span class="tag-rect">Revideo</span>
                <span class="tag-rect">Unrendered source</span>
            </div>
            <div class="meta">
                <div>Duration: <span class="meta-value">${durationSec}s</span> (${duration} frames @ ${fps}fps)</div>
                <div>Resolution: <span class="meta-value">${width}×${height}</span></div>
            </div>
        </div>
        <section class="revideo-stage" aria-label="Unrendered Revideo contact-sheet diagnostic">
            <div class="sheet-head"><span>CONTACT SHEET · DIAGNOSTIC ONLY</span><span>${width}×${height} · ${fps} FPS</span></div>
            <div class="sheet-body">
                <div class="sheet-title">
                    <span class="tag-rect">No rendered frames</span>
                    <h1>${title}</h1>
                    <div class="subtitle">${subtitle}</div>
                    <div class="caption">${caption}</div>
                </div>
                <aside class="sheet-spec">
                    <div><span>DURATION</span><span>${durationSec}s</span></div>
                    <div><span>FRAMES</span><span>${duration}f</span></div>
                    <div><span>RATE</span><span>${fps} fps</span></div>
                    <div><span>RASTER</span><span>${width}×${height}</span></div>
                </aside>
            </div>
            <div class="contact-strip">
                <div class="contact-cell"><div class="contact-frame">NO FRAME</div><span>F000 · 0.00s</span></div>
                <div class="contact-cell"><div class="contact-frame">NO FRAME</div><span>F${String(Math.round(duration * 0.33)).padStart(3, '0')} · ${(Number(durationSec) * 0.33).toFixed(2)}s</span></div>
                <div class="contact-cell"><div class="contact-frame">NO FRAME</div><span>F${String(Math.round(duration * 0.66)).padStart(3, '0')} · ${(Number(durationSec) * 0.66).toFixed(2)}s</span></div>
                <div class="contact-cell"><div class="contact-frame">NO FRAME</div><span>F${String(duration).padStart(3, '0')} · ${durationSec}s</span></div>
            </div>
        </section>
        <section class="timeline" aria-label="Timeline marker">
            <div class="track"></div>
            <div class="timeline-playhead"></div>
            <div class="ticks"><span>0f</span><span>${Math.round(duration * .14)}f</span><span>${Math.round(duration * .28)}f</span><span>${Math.round(duration * .42)}f</span><span>${Math.round(duration * .56)}f</span><span>${Math.round(duration * .70)}f</span><span>${Math.round(duration * .84)}f</span><span>${duration}f</span></div>
            <div class="frame-readout">source-only ${duration} frames</div>
        </section>
        <p class="note">Not rendered. This contact sheet reports scene metadata only — inspect the source below.</p>
        <details open>
            <summary>Source code and export details</summary>
            <pre><code>${escaped}</code></pre>
        </details>
    </main>
</body>
</html>`;
  }
  private static wrapHyperframes(
    code: string, title = 'HyperFrames Preview', active = resolveActiveHauteAtelierTheme(),
  ): string {
    const escapedSource = this.escapeHTML(code);
    const previewCode = this.injectHyperframesPreviewRunner(this.vendoredStageScripts(code));
    const escapedSrcdoc = previewCode
      .replace(/&/g, '&amp;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;');
    const compositionId = code.match(/data-composition-id\s*=\s*["']([^"']+)["']/i)?.[1] ?? 'composition';
    const width = code.match(/data-width\s*=\s*["']?(\d+)/i)?.[1] ?? '1920';
    const height = code.match(/data-height\s*=\s*["']?(\d+)/i)?.[1] ?? '1080';
    const clipCount = (code.match(/class\s*=\s*["'][^"']*\bclip\b[^"']*["']/gi) ?? []).length;
    const timelineCount = (code.match(/gsap\.(?:timeline|from|to)\s*\(/g) ?? []).length;
    const safeTitle = this.escapeHTML(title);
    const safeCompositionId = this.escapeHTML(compositionId);
    const haStyle = buildHauteAtelierWrapperStyleBlock(active.system, active.polarity);
    return `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8">
  <meta name="viewport" content="width=device-width, initial-scale=1.0">
  <title>${safeTitle}</title>
  ${haStyle}
  <style>
    * { box-sizing: border-box; }
    body { margin: 0; min-height: 100vh; background: var(--ha-bg); background-image: var(--ha-weave), var(--ha-grain); color: var(--ha-text); font-family: var(--ha-font-body); }
    [data-hyperframes-preview-shell] { width: min(1180px, calc(100vw - 32px)); margin: 0 auto; padding: 28px 0 36px; display: grid; gap: 16px; }
    .hyperframes-header { display: flex; justify-content: space-between; align-items: flex-start; gap: 16px; }
    .eyebrow { display: inline-flex; align-items: center; gap: 8px; border: 1px solid var(--ha-line-strong); background: var(--ha-surface-2); color: var(--ha-accent); border-radius: var(--ha-radius-sm); padding: 5px 10px; font-family: var(--ha-font-mono); font-size: 12px; font-weight: 700; letter-spacing: .12em; text-transform: uppercase; }
    h1 { margin: 10px 0 0; font-family: var(--ha-font-display); font-size: clamp(34px, 5.6vw, 68px); line-height: .96; letter-spacing: -.04em; color: var(--ha-text); }
    .summary { color: var(--ha-muted); max-width: 56ch; line-height: 1.55; }
    .meta { display: flex; flex-wrap: wrap; gap: 8px; justify-content: flex-end; color: var(--ha-muted); font: 12px/1.4 var(--ha-font-mono); }
    .pill { border: 1px solid var(--ha-line-strong); border-radius: var(--ha-radius-sm); background: var(--ha-shell); padding: 5px 10px; color: var(--ha-text); }
    .hyperframes-stage-wrap { border: 1px solid var(--ha-line-strong); border-radius: var(--ha-radius); overflow: hidden; background: var(--ha-slab-1); box-shadow: var(--ha-rabbet); }
    .hyperframes-stage { display: block; width: 100%; aspect-ratio: ${width} / ${height}; min-height: 420px; border: 0; background: var(--ha-deep); }
    .timeline { position: relative; height: 72px; border: 1px solid var(--ha-line-strong); border-radius: var(--ha-radius); background: var(--ha-shell); box-shadow: var(--ha-rabbet); overflow: hidden; }
    .timeline-label { position: absolute; left: 18px; top: 12px; color: var(--ha-accent); font: 11px var(--ha-font-mono); }
    .track { position: absolute; left: 18px; right: 18px; top: 34px; height: 10px; border-radius: var(--ha-radius-sm); background: linear-gradient(90deg, var(--ha-accent), var(--ha-action)); }
    .playhead { position: absolute; top: 14px; bottom: 12px; width: 3px; border-radius: 2px; background: var(--ha-text); animation: hf-playhead 5s linear infinite; }
    .note { color: var(--ha-muted); font-size: 12px; margin: 0; }
    details { border: 1px solid var(--ha-line-strong); border-radius: var(--ha-radius); background: var(--ha-shell); box-shadow: var(--ha-rabbet); }
    summary { cursor: pointer; padding: 14px 16px; color: var(--ha-accent); font-weight: 700; }
    pre { white-space: pre-wrap; word-break: break-word; margin: 0; padding: 0 16px 16px; max-height: 320px; overflow: auto; color: var(--ha-text); font: 12px/1.5 var(--ha-font-mono); }
    @keyframes hf-playhead { from { left: 18px; } to { left: calc(100% - 18px); } }
    @media (max-width: 820px) { .hyperframes-header { display: grid; } .meta { justify-content: flex-start; } .hyperframes-stage { min-height: 280px; } }
  </style>
</head>
<body data-sinter-theme="${active.system}" data-sinter-mode="${active.polarity}">
  <main data-hyperframes-preview-shell ${SINTER_SHELL_MARKER}>
    <section class="hyperframes-stage-wrap" aria-label="Rendered HyperFrames stage preview">
      <iframe class="hyperframes-stage" title="HyperFrames rendered stage" srcdoc="${escapedSrcdoc}" sandbox="allow-scripts"></iframe>
    </section>
    <section class="hyperframes-header">
      <div>
        <div class="eyebrow">HyperFrames composition</div>
        <h1>${safeTitle}</h1>
        <p class="summary">A browser-visible composition preview for HTML + GSAP assets. The generated stage stays live above; export/render details stay available without dominating the artist-facing view.</p>
      </div>
      <div class="meta" aria-label="HyperFrames metadata">
        <span class="pill">id: ${safeCompositionId}</span>
        <span class="pill">${clipCount} clips</span>
        <span class="pill">${timelineCount} timeline calls</span>
        <span class="pill">${width}×${height}</span>
      </div>
    </section>
    <section class="timeline" aria-label="HyperFrames timeline preview">
      <div class="timeline-label">GSAP timeline / export preview</div>
      <div class="track"></div>
      <div class="playhead"></div>
    </section>
    <p class="note">Use @hyperframes/producer / Exporter.exportVideo() for final MP4 output. This shell is for quick visual inspection inside Studio.</p>
    <details>
      <summary>Source code and export details</summary>
      <pre><code>${escapedSource}</code></pre>
    </details>
  </main>
</body>
</html>`;
}
  private static vendoredStageScripts(code: string): string {
    const scriptSrc = /<script\b[^>]*\bsrc\s*=\s*(["'])(.*?)\1/gi;
    const vendored = (src: string) => vendorPathForUrl(src.trim());
    const stage = code.replace(scriptSrc, (tag, quote: string, src: string) => {
      const local = vendored(src);
      return local ? tag.replace(`${quote}${src}${quote}`, () => `${quote}${local}${quote}`) : tag;
    });
    if ([...code.matchAll(scriptSrc)].some(match => vendored(match[2]) === VENDOR_ASSETS.gsap)) return stage;
    const gsap = `<script src="${VENDOR_ASSETS.gsap}"></script>`;
    return injectIntoHtmlHead(stage, gsap, 'start');
  }
  private static injectHyperframesPreviewRunner(code: string): string {
    const runner = `<script data-hyperframes-preview-runner>
(function () {
  function fitHyperframesStage() {
    const stage = document.querySelector('[data-composition-id]');
    if (!stage) return;
    const width = Number(stage.getAttribute('data-width')) || stage.offsetWidth || 1920;
    const height = Number(stage.getAttribute('data-height')) || stage.offsetHeight || 1080;
    const scale = Math.min(window.innerWidth / width, window.innerHeight / height, 1);
    document.documentElement.style.width = '100%';
    document.documentElement.style.height = '100%';
    document.body.style.margin = '0';
    document.body.style.width = '100%';
    document.body.style.height = '100%';
    document.body.style.overflow = 'hidden';
    stage.style.position = 'absolute';
    stage.style.transformOrigin = 'top left';
    stage.style.transform = 'scale(' + scale + ')';
    stage.style.left = Math.max(0, (window.innerWidth - width * scale) / 2) + 'px';
    stage.style.top = Math.max(0, (window.innerHeight - height * scale) / 2) + 'px';
  }
  var started = typeof WeakSet === 'function' ? new WeakSet() : null;
  function runHyperframesTimelines(attempt) {
    fitHyperframesStage();
    var found = 0;
    const timelines = Object.values(window.__timelines || {});
    for (const timeline of timelines) {
      if (!timeline || typeof timeline.progress !== 'function') continue;
      found++;
      // The runner fires on load and again on a timer; a timeline starts once.
      if (started && started.has(timeline)) continue;
      if (started) started.add(timeline);
      try {
        timeline.progress(0.35);
        // A piece that plays once leaves a wall of still cards after one pass (#1737).
        if (typeof timeline.repeat === 'function' && timeline.repeat() === 0) timeline.repeat(-1);
        if (typeof timeline.play === 'function') timeline.play(0);
      } catch (error) {
        console.error('HyperFrames preview timeline issue:', error);
      }
    }
    // gsap and the piece's script can still be loading on a crowded wall: look again.
    if (!found && attempt < 20) setTimeout(function () { runHyperframesTimelines(attempt + 1); }, 250);
  }
  window.addEventListener('resize', fitHyperframesStage);
  window.addEventListener('load', () => setTimeout(() => runHyperframesTimelines(0), 250));
  setTimeout(() => runHyperframesTimelines(0), 800);
})();
</script>`;
    if (/<\/body>/i.test(code)) return code.replace(/<\/body>/i, `${runner}\n</body>`);
    return `${code}\n${runner}`;
  }
  private static wrapASCII(
    code: string, _width: number, compositionForeground = false, title?: string, active = resolveActiveHauteAtelierTheme(),
  ): string {
    const lines = code.split('\n');
    const columns = lines.reduce((width, line) =>
      Math.max(width, Array.from(line.replace(/\t/g, '    ')).length), 1);
    const bodyPadding = compositionForeground ? 'clamp(20px, 4vw, 56px)' : 'clamp(4px, 3vmin, 56px)';
    const bodyPad2 = compositionForeground ? 'clamp(40px, 8vw, 112px)' : 'clamp(8px, 6vmin, 112px)';
    const prePad2 = compositionForeground ? 'clamp(48px, 10vw, 144px)' : 'clamp(12px, 8vmin, 144px)';
    const escaped = code
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;');
    const haStyle = buildHauteAtelierWrapperStyleBlock(active.system, active.polarity);
    const bodyBackground = compositionForeground ? 'transparent' : 'var(--ha-bg)';
    const preBackground = compositionForeground ? 'transparent' : 'var(--ha-slab-1)';
    const preBoxShadow = compositionForeground ? 'none' : 'var(--ha-rabbet)';
    const preBorder = compositionForeground ? 'none' : '1px solid var(--ha-line-strong)';
    const preBorderRadius = compositionForeground ? '0' : 'var(--ha-radius)';
    const prePadding = compositionForeground ? '0' : 'clamp(6px, 4vmin, 72px)';
    const preMinWidth = compositionForeground ? 'auto' : 'min(760px, 100%)';
    const preMinHeight = compositionForeground ? 'auto' : '0';
    const labelHtml = compositionForeground || title ? '' : '<div class="label">ASCII Art</div>';
    const labelReserve = labelHtml || compositionForeground ? '50px' : '0px';
    const nonSpace = code.replace(/\s/g, '');
    const prose = !compositionForeground && nonSpace.length > 0
      && (nonSpace.match(/\p{L}/gu)?.length ?? 0) / nonSpace.length >= 0.7;
    const modeAttr = prose ? ' data-text-mode="read"' : '';
    const fitFont = `min(34px, calc((min(980px, 96vw, calc(100vw - ${bodyPad2})) - ${prePad2} - 2px) / ${columns * 0.61}), calc((100vh - ${bodyPad2} - ${prePad2} - ${labelReserve}) / ${Math.max(1, lines.length) * 1.2}))`;
    const fitScript = compositionForeground ? '' : `
    <script data-ascii-fit>
    (function () {
      var shell = document.querySelector('[data-ascii-preview-shell]');
      var pre = shell && shell.querySelector('pre');
      if (!pre) return;
      function box(px) { pre.style.fontSize = px + 'px'; return [pre.offsetWidth, pre.offsetHeight]; }
      var read = shell.getAttribute('data-text-mode') === 'read';
      function fit() {
        var cs = getComputedStyle(document.body);
        var label = shell.querySelector('.label');
        var availW = Math.min(980, window.innerWidth * 0.96, window.innerWidth - parseFloat(cs.paddingLeft) - parseFloat(cs.paddingRight));
        var availH = window.innerHeight - parseFloat(cs.paddingTop) - parseFloat(cs.paddingBottom)
          - (label ? label.offsetHeight + parseFloat(getComputedStyle(label).marginBottom) : 0);
        var saved = [pre.style.minWidth, pre.style.width, pre.style.maxWidth];
        pre.style.minWidth = '0';
        pre.style.width = 'max-content';
        pre.style.maxWidth = 'none';
        var a = box(100), b = box(50);
        var kw = (a[0] - b[0]) / 50, kh = (a[1] - b[1]) / 50;
        var byW = (availW - (a[0] - 100 * kw)) / kw, byH = (availH - (a[1] - 100 * kh)) / kh;
        var size = Math.min(34, byW, byH);
        pre.style.minWidth = saved[0];
        pre.style.width = saved[1];
        pre.style.maxWidth = saved[2];
        var wrap = read && byW < 8;
        if (read) size = wrap ? 8 : Math.min(24, byW);
        if (wrap) shell.setAttribute('data-text-wrap', ''); else shell.removeAttribute('data-text-wrap');
        var tall = !read && size < 2.5 && byW > byH;
        if (tall) size = Math.min(34, byW);
        if (tall) shell.setAttribute('data-text-tall', ''); else shell.removeAttribute('data-text-tall');
        if (!(size > 0)) { pre.style.fontSize = ''; return; }
        pre.style.fontSize = Math.max(1, Math.floor(size * 10) / 10) + 'px';
      }
      fit();
      window.addEventListener('resize', fit);
      if (document.fonts && document.fonts.ready) document.fonts.ready.then(fit);
    })();
    </script>`;
    const pageTitle = GenericWrapper.escapeHTML(title ?? 'ASCII Art');
    const shellAttr = compositionForeground ? ' data-composition-foreground-ascii' : '';
    return `<!DOCTYPE html>
<html lang="en">
<head>
    <meta charset="UTF-8">
    <meta name="viewport" content="width=device-width, initial-scale=1.0">
    ${SECURITY_HEADERS.trim()}
    <title>${pageTitle}</title>
    ${haStyle}
    <style>
        body {
            margin: 0;
            background: ${bodyBackground};
            color: var(--ha-text);
            font-family: 'Courier New', 'Courier', monospace;
            display: flex;
            justify-content: center;
            align-items: center;
            min-height: 100vh;
            box-sizing: border-box;
            padding: ${bodyPadding};
        }
        .container {
            text-align: center;
            width: min(980px, 96vw);
        }
        pre {
            font-size: max(1px, ${fitFont});
            box-sizing: border-box;
            max-width: 100%;
            margin: 0;
            line-height: 1.2;
            tab-size: 4;
            background: ${preBackground};
            padding: ${prePadding};
            border-radius: ${preBorderRadius};
            border: ${preBorder};
            display: inline-block;
            min-width: ${preMinWidth};
            min-height: ${preMinHeight};
            box-shadow: ${preBoxShadow};
        }
        body:has([data-text-mode="read"]), body:has([data-text-tall]) { align-items: flex-start; overflow-y: auto; scrollbar-width: none; }
        [data-text-mode="read"] pre { text-align: left; }
        [data-text-wrap] pre { white-space: pre-wrap; overflow-wrap: anywhere; }
        .label {
            color: var(--ha-accent);
            font-size: 12px;
            margin-bottom: 14px;
            text-transform: uppercase;
            letter-spacing: 2px;
            font-weight: 800;
        }
    </style>
</head>
<body data-sinter-theme="${active.system}" data-sinter-mode="${active.polarity}">
    <div class="container" data-ascii-preview-shell${shellAttr}${modeAttr}>
        ${labelHtml}
        <pre><span>${escaped}</span></pre>
    </div>${fitScript}
</body>
</html>`;
  }
  private static wrapToneJS(code: string, active = resolveActiveHauteAtelierTheme()): string {
    const cleanedCode = this.stripLLMToolMarkup(code);
    if (cleanedCode.includes(SINTER_SHELL_MARKER)) { return cleanedCode; }
    if (this.isHTMLDocument(cleanedCode) || this.isHTMLFragment(cleanedCode)) return this.wrapToneHTML(cleanedCode, active);
    const safeCode = scriptSafe(normalizeToneModuleSyntax(cleanedCode));
    const bpm = this.extractToneBpm(cleanedCode) ?? 120;
    const haStyle = buildHauteAtelierWrapperStyleBlock(active.system, active.polarity);
    return `<!DOCTYPE html>
<html lang="en">
<head>
    <meta charset="UTF-8">
    <meta name="viewport" content="width=device-width, initial-scale=1.0">
    ${TONE_SECURITY_HEADERS.trim()}
    <title>Tone.js Audio Synthesizer</title>
    ${AUDIO_SCOPE_SCRIPT}
    <script src="${TONE_CDN}"></script>
    ${TONE_DOM_PROXY_SCRIPT}
    ${haStyle}
    <style>
        body {
            margin: 0;
            background: var(--ha-bg);
            background-image: var(--ha-weave), var(--ha-grain);
            color: var(--ha-text);
            font-family: var(--ha-font-mono);
            display: flex;
            flex-direction: column;
            align-items: center;
            justify-content: center;
            min-height: 100vh;
            padding: 20px;
        }
        h3 {
            color: var(--ha-accent);
            font-family: var(--ha-font-display);
            margin-bottom: 20px;
        }
        /* Artworks add full-page canvases and fixed panels and reuse #controls;
           the shell's Play must stay pressable above them (#1757). */
        [data-sinter-controls] { position: relative; z-index: 2147483647; }
        #controls {
            display: flex;
            gap: 16px;
            margin-bottom: 20px;
        }
        button {
            padding: 12px 24px;
            font-size: 16px;
            border: 1px solid var(--ha-line-strong);
            border-radius: var(--ha-radius-sm);
            cursor: pointer;
            transition: transform 0.2s, box-shadow 0.2s;
            font-family: inherit;
        }
        #start {
            background: linear-gradient(135deg, var(--ha-action-hi), var(--ha-action));
            color: ${active.tokens.emberInk};
            border-color: var(--ha-action-deep);
        }
        #start:hover {
            transform: translateY(-2px);
            box-shadow: var(--ha-rabbet);
        }
        #stop {
            background: var(--ha-slab-2);
            color: var(--ha-text);
        }
        #stop:hover {
            background: var(--ha-surface-2);
        }
        #status {
            padding: 8px 16px;
            border-radius: var(--ha-radius-sm);
            font-size: 14px;
        }
        #status.ready { color: var(--ha-muted); }
        #status.playing { color: var(--ha-accent); }
        #paper {
            width: min(640px, 90vw);
            height: 160px;
            background: var(--ha-shell);
            border-radius: var(--ha-radius);
            border: 1px solid var(--ha-line-strong);
            box-shadow: var(--ha-rabbet);
            margin-top: 20px;
        }
    </style>
</head>
<body data-sinter-theme="${active.system}" data-sinter-mode="${active.polarity}" data-tone-preview-shell ${SINTER_SHELL_MARKER} data-tone-tempo-sync="true" data-tone-bpm="${bpm}">
    <h3>Tone.js Audio Synthesizer</h3>
    <div id="controls" data-sinter-controls>
        <button id="start">▶ Play</button>
        <button id="stop">⏹ Stop</button>
    </div>
    <div id="status" class="ready" role="status">Ready to play (click Start Audio)</div>
    <canvas id="paper" width="1280" height="320"></canvas>
    <script>
        let isPlaying = false;
        const playBtn = document.getElementById('start');
        const stopBtn = document.getElementById('stop');
        const statusEl = document.getElementById('status');
        const visualizer = document.getElementById('paper');
        const liminalToneFallbackBpm = ${bpm};
        let liminalToneBpm = ${bpm};
        let liminalToneBeatSeconds = 60 / liminalToneBpm;
        let toneArtifactError = null;
        function syncSinterToneTempo() {
            const authoredBpm = Number(window.Tone?.Transport?.bpm?.value);
            liminalToneBpm = Number.isFinite(authoredBpm) && authoredBpm >= 30 && authoredBpm <= 300
                ? authoredBpm
                : liminalToneFallbackBpm;
            liminalToneBeatSeconds = 60 / liminalToneBpm;
            document.querySelector('[data-tone-preview-shell]')?.setAttribute('data-tone-bpm', String(Math.round(liminalToneBpm)));
        }
        window.__sinterDrawScope(visualizer);

        try {
            ${safeCode}
        } catch (err) {
            toneArtifactError = err;
            console.error('Tone artifact runtime issue:', err);
            statusEl.className = 'ready';
            statusEl.textContent = 'Tone runtime issue: ' + err.message;
            setTimeout(() => { throw err; }, 0);
        } finally {
            syncSinterToneTempo();
        }

        playBtn.addEventListener('click', async () => {
            // Autoplay policy can refuse the context; that is the page, not the artwork.
            try { await Tone.start(); } catch (err) { console.warn('Tone audio context did not start:', err); }
            syncSinterToneTempo();
            if (window.Tone?.Transport?.start) Tone.Transport.start();
            isPlaying = true;
            statusEl.className = 'playing';
            statusEl.textContent = toneArtifactError
                ? 'Preview shell running; generated Tone code has issue: ' + toneArtifactError.message
                : '🔊 Playing';
            try {
                if (typeof play === 'function') await play();
                else {
                    // Many pieces build their engine inside their own Play
                    // button; press it, never a Stop (#1757).
                    const own = [...document.querySelectorAll('button, [role="button"]')].find((el) =>
                        !el.closest('[data-sinter-controls]') && !el.disabled &&
                        /\\b(play|start|begin|listen)\\b|\u25B6/i.test([el.textContent, el.getAttribute('aria-label'), el.title, el.id, el.className].join(' ')) &&
                        !/\\b(stop|pause|mute)\\b/i.test([el.textContent, el.getAttribute('aria-label'), el.title].join(' ')));
                    if (own) own.click();
                }
            } catch (err) {
                console.error('Tone artifact play error:', err);
                statusEl.textContent = 'Generated Tone code has issue: ' + (err && err.message ? err.message : err);
            }
        });

        stopBtn.addEventListener('click', () => {
            isPlaying = false;
            statusEl.className = 'ready';
            statusEl.textContent = 'Stopped';
            if (window.Tone?.Transport) Tone.Transport.stop();
            if (typeof stop === 'function') stop();
            // A piece can start sound outside the transport; Stop silences that too.
            window.Tone?.getContext?.().rawContext?.suspend?.();
        });
    </script>
</body>
</html>`;
  }
  private static wrapToneHTML(code: string, active = resolveActiveHauteAtelierTheme()): string {
    const bodyFragment = this.stripExecutableHTML(this.extractBodyFragment(code)) ||
      '<p class="tone-empty">The generated Tone artifact did not include visible body controls.</p>';
    const inlineScripts = scriptSafe(normalizeToneModuleSyntax(this.extractInlineScripts(code).join('\n\n')));
    const escapedSource = this.escapeHTML(code);
    const bpm = this.extractToneBpm(code) ?? 120;
    const haStyle = buildHauteAtelierWrapperStyleBlock(active.system, active.polarity);
    return `<!DOCTYPE html>
<html lang="en">
<head>
    <meta charset="UTF-8">
    <meta name="viewport" content="width=device-width, initial-scale=1.0">
    ${TONE_SECURITY_HEADERS.trim()}
    <title>Tone.js Preview</title>
    ${AUDIO_SCOPE_SCRIPT}
    <script src="${TONE_CDN}"></script>
    ${TONE_DOM_PROXY_SCRIPT}
    ${haStyle}
    <style>
        * { box-sizing: border-box; }
        body { margin: 0; min-height: 100vh; background: var(--ha-bg); background-image: var(--ha-weave), var(--ha-grain); color: var(--ha-text); font-family: var(--ha-font-body); display: grid; place-items: center; padding: 28px; }
        [data-tone-preview-shell] { width: min(1120px, 100%); display: grid; grid-template-columns: minmax(280px, .9fr) minmax(320px, 1.1fr); gap: 20px; align-items: stretch; }
        .tone-panel, .tone-artifact { border: 1px solid var(--ha-line-strong); border-radius: var(--ha-radius); background: var(--ha-slab-1); box-shadow: var(--ha-rabbet); overflow: hidden; }
        .tone-panel { padding: 24px; display: grid; gap: 18px; align-content: center; }
        .eyebrow { color: var(--ha-accent); letter-spacing: .16em; text-transform: uppercase; font-family: var(--ha-font-mono); font-size: 12px; font-weight: 700; }
        h1 { margin: 0; font-family: var(--ha-font-display); font-size: clamp(32px, 5vw, 62px); line-height: .96; letter-spacing: -.04em; color: var(--ha-text); }
        .hint { color: var(--ha-muted); line-height: 1.55; max-width: 46ch; }
        .controls { display: flex; gap: 12px; flex-wrap: wrap; }
        [data-sinter-controls] { position: relative; z-index: 2147483647; }
        #sinter-tone-start, #sinter-tone-stop { border: 1px solid var(--ha-line-strong); border-radius: var(--ha-radius-sm); padding: 12px 18px; font-weight: 700; cursor: pointer; }
        #sinter-tone-start { background: linear-gradient(135deg, var(--ha-action-hi), var(--ha-action)); color: var(--ha-action-ink); border-color: var(--ha-action-deep); }
        #sinter-tone-stop { background: var(--ha-slab-2); color: var(--ha-text); }
        #sinter-tone-status { color: var(--ha-muted); font: 12px var(--ha-font-mono); }
        #sinter-tone-visualizer { width: 100%; height: 160px; border-radius: var(--ha-radius); background: var(--ha-shell); border: 1px solid var(--ha-line-strong); }
        .tone-artifact { padding: 18px; display: flex; flex-direction: column; gap: 12px; }
        .tone-artifact h2 { margin: 0; color: var(--ha-accent); font-family: var(--ha-font-mono); font-size: 13px; letter-spacing: .14em; text-transform: uppercase; }
        #tone-artifact-surface { min-height: 220px; display: grid; place-items: center; border-radius: var(--ha-radius); background: var(--ha-shell); border: 1px solid var(--ha-line); padding: 20px; }
        #tone-artifact-surface button, #tone-artifact-surface [role="button"] { border: 1px solid var(--ha-action-deep); border-radius: var(--ha-radius-sm); padding: 10px 15px; background: var(--ha-action); color: var(--ha-action-ink); font-weight: 700; cursor: pointer; }
        details { border-top: 1px solid var(--ha-line); padding-top: 8px; }
        summary { cursor: pointer; color: var(--ha-accent); font-weight: 700; }
        pre { white-space: pre-wrap; word-break: break-word; color: var(--ha-text); font: 11px/1.45 var(--ha-font-mono); max-height: 240px; overflow: auto; }
        @media (max-width: 820px) { [data-tone-preview-shell] { grid-template-columns: 1fr; } }
    </style>
</head>
<body data-sinter-theme="${active.system}" data-sinter-mode="${active.polarity}">
    <main data-tone-preview-shell ${SINTER_SHELL_MARKER} data-tone-tempo-sync="true" data-tone-bpm="${bpm}">
        <section class="tone-panel" aria-label="Tone playback controls">
            <div class="eyebrow">Tone.js artifact</div>
            <h1>Audio preview</h1>
            <p class="hint">A polished wrapper around the generated Tone HTML. Start the preview here, or use the embedded controls preserved on the right.</p>
            <canvas id="sinter-tone-visualizer" width="640" height="240"></canvas>
            <div class="controls" data-sinter-controls>
                <button id="sinter-tone-start" type="button">▶ Start preview</button>
                <button id="sinter-tone-stop" type="button">⏹ Stop</button>
            </div>
            <div id="sinter-tone-status" role="status">Ready — browser audio starts after a click.</div>
        </section>
        <section class="tone-artifact" aria-label="Embedded Tone artifact">
            <h2>Embedded Tone artifact</h2>
            <div id="tone-artifact-surface">${bodyFragment}</div>
            <details>
                <summary>Original Tone HTML source</summary>
                <pre><code>${escapedSource}</code></pre>
            </details>
        </section>
    </main>
    <script>
        const liminalToneStatus = document.getElementById('sinter-tone-status');
        const liminalToneCanvas = document.getElementById('sinter-tone-visualizer');
        const liminalToneFallbackBpm = ${bpm};
        let liminalToneBpm = ${bpm};
        let liminalToneBeatSeconds = 60 / liminalToneBpm;
        let liminalTonePlaying = false;
        function syncSinterToneTempo() {
            const authoredBpm = Number(window.Tone?.Transport?.bpm?.value);
            liminalToneBpm = Number.isFinite(authoredBpm) && authoredBpm >= 30 && authoredBpm <= 300
                ? authoredBpm
                : liminalToneFallbackBpm;
            liminalToneBeatSeconds = 60 / liminalToneBpm;
            document.querySelector('[data-tone-preview-shell]')?.setAttribute('data-tone-bpm', String(Math.round(liminalToneBpm)));
        }
        window.__sinterDrawScope(liminalToneCanvas);
        try {
            ${inlineScripts}
        } catch (error) {
            console.error('Tone artifact script error:', error);
            liminalToneStatus.textContent = 'Tone artifact script error: ' + error.message;
            setTimeout(() => { throw error; }, 0);
        } finally {
            syncSinterToneTempo();
        }
        document.getElementById('sinter-tone-start').addEventListener('click', async () => {
            try {
                if (window.Tone?.start) await Tone.start();
            } catch (error) {
                console.warn('Tone audio context did not start:', error);
            }
            try {
                syncSinterToneTempo();
                liminalTonePlaying = true;
                liminalToneStatus.textContent = 'Playing — embedded artifact controls are preserved.';
                const artifactButton = document.querySelector('#tone-artifact-surface button:not([disabled]), #tone-artifact-surface [role="button"]:not([aria-disabled="true"])');
                if (artifactButton) artifactButton.click();
                else if (typeof play === 'function') play();
                syncSinterToneTempo();
                setTimeout(syncSinterToneTempo, 120);
                if (window.Tone?.Transport?.start && Tone.Transport.state !== 'started') Tone.Transport.start();
            } catch (error) {
                console.error('Tone preview start error:', error);
                liminalToneStatus.textContent = 'Start error: ' + error.message;
            }
        });
        document.getElementById('sinter-tone-stop').addEventListener('click', () => {
            liminalTonePlaying = false;
            if (window.Tone?.Transport) {
                Tone.Transport.stop();
                Tone.Transport.cancel();
            }
            if (typeof stop === 'function') stop();
            // A piece can start sound outside the transport; Stop silences that too.
            window.Tone?.getContext?.().rawContext?.suspend?.();
            liminalToneStatus.textContent = 'Stopped.';
        });
    </script>
</body>
</html>`;
  }
}
export default GenericWrapper;
