import { createHash } from 'node:crypto';
import { validateStickerSvgSafety, type CertifiedStickerEdition } from './StickerPrepress.js';
export function computeInlineScriptHashes(html: string): string[] {
  const hashes: string[] = [];
  for (const m of html.matchAll(/<script(\b[^>]*)>([\s\S]*?)<\/script>/gi)) {
    const attrs = m[1] ?? '';
    if (/\btype\s*=\s*['"]application\/json['"]/i.test(attrs) || /\bsrc\s*=/i.test(attrs)) continue;
    const body = m[2] ?? '';
    hashes.push(`'sha256-${createHash('sha256').update(body, 'utf8').digest('base64')}'`);
  }
  return hashes;
}
export function buildStorefrontCsp(html: string, includeFrameAncestors = true): string {
  const hashes = computeInlineScriptHashes(html);
  const scriptSrc = hashes.length > 0 ? `'self' ${hashes.join(' ')}` : "'self'";
  const parts = [
    "default-src 'self'",
    "img-src 'self' data:",
    "style-src 'self' 'unsafe-inline'",
    `script-src ${scriptSrc}`,
    "object-src 'none'",
    "base-uri 'none'",
  ];
  if (includeFrameAncestors) parts.push("frame-ancestors 'none'");
  return parts.join('; ');
}
function escapeHtml(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}
function safeJsonForScript(value: unknown): string {
  return JSON.stringify(value)
    .replace(/</g, '\\u003c')
    .replace(/>/g, '\\u003e')
    .replace(/&/g, '\\u0026')
    .replace(/\u2028/g, '\\u2028')
    .replace(/\u2029/g, '\\u2029');
}
export function buildWebMcpDeclaration(canonicalOrigin: string) {
  const origin = canonicalOrigin.replace(/\/+$/, '');
  return {
    schemaVersion: 'webmcp.dev/2026',
    site: origin,
    actions: [
      { name: 'addToPack', description: 'Add one certified sticker SKU to the human pack builder.', binding: { selector: 'button.btn-add[data-add]', attribute: 'data-add' }, inputSchema: { type: 'object', required: ['sku'], properties: { sku: { type: 'string', description: 'Certified edition SKU, e.g. K1LN-001' } }, }, },
      { name: 'selectFinish', description: 'Select the vinyl finish (holographic, matte, clear, gloss) on the preview.', binding: { selector: 'button.chip[data-set-finish]', attribute: 'data-set-finish' }, inputSchema: { type: 'object', required: ['finish'], properties: { finish: { type: 'string', enum: ['holographic', 'matte', 'clear', 'gloss'] } }, }, },
      { name: 'openCheckout', description: 'Verify the current pack against the margin gate and open the Stripe ACP checkout envelope.', binding: { selector: '#checkout-btn' }, inputSchema: { type: 'object', required: ['skus'], properties: { skus: { type: 'array', items: { type: 'string' }, minItems: 1 } }, }, endpoint: { method: 'POST', pathname: '/mcp', tool: 'kiln_create_acp_checkout' }, },
    ],
  } as const;
}
export function renderKilnStorefrontHtml(
  editions: readonly CertifiedStickerEdition[], options: { printAssetsReady: boolean; canonicalOrigin?: string },
): string {
  const certified = editions.filter((e) => (
    e.cert.approved
    && e.ipVerdict.approved
    && (e.qa ? e.qa.approved : true)
    && validateStickerSvgSafety(e.previewSvg).length === 0
    && validateStickerSvgSafety(e.cert.cutContourSvg).length === 0
    && validateStickerSvgSafety(e.cert.whiteUnderbaseSvg).length === 0
  ));
  const webMcpJson = safeJsonForScript(buildWebMcpDeclaration(options.canonicalOrigin ?? 'https://k1ln.dev'));
  const catalogPayload = certified.map((e) => ({
    sku: e.sku,
    slug: e.slug,
    title: e.title,
    titleEs: e.titleEs,
    medium: e.medium,
    prompt: e.prompt,
    originModel: e.originModel,
    seedIds: e.seedIds,
    singlePriceCents: e.singlePriceCents,
    playHash: e.playHash ?? null,
    packetSha256: e.cert.packetSha256,
    sourceSha256: e.cert.sourceSha256,
    bleedMm: e.cert.bleedMm,
    dpi: e.cert.dpi,
    cutContourSvg: e.cert.cutContourSvg,
    whiteUnderbaseSvg: e.cert.whiteUnderbaseSvg,
    previewSvg: e.previewSvg,
  }));
  const cardsHtml = certified.map((e, idx) => `
    <article class="stk-card" data-sku="${escapeHtml(e.sku)}" data-medium="${escapeHtml(e.medium)}" data-idx="${idx}">
      <div class="stk-stage" data-finish="holographic" tabindex="0" aria-label="${escapeHtml(e.title)} interactive vinyl preview">
        <div class="stk-paper-grid" aria-hidden="true"></div>
        <div class="stk-tilt">
          <div class="stk-art">${e.previewSvg}</div>
          <div class="stk-foil" aria-hidden="true"></div>
          <canvas class="stk-webgl" width="256" height="256" aria-hidden="true"></canvas>
          <div class="stk-layer-cut" aria-hidden="true">${e.cert.cutContourSvg}</div>
          <div class="stk-layer-white" aria-hidden="true">${e.cert.whiteUnderbaseSvg}</div>
        </div>
        <span class="stk-badge">${escapeHtml(e.medium.toUpperCase())}</span>
        ${e.playHash ? `<a class="stk-sonic" href="/play/${escapeHtml(e.playHash)}" data-i18n-en="Play synth" data-i18n-es="Escuchar">Play synth</a>` : ''}
      </div>
      <div class="stk-meta">
        <div>
          <h3 data-en="${escapeHtml(e.title)}" data-es="${escapeHtml(e.titleEs)}">${escapeHtml(e.title)}</h3>
          <p class="stk-line">
            <span class="mono">${escapeHtml(e.sku)}</span>
            <span>·</span>
            <span>${escapeHtml(e.originModel)}</span>
            <span>·</span>
            <span>${e.cert.dpi} DPI</span>
          </p>
        </div>
        <strong class="stk-price">$${(e.singlePriceCents / 100).toFixed(2)}</strong>
      </div>
      <div class="stk-actions">
        <button type="button" class="btn-add" data-add="${escapeHtml(e.sku)}" data-webmcp-action="addToPack" toolname="addToPack" tooldescription="Add ${escapeHtml(e.sku)} to the pack builder" data-en="Add to pack" data-es="Agregar">Add to pack</button>
        <button type="button" class="btn-inspect" data-inspect="${escapeHtml(e.sku)}" data-en="Provenance" data-es="Origen">Provenance</button>
      </div>
    </article>
  `).join('\n');
  const readinessText = options.printAssetsReady ? 'Checkout live (print assets certified)' : 'Checkout fail-closed (awaiting live POD keys)';
  const readinessTextEs = options.printAssetsReady ? 'Checkout activo (activos certificados)' : 'Checkout cerrado (faltan llaves POD)';
  const html = `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1" />
  <meta http-equiv="Content-Security-Policy" content="__K1LN_META_CSP__" />
  <title>k1ln.dev — Kiln-Fired Generative Stickers</title>
  <meta name="description" content="Autonomous print-certified die-cut vinyl stickers generated by S1NTR and sold to humans and AI agents via Stripe ACP, MCP, A2A, and x402." />
  <link rel="webmcp-manifest" href="/.well-known/webmcp.json" />
  <script type="application/json" id="webmcp-actions">${webMcpJson}</script>
  <style>
    :root {
      color-scheme: light;
      --paper: #eae7e1;
      --paper-hi: #f5f3ef;
      --paper-deep: #dcd7ce;
      --ink: #15181c;
      --ink-muted: #454b54;
      --rule: rgba(21, 24, 28, 0.14);
      --rule-strong: rgba(21, 24, 28, 0.30);
      --terracotta: #184785;
      --terracotta-hi: #103463;
      --sage: #1b5a46;
      --cut-magenta: #b30068;
      --mono: 'IBM Plex Mono', 'JetBrains Mono', ui-monospace, SFMono-Regular, Menlo, monospace;
      --sans: 'Plus Jakarta Sans', 'Space Grotesk', ui-sans-serif, system-ui, -apple-system, sans-serif;
      --serif: 'Bricolage Grotesque', 'Space Grotesk', ui-sans-serif, system-ui, sans-serif;
    }
    * { box-sizing: border-box; }
    body {
      margin: 0;
      background: var(--paper);
      color: var(--ink);
      font-family: var(--sans);
      line-height: 1.45;
      -webkit-font-smoothing: antialiased;
    }
    .topbar {
      display: flex;
      flex-wrap: wrap;
      align-items: center;
      justify-content: space-between;
      gap: 12px;
      padding: 16px clamp(16px, 4vw, 48px);
      border-bottom: 1.5px solid var(--ink);
      background: var(--paper-hi);
      position: sticky;
      top: 0;
      z-index: 30;
    }
    .brand {
      display: flex;
      align-items: baseline;
      gap: 12px;
    }
    .brand-mark {
      font-family: var(--mono);
      font-weight: 800;
      font-size: 1.25rem;
      letter-spacing: -0.04em;
    }
    .brand-mark span { color: var(--terracotta); }
    .brand-sub {
      font-size: 0.78rem;
      color: var(--ink-muted);
      letter-spacing: 0.04em;
      text-transform: uppercase;
    }
    .top-controls {
      display: flex;
      flex-wrap: wrap;
      align-items: center;
      gap: 8px;
    }
    .gate-pill {
      font-family: var(--mono);
      font-size: 0.72rem;
      padding: 5px 10px;
      border: 1.5px solid var(--ink);
      border-radius: 2px;
      letter-spacing: 0.06em;
      text-transform: uppercase;
      background: ${options.printAssetsReady ? 'rgba(27, 90, 70, 0.12)' : 'rgba(24, 71, 133, 0.10)'};
      color: ${options.printAssetsReady ? 'var(--sage)' : 'var(--terracotta)'};
    }
    .lang-btn {
      font-family: var(--mono);
      font-size: 0.75rem;
      padding: 6px 10px;
      border: 1px solid var(--ink);
      background: transparent;
      color: var(--ink);
      cursor: pointer;
    }
    .lang-btn.active { background: var(--ink); color: var(--paper-hi); }
    .hero {
      display: grid;
      grid-template-columns: minmax(0, 1.45fr) minmax(260px, 0.9fr);
      gap: 28px;
      padding: clamp(24px, 4vw, 48px) clamp(16px, 4vw, 48px) 24px;
      border-bottom: 1px solid var(--rule-strong);
    }
    .hero h1 {
      font-family: var(--serif);
      font-weight: 400;
      font-size: clamp(2.1rem, 4.4vw, 3.8rem);
      line-height: 1.02;
      letter-spacing: -0.02em;
      margin: 0 0 12px;
    }
    .hero p {
      max-width: 58ch;
      color: var(--ink-muted);
      margin: 0;
      font-size: 1rem;
    }
    .hero-spec {
      border: 1.5px solid var(--ink);
      background: var(--paper-hi);
      padding: 16px 18px;
      display: grid;
      gap: 10px;
      align-content: start;
    }
    .hero-spec-row {
      display: flex;
      justify-content: space-between;
      font-family: var(--mono);
      font-size: 0.76rem;
      border-bottom: 1px dashed var(--rule-strong);
      padding-bottom: 6px;
    }
    .hero-spec-row:last-child { border-bottom: 0; padding-bottom: 0; }
    .toolbar {
      display: flex;
      flex-wrap: wrap;
      align-items: center;
      justify-content: space-between;
      gap: 14px;
      padding: 14px clamp(16px, 4vw, 48px);
      border-bottom: 1px solid var(--rule-strong);
      background: var(--paper-deep);
    }
    .group {
      display: flex;
      flex-wrap: wrap;
      align-items: center;
      gap: 6px;
    }
    .group-label {
      font-family: var(--mono);
      font-size: 0.72rem;
      text-transform: uppercase;
      letter-spacing: 0.06em;
      color: var(--ink-muted);
      margin-right: 4px;
    }
    .chip {
      border: 1px solid var(--rule-strong);
      background: var(--paper-hi);
      color: var(--ink);
      padding: 6px 11px;
      font-family: var(--mono);
      font-size: 0.74rem;
      cursor: pointer;
    }
    .chip.active {
      background: var(--ink);
      color: var(--paper-hi);
      border-color: var(--ink);
    }
    .chip--cut.active {
      background: var(--cut-magenta);
      border-color: var(--cut-magenta);
      color: #fff;
    }
    button:focus-visible, a:focus-visible, .stk-stage:focus-visible {
      outline: 2px solid var(--ink);
      outline-offset: 2px;
    }
    .layout {
      display: grid;
      grid-template-columns: minmax(0, 1fr) 330px;
      gap: 24px;
      padding: 24px clamp(16px, 4vw, 48px) 56px;
      align-items: start;
    }
    .catalog {
      display: grid;
      grid-template-columns: repeat(auto-fill, minmax(250px, 1fr));
      gap: 18px;
    }
    .stk-card {
      border: 1.5px solid var(--ink);
      background: var(--paper-hi);
      display: grid;
      gap: 0;
    }
    .stk-stage {
      position: relative;
      aspect-ratio: 1 / 1;
      overflow: hidden;
      background: var(--paper-deep);
      perspective: 700px;
      cursor: grab;
      border-bottom: 1px solid var(--rule-strong);
    }
    .stk-paper-grid {
      position: absolute;
      inset: 0;
      background-image:
        linear-gradient(to right, rgba(27,24,21,0.06) 1px, transparent 1px),
        linear-gradient(to bottom, rgba(27,24,21,0.06) 1px, transparent 1px);
      background-size: 22px 22px;
    }
    .stk-tilt {
      position: relative;
      width: 100%;
      height: 100%;
      padding: 22px;
      transform: rotateX(var(--tilt-x, 0deg)) rotateY(var(--tilt-y, 0deg));
      transition: transform 140ms ease-out;
      will-change: transform;
    }
    .stk-art, .stk-layer-cut, .stk-layer-white {
      position: absolute;
      inset: 22px;
      display: grid;
      place-items: center;
    }
    .stk-art svg, .stk-layer-cut svg, .stk-layer-white svg {
      width: 100%;
      height: 100%;
      display: block;
    }
    .stk-art svg {
      filter: drop-shadow(0 12px 18px rgba(27, 24, 21, 0.24));
    }
    .stk-foil {
      position: absolute;
      inset: 18px;
      border-radius: 18px;
      pointer-events: none;
      opacity: 0;
      mix-blend-mode: color-dodge;
      background: linear-gradient(
        var(--foil-angle, 128deg),
        rgba(255, 110, 90, 0.0) 14%,
        rgba(255, 224, 130, 0.42) 34%,
        rgba(120, 235, 210, 0.48) 50%,
        rgba(155, 175, 255, 0.44) 66%,
        rgba(255, 125, 200, 0.0) 84%
      );
      transition: opacity 160ms ease;
    }
    .stk-stage[data-finish="holographic"] .stk-foil { opacity: 0.62; }
    .stk-webgl {
      position: absolute;
      inset: 18px;
      width: calc(100% - 36px);
      height: calc(100% - 36px);
      border-radius: 18px;
      pointer-events: none;
      opacity: 0;
      transition: opacity 160ms ease;
    }
    .stk-stage.has-webgl .stk-webgl { opacity: 1; }
    .stk-stage.has-webgl .stk-foil { opacity: 0; }
    .stk-stage[data-finish="gloss"] .stk-foil {
      opacity: 0.36;
      mix-blend-mode: screen;
      background: linear-gradient(var(--foil-angle, 125deg), transparent 36%, rgba(255,255,255,0.65) 50%, transparent 64%);
    }
    .stk-stage[data-finish="matte"] .stk-foil { opacity: 0; }
    .stk-stage[data-finish="clear"] .stk-paper-grid {
      background-image:
        linear-gradient(45deg, rgba(27,24,21,0.08) 25%, transparent 25%),
        linear-gradient(-45deg, rgba(27,24,21,0.08) 25%, transparent 25%),
        linear-gradient(45deg, transparent 75%, rgba(27,24,21,0.08) 75%),
        linear-gradient(-45deg, transparent 75%, rgba(27,24,21,0.08) 75%);
      background-size: 16px 16px;
      background-position: 0 0, 0 8px, 8px -8px, -8px 0;
    }
    .stk-layer-cut, .stk-layer-white { opacity: 0; pointer-events: none; transition: opacity 150ms ease; }
    body.show-cut .stk-layer-cut { opacity: 1; }
    body.show-white .stk-layer-white { opacity: 0.85; }
    .stk-badge {
      position: absolute;
      left: 10px;
      top: 10px;
      font-family: var(--mono);
      font-size: 0.68rem;
      font-weight: 700;
      padding: 3px 7px;
      background: var(--ink);
      color: var(--paper-hi);
      letter-spacing: 0.05em;
    }
    .stk-sonic {
      position: absolute;
      right: 10px;
      bottom: 10px;
      font-family: var(--mono);
      font-size: 0.7rem;
      padding: 4px 8px;
      background: var(--sage);
      color: #fff;
      text-decoration: none;
    }
    .stk-meta {
      padding: 12px 14px 8px;
      display: flex;
      justify-content: space-between;
      gap: 10px;
      align-items: start;
    }
    .stk-meta h3 {
      margin: 0 0 4px;
      font-size: 0.96rem;
      font-weight: 700;
    }
    .stk-line {
      margin: 0;
      font-size: 0.72rem;
      color: var(--ink-muted);
      display: flex;
      flex-wrap: wrap;
      gap: 5px;
    }
    .mono { font-family: var(--mono); }
    .stk-price { font-family: var(--mono); font-size: 0.92rem; }
    .stk-actions {
      display: grid;
      grid-template-columns: 1fr auto;
      gap: 8px;
      padding: 8px 14px 14px;
    }
    .btn-add {
      border: 1.5px solid var(--ink);
      background: var(--terracotta);
      color: #fff;
      font-family: var(--mono);
      font-weight: 700;
      font-size: 0.76rem;
      padding: 8px 10px;
      cursor: pointer;
    }
    .btn-add:hover { background: var(--terracotta-hi); }
    .btn-inspect {
      border: 1px solid var(--rule-strong);
      background: transparent;
      color: var(--ink);
      font-family: var(--mono);
      font-size: 0.74rem;
      padding: 8px 10px;
      cursor: pointer;
    }
    .pack-rail {
      position: sticky;
      top: 78px;
      border: 1.5px solid var(--ink);
      background: var(--paper-hi);
      padding: 18px;
      display: grid;
      gap: 14px;
    }
    .pack-rail h2 {
      margin: 0;
      font-family: var(--serif);
      font-weight: 400;
      font-size: 1.5rem;
    }
    .progress-bar {
      height: 8px;
      background: var(--paper-deep);
      border: 1px solid var(--rule-strong);
      overflow: hidden;
    }
    .progress-fill {
      height: 100%;
      width: 0%;
      background: var(--sage);
      transition: width 220ms ease;
    }
    .pack-list {
      list-style: none;
      margin: 0;
      padding: 0;
      display: grid;
      gap: 6px;
      max-height: 220px;
      overflow: auto;
    }
    .pack-list li {
      display: flex;
      justify-content: space-between;
      align-items: center;
      font-family: var(--mono);
      font-size: 0.74rem;
      padding: 5px 8px;
      background: var(--paper);
      border: 1px solid var(--rule);
    }
    .pack-list button {
      border: 0;
      background: transparent;
      color: var(--terracotta);
      cursor: pointer;
      font-family: var(--mono);
      font-weight: 700;
      min-width: 24px;
      min-height: 24px;
      display: inline-grid;
      place-items: center;
    }
    .checkout-btn:disabled {
      opacity: 0.6;
      cursor: progress;
    }
    .totals {
      border-top: 1px solid var(--rule-strong);
      padding-top: 10px;
      display: grid;
      gap: 4px;
      font-family: var(--mono);
      font-size: 0.78rem;
    }
    .totals .grand {
      font-size: 1rem;
      font-weight: 800;
      display: flex;
      justify-content: space-between;
      padding-top: 6px;
    }
    .checkout-btn {
      border: 1.5px solid var(--ink);
      background: var(--ink);
      color: var(--paper-hi);
      font-family: var(--mono);
      font-weight: 700;
      padding: 11px 14px;
      cursor: pointer;
      font-size: 0.8rem;
    }
    .agent-box {
      border-top: 1px dashed var(--rule-strong);
      padding-top: 10px;
      font-family: var(--mono);
      font-size: 0.7rem;
      color: var(--ink-muted);
      display: grid;
      gap: 4px;
    }
    .drawer {
      position: fixed;
      inset: 0;
      background: rgba(27, 24, 21, 0.48);
      display: none;
      align-items: center;
      justify-content: center;
      padding: 16px;
      z-index: 60;
    }
    .drawer.open { display: flex; }
    .drawer-card {
      width: min(640px, 100%);
      max-height: 85vh;
      overflow: auto;
      border: 2px solid var(--ink);
      background: var(--paper-hi);
      padding: 20px;
      display: grid;
      gap: 12px;
    }
    .drawer-card pre {
      margin: 0;
      padding: 12px;
      background: var(--paper-deep);
      border: 1px solid var(--rule-strong);
      font-family: var(--mono);
      font-size: 0.72rem;
      overflow: auto;
      white-space: pre-wrap;
    }
    @media (max-width: 900px) {
      .hero { grid-template-columns: 1fr; }
      .layout { grid-template-columns: 1fr; }
      .pack-rail { position: static; }
    }
    @media (prefers-reduced-motion: reduce) {
      .stk-tilt, .stk-foil, .progress-fill { transition: none; }
    }
  </style>
</head>
<body>
  <header class="topbar">
    <div class="brand">
      <div class="brand-mark">k1ln<span>.dev</span></div>
      <div class="brand-sub" data-en="Kiln-Fired Generative Vinyl" data-es="Vinilo Generativo Horneado">Kiln-Fired Generative Vinyl</div>
    </div>
    <div class="top-controls">
      <span class="gate-pill" id="ready-pill" data-en="${escapeHtml(readinessText)}" data-es="${escapeHtml(readinessTextEs)}">${escapeHtml(readinessText)}</span>
      <button type="button" class="lang-btn active" id="lang-en" aria-pressed="true">EN</button>
      <button type="button" class="lang-btn" id="lang-es" aria-pressed="false">ES</button>
    </div>
  </header>

  <section class="hero">
    <div>
      <h1 data-en="Die-cut stickers authored by code, sealed by prepress physics." data-es="Stickers troquelados hechos con codigo, sellados por fisica de preimpresion.">Die-cut stickers authored by code, sealed by prepress physics.</h1>
      <p data-en="Every edition begins inside S1NTR and the Compost Mill seed bank, passes IP screening, 0.125 inch bleed checks, CutContour spot layers, and a hard 40 percent pack margin gate before entering the rack." data-es="Cada edicion nace en S1NTR y el banco Compost Mill, pasa filtro de marca, sangrado de 3.175 mm, capas CutContour y margen minimo del 40 por ciento.">Every edition begins inside S1NTR and the Compost Mill seed bank, passes IP screening, 0.125 inch bleed checks, CutContour spot layers, and a hard 40 percent pack margin gate before entering the rack.</p>
    </div>
    <aside class="hero-spec" aria-label="Prepress specifications">
      <div class="hero-spec-row"><span data-en="Print Master" data-es="Maestro de Impresion">Print Master</span><span>1024+ / 300 DPI</span></div>
      <div class="hero-spec-row"><span data-en="Bleed + Safe Area" data-es="Sangrado + Zona Segura">Bleed + Safe Area</span><span>3.175 mm (0.125 in)</span></div>
      <div class="hero-spec-row"><span data-en="RIP Spot Layers" data-es="Capas RIP">RIP Spot Layers</span><span>CutContour / White_Spot</span></div>
      <div class="hero-spec-row"><span data-en="Fulfillment Rails" data-es="Produccion POD">Fulfillment Rails</span><span>Printful v2 / Printify</span></div>
      <div class="hero-spec-row"><span data-en="Agent Protocols" data-es="Protocolos Agente">Agent Protocols</span><span>MCP / A2A / ACP / x402</span></div>
    </aside>
  </section>

  <div class="toolbar">
    <div class="group" role="group" aria-label="Vinyl finish selector">
      <span class="group-label" data-en="Finish" data-es="Acabado">Finish</span>
      <button type="button" class="chip active" aria-pressed="true" data-set-finish="holographic" data-webmcp-action="selectFinish" toolname="selectFinish" tooldescription="Preview holographic foil finish" data-en="Holographic Foil" data-es="Foil Holografico">Holographic Foil</button>
      <button type="button" class="chip" aria-pressed="false" data-set-finish="matte" data-webmcp-action="selectFinish" toolname="selectFinish" tooldescription="Preview matte vinyl finish" data-en="Kiln Matte" data-es="Mate Horno">Kiln Matte</button>
      <button type="button" class="chip" aria-pressed="false" data-set-finish="clear" data-webmcp-action="selectFinish" toolname="selectFinish" tooldescription="Preview clear vinyl finish" data-en="Clear Vinyl" data-es="Vinilo Transparente">Clear Vinyl</button>
      <button type="button" class="chip" aria-pressed="false" data-set-finish="gloss" data-webmcp-action="selectFinish" toolname="selectFinish" tooldescription="Preview gloss vinyl finish" data-en="UV Gloss" data-es="Brillo UV">UV Gloss</button>
    </div>
    <div class="group" role="group" aria-label="Prepress layer toggles">
      <span class="group-label" data-en="Prepress" data-es="Preimpresion">Prepress</span>
      <button type="button" class="chip chip--cut" id="toggle-cut" aria-pressed="false">CutContour</button>
      <button type="button" class="chip" id="toggle-white" aria-pressed="false">White_Spot</button>
    </div>
  </div>

  <main class="layout">
    <section class="catalog" aria-label="Certified sticker editions">
      ${cardsHtml}
    </section>

    <aside class="pack-rail" aria-label="Pack builder">
      <h2 data-en="Pack Builder" data-es="Arma tu Pack">Pack Builder</h2>
      <div id="tier-label" class="mono" style="font-size:0.76rem;color:var(--ink-muted)">3-Pack $16 · 5-Pack $24 (Free US) · 10-Pack $39</div>
      <div class="progress-bar" aria-hidden="true"><div class="progress-fill" id="progress-fill"></div></div>
      <ul class="pack-list" id="pack-list"></ul>
      <div class="totals">
        <div style="display:flex;justify-content:space-between"><span data-en="Items" data-es="Articulos">Items</span><span id="tot-items">0</span></div>
        <div style="display:flex;justify-content:space-between"><span data-en="Shipping" data-es="Envio">Shipping</span><span id="tot-ship">$0.00</span></div>
        <div id="tot-save-row" style="display:none;justify-content:space-between;color:var(--sage)"><span data-en="Bundle Savings" data-es="Ahorro">Bundle Savings</span><span id="tot-save">$0.00</span></div>
        <div style="display:flex;justify-content:space-between;color:var(--ink-muted)"><span data-en="Est. Margin Gate" data-es="Margen Est.">Est. Margin Gate</span><span id="tot-margin">ready</span></div>
        <div class="grand"><span data-en="Total" data-es="Total">Total</span><span id="tot-grand">$0.00</span></div>
      </div>
      <button type="button" class="checkout-btn" id="checkout-btn" data-webmcp-action="openCheckout" toolname="openCheckout" tooldescription="Verify margin gate and open checkout envelope" data-en="Verify ACP Checkout" data-es="Verificar Checkout ACP">Verify ACP Checkout</button>
      <div id="checkout-msg" class="mono" role="status" aria-live="polite" style="font-size:0.72rem;color:var(--terracotta)"></div>
      <div class="agent-box">
        <div>POST /mcp (kiln_list_catalog, kiln_build_pack, kiln_commission_sticker)</div>
        <div>POST /a2a/v1 · GET /.well-known/acp-catalog.json</div>
        <div>Accept: text/markdown supported on /</div>
      </div>
    </aside>
  </main>

  <div class="drawer" id="drawer" role="dialog" aria-modal="true" aria-labelledby="drawer-title">
    <div class="drawer-card">
      <div style="display:flex;justify-content:space-between;align-items:center">
        <h3 id="drawer-title" style="margin:0;font-family:var(--serif);font-size:1.4rem" data-en="Provenance" data-es="Origen">Provenance</h3>
        <button type="button" class="chip" id="drawer-close" data-en="Close" data-es="Cerrar">Close</button>
      </div>
      <div id="drawer-body" class="mono" style="font-size:0.76rem"></div>
      <pre id="drawer-code"></pre>
    </div>
  </div>

  <script>
    const EDITIONS = ${safeJsonForScript(catalogPayload)};
    const BY_SKU = Object.fromEntries(EDITIONS.map((e) => [e.sku, e]));
    const pack = [];

    document.querySelectorAll('.stk-stage').forEach((stage) => {
      stage.addEventListener('pointermove', (ev) => {
        const r = stage.getBoundingClientRect();
        const nx = (ev.clientX - r.left) / Math.max(1, r.width) - 0.5;
        const ny = (ev.clientY - r.top) / Math.max(1, r.height) - 0.5;
        stage.style.setProperty('--tilt-x', (-ny * 12).toFixed(2) + 'deg');
        stage.style.setProperty('--tilt-y', (nx * 14).toFixed(2) + 'deg');
        stage.style.setProperty('--foil-angle', (110 + nx * 120 + ny * 60).toFixed(1) + 'deg');
        if (stage._glUpdate) stage._glUpdate(nx, ny, Math.max(0, Math.min(1, (nx + 0.5) * (0.5 - ny) * 2.2)));
      });
      stage.addEventListener('pointerleave', () => {
        stage.style.setProperty('--tilt-x', '0deg');
        stage.style.setProperty('--tilt-y', '0deg');
        stage.style.setProperty('--foil-angle', '128deg');
        if (stage._glUpdate) stage._glUpdate(0, 0, 0);
      });
      stage.addEventListener('focus', () => { if (stage._glUpdate) stage._glUpdate(0.18, -0.18, 0.35); });
      stage.addEventListener('blur', () => { if (stage._glUpdate) stage._glUpdate(0, 0, 0); });
    });

    // Progressive enhancement: 60fps on-demand WebGL1 holo-foil dispersion + corner peel curl.
    (function initHoloWebGL() {
      const reduced = window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
      if (reduced) return;
      const VS = 'attribute vec2 p; varying vec2 vUv; void main(){ vUv = p * 0.5 + 0.5; gl_Position = vec4(p, 0.0, 1.0); }';
      const FS = [
        'precision mediump float;',
        'varying vec2 vUv;',
        'uniform vec2 u_tilt;',
        'uniform float u_peel;',
        'uniform float u_finish;',
        'void main(){',
        '  vec2 uv = vUv;',
        '  float band = sin((uv.x * 5.0 + uv.y * 3.0 + u_tilt.x * 4.0 + u_tilt.y * 3.0) * 3.14159);',
        '  vec3 irid = 0.5 + 0.5 * cos(6.28318 * (band * 0.25 + uv.x * 0.45 + u_tilt.x + vec3(0.0, 0.33, 0.67)));',
        '  float spec = pow(max(0.0, 1.0 - abs((uv.x - uv.y) - (u_tilt.x - u_tilt.y) * 1.6) * 4.5), 2.0);',
        '  float cornerDist = (uv.x + uv.y) - (2.0 - 0.34 * u_peel);',
        '  float peelShadow = smoothstep(-0.18, 0.0, cornerDist) * (1.0 - smoothstep(0.0, 0.06, cornerDist)) * 0.35 * u_peel;',
        '  float peelBack = smoothstep(-0.02, 0.015, cornerDist) * u_peel;',
        '  vec3 col = mix(vec3(0.0), irid, step(u_finish, 0.5) * 0.55);',
        '  col = mix(col, vec3(1.0) * spec, step(0.5, u_finish) * step(u_finish, 1.5) * 0.45);',
        '  float alpha = step(u_finish, 0.5) * (0.28 + spec * 0.18) + step(0.5, u_finish) * step(u_finish, 1.5) * spec * 0.26;',
        '  col = mix(col, vec3(0.05), peelShadow);',
        '  alpha = max(alpha, peelShadow);',
        '  col = mix(col, vec3(0.97, 0.95, 0.91), peelBack);',
        '  alpha = max(alpha, peelBack * 0.9);',
        '  gl_FragColor = vec4(col, clamp(alpha, 0.0, 0.92));',
        '}',
      ].join('\\n');
      const MAX_GL_CONTEXTS = 6;
      const activeStages = [];
      const finishCode = (name) => (name === 'holographic' ? 0 : name === 'gloss' ? 1 : name === 'matte' ? 2 : 3);
      const detachGl = (stage) => {
        const idx = activeStages.indexOf(stage);
        if (idx >= 0) activeStages.splice(idx, 1);
        if (stage._glDispose) stage._glDispose();
        stage._glDispose = null;
        stage._glUpdate = null;
        stage.classList.remove('has-webgl');
      };
      const attachGl = (stage) => {
        if (stage._glUpdate) return;
        const canvas = stage.querySelector('.stk-webgl');
        if (!canvas) return;
        while (activeStages.length >= MAX_GL_CONTEXTS) detachGl(activeStages[0]);
        const gl = canvas.getContext('webgl', { alpha: true, premultipliedAlpha: false });
        if (!gl) return;
        const compile = (type, src) => {
          const s = gl.createShader(type);
          if (!s) return null;
          gl.shaderSource(s, src);
          gl.compileShader(s);
          return gl.getShaderParameter(s, gl.COMPILE_STATUS) ? s : null;
        };
        const loseContext = () => {
          const ext = gl.getExtension('WEBGL_lose_context');
          if (ext) ext.loseContext();
        };
        const vs = compile(gl.VERTEX_SHADER, VS);
        const fs = compile(gl.FRAGMENT_SHADER, FS);
        if (!vs || !fs) { loseContext(); return; }
        const prog = gl.createProgram();
        if (!prog) { loseContext(); return; }
        gl.attachShader(prog, vs);
        gl.attachShader(prog, fs);
        gl.linkProgram(prog);
        if (!gl.getProgramParameter(prog, gl.LINK_STATUS)) { loseContext(); return; }
        gl.useProgram(prog);
        const buf = gl.createBuffer();
        gl.bindBuffer(gl.ARRAY_BUFFER, buf);
        gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 1, -1, -1, 1, 1, 1]), gl.STATIC_DRAW);
        const loc = gl.getAttribLocation(prog, 'p');
        gl.enableVertexAttribArray(loc);
        gl.vertexAttribPointer(loc, 2, gl.FLOAT, false, 0, 0);
        const uTilt = gl.getUniformLocation(prog, 'u_tilt');
        const uPeel = gl.getUniformLocation(prog, 'u_peel');
        const uFinish = gl.getUniformLocation(prog, 'u_finish');
        let raf = 0;
        let tx = 0, ty = 0, tp = 0;
        const draw = () => {
          raf = 0;
          gl.viewport(0, 0, canvas.width, canvas.height);
          gl.clearColor(0, 0, 0, 0);
          gl.clear(gl.COLOR_BUFFER_BIT);
          gl.useProgram(prog);
          gl.uniform2f(uTilt, tx, ty);
          gl.uniform1f(uPeel, tp);
          gl.uniform1f(uFinish, finishCode(stage.getAttribute('data-finish') || 'holographic'));
          gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
        };
        stage._glUpdate = (nx, ny, peel) => {
          tx = nx; ty = ny; tp = peel;
          if (!raf) raf = window.requestAnimationFrame(draw);
        };
        stage._glDispose = () => {
          if (raf) window.cancelAnimationFrame(raf);
          const ext = gl.getExtension('WEBGL_lose_context');
          if (ext) ext.loseContext();
        };
        activeStages.push(stage);
        stage.classList.add('has-webgl');
        draw();
      };
      const stages = Array.from(document.querySelectorAll('.stk-stage'));
      if (typeof IntersectionObserver === 'function') {
        const io = new IntersectionObserver((entries) => {
          for (const entry of entries) {
            if (entry.isIntersecting) attachGl(entry.target);
            else detachGl(entry.target);
          }
        }, { rootMargin: '80px' });
        stages.forEach((st) => io.observe(st));
      } else {
        stages.slice(0, MAX_GL_CONTEXTS).forEach(attachGl);
      }
    })();

    document.querySelectorAll('[data-set-finish]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const finish = btn.getAttribute('data-set-finish');
        document.querySelectorAll('[data-set-finish]').forEach((b) => {
          const on = b === btn;
          b.classList.toggle('active', on);
          b.setAttribute('aria-pressed', String(on));
        });
        document.querySelectorAll('.stk-stage').forEach((st) => {
          st.setAttribute('data-finish', finish);
          if (st._glUpdate) st._glUpdate(0, 0, 0);
        });
      });
    });

    document.getElementById('toggle-cut').addEventListener('click', (e) => {
      const on = e.currentTarget.classList.toggle('active');
      e.currentTarget.setAttribute('aria-pressed', String(on));
      document.body.classList.toggle('show-cut', on);
    });
    document.getElementById('toggle-white').addEventListener('click', (e) => {
      const on = e.currentTarget.classList.toggle('active');
      e.currentTarget.setAttribute('aria-pressed', String(on));
      document.body.classList.toggle('show-white', on);
    });

    function computePack(skus) {
      const c = skus.length;
      if (c === 0) return { label: 'Add stickers to start a pack', price: 0, ship: 0, save: 0, margin: 'ready' };
      const ala = c * 500;
      const isEs = currentLang === 'es';
      const tier = c >= 10 ? { id: isEs ? 'Pack de 10 Boveda' : '10-Pack Vault', price: 3900 + (c - 10) * 350, ship: 0, pod: 115 * c, actualShip: 490 }
        : c >= 5 ? { id: isEs ? 'Pack de 5 Inicial' : '5-Pack Starter Stack', price: 2400 + (c - 5) * 350, ship: 0, pod: 140 * c, actualShip: 450 }
        : c >= 3 ? { id: isEs ? 'Pack de 3 Curado' : '3-Pack Curated', price: c === 3 ? 1600 : 2100, ship: 399, pod: 180 * c, actualShip: 399 }
        : { id: isEs ? 'Vinilo Individual 3"' : 'Single 3" Vinyl', price: c * 500, ship: 399, pod: 220 * c, actualShip: 399 };
      const gross = tier.price + tier.ship;
      const fee = Math.round(gross * 0.029) + 30;
      const marginPct = ((gross - tier.pod - tier.actualShip - fee) / gross) * 100;
      const floorPct = c === 1 ? 22 : 40;
      const marginLabel = marginPct >= floorPct
        ? marginPct.toFixed(1) + '% OK'
        : marginPct.toFixed(1) + (isEs ? '% BLOQUEADO (<' : '% BLOCKED (<') + floorPct + '%)';
      const unitWord = isEs ? (c === 1 ? ' seleccionado' : ' seleccionados') : ' selected';
      return { label: tier.id + ' (' + c + unitWord + ')', price: tier.price, ship: tier.ship, save: Math.max(0, ala - tier.price), margin: marginLabel };
    }

    let currentLang = 'en';
    function renderPack() {
      const list = document.getElementById('pack-list');
      list.innerHTML = '';
      pack.forEach((sku, idx) => {
        const li = document.createElement('li');
        const label = document.createElement('span');
        const ed = BY_SKU[sku];
        const title = ed ? (currentLang === 'es' ? ed.titleEs : ed.title) : sku;
        label.textContent = title;
        const rm = document.createElement('button');
        rm.type = 'button';
        rm.textContent = '×';
        rm.setAttribute('aria-label', (currentLang === 'es' ? 'Quitar ' : 'Remove ') + title);
        rm.addEventListener('click', () => { pack.splice(idx, 1); renderPack(); });
        li.appendChild(label);
        li.appendChild(rm);
        list.appendChild(li);
      });
      const res = computePack(pack);
      document.getElementById('tier-label').textContent = pack.length === 0
        ? (currentLang === 'es' ? 'Agrega stickers para armar un pack' : res.label)
        : res.label;
      document.getElementById('progress-fill').style.width = Math.min(100, (pack.length / 5) * 100) + '%';
      document.getElementById('tot-items').textContent = String(pack.length);
      document.getElementById('tot-ship').textContent = '$' + (res.ship / 100).toFixed(2);
      const saveRow = document.getElementById('tot-save-row');
      saveRow.style.display = res.save > 0 ? 'flex' : 'none';
      document.getElementById('tot-save').textContent = '$' + (res.save / 100).toFixed(2);
      document.getElementById('tot-margin').textContent = res.margin === 'ready' && currentLang === 'es' ? 'listo' : res.margin;
      document.getElementById('tot-grand').textContent = '$' + ((res.price + res.ship) / 100).toFixed(2);
    }

    document.querySelectorAll('[data-add]').forEach((btn) => {
      btn.addEventListener('click', () => {
        pack.push(btn.getAttribute('data-add'));
        renderPack();
      });
    });

    const drawer = document.getElementById('drawer');
    const drawerClose = document.getElementById('drawer-close');
    let lastFocused = null;
    const closeDrawer = () => {
      drawer.classList.remove('open');
      if (lastFocused && typeof lastFocused.focus === 'function') lastFocused.focus();
      lastFocused = null;
    };
    document.querySelectorAll('[data-inspect]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const ed = BY_SKU[btn.getAttribute('data-inspect')];
        if (!ed) return;
        lastFocused = document.activeElement;
        document.getElementById('drawer-title').textContent = (currentLang === 'es' ? ed.titleEs : ed.title) + ' (' + ed.sku + ')';
        document.getElementById('drawer-body').textContent =
          'Model: ' + ed.originModel + ' | Medium: ' + ed.medium + ' | DPI: ' + ed.dpi +
          ' | Bleed: ' + ed.bleedMm + 'mm | Compost seeds: ' + (ed.seedIds.join(', ') || 'none') +
          ' | Packet SHA-256: ' + ed.packetSha256;
        document.getElementById('drawer-code').textContent = ed.previewSvg;
        drawer.classList.add('open');
        drawerClose.focus();
      });
    });
    drawerClose.addEventListener('click', closeDrawer);
    drawer.addEventListener('click', (ev) => { if (ev.target === drawer) closeDrawer(); });
    document.addEventListener('keydown', (ev) => {
      if (!drawer.classList.contains('open')) return;
      if (ev.key === 'Escape') { ev.preventDefault(); closeDrawer(); return; }
      if (ev.key === 'Tab') {
        const focusables = drawer.querySelectorAll('button, [href], input, select, textarea, [tabindex]:not([tabindex="-1"])');
        if (focusables.length === 0) return;
        const first = focusables[0];
        const last = focusables[focusables.length - 1];
        if (ev.shiftKey && document.activeElement === first) { ev.preventDefault(); last.focus(); }
        else if (!ev.shiftKey && document.activeElement === last) { ev.preventDefault(); first.focus(); }
      }
    });

    const checkoutBtn = document.getElementById('checkout-btn');
    async function runCheckout(skus) {
      const msg = document.getElementById('checkout-msg');
      if (!Array.isArray(skus) || skus.length === 0) {
        msg.textContent = currentLang === 'es' ? 'Agrega al menos 1 sticker antes de pagar.' : 'Add at least 1 sticker before checkout.';
        return { ok: false, error: 'empty_pack' };
      }
      if (checkoutBtn.disabled) return { ok: false, error: 'in_flight' };
      checkoutBtn.disabled = true;
      msg.textContent = currentLang === 'es' ? 'Verificando...' : 'Verifying checkout...';
      try {
        const res = await fetch('/mcp', {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({
            jsonrpc: '2.0',
            id: 1,
            method: 'tools/call',
            params: { name: 'kiln_create_acp_checkout', arguments: { skus } },
          }),
        });
        const data = await res.json().catch(() => null);
        const detail = data?.result?.content?.[0]?.text || data?.error?.message || (data ? JSON.stringify(data) : ('HTTP ' + res.status));
        msg.textContent = !res.ok ? ('Checkout error (' + res.status + '): ' + detail) : detail;
        return { ok: res.ok && !data?.result?.isError, detail };
      } catch (err) {
        const detail = String(err?.message || err || 'Network error');
        msg.textContent = (currentLang === 'es' ? 'Error de red: ' : 'Checkout request failed: ') + detail;
        return { ok: false, error: detail };
      } finally {
        checkoutBtn.disabled = false;
      }
    }
    checkoutBtn.addEventListener('click', () => { void runCheckout(pack); });

    function setLang(lang) {
      currentLang = lang;
      document.documentElement.lang = lang;
      document.getElementById('lang-en').classList.toggle('active', lang === 'en');
      document.getElementById('lang-en').setAttribute('aria-pressed', String(lang === 'en'));
      document.getElementById('lang-es').classList.toggle('active', lang === 'es');
      document.getElementById('lang-es').setAttribute('aria-pressed', String(lang === 'es'));
      document.querySelectorAll('[data-en][data-es]').forEach((el) => {
        el.textContent = el.getAttribute(lang === 'es' ? 'data-es' : 'data-en');
      });
      document.querySelectorAll('[data-i18n-en][data-i18n-es]').forEach((el) => {
        el.textContent = el.getAttribute(lang === 'es' ? 'data-i18n-es' : 'data-i18n-en');
      });
      renderPack();
    }
    document.getElementById('lang-en').addEventListener('click', () => setLang('en'));
    document.getElementById('lang-es').addEventListener('click', () => setLang('es'));

    // Register W3C WebMCP tools when supported by the browser agent runtime.
    if (navigator.modelContext && typeof navigator.modelContext.registerTool === 'function') {
      const register = (tool) => {
        try { navigator.modelContext.registerTool(tool); } catch { /* ignore unsupported registration */ }
      };
      register({
        name: 'addToPack',
        description: 'Add one certified sticker SKU to the human pack builder.',
        inputSchema: { type: 'object', required: ['sku'], properties: { sku: { type: 'string' } } },
        execute: async ({ sku }) => {
          if (!BY_SKU[sku]) return { ok: false, error: 'unknown_sku' };
          pack.push(sku);
          renderPack();
          return { ok: true, count: pack.length };
        },
      });
      register({
        name: 'selectFinish',
        description: 'Select the vinyl finish on the preview.',
        inputSchema: { type: 'object', required: ['finish'], properties: { finish: { type: 'string', enum: ['holographic', 'matte', 'clear', 'gloss'] } } },
        execute: async ({ finish }) => {
          const btn = document.querySelector('[data-set-finish="' + String(finish).replace(/[^a-z]/gi, '') + '"]');
          if (!btn) return { ok: false, error: 'unknown_finish' };
          btn.click();
          return { ok: true, finish };
        },
      });
      register({
        name: 'openCheckout',
        description: 'Verify the current pack against the margin gate and open the ACP checkout envelope.',
        inputSchema: { type: 'object', required: ['skus'], properties: { skus: { type: 'array', items: { type: 'string' }, minItems: 1 } } },
        execute: async ({ skus } = {}) => {
          const target = Array.isArray(skus) && skus.length > 0 ? skus.map(String) : [...pack];
          return runCheckout(target);
        },
      });
    }

    renderPack();
  </script>
</body>
</html>`;
  return html.replace('__K1LN_META_CSP__', escapeHtml(buildStorefrontCsp(html, false)));
}
const SAFE_FALLBACK_SVG = '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 100 100"><rect x="10" y="10" width="80" height="80" rx="4" fill="#dcd7ce" stroke="#15181c" stroke-width="3"/></svg>';
function sanitizeAudioSpec(raw: CertifiedStickerEdition['audioSpec']): { bpm: number; rootHz: number; pattern: number[] } {
  const bpm = typeof raw?.bpm === 'number' && Number.isFinite(raw.bpm) ? Math.min(300, Math.max(30, raw.bpm)) : 112;
  const rootHz = typeof raw?.rootHz === 'number' && Number.isFinite(raw.rootHz) ? Math.min(2000, Math.max(40, raw.rootHz)) : 220;
  const pattern = Array.isArray(raw?.pattern)
    ? raw.pattern.filter((n): n is number => typeof n === 'number' && Number.isFinite(n)).map((n) => Math.max(-24, Math.min(36, n)))
    : [];
  return { bpm, rootHz, pattern: pattern.length > 0 ? pattern : [0, 3, 7, 10, 7, 3, 5, 12] };
}
export function renderSonicPlayHtml(edition: CertifiedStickerEdition): string {
  const spec = sanitizeAudioSpec(edition.audioSpec);
  const safeSvg = validateStickerSvgSafety(edition.previewSvg).length === 0 ? edition.previewSvg : SAFE_FALLBACK_SVG;
  const html = `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1" />
  <meta http-equiv="Content-Security-Policy" content="__K1LN_SONIC_CSP__" />
  <title>${escapeHtml(edition.title)} — k1ln.dev Sonic Sticker</title>
  <style>
    * { box-sizing: border-box; }
    body { margin: 0; min-height: 100vh; display: grid; place-items: center; background: #eae7e1; color: #15181c; font-family: 'Plus Jakarta Sans', ui-sans-serif, system-ui, sans-serif; padding: 20px; }
    .card { width: min(520px, 100%); border: 2px solid #15181c; background: #f5f3ef; padding: 24px; display: grid; gap: 16px; }
    .art { width: min(220px, 100%); aspect-ratio: 1 / 1; margin: 0 auto; }
    .art svg { width: 100%; height: 100%; display: block; }
    button { border: 1.5px solid #15181c; background: #184785; color: #f5f3ef; font-family: 'IBM Plex Mono', ui-monospace, monospace; font-weight: 700; padding: 12px 16px; cursor: pointer; }
    button:focus-visible, a:focus-visible { outline: 2px solid #15181c; outline-offset: 2px; }
    .meta { font-family: 'IBM Plex Mono', ui-monospace, monospace; font-size: 0.78rem; color: #454b54; overflow-wrap: anywhere; }
  </style>
</head>
<body>
  <main class="card">
    <div class="meta">k1ln.dev / sonic edition / ${escapeHtml(edition.sku)}</div>
    <h1 style="margin:0;font-family:'Bricolage Grotesque',ui-sans-serif,sans-serif;font-weight:700;letter-spacing:-0.02em">${escapeHtml(edition.title)}</h1>
    <div class="art">${safeSvg}</div>
    <div class="meta">BPM ${escapeHtml(String(spec.bpm))} · Root ${escapeHtml(String(spec.rootHz))} Hz · Steps ${escapeHtml(spec.pattern.join(', '))}</div>
    <button type="button" id="play-btn">Play WebAudio Synth</button>
    <a href="/" class="meta" style="color:#184785">Back to k1ln.dev rack</a>
  </main>
  <script>
    const SPEC = ${safeJsonForScript(spec)};
    let timer = null;
    let ctx = null;
    document.getElementById('play-btn').addEventListener('click', (e) => {
      if (timer) {
        clearInterval(timer);
        timer = null;
        e.currentTarget.textContent = 'Play WebAudio Synth';
        return;
      }
      ctx = ctx || new (window.AudioContext || window.webkitAudioContext)();
      let step = 0;
      const stepMs = (60 / SPEC.bpm / 2) * 1000;
      const playNote = () => {
        const semi = SPEC.pattern[step % SPEC.pattern.length];
        step += 1;
        const osc = ctx.createOscillator();
        const gain = ctx.createGain();
        osc.type = 'triangle';
        osc.frequency.value = SPEC.rootHz * Math.pow(2, semi / 12);
        gain.gain.setValueAtTime(0.16, ctx.currentTime);
        gain.gain.exponentialRampToValueAtTime(0.001, ctx.currentTime + 0.24);
        osc.connect(gain);
        gain.connect(ctx.destination);
        osc.start();
        osc.stop(ctx.currentTime + 0.25);
      };
      playNote();
      timer = setInterval(playNote, stepMs);
      e.currentTarget.textContent = 'Stop Synth';
    });
  </script>
</body>
</html>`;
  return html.replace('__K1LN_SONIC_CSP__', escapeHtml(buildStorefrontCsp(html, false)));
}
