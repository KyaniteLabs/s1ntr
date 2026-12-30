/* sinter-cinema 1.0.0 - own code (S1NTR, AGPL-3.0-only).
 * Zero-dependency deterministic multi-act code-cinema runtime:
 * - Mulberry32 seeded PRNG, 2D value/gradient noise, fbm, ridge, curl
 * - Easing library (quad, cubic, quart, expo, back, spring, stepped, stagger, envelope)
 * - Responsive stage canvas + offscreen bg/mid/fg/hud + persist buffers
 * - Multi-act choreographer with mathematical transitions
 * - Camera rig (pan, zoom, rotate, shake, gate weave)
 * - High-craft era drawing primitives
 * - 12 WebGL1 post-processing pipelines with deterministic 2D fallback
 * - Declarative procedural 16-bit PCM WAV soundtrack synthesizer
 * - Deterministic hooks: __sinterStep, __sinterCinemaMeta, __sinterRenderWav
 */
(function (root) {
  'use strict';

  function clamp(v, lo, hi) {
    return v < lo ? lo : v > hi ? hi : v;
  }

  function lerp(a, b, t) {
    return a + (b - a) * t;
  }

  function smoothstep(e0, e1, x) {
    var t = clamp((x - e0) / (e1 - e0 || 1e-6), 0, 1);
    return t * t * (3 - 2 * t);
  }

  /* ---------- Seeded PRNG (Mulberry32) ---------- */
  function createRng(seed) {
    var s = (Number(seed) >>> 0) || 42;
    function rand() {
      s = (s + 0x6d2b79f5) >>> 0;
      var t = Math.imul(s ^ (s >>> 15), 1 | s);
      t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    }
    var hasSpare = false;
    var spare = 0;
    return {
      rand: rand,
      range: function (a, b) {
        return a + (b - a) * rand();
      },
      int: function (a, b) {
        var lo = Math.ceil(Math.min(a, b));
        var hi = Math.floor(Math.max(a, b));
        return lo + Math.floor(rand() * (hi - lo + 1));
      },
      pick: function (arr) {
        if (!arr || !arr.length) return undefined;
        return arr[Math.floor(rand() * arr.length)];
      },
      gaussian: function () {
        if (hasSpare) {
          hasSpare = false;
          return spare;
        }
        var u = 0;
        var v = 0;
        while (u === 0) u = rand();
        while (v === 0) v = rand();
        var mag = Math.sqrt(-2.0 * Math.log(u));
        spare = mag * Math.sin(2.0 * Math.PI * v);
        hasSpare = true;
        return mag * Math.cos(2.0 * Math.PI * v);
      },
      fork: function (salt) {
        return createRng((s ^ Math.imul((Number(salt) >>> 0) + 1, 2654435761)) >>> 0);
      },
    };
  }

  /* ---------- Deterministic Noise ---------- */
  function hash2(ix, iy, seed) {
    var h = Math.imul(ix | 0, 374761393) + Math.imul(iy | 0, 668265263) + Math.imul((seed | 0) + 1, 1442695041);
    h = (h ^ (h >>> 13)) | 0;
    h = Math.imul(h, 1274126177);
    return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
  }

  function valueNoise2(x, y, seed) {
    var ix = Math.floor(x);
    var iy = Math.floor(y);
    var fx = x - ix;
    var fy = y - iy;
    var ux = fx * fx * (3 - 2 * fx);
    var uy = fy * fy * (3 - 2 * fy);
    var s = seed | 0;
    var a = hash2(ix, iy, s);
    var b = hash2(ix + 1, iy, s);
    var c = hash2(ix, iy + 1, s);
    var d = hash2(ix + 1, iy + 1, s);
    return lerp(lerp(a, b, ux), lerp(c, d, ux), uy);
  }

  function createNoise(seed) {
    var s = (Number(seed) | 0) || 42;
    function n2(x, y) {
      return valueNoise2(x, y, s) * 2 - 1;
    }
    function fbm(x, y, octaves) {
      var oct = clamp(octaves || 4, 1, 8);
      var sum = 0;
      var amp = 0.5;
      var freq = 1;
      var norm = 0;
      for (var i = 0; i < oct; i++) {
        sum += amp * n2(x * freq, y * freq);
        norm += amp;
        amp *= 0.5;
        freq *= 2.03;
      }
      return sum / (norm || 1);
    }
    function ridge(x, y, octaves) {
      var oct = clamp(octaves || 4, 1, 8);
      var sum = 0;
      var amp = 0.5;
      var freq = 1;
      var norm = 0;
      for (var i = 0; i < oct; i++) {
        var v = 1 - Math.abs(n2(x * freq, y * freq));
        sum += amp * v * v;
        norm += amp;
        amp *= 0.5;
        freq *= 2.07;
      }
      return sum / (norm || 1);
    }
    function curl(x, y, t) {
      var eps = 0.015;
      var tt = (t || 0) * 0.35;
      var dx = fbm(x + eps + tt, y - tt * 0.6, 3) - fbm(x - eps + tt, y - tt * 0.6, 3);
      var dy = fbm(x + tt, y + eps - tt * 0.6, 3) - fbm(x + tt, y - eps - tt * 0.6, 3);
      var vx = dy / (2 * eps);
      var vy = -dx / (2 * eps);
      var mag = Math.hypot(vx, vy) || 1;
      return [vx / mag, vy / mag];
    }
    return { value2: valueNoise2, n2: n2, fbm: fbm, ridge: ridge, curl: curl };
  }

  /* ---------- Easing Library ---------- */
  var ease = {
    linear: function (p) { return clamp(p, 0, 1); },
    inQuad: function (p) { p = clamp(p, 0, 1); return p * p; },
    outQuad: function (p) { p = clamp(p, 0, 1); return 1 - (1 - p) * (1 - p); },
    inOutCubic: function (p) {
      p = clamp(p, 0, 1);
      return p < 0.5 ? 4 * p * p * p : 1 - Math.pow(-2 * p + 2, 3) / 2;
    },
    outQuart: function (p) {
      p = clamp(p, 0, 1);
      return 1 - Math.pow(1 - p, 4);
    },
    outExpo: function (p) {
      p = clamp(p, 0, 1);
      return p >= 1 ? 1 : 1 - Math.pow(2, -10 * p);
    },
    inOutExpo: function (p) {
      p = clamp(p, 0, 1);
      if (p <= 0) return 0;
      if (p >= 1) return 1;
      return p < 0.5 ? Math.pow(2, 20 * p - 10) / 2 : (2 - Math.pow(2, -20 * p + 10)) / 2;
    },
    outBack: function (p) {
      p = clamp(p, 0, 1);
      var c1 = 1.70158;
      var c3 = c1 + 1;
      return 1 + c3 * Math.pow(p - 1, 3) + c1 * Math.pow(p - 1, 2);
    },
    spring: function (p, stiffness, damping) {
      p = clamp(p, 0, 1);
      if (p <= 0) return 0;
      if (p >= 1) return 1;
      var k = stiffness == null ? 180 : stiffness;
      var d = damping == null ? 14 : damping;
      var w0 = Math.sqrt(Math.max(1, k));
      var zeta = clamp(d / (2 * w0), 0.08, 0.99);
      var wd = w0 * Math.sqrt(1 - zeta * zeta);
      var env = Math.exp(-zeta * w0 * p * 1.1);
      return 1 - env * (Math.cos(wd * p * 1.1) + ((zeta * w0) / wd) * Math.sin(wd * p * 1.1));
    },
    stepped: function (p, steps) {
      var n = Math.max(1, Math.floor(steps || 12));
      return Math.floor(clamp(p, 0, 1) * n) / n;
    },
    stagger: function (p, index, count, overlap) {
      if ((typeof index === 'number' && index > 0 && index < 1) || (typeof count === 'number' && count > 0 && count < 1)) {
        var s0 = clamp(Number(index) || 0, 0, 0.95);
        var s1 = (typeof count === 'number' && count > s0 && count <= 1) ? count : 1;
        return clamp((p - s0) / Math.max(0.05, s1 - s0), 0, 1);
      }
      var total = Math.max(1, count || 1);
      var ov = clamp(overlap == null ? 0.5 : overlap, 0, 0.92);
      var span = 1 / (1 + (total - 1) * (1 - ov));
      var start = index * span * (1 - ov);
      return clamp((p - start) / span, 0, 1);
    },
    envelope: function (t, start, attack, hold, release) {
      var local = t - (start || 0);
      if (local < 0) return 0;
      var a = Math.max(1e-4, attack || 0.01);
      var h = Math.max(0, hold || 0);
      var r = Math.max(1e-4, release || 0.01);
      if (local < a) return local / a;
      if (local < a + h) return 1;
      if (local < a + h + r) return 1 - (local - a - h) / r;
      return 0;
    },
  };

  /* ---------- Color Helpers ---------- */
  function parseHex(hex, fallback) {
    if (typeof hex !== 'string') return fallback || [255, 255, 255];
    var h = hex.replace('#', '').trim();
    if (h.length === 3) h = h[0] + h[0] + h[1] + h[1] + h[2] + h[2];
    if (h.length !== 6) return fallback || [255, 255, 255];
    var n = parseInt(h, 16);
    if (!Number.isFinite(n)) return fallback || [255, 255, 255];
    return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
  }

  function rgba(hex, alpha) {
    var rgb = parseHex(hex, [255, 255, 255]);
    return 'rgba(' + rgb[0] + ',' + rgb[1] + ',' + rgb[2] + ',' + clamp(alpha == null ? 1 : alpha, 0, 1) + ')';
  }

  function rgbToHex(r, g, b) {
    var h = function (v) { return clamp(Math.round(v), 0, 255).toString(16).padStart(2, '0'); };
    return '#' + h(r) + h(g) + h(b);
  }

  function srgbToLinear(c) {
    var v = clamp(c / 255, 0, 1);
    return v <= 0.04045 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4);
  }

  function linearToSrgb(v) {
    var c = clamp(v, 0, 1);
    return Math.round((c <= 0.0031308 ? 12.92 * c : 1.055 * Math.pow(c, 1 / 2.4) - 0.055) * 255);
  }

  function oklchToLinearRgb(L, C, H) {
    var hr = (H * Math.PI) / 180;
    var a = C * Math.cos(hr);
    var b = C * Math.sin(hr);
    var l_ = L + 0.3963377774 * a + 0.2158037573 * b;
    var m_ = L - 0.1055613458 * a - 0.0638541728 * b;
    var s_ = L - 0.0894841775 * a - 1.2914855480 * b;
    var l = l_ * l_ * l_;
    var m = m_ * m_ * m_;
    var s = s_ * s_ * s_;
    return [
      4.0767416621 * l - 3.3077115913 * m + 0.2309699292 * s,
      -1.2684380046 * l + 2.6097574011 * m - 0.3413193965 * s,
      -0.0041960863 * l - 0.7034186147 * m + 1.7076147010 * s,
    ];
  }

  function oklchToRgb(L, C, H) {
    var lVal = clamp(L, 0, 1);
    var cMax = Math.max(0, C);
    var inGamut = function (rgb) {
      return rgb[0] >= 0 && rgb[0] <= 1 && rgb[1] >= 0 && rgb[1] <= 1 && rgb[2] >= 0 && rgb[2] <= 1;
    };
    var lin = oklchToLinearRgb(lVal, cMax, H);
    if (!inGamut(lin)) {
      var lo = 0;
      var hi = cMax;
      for (var i = 0; i < 14; i++) {
        var mid = (lo + hi) * 0.5;
        if (inGamut(oklchToLinearRgb(lVal, mid, H))) lo = mid;
        else hi = mid;
      }
      lin = oklchToLinearRgb(lVal, lo, H);
    }
    return [linearToSrgb(lin[0]), linearToSrgb(lin[1]), linearToSrgb(lin[2])];
  }

  function rgbToOklch(r, g, b) {
    var lr = srgbToLinear(r);
    var lg = srgbToLinear(g);
    var lb = srgbToLinear(b);
    var l = Math.cbrt(0.4122214708 * lr + 0.5363325363 * lg + 0.0514459929 * lb);
    var m = Math.cbrt(0.2119034982 * lr + 0.6806995451 * lg + 0.1073969566 * lb);
    var s = Math.cbrt(0.0883024619 * lr + 0.2817188376 * lg + 0.6299787005 * lb);
    var L = 0.2104542553 * l + 0.7936177850 * m - 0.0040720468 * s;
    var a = 1.9779984951 * l - 2.4285922050 * m + 0.4505937099 * s;
    var bv = 0.0259040371 * l + 0.7827717662 * m - 0.8086757660 * s;
    var C = Math.hypot(a, bv);
    var H = ((Math.atan2(bv, a) * 180) / Math.PI + 360) % 360;
    return [L, C, H];
  }

  function paletteToolsOklch(L, C, H) {
    var rgb = oklchToRgb(L, C, H);
    return rgbToHex(rgb[0], rgb[1], rgb[2]);
  }

  function relativeLuminance(hex) {
    var rgb = parseHex(hex, [128, 128, 128]);
    return 0.2126 * srgbToLinear(rgb[0]) + 0.7152 * srgbToLinear(rgb[1]) + 0.0722 * srgbToLinear(rgb[2]);
  }

  function contrast(hexA, hexB) {
    var la = relativeLuminance(hexA);
    var lb = relativeLuminance(hexB);
    return Number(((Math.max(la, lb) + 0.05) / (Math.min(la, lb) + 0.05)).toFixed(2));
  }

  function ramp(hexA, hexB, steps) {
    var n = clamp(Math.floor(steps || 5), 2, 32);
    var aRgb = parseHex(hexA, [20, 24, 32]);
    var bRgb = parseHex(hexB, [240, 236, 228]);
    var a = rgbToOklch(aRgb[0], aRgb[1], aRgb[2]);
    var b = rgbToOklch(bRgb[0], bRgb[1], bRgb[2]);
    var dH = ((b[2] - a[2] + 540) % 360) - 180;
    var out = [];
    for (var i = 0; i < n; i++) {
      var u = i / (n - 1);
      out.push(paletteToolsOklch(lerp(a[0], b[0], u), lerp(a[1], b[1], u), (a[2] + dH * u + 360) % 360));
    }
    return out;
  }

  var paletteTools = {
    oklch: paletteToolsOklch,
    ramp: ramp,
    contrast: contrast,
    rgbToOklch: rgbToOklch,
    oklchToRgb: oklchToRgb,
  };

  /* ---------- Continuous Default Optics + 12 Optional Era Seed Presets ---------- */
  var DEFAULT_OPTICS = {
    mode: 0, cadenceFps: 0, persist: 0.0,
    barrel: 0.0, scanline: 0.0, grille: 0.0, chroma: 0.0005,
    grain: 0.022, vignette: 0.14, bloom: 0.08, jitter: 0.0,
    trackingTear: 0.0, monochrome: 0.0, halftone: 0.0,
    contrast: 1.05, tint: [1.0, 1.0, 1.0], paper: 0.0, bayer: 0.0,
    scratches: 0.0, graticule: 0.0, bg: '#f4f2ec',
  };
  var STYLES = {
    'crt-1984': Object.assign({}, DEFAULT_OPTICS, {
      mode: 1, barrel: 0.09, scanline: 0.24, grille: 0.16, chroma: 0.0022,
      grain: 0.055, vignette: 0.55, bloom: 0.34, contrast: 1.12,
      tint: [0.96, 1.0, 1.05], bg: '#0c1018',
    }),
    'vhs-broadcast': Object.assign({}, DEFAULT_OPTICS, {
      mode: 2, barrel: 0.03, scanline: 0.15, grille: 0.05, chroma: 0.0055,
      grain: 0.085, vignette: 0.42, bloom: 0.26, jitter: 0.0045, trackingTear: 1.0,
      contrast: 1.06, tint: [1.03, 0.99, 0.96], bg: '#100d18',
    }),
    'saul-bass-1959': Object.assign({}, DEFAULT_OPTICS, {
      mode: 3, cadenceFps: 12, chroma: 0.0018, grain: 0.075, vignette: 0.28,
      bloom: 0.05, jitter: 0.0012, contrast: 1.18, tint: [1.05, 0.99, 0.90],
      paper: 0.16, bg: '#f2e4c9',
    }),
    'bauhaus-1926': Object.assign({}, DEFAULT_OPTICS, {
      mode: 4, chroma: 0.0007, grain: 0.05, vignette: 0.20, bloom: 0.02,
      contrast: 1.12, tint: [1.03, 1.0, 0.94], paper: 0.14, bg: '#f3ede0',
    }),
    'oscilloscope-1968': Object.assign({}, DEFAULT_OPTICS, {
      mode: 5, persist: 0.72, barrel: 0.08, scanline: 0.10, grille: 0.04,
      chroma: 0.0015, grain: 0.045, vignette: 0.62, bloom: 0.50, jitter: 0.0006,
      contrast: 1.24, tint: [0.85, 1.12, 0.94], graticule: 0.26, bg: '#06120c',
    }),
    'scanimate-1976': Object.assign({}, DEFAULT_OPTICS, {
      mode: 6, persist: 0.18, barrel: 0.045, scanline: 0.18, grille: 0.08,
      chroma: 0.0042, grain: 0.06, vignette: 0.40, bloom: 0.42, jitter: 0.0032,
      contrast: 1.16, tint: [1.04, 0.96, 1.06], bg: '#0d0914',
    }),
    'silent-16mm-1924': Object.assign({}, DEFAULT_OPTICS, {
      mode: 7, cadenceFps: 18, barrel: 0.02, chroma: 0.0, grain: 0.11,
      vignette: 0.72, bloom: 0.14, jitter: 0.0035, monochrome: 1.0,
      contrast: 1.28, tint: [1.08, 0.96, 0.78], paper: 0.12, scratches: 0.45,
      bg: '#16120e',
    }),
    'demoscene-1991': Object.assign({}, DEFAULT_OPTICS, {
      mode: 8, barrel: 0.03, scanline: 0.22, grille: 0.10, chroma: 0.0014,
      grain: 0.02, vignette: 0.34, bloom: 0.22, contrast: 1.14,
      tint: [0.98, 1.0, 1.04], bayer: 0.22, bg: '#0b0e1e',
    }),
    'blueprint-1964': Object.assign({}, DEFAULT_OPTICS, {
      mode: 9, chroma: 0.0008, grain: 0.05, vignette: 0.32, bloom: 0.14,
      contrast: 1.10, tint: [0.88, 0.98, 1.12], paper: 0.15, graticule: 0.16,
      bg: '#0f2c59',
    }),
    'risograph-zine': Object.assign({}, DEFAULT_OPTICS, {
      mode: 10, cadenceFps: 12, chroma: 0.0026, grain: 0.085, vignette: 0.18,
      bloom: 0.02, jitter: 0.0008, contrast: 1.12, tint: [1.04, 1.0, 0.93],
      paper: 0.18, bayer: 0.08, halftone: 0.18, bg: '#f6f0e4',
    }),
    'cel-anime-1988': Object.assign({}, DEFAULT_OPTICS, {
      mode: 11, cadenceFps: 12, chroma: 0.0014, grain: 0.045, vignette: 0.30,
      bloom: 0.32, contrast: 1.15, tint: [1.01, 0.99, 1.04], paper: 0.04,
      bg: '#16182c',
    }),
    'swiss-kinetic': Object.assign({}, DEFAULT_OPTICS, {
      mode: 12, chroma: 0.0008, grain: 0.025, vignette: 0.14, bloom: 0.04,
      contrast: 1.06, tint: [1.0, 1.0, 1.0], paper: 0.05, bg: '#f4f2ec',
    }),
  };

  /* ---------- High-Craft Procedural Drawing Primitives ---------- */
  function tracePolygon(ctx, pts, closed) {
    if (!pts || pts.length < 2) return;
    ctx.beginPath();
    ctx.moveTo(pts[0][0], pts[0][1]);
    for (var i = 1; i < pts.length; i++) {
      ctx.lineTo(pts[i][0], pts[i][1]);
    }
    if (closed !== false) ctx.closePath();
  }

  function subdivideRoughPolygon(points, roughness, seed) {
    var r = createRng(seed || 101);
    var out = [];
    var rough = roughness == null ? 2.2 : roughness;
    for (var i = 0; i < points.length; i++) {
      var a = points[i];
      var b = points[(i + 1) % points.length];
      var dx = b[0] - a[0];
      var dy = b[1] - a[1];
      var len = Math.hypot(dx, dy);
      var steps = clamp(Math.round(len / 28), 1, 14);
      var nx = len > 0 ? -dy / len : 0;
      var ny = len > 0 ? dx / len : 0;
      for (var s = 0; s < steps; s++) {
        var f = s / steps;
        var j = s === 0 ? 0 : (r.rand() - 0.5) * 2 * rough;
        out.push([a[0] + dx * f + nx * j, a[1] + dy * f + ny * j]);
      }
    }
    return out;
  }

  var draw = {
    cutoutPolygon: function (ctx, points, fillOrOpts, maybeOpts) {
      if (!points || points.length < 3) return;
      var opts;
      if (typeof fillOrOpts === 'string') {
        var extra = (maybeOpts && typeof maybeOpts === 'object') ? maybeOpts : {};
        opts = Object.assign({}, extra, { fill: fillOrOpts });
        if (opts.shadowOffset == null && (extra.offsetX != null || extra.offsetY != null)) {
          opts.shadowOffset = [extra.offsetX || 0, extra.offsetY || 0];
        }
      } else {
        opts = fillOrOpts || {};
      }
      var rough = subdivideRoughPolygon(points, opts.roughness == null ? 2.4 : opts.roughness, opts.seed || 17);
      var sx = opts.shadowOffset ? opts.shadowOffset[0] : 8;
      var sy = opts.shadowOffset ? opts.shadowOffset[1] : 10;
      ctx.save();
      if (opts.shadowColor !== 'none' && (sx !== 0 || sy !== 0)) {
        ctx.translate(sx, sy);
        tracePolygon(ctx, rough, true);
        ctx.fillStyle = opts.shadowColor || 'rgba(15,12,10,0.28)';
        ctx.fill();
        ctx.translate(-sx, -sy);
      }
      if (opts.inkColor) {
        var ix = opts.inkOffset ? opts.inkOffset[0] : -4;
        var iy = opts.inkOffset ? opts.inkOffset[1] : 3;
        ctx.translate(ix, iy);
        tracePolygon(ctx, rough, true);
        ctx.fillStyle = opts.inkColor;
        ctx.fill();
        ctx.translate(-ix, -iy);
      }
      tracePolygon(ctx, rough, true);
      ctx.fillStyle = opts.fill || '#d9482b';
      ctx.fill();
      if (opts.stroke) {
        ctx.strokeStyle = opts.stroke;
        ctx.lineWidth = opts.lineWidth || 2;
        ctx.stroke();
      }
      ctx.restore();
    },

    phosphorPath: function (ctx, points, opts) {
      if (!points || points.length < 2) return;
      opts = opts || {};
      var color = opts.color || '#38ff9c';
      var core = opts.coreColor || '#e8fff4';
      var width = opts.width || 2.2;
      var glow = opts.glow == null ? 1.0 : opts.glow;
      var closed = Boolean(opts.closed);
      ctx.save();
      ctx.lineCap = 'round';
      ctx.lineJoin = 'round';
      ctx.globalCompositeOperation = 'lighter';
      var passes = [
        [width * 6.5, 0.08 * glow, color],
        [width * 3.0, 0.22 * glow, color],
        [width * 1.4, 0.65, color],
        [Math.max(0.9, width * 0.55), 0.95, core],
      ];
      for (var i = 0; i < passes.length; i++) {
        tracePolygon(ctx, points, closed);
        ctx.lineWidth = passes[i][0];
        ctx.globalAlpha = clamp(passes[i][1], 0, 1);
        ctx.strokeStyle = passes[i][2];
        ctx.stroke();
      }
      ctx.restore();
    },

    lissajous: function (cx, cy, rx, ry, a, b, delta, samples) {
      var n = clamp(Math.floor(samples || 240), 16, 1200);
      var pts = [];
      for (var i = 0; i <= n; i++) {
        var u = (i / n) * Math.PI * 2;
        pts.push([cx + Math.sin(a * u + delta) * rx, cy + Math.sin(b * u) * ry]);
      }
      return pts;
    },

    bauhausGrid: function (ctx, opts) {
      opts = opts || {};
      var w = opts.width || ctx.canvas.width;
      var h = opts.height || ctx.canvas.height;
      var cols = Math.max(2, opts.cols || 12);
      var rows = Math.max(2, opts.rows || 8);
      var margin = opts.margin == null ? 48 : opts.margin;
      var iw = w - margin * 2;
      var ih = h - margin * 2;
      ctx.save();
      ctx.strokeStyle = rgba(opts.stroke || '#1c1b18', opts.alpha == null ? 0.16 : opts.alpha);
      ctx.lineWidth = opts.lineWidth || 1;
      for (var c = 0; c <= cols; c++) {
        var x = margin + (iw * c) / cols;
        ctx.beginPath(); ctx.moveTo(x, margin); ctx.lineTo(x, h - margin); ctx.stroke();
      }
      for (var r = 0; r <= rows; r++) {
        var y = margin + (ih * r) / rows;
        ctx.beginPath(); ctx.moveTo(margin, y); ctx.lineTo(w - margin, y); ctx.stroke();
      }
      if (opts.diagonals) {
        ctx.globalAlpha = 0.5;
        ctx.beginPath();
        ctx.moveTo(margin, margin); ctx.lineTo(w - margin, h - margin);
        ctx.moveTo(w - margin, margin); ctx.lineTo(margin, h - margin);
        ctx.stroke();
      }
      if (opts.subdivisions) {
        ctx.globalAlpha = 0.45;
        ctx.setLineDash([4, 6]);
        for (var sc = 0; sc < cols; sc++) {
          var sx = margin + (iw * (sc + 0.5)) / cols;
          ctx.beginPath(); ctx.moveTo(sx, margin); ctx.lineTo(sx, h - margin); ctx.stroke();
        }
        ctx.setLineDash([]);
      }
      ctx.restore();
    },

    swissTitle: function (ctx, text, x, y, opts) {
      if (!text) return;
      opts = opts || {};
      var size = opts.size || 68;
      var font = opts.font || ('800 ' + size + 'px "Bricolage Grotesque", "Newsreader", "Plus Jakarta Sans", ui-sans-serif, system-ui, sans-serif');
      var color = opts.color || '#141414';
      var mode = opts.mode || 'mask-rise';
      var hasExplicitAccent = opts.accentColor != null;
      var accent = hasExplicitAccent ? opts.accentColor : (mode === 'stamp' ? '#c44528' : color);
      var align = opts.align || 'left';
      var p = clamp(opts.progress == null ? 1 : opts.progress, 0, 1);
      var animP = clamp(p / 0.38, 0, 1);
      var ep = ease.outExpo(animP);
      var tracking = opts.tracking || 0;
      ctx.save();
      ctx.font = font;
      ctx.textBaseline = 'alphabetic';
      ctx.textAlign = 'left';
      var chars = String(text).split('');
      var totalW = 0;
      var widths = [];
      for (var i = 0; i < chars.length; i++) {
        var cw = ctx.measureText(chars[i]).width + (i < chars.length - 1 ? tracking : 0);
        widths.push(cw);
        totalW += cw;
      }
      var startX = align === 'center' ? x - totalW / 2 : align === 'right' ? x - totalW : x;
      function _swatchLum(str) {
        if (!str) return null;
        var s = String(str).trim();
        var r, g, b;
        var hm = s.match(/^#([0-9a-f]{3}|[0-9a-f]{6})$/i);
        if (hm) {
          var hx = hm[1].length === 3 ? hm[1][0] + hm[1][0] + hm[1][1] + hm[1][1] + hm[1][2] + hm[1][2] : hm[1];
          r = parseInt(hx.slice(0, 2), 16) / 255;
          g = parseInt(hx.slice(2, 4), 16) / 255;
          b = parseInt(hx.slice(4, 6), 16) / 255;
          return 0.2126 * r + 0.7152 * g + 0.0722 * b;
        }
        var rm = s.match(/rgba?\(\s*([\d.]+)\s*,\s*([\d.]+)\s*,\s*([\d.]+)/i);
        if (rm) {
          return (0.2126 * Number(rm[1]) + 0.7152 * Number(rm[2]) + 0.0722 * Number(rm[3])) / 255;
        }
        return null;
      }
      ctx.save();
      if (mode === 'mask-rise') {
        ctx.beginPath();
        ctx.rect(startX - 24, y - size * 1.28, totalW + 48, size * 1.85 + Math.max(24, size * 0.45));
        ctx.clip();
        ctx.fillStyle = color;
        var dy = (1 - ep) * size * 1.1;
        var cx = startX;
        for (var j = 0; j < chars.length; j++) {
          ctx.fillText(chars[j], cx, y + dy);
          cx += widths[j];
        }
        if (opts.underline !== false && (hasExplicitAccent || opts.underline === true || size >= 34)) {
          ctx.fillStyle = accent;
          ctx.fillRect(startX, y + Math.max(4, size * 0.22), totalW * ep, Math.max(3, size * 0.065));
        }
      } else if (mode === 'split-stagger') {
        var sx = startX;
        for (var k = 0; k < chars.length; k++) {
          var cp = ease.outBack(ease.stagger(animP, k, chars.length, 0.72));
          ctx.save();
          ctx.globalAlpha = clamp(ease.stagger(animP, k, chars.length, 0.6) * 1.4, 0, 1);
          ctx.translate(sx, y + (1 - cp) * size * 0.65);
          ctx.fillStyle = k % 2 === 1 && opts.alternateAccent ? accent : color;
          ctx.fillText(chars[k], 0, 0);
          ctx.restore();
          sx += widths[k];
        }
      } else if (mode === 'slit-scan') {
        var slices = 10;
        var topY = y - size;
        var bandH = (size * 1.32) / slices;
        for (var sl = 0; sl < slices; sl++) {
          var sp = ease.outQuart(ease.stagger(animP, sl, slices, 0.6));
          var shiftX = (1 - sp) * (sl % 2 === 0 ? -1 : 1) * size * 1.1;
          ctx.save();
          ctx.beginPath();
          ctx.rect(startX - size * 1.4, topY + sl * bandH, totalW + size * 2.8, bandH + 1);
          ctx.clip();
          ctx.fillStyle = sp < 0.7 ? accent : color;
          var rx = startX + shiftX;
          for (var c2 = 0; c2 < chars.length; c2++) {
            ctx.fillText(chars[c2], rx, y);
            rx += widths[c2];
          }
          ctx.restore();
        }
      } else if (mode === 'stamp') {
        var sc = lerp(1.9, 1.0, ease.outExpo(p));
        var plateCol = opts.bgColor || accent;
        var plateLum = _swatchLum(plateCol);
        var textLum = _swatchLum(color);
        var stampInk = (plateLum != null && textLum != null && Math.abs(plateLum - textLum) < 0.35)
          ? (plateLum < 0.48 ? '#f5f3ef' : '#14171c')
          : color;
        ctx.translate(startX + totalW / 2, y - size * 0.35);
        ctx.scale(sc, sc);
        ctx.rotate((1 - ep) * -0.14);
        ctx.globalAlpha = smoothstep(0, 0.35, p);
        ctx.fillStyle = plateCol;
        ctx.fillRect(-totalW / 2 - 14, -size * 0.52, totalW + 28, size * 1.04);
        ctx.fillStyle = stampInk;
        var tx = -totalW / 2;
        for (var c3 = 0; c3 < chars.length; c3++) {
          ctx.fillText(chars[c3], tx, size * 0.34);
          tx += widths[c3];
        }
      } else {
        // Complete typing reveal by p = 0.42 so mid-act and lock frames never truncate titles.
        var typeP = clamp(p / 0.42, 0, 1);
        var visible = p >= 0.42 ? chars.length : Math.max(1, Math.ceil(chars.length * typeP));
        var mx = startX;
        ctx.fillStyle = color;
        for (var c4 = 0; c4 < visible; c4++) {
          ctx.fillText(chars[c4], mx, y);
          mx += widths[c4];
        }
        var cursorGap = Math.max(6, size * 0.14);
        var cursorAlpha = p <= 0.72 ? 1 : clamp(1 - (p - 0.72) / 0.18, 0, 1);
        if (cursorAlpha > 0.02 && (visible < chars.length || Math.floor(p * 12) % 2 === 0)) {
          ctx.save();
          ctx.globalAlpha *= cursorAlpha;
          ctx.fillStyle = accent;
          ctx.fillRect(mx + cursorGap, y - size * 0.74, Math.max(4, size * 0.16), size * 0.82);
          ctx.restore();
        }
      }
      ctx.restore();
      if (opts.sub) {
        var subSize = Math.max(13, Math.round(size * 0.22));
        var fallbackSub = mode === 'stamp' ? (opts.bgColor || accent) : color;
        ctx.save();
        ctx.font = '600 ' + subSize + 'px "IBM Plex Mono", ui-monospace, Menlo, monospace';
        ctx.fillStyle = opts.subColor || fallbackSub;
        ctx.globalAlpha = clamp(smoothstep(0.08, 0.42, p) * 0.94, 0, 1);
        ctx.textAlign = align === 'center' ? 'center' : align === 'right' ? 'right' : 'left';
        ctx.fillText(String(opts.sub), x, y + Math.max(24, size * 0.46));
        ctx.restore();
      }
      ctx.restore();
    },

    blueprintDimension: function (ctx, x1, y1, x2, y2, label, opts) {
      opts = opts || {};
      var color = opts.color || 'rgba(218,238,255,0.78)';
      var offset = opts.offset == null ? 26 : opts.offset;
      var tick = opts.tickSize == null ? 7 : opts.tickSize;
      var dx = x2 - x1;
      var dy = y2 - y1;
      var len = Math.hypot(dx, dy) || 1;
      var nx = -dy / len;
      var ny = dx / len;
      var ax = x1 + nx * offset;
      var ay = y1 + ny * offset;
      var bx = x2 + nx * offset;
      var by = y2 + ny * offset;
      ctx.save();
      ctx.strokeStyle = color;
      ctx.fillStyle = color;
      ctx.lineWidth = opts.lineWidth || 1.1;
      ctx.beginPath();
      ctx.moveTo(x1, y1); ctx.lineTo(ax + nx * tick, ay + ny * tick);
      ctx.moveTo(x2, y2); ctx.lineTo(bx + nx * tick, by + ny * tick);
      ctx.moveTo(ax, ay); ctx.lineTo(bx, by);
      ctx.moveTo(ax - nx * tick * 0.6, ay - ny * tick * 0.6); ctx.lineTo(ax + nx * tick * 0.6, ay + ny * tick * 0.6);
      ctx.moveTo(bx - nx * tick * 0.6, by - ny * tick * 0.6); ctx.lineTo(bx + nx * tick * 0.6, by + ny * tick * 0.6);
      ctx.stroke();
      if (label) {
        ctx.font = opts.font || '600 11px ui-monospace, Menlo, monospace';
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        var mx = (ax + bx) / 2 + nx * 10;
        var my = (ay + by) / 2 + ny * 10;
        ctx.fillText(String(label), mx, my);
      }
      ctx.restore();
    },

    crossHatch: function (ctx, x, y, w, h, opts) {
      opts = opts || {};
      var step = Math.max(4, opts.spacing || 10);
      var angle = opts.angle == null ? Math.PI / 4 : opts.angle;
      ctx.save();
      ctx.beginPath(); ctx.rect(x, y, w, h); ctx.clip();
      ctx.translate(x + w / 2, y + h / 2);
      ctx.rotate(angle);
      var diag = Math.hypot(w, h) * 0.6;
      ctx.strokeStyle = opts.color || 'rgba(20,20,20,0.22)';
      ctx.lineWidth = opts.lineWidth || 1;
      if (opts.alpha != null) ctx.globalAlpha = clamp(Number(opts.alpha), 0, 1);
      ctx.beginPath();
      for (var d = -diag; d <= diag; d += step) {
        ctx.moveTo(d, -diag); ctx.lineTo(d, diag);
      }
      ctx.stroke();
      ctx.restore();
    },

    reticle: function (ctx, cx, cy, r, opts) {
      opts = opts || {};
      var color = opts.color || 'rgba(130,255,190,0.75)';
      var rings = opts.rings || 3;
      var ticks = opts.ticks || 24;
      var angle = opts.angle || 0;
      ctx.save();
      ctx.translate(cx, cy);
      ctx.rotate(angle);
      ctx.strokeStyle = color;
      ctx.fillStyle = color;
      ctx.lineWidth = opts.lineWidth || 1.2;
      for (var rg = 1; rg <= rings; rg++) {
        ctx.globalAlpha = rg === rings ? 0.85 : 0.35;
        ctx.beginPath(); ctx.arc(0, 0, (r * rg) / rings, 0, Math.PI * 2); ctx.stroke();
      }
      ctx.globalAlpha = 0.72;
      ctx.beginPath();
      for (var i = 0; i < ticks; i++) {
        var a = (i / ticks) * Math.PI * 2;
        var inner = i % 4 === 0 ? r * 0.84 : r * 0.92;
        ctx.moveTo(Math.cos(a) * inner, Math.sin(a) * inner);
        ctx.lineTo(Math.cos(a) * r, Math.sin(a) * r);
      }
      ctx.moveTo(-r * 1.12, 0); ctx.lineTo(-r * 0.22, 0);
      ctx.moveTo(r * 0.22, 0); ctx.lineTo(r * 1.12, 0);
      ctx.moveTo(0, -r * 1.12); ctx.lineTo(0, -r * 0.22);
      ctx.moveTo(0, r * 0.22); ctx.lineTo(0, r * 1.12);
      ctx.stroke();
      if (opts.label) {
        ctx.rotate(-angle);
        ctx.font = '600 11px ui-monospace, Menlo, monospace';
        ctx.textAlign = 'left';
        ctx.fillText(String(opts.label), r * 0.65, -r * 0.68);
      }
      ctx.restore();
    },

    halftoneField: function (ctx, x, y, w, h, samplerFn, opts) {
      // Tolerate 3-arg full-canvas form: halftoneField(ctx, samplerFn, opts)
      if (typeof x === 'function') {
        opts = y || {};
        samplerFn = x;
        x = 0; y = 0;
        w = ctx.canvas.width; h = ctx.canvas.height;
      }
      opts = opts || {};
      var step = Math.max(6, opts.step || (opts.cols ? Math.max(6, w / opts.cols) : 14));
      var maxR = opts.maxR == null ? step * 0.44 : opts.maxR;
      var angle = opts.angle || 0.26;
      ctx.save();
      ctx.beginPath(); ctx.rect(x, y, w, h); ctx.clip();
      ctx.fillStyle = opts.color || '#191919';
      if (opts.alpha != null) ctx.globalAlpha = clamp(Number(opts.alpha), 0, 1);
      var cx = x + w / 2;
      var cy = y + h / 2;
      var ca = Math.cos(angle);
      var sa = Math.sin(angle);
      var span = Math.hypot(w, h) * 0.55;
      for (var gx = -span; gx <= span; gx += step) {
        for (var gy = -span; gy <= span; gy += step) {
          var px = cx + gx * ca - gy * sa;
          var py = cy + gx * sa + gy * ca;
          if (px < x - maxR || px > x + w + maxR || py < y - maxR || py > y + h + maxR) continue;
          var val = typeof samplerFn === 'function' ? samplerFn((px - x) / w, (py - y) / h, px, py) : 0.5;
          var rad = clamp(val, 0, 1) * maxR;
          if (rad > 0.6) {
            ctx.beginPath(); ctx.arc(px, py, rad, 0, Math.PI * 2); ctx.fill();
          }
        }
      }
      ctx.restore();
    },

    scanimateRibbon: function (ctx, yCenter, width, height, t, opts) {
      opts = opts || {};
      var strands = clamp(opts.strands || 9, 2, 24);
      var amp = opts.amp == null ? height * 0.18 : opts.amp;
      var freq = opts.freq == null ? 2.4 : opts.freq;
      var colors = opts.colors || ['#ff5e3a', '#ffb830', '#4ce0d2', '#7a7cff'];
      var samples = 72;
      ctx.save();
      ctx.lineCap = 'round';
      for (var s = 0; s < strands; s++) {
        var frac = strands > 1 ? s / (strands - 1) - 0.5 : 0;
        var ph = (opts.phase || 0) + frac * 1.65;
        ctx.beginPath();
        for (var i = 0; i <= samples; i++) {
          var u = i / samples;
          var px = u * width;
          var env = Math.sin(u * Math.PI);
          var py = yCenter + frac * height * 0.24 * env
            + Math.sin(u * Math.PI * 2 * freq + t * 2.1 + ph) * amp * env
            + Math.cos(u * Math.PI * 4.0 - t * 1.3 + ph * 0.5) * amp * 0.22;
          if (i === 0) ctx.moveTo(px, py);
          else ctx.lineTo(px, py);
        }
        ctx.strokeStyle = colors[s % colors.length];
        ctx.lineWidth = opts.lineWidth || lerp(14, 3, Math.abs(frac) * 1.8);
        ctx.globalAlpha = opts.alpha == null ? 0.78 : opts.alpha;
        ctx.stroke();
      }
      ctx.restore();
    },

    copperBars: function (ctx, t, opts) {
      opts = opts || {};
      var w = ctx.canvas.width;
      var h = ctx.canvas.height;
      var count = opts.count || 7;
      var barH = opts.barHeight || 34;
      var yBase = opts.yBase == null ? h * 0.45 : opts.yBase;
      var spread = opts.spread == null ? h * 0.22 : opts.spread;
      var pal = opts.palette || ['#ff3c6f', '#ff9d2e', '#ffe45e', '#3ef2c6', '#4a8bff'];
      var items = [];
      for (var i = 0; i < count; i++) {
        var ph = i * 0.62;
        var y = yBase + Math.sin(t * 1.9 + ph) * spread;
        var z = Math.cos(t * 1.9 + ph);
        items.push({ y: y, z: z, col: pal[i % pal.length] });
      }
      items.sort(function (a, b) { return a.z - b.z; });
      ctx.save();
      for (var j = 0; j < items.length; j++) {
        var it = items[j];
        var grad = ctx.createLinearGradient(0, it.y - barH / 2, 0, it.y + barH / 2);
        grad.addColorStop(0, rgba(it.col, 0.08));
        grad.addColorStop(0.32, rgba(it.col, 0.85));
        grad.addColorStop(0.5, '#ffffff');
        grad.addColorStop(0.68, rgba(it.col, 0.85));
        grad.addColorStop(1, rgba(it.col, 0.08));
        ctx.fillStyle = grad;
        ctx.fillRect(0, it.y - barH / 2, w, barH);
      }
      ctx.restore();
    },

    starfield3D: function (ctx, t, opts) {
      opts = opts || {};
      var w = ctx.canvas.width;
      var h = ctx.canvas.height;
      var count = clamp(opts.count || 180, 20, 600);
      var speed = opts.speed == null ? 0.55 : opts.speed;
      var fov = opts.fov == null ? 360 : opts.fov;
      var rng = createRng(opts.seed || 77);
      var warp = opts.warp || 0;
      ctx.save();
      ctx.translate(w / 2, h / 2);
      ctx.strokeStyle = opts.color || '#d8e8ff';
      ctx.fillStyle = opts.color || '#ffffff';
      for (var i = 0; i < count; i++) {
        var sx = (rng.rand() - 0.5) * 2.2;
        var sy = (rng.rand() - 0.5) * 1.6;
        var sz0 = rng.rand();
        var z = ((sz0 - t * speed) % 1 + 1) % 1;
        var zz = 0.05 + z * 0.95;
        var px = (sx / zz) * fov;
        var py = (sy / zz) * fov;
        var r = clamp((1 - zz) * 3.1, 0.5, 3.2);
        ctx.globalAlpha = clamp((1 - zz) * 1.2, 0.12, 0.96);
        if (warp > 0) {
          var prevZ = Math.min(1, zz + warp * 0.08);
          ctx.lineWidth = r * 0.7;
          ctx.beginPath();
          ctx.moveTo((sx / prevZ) * fov, (sy / prevZ) * fov);
          ctx.lineTo(px, py);
          ctx.stroke();
        } else {
          ctx.beginPath(); ctx.arc(px, py, r, 0, Math.PI * 2); ctx.fill();
        }
      }
      ctx.restore();
    },

    perspectiveGrid: function (ctx, t, opts) {
      opts = opts || {};
      var w = ctx.canvas.width;
      var h = ctx.canvas.height;
      var horizonY = opts.horizonY == null ? h * 0.56 : opts.horizonY;
      var lines = opts.lines || 18;
      var speed = opts.speed == null ? 0.65 : opts.speed;
      var color = opts.color || '#ff4fd8';
      ctx.save();
      ctx.strokeStyle = color;
      ctx.lineWidth = opts.lineWidth || 1.5;
      ctx.globalAlpha = opts.alpha == null ? 0.78 : opts.alpha;
      var cx = w / 2;
      var span = w * 1.8;
      for (var i = -lines; i <= lines; i++) {
        var bx = cx + (i / lines) * span;
        ctx.beginPath(); ctx.moveTo(cx, horizonY); ctx.lineTo(bx, h + 10); ctx.stroke();
      }
      var rows = 14;
      var scroll = ((t * speed) % 1 + 1) % 1;
      for (var r = 0; r < rows; r++) {
        var d = (r + scroll) / rows;
        var y = horizonY + d * d * (h - horizonY);
        ctx.globalAlpha = (opts.alpha == null ? 0.78 : opts.alpha) * clamp(d * 1.4, 0.08, 1);
        ctx.beginPath(); ctx.moveTo(0, y); ctx.lineTo(w, y); ctx.stroke();
      }
      ctx.restore();
    },

    ornamentGuilloche: function (ctx, cx, cy, R, r, d, turns, opts) {
      // Tolerate 6-arg (ctx, cx, cy, R, turns, opts) and 7-arg (ctx, cx, cy, R, r, d, opts) calls from weak models.
      if (d && typeof d === 'object') {
        opts = d;
        turns = (typeof r === 'number' && r > 0 && r <= 32) ? r : (opts.turns || 8);
        r = opts.r != null ? opts.r : R * 0.34;
        d = opts.amplitude != null ? opts.amplitude : R * 0.42;
      } else if (turns && typeof turns === 'object') {
        opts = turns;
        turns = opts.turns || 8;
      }
      opts = opts || {};
      var totalTurns = turns || 8;
      var prog = clamp(opts.progress == null ? 1 : opts.progress, 0, 1);
      var kRatio = Math.max(1, Math.abs((R - r) / (r || 1)));
      var perTurn = clamp(Math.ceil(64 * kRatio), 96, 320);
      var fullSteps = Math.min(16000, Math.max(96, Math.round(totalTurns * perTurn)));
      var steps = Math.max(48, Math.floor(fullSteps * prog));
      var pts = [];
      for (var i = 0; i <= steps; i++) {
        var u = (i / fullSteps) * Math.PI * 2 * totalTurns;
        var k = (R - r) / (r || 1);
        pts.push([
          cx + (R - r) * Math.cos(u) + d * Math.cos(k * u),
          cy + (R - r) * Math.sin(u) - d * Math.sin(k * u),
        ]);
      }
      ctx.save();
      tracePolygon(ctx, pts, false);
      ctx.strokeStyle = opts.color || '#f4c95d';
      ctx.lineWidth = opts.lineWidth || opts.width || 1.4;
      ctx.globalAlpha = opts.alpha == null ? 0.85 : opts.alpha;
      ctx.stroke();
      ctx.restore();
    },

    /* ---------- Composable General-Purpose Operators (v2) ---------- */
    fieldStreamlines: function (ctx, fieldFnOrOpts, opts) {
      var fieldFn = typeof fieldFnOrOpts === 'function' ? fieldFnOrOpts : null;
      var cfg = (fieldFn ? opts : fieldFnOrOpts) || {};
      var w = cfg.width || ctx.canvas.width;
      var h = cfg.height || ctx.canvas.height;
      var count = clamp(Math.floor(cfg.count || 64), 4, 280);
      var steps = clamp(Math.floor(cfg.steps || 36), 6, 160);
      var stepLen = cfg.stepLen == null ? 8 : cfg.stepLen;
      if (stepLen > 0 && stepLen < 0.5) stepLen = stepLen * Math.min(w, h);
      var scale = cfg.scale == null ? 0.004 : cfg.scale;
      var t = cfg.t || 0;
      var rng = createRng(cfg.seed || 303);
      var noise = createNoise(cfg.seed || 303);
      var colors = Array.isArray(cfg.colors) && cfg.colors.length ? cfg.colors : [cfg.color || '#2563eb'];
      var baseWidth = cfg.lineWidth == null ? 1.6 : cfg.lineWidth;
      ctx.save();
      ctx.lineCap = 'round';
      for (var i = 0; i < count; i++) {
        var x = cfg.bounds ? lerp(cfg.bounds[0], cfg.bounds[0] + cfg.bounds[2], rng.rand()) : rng.rand() * w;
        var y = cfg.bounds ? lerp(cfg.bounds[1], cfg.bounds[1] + cfg.bounds[3], rng.rand()) : rng.rand() * h;
        var pts = [[x, y]];
        for (var s = 0; s < steps; s++) {
          var vec = fieldFn ? fieldFn(x / w, y / h, t, x, y) : noise.curl(x * scale, y * scale, t);
          var vx = vec && Number.isFinite(vec[0]) ? vec[0] : 1;
          var vy = vec && Number.isFinite(vec[1]) ? vec[1] : 0;
          var mag = Math.hypot(vx, vy) || 1;
          x += (vx / mag) * stepLen;
          y += (vy / mag) * stepLen;
          if (x < -40 || x > w + 40 || y < -40 || y > h + 40) break;
          pts.push([x, y]);
        }
        if (pts.length < 3) continue;
        ctx.strokeStyle = colors[i % colors.length];
        var alpha = cfg.alpha == null ? 0.55 : cfg.alpha;
        for (var p = 1; p < pts.length; p++) {
          var u = p / (pts.length - 1);
          var taper = Math.sin(u * Math.PI);
          ctx.globalAlpha = clamp(alpha * (0.25 + taper * 0.85), 0.04, 1);
          ctx.lineWidth = Math.max(0.5, baseWidth * (0.4 + taper * 0.8));
          ctx.beginPath();
          ctx.moveTo(pts[p - 1][0], pts[p - 1][1]);
          ctx.lineTo(pts[p][0], pts[p][1]);
          ctx.stroke();
        }
      }
      ctx.restore();
    },

    contourLines: function (ctx, scalarFn, opts) {
      opts = opts || {};
      var w = opts.width || ctx.canvas.width;
      var h = opts.height || ctx.canvas.height;
      var x0 = opts.x || 0;
      var y0 = opts.y || 0;
      var cols = clamp(Math.floor(opts.cols || 44), 8, 120);
      var rows = clamp(Math.floor(opts.rows || 28), 8, 90);
      var grid = new Float32Array((cols + 1) * (rows + 1));
      var noise = createNoise(opts.seed || 701);
      var fMin = Infinity;
      var fMax = -Infinity;
      for (var r = 0; r <= rows; r++) {
        for (var c = 0; c <= cols; c++) {
          var u = c / cols;
          var v = r / rows;
          var val = typeof scalarFn === 'function' ? Number(scalarFn(u, v)) : noise.fbm(u * 3.5, v * 3.5, 4);
          if (!Number.isFinite(val)) val = 0;
          grid[r * (cols + 1) + c] = val;
          if (val < fMin) fMin = val;
          if (val > fMax) fMax = val;
        }
      }
      var levels;
      if (Array.isArray(opts.levels) && opts.levels.length) {
        levels = opts.levels;
      } else if (typeof opts.levels === 'number' && Number.isFinite(opts.levels)) {
        var ln = clamp(Math.floor(opts.levels), 2, 24);
        var lo = (Number.isFinite(fMin) && fMax - fMin > 1e-4) ? fMin + (fMax - fMin) * 0.08 : -0.6;
        var hi = (Number.isFinite(fMax) && fMax - fMin > 1e-4) ? fMax - (fMax - fMin) * 0.08 : 0.6;
        levels = [];
        for (var k = 0; k < ln; k++) levels.push(lo + ((hi - lo) * k) / Math.max(1, ln - 1));
      } else {
        levels = [-0.4, -0.2, 0, 0.2, 0.4];
      }
      var cw = w / cols;
      var ch = h / rows;
      var edgePt = function (valA, valB, lv, ax, ay, bx, by) {
        var denom = valB - valA;
        var f = Math.abs(denom) < 1e-6 ? 0.5 : clamp((lv - valA) / denom, 0, 1);
        return [ax + (bx - ax) * f, ay + (by - ay) * f];
      };
      ctx.save();
      ctx.lineCap = 'round';
      for (var li = 0; li < levels.length; li++) {
        var lv = levels[li];
        var colors = Array.isArray(opts.colors) && opts.colors.length ? opts.colors : [opts.color || '#334155'];
        ctx.strokeStyle = colors[li % colors.length];
        ctx.lineWidth = opts.lineWidth == null ? (li % 2 === 0 ? 1.5 : 0.9) : opts.lineWidth;
        ctx.globalAlpha = opts.alpha == null ? (0.35 + (li / Math.max(1, levels.length)) * 0.45) : (opts.alpha > 0 && opts.alpha < 0.22 ? 0.22 : opts.alpha);
        ctx.beginPath();
        for (var rr = 0; rr < rows; rr++) {
          for (var cc = 0; cc < cols; cc++) {
            var v0 = grid[rr * (cols + 1) + cc];
            var v1 = grid[rr * (cols + 1) + cc + 1];
            var v2 = grid[(rr + 1) * (cols + 1) + cc + 1];
            var v3 = grid[(rr + 1) * (cols + 1) + cc];
            var mask = (v0 > lv ? 8 : 0) | (v1 > lv ? 4 : 0) | (v2 > lv ? 2 : 0) | (v3 > lv ? 1 : 0);
            if (mask === 0 || mask === 15) continue;
            var px = x0 + cc * cw;
            var py = y0 + rr * ch;
            var top = edgePt(v0, v1, lv, px, py, px + cw, py);
            var right = edgePt(v1, v2, lv, px + cw, py, px + cw, py + ch);
            var bot = edgePt(v3, v2, lv, px, py + ch, px + cw, py + ch);
            var left = edgePt(v0, v3, lv, px, py, px, py + ch);
            var seg = function (a, b) { ctx.moveTo(a[0], a[1]); ctx.lineTo(b[0], b[1]); };
            if (mask === 1 || mask === 14) seg(left, bot);
            else if (mask === 2 || mask === 13) seg(bot, right);
            else if (mask === 3 || mask === 12) seg(left, right);
            else if (mask === 4 || mask === 11) seg(top, right);
            else if (mask === 5) { seg(left, top); seg(bot, right); }
            else if (mask === 6 || mask === 9) seg(top, bot);
            else if (mask === 7 || mask === 8) seg(left, top);
            else if (mask === 10) { seg(left, bot); seg(top, right); }
          }
        }
        ctx.stroke();
      }
      ctx.restore();
    },

    project3D: function (points3D, camOpts) {
      if (!Array.isArray(points3D)) return [];
      var cfg = camOpts || {};
      var rx = cfg.rx || 0;
      var ry = cfg.ry || 0;
      var rz = cfg.rz || 0;
      var cx = cfg.cx == null ? 640 : cfg.cx;
      var cy = cfg.cy == null ? 360 : cfg.cy;
      var fov = cfg.fov == null ? 680 : cfg.fov;
      var dist = cfg.dist == null ? 4.2 : cfg.dist;
      var sc = cfg.scale == null ? 1 : cfg.scale;
      var crx = Math.cos(rx), srx = Math.sin(rx);
      var cry = Math.cos(ry), sry = Math.sin(ry);
      var crz = Math.cos(rz), srz = Math.sin(rz);
      var out = [];
      for (var i = 0; i < points3D.length; i++) {
        var pt = points3D[i];
        var px0 = Number.isFinite(pt[0]) ? pt[0] : 0;
        var py0 = Number.isFinite(pt[1]) ? pt[1] : 0;
        var pz0 = (pt.length > 2 && Number.isFinite(pt[2])) ? pt[2] : 0;
        var x = px0 * sc, y = py0 * sc, z = pz0 * sc;
        var x1 = x * cry + z * sry;
        var z1 = -x * sry + z * cry;
        var y2 = y * crx - z1 * srx;
        var z2 = y * srx + z1 * crx;
        var x3 = x1 * crz - y2 * srz;
        var y3 = x1 * srz + y2 * crz;
        var denom = Math.max(0.25, dist + z2);
        var pScale = fov / denom;
        out.push({ x: cx + x3 * pScale, y: cy + y3 * pScale, z: z2, scale: pScale });
      }
      return out;
    },

    wireframeSolid: function (ctx, meshOrKind, pose, opts) {
      pose = pose || {};
      opts = opts || {};
      var makeMesh = function (kind) {
        if (kind && Array.isArray(kind.vertices) && Array.isArray(kind.edges)) return kind;
        var name = String(kind || 'octahedron').toLowerCase();
        if (name === 'icosahedron') {
          var phi = (1 + Math.sqrt(5)) / 2;
          var iv = [[-1, phi, 0], [1, phi, 0], [-1, -phi, 0], [1, -phi, 0], [0, -1, phi], [0, 1, phi], [0, -1, -phi], [0, 1, -phi], [phi, 0, -1], [phi, 0, 1], [-phi, 0, -1], [-phi, 0, 1]]
            .map(function (v) { var m = Math.hypot(v[0], v[1], v[2]); return [v[0] / m, v[1] / m, v[2] / m]; });
          var ie = [[0,1],[0,5],[0,7],[0,10],[0,11],[1,5],[1,7],[1,8],[1,9],[2,3],[2,4],[2,6],[2,10],[2,11],[3,4],[3,6],[3,8],[3,9],[4,5],[4,9],[4,11],[5,9],[5,11],[6,7],[6,8],[6,10],[7,8],[7,10],[8,9],[10,11]];
          var ifc = [[0,11,5],[0,5,1],[0,1,7],[0,7,10],[0,10,11],[1,5,9],[5,11,4],[11,10,2],[10,7,6],[7,1,8],[3,9,4],[3,4,2],[3,2,6],[3,6,8],[3,8,9],[4,9,5],[2,4,11],[6,2,10],[8,6,7],[9,8,1]];
          return { vertices: iv, edges: ie, faces: ifc };
        }
        if (name === 'torus') {
          var uN = 18, vN = 8, R = 0.85, r = 0.34, tv = [], te = [], tf = [];
          for (var ui = 0; ui < uN; ui++) {
            var ua = (ui / uN) * Math.PI * 2;
            for (var vi = 0; vi < vN; vi++) {
              var va = (vi / vN) * Math.PI * 2;
              tv.push([(R + r * Math.cos(va)) * Math.cos(ua), r * Math.sin(va), (R + r * Math.cos(va)) * Math.sin(ua)]);
              var cur = ui * vN + vi;
              var nextU = ((ui + 1) % uN) * vN + vi;
              var nextV = ui * vN + ((vi + 1) % vN);
              var diag = ((ui + 1) % uN) * vN + ((vi + 1) % vN);
              te.push([cur, nextU], [cur, nextV]);
              tf.push([cur, nextU, diag, nextV]);
            }
          }
          return { vertices: tv, edges: te, faces: tf };
        }
        if (name === 'helix') {
          var hv = [], he = [];
          var segs = 40;
          for (var hi = 0; hi < segs; hi++) {
            var hf = hi / (segs - 1);
            var ha = hf * Math.PI * 6;
            var hy = (hf - 0.5) * 2.1;
            hv.push([Math.cos(ha) * 0.72, hy, Math.sin(ha) * 0.72]);
            hv.push([Math.cos(ha + Math.PI) * 0.72, hy, Math.sin(ha + Math.PI) * 0.72]);
            if (hi % 2 === 0) he.push([hi * 2, hi * 2 + 1]);
            if (hi > 0) {
              he.push([(hi - 1) * 2, hi * 2], [(hi - 1) * 2 + 1, hi * 2 + 1]);
            }
          }
          return { vertices: hv, edges: he, faces: [] };
        }
        if (name === 'lattice') {
          var lv = [], le = [], n = 3;
          for (var gx = 0; gx < n; gx++) for (var gy = 0; gy < n; gy++) for (var gz = 0; gz < n; gz++) {
            var idx = lv.length;
            lv.push([(gx - 1) * 0.7, (gy - 1) * 0.7, (gz - 1) * 0.7]);
            if (gx > 0) le.push([idx - n * n, idx]);
            if (gy > 0) le.push([idx - n, idx]);
            if (gz > 0) le.push([idx - 1, idx]);
          }
          return { vertices: lv, edges: le, faces: [] };
        }
        return {
          vertices: [[1,0,0],[-1,0,0],[0,1,0],[0,-1,0],[0,0,1],[0,0,-1]],
          edges: [[0,2],[0,3],[0,4],[0,5],[1,2],[1,3],[1,4],[1,5],[2,4],[4,3],[3,5],[5,2]],
          faces: [[0,2,4],[0,4,3],[0,3,5],[0,5,2],[1,4,2],[1,3,4],[1,5,3],[1,2,5]],
        };
      };
      var mesh = makeMesh(meshOrKind);
      var fovVal = pose.fov == null ? 680 : pose.fov;
      var distVal = pose.dist == null ? 4.2 : pose.dist;
      var rawScale = pose.scale == null ? 1.0 : pose.scale;
      // Built-in unit solids (~1.0 radius): if a model passes a pixel radius (>10), convert to unit scale cleanly.
      var effScale = (typeof meshOrKind === 'string' && rawScale > 10)
        ? rawScale / Math.max(1, fovVal / Math.max(0.25, distVal))
        : rawScale;
      var isPixel2DMesh = typeof meshOrKind === 'object' && meshOrKind !== null &&
        Array.isArray(mesh.vertices) && mesh.vertices.length > 0 &&
        mesh.vertices.every(function (v) { return Array.isArray(v) && v.length <= 2; }) &&
        mesh.vertices.some(function (v) { return Math.hypot(v[0] || 0, v[1] || 0) > 24; });
      var proj;
      if (isPixel2DMesh) {
        var mcx = 0, mcy = 0;
        for (var mi = 0; mi < mesh.vertices.length; mi++) {
          mcx += Number.isFinite(mesh.vertices[mi][0]) ? mesh.vertices[mi][0] : 0;
          mcy += Number.isFinite(mesh.vertices[mi][1]) ? mesh.vertices[mi][1] : 0;
        }
        mcx /= mesh.vertices.length;
        mcy /= mesh.vertices.length;
        var maxR = 1;
        var centered = [];
        for (var ci = 0; ci < mesh.vertices.length; ci++) {
          var dx = (Number.isFinite(mesh.vertices[ci][0]) ? mesh.vertices[ci][0] : mcx) - mcx;
          var dy = (Number.isFinite(mesh.vertices[ci][1]) ? mesh.vertices[ci][1] : mcy) - mcy;
          maxR = Math.max(maxR, Math.hypot(dx, dy));
          centered.push([dx, dy, 0]);
        }
        var rx2 = pose.rx || 0, ry2 = pose.ry || 0, rz2 = pose.rz || 0;
        var crx2 = Math.cos(rx2), srx2 = Math.sin(rx2);
        var cry2 = Math.cos(ry2), sry2 = Math.sin(ry2);
        var crz2 = Math.cos(rz2), srz2 = Math.sin(rz2);
        var sc2 = rawScale > 10 ? 1 : rawScale;
        proj = centered.map(function (pt) {
          var x = pt[0] * sc2, y = pt[1] * sc2, z = pt[2] * sc2;
          var x1 = x * cry2 + z * sry2;
          var z1 = -x * sry2 + z * cry2;
          var y2 = y * crx2 - z1 * srx2;
          var z2 = y * srx2 + z1 * crx2;
          var x3 = x1 * crz2 - y2 * srz2;
          var y3 = x1 * srz2 + y2 * crz2;
          var pScale = fovVal / Math.max(80, fovVal + z2);
          return {
            x: mcx + (pose.cx || 0) + x3 * pScale,
            y: mcy + (pose.cy || 0) + y3 * pScale,
            z: z2 / maxR,
            scale: pScale,
          };
        });
      } else {
        proj = draw.project3D(mesh.vertices, {
          rx: pose.rx || 0, ry: pose.ry || 0, rz: pose.rz || 0,
          cx: pose.cx == null ? ctx.canvas.width / 2 : pose.cx,
          cy: pose.cy == null ? ctx.canvas.height / 2 : pose.cy,
          fov: fovVal,
          dist: distVal,
          scale: effScale,
        });
      }
      ctx.save();
      if (opts.faceFill && Array.isArray(mesh.faces) && mesh.faces.length) {
        var faces = mesh.faces.map(function (f) {
          var avgZ = f.reduce(function (s, idx) { return s + proj[idx].z; }, 0) / f.length;
          return { f: f, z: avgZ };
        }).sort(function (a, b) { return b.z - a.z; });
        for (var fi = 0; fi < faces.length; fi++) {
          var poly = faces[fi].f.map(function (idx) { return [proj[idx].x, proj[idx].y]; });
          tracePolygon(ctx, poly, true);
          var shade = clamp(0.18 + (0.6 - faces[fi].z) * 0.25, 0.08, 0.72);
          ctx.fillStyle = typeof opts.faceFill === 'function' ? opts.faceFill(shade, faces[fi].z, fi) : rgba(opts.faceFill, shade * (opts.faceAlpha == null ? 0.55 : opts.faceAlpha));
          ctx.fill();
        }
      }
      var stroke = opts.stroke || '#0f172a';
      var baseW = opts.lineWidth == null ? 1.4 : opts.lineWidth;
      ctx.strokeStyle = stroke;
      ctx.lineCap = 'round';
      for (var ei = 0; ei < mesh.edges.length; ei++) {
        var a = proj[mesh.edges[ei][0]];
        var b = proj[mesh.edges[ei][1]];
        if (!a || !b) continue;
        var depth = clamp(1 - ((a.z + b.z) * 0.5 + 1.2) / 2.6, 0.16, 1);
        ctx.globalAlpha = (opts.alpha == null ? 0.9 : opts.alpha) * depth;
        ctx.lineWidth = Math.max(0.6, baseW * (0.55 + depth * 0.85));
        ctx.beginPath(); ctx.moveTo(a.x, a.y); ctx.lineTo(b.x, b.y); ctx.stroke();
      }
      if (opts.vertexColor || opts.nodeRadius) {
        var nr = opts.nodeRadius == null ? 2.8 : opts.nodeRadius;
        ctx.fillStyle = opts.vertexColor || stroke;
        for (var vi = 0; vi < proj.length; vi++) {
          var v = proj[vi];
          ctx.globalAlpha = clamp(1 - (v.z + 1.2) / 2.6, 0.25, 1);
          ctx.beginPath(); ctx.arc(v.x, v.y, nr, 0, Math.PI * 2); ctx.fill();
        }
      }
      ctx.restore();
      return proj;
    },

    layeredPlate: function (ctx, drawPathFn, opts) {
      if (typeof drawPathFn !== 'function') return;
      opts = opts || {};
      var shOff = Array.isArray(opts.shadowOffset) ? opts.shadowOffset : (typeof opts.shadowOffset === 'number' ? [opts.shadowOffset, opts.shadowOffset] : null);
      var inkOff = Array.isArray(opts.inkOffset) ? opts.inkOffset : (typeof opts.inkOffset === 'number' ? [opts.inkOffset, opts.inkOffset] : null);
      ctx.save();
      if (shOff && opts.shadowColor !== 'none') {
        ctx.save();
        ctx.translate(shOff[0] || 0, shOff[1] || 8);
        ctx.beginPath(); drawPathFn(ctx);
        ctx.fillStyle = opts.shadowColor || 'rgba(15,23,42,0.18)';
        ctx.fill();
        ctx.restore();
      }
      if (inkOff && opts.inkColor) {
        ctx.save();
        ctx.translate(inkOff[0] || -4, inkOff[1] || 3);
        ctx.beginPath(); drawPathFn(ctx);
        ctx.fillStyle = opts.inkColor;
        ctx.fill();
        ctx.restore();
      }
      ctx.beginPath(); drawPathFn(ctx);
      if (opts.fill) { ctx.fillStyle = opts.fill; ctx.fill(); }
      if (opts.rimColor || opts.stroke) {
        ctx.strokeStyle = opts.rimColor || opts.stroke;
        ctx.lineWidth = opts.lineWidth || 1.4;
        ctx.stroke();
      }
      ctx.restore();
    },

    kineticType: function (ctx, text, x, y, opts) {
      opts = opts || {};
      var mode = opts.mode || 'mask-rise';
      if (mode === 'rule-callout') {
        var size = opts.size || 20;
        var p = clamp(opts.progress == null ? 1 : opts.progress, 0, 1);
        var ep = ease.outExpo(p);
        var ruleW = (opts.ruleWidth || 120) * ep;
        ctx.save();
        ctx.strokeStyle = opts.accentColor || '#e03e2d';
        ctx.lineWidth = opts.lineWidth || 1.5;
        ctx.beginPath(); ctx.moveTo(x, y + size * 0.28); ctx.lineTo(x + ruleW, y + size * 0.28); ctx.stroke();
        ctx.fillStyle = opts.color || '#141414';
        ctx.font = opts.font || ('600 ' + size + 'px ui-monospace, Menlo, monospace');
        ctx.globalAlpha = smoothstep(0.15, 0.85, p);
        ctx.fillText(String(text), x, y);
        ctx.restore();
        return;
      }
      if (opts.waveAmp && opts.waveAmp > 0) {
        var wSize = opts.size || 56;
        var wFont = opts.font || ('700 ' + wSize + 'px "Bricolage Grotesque", "Newsreader", "Plus Jakarta Sans", ui-sans-serif, system-ui, sans-serif');
        var tracking = opts.tracking || 0;
        var chars = String(text).split('');
        ctx.save();
        ctx.font = wFont;
        ctx.fillStyle = opts.color || '#141414';
        var widths = chars.map(function (ch, idx) { return ctx.measureText(ch).width + (idx < chars.length - 1 ? tracking : 0); });
        var total = widths.reduce(function (a, b) { return a + b; }, 0);
        var cx = opts.align === 'center' ? x - total / 2 : opts.align === 'right' ? x - total : x;
        for (var i = 0; i < chars.length; i++) {
          var dy = Math.sin((opts.t || 0) * (opts.waveSpeed || 2.8) + i * 0.45) * opts.waveAmp;
          ctx.fillText(chars[i], cx, y + dy);
          cx += widths[i];
        }
        ctx.restore();
        return;
      }
      draw.swissTitle(ctx, text, x, y, opts);
    },

    editorialGrid: function (ctx, opts) {
      opts = opts || {};
      var w = opts.width || ctx.canvas.width;
      var h = opts.height || ctx.canvas.height;
      var mx = opts.marginX == null ? (opts.margin == null ? 64 : opts.margin) : opts.marginX;
      var my = opts.marginY == null ? (opts.margin == null ? 48 : opts.margin) : opts.marginY;
      var cols = clamp(Math.floor(opts.cols || 12), 2, 24);
      var rows = clamp(Math.floor(opts.rows || 6), 2, 16);
      var iw = Math.max(1, w - mx * 2);
      var ih = Math.max(1, h - my * 2);
      var color = opts.color || '#171b22';
      var alpha = opts.alpha == null ? 0.16 : opts.alpha;
      ctx.save();
      ctx.strokeStyle = color;
      ctx.lineWidth = opts.lineWidth || 0.8;
      ctx.globalAlpha = alpha;
      ctx.beginPath();
      for (var c = 0; c <= cols; c++) {
        var gx = mx + (iw * c) / cols;
        ctx.moveTo(gx, my);
        ctx.lineTo(gx, h - my);
      }
      for (var r = 0; r <= rows; r++) {
        var gy = my + (ih * r) / rows;
        ctx.moveTo(mx, gy);
        ctx.lineTo(w - mx, gy);
      }
      ctx.stroke();
      if (opts.registration !== false) {
        var cross = opts.crossSize || 9;
        ctx.globalAlpha = clamp(alpha * 2.4, 0.1, 0.72);
        ctx.lineWidth = 1.0;
        var corners = [[mx, my], [w - mx, my], [mx, h - my], [w - mx, h - my]];
        ctx.beginPath();
        for (var ci = 0; ci < corners.length; ci++) {
          var cx = corners[ci][0];
          var cy = corners[ci][1];
          ctx.moveTo(cx - cross, cy); ctx.lineTo(cx + cross, cy);
          ctx.moveTo(cx, cy - cross); ctx.lineTo(cx, cy + cross);
        }
        ctx.stroke();
      }
      if (opts.ticks !== false) {
        ctx.globalAlpha = clamp(alpha * 2.1, 0.08, 0.6);
        ctx.beginPath();
        for (var tc = 0; tc <= cols * 2; tc++) {
          var tx = mx + (iw * tc) / (cols * 2);
          var th = tc % 2 === 0 ? 7 : 4;
          ctx.moveTo(tx, my - th); ctx.lineTo(tx, my);
          ctx.moveTo(tx, h - my); ctx.lineTo(tx, h - my + th);
        }
        ctx.stroke();
      }
      ctx.restore();
    },

    vernierDial: function (ctx, cx, cy, r, opts) {
      opts = opts || {};
      var radius = Math.max(18, r || 160);
      var rings = clamp(Math.floor(opts.rings || 3), 1, 6);
      var majorTicks = clamp(Math.floor(opts.majorTicks || 12), 4, 36);
      var minorTicks = clamp(Math.floor(opts.minorTicks || 72), majorTicks, 144);
      var a0 = opts.sweepStart == null ? 0 : opts.sweepStart;
      var a1 = opts.sweepEnd == null ? Math.PI * 2 : opts.sweepEnd;
      var rot = opts.angle || 0;
      var color = opts.color || '#171b22';
      var accent = opts.accentColor || '#c44528';
      var alpha = opts.alpha == null ? 0.85 : opts.alpha;
      ctx.save();
      ctx.translate(cx, cy);
      ctx.rotate(rot);
      ctx.strokeStyle = color;
      ctx.fillStyle = color;
      for (var rg = 0; rg < rings; rg++) {
        var rr = radius * (1 - rg * 0.16);
        ctx.globalAlpha = alpha * (rg === 0 ? 0.92 : rg === 1 ? 0.56 : 0.34);
        ctx.lineWidth = rg === 0 ? 1.5 : 0.9;
        ctx.beginPath();
        ctx.arc(0, 0, rr, a0, a1);
        ctx.stroke();
      }
      ctx.globalAlpha = alpha * 0.72;
      ctx.lineWidth = 0.85;
      ctx.beginPath();
      for (var i = 0; i <= minorTicks; i++) {
        var frac = i / minorTicks;
        var ang = lerp(a0, a1, frac);
        if (Math.abs(a1 - a0) >= Math.PI * 1.999 && i === minorTicks) break;
        var isMajor = (i % Math.max(1, Math.round(minorTicks / majorTicks))) === 0;
        var rIn = isMajor ? radius * 0.86 : radius * 0.925;
        ctx.moveTo(Math.cos(ang) * rIn, Math.sin(ang) * rIn);
        ctx.lineTo(Math.cos(ang) * radius, Math.sin(ang) * radius);
      }
      ctx.stroke();
      // Inner vernier chord reticle hairlines
      ctx.globalAlpha = alpha * 0.42;
      ctx.lineWidth = 0.75;
      ctx.beginPath();
      ctx.moveTo(-radius * 0.72, 0); ctx.lineTo(radius * 0.72, 0);
      ctx.moveTo(0, -radius * 0.72); ctx.lineTo(0, radius * 0.72);
      ctx.stroke();
      // Calibrated sweep indicator hand
      if (opts.needle !== false) {
        var na = opts.needleAngle == null ? a0 + (a1 - a0) * 0.18 : opts.needleAngle;
        ctx.globalAlpha = clamp(alpha, 0.2, 1);
        ctx.strokeStyle = accent;
        ctx.lineWidth = 2.0;
        ctx.beginPath();
        ctx.moveTo(Math.cos(na + Math.PI) * radius * 0.16, Math.sin(na + Math.PI) * radius * 0.16);
        ctx.lineTo(Math.cos(na) * radius * 0.96, Math.sin(na) * radius * 0.96);
        ctx.stroke();
        ctx.fillStyle = accent;
        ctx.beginPath();
        ctx.arc(0, 0, Math.max(3, radius * 0.025), 0, Math.PI * 2);
        ctx.fill();
      }
      if (opts.labels !== false && radius >= 84) {
        ctx.font = '600 ' + Math.max(9, Math.round(radius * 0.068)) + 'px "IBM Plex Mono", ui-monospace, Menlo, monospace';
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.fillStyle = color;
        ctx.globalAlpha = alpha * 0.78;
        var labelStep = Math.max(1, Math.round(majorTicks / 4));
        for (var li = 0; li < majorTicks; li += labelStep) {
          var la = lerp(a0, a1, li / majorTicks);
          var deg = String(Math.round((li / majorTicks) * 360)).padStart(3, '0');
          ctx.save();
          ctx.translate(Math.cos(la) * radius * 1.11, Math.sin(la) * radius * 1.11);
          ctx.rotate(-rot);
          ctx.fillText(deg, 0, 0);
          ctx.restore();
        }
      }
      ctx.restore();
    },

    architecturalRelief: function (ctx, x, y, w, h, opts) {
      opts = opts || {};
      var steps = clamp(Math.floor(opts.steps || 3), 1, 6);
      var fill = opts.fill || '#2e5c78';
      var bevel = opts.bevelColor || '#e0a958';
      var stroke = opts.stroke || '#171b22';
      var arSh = Array.isArray(opts.shadowOffset) ? opts.shadowOffset : (typeof opts.shadowOffset === 'number' ? [opts.shadowOffset, opts.shadowOffset] : [10, 12]);
      var sx = arSh[0] == null ? 10 : arSh[0];
      var sy = arSh[1] == null ? 12 : arSh[1];
      var inset = opts.stepInset == null ? 14 : opts.stepInset;
      ctx.save();
      if (opts.alpha != null) ctx.globalAlpha = clamp(Number(opts.alpha), 0, 1);
      ctx.fillStyle = opts.shadowColor || 'rgba(15,23,42,0.18)';
      ctx.fillRect(x + sx, y + sy, w, h);
      ctx.fillStyle = fill;
      ctx.fillRect(x, y, w, h);
      if (opts.hatchSpacing !== 0) {
        var rawHatchH = opts.hatchHeight;
        var bandH = rawHatchH == null ? Math.min(h * 0.42, h) : (rawHatchH > 0 && rawHatchH <= 1 ? h * rawHatchH : Math.min(h, rawHatchH));
        var bandY = opts.hatchPosition === 'top' ? y : y + h - bandH;
        draw.crossHatch(ctx, x, bandY, w, bandH, {
          spacing: opts.hatchSpacing || 9,
          angle: opts.hatchAngle == null ? -Math.PI / 4 : opts.hatchAngle,
          color: opts.hatchColor || rgba(stroke, 0.24),
          lineWidth: 0.9,
        });
      }
      for (var s = 0; s < steps; s++) {
        var off = s * inset;
        if (w - off * 2 <= 8 || h - off * 2 <= 8) break;
        ctx.strokeStyle = s === 0 ? stroke : rgba(stroke, clamp(0.65 - s * 0.14, 0.18, 0.7));
        ctx.lineWidth = s === 0 ? 1.4 : 0.9;
        ctx.strokeRect(x + off, y + off, w - off * 2, h - off * 2);
      }
      // Crisp top/left specular rim highlight for machined relief depth.
      ctx.strokeStyle = bevel;
      ctx.lineWidth = 1.6;
      ctx.beginPath();
      ctx.moveTo(x + 1, y + h - 1);
      ctx.lineTo(x + 1, y + 1);
      ctx.lineTo(x + w - 1, y + 1);
      ctx.stroke();
      ctx.restore();
    },
  };

  /* ---------- Camera Rig ---------- */
  function createCamera(noise, getContexts) {
    var camStack = [];
    function resolveContexts(ctx) {
      var list = typeof getContexts === 'function' ? getContexts(ctx) : [ctx];
      return list && list.length ? list : [ctx];
    }
    return {
      begin: function (ctx, cfg, t) {
        if (!ctx || !ctx.canvas) return;
        cfg = cfg || {};
        var w = ctx.canvas.width;
        var h = ctx.canvas.height;
        var zoom = cfg.zoom == null ? 1 : cfg.zoom;
        var shake = cfg.shake || 0;
        var weave = cfg.gateWeave || 0;
        var sx = shake > 0 ? noise.n2(t * 27.3, 4.1) * shake : 0;
        var sy = shake > 0 ? noise.n2(t * 23.7, 9.8) * shake : 0;
        var wx = weave > 0 ? noise.n2(Math.floor(t * 18) * 0.73, 1.9) * weave : 0;
        var wy = weave > 0 ? noise.n2(Math.floor(t * 18) * 0.91, 5.4) * weave : 0;
        var contexts = resolveContexts(ctx);
        for (var i = 0; i < contexts.length; i++) {
          var c = contexts[i];
          c.save();
          c.translate(w / 2 + sx + wx, h / 2 + sy + wy);
          c.rotate(cfg.rotate || 0);
          c.scale(zoom, zoom);
          c.translate(-(w / 2 + (cfg.x || 0)), -(h / 2 + (cfg.y || 0)));
        }
        camStack.push(contexts);
      },
      end: function (ctx) {
        var contexts = camStack.pop();
        if (!contexts) return;
        for (var i = 0; i < contexts.length; i++) {
          contexts[i].restore();
        }
      },
      reset: function () {
        while (camStack.length > 0) {
          var contexts = camStack.pop();
          for (var i = 0; i < contexts.length; i++) {
            contexts[i].restore();
          }
        }
      },
    };
  }

  /* ---------- WebGL1 Era Post-Processing Pipeline ---------- */
  var VERT_SRC = [
    'attribute vec2 a_pos;',
    'varying vec2 v_uv;',
    'void main() {',
    '  v_uv = a_pos * 0.5 + 0.5;',
    '  gl_Position = vec4(a_pos, 0.0, 1.0);',
    '}',
  ].join('\n');

  var FRAG_SRC = [
    'precision mediump float;',
    'varying vec2 v_uv;',
    'uniform sampler2D u_tex;',
    'uniform vec2 u_res;',
    'uniform float u_time;',
    'uniform float u_barrel;',
    'uniform float u_scanline;',
    'uniform float u_grille;',
    'uniform float u_chroma;',
    'uniform float u_grain;',
    'uniform float u_vignette;',
    'uniform float u_bloom;',
    'uniform float u_jitter;',
    'uniform float u_contrast;',
    'uniform vec3 u_tint;',
    'uniform float u_paper;',
    'uniform float u_bayer;',
    'uniform float u_scratches;',
    'uniform float u_graticule;',
    'uniform float u_trackingTear;',
    'uniform float u_monochrome;',
    'uniform float u_halftone;',
    'uniform float u_mode;',
    'float hash(vec2 p) {',
    '  p = fract(p * vec2(123.34, 456.21));',
    '  p += dot(p, p + 45.32);',
    '  return fract(p.x * p.y);',
    '}',
    'float bayer4(vec2 p) {',
    '  int x = int(mod(floor(p.x), 4.0));',
    '  int y = int(mod(floor(p.y), 4.0));',
    '  int idx = y * 4 + x;',
    '  float m = 0.0;',
    '  if (idx == 0) m = 0.0; else if (idx == 1) m = 8.0; else if (idx == 2) m = 2.0; else if (idx == 3) m = 10.0;',
    '  else if (idx == 4) m = 12.0; else if (idx == 5) m = 4.0; else if (idx == 6) m = 14.0; else if (idx == 7) m = 6.0;',
    '  else if (idx == 8) m = 3.0; else if (idx == 9) m = 11.0; else if (idx == 10) m = 1.0; else if (idx == 11) m = 9.0;',
    '  else if (idx == 12) m = 15.0; else if (idx == 13) m = 7.0; else if (idx == 14) m = 13.0; else m = 5.0;',
    '  return (m / 16.0) - 0.5;',
    '}',
    'vec2 curve(vec2 uv, float amt) {',
    '  if (amt <= 0.0001) return uv;',
    '  vec2 c = uv * 2.0 - 1.0;',
    '  c *= 1.0 + dot(c, c) * amt;',
    '  return c * 0.5 + 0.5;',
    '}',
    'void main() {',
    '  vec2 uv = vec2(v_uv.x, 1.0 - v_uv.y);',
    '  if (u_jitter > 0.0001) {',
    '    float band = floor(uv.y * 48.0);',
    '    float burst = step(0.94, hash(vec2(band, floor(u_time * 12.0))));',
    '    uv.x += (hash(vec2(uv.y * 120.0, floor(u_time * 18.0))) - 0.5) * u_jitter * (0.35 + burst * 2.8);',
    '    if (u_trackingTear > 0.001 && uv.y > 0.93) {',
    '      uv.x += (sin(uv.y * 240.0 + u_time * 40.0) * 0.014 * u_trackingTear);',
    '    }',
    '    if (u_monochrome > 0.001) {',
    '      uv.x += (hash(vec2(1.0, floor(u_time * 18.0))) - 0.5) * u_jitter * u_monochrome;',
    '      uv.y += (hash(vec2(2.0, floor(u_time * 18.0))) - 0.5) * u_jitter * u_monochrome;',
    '    }',
    '  }',
    '  vec2 cuv = curve(uv, u_barrel);',
    '  if (cuv.x < 0.0 || cuv.x > 1.0 || cuv.y < 0.0 || cuv.y > 1.0) {',
    '    gl_FragColor = vec4(0.02, 0.02, 0.03, 1.0);',
    '    return;',
    '  }',
    '  vec2 px = 1.0 / max(u_res, vec2(1.0));',
    '  float ch = u_chroma;',
    '  float r = texture2D(u_tex, clamp(cuv + vec2(ch, 0.0), 0.0, 1.0)).r;',
    '  float g = texture2D(u_tex, cuv).g;',
    '  float b = texture2D(u_tex, clamp(cuv - vec2(ch, 0.0), 0.0, 1.0)).b;',
    '  vec3 col = vec3(r, g, b);',
    '  if (u_bloom > 0.01) {',
    '    vec3 glow = vec3(0.0);',
    '    float wsum = 0.0;',
    '    vec2 r1 = px * 2.5;',
    '    vec2 r2 = px * 6.5;',
    '    vec3 s0 = texture2D(u_tex, clamp(cuv + vec2(r1.x, 0.0), 0.0, 1.0)).rgb;',
    '    vec3 s1 = texture2D(u_tex, clamp(cuv - vec2(r1.x, 0.0), 0.0, 1.0)).rgb;',
    '    vec3 s2 = texture2D(u_tex, clamp(cuv + vec2(0.0, r1.y), 0.0, 1.0)).rgb;',
    '    vec3 s3 = texture2D(u_tex, clamp(cuv - vec2(0.0, r1.y), 0.0, 1.0)).rgb;',
    '    vec3 s4 = texture2D(u_tex, clamp(cuv + r1 * 0.72, 0.0, 1.0)).rgb;',
    '    vec3 s5 = texture2D(u_tex, clamp(cuv - r1 * 0.72, 0.0, 1.0)).rgb;',
    '    vec3 s6 = texture2D(u_tex, clamp(cuv + vec2(r1.x, -r1.y) * 0.72, 0.0, 1.0)).rgb;',
    '    vec3 s7 = texture2D(u_tex, clamp(cuv + vec2(-r1.x, r1.y) * 0.72, 0.0, 1.0)).rgb;',
    '    vec3 o0 = texture2D(u_tex, clamp(cuv + vec2(r2.x, 0.0), 0.0, 1.0)).rgb;',
    '    vec3 o1 = texture2D(u_tex, clamp(cuv - vec2(r2.x, 0.0), 0.0, 1.0)).rgb;',
    '    vec3 o2 = texture2D(u_tex, clamp(cuv + vec2(0.0, r2.y), 0.0, 1.0)).rgb;',
    '    vec3 o3 = texture2D(u_tex, clamp(cuv - vec2(0.0, r2.y), 0.0, 1.0)).rgb;',
    '    glow = (s0 + s1 + s2 + s3) * 0.12 + (s4 + s5 + s6 + s7) * 0.08 + (o0 + o1 + o2 + o3) * 0.05;',
    '    wsum = 1.0;',
    '    glow /= wsum;',
    '    float lum = dot(glow, vec3(0.299, 0.587, 0.114));',
    '    vec3 softGlow = glow * smoothstep(0.52, 0.96, lum) * u_bloom * 0.85;',
    '    col += softGlow * (vec3(1.0) - col * 0.48);',
    '  }',
    '  if (u_monochrome > 0.001) {',
    '    float mono = dot(col, vec3(0.299, 0.587, 0.114));',
    '    col = mix(col, vec3(mono), clamp(u_monochrome, 0.0, 1.0)) * u_tint;',
    '  } else {',
    '    col *= u_tint;',
    '  }',
    '  float crtLift = 1.0;',
    '  if (u_scanline > 0.001) {',
    '    float sl = sin(cuv.y * u_res.y * 3.14159265) * 0.5 + 0.5;',
    '    crtLift *= 1.0 - u_scanline * 0.65 * (1.0 - sl);',
    '  }',
    '  if (u_grille > 0.001) {',
    '    float triad = mod(floor(gl_FragCoord.x), 3.0);',
    '    vec3 mask = triad < 1.0 ? vec3(1.0, 0.90, 0.90) : triad < 2.0 ? vec3(0.90, 1.0, 0.90) : vec3(0.90, 0.90, 1.0);',
    '    col *= mix(vec3(1.0), mask, u_grille * 0.72);',
    '  }',
    '  col *= mix(1.0, crtLift, 0.78);',
    '  vec3 tintNorm = normalize(max(u_tint, vec3(0.08))) * 0.78;',
    '  if (u_graticule > 0.001) {',
    '    vec2 gv = abs(fract(cuv * vec2(10.0, 8.0) - 0.5) - 0.5) / max(px * vec2(10.0, 8.0), vec2(0.001));',
    '    float line = 1.0 - smoothstep(0.0, 1.2, min(gv.x, gv.y));',
    '    col += tintNorm * line * u_graticule * 0.38;',
    '  }',
    '  if (u_bayer > 0.001) {',
    '    float levels = 12.0;',
    '    col = floor(clamp(col + bayer4(gl_FragCoord.xy) * u_bayer * 0.16, 0.0, 1.0) * levels + 0.5) / levels;',
    '  }',
    '  if (u_halftone > 0.001) {',
    '    vec2 cell = fract(gl_FragCoord.xy / 6.0) - 0.5;',
    '    float luma = dot(col, vec3(0.299, 0.587, 0.114));',
    '    float dotMask = smoothstep(0.52 - luma * 0.34, 0.42 - luma * 0.34, length(cell));',
    '    col *= mix(1.0, 0.88 + dotMask * 0.12, clamp(u_halftone, 0.0, 1.0));',
    '  }',
    '  if (u_paper > 0.001) {',
    '    float fiber = hash(floor(cuv * u_res * 0.5)) - 0.5;',
    '    float mott = sin(cuv.x * 19.0 + sin(cuv.y * 13.0)) * 0.5 + 0.5;',
    '    col += (fiber * 0.16 + (mott - 0.5) * 0.05) * u_paper;',
    '  }',
    '  if (u_scratches > 0.001) {',
    '    float xbin = floor(cuv.x * 320.0);',
    '    float hit = step(0.992, hash(vec2(xbin, floor(u_time * 9.0))));',
    '    col += (tintNorm * 0.48) * hit * u_scratches;',
    '  }',
    '  if (u_grain > 0.001) {',
    '    float gn = hash(cuv * u_res + fract(u_time * 17.13) * 100.0) - 0.5;',
    '    col += gn * u_grain;',
    '  }',
    '  col = (col - 0.5) * u_contrast + 0.5;',
    '  float vig = dot(cuv - 0.5, cuv - 0.5) * 1.9;',
    '  col *= clamp(1.0 - vig * u_vignette * 0.72, 0.24, 1.0);',
    '  gl_FragColor = vec4(clamp(col, 0.0, 1.0), 1.0);',
    '}',
  ].join('\n');

  function createWebGLPost(canvas) {
    var gl = null;
    try {
      gl = canvas.getContext('webgl', { preserveDrawingBuffer: true, antialias: false })
        || canvas.getContext('experimental-webgl', { preserveDrawingBuffer: true, antialias: false });
    } catch (_) {
      return null;
    }
    if (!gl) return null;
    function compile(type, src) {
      var sh = gl.createShader(type);
      gl.shaderSource(sh, src);
      gl.compileShader(sh);
      if (!gl.getShaderParameter(sh, gl.COMPILE_STATUS)) {
        gl.deleteShader(sh);
        return null;
      }
      return sh;
    }
    var vs = compile(gl.VERTEX_SHADER, VERT_SRC);
    var fs = compile(gl.FRAGMENT_SHADER, FRAG_SRC);
    if (!vs || !fs) return null;
    var prog = gl.createProgram();
    gl.attachShader(prog, vs);
    gl.attachShader(prog, fs);
    gl.linkProgram(prog);
    if (!gl.getProgramParameter(prog, gl.LINK_STATUS)) return null;
    gl.useProgram(prog);
    var buf = gl.createBuffer();
    gl.bindBuffer(gl.ARRAY_BUFFER, buf);
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 1, -1, -1, 1, -1, 1, 1, -1, 1, 1]), gl.STATIC_DRAW);
    var aPos = gl.getAttribLocation(prog, 'a_pos');
    gl.enableVertexAttribArray(aPos);
    gl.vertexAttribPointer(aPos, 2, gl.FLOAT, false, 0, 0);
    var tex = gl.createTexture();
    gl.bindTexture(gl.TEXTURE_2D, tex);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
    var locs = {};
    ['u_tex', 'u_res', 'u_time', 'u_barrel', 'u_scanline', 'u_grille', 'u_chroma', 'u_grain',
      'u_vignette', 'u_bloom', 'u_jitter', 'u_contrast', 'u_tint', 'u_paper', 'u_bayer',
      'u_scratches', 'u_graticule', 'u_trackingTear', 'u_monochrome', 'u_halftone', 'u_mode'].forEach(function (n) {
      locs[n] = gl.getUniformLocation(prog, n);
    });
    return {
      render: function (sourceCanvas, style, t, width, height) {
        gl.viewport(0, 0, width, height);
        gl.useProgram(prog);
        gl.bindTexture(gl.TEXTURE_2D, tex);
        gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, sourceCanvas);
        gl.uniform1i(locs.u_tex, 0);
        gl.uniform2f(locs.u_res, width, height);
        gl.uniform1f(locs.u_time, t);
        gl.uniform1f(locs.u_barrel, style.barrel);
        gl.uniform1f(locs.u_scanline, style.scanline);
        gl.uniform1f(locs.u_grille, style.grille);
        gl.uniform1f(locs.u_chroma, style.chroma);
        gl.uniform1f(locs.u_grain, style.grain);
        gl.uniform1f(locs.u_vignette, style.vignette);
        gl.uniform1f(locs.u_bloom, style.bloom);
        gl.uniform1f(locs.u_jitter, style.jitter);
        gl.uniform1f(locs.u_contrast, style.contrast);
        gl.uniform3f(locs.u_tint, style.tint[0], style.tint[1], style.tint[2]);
        gl.uniform1f(locs.u_paper, style.paper);
        gl.uniform1f(locs.u_bayer, style.bayer);
        gl.uniform1f(locs.u_scratches, style.scratches || 0);
        gl.uniform1f(locs.u_graticule, style.graticule || 0);
        gl.uniform1f(locs.u_trackingTear, style.trackingTear || 0);
        gl.uniform1f(locs.u_monochrome, style.monochrome || 0);
        gl.uniform1f(locs.u_halftone, style.halftone || 0);
        gl.uniform1f(locs.u_mode, style.mode || 0);
        gl.drawArrays(gl.TRIANGLES, 0, 6);
      },
    };
  }

  /* ---------- Transitions ---------- */
  function compositeTransition(outCtx, prevCanvas, nextCanvas, kind, rawP, w, h) {
    var p = ease.inOutCubic(rawP);
    outCtx.clearRect(0, 0, w, h);
    if (kind === 'cut') {
      outCtx.drawImage(p >= 0.5 ? nextCanvas : prevCanvas, 0, 0, w, h);
    } else if (kind === 'iris') {
      outCtx.drawImage(prevCanvas, 0, 0, w, h);
      outCtx.save();
      outCtx.beginPath();
      outCtx.arc(w / 2, h / 2, Math.hypot(w, h) * 0.55 * p, 0, Math.PI * 2);
      outCtx.clip();
      outCtx.drawImage(nextCanvas, 0, 0, w, h);
      outCtx.restore();
    } else if (kind === 'wipe') {
      outCtx.drawImage(prevCanvas, 0, 0, w, h);
      outCtx.save();
      outCtx.beginPath();
      outCtx.rect(0, 0, w * p, h);
      outCtx.clip();
      outCtx.drawImage(nextCanvas, 0, 0, w, h);
      outCtx.restore();
    } else if (kind === 'slit-scan') {
      var strips = 16;
      var sh = h / strips;
      outCtx.drawImage(prevCanvas, 0, 0, w, h);
      for (var i = 0; i < strips; i++) {
        var sp = ease.outQuart(ease.stagger(rawP, i, strips, 0.55));
        var sx = (1 - sp) * (i % 2 === 0 ? -w : w);
        outCtx.save();
        outCtx.beginPath(); outCtx.rect(0, i * sh, w, sh + 1); outCtx.clip();
        outCtx.drawImage(nextCanvas, sx, 0, w, h);
        outCtx.restore();
      }
    } else if (kind === 'whip-pan') {
      var offset = p * w;
      outCtx.drawImage(prevCanvas, -offset, 0, w, h);
      outCtx.drawImage(nextCanvas, w - offset, 0, w, h);
    } else if (kind === 'flash') {
      outCtx.drawImage(p < 0.5 ? prevCanvas : nextCanvas, 0, 0, w, h);
      var fa = 1 - Math.abs(p * 2 - 1);
      outCtx.save();
      outCtx.fillStyle = 'rgba(255,252,240,' + (fa * fa * 0.92) + ')';
      outCtx.fillRect(0, 0, w, h);
      outCtx.restore();
    } else {
      outCtx.drawImage(prevCanvas, 0, 0, w, h);
      outCtx.save();
      outCtx.globalAlpha = p;
      outCtx.drawImage(nextCanvas, 0, 0, w, h);
      outCtx.restore();
    }
  }

  /* ---------- Offline Procedural 16-bit PCM WAV Synthesizer ---------- */
  function midiToHz(midi) {
    return 440 * Math.pow(2, (midi - 69) / 12);
  }

  function euclid(steps, pulses, rotation) {
    var n = clamp(Math.floor(steps || 8), 1, 32);
    var k = clamp(Math.floor(pulses || 0), 0, n);
    var rot = Math.floor(rotation || 0);
    var out = [];
    for (var i = 0; i < n; i++) {
      out.push(((i * k) % n) < k ? 1 : 0);
    }
    if (rot !== 0) {
      var r = ((rot % n) + n) % n;
      out = out.slice(n - r).concat(out.slice(0, n - r));
    }
    return out;
  }

  function bytesToBase64(bytes) {
    var chunks = [];
    var step = 8192;
    for (var i = 0; i < bytes.length; i += step) {
      var slice = bytes.subarray(i, Math.min(i + step, bytes.length));
      chunks.push(String.fromCharCode.apply(null, slice));
    }
    return btoa(chunks.join(''));
  }

  var SCALE_MAP = {
    major: [0, 2, 4, 5, 7, 9, 11], minor: [0, 2, 3, 5, 7, 8, 10], dorian: [0, 2, 3, 5, 7, 9, 10],
    phrygian: [0, 1, 3, 5, 7, 8, 10], lydian: [0, 2, 4, 6, 7, 9, 11], mixolydian: [0, 2, 4, 5, 7, 9, 10],
    aeolian: [0, 2, 3, 5, 7, 8, 10], locrian: [0, 1, 3, 5, 6, 8, 10],
    harmonicminor: [0, 2, 3, 5, 7, 8, 11], melodicminor: [0, 2, 3, 5, 7, 9, 11],
    pentatonicmajor: [0, 2, 4, 7, 9], majorpentatonic: [0, 2, 4, 7, 9],
    pentatonicminor: [0, 3, 5, 7, 10], minorpentatonic: [0, 3, 5, 7, 10],
    blues: [0, 3, 5, 6, 7, 10], chromatic: [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11],
    lydiandominant: [0, 2, 4, 6, 7, 9, 10], wholetone: [0, 2, 4, 6, 8, 10],
    hirajoshi: [0, 2, 3, 7, 8],
  };

  function resolveScale(raw) {
    if (Array.isArray(raw) && raw.length) return raw;
    if (typeof raw === 'string') {
      var key = raw.trim().toLowerCase().replace(/[\s_-]+/g, '');
      if (Object.prototype.hasOwnProperty.call(SCALE_MAP, key)) return SCALE_MAP[key];
    }
    return [0, 2, 3, 5, 7, 10];
  }

  function renderWavBase64(spec, durationSec, sampleRate, seed) {
    if (!spec) return null;
    var sr = clamp(Math.floor(sampleRate || 44100), 8000, 48000);
    var dur = clamp(Number(durationSec) || 10, 0.5, 60);
    var totalSamples = Math.floor(sr * dur);
    var mix = new Float32Array(totalSamples);
    var bpm = clamp(Number(spec.bpm) || 110, 40, 220);
    var beatSec = 60 / bpm;
    var root = clamp(Number.isFinite(spec.rootMidi) ? spec.rootMidi : 48, 24, 96);
    var scale = resolveScale(spec.scale);
    var prog = Array.isArray(spec.progression) && spec.progression.length ? spec.progression : [0, 3, 4, 2];
    var voices = Array.isArray(spec.voices) ? spec.voices : [];
    var arcSwell = spec.arcSwell == null ? 0.25 : clamp(Number(spec.arcSwell), 0, 1);
    var rng = createRng((seed || 42) + 911);

    function arcGain(sampleIdx) {
      var u = sampleIdx / Math.max(1, totalSamples);
      return 1 - arcSwell * 0.45 + arcSwell * 0.45 * Math.sin(u * Math.PI);
    }

    function addSample(idx, val) {
      if (idx >= 0 && idx < totalSamples) mix[idx] += val * arcGain(idx);
    }

    function bandLimitedSaw(freq, t, maxSr) {
      var limit = Math.min(8, Math.floor((maxSr * 0.44) / Math.max(20, freq)));
      if (limit < 1) return Math.sin(2 * Math.PI * freq * t);
      var acc = 0;
      for (var h = 1; h <= limit; h++) {
        var sigma = Math.sin((Math.PI * h) / (limit + 1)) / ((Math.PI * h) / (limit + 1));
        acc += (Math.sin(2 * Math.PI * freq * h * t) / h) * (h % 2 === 1 ? 1 : -1) * sigma;
      }
      return acc * 0.62;
    }

    for (var v = 0; v < voices.length; v++) {
      var voice = voices[v] || {};
      var type = String(voice.type || 'pad').toLowerCase().trim();
      var gain = clamp(voice.gain == null ? 0.22 : Number(voice.gain), 0, 1);
      var stepsPerBeat = clamp(Number(voice.stepsPerBeat) || (type === 'hat' || type === 'arp' || type === 'fm' || type === 'pluck' || type === 'bell' ? 4 : type === 'bass' ? 2 : 1), 1, 16);
      var stepSec = beatSec / stepsPerBeat;
      var stepCount = Math.ceil(dur / stepSec);
      var pat = Array.isArray(voice.euclid) && voice.euclid.length >= 2
        ? euclid(voice.euclid[0], voice.euclid[1], voice.euclid[2] || 0)
        : (Array.isArray(voice.pattern) && voice.pattern.length ? voice.pattern : null);

      if (type === 'tape-hum') {
        for (var th = 0; th < totalSamples; th++) {
          var tt = th / sr;
          var hiss = (rng.rand() * 2 - 1) * 0.25;
          var hum = Math.sin(2 * Math.PI * 60 * tt) * 0.35 + Math.sin(2 * Math.PI * 120 * tt) * 0.14;
          addSample(th, (hiss + hum) * gain * 0.18);
        }
        continue;
      }

      if (type === 'pad' || type === 'warm-pad') {
        var isWarm = type === 'warm-pad';
        var barSec = beatSec * 4;
        var bars = Math.ceil(dur / barSec);
        for (var b = 0; b < bars; b++) {
          var deg = prog[b % prog.length];
          var startIdx = Math.floor(b * barSec * sr);
          var len = Math.floor(barSec * sr);
          var phraseRest = (b % 4 === 3) ? 0.86 : 0.98;
          var chord = [0, 2, 4].map(function (o) {
            var sd = deg + o;
            var oct = Math.floor(sd / scale.length);
            var idx = ((sd % scale.length) + scale.length) % scale.length;
            return midiToHz(root + 12 + oct * 12 + scale[idx]);
          });
          var lp = 0;
          var cutoff = isWarm ? clamp(voice.cutoff || 0.14, 0.02, 0.8) : 1;
          for (var n = 0; n < len; n++) {
            var u = n / len;
            var env = u > phraseRest ? 0 : Math.sin(Math.min(1, (u / phraseRest) * 5) * Math.PI * 0.5) * Math.sin(Math.min(1, ((phraseRest - u) / phraseRest) * 3) * Math.PI * 0.5);
            var st = (startIdx + n) / sr;
            var sig;
            if (isWarm) {
              var raw = bandLimitedSaw(chord[0] * 0.996, st, sr) * 0.45
                + bandLimitedSaw(chord[0] * 1.004, st, sr) * 0.45
                + Math.sin(2 * Math.PI * chord[1] * st) * 0.55
                + Math.sin(2 * Math.PI * chord[2] * 1.002 * st) * 0.45;
              lp += cutoff * (raw - lp);
              sig = lp * 0.65;
            } else {
              sig = (Math.sin(2 * Math.PI * chord[0] * st)
                + Math.sin(2 * Math.PI * chord[1] * st) * 0.8
                + Math.sin(2 * Math.PI * chord[2] * st) * 0.65) / 2.45;
            }
            addSample(startIdx + n, sig * env * gain * 0.5);
          }
        }
        continue;
      }

      for (var s = 0; s < stepCount; s++) {
        var hit = pat ? Number(pat[s % pat.length]) : (type === 'kick' ? (s % 4 === 0 ? 1 : 0) : 1);
        if (!hit) continue;
        // Cadence breath on the final 4 steps of each 4-bar phrase for non-patterned melodic voices.
        if (!pat && (type === 'arp' || type === 'fm' || type === 'pluck' || type === 'lead' || type === 'chimes') && (s % 32 >= 28)) continue;
        var t0 = s * stepSec;
        var idx0 = Math.floor(t0 * sr);
        var barIdx = Math.floor(t0 / (beatSec * 4));
        var chordDeg = prog[barIdx % prog.length];
        if (type === 'kick') {
          var kLen = Math.floor(0.24 * sr);
          var phase = 0;
          for (var ki = 0; ki < kLen; ki++) {
            var kt = ki / sr;
            var f = 48 + 115 * Math.exp(-kt * 26);
            phase += (2 * Math.PI * f) / sr;
            addSample(idx0 + ki, Math.sin(phase) * Math.exp(-kt * 13) * gain);
          }
        } else if (type === 'snare') {
          var sLen = Math.floor(0.18 * sr);
          for (var si = 0; si < sLen; si++) {
            var snT = si / sr;
            var body = Math.sin(2 * Math.PI * 190 * snT) * Math.exp(-snT * 28) * 0.45;
            var nse = (rng.rand() * 2 - 1) * Math.exp(-snT * 18) * 0.7;
            addSample(idx0 + si, (body + nse) * gain * 0.8);
          }
        } else if (type === 'hat') {
          var hLen = Math.floor(0.055 * sr);
          var prev = 0;
          for (var hi = 0; hi < hLen; hi++) {
            var ht = hi / sr;
            var raw = rng.rand() * 2 - 1;
            var hp = raw - prev;
            prev = raw;
            addSample(idx0 + hi, hp * Math.exp(-ht * 68) * gain * 0.38);
          }
        } else if (type === 'bass') {
          var bLen = Math.floor(stepSec * 0.92 * sr);
          var bFreq = midiToHz(root + scale[((chordDeg % scale.length) + scale.length) % scale.length]);
          for (var bi = 0; bi < bLen; bi++) {
            var bt = bi / sr;
            var saw = bandLimitedSaw(bFreq, bt, sr);
            var sub = Math.sin(2 * Math.PI * bFreq * bt);
            addSample(idx0 + bi, (sub * 0.65 + saw * 0.35) * Math.exp(-bt * 6.5) * gain * 0.72);
          }
        } else if (type === 'sub') {
          var subLen = Math.floor(stepSec * 1.45 * sr);
          var subFreq = midiToHz(root - 12 + scale[((chordDeg % scale.length) + scale.length) % scale.length]);
          for (var sbi = 0; sbi < subLen; sbi++) {
            var sbt = sbi / sr;
            var sEnv = Math.min(1, sbt / 0.015) * Math.exp(-sbt * 3.8);
            addSample(idx0 + sbi, Math.sin(2 * Math.PI * subFreq * sbt) * sEnv * gain * 0.85);
          }
        } else if (type === 'fm') {
          var fmDegOff = pat ? Math.max(0, Math.round(hit) - 1) + (s % 3) : (s % 5);
          var fmDeg = chordDeg + fmDegOff;
          var fmOct = (voice.octave == null ? 24 : Number(voice.octave)) + Math.floor(fmDeg / scale.length) * 12;
          var fc = midiToHz(root + fmOct + scale[((fmDeg % scale.length) + scale.length) % scale.length]);
          var modRatio = Number(voice.modRatio) || 2.0;
          var modIndex = Number(voice.modIndex) || 2.4;
          var fmLen = Math.floor(stepSec * 1.6 * sr);
          for (var fi = 0; fi < fmLen; fi++) {
            var ft = fi / sr;
            var fEnv = Math.min(1, ft / 0.004) * Math.exp(-ft * 5.2);
            var idxEnv = modIndex * Math.exp(-ft * 7.5);
            var sample = Math.sin(2 * Math.PI * fc * ft + idxEnv * Math.sin(2 * Math.PI * fc * modRatio * ft));
            addSample(idx0 + fi, sample * fEnv * gain * 0.42);
          }
        } else if (type === 'pluck') {
          var plDegOff = pat ? (s % 4) : (s % 5);
          var plDeg = chordDeg + plDegOff;
          var plOct = (voice.octave == null ? 24 : Number(voice.octave)) + Math.floor(plDeg / scale.length) * 12;
          var pf = midiToHz(root + plOct + scale[((plDeg % scale.length) + scale.length) % scale.length]);
          var delayLen = Math.max(8, Math.round(sr / pf));
          var ring = new Float32Array(delayLen);
          for (var ri = 0; ri < delayLen; ri++) ring[ri] = rng.rand() * 2 - 1;
          var plLen = Math.floor(clamp(voice.decay || 1.1, 0.25, 2.2) * sr);
          var damp = clamp(voice.damp || 0.992, 0.94, 0.998);
          var ptr = 0;
          for (var pi = 0; pi < plLen; pi++) {
            var nextPtr = (ptr + 1) % delayLen;
            var cur = ring[ptr];
            ring[ptr] = (cur + ring[nextPtr]) * 0.5 * damp;
            ptr = nextPtr;
            addSample(idx0 + pi, cur * gain * 0.46);
          }
        } else if (type === 'bell') {
          var blDeg = chordDeg + (s % 4);
          var blOct = 36 + Math.floor(blDeg / scale.length) * 12;
          var bf = midiToHz(root + blOct + scale[((blDeg % scale.length) + scale.length) % scale.length]);
          var blLen = Math.floor(1.4 * sr);
          for (var bli = 0; bli < blLen; bli++) {
            var blt = bli / sr;
            var bellSig = Math.sin(2 * Math.PI * bf * blt) * Math.exp(-blt * 2.4)
              + Math.sin(2 * Math.PI * bf * 2.756 * blt) * 0.45 * Math.exp(-blt * 4.2)
              + Math.sin(2 * Math.PI * bf * 5.404 * blt) * 0.22 * Math.exp(-blt * 6.8);
            addSample(idx0 + bli, bellSig * Math.min(1, blt / 0.003) * gain * 0.34);
          }
        } else {
          var isChime = type === 'chimes';
          var dOff = pat ? Math.max(0, Math.round(hit) - 1) : (s % 4);
          var deg = chordDeg + dOff;
          var oct = (type === 'lead' ? 24 : isChime ? 36 : 12) + Math.floor(deg / scale.length) * 12;
          var fNote = midiToHz(root + oct + scale[((deg % scale.length) + scale.length) % scale.length]);
          var nLen = Math.floor((isChime ? 0.65 : stepSec * 1.1) * sr);
          for (var ni = 0; ni < nLen; ni++) {
            var nt = ni / sr;
            var wave = Math.sin(2 * Math.PI * fNote * nt)
              + (isChime ? Math.sin(2 * Math.PI * fNote * 2.756 * nt) * 0.35 : Math.sin(2 * Math.PI * fNote * 2 * nt) * 0.25);
            var nEnv = Math.min(1, nt / 0.006) * Math.exp(-nt * (isChime ? 4.8 : 9.0));
            addSample(idx0 + ni, wave * nEnv * gain * 0.42);
          }
        }
      }
    }

    var fadeSamples = Math.min(Math.floor(sr * 0.35), Math.floor(totalSamples * 0.1));
    var header = 44;
    var dataBytes = totalSamples * 2;
    var buf = new ArrayBuffer(header + dataBytes);
    var dv = new DataView(buf);
    function writeStr(off, str) {
      for (var i = 0; i < str.length; i++) dv.setUint8(off + i, str.charCodeAt(i));
    }
    writeStr(0, 'RIFF');
    dv.setUint32(4, 36 + dataBytes, true);
    writeStr(8, 'WAVE');
    writeStr(12, 'fmt ');
    dv.setUint32(16, 16, true);
    dv.setUint16(20, 1, true);
    dv.setUint16(22, 1, true);
    dv.setUint32(24, sr, true);
    dv.setUint32(28, sr * 2, true);
    dv.setUint16(32, 2, true);
    dv.setUint16(34, 16, true);
    writeStr(36, 'data');
    dv.setUint32(40, dataBytes, true);
    for (var m = 0; m < totalSamples; m++) {
      var fadeOut = m >= totalSamples - fadeSamples ? (totalSamples - m) / Math.max(1, fadeSamples) : 1;
      var fadeIn = m < Math.floor(sr * 0.02) ? m / Math.max(1, Math.floor(sr * 0.02)) : 1;
      var sVal = Math.tanh(mix[m] * 1.15) * 0.88 * fadeIn * fadeOut;
      dv.setInt16(header + m * 2, Math.round(clamp(sVal, -1, 1) * 32767), true);
    }
    return bytesToBase64(new Uint8Array(buf));
  }

  /* ---------- Stage Factory ---------- */
  function createCanvas(w, h) {
    var c = document.createElement('canvas');
    c.width = w;
    c.height = h;
    return c;
  }

  function create(opts) {
    opts = opts || {};
    var width = clamp(Math.floor(opts.width || 1280), 64, 3840);
    var height = clamp(Math.floor(opts.height || 720), 64, 2160);
    var fps = clamp(Number(opts.fps) || 30, 1, 120);
    var duration = clamp(Number(opts.duration) || 10, 0.5, 180);
    var seed = (Number(opts.seed) >>> 0) || 42;
    var styleId = opts.style === 'custom'
      ? 'custom'
      : Object.prototype.hasOwnProperty.call(STYLES, opts.style) ? opts.style : 'custom';
    function mergeOptics(base, patch) {
      var out = Object.assign({}, base);
      if (Array.isArray(base.tint)) out.tint = base.tint.slice();
      if (!patch || typeof patch !== 'object') return out;
      Object.keys(patch).forEach(function (k) {
        var v = patch[k];
        if (v === undefined || v === null) return;
        if (k === 'tint') {
          if (Array.isArray(v) && v.length === 3) {
            var r = Number(v[0]), g = Number(v[1]), b = Number(v[2]);
            if (Number.isFinite(r) && Number.isFinite(g) && Number.isFinite(b)) out.tint = [r, g, b];
          }
          return;
        }
        if (k === 'bg') {
          if (typeof v === 'string' && v.trim()) out.bg = v;
          return;
        }
        var num = Number(v);
        if (!Number.isFinite(num)) return;
        out[k] = k === 'persist' ? clamp(num, 0, 0.98) : num;
      });
      return out;
    }
    var baseStyle = styleId === 'custom' ? DEFAULT_OPTICS : STYLES[styleId];
    var style = mergeOptics(mergeOptics(DEFAULT_OPTICS, baseStyle), opts.styleOverrides);
    style = mergeOptics(style, opts.optics);
    var hasExplicitBg = Boolean(
      (opts.optics && typeof opts.optics.bg === 'string' && opts.optics.bg.trim())
      || (opts.styleOverrides && typeof opts.styleOverrides.bg === 'string' && opts.styleOverrides.bg.trim())
    );
    var bpm = clamp(Number(opts.bpm) || 110, 40, 220);
    var palette = Array.isArray(opts.palette) && opts.palette.length
      ? opts.palette.slice()
      : ['#0f172a', '#e8edf2', '#ff5e3a', '#38d9a9'];
    if (styleId === 'custom' && !hasExplicitBg && typeof palette[0] === 'string' && palette[0].trim()) {
      style.bg = palette[0];
    }
    var mount = opts.mount || document.body;

    var stageCanvas = createCanvas(width, height);
    stageCanvas.id = 'sinter-cinema-stage';
    stageCanvas.setAttribute('data-sinter-cinema-stage', 'true');
    stageCanvas.style.cssText = 'position:fixed;inset:0;width:100vw;height:100vh;display:block;object-fit:contain;background:' + (style.bg || '#0c0d10') + ';';
    mount.appendChild(stageCanvas);

    var postGL = createWebGLPost(stageCanvas);
    var fallbackCtx = postGL ? null : stageCanvas.getContext('2d');

    var compCanvas = createCanvas(width, height);
    var compCtx = compCanvas.getContext('2d');
    var prevCanvas = createCanvas(width, height);
    var prevCtx = prevCanvas.getContext('2d');
    var nextCanvas = createCanvas(width, height);
    var nextCtx = nextCanvas.getContext('2d');
    var persistCanvas = createCanvas(width, height);
    var persistCtx = persistCanvas.getContext('2d');

    var layerCanvases = {
      bg: createCanvas(width, height),
      mid: createCanvas(width, height),
      fg: createCanvas(width, height),
      hud: createCanvas(width, height),
    };
    var layerCtxs = {
      bg: layerCanvases.bg.getContext('2d'),
      mid: layerCanvases.mid.getContext('2d'),
      fg: layerCanvases.fg.getContext('2d'),
      hud: layerCanvases.hud.getContext('2d'),
    };
    // Tolerate weak-model calls like `s.layers.bg.draw(() => { ... })` on 2D layer contexts.
    ['bg', 'mid', 'fg', 'hud'].forEach(function (k) {
      var lc = layerCtxs[k];
      if (lc && typeof lc.draw !== 'function') {
        lc.draw = function (fn) { if (typeof fn === 'function') fn(lc); return lc; };
      }
    });

    var acts = [];
    var scoreSpec = null;
    var autoPaused = false;
    var rafId = 0;
    var lastFrameIdx = -1;
    var steppedOnce = false;
    var baseNoise = createNoise(seed);
    var activeCameraTarget = null;
    var camera = createCamera(baseNoise, function (ctx) {
      return ctx === activeCameraTarget
        ? [ctx, layerCtxs.bg, layerCtxs.mid, layerCtxs.fg]
        : [ctx];
    });

    function renderSingleAct(targetCtx, act, actIndex, t, frame, stepFps) {
      var localT = Math.max(0, t - act.start);
      var span = Math.max(1e-4, act.end - act.start);
      var p = clamp(localT / span, 0, 1);
      var beat = (t * bpm) / 60;
      var keys = ['bg', 'mid', 'fg', 'hud'];
      for (var k = 0; k < keys.length; k++) {
        layerCtxs[keys[k]].setTransform(1, 0, 0, 1, 0, 0);
        layerCtxs[keys[k]].clearRect(0, 0, width, height);
      }
      targetCtx.setTransform(1, 0, 0, 1, 0, 0);
      targetCtx.clearRect(0, 0, width, height);
      targetCtx.fillStyle = style.bg || palette[0] || '#0c0d10';
      targetCtx.fillRect(0, 0, width, height);

      var state = {
        t: t,
        dt: 1 / stepFps,
        frame: frame,
        fps: stepFps,
        duration: duration,
        localT: localT,
        p: p,
        actId: act.id,
        actIndex: actIndex,
        beat: beat,
        bar: Math.floor(beat / 4),
        beatPhase: beat - Math.floor(beat),
        width: width,
        height: height,
        palette: palette,
        paletteTools: paletteTools,
        style: styleId,
        optics: style,
        rng: createRng(seed + actIndex * 1009),
        noise: baseNoise,
        ease: ease,
        rgba: rgba,
        lerp: lerp,
        clamp: clamp,
        layers: layerCtxs,
        cam: camera,
        draw: draw,
      };
      activeCameraTarget = targetCtx;
      try {
        act.render(targetCtx, state);
      } finally {
        camera.reset();
        activeCameraTarget = null;
      }
      for (var m = 0; m < keys.length; m++) {
        targetCtx.drawImage(layerCanvases[keys[m]], 0, 0);
      }
    }

    function resolveActAt(t) {
      var effT = style.cadenceFps > 0 ? Math.floor(t * style.cadenceFps) / style.cadenceFps : t;
      var activeIdx = acts.length - 1;
      for (var i = 0; i < acts.length; i++) {
        if (effT < acts[i].end || i === acts.length - 1) {
          activeIdx = i;
          break;
        }
      }
      var cur = acts[activeIdx];
      var trDur = activeIdx > 0 ? Math.min(cur.transitionDuration, Math.max(0.05, (cur.end - cur.start) * 0.45)) : 0;
      var activeOptics = cur.optics ? mergeOptics(style, cur.optics) : mergeOptics(style, null);
      var inTransition = activeIdx > 0 && effT >= cur.start && effT < cur.start + trDur && cur.transition !== 'cut';
      if (inTransition) {
        var prevAct = acts[activeIdx - 1];
        var prevOptics = prevAct.optics ? mergeOptics(style, prevAct.optics) : mergeOptics(style, null);
        var mixP = ease.inOutCubic(clamp((effT - cur.start) / trDur, 0, 1));
        var blendedOptics = mergeOptics(activeOptics, null);
        Object.keys(DEFAULT_OPTICS).forEach(function (k) {
          if (k === 'tint') {
            var pt = prevOptics.tint || [1, 1, 1];
            var nt = activeOptics.tint || [1, 1, 1];
            blendedOptics.tint = [lerp(pt[0], nt[0], mixP), lerp(pt[1], nt[1], mixP), lerp(pt[2], nt[2], mixP)];
          } else if (typeof prevOptics[k] === 'number' && typeof activeOptics[k] === 'number') {
            blendedOptics[k] = lerp(prevOptics[k], activeOptics[k], mixP);
          }
        });
        return { effT: effT, activeIdx: activeIdx, cur: cur, prevAct: prevAct, trDur: trDur, inTransition: true, optics: blendedOptics };
      }
      return { effT: effT, activeIdx: activeIdx, cur: cur, prevAct: null, trDur: trDur, inTransition: false, optics: activeOptics };
    }

    function peekOpticsAt(t) {
      if (!acts.length) return style;
      return resolveActAt(t).optics;
    }

    function drawFrameRaw(t, frame, stepFps) {
      if (!acts.length) {
        compCtx.fillStyle = style.bg || '#10141c';
        compCtx.fillRect(0, 0, width, height);
        return style;
      }
      var resolved = resolveActAt(t);
      if (resolved.inTransition && resolved.prevAct) {
        renderSingleAct(prevCtx, resolved.prevAct, resolved.activeIdx - 1, resolved.effT, frame, stepFps);
        renderSingleAct(nextCtx, resolved.cur, resolved.activeIdx, resolved.effT, frame, stepFps);
        compositeTransition(compCtx, prevCanvas, nextCanvas, resolved.cur.transition, (resolved.effT - resolved.cur.start) / resolved.trDur, width, height);
      } else {
        renderSingleAct(compCtx, resolved.cur, resolved.activeIdx, resolved.effT, frame, stepFps);
      }
      return resolved.optics;
    }

    function renderAt(t, frame, stepFps) {
      var useFps = Math.max(1, Number(stepFps) || fps);
      var clampedT = clamp(Number(t) || 0, 0, duration);
      var curFrame = frame == null ? Math.round(clampedT * useFps) : Math.floor(frame);
      var frameOptics = style;
      var hasPersist = style.persist > 0.01 || acts.some(function (a) { return a.optics && a.optics.persist > 0.01; });
      var previewOptics = peekOpticsAt(clampedT);
      var curPersist = clamp(Number(previewOptics.persist) || 0, 0, 0.98);
      if (curPersist > 0.01) {
        var jumped = lastFrameIdx < 0 || curFrame !== lastFrameIdx + 1;
        if (jumped) {
          persistCtx.clearRect(0, 0, width, height);
          if (clampedT > 0) {
            for (var sub = 5; sub >= 1; sub--) {
              var subT = Math.max(0, clampedT - sub / useFps);
              var subOptics = drawFrameRaw(subT, Math.max(0, curFrame - sub), useFps) || style;
              var subPersist = clamp(Number(subOptics.persist) || 0, 0, 0.98);
              persistCtx.save();
              persistCtx.globalCompositeOperation = 'source-over';
              persistCtx.fillStyle = 'rgba(0,0,0,' + (1 - subPersist) + ')';
              persistCtx.fillRect(0, 0, width, height);
              persistCtx.globalCompositeOperation = 'lighter';
              persistCtx.globalAlpha = 0.72;
              persistCtx.drawImage(compCanvas, 0, 0);
              persistCtx.restore();
            }
          }
        }
        frameOptics = drawFrameRaw(clampedT, curFrame, useFps) || style;
        var activePersist = clamp(Number(frameOptics.persist) || 0, 0, 0.98);
        persistCtx.save();
        persistCtx.globalCompositeOperation = 'source-over';
        persistCtx.fillStyle = 'rgba(0,0,0,' + (1 - activePersist) + ')';
        persistCtx.fillRect(0, 0, width, height);
        persistCtx.globalCompositeOperation = 'lighter';
        persistCtx.globalAlpha = 0.92;
        persistCtx.drawImage(compCanvas, 0, 0);
        persistCtx.restore();
        compCtx.drawImage(persistCanvas, 0, 0);
      } else {
        frameOptics = drawFrameRaw(clampedT, curFrame, useFps) || style;
        if (hasPersist) {
          persistCtx.clearRect(0, 0, width, height);
          persistCtx.drawImage(compCanvas, 0, 0);
        }
      }
      lastFrameIdx = curFrame;

      if (postGL) {
        postGL.render(compCanvas, frameOptics, clampedT, width, height);
      } else if (fallbackCtx) {
        fallbackCtx.clearRect(0, 0, width, height);
        fallbackCtx.drawImage(compCanvas, 0, 0);
        if (frameOptics.scanline > 0.001) {
          fallbackCtx.fillStyle = 'rgba(0,0,0,' + frameOptics.scanline + ')';
          for (var y = 0; y < height; y += 3) fallbackCtx.fillRect(0, y, width, 1);
        }
      }
    }

    var stage = {
      width: width,
      height: height,
      fps: fps,
      duration: duration,
      style: styleId,
      palette: palette,
      canvas: stageCanvas,
      act: function (id, startSec, endSec, actOpts, renderFn) {
        if (typeof actOpts === 'function') {
          renderFn = actOpts;
          actOpts = {};
        }
        actOpts = actOpts || {};
        if (typeof renderFn !== 'function') {
          throw new Error('SinterCinema.act requires a render function for "' + id + '"');
        }
        acts.push({
          id: String(id || ('act-' + (acts.length + 1))),
          start: Number(startSec) || 0,
          end: Math.max((Number(startSec) || 0) + 0.05, Number(endSec) || duration),
          transition: String(actOpts.transition || (acts.length === 0 ? 'cut' : 'dissolve')),
          transitionDuration: actOpts.transitionDuration == null ? 0.45 : Number(actOpts.transitionDuration),
          optics: actOpts.optics && typeof actOpts.optics === 'object' ? mergeOptics({}, actOpts.optics) : null,
          render: renderFn,
        });
        acts.sort(function (a, b) { return a.start - b.start; });
        return stage;
      },
      optics: function (patch) {
        if (patch && typeof patch === 'object') {
          style = mergeOptics(style, patch);
          if (typeof style.bg === 'string' && style.bg.trim()) stageCanvas.style.background = style.bg;
        }
        return stage;
      },
      score: function (spec) {
        scoreSpec = spec || null;
        return stage;
      },
      renderAt: renderAt,
      pauseAutoLoop: function () {
        autoPaused = true;
        if (rafId) {
          cancelAnimationFrame(rafId);
          rafId = 0;
        }
      },
      start: function () {
        if (autoPaused || rafId) return stage;
        var t0 = performance.now();
        function tick() {
          if (autoPaused) return;
          var elapsed = ((performance.now() - t0) / 1000) % duration;
          renderAt(elapsed, Math.floor(elapsed * fps), fps);
          rafId = requestAnimationFrame(tick);
        }
        rafId = requestAnimationFrame(tick);
        return stage;
      },
      getMeta: function () {
        return {
          style: styleId,
          duration: duration,
          fps: fps,
          width: width,
          height: height,
          actCount: acts.length,
          hasAudio: Boolean(scoreSpec),
          optics: Object.assign({}, style),
        };
      },
    };

    root.__sinterStep = function (t, frame, stepFps) {
      if (!steppedOnce) {
        steppedOnce = true;
        stage.pauseAutoLoop();
        lastFrameIdx = -1;
        persistCtx.clearRect(0, 0, width, height);
      } else {
        stage.pauseAutoLoop();
      }
      renderAt(t, frame, stepFps || fps);
      return true;
    };
    root.__sinterCinemaMeta = stage.getMeta;
    root.__sinterRenderWav = function (sampleRate) {
      return renderWavBase64(scoreSpec, duration, sampleRate || 44100, seed);
    };

    if (opts.autoStart !== false && !root.__sinterStepMode) {
      Promise.resolve().then(function () {
        if (!autoPaused) {
          renderAt(0, 0, fps);
          stage.start();
        }
      });
    }
    return stage;
  }

  root.SinterCinema = {
    VERSION: '1.1.0',
    DEFAULT_OPTICS: DEFAULT_OPTICS,
    STYLES: STYLES,
    palette: paletteTools,
    euclid: euclid,
    create: create,
    rng: createRng,
    noise: createNoise,
    ease: ease,
    draw: draw,
    rgba: rgba,
    lerp: lerp,
    clamp: clamp,
    smoothstep: smoothstep,
    renderWavBase64: renderWavBase64,
  };
})(typeof window !== 'undefined' ? window : globalThis);
