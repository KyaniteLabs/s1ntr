/* sinter-look 1.0.0 - own code (S1NTR). CRT / phosphor / film-grain overlay for any page.
 * Port of the launch-reel look (d10/look/look.py): 6% raster on every third line,
 * optical vignette (0.6 stop at the corners), zero-mean grain, optional phosphor tint.
 * Preserves the canonical launch-reel PHOSPHOR table verbatim while defaulting untagged
 * callers to a real OKLCH-derived warm-amber/mineral phosphor (no unrequested lavender wash). */
(function (root) {
  'use strict';
  // Seven phosphor hues 51.4 degrees apart in OKLCH (body / core); s1ntr is P7 (launch-reel table).
  var PHOSPHOR = {
    kai: { body: '#d42e9f', core: '#ffe1f2' }, claude: { body: '#f3572b', core: '#ffe3d9' },
    you: { body: '#b29cff', core: '#e6dcff' }, codex: { body: '#69dd3d', core: '#def2d9' },
    cursor: { body: '#44d6cf', core: '#cef4f1' }, hermes: { body: '#37abf4', core: '#d5efff' },
    s1ntr: { body: '#b29cff', core: '#e6dcff' }
  };
  function clamp01(v) { return v < 0 ? 0 : v > 1 ? 1 : v; }
  function linearToSrgb(c) {
    c = clamp01(c);
    return c <= 0.0031308 ? 12.92 * c : 1.055 * Math.pow(c, 1 / 2.4) - 0.055;
  }
  function oklchToHex(L, C, Hdeg) {
    var rad = (Hdeg * Math.PI) / 180;
    var a = C * Math.cos(rad);
    var b = C * Math.sin(rad);
    var l_ = L + 0.3963377774 * a + 0.2158037573 * b;
    var m_ = L - 0.1055613458 * a - 0.0638541728 * b;
    var s_ = L - 0.0894841775 * a - 1.2914855480 * b;
    var l = l_ * l_ * l_;
    var m = m_ * m_ * m_;
    var s = s_ * s_ * s_;
    var r = 4.0767416621 * l - 3.3077115913 * m + 0.2309699292 * s;
    var g = -1.2684380046 * l + 2.6097574011 * m - 0.3413193965 * s;
    var bl = -0.0041960863 * l - 0.7034186147 * m + 1.7076147010 * s;
    function hex2(n) {
      var v = Math.round(linearToSrgb(n) * 255).toString(16);
      return v.length < 2 ? '0' + v : v;
    }
    return '#' + hex2(r) + hex2(g) + hex2(bl);
  }
  function derivePhosphor(seedOrHue) {
    var h = (typeof seedOrHue === 'number' && Number.isFinite(seedOrHue)) ? seedOrHue : 68;
    if (typeof seedOrHue === 'string') {
      h = 2166136261;
      for (var i = 0; i < seedOrHue.length; i++) { h ^= seedOrHue.charCodeAt(i); h = Math.imul(h, 16777619); }
      h = (h >>> 0) % 360;
      // Avoid defaulting hashed names into the AI-lavender band (275..315 deg).
      if (h >= 275 && h <= 315) h = (h + 62) % 360;
    }
    h = ((h % 360) + 360) % 360;
    return { body: oklchToHex(0.76, 0.13, h), core: oklchToHex(0.93, 0.05, h) };
  }
  function drawRoundedBezel(g, w, h, curvature) {
    var radius = Math.min(w, h) * (0.045 + curvature * 0.085);
    var inset = Math.min(w, h) * (0.006 + curvature * 0.012);
    g.save();
    g.beginPath();
    g.rect(0, 0, w, h);
    g.moveTo(inset + radius, inset);
    g.arcTo(w - inset, inset, w - inset, h - inset, radius);
    g.arcTo(w - inset, h - inset, inset, h - inset, radius);
    g.arcTo(inset, h - inset, inset, inset, radius);
    g.arcTo(inset, inset, w - inset, inset, radius);
    g.closePath();
    g.fillStyle = 'rgba(8,10,14,' + Math.min(0.88, 0.35 + curvature * 0.5) + ')';
    g.fill('evenodd');
    g.beginPath();
    g.moveTo(inset + radius, inset);
    g.arcTo(w - inset, inset, w - inset, h - inset, radius);
    g.arcTo(w - inset, h - inset, inset, h - inset, radius);
    g.arcTo(inset, h - inset, inset, inset, radius);
    g.arcTo(inset, inset, w - inset, inset, radius);
    g.closePath();
    g.strokeStyle = 'rgba(255,255,255,' + Math.min(0.16, 0.06 + curvature * 0.08) + ')';
    g.lineWidth = 1.25;
    g.stroke();
    g.restore();
  }
  function apply(opts) {
    opts = opts || {};
    var raster = opts.raster == null ? 0.06 : opts.raster;
    var vignette = opts.vignette == null ? 0.6 : opts.vignette;
    var grain = opts.grain == null ? 1 : opts.grain;
    var tint = opts.tint == null ? 0 : opts.tint;
    var halation = opts.halation == null ? 0 : opts.halation;
    var aberration = opts.aberration == null ? 0 : opts.aberration;
    var curvature = opts.curvature == null ? 0 : opts.curvature;
    var seedInput = opts.seed != null ? opts.seed : 68;
    var ph = opts.customPhosphor && opts.customPhosphor.body
      ? opts.customPhosphor
      : opts.phosphor && Object.prototype.hasOwnProperty.call(PHOSPHOR, opts.phosphor)
        ? PHOSPHOR[opts.phosphor]
        : derivePhosphor(seedInput);
    var rngState = 1337;
    if (typeof opts.seed === 'string') {
      var sh = 2166136261;
      for (var si = 0; si < opts.seed.length; si++) { sh ^= opts.seed.charCodeAt(si); sh = Math.imul(sh, 16777619); }
      rngState = (sh >>> 0) || 1337;
    } else if (typeof opts.seed === 'number' && Number.isFinite(opts.seed)) {
      rngState = (opts.seed >>> 0) || 1337;
    }
    function nextRand() {
      rngState = (rngState + 0x6d2b79f5) >>> 0;
      var t = Math.imul(rngState ^ (rngState >>> 15), 1 | rngState);
      t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    }
    var c = document.createElement('canvas');
    c.setAttribute('data-sinter-look', '');
    c.style.cssText = 'position:fixed;left:0;top:0;width:100vw;height:100vh;pointer-events:none;z-index:2147483000';
    document.body.appendChild(c);
    var g = c.getContext('2d'), noise = document.createElement('canvas'), alive = true, raf = 0;
    noise.width = noise.height = 128;
    function size() { c.width = Math.max(1, innerWidth); c.height = Math.max(1, innerHeight); }
    function frame() {
      if (!alive) return;
      var w = c.width, h = c.height, i;
      g.clearRect(0, 0, w, h);
      if (tint > 0) { g.globalAlpha = 0.16 * tint; g.fillStyle = ph.body; g.globalCompositeOperation = 'soft-light'; g.fillRect(0, 0, w, h); g.globalCompositeOperation = 'source-over'; g.globalAlpha = 1; }
      if (halation > 0) {
        var hr = Math.hypot(w, h) / 2, hgr = g.createRadialGradient(w / 2, h / 2, hr * 0.48, w / 2, h / 2, hr);
        hgr.addColorStop(0, 'rgba(255,112,56,0)'); hgr.addColorStop(1, 'rgba(255,112,56,' + Math.min(0.28, halation * 0.24) + ')');
        g.globalCompositeOperation = 'screen'; g.fillStyle = hgr; g.fillRect(0, 0, w, h); g.globalCompositeOperation = 'source-over';
      }
      if (aberration > 0) {
        var edge = Math.max(2, Math.round(aberration * 10));
        g.fillStyle = 'rgba(255,60,80,' + Math.min(0.14, aberration * 0.12) + ')'; g.fillRect(0, 0, edge, h);
        g.fillStyle = 'rgba(60,160,255,' + Math.min(0.14, aberration * 0.12) + ')'; g.fillRect(w - edge, 0, edge, h);
      }
      if (vignette > 0) {
        var r = Math.hypot(w, h) / 2, gr = g.createRadialGradient(w / 2, h / 2, r * 0.38, w / 2, h / 2, r);
        gr.addColorStop(0, 'rgba(0,0,0,0)'); gr.addColorStop(1, 'rgba(0,0,0,' + (1 - Math.pow(2, -vignette)) + ')');
        g.fillStyle = gr; g.fillRect(0, 0, w, h);
      }
      if (curvature > 0) drawRoundedBezel(g, w, h, curvature);
      if (raster > 0) { g.fillStyle = 'rgba(0,0,0,' + raster + ')'; for (i = 2; i < h; i += 3) g.fillRect(0, i, w, 1); }
      if (grain > 0) {
        var n = noise.getContext('2d'), d = n.createImageData(128, 128), a = 255 * 0.065 * grain;
        for (i = 0; i < d.data.length; i += 4) { var v = nextRand() > 0.5 ? 255 : 0; d.data[i] = d.data[i + 1] = d.data[i + 2] = v; d.data[i + 3] = nextRand() * a; }
        n.putImageData(d, 0, 0);
        g.fillStyle = g.createPattern(noise, 'repeat'); g.fillRect(0, 0, w, h);
      }
      raf = requestAnimationFrame(frame);
    }
    size(); addEventListener('resize', size); frame();
    return { canvas: c, destroy: function () { alive = false; cancelAnimationFrame(raf); removeEventListener('resize', size); c.remove(); } };
  }
  root.SinterLook = { PHOSPHOR: PHOSPHOR, derivePhosphor: derivePhosphor, apply: apply };
})(typeof window !== 'undefined' ? window : globalThis);
