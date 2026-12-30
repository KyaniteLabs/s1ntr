import fs from 'fs';
import {
  buildHauteAtelierAllStatesCss,
  buildHauteAtelierBootScript,
  buildHauteAtelierSwitcherHtml,
  buildHauteAtelierWrapperStyleBlock,
  normalizeHauteAtelierPolarityPref,
  normalizeHauteAtelierSystem,
  resolveActiveHauteAtelierTheme,
} from '../dist/config/HauteAtelierThemes.js';
import { VENDOR_ASSETS } from '../dist/utils/vendorAssets.js';
export const P5_SENSOR_POLICY_SCRIPT = `
  <script>
    (function liminalSensorPolicy() {
      const nativeAddEventListener = window.addEventListener.bind(window);
      window.addEventListener = function(type, listener, options) {
        const eventName = String(type).toLowerCase();
        if (eventName === 'devicemotion' || eventName === 'deviceorientation' || eventName === 'deviceorientationabsolute') return;
        return nativeAddEventListener(type, listener, options);
      };
      try { Object.defineProperty(window, 'DeviceMotionEvent', { value: undefined, configurable: true }); } catch (err) { console.debug('[sinter] best-effort step failed (gui/previewTemplates.js):', err); }
      try { Object.defineProperty(window, 'DeviceOrientationEvent', { value: undefined, configurable: true }); } catch (err) { console.debug('[sinter] best-effort step failed (gui/previewTemplates.js):', err); }
    })();
  </script>`;
export function escapeHtml(value) {
  return String(value)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}
export function escapeScript(value) {
  return String(value).replace(/<\/script/gi, '<\\/script');
}
export function parseOrganismPreview(code) {
  try {
    const parsed = JSON.parse(code);
    if (parsed?.type !== 'organism') return null;
    return { musicCode: typeof parsed.musicCode === 'string' ? parsed.musicCode : '', visualCode: typeof parsed.visualCode === 'string' ? parsed.visualCode : '', };
  } catch { return null; }
}
export function parseStrudelPreview(code) {
  try {
    const parsed = JSON.parse(code);
    if (parsed?.type !== 'strudel') return null;
    return { musicCode: typeof parsed.musicCode === 'string' ? parsed.musicCode : '' };
  } catch { return null; }
}
export function renderStrudelPreviewHtml(musicCode, version, activeTheme = resolveActiveHauteAtelierTheme()) {
  const safeCode = escapeHtml(musicCode || '');
  const escapedCodeJson = escapeScript(JSON.stringify(musicCode || ''));
  const haCss = buildHauteAtelierAllStatesCss(activeTheme.system, activeTheme.polarity);
  const haBoot = buildHauteAtelierBootScript(activeTheme.system, activeTheme.polarity);
  return `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8">
  <meta name="viewport" content="width=device-width, initial-scale=1.0">
  <title>Strudel Preview v${version}</title>
  <script src="${VENDOR_ASSETS.strudel}"></script>
  ${haBoot}
  <style>${haCss}
    *{box-sizing:border-box}body{margin:0;min-height:100vh;padding:16px;background:var(--sinter-bg-deep);color:var(--sinter-text);font-family:var(--font-body);display:grid;gap:12px;align-content:start}
    .bar{display:flex;gap:8px;align-items:center}button{padding:8px 14px;border:1px solid var(--sinter-line-strong);border-radius:var(--sinter-radius-sm);background:var(--sinter-kyanite);color:var(--sinter-kyanite-ink);font:600 13px var(--font-mono);cursor:pointer}
    button.stop{background:var(--sinter-slab-2);color:var(--sinter-text)}pre{margin:0;padding:14px;border:1px solid var(--sinter-line-strong);border-radius:var(--sinter-radius);background:var(--sinter-slab-sunken);color:var(--sinter-text);font:12px/1.5 var(--font-mono);white-space:pre-wrap;word-break:break-word}
    #status{font:12px var(--font-mono);color:var(--sinter-muted)}
  </style>
</head>
<body>
  <div class="bar"><button type="button" id="play">Play Strudel</button><button type="button" id="stop" class="stop">Stop</button><span id="status">Ready (local vendored Strudel)</span></div>
  <pre>${safeCode}</pre>
  <script>
    window.fetch = undefined; window.XMLHttpRequest = undefined; window.WebSocket = undefined; window.EventSource = undefined; window.open = undefined;
    const CODE = ${escapedCodeJson};
    const status = document.getElementById('status');
    let started = false;
    document.getElementById('play').addEventListener('click', async () => {
      try {
        if (typeof initStrudel === 'function' && !started) { await initStrudel(); started = true; }
        if (typeof evaluate === 'function') { await evaluate(CODE); status.textContent = 'Playing pattern'; }
        else { status.textContent = 'Strudel runtime loaded (evaluate unavailable)'; }
      } catch (e) { status.textContent = 'Strudel error: ' + String(e && e.message ? e.message : e); }
    });
    document.getElementById('stop').addEventListener('click', () => {
      try { if (typeof hush === 'function') hush(); status.textContent = 'Stopped'; } catch (e) { status.textContent = String(e && e.message ? e.message : e); }
    });
  </script>
</body>
</html>`;
}
export function readThemeFromConfigPath(cfgPath) {
  if (!cfgPath) return resolveActiveHauteAtelierTheme();
  try {
    const raw = JSON.parse(fs.readFileSync(cfgPath, 'utf-8'));
    const sys = normalizeHauteAtelierSystem(raw?.theme?.system);
    const polPref = normalizeHauteAtelierPolarityPref(raw?.theme?.polarity);
    return resolveActiveHauteAtelierTheme({ ...(sys ? { system: sys } : {}), ...(polPref === 'light' || polPref === 'dark' ? { polarity: polPref } : {}), });
  } catch { return resolveActiveHauteAtelierTheme(); }
}
export function renderOrganismPreview({ musicCode, visualCode }, version, activeTheme = resolveActiveHauteAtelierTheme()) {
  const safeMusic = escapeHtml(musicCode || 'No Strudel layer was saved.');
  const safeVisual = escapeHtml(visualCode || 'No Hydra visual layer was saved.');
  const runnableVisual = visualCode ? escapeScript(visualCode) : '';
  const haCss = buildHauteAtelierAllStatesCss(activeTheme.system, activeTheme.polarity);
  const haBoot = buildHauteAtelierBootScript(activeTheme.system, activeTheme.polarity);
  const haSwitcher = buildHauteAtelierSwitcherHtml(true);
  return `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8">
  <meta name="viewport" content="width=device-width, initial-scale=1.0">
  <meta http-equiv="Permissions-Policy" content="accelerometer=(), gyroscope=(), magnetometer=(), deviceorientation=(), devicemotion=()">
  <title>Organism Preview v${version}</title>
  <script src="${VENDOR_ASSETS.hydra}"></script>
  ${haBoot}
  <style>${haCss}
    * { box-sizing: border-box; }
    body { margin: 0; min-height: 100vh; background: var(--sinter-bg-deep); color: var(--sinter-text); font-family: var(--font-body); }
    .organism { min-height: 100vh; display: grid; grid-template-columns: minmax(0, 1fr) minmax(300px, 420px); }
    .visual { position: relative; min-height: 100vh; background: var(--sinter-bg-deep); overflow: hidden; }
    #hydra-canvas { width: 100%; height: 100%; display: block; }
    .panel { border-left: 1px solid var(--sinter-line-strong); background: var(--sinter-slab-1); padding: 22px; display: flex; flex-direction: column; gap: 16px; }
    h1, h2 { margin: 0; }
    h1 { font-size: 20px; font-family: var(--font-display); }
    h2 { color: var(--sinter-kyanite); font-size: 12px; letter-spacing: 0.14em; text-transform: uppercase; font-family: var(--font-mono); }
    pre { white-space: pre-wrap; word-break: break-word; margin: 0; padding: 14px; border: 1px solid var(--sinter-line-strong); border-radius: var(--sinter-radius); background: var(--sinter-slab-sunken); color: var(--sinter-text); font: 12px/1.5 var(--font-mono); }
    .error { position: absolute; left: 24px; bottom: 24px; max-width: min(640px, calc(100% - 48px)); color: #fbf5f6; background: #5c1620; border: 1px solid rgba(242, 176, 183, 0.45); border-radius: var(--sinter-radius-sm); padding: 12px; font: 12px/1.4 var(--font-mono); display: none; }
    @media (max-width: 760px) { .organism { grid-template-columns: 1fr; } .visual { min-height: 55vh; } .panel { border-left: 0; border-top: 1px solid var(--sinter-line-strong); } }
  </style>
</head>
<body>
  <main class="organism">
    <section class="visual" aria-label="Hydra visual layer">
      <canvas id="hydra-canvas"></canvas>
      <pre id="hydra-error" class="error"></pre>
    </section>
    <aside class="panel" aria-label="Organism source layers">
      <div>
        <h2>Organism Preview</h2>
        <h1>Strudel + Hydra organism</h1>
      </div>
      ${haSwitcher}
      <section>
        <h2>Strudel layer</h2>
        <pre>${safeMusic}</pre>
      </section>
      <section>
        <h2>Hydra visual layer</h2>
        <pre>${safeVisual}</pre>
      </section>
    </aside>
  </main>
  <script>
    window.fetch = undefined;
    window.XMLHttpRequest = undefined;
    window.WebSocket = undefined;
    window.EventSource = undefined;
    window.open = undefined;
    const errorEl = document.getElementById('hydra-error');
    try {
      const canvas = document.getElementById('hydra-canvas');
      canvas.width = window.innerWidth;
      canvas.height = window.innerHeight;
      const hydra = new Hydra({ canvas, detectAudio: false, enableStreamCapture: false });
      const go = () => {};
      const o = typeof o0 !== 'undefined' ? o0 : undefined;
      ${runnableVisual}
    } catch (e) {
      errorEl.style.display = 'block';
      errorEl.textContent = 'Hydra preview error: ' + e.message;
    }
  </script>
</body>
</html>`;
}
export function renderUnavailablePreviewHtml(activeTheme) {
  return `<!DOCTYPE html>
<html lang="en" data-sinter-theme="${activeTheme.system}" data-sinter-mode="${activeTheme.polarity}">
<head>
  <meta charset="UTF-8">
  <meta name="viewport" content="width=device-width, initial-scale=1.0">
  <meta http-equiv="Permissions-Policy" content="accelerometer=(), gyroscope=(), magnetometer=(), deviceorientation=(), devicemotion=()">
  <title>Preview unavailable</title>
  ${buildHauteAtelierWrapperStyleBlock(activeTheme.system, activeTheme.polarity)}
  <style>body { margin: 0; min-height: 100vh; display: grid; place-items: center; padding: 20px; background: var(--ha-bg); color: var(--ha-text); font-family: var(--ha-font-body); } main { max-width: 560px; padding: 24px; } h1 { margin: 0 0 8px; font-size: 20px; font-family: var(--ha-font-display); } p { margin: 0; color: var(--ha-muted); line-height: 1.5; }</style>
</head>
<body>
  <main class="ha-collar">
    <h1>Preview expired or missing</h1>
    <p>This preview no longer has stored code. Run the artifact again from Sinter Studio to create a fresh sandboxed preview.</p>
  </main>
</body>
</html>`;
}
export function renderP5PreviewHtml(code, version, activeTheme) {
  const escaped = escapeScript(code);
  return `<!DOCTYPE html>
<html lang="en" data-sinter-theme="${activeTheme.system}" data-sinter-mode="${activeTheme.polarity}">
<head>
  <meta charset="UTF-8">
  <meta name="viewport" content="width=device-width, initial-scale=1.0">
  <meta http-equiv="Permissions-Policy" content="accelerometer=(), gyroscope=(), magnetometer=(), deviceorientation=(), devicemotion=()">
  <title>Preview v${version}</title>
  ${buildHauteAtelierWrapperStyleBlock(activeTheme.system, activeTheme.polarity)}
  <style>
    html, body {
      margin: 0;
      min-height: 100vh;
      background: var(--ha-bg);
      color: var(--ha-text);
      overflow: hidden;
    }
    body {
      display: grid;
      place-items: center;
    }
    canvas {
      display: block;
      max-width: 100vw;
      max-height: 100vh;
      width: min(100vw, 960px) !important;
      height: auto !important;
      background: var(--ha-deep);
      box-shadow: var(--ha-rabbet);
    }
  </style>
  ${P5_SENSOR_POLICY_SCRIPT}
  <script src="${VENDOR_ASSETS.p5}"></script>
</head>
<body data-sinter-p5-preview-shell>
  <script>
    // Wave 3 isolation: strip network access before running generated code
    window.fetch = undefined;
    window.XMLHttpRequest = undefined;
    window.WebSocket = undefined;
    window.EventSource = undefined;
    window.open = undefined;
    try {
      ${escaped}
    } catch(e) {
      const pre = document.createElement('pre');
      pre.style.cssText = 'color:#f66;padding:12px;font-family:monospace';
      pre.textContent = 'Preview error: ' + String(e && e.message ? e.message : e);
      document.body.replaceChildren(pre);
    }
  </script>
</body>
</html>`;
}
