#!/usr/bin/env node
import { createHash } from 'node:crypto';
import { spawn } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, appendFileSync, writeFileSync, readdirSync } from 'node:fs';
import { join, resolve } from 'node:path';
import readline from 'node:readline';
import { pathToFileURL } from 'node:url';
import { isMainModule } from '../lib/isMainModule.mjs';
export { isMainModule };
export const AUDIO_PREPRESS_DOMAINS = new Set(['strudel', 'tone', 'audio']);
let sharedArtifactGate = null;
let sharedEvaluatePrepressPhysics = null;
try {
  const gateMod = await import('../../dist/core/ArtifactGate.js');
  if (typeof gateMod.gateArtifactAsPlayableHtml === 'function') { sharedArtifactGate = gateMod.gateArtifactAsPlayableHtml; }
} catch {
  // Compiled dist optional when running standalone script outside built checkout.
}
try {
  const renderMod = await import('../../dist/render/PrepressPhysics.js');
  if (typeof renderMod.evaluatePrepressPhysics === 'function') { sharedEvaluatePrepressPhysics = renderMod.evaluatePrepressPhysics; }
} catch {
  // Compiled dist optional when running standalone script outside built checkout.
}
export const STICKER_BRIEFS = [
  { medium: 'svg', topic: 'Biomechanical moth crest with geometric wing veins, thick die-cut outer contour, crisp 4-color screenprint palette on light neutral margin', },
  { medium: 'svg', topic: 'Retro-futuristic ceramic kiln mascot radiating heat rings, bold mascot linework, sticker-ready negative space around the silhouette', },
  { medium: 'canvas2d', topic: 'Risograph-style orbital compass badge with halftone dots, layered misregistration accent, strong central emblem inside 80% safe zone', },
  { medium: 'p5', topic: 'Procedural concentric volcanic basalt mineral strata emblem drawn on a self-contained 1024x1024 HTML5 canvas using deterministic noise-modulated rings, zero external CDN scripts, centered inside 80% safe zone', },
  { medium: 'glsl', topic: 'Circular iridescent mineral geode medallion shader with stepped topographic contour bands and dark rim border centered on transparent-feel backdrop', },
  { medium: 'kinetic', topic: 'Bold typographic emblem displaying "FUSED" built from interlocking chamfered slabs and warm ember highlights, legible at 3 inches', },
  { medium: 'dataviz', topic: 'Radial generative tree-ring sunburst encoding harmonic sine waves into crisp concentric vinyl-cut arcs with clean outer whitespace', },
];
export const DEFAULT_MODEL_A = {
  id: process.env.MODEL_A_ID || 'cascade-3-30b-a3b',
  url: process.env.MODEL_A_URL || 'http://127.0.0.1:46801/v1',
  label: 'model-a',
};
export const DEFAULT_MODEL_B = {
  id: process.env.MODEL_B_ID || 'minicpm5-15b-a2.5b',
  url: process.env.MODEL_B_URL || 'http://127.0.0.1:46802/v1',
  label: 'model-b',
};
const RENDER_DAEMON_PY = `
import asyncio, json, os, sys
from pathlib import Path
from PIL import Image
from playwright.async_api import async_playwright

MAX_PAGES = max(1, int(os.environ.get("RENDER_POOL_PAGES", "4")))
EXEC_PATH = os.environ.get("CHROMIUM_EXECUTABLE_PATH") or None

INIT_SCRIPT = """
(() => {
  const ctxMeta = { types: [], webglRequested: false, webglCreated: false, webglLost: false, clampedNegativeArcs: 0, clampedNegativeRects: 0 };
  window.__s1ntrCtxMeta = ctxMeta;
  const origGetContext = HTMLCanvasElement.prototype.getContext;
  HTMLCanvasElement.prototype.getContext = function(type, attrs) {
    const t = String(type || '').toLowerCase();
    const isGl = t === 'webgl' || t === 'webgl2' || t === 'experimental-webgl';
    let nextAttrs = attrs;
    if (isGl) {
      ctxMeta.webglRequested = true;
      nextAttrs = Object.assign({}, attrs || {}, { preserveDrawingBuffer: true });
    }
    const ctx = origGetContext.call(this, type, nextAttrs);
    if (ctx) {
      if (!ctxMeta.types.includes(t)) ctxMeta.types.push(t);
      if (isGl) {
        ctxMeta.webglCreated = true;
        try {
          if (typeof ctx.isContextLost === 'function' && ctx.isContextLost()) ctxMeta.webglLost = true;
        } catch (err) { console.debug('[sinter] best-effort step failed (scripts/cloud/s1ntr-kiln-cloud-loop.mjs):', err); }
        this.addEventListener('webglcontextlost', () => { ctxMeta.webglLost = true; }, { once: true });
      }
    }
    return ctx;
  };
  if (typeof CanvasRenderingContext2D !== 'undefined' && CanvasRenderingContext2D.prototype.arc) {
    const origArc = CanvasRenderingContext2D.prototype.arc;
    CanvasRenderingContext2D.prototype.arc = function(x, y, radius, startAngle, endAngle, ccw) {
      const r = Number(radius);
      if (Number.isFinite(r) && r < 0) {
        ctxMeta.clampedNegativeArcs += 1;
        return origArc.call(this, x, y, 0, startAngle, endAngle, ccw);
      }
      return origArc.call(this, x, y, radius, startAngle, endAngle, ccw);
    };
  }
  if (typeof Element !== 'undefined' && Element.prototype.setAttribute) {
    const origSetAttr = Element.prototype.setAttribute;
    Element.prototype.setAttribute = function(name, value) {
      const tag = String(this.tagName || '').toLowerCase();
      const attr = String(name || '').toLowerCase();
      if (tag === 'rect' && (attr === 'width' || attr === 'height')) {
        const n = Number(value);
        if (Number.isFinite(n) && n < 0) {
          ctxMeta.clampedNegativeRects += 1;
          const posAttr = attr === 'width' ? 'x' : 'y';
          const cur = Number(this.getAttribute(posAttr) || '0');
          if (Number.isFinite(cur)) origSetAttr.call(this, posAttr, String(cur + n));
          return origSetAttr.call(this, name, String(Math.abs(n)));
        }
      }
      return origSetAttr.call(this, name, value);
    };
  }
  const audioTap = {
    contexts: [],
    analysers: [],
    offlineResults: [],
    audioContextCreated: false,
    connectedToDestination: false,
    offlineRendered: false,
    offlinePending: 0,
    errors: [],
  };
  window.__s1ntrAudioTap = audioTap;
  const ctxAnalyserMap = new WeakMap();

  const fftRadix2 = (re, im) => {
    const n = re.length;
    for (let i = 1, j = 0; i < n; i += 1) {
      let bit = n >> 1;
      for (; j & bit; bit >>= 1) j ^= bit;
      j ^= bit;
      if (i < j) {
        const tr = re[i]; re[i] = re[j]; re[j] = tr;
        const ti = im[i]; im[i] = im[j]; im[j] = ti;
      }
    }
    for (let len = 2; len <= n; len <<= 1) {
      const angle = (-2 * Math.PI) / len;
      const wr = Math.cos(angle);
      const wi = Math.sin(angle);
      for (let i = 0; i < n; i += len) {
        let cr = 1;
        let ci = 0;
        const half = len >> 1;
        for (let k = 0; k < half; k += 1) {
          const a = i + k;
          const b = a + half;
          const tr = re[b] * cr - im[b] * ci;
          const ti = re[b] * ci + im[b] * cr;
          re[b] = re[a] - tr;
          im[b] = im[a] - ti;
          re[a] += tr;
          im[a] += ti;
          const next = cr * wr - ci * wi;
          ci = cr * wi + ci * wr;
          cr = next;
        }
      }
    }
  };

  const summarizeAudioFrames = (rmsList, magFrames, durationSeconds, sampleFrames, created) => {
    const total = rmsList.length;
    if (total === 0) {
      return {
        silentShare: 1,
        noisiness: 0,
        spectralChange: 0,
        envelopeCv: 0,
        durationSeconds: 0,
        peakRms: 0,
        sampleFrames: 0,
        audioContextCreated: Boolean(created),
      };
    }
    let silentCount = 0;
    let peakRms = 0;
    let rmsSum = 0;
    const flatnesses = [];
    const activeMags = [];
    for (let i = 0; i < total; i += 1) {
      const rms = Number.isFinite(rmsList[i]) ? rmsList[i] : 0;
      rmsSum += rms;
      if (rms > peakRms) peakRms = rms;
      if (rms < 0.005) {
        silentCount += 1;
        continue;
      }
      const mag = magFrames[i];
      if (!mag || mag.length === 0) continue;
      activeMags.push(mag);
      let logSum = 0;
      let arithSum = 0;
      for (let b = 0; b < mag.length; b += 1) {
        const m = Math.max(mag[b], 1e-12);
        logSum += Math.log(m);
        arithSum += m;
      }
      const arithMean = arithSum / mag.length;
      if (arithMean > 0) {
        const geomMean = Math.exp(logSum / mag.length);
        const flat = Math.max(0, Math.min(1, geomMean / arithMean));
        flatnesses.push(flat);
      }
    }
    const meanRms = rmsSum / total;
    let envelopeCv = 0;
    if (meanRms > 0) {
      let sqDiff = 0;
      for (let i = 0; i < total; i += 1) {
        const d = (Number.isFinite(rmsList[i]) ? rmsList[i] : 0) - meanRms;
        sqDiff += d * d;
      }
      envelopeCv = Math.sqrt(sqDiff / total) / meanRms;
    }
    let specChangeSum = 0;
    let specChangeCount = 0;
    for (let i = 1; i < activeMags.length; i += 1) {
      const prev = activeMags[i - 1];
      const curr = activeMags[i];
      const len = Math.min(prev.length, curr.length);
      let l1 = 0;
      let norm = 0;
      for (let b = 0; b < len; b += 1) {
        l1 += Math.abs(curr[b] - prev[b]);
        norm += curr[b] + prev[b];
      }
      if (norm > 1e-12) {
        specChangeSum += l1 / norm;
        specChangeCount += 1;
      }
    }
    const round4 = (v) => Math.round((Number.isFinite(v) ? v : 0) * 10000) / 10000;
    return {
      silentShare: round4(silentCount / total),
      noisiness: round4(flatnesses.length > 0 ? flatnesses.reduce((a, b) => a + b, 0) / flatnesses.length : 0),
      spectralChange: round4(specChangeCount > 0 ? specChangeSum / specChangeCount : 0),
      envelopeCv: round4(envelopeCv),
      durationSeconds: round4(durationSeconds),
      peakRms: round4(peakRms),
      sampleFrames: Math.round(sampleFrames),
      audioContextCreated: Boolean(created),
    };
  };
  audioTap.summarizeAudioFrames = summarizeAudioFrames;

  const analyzeOfflineBuffer = (buffer) => {
    const chCount = Math.max(1, buffer.numberOfChannels || 1);
    const len = buffer.length || 0;
    const sr = buffer.sampleRate || 44100;
    if (len === 0) return null;
    const mono = new Float32Array(len);
    for (let c = 0; c < chCount; c += 1) {
      const data = buffer.getChannelData(c);
      for (let i = 0; i < len; i += 1) mono[i] += data[i] / chCount;
    }
    const win = 1024;
    const targetFrames = 68;
    const hop = len > win ? Math.max(win, Math.floor((len - win) / Math.max(1, targetFrames - 1))) : win;
    const hann = new Float64Array(win);
    for (let i = 0; i < win; i += 1) hann[i] = 0.5 - 0.5 * Math.cos((2 * Math.PI * i) / (win - 1));
    const re = new Float64Array(win);
    const im = new Float64Array(win);
    const bins = win >> 1;
    const rmsList = [];
    const magFrames = [];
    for (let start = 0; start < len && rmsList.length < 256; start += hop) {
      let sq = 0;
      for (let i = 0; i < win; i += 1) {
        const s = start + i < len && Number.isFinite(mono[start + i]) ? mono[start + i] : 0;
        sq += s * s;
        re[i] = s * hann[i];
        im[i] = 0;
      }
      rmsList.push(Math.sqrt(sq / Math.min(win, len - start)));
      fftRadix2(re, im);
      const mag = new Float32Array(bins);
      for (let k = 0; k < bins; k += 1) mag[k] = Math.hypot(re[k], im[k]);
      magFrames.push(mag);
      if (len <= win) break;
    }
    return summarizeAudioFrames(rmsList, magFrames, len / sr, len, true);
  };

  const registerAudioContext = (ctx) => {
    try {
      audioTap.audioContextCreated = true;
      if (ctx && !audioTap.contexts.includes(ctx)) audioTap.contexts.push(ctx);
    } catch (err) {
      audioTap.errors.push(String(err).slice(0, 120));
    }
  };

  const wrapAudioCtor = (name) => {
    const Orig = window[name];
    if (typeof Orig !== 'function') return;
    try {
      const Wrapped = new Proxy(Orig, {
        construct(target, args, newTarget) {
          const ctx = Reflect.construct(target, args, newTarget === Wrapped ? target : newTarget);
          registerAudioContext(ctx);
          return ctx;
        },
      });
      window[name] = Wrapped;
    } catch (err) {
      audioTap.errors.push(String(err).slice(0, 120));
    }
  };
  wrapAudioCtor('AudioContext');
  wrapAudioCtor('webkitAudioContext');

  if (typeof AudioNode !== 'undefined' && AudioNode.prototype && typeof AudioNode.prototype.connect === 'function') {
    const origConnect = AudioNode.prototype.connect;
    const origDisconnect = typeof AudioNode.prototype.disconnect === 'function' ? AudioNode.prototype.disconnect : null;
    AudioNode.prototype.connect = function(destination) {
      try {
        const ctx = this && this.context;
        const isOffline = typeof OfflineAudioContext !== 'undefined' && ctx instanceof OfflineAudioContext;
        if (!isOffline) {
          const isDest = destination && typeof destination === 'object' && (
            (ctx && destination === ctx.destination)
            || (typeof AudioDestinationNode !== 'undefined' && destination instanceof AudioDestinationNode)
          );
          if (isDest && ctx && typeof ctx.createAnalyser === 'function') {
            registerAudioContext(ctx);
            audioTap.connectedToDestination = true;
            let entry = ctxAnalyserMap.get(ctx);
            if (!entry) {
              const analyser = ctx.createAnalyser();
              analyser.fftSize = 1024;
              analyser.smoothingTimeConstant = 0;
              try {
                const sink = ctx.createGain();
                sink.gain.value = 0;
                origConnect.call(analyser, sink);
                origConnect.call(sink, ctx.destination);
              } catch (sinkErr) {
                audioTap.errors.push(String(sinkErr).slice(0, 120));
              }
              entry = { ctx, analyser, sources: new WeakSet() };
              ctxAnalyserMap.set(ctx, entry);
              audioTap.analysers.push(analyser);
            }
            if (this !== entry.analyser && !entry.sources.has(this)) {
              entry.sources.add(this);
              origConnect.call(this, entry.analyser);
            }
          }
        }
      } catch (err) {
        audioTap.errors.push(String(err).slice(0, 120));
      }
      return origConnect.apply(this, arguments);
    };
    if (origDisconnect) {
      AudioNode.prototype.disconnect = function() {
        try {
          const ctx = this && this.context;
          const isOffline = typeof OfflineAudioContext !== 'undefined' && ctx instanceof OfflineAudioContext;
          if (!isOffline && ctx) {
            const target = arguments.length > 0 ? arguments[0] : undefined;
            const disconnectAll = arguments.length === 0;
            const isDestTarget = target && typeof target === 'object' && (
              target === ctx.destination
              || (typeof AudioDestinationNode !== 'undefined' && target instanceof AudioDestinationNode)
            );
            if (disconnectAll || isDestTarget) {
              const entry = ctxAnalyserMap.get(ctx);
              if (entry && entry.sources.has(this)) {
                try { origDisconnect.call(this, entry.analyser); } catch {}
                entry.sources.delete(this);
              }
            }
          }
        } catch (err) {
          audioTap.errors.push(String(err).slice(0, 120));
        }
        return origDisconnect.apply(this, arguments);
      };
    }
  }

  if (typeof OfflineAudioContext !== 'undefined' && OfflineAudioContext.prototype && typeof OfflineAudioContext.prototype.startRendering === 'function') {
    const origStartRendering = OfflineAudioContext.prototype.startRendering;
    OfflineAudioContext.prototype.startRendering = function() {
      audioTap.audioContextCreated = true;
      audioTap.offlineRendered = true;
      const promise = origStartRendering.apply(this, arguments);
      if (promise && typeof promise.then === 'function') {
        audioTap.offlinePending += 1;
        promise.then((buffer) => {
          try {
            const summary = analyzeOfflineBuffer(buffer);
            if (summary) audioTap.offlineResults.push(summary);
          } catch (err) {
            audioTap.errors.push(String(err).slice(0, 120));
          }
        }).catch(() => {}).finally(() => {
          audioTap.offlinePending = Math.max(0, audioTap.offlinePending - 1);
        });
      }
      return promise;
    };
  }
})();
"""

def analyze_png(out_png, page_errors, console_errors, ctx_meta):
    img = Image.open(out_png).convert("RGBA")
    w, h = img.size
    px = img.load()
    # Border-perimeter median background estimate (resilient to 1 corner touching ink/gradient).
    border_samples = []
    bstep = max(4, w // 32)
    for bx in range(4, w - 4, bstep):
        border_samples.append(px[bx, 4])
        border_samples.append(px[bx, h - 5])
    for by in range(4, h - 4, bstep):
        border_samples.append(px[4, by])
        border_samples.append(px[w - 5, by])
    def _med(idx):
        vals = sorted(c[idx] for c in border_samples)
        return vals[len(vals) // 2] if vals else 245
    bg_r, bg_g, bg_b, bg_a = _med(0), _med(1), _med(2), _med(3)

    def is_ink(r, g, b, a):
        if bg_a < 20:
            return a > 40
        dist = abs(r - bg_r) + abs(g - bg_g) + abs(b - bg_b)
        return a > 25 and dist > 48

    step = 4
    total = 0
    active = 0
    border_total = 0
    border_active = 0
    margin = 24
    for y in range(0, h, step):
        for x in range(0, w, step):
            r, g, b, a = px[x, y]
            ink = is_ink(r, g, b, a)
            total += 1
            if ink:
                active += 1
            if x < margin or x >= w - margin or y < margin or y >= h - margin:
                border_total += 1
                if ink:
                    border_active += 1

    webgl_ok = None
    if isinstance(ctx_meta, dict) and ctx_meta.get("webglRequested"):
        webgl_ok = bool(ctx_meta.get("webglCreated") and not ctx_meta.get("webglLost"))

    return {
        "width": w,
        "height": h,
        "activeRatio": round(active / max(1, total), 4),
        "borderInkRatio": round(border_active / max(1, border_total), 4),
        "pageErrors": page_errors[:10],
        "consoleErrors": console_errors[:10],
        "webglOk": webgl_ok,
        "contextTypes": (ctx_meta or {}).get("types", []) if isinstance(ctx_meta, dict) else [],
        "clampedNegativeArcCount": int((ctx_meta or {}).get("clampedNegativeArcs", 0)) if isinstance(ctx_meta, dict) else 0,
        "clampedNegativeRectCount": int((ctx_meta or {}).get("clampedNegativeRects", 0)) if isinstance(ctx_meta, dict) else 0,
    }

async def main():
    sem = asyncio.Semaphore(MAX_PAGES)
    launch_kw = {
        "headless": True,
        "args": [
            "--no-sandbox",
            "--disable-setuid-sandbox",
            "--disable-dev-shm-usage",
            "--use-gl=angle",
            "--use-angle=swiftshader",
            "--enable-unsafe-swiftshader",
            "--ignore-gpu-blocklist",
            "--enable-webgl",
            "--autoplay-policy=no-user-gesture-required",
        ],
    }
    if EXEC_PATH:
        launch_kw["executable_path"] = EXEC_PATH

    async with async_playwright() as p:
        browser = await p.chromium.launch(**launch_kw)
        print(json.dumps({"ready": True, "maxPages": MAX_PAGES}), flush=True)

        async def probe_audio(page):
            fail_closed = {
                "silentShare": 1,
                "noisiness": 0,
                "spectralChange": 0,
                "envelopeCv": 0,
                "durationSeconds": 0,
                "peakRms": 0,
                "sampleFrames": 0,
                "audioContextCreated": False,
            }
            try:
                result = await page.evaluate("""async () => {
                  const tap = window.__s1ntrAudioTap;
                  if (!tap) return null;
                  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
                  const resumeContexts = async () => {
                    if (!Array.isArray(tap.contexts)) return;
                    for (const ctx of tap.contexts) {
                      try {
                        if (ctx && typeof ctx.resume === 'function' && ctx.state === 'suspended') {
                          await Promise.race([ctx.resume(), sleep(400)]);
                        }
                      } catch {}
                    }
                  };
                  const clickStartButton = () => {
                    const re = /start|play|begin|listen|run/i;
                    const buttons = Array.from(document.querySelectorAll('button'));
                    for (const btn of buttons) {
                      const style = window.getComputedStyle(btn);
                      const rect = btn.getBoundingClientRect();
                      const visible = style.display !== 'none' && style.visibility !== 'hidden' && rect.width > 0 && rect.height > 0;
                      const label = (btn.innerText || btn.textContent || btn.getAttribute('aria-label') || '').trim();
                      if (visible && re.test(label)) {
                        try { btn.click(); } catch {}
                        return true;
                      }
                    }
                    return false;
                  };
                  const waitOffline = async () => {
                    const deadline = performance.now() + 4500;
                    while (tap.offlinePending > 0 && performance.now() < deadline) {
                      await sleep(50);
                    }
                  };
                  const readAnalysersOnce = (analysers, tdBufs, fdBufs) => {
                    let maxSq = 0;
                    const maxBins = fdBufs.reduce((m, b) => Math.max(m, b.length), 0);
                    const combinedMag = new Float32Array(maxBins);
                    let frameSamples = 0;
                    for (let k = 0; k < analysers.length; k += 1) {
                      const a = analysers[k];
                      const td = tdBufs[k];
                      const fd = fdBufs[k];
                      try {
                        a.getFloatTimeDomainData(td);
                        a.getFloatFrequencyData(fd);
                        let sq = 0;
                        for (let s = 0; s < td.length; s += 1) {
                          const v = Number.isFinite(td[s]) ? td[s] : 0;
                          sq += v * v;
                        }
                        const rmsSq = sq / Math.max(1, td.length);
                        if (rmsSq > maxSq) maxSq = rmsSq;
                        frameSamples = Math.max(frameSamples, td.length);
                        for (let b = 0; b < fd.length; b += 1) {
                          const db = Number.isFinite(fd[b]) ? Math.max(-120, fd[b]) : -120;
                          const lin = Math.pow(10, db / 20);
                          if (lin > combinedMag[b]) combinedMag[b] = lin;
                        }
                      } catch {}
                    }
                    return { rms: Math.sqrt(maxSq), mag: combinedMag, frameSamples };
                  };
                  const warmupPeakRms = async (durationMs) => {
                    if (!Array.isArray(tap.analysers) || tap.analysers.length === 0) return 0;
                    const analysers = tap.analysers.slice();
                    const tdBufs = analysers.map((a) => new Float32Array(a.fftSize || 1024));
                    const fdBufs = analysers.map((a) => new Float32Array(a.frequencyBinCount || 512));
                    const end = performance.now() + durationMs;
                    let peak = 0;
                    while (true) {
                      const snap = readAnalysersOnce(analysers, tdBufs, fdBufs);
                      if (snap.rms > peak) peak = snap.rms;
                      if (peak >= 0.005 || performance.now() >= end) break;
                      await sleep(50);
                    }
                    return peak;
                  };

                  if (tap.offlinePending > 0) await waitOffline();
                  if (Array.isArray(tap.offlineResults) && tap.offlineResults.length > 0) {
                    return tap.offlineResults[tap.offlineResults.length - 1];
                  }

                  await resumeContexts();
                  const hasAnalysers = Array.isArray(tap.analysers) && tap.analysers.length > 0;
                  const peakWarmup = hasAnalysers ? await warmupPeakRms(250) : 0;
                  if ((!hasAnalysers || peakWarmup < 0.005) && !tap.offlineRendered) {
                    if (clickStartButton()) {
                      await sleep(250);
                      await resumeContexts();
                    }
                  }

                  if (tap.offlinePending > 0) await waitOffline();
                  if (Array.isArray(tap.offlineResults) && tap.offlineResults.length > 0) {
                    return tap.offlineResults[tap.offlineResults.length - 1];
                  }

                  if (Array.isArray(tap.analysers) && tap.analysers.length > 0) {
                    const sampleCount = 68;
                    const intervalMs = 60;
                    const analysers = tap.analysers.slice();
                    const tdBufs = analysers.map((a) => new Float32Array(a.fftSize || 1024));
                    const fdBufs = analysers.map((a) => new Float32Array(a.frequencyBinCount || 512));
                    const rmsList = [];
                    const magFrames = [];
                    let fallbackSamples = 0;
                    const t0 = performance.now();
                    for (let i = 0; i < sampleCount; i += 1) {
                      const snap = readAnalysersOnce(analysers, tdBufs, fdBufs);
                      fallbackSamples += snap.frameSamples;
                      rmsList.push(snap.rms);
                      magFrames.push(snap.mag);
                      if (i + 1 < sampleCount) await sleep(intervalMs);
                    }
                    const elapsedS = Math.max(0, (performance.now() - t0) / 1000);
                    const liveCtx = Array.isArray(tap.contexts) ? tap.contexts.find((c) => c && Number.isFinite(c.sampleRate) && c.sampleRate > 0) : null;
                    const sampleFrames = liveCtx ? Math.round(elapsedS * liveCtx.sampleRate) : fallbackSamples;
                    return tap.summarizeAudioFrames(rmsList, magFrames, elapsedS, sampleFrames, tap.audioContextCreated);
                  }
                  return null;
                }""")
                if isinstance(result, dict):
                    return result
                return fail_closed
            except Exception:
                return fail_closed

        async def handle(req):
            req_id = req.get("id")
            if req.get("cmd") == "close":
                return False
            async with sem:
                page = None
                page_errors = []
                console_errors = []
                try:
                    html_path, out_png, out_json = req["htmlPath"], req["pngPath"], req["jsonPath"]
                    is_audio = bool(req.get("isAudio"))
                    page = await browser.new_page(viewport={"width": 1024, "height": 1024}, device_scale_factor=1)
                    async def _block_external(route):
                        url = route.request.url.lower()
                        if url.startswith("file://") or url.startswith("data:") or url.startswith("blob:"):
                            await route.continue_()
                        else:
                            await route.abort("blockedbyclient")
                    await page.route("**/*", _block_external)
                    await page.add_init_script(INIT_SCRIPT)
                    page.on("pageerror", lambda err: page_errors.append(str(err)[:300]))
                    page.on("console", lambda msg: console_errors.append(msg.text[:300]) if msg.type == "error" else None)
                    await page.goto(Path(html_path).resolve().as_uri(), wait_until="load", timeout=20000)
                    await page.wait_for_timeout(900)
                    audio_stats = await probe_audio(page) if is_audio else None
                    ctx_meta = await page.evaluate("() => window.__s1ntrCtxMeta || {}")
                    await page.screenshot(path=out_png, full_page=False, timeout=20000)
                    stats = analyze_png(out_png, page_errors, console_errors, ctx_meta)
                    if is_audio:
                        stats["audio"] = audio_stats
                    Path(out_json).write_text(json.dumps(stats, indent=2), encoding="utf-8")
                    print(json.dumps({"id": req_id, "ok": True, "stats": stats}), flush=True)
                except Exception as exc:
                    print(json.dumps({"id": req_id, "ok": False, "error": str(exc)[:400]}), flush=True)
                finally:
                    if page is not None:
                        try:
                            await page.close()
                        except Exception:
                            pass
            return True

        loop = asyncio.get_running_loop()
        tasks = set()
        closing = False
        while not closing:
            line = await loop.run_in_executor(None, sys.stdin.readline)
            if not line:
                break
            line = line.strip()
            if not line:
                continue
            try:
                req = json.loads(line)
            except Exception:
                continue
            if req.get("cmd") == "close":
                closing = True
                break
            t = asyncio.create_task(handle(req))
            tasks.add(t)
            t.add_done_callback(tasks.discard)
        if tasks:
            await asyncio.gather(*tasks, return_exceptions=True)
        await browser.close()

asyncio.run(main())
`;
export function computeOptimalConcurrency(slotsA = 1, slotsB = 1) {
  const a = Number.isFinite(Number(slotsA)) && Number(slotsA) >= 1 ? Math.floor(Number(slotsA)) : 1;
  const b = Number.isFinite(Number(slotsB)) && Number(slotsB) >= 1 ? Math.floor(Number(slotsB)) : 1;
  return Math.max(2, Math.min(12, 2 * (a + b)));
}
export async function runBoundedPool(items, concurrency, workerFn) {
  const list = Array.isArray(items) ? items : [];
  const width = Math.max(1, Math.min(Math.floor(Number(concurrency) || 1), Math.max(1, list.length)));
  const results = new Array(list.length);
  let nextIdx = 0;
  async function worker() {
    while (true) {
      const idx = nextIdx;
      nextIdx += 1;
      if (idx >= list.length) return;
      results[idx] = await workerFn(list[idx], idx);
    }
  }
  const workers = Array.from({ length: width }, () => worker());
  await Promise.all(workers);
  return results;
}
export function stripThinkBlocks(text) {
  if (typeof text !== 'string') return '';
  return text
    .replace(/<think>[\s\S]*?<\/think>/gi, '')
    .replace(/<reasoning>[\s\S]*?<\/reasoning>/gi, '')
    .replace(/<think>[\s\S]*$/gi, '')
    .trim();
}
export function wrapSvgAsHtml(svgMarkup, title = 'S1NTR Sticker') {
  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8" />
<meta name="viewport" content="width=1024, initial-scale=1" />
<title>${title.replace(/[<>&"]/g, '')}</title>
<style>
  html, body {
    margin: 0;
    padding: 0;
    width: 1024px;
    height: 1024px;
    overflow: hidden;
    background: #f6f4ee;
    display: flex;
    align-items: center;
    justify-content: center;
  }
  svg {
    width: 860px;
    height: 860px;
    max-width: 90vw;
    max-height: 90vh;
    display: block;
  }
</style>
</head>
<body>
${svgMarkup}
</body>
</html>
`;
}
export function checkHtmlStructuralCompleteness(html) {
  const src = String(html ?? '');
  const len = src.length;
  let i = 0;
  let svgDepth = 0;
  let rawTag = null;
  let canStartRegex = true;

  const REGEX_PREFIX_KEYWORDS = new Set([
    'return', 'case', 'throw', 'typeof', 'void', 'delete', 'in', 'instanceof', 'new', 'yield', 'await', 'of', 'do', 'else',
  ]);
  const isTagBoundary = (ch) => !ch || /[\s/>]/.test(ch);

  const readOpenTagEnd = (startIdx) => {
    let j = startIdx;
    let quote = null;
    while (j < len) {
      const ch = src[j];
      if (quote) {
        if (ch === quote) quote = null;
      } else if (ch === '"' || ch === "'") {
        quote = ch;
      } else if (ch === '>') {
        return j;
      }
      j += 1;
    }
    return -1;
  };

  while (i < len) {
    if (rawTag === 'script') {
      const ch = src[i];
      if (ch === '<' && src[i + 1] === '/') {
        const slice = src.slice(i + 2, i + 8).toLowerCase();
        if (slice === 'script' && isTagBoundary(src[i + 8])) {
          const end = src.indexOf('>', i + 8);
          i = end === -1 ? len : end + 1;
          rawTag = null;
          canStartRegex = true;
          continue;
        }
      }
      if (/\s/.test(ch)) {
        i += 1;
        continue;
      }
      if (ch === '/' && src[i + 1] === '/') {
        const nl = src.indexOf('\n', i + 2);
        i = nl === -1 ? len : nl + 1;
        continue;
      }
      if (ch === '/' && src[i + 1] === '*') {
        const close = src.indexOf('*/', i + 2);
        i = close === -1 ? len : close + 2;
        continue;
      }
      if (ch === '"' || ch === "'" || ch === '`') {
        const q = ch;
        i += 1;
        while (i < len) {
          if (src[i] === '\\') { i += 2; continue; }
          if (src[i] === q) { i += 1; break; }
          i += 1;
        }
        canStartRegex = false;
        continue;
      }
      if (ch === '/') {
        if (canStartRegex) {
          i += 1;
          let inCharClass = false;
          while (i < len) {
            const rc = src[i];
            if (rc === '\\') { i += 2; continue; }
            if (rc === '[') { inCharClass = true; i += 1; continue; }
            if (rc === ']') { inCharClass = false; i += 1; continue; }
            if (rc === '\n' || rc === '\r') break;
            if (rc === '/' && !inCharClass) {
              i += 1;
              while (i < len && /[a-z]/i.test(src[i])) i += 1;
              break;
            }
            i += 1;
          }
          canStartRegex = false;
        } else {
          canStartRegex = true;
          i += 1;
        }
        continue;
      }
      if (/[A-Za-z_$]/.test(ch)) {
        const start = i;
        i += 1;
        while (i < len && /[A-Za-z0-9_$]/.test(src[i])) i += 1;
        canStartRegex = REGEX_PREFIX_KEYWORDS.has(src.slice(start, i));
        continue;
      }
      if (/[0-9]/.test(ch)) {
        i += 1;
        while (i < len && /[0-9a-fA-FxXoObBn._]/.test(src[i])) i += 1;
        canStartRegex = false;
        continue;
      }
      if (ch === ')' || ch === ']') {
        canStartRegex = false;
        i += 1;
        continue;
      }
      if ('([{},;:?=+-*%&|^!~<>'.includes(ch)) {
        canStartRegex = true;
        i += 1;
        continue;
      }
      i += 1;
      continue;
    }
    if (rawTag === 'style') {
      const ch = src[i];
      if (ch === '/' && src[i + 1] === '*') {
        const close = src.indexOf('*/', i + 2);
        i = close === -1 ? len : close + 2;
        continue;
      }
      if (ch === '"' || ch === "'") {
        const q = ch;
        i += 1;
        while (i < len) {
          if (src[i] === '\\') { i += 2; continue; }
          if (src[i] === q) { i += 1; break; }
          i += 1;
        }
        continue;
      }
      if (ch === '<' && src[i + 1] === '/') {
        const slice = src.slice(i + 2, i + 7).toLowerCase();
        if (slice === 'style' && isTagBoundary(src[i + 7])) {
          const end = src.indexOf('>', i + 7);
          i = end === -1 ? len : end + 1;
          rawTag = null;
          continue;
        }
      }
      i += 1;
      continue;
    }
    if (src[i] === '<') {
      if (src.startsWith('<!--', i)) {
        if (src[i + 4] === '>') { i += 5; continue; }
        if (src[i + 4] === '-' && src[i + 5] === '>') { i += 6; continue; }
        const close = src.indexOf('-->', i + 4);
        i = close === -1 ? len : close + 3;
        continue;
      }
      if (src[i + 1] === '/') {
        const rest = src.slice(i + 2, i + 6).toLowerCase();
        if (rest.startsWith('svg') && isTagBoundary(src[i + 5])) {
          const end = src.indexOf('>', i + 5);
          if (svgDepth > 0) svgDepth -= 1;
          i = end === -1 ? len : end + 1;
          continue;
        }
      } else {
        const ahead = src.slice(i + 1, i + 8).toLowerCase();
        if (ahead.startsWith('script') && isTagBoundary(src[i + 7])) {
          const end = readOpenTagEnd(i + 7);
          if (end === -1) return { ok: false, truncated: true, unclosed: ['script'], errors: ['output_truncated: unclosed <script>'] };
          rawTag = 'script';
          canStartRegex = true;
          i = end + 1;
          continue;
        }
        if (ahead.startsWith('style') && isTagBoundary(src[i + 6])) {
          const end = readOpenTagEnd(i + 6);
          if (end === -1) return { ok: false, truncated: true, unclosed: ['style'], errors: ['output_truncated: unclosed <style>'] };
          rawTag = 'style';
          i = end + 1;
          continue;
        }
        if (ahead.startsWith('svg') && isTagBoundary(src[i + 4])) {
          const end = readOpenTagEnd(i + 4);
          if (end === -1) return { ok: false, truncated: true, unclosed: ['svg'], errors: ['output_truncated: unclosed <svg>'] };
          const selfClosing = src.slice(i, end).trimEnd().endsWith('/');
          if (!selfClosing) svgDepth += 1;
          i = end + 1;
          continue;
        }
      }
    }
    i += 1;
  }

  const unclosed = [];
  if (rawTag === 'script') unclosed.push('script');
  if (rawTag === 'style') unclosed.push('style');
  if (svgDepth > 0) unclosed.push('svg');
  if (unclosed.length > 0) {
    return {
      ok: false,
      truncated: true,
      unclosed,
      errors: unclosed.map((tag) => `output_truncated: unclosed <${tag}>`),
    };
  }
  return { ok: true, truncated: false, unclosed: [], errors: [] };
}
export function classifyTruncationReason(res) {
  if (!res || res.finishReason !== 'length') return null;
  const hasContent = String(res.text ?? '').trim().length > 0;
  if (!hasContent && res.reasoningText) return 'wire_protocol_budget:thinking_starvation';
  return 'wire_protocol_budget:output_truncated';
}
export function extractArtifactCode(raw, medium = 'svg') {
  const cleaned = stripThinkBlocks(raw);
  const lineFenceCount = (cleaned.match(/^[ \t]*```/gm) || []).length;
  if (lineFenceCount % 2 === 1) {
    return { html: '', kind: 'none', valid: false, truncated: true, errors: ['output_truncated: unclosed code fence'] };
  }
  const svgStartIdx = cleaned.search(/<svg[\s>]/i);
  const svgEndIdx = cleaned.toLowerCase().lastIndexOf('</svg>');
  const htmlStartMatch = cleaned.match(/^[ \t]*(?:<!doctype\s+html\b|<html[\s>])/im);
  const rawHtmlStart = htmlStartMatch ? htmlStartMatch.index : -1;
  const htmlInsideCompleteSvg = rawHtmlStart >= 0 && svgStartIdx >= 0 && svgEndIdx > svgStartIdx && rawHtmlStart > svgStartIdx && rawHtmlStart < svgEndIdx;
  const htmlStart = htmlInsideCompleteSvg ? -1 : rawHtmlStart;
  if (htmlStart >= 0) {
    const htmlEndEarly = cleaned.toLowerCase().lastIndexOf('</html>');
    const sliceEarly = cleaned.slice(htmlStart);
    const isSvgNsClosed = /<html\b[^>]*\bxmlns\s*=\s*["']http:\/\/www\.w3\.org\/2000\/svg["']/i.test(sliceEarly)
      && /<\/svg>/i.test(sliceEarly);
    if (!(htmlEndEarly > htmlStart) && !isSvgNsClosed) {
      return { html: '', kind: 'none', valid: false, truncated: true, errors: ['output_truncated: missing closing </html>'] };
    }
  }
  const verifyStructure = (res) => {
    if (res && res.valid !== false && res.html) {
      const check = checkHtmlStructuralCompleteness(res.html);
      if (!check.ok) {
        return { html: '', kind: 'none', valid: false, truncated: true, errors: check.errors };
      }
    }
    return res;
  };
  let gateFailure = null;
  if (sharedArtifactGate) {
    const gated = sharedArtifactGate(raw, medium, { allowRepair: true });
    if (gated.valid && gated.html && gated.kind !== 'none') { return verifyStructure({ html: gated.html, kind: gated.kind === 'svg' ? 'svg-wrapped' : 'html', valid: true, errors: [] }); }
    if (!gated.valid && Array.isArray(gated.errors) && gated.errors.some((e) => /Security:|unsafe content/i.test(e))) { return { html: '', kind: 'none', valid: false, errors: gated.errors }; }
    gateFailure = gated;
  }
  const finish = (res) => {
    const checked = verifyStructure(res);
    if (checked && checked.truncated) return checked;
    return gateFailure ? { ...checked, valid: false, errors: gateFailure.errors || ['artifact_gate_invalid'] } : { ...checked, valid: true, errors: [] };
  };
  const fencedHtml = cleaned.match(/```(?:html|htm)\s*([\s\S]*?)```/i);
  if (fencedHtml && /<(?:!doctype|html|svg|canvas|div|body)/i.test(fencedHtml[1])) {
    const body = fencedHtml[1].trim();
    if (/^\s*<svg[\s>]/i.test(body)) { return finish({ html: wrapSvgAsHtml(body), kind: 'svg-wrapped' }); }
    return finish({ html: body, kind: 'html' });
  }
  const fencedSvg = cleaned.match(/```(?:svg|xml)\s*([\s\S]*?)```/i);
  if (fencedSvg && /<svg[\s>]/i.test(fencedSvg[1])) { return finish({ html: wrapSvgAsHtml(fencedSvg[1].trim()), kind: 'svg-wrapped' }); }
  if (htmlStart >= 0) {
    const htmlEnd = cleaned.toLowerCase().lastIndexOf('</html>');
    const rawSlice = cleaned.slice(htmlStart);
    const isSvgNs = /<html\b[^>]*\bxmlns\s*=\s*["']http:\/\/www\.w3\.org\/2000\/svg["']/i.test(rawSlice);
    let slice = (htmlEnd > htmlStart ? cleaned.slice(htmlStart, htmlEnd + 7) : rawSlice).trim();
    if (isSvgNs) {
      const fixed = slice.replace(
        /<html\b([^>]*\bxmlns\s*=\s*["']http:\/\/www\.w3\.org\/2000\/svg["'][^>]*)>([\s\S]*?)<\/(?:svg|html)>/i,
        '<svg$1>$2</svg>',
      );
      return finish({ html: wrapSvgAsHtml(fixed), kind: 'svg-wrapped' });
    }
    return finish({ html: slice, kind: 'html' });
  }
  const svgMatch = cleaned.match(/<svg[\s\S]*?<\/svg>/i);
  if (svgMatch) { return finish({ html: wrapSvgAsHtml(svgMatch[0].trim()), kind: 'svg-wrapped' }); }
  const fencedAny = cleaned.match(/```(?:\w*)\s*([\s\S]*?)```/);
  if (fencedAny && /<(?:svg|canvas|script|style)/i.test(fencedAny[1])) {
    const inner = fencedAny[1].trim();
    if (medium === 'svg' && /<svg[\s>]/i.test(inner)) { return finish({ html: wrapSvgAsHtml(inner), kind: 'svg-wrapped' }); }
    return finish({ html: inner, kind: 'html' });
  }
  return finish({ html: '', kind: 'none' });
}
export function selectTurnSeats(turn, modelA = DEFAULT_MODEL_A, modelB = DEFAULT_MODEL_B) {
  if (!modelA?.id || !modelB?.id || modelA.id === modelB.id) { throw new Error('Cross-family loop requires two distinct model IDs'); }
  const odd = Number(turn) % 2 === 1;
  return odd ? { generator: modelA, judge: modelB } : { generator: modelB, judge: modelA };
}
function deterministicBit(turn, salt = 0) {
  const h = createHash('sha256').update(`s1ntr-blind:${turn}:${salt}`).digest();
  return (h[0] & 1) === 1;
}
export function makeBlindPair(candidateA, candidateB, turn, salt = 0) {
  const swap = deterministicBit(turn, salt);
  if (swap) { return { order: { X: 'r2', Y: 'r1' }, candidateX: candidateB, candidateY: candidateA, }; }
  return { order: { X: 'r1', Y: 'r2' }, candidateX: candidateA, candidateY: candidateB, };
}
export function resolveBlindWinner(choice, order) {
  const norm = String(choice || '').trim().toUpperCase();
  if (norm === 'X') return order.X;
  if (norm === 'Y') return order.Y;
  return 'tie';
}
export function evaluatePrepressPhysics(stats, medium = null) {
  if (sharedEvaluatePrepressPhysics) { return sharedEvaluatePrepressPhysics(stats, medium); }
  const reasons = [];
  if (!stats || typeof stats !== 'object') { return { ok: false, reasons: ['missing_render_stats'] }; }
  if (!Number.isFinite(stats.width) || !Number.isFinite(stats.height) || stats.width < 512 || stats.height < 512) { reasons.push('invalid_dimensions'); }
  const pageErrors = Array.isArray(stats.pageErrors) ? stats.pageErrors : [];
  if (pageErrors.length > 0) {
    reasons.push(`page_errors:${pageErrors.length}`);
  }
  const consoleErrors = Array.isArray(stats.consoleErrors) ? stats.consoleErrors : [];
  if (consoleErrors.length > 0) {
    reasons.push(`console_errors:${consoleErrors.length}`);
  }
  if (stats.clampedNegativeArcCount !== undefined && (!Number.isFinite(stats.clampedNegativeArcCount) || stats.clampedNegativeArcCount !== 0)) {
    reasons.push(`negative_arc_radius:${stats.clampedNegativeArcCount}`);
  }
  if (stats.clampedNegativeRectCount !== undefined && (!Number.isFinite(stats.clampedNegativeRectCount) || stats.clampedNegativeRectCount !== 0)) {
    reasons.push(`negative_rect_dimension:${stats.clampedNegativeRectCount}`);
  }
  if (stats.webglOk === false || (medium === 'glsl' && stats.webglOk !== true)) { reasons.push('webgl_context_failed'); }
  const normMedium = typeof medium === 'string' ? medium.trim().toLowerCase() : '';
  if (!AUDIO_PREPRESS_DOMAINS.has(normMedium)) {
    if (!Number.isFinite(stats.activeRatio) || stats.activeRatio < 0.03) {
      reasons.push(`blank_or_sparse:${stats.activeRatio}`);
    } else if (stats.activeRatio > 0.92) {
      reasons.push(`overfilled_canvas:${stats.activeRatio}`);
    }
    if (!Number.isFinite(stats.borderInkRatio) || stats.borderInkRatio > 0.35) {
      reasons.push(`bleed_margin_violation:${stats.borderInkRatio}`);
    }
  }
  return { ok: reasons.length === 0, reasons };
}
function clampScore(v, fallback = 0) {
  const n = Number(v);
  if (!Number.isFinite(n)) return fallback;
  return Math.max(0, Math.min(10, Math.round(n * 10) / 10));
}
export function computeComposite(axes) {
  const darn = (axes.D + axes.A + axes.R + axes.N) / 4;
  const kiln = (axes.S + axes.C + axes.V + axes.B) / 4;
  return Math.round((darn * 0.55 + kiln * 0.45) * 100) / 100;
}
export function extractBalancedJson(raw) {
  const cleaned = stripThinkBlocks(raw);
  const fence = cleaned.match(/```(?:json|jsonc|json5)?\s*([\s\S]*?)```/i);
  const text = (fence ? fence[1] : cleaned).trim();
  const start = text.indexOf('{');
  if (start === -1) return null;
  let depth = 0;
  let inStr = false;
  for (let i = start; i < text.length; i += 1) {
    const ch = text[i];
    if (inStr) {
      if (ch === '\\') i += 1;
      else if (ch === '"') inStr = false;
    } else if (ch === '"') { inStr = true; } else if (ch === '{') { depth += 1; } else if (ch === '}') {
      depth -= 1;
      if (depth === 0) return text.slice(start, i + 1);
    }
  }
  return text.slice(start);
}
export function parseJudgeJson(raw) {
  const jsonText = extractBalancedJson(raw);
  if (!jsonText) return null;
  let obj;
  try {
    obj = JSON.parse(jsonText);
  } catch { return null; }
  if (!obj || typeof obj !== 'object') return null;
  let axesCoerced = false;
  const darnRaw = obj.DARN ?? obj.darn;
  const kilnRaw = obj.KILN ?? obj.kiln;
  const darn = typeof darnRaw === 'number'
    ? (axesCoerced = true, { D: darnRaw, A: darnRaw, R: darnRaw, N: darnRaw })
    : (darnRaw && typeof darnRaw === 'object' ? darnRaw : obj);
  const kiln = typeof kilnRaw === 'number'
    ? (axesCoerced = true, { S: kilnRaw, C: kilnRaw, V: kilnRaw, B: kilnRaw })
    : (kilnRaw && typeof kilnRaw === 'object' ? kilnRaw : obj);
  const axes = {
    D: clampScore(darn.D, NaN),
    A: clampScore(darn.A, NaN),
    R: clampScore(darn.R, NaN),
    N: clampScore(darn.N, NaN),
    S: clampScore(kiln.S, NaN),
    C: clampScore(kiln.C, NaN),
    V: clampScore(kiln.V, NaN),
    B: clampScore(kiln.B, NaN),
  };
  if (Object.values(axes).some((v) => !Number.isFinite(v))) return null;
  const directivesRaw = Array.isArray(obj.directives) ? obj.directives : [];
  const directives = directivesRaw .map((d) => String(d).trim().slice(0, 260)) .filter(Boolean) .slice(0, 2);
  if (directives.length === 0) {
    directives.push('Strengthen central silhouette clarity and outer die-cut contour contrast.');
    directives.push('Improve color balance and negative space margin for 3-inch sticker legibility.');
  }
  return {
    axes,
    axesCoerced,
    composite: computeComposite(axes),
    directives,
    winner: typeof obj.winner === 'string' ? obj.winner.trim().toUpperCase() : undefined,
    rationale: String(obj.rationale || '').trim().slice(0, 400),
  };
}
function hashSeedPick(seeds, turn, k) {
  if (!Array.isArray(seeds) || seeds.length === 0 || k <= 0) return [];
  const pool = [...seeds];
  const picks = [];
  let state = (Math.imul(turn, 2654435761) ^ 0x9e3779b9) >>> 0;
  while (pool.length > 0 && picks.length < k) {
    state = (Math.imul(state ^ (state >>> 16), 0x45d9f3b) >>> 0);
    const idx = state % pool.length;
    picks.push(pool.splice(idx, 1)[0]);
  }
  return picks;
}
export async function loadCompostMemory(projectRoot) {
  const distPath = join(projectRoot, 'dist', 'atelier', 'CompostPromptMemory.js');
  if (existsSync(distPath)) {
    try {
      const mod = await import(pathToFileURL(distPath).href);
      if (typeof mod.readSeeds === 'function' && typeof mod.injectSeedMotifs === 'function') {
        const seeds = mod.readSeeds(projectRoot);
        if (seeds.length > 0) return { seeds, injectSeedMotifs: mod.injectSeedMotifs, source: 'dist' };
      }
    } catch {
      // Fall through to direct JSON read.
    }
  }
  const seedFile = join(projectRoot, '.sinter', 'compost', 'seeds', 'seeds.json');
  if (!existsSync(seedFile)) return { seeds: [], injectSeedMotifs: null, source: 'none' };
  const parsed = JSON.parse(readFileSync(seedFile, 'utf8'));
  const seeds = Array.isArray(parsed) ? parsed.filter((x) => x && typeof x.id === 'string' && typeof x.content === 'string') : [];
  return { seeds, injectSeedMotifs: null, source: 'json-fallback' };
}
export function buildSeededPrompt(baseBrief, seeds, turn, arm, k = 2, injectFn = null, projectRoot = null) {
  if (arm === 'control' || !seeds || seeds.length === 0) { return { prompt: baseBrief, seedIds: [], arm: 'control' }; }
  const picks = hashSeedPick(seeds, turn, k);
  const seedIds = picks.map((s) => s.id);
  if (typeof injectFn === 'function' && projectRoot) {
    const out = injectFn(baseBrief, projectRoot, turn, k);
    const matchedIds = [...out.matchAll(/\[seed:([^\]]+)\]/g)].map((m) => m[1]);
    return { prompt: out, seedIds: matchedIds.length > 0 ? matchedIds : seedIds, arm: 'seeded', };
  }
  const motifs = picks.map((s) => `[seed:${s.id}] ${String(s.content).slice(0, 420).trim()}`);
  return {
    prompt: `${baseBrief}\n\n---\nCreative seed motifs from compost:\n${motifs.join('\n')}`,
    seedIds,
    arm: 'seeded',
  };
}
export function updateSeedAttribution(ledger, seedIds, score, controlMean) {
  const next = ledger && typeof ledger === 'object' ? { ...ledger } : { seeds: {}, arms: { seeded: [], control: [] } };
  if (!next.seeds || typeof next.seeds !== 'object') next.seeds = {};
  if (!next.arms || typeof next.arms !== 'object') next.arms = { seeded: [], control: [] };
  if (!Array.isArray(next.arms.seeded)) next.arms.seeded = [];
  if (!Array.isArray(next.arms.control)) next.arms.control = [];
  if (!seedIds || seedIds.length === 0) { next.arms.control.push(score); } else {
    next.arms.seeded.push(score);
    const delta = Number.isFinite(controlMean) ? Math.round((score - controlMean) * 100) / 100 : null;
    for (const id of seedIds) {
      const prev = next.seeds[id] || { uses: 0, sumScore: 0, meanScore: 0, meanDeltaVsControl: 0, deltaSamples: 0 };
      prev.uses += 1;
      prev.sumScore = Math.round((prev.sumScore + score) * 100) / 100;
      prev.meanScore = Math.round((prev.sumScore / prev.uses) * 100) / 100;
      if (delta !== null) {
        prev.deltaSamples += 1;
        prev.meanDeltaVsControl = Math.round(((prev.meanDeltaVsControl * (prev.deltaSamples - 1) + delta) / prev.deltaSamples) * 100) / 100;
      }
      next.seeds[id] = prev;
    }
  }
  return next;
}
function originOf(v1Url) {
  return String(v1Url).replace(/\/v1\/?$/, '').replace(/\/+$/, '');
}
async function probeServerSlots(model) {
  try {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 5000);
    const res = await fetch(`${originOf(model.url)}/props`, { signal: controller.signal });
    clearTimeout(timer);
    if (!res.ok) return 1;
    const data = await res.json();
    const n = Number(data?.total_slots);
    return Number.isFinite(n) && n >= 1 ? Math.floor(n) : 1;
  } catch { return 1; }
}
async function pollSlotsOnce(model) {
  try {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 2500);
    const res = await fetch(`${originOf(model.url)}/slots`, { signal: controller.signal });
    clearTimeout(timer);
    if (!res.ok) return null;
    const slots = await res.json();
    if (!Array.isArray(slots) || slots.length === 0) return null;
    const busy = slots.filter((s) => Boolean(s?.is_processing)).length;
    return { busy, total: slots.length };
  } catch { return null; }
}
export async function createRenderPool(pythonBin, pageConcurrency = 4) {
  const child = spawn(pythonBin, ['-u', '-c', RENDER_DAEMON_PY], { detached: process.platform !== 'win32', stdio: ['pipe', 'pipe', 'pipe'], env: { ...process.env, RENDER_POOL_PAGES: String(pageConcurrency) }, });
  const rl = readline.createInterface({ input: child.stdout });
  const pending = new Map();
  let seq = 0;
  let stderrTail = '';
  let closed = false;
  child.stderr.on('data', (chunk) => { stderrTail = (stderrTail + chunk.toString('utf8')).slice(-1200); });
  const readyPromise = new Promise((res, rej) => {
    const timer = setTimeout(() => rej(new Error(`Render pool startup timeout: ${stderrTail}`)), 45000);
    rl.once('line', (line) => {
      clearTimeout(timer);
      try {
        const msg = JSON.parse(line);
        if (msg?.ready) res(msg);
        else rej(new Error(`Render pool invalid ready line: ${line}`));
      } catch (err) {
        rej(new Error(`Render pool parse error: ${line} (${err.message})`));
      }
    });
    child.once('exit', (code) => {
      clearTimeout(timer);
      rej(new Error(`Render pool exited early rc=${code}: ${stderrTail}`));
    });
  });
  await readyPromise;
  rl.on('line', (line) => {
    if (!line.trim()) return;
    let msg;
    try {
      msg = JSON.parse(line);
    } catch { return; }
    const waiter = pending.get(msg.id);
    if (!waiter) return;
    pending.delete(msg.id);
    if (msg.ok) waiter.resolve(msg.stats);
    else waiter.reject(new Error(msg.error || 'render failed'));
  });
  child.once('exit', (code) => {
    closed = true;
    for (const [, waiter] of pending) {
      waiter.reject(new Error(`Render pool exited rc=${code}: ${stderrTail}`));
    }
    pending.clear();
  });
  return {
    render(htmlPath, pngPath, jsonPath, opts = {}) {
      if (closed) return Promise.reject(new Error('Render pool is closed'));
      seq += 1;
      const id = seq;
      const isAudio = Boolean(opts?.isAudio);
      return new Promise((res, rej) => {
        const timer = setTimeout(() => {
          pending.delete(id);
          rej(new Error(`Render timeout for ${pngPath}`));
        }, 75000);
        pending.set(id, { resolve: (val) => { clearTimeout(timer); res(val); }, reject: (err) => { clearTimeout(timer); rej(err); }, });
        child.stdin.write(`${JSON.stringify({ id, htmlPath, pngPath, jsonPath, isAudio })}\n`);
      });
    },
    async close() {
      if (closed) return;
      closed = true;
      try {
        child.stdin.write(`${JSON.stringify({ cmd: 'close' })}\n`);
        child.stdin.end();
      } catch {
        // ignore pipe write errors during shutdown
      }
      await new Promise((res) => {
        const killGroup = (sig) => {
          if (typeof child.pid === 'number' && child.pid > 0 && process.platform !== 'win32') {
            try { process.kill(-child.pid, sig); return; } catch { /* fall back */ }
          }
          try { child.kill(sig); } catch { /* ignore */ }
        };
        const t = setTimeout(() => { killGroup('SIGTERM'); const tKill = setTimeout(() => { killGroup('SIGKILL'); res(); }, 2000); tKill.unref?.(); }, 5000);
        child.once('exit', () => { clearTimeout(t); res(); });
      });
      rl.close();
    },
  };
}
async function chatCompletion(model, systemPrompt, userPrompt, telemetry, opts = {}) {
  const url = `${model.url.replace(/\/+$/, '')}/chat/completions`;
  const maxTokens = opts.maxTokens ?? 8192;
  const temperature = opts.temperature ?? 0.65;
  const timeoutMs = opts.timeoutMs ?? 420000;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  const t0 = Date.now();
  try {
    const res = await fetch(url, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        model: model.id,
        messages: [{ role: 'system', content: systemPrompt }, { role: 'user', content: userPrompt },],
        temperature,
        max_tokens: maxTokens,
        min_p: opts.minP ?? 0.05,
        repeat_penalty: opts.repeatPenalty ?? 1.05,
        ...(opts.jsonMode ? { response_format: { type: 'json_object' } } : {}),
        ...(opts.enableThinking ? { chat_template_kwargs: { enable_thinking: true } } : {}),
        ...(opts.disableThinking ? { chat_template_kwargs: { enable_thinking: false } } : {}),
        ...(opts.reasoningBudget !== undefined ? { thinking_budget_tokens: opts.reasoningBudget } : {}),
        stream: false,
      }),
      signal: controller.signal,
    });
    if (!res.ok) {
      const body = await res.text().catch(() => '');
      throw new Error(`HTTP ${res.status} from ${model.id}: ${body.slice(0, 240)}`);
    }
    const data = await res.json();
    const choice = data?.choices?.[0];
    const content = choice?.message?.content ?? '';
    const reasoningContent = choice?.message?.reasoning_content ?? '';
    const usage = data?.usage || {};
    const promptTokens = Number(usage.prompt_tokens || 0);
    const completionTokens = Number(usage.completion_tokens || 0);
    if (telemetry) {
      telemetry.requests += 1;
      telemetry.promptTokens += promptTokens;
      telemetry.completionTokens += completionTokens;
      const bucket = telemetry.byModel[model.id] || { requests: 0, promptTokens: 0, completionTokens: 0, totalMs: 0 };
      bucket.requests += 1;
      bucket.promptTokens += promptTokens;
      bucket.completionTokens += completionTokens;
      bucket.totalMs += Date.now() - t0;
      telemetry.byModel[model.id] = bucket;
    }
    return { text: String(content), reasoningText: String(reasoningContent), finishReason: choice?.finish_reason ?? 'unknown', usage, rawChars: String(content).length, };
  } finally {
    clearTimeout(timer);
  }
}
function readJsonSafe(file, fallback) {
  if (!existsSync(file)) return fallback;
  try {
    return JSON.parse(readFileSync(file, 'utf8'));
  } catch { return fallback; }
}
function meanOf(arr) {
  if (!Array.isArray(arr) || arr.length === 0) return NaN;
  return arr.reduce((a, b) => a + b, 0) / arr.length;
}
function writeCompostFailure(projectRoot, turnDirName, payload) {
  const failDir = join(projectRoot, '.sinter', 'compost', 'cloud-failures');
  mkdirSync(failDir, { recursive: true });
  const outPath = join(failDir, `${turnDirName}.md`);
  const md = [
    `# Cloud Loop Failure Fragment (${turnDirName})`,
    '',
    `- medium: ${payload.medium}`,
    `- arm: ${payload.arm}`,
    `- generator: ${payload.generator}`,
    `- judge: ${payload.judge}`,
    `- composite: ${payload.composite ?? 'none'}`,
    `- physics_reasons: ${(payload.reasons || []).join(', ') || 'none'}`,
    `- seed_ids: ${(payload.seedIds || []).join(', ') || 'none'}`,
    '',
    '## Brief',
    payload.brief,
    '',
    '## Directives / Error Context',
    ...(payload.notes || []).map((n) => `- ${n}`),
    '',
  ].join('\n');
  writeFileSync(outPath, md, 'utf8');
  return outPath;
}
export function parseArgs(argv) {
  const opts = {
    project: process.cwd(),
    out: resolve(process.cwd(), 's1ntr-out'),
    turns: 8,
    startTurn: 1,
    concurrency: 'auto',
    python: process.env.PYTHON_BIN || 'python3',
    seedK: 2,
    genMaxTokens: 8192,
    genThinking: false,
    judgeMaxTokens: 4096,
    renderPages: 4,
  };
  for (let i = 0; i < argv.length; i += 1) {
    const a = argv[i];
    if (a === '--project') opts.project = resolve(argv[++i]);
    else if (a === '--out') opts.out = resolve(argv[++i]);
    else if (a === '--turns') opts.turns = Number(argv[++i]);
    else if (a === '--start-turn') opts.startTurn = Number(argv[++i]);
    else if (a === '--concurrency') opts.concurrency = argv[++i];
    else if (a === '--python') opts.python = argv[++i];
    else if (a === '--seed-k') opts.seedK = Number(argv[++i]);
    else if (a === '--gen-max-tokens') opts.genMaxTokens = Number(argv[++i]);
    else if (a === '--gen-thinking') opts.genThinking = true;
    else if (a === '--no-gen-thinking') opts.genThinking = false;
    else if (a === '--judge-max-tokens') opts.judgeMaxTokens = Number(argv[++i]);
    else if (a === '--render-pages') opts.renderPages = Number(argv[++i]);
  }
  return opts;
}
const GEN_SYSTEM = [ 'You are S1NTR, an autonomous creative-coding sticker studio.', 'Emit exactly ONE complete, self-contained HTML5 document (or standalone SVG) inside a single ```html``` code block.', 'Target a 1024x1024 viewport with a clear die-cut silhouette centered inside an 80% safe zone (leave >= 48px clean margin around the border).', 'Zero external network requests, zero CDN fonts, zero broken scripts, high visual craft, crisp contrast at 3 inches.', ].join(' ');
const JUDGE_SYSTEM = [ 'You are an independent blind art director and sticker prepress inspector.', 'Score strictly on real code quality, visual composition, and physical vinyl die-cut readiness.', 'Respond with ONLY a single valid JSON object and no extra prose.', ].join(' ');
function buildJudgePrompt(brief, medium, htmlCode, physics) {
  const snippet = htmlCode.slice(0, 7000);
  return [
    `Evaluate this ${medium} sticker artwork against the brief.`,
    `Brief: ${brief}`,
    `Headless 1024x1024 prepress stats: ${JSON.stringify(physics)}`,
    'Score 0-10 on DARN (D=design craft, A=aesthetic resonance, R=runtime robustness, N=novelty) and KILN (S=silhouette, C=cutline feasibility, V=3-inch legibility, B=bleed safety).',
    'Return ONLY JSON: {"DARN":{"D":0,"A":0,"R":0,"N":0},"KILN":{"S":0,"C":0,"V":0,"B":0},"directives":["specific edit 1","specific edit 2"],"rationale":"short note"}',
    '',
    '```html',
    snippet,
    '```',
  ].join('\n');
}
function buildBlindComparePrompt(brief, medium, candX, candY, physX, physY) {
  return [
    `Blind A/B comparison for a ${medium} sticker artwork. Choose which candidate (X or Y) is stronger visually AND more die-cut printable.`,
    `Brief: ${brief}`,
    `Candidate X prepress stats: ${JSON.stringify(physX)}`,
    `Candidate Y prepress stats: ${JSON.stringify(physY)}`,
    'Return ONLY JSON: {"winner":"X"|"Y"|"TIE","rationale":"one concise sentence"}',
    '',
    '=== CANDIDATE X ===',
    candX.slice(0, 4800),
    '',
    '=== CANDIDATE Y ===',
    candY.slice(0, 4800),
  ].join('\n');
}
function writeReports(outDir, summaryState, slotStats, ledger, startMs, concurrency, slotsA, slotsB) {
  const wallS = Math.max(0.1, Math.round((Date.now() - startMs) / 100) / 10);
  const aDuty = slotStats.samplesA > 0 ? Math.round((slotStats.busySumA / slotStats.samplesA) * 1000) / 10 : 0;
  const bDuty = slotStats.samplesB > 0 ? Math.round((slotStats.busySumB / slotStats.samplesB) * 1000) / 10 : 0;
  const meanDual = Math.round(((aDuty + bDuty) / 2) * 10) / 10;
  const utilReport = {
    schema_version: 'sinter.kiln.utilization/1.0',
    updated_at: new Date().toISOString(),
    concurrency,
    slots_a: slotsA,
    slots_b: slotsB,
    model_a_id: DEFAULT_MODEL_A.id,
    model_b_id: DEFAULT_MODEL_B.id,
    poll_samples_a: slotStats.samplesA,
    poll_samples_b: slotStats.samplesB,
    model_a_slot_duty_pct: aDuty,
    model_b_slot_duty_pct: bDuty,
    mean_dual_duty_pct: meanDual,
    wall_s: wallS,
    requests: summaryState.telemetry.requests,
    total_prompt_tokens: summaryState.telemetry.promptTokens,
    total_completion_tokens: summaryState.telemetry.completionTokens,
    agg_completion_tok_per_s: Math.round((summaryState.telemetry.completionTokens / wallS) * 100) / 100,
    by_model: summaryState.telemetry.byModel,
  };
  const seededMean = meanOf(ledger.arms.seeded);
  const controlMean = meanOf(ledger.arms.control);
  const loopSummary = {
    schema_version: 'sinter.kiln.summary/1.0',
    updated_at: utilReport.updated_at,
    turns_planned: summaryState.turnsPlanned,
    turns_completed: summaryState.turnsCompleted,
    turns_ok: summaryState.turnsOk,
    turns_error: summaryState.turnsError,
    total_prompt_tokens: summaryState.telemetry.promptTokens,
    total_completion_tokens: summaryState.telemetry.completionTokens,
    wall_s: wallS,
    agg_completion_tok_per_s: utilReport.agg_completion_tok_per_s,
    seeded_mean: Number.isFinite(seededMean) ? Math.round(seededMean * 100) / 100 : null,
    control_mean: Number.isFinite(controlMean) ? Math.round(controlMean * 100) / 100 : null,
    seeded_minus_control:
      Number.isFinite(seededMean) && Number.isFinite(controlMean) ? Math.round((seededMean - controlMean) * 100) / 100 : null,
    mean_dual_duty_pct: meanDual,
  };
  writeFileSync(join(outDir, 'utilization_report.json'), JSON.stringify(utilReport, null, 2), 'utf8');
  writeFileSync(join(outDir, 'loop-summary.json'), JSON.stringify(loopSummary, null, 2), 'utf8');
}
async function run() {
  const opts = parseArgs(process.argv.slice(2));
  const startMs = Date.now();
  mkdirSync(opts.out, { recursive: true });
  mkdirSync(join(opts.out, 'turns'), { recursive: true });
  const trendPath = join(opts.out, 'trend.jsonl');
  const bestPath = join(opts.out, 'best-per-domain.json');
  const attrPath = join(opts.out, 'seed-attribution.json');
  const [memory, slotsA, slotsB] = await Promise.all([loadCompostMemory(opts.project), probeServerSlots(DEFAULT_MODEL_A), probeServerSlots(DEFAULT_MODEL_B),]);
  const concurrency =
    String(opts.concurrency).toLowerCase() === 'auto'
      ? computeOptimalConcurrency(slotsA, slotsB)
      : Math.max(1, Math.min(16, Math.floor(Number(opts.concurrency) || 2)));
  console.log(
    `[kiln-loop] project=${opts.project} out=${opts.out} seeds=${memory.seeds.length} (${memory.source}) ` +
    `modelA=${DEFAULT_MODEL_A.id}(slots=${slotsA}) modelB=${DEFAULT_MODEL_B.id}(slots=${slotsB}) ` +
    `turns=${opts.turns} concurrency=${concurrency} renderPages=${opts.renderPages}`
  );
  let bestByDomain = readJsonSafe(bestPath, {});
  let ledger = readJsonSafe(attrPath, { seeds: {}, arms: { seeded: [], control: [] } });
  const turnNums = existsSync(join(opts.out, 'turns'))
    ? readdirSync(join(opts.out, 'turns'))
      .map((n) => /^turn-(\d+)$/.exec(n)?.[1])
      .filter(Boolean)
      .map((s) => Number(s))
      .filter(Number.isFinite)
    : [];
  const maxExistingTurn = turnNums.length > 0 ? Math.max(...turnNums) : 0;
  const startTurn = opts.startTurn > 1 ? opts.startTurn : maxExistingTurn + 1;
  const turnIndices = Array.from({ length: opts.turns }, (_, i) => startTurn + i);
  const summaryState = { turnsPlanned: opts.turns, turnsCompleted: 0, turnsOk: 0, turnsError: 0, telemetry: { requests: 0, promptTokens: 0, completionTokens: 0, byModel: {} }, };
  const slotStats = { samplesA: 0, busySumA: 0, samplesB: 0, busySumB: 0 };
  let polling = true;
  const poller = setInterval(async () => {
    if (!polling) return;
    const [sa, sb] = await Promise.all([pollSlotsOnce(DEFAULT_MODEL_A), pollSlotsOnce(DEFAULT_MODEL_B)]);
    if (sa) {
      slotStats.samplesA += 1;
      slotStats.busySumA += sa.busy / sa.total;
    }
    if (sb) {
      slotStats.samplesB += 1;
      slotStats.busySumB += sb.busy / sb.total;
    }
  }, 2000);
  const renderPool = await createRenderPool(opts.python, opts.renderPages);
  console.log(`[kiln-loop] persistent Chromium render pool ready (pages=${opts.renderPages})`);
  try {
    await runBoundedPool(turnIndices, concurrency, async (turn) => {
      const t0 = Date.now();
      const { generator, judge } = selectTurnSeats(turn, DEFAULT_MODEL_A, DEFAULT_MODEL_B);
      const briefSpec = STICKER_BRIEFS[Math.floor((turn - 1) / 2) % STICKER_BRIEFS.length];
      const arm = turn % 2 === 1 ? 'seeded' : 'control';
      const pairId = `pair-${String(Math.floor((turn - 1) / 2) + 1).padStart(3, '0')}`;
      const turnName = `turn-${String(turn).padStart(3, '0')}`;
      const turnDir = join(opts.out, 'turns', turnName);
      mkdirSync(turnDir, { recursive: true });
      const { prompt: builtPrompt, seedIds } = buildSeededPrompt(
        `Medium: ${briefSpec.medium}\nCreate a print-ready sticker design: ${briefSpec.topic}\nMake sure all artwork fits comfortably inside a 1024x1024 canvas with clean border margin.`,
        memory.seeds,
        turn,
        arm,
        opts.seedK,
        memory.injectSeedMotifs,
        opts.project,
      );
      console.log(`[kiln-loop] ${turnName} START pair=${pairId} medium=${briefSpec.medium} arm=${arm} gen=${generator.id} judge=${judge.id} seeds=${seedIds.join(',') || 'none'}`);
      writeFileSync(join(turnDir, 'prompt.txt'), builtPrompt, 'utf8');
      const row = {
        schema_version: 'sinter.kiln.loop/1.0',
        ts: new Date().toISOString(),
        turn,
        pair_id: pairId,
        medium: briefSpec.medium,
        arm,
        seed_ids: seedIds,
        generator: generator.id,
        judge: judge.id,
        self_judged: generator.id === judge.id,
        status: 'error',
      };
      try {
        const gen1 = await chatCompletion(generator, GEN_SYSTEM, builtPrompt, summaryState.telemetry, { maxTokens: opts.genMaxTokens, disableThinking: !opts.genThinking, enableThinking: opts.genThinking, temperature: 0.7 });
        const trunc1 = classifyTruncationReason(gen1);
        if (trunc1) {
          throw new Error(`${trunc1} from ${generator.id} (finish=length, chars=${gen1.rawChars})`);
        }
        let art1 = extractArtifactCode(gen1.text, briefSpec.medium);
        if (!art1.html) {
          const detail = Array.isArray(art1.errors) && art1.errors.length > 0 ? `: ${art1.errors[0]}` : '';
          throw new Error(`No extractable HTML/SVG from ${generator.id}${detail}`);
        }
        const r1Html = join(turnDir, 'r1.html');
        const r1Png = join(turnDir, 'r1.png');
        const r1StatsPath = join(turnDir, 'r1.stats.json');
        let stats1;
        let phys1;
        if (art1.valid === false) {
          stats1 = { width: 0, height: 0, activeRatio: 0, borderInkRatio: 0, pageErrors: art1.errors || [], consoleErrors: [] };
          phys1 = { ok: false, reasons: ['artifact_gate_invalid', ...(art1.errors || []).slice(0, 3)] };
        } else {
          writeFileSync(r1Html, art1.html, 'utf8');
          stats1 = await renderPool.render(r1Html, r1Png, r1StatsPath);
          phys1 = evaluatePrepressPhysics(stats1, briefSpec.medium);
        }
        let repaired = false;
        if (!phys1.ok) {
          repaired = true;
          const repairPrompt = [
            builtPrompt,
            '',
            `REPAIR REQUIRED: previous render failed prepress checks: ${phys1.reasons.join(', ')}.`,
            `Details: ${JSON.stringify(stats1)}`,
            'Fix all errors and return one complete self-contained ```html``` document.',
          ].join('\n');
          const rep = await chatCompletion(generator, GEN_SYSTEM, repairPrompt, summaryState.telemetry, { maxTokens: opts.genMaxTokens, disableThinking: !opts.genThinking, enableThinking: opts.genThinking, temperature: 0.45 });
          const truncRep = classifyTruncationReason(rep);
          if (truncRep) {
            phys1 = { ok: false, reasons: [truncRep, ...(phys1.reasons || [])] };
          } else {
            const artRep = extractArtifactCode(rep.text, briefSpec.medium);
            if (artRep.html && artRep.valid !== false) {
              art1 = artRep;
              writeFileSync(r1Html, art1.html, 'utf8');
              stats1 = await renderPool.render(r1Html, r1Png, r1StatsPath);
              phys1 = evaluatePrepressPhysics(stats1, briefSpec.medium);
            }
          }
        }
        if (!phys1.ok) {
          throw new Error(`Prepress physics failed after repair (${phys1.reasons.join('|')})`);
        }
        const critRaw = await chatCompletion(
          judge,
          JUDGE_SYSTEM,
          buildJudgePrompt(briefSpec.topic, briefSpec.medium, art1.html, { ...stats1, physicsOk: phys1.ok, reasons: phys1.reasons }),
          summaryState.telemetry,
          { maxTokens: opts.judgeMaxTokens, temperature: 0.2, jsonMode: true, enableThinking: true },
        );
        const crit1 = parseJudgeJson(critRaw.text);
        if (!crit1) {
          const tag = critRaw.finishReason === 'length' && critRaw.reasoningText ? 'wire_protocol_budget:thinking_starvation' : 'invalid_judge_json';
          throw new Error(`Invalid judge JSON from ${judge.id} (${tag}, finish=${critRaw.finishReason}, chars=${critRaw.rawChars})`);
        }
        if (phys1.ok && Object.values(crit1.axes).every((v) => v === 0)) {
          throw new Error(`Degenerate all-zero judge score from ${judge.id} on physics-passing render`);
        }
        const revPrompt = [
          `Revise this ${briefSpec.medium} sticker artwork applying these independent critic directives:`,
          ...crit1.directives.map((d, idx) => `${idx + 1}. ${d}`),
          '',
          'Preserve strong composition, stay strictly inside the 1024x1024 safe margin, and return one complete ```html``` document.',
          '',
          '```html',
          art1.html.slice(0, 16000),
          '```',
        ].join('\n');
        const gen2 = await chatCompletion(generator, GEN_SYSTEM, revPrompt, summaryState.telemetry, { maxTokens: opts.genMaxTokens, disableThinking: !opts.genThinking, enableThinking: opts.genThinking, temperature: 0.5 });
        const trunc2 = classifyTruncationReason(gen2);
        const art2 = trunc2
          ? { html: '', kind: 'none', valid: false, truncated: true, errors: [trunc2] }
          : extractArtifactCode(gen2.text, briefSpec.medium);
        if (trunc2) {
          row.r2_error = trunc2;
        }
        let finalVariant = 'r1';
        let finalScore = crit1.composite;
        let finalAxes = crit1.axes;
        let finalPhysics = phys1;
        let blindOrder = null;
        let blindChoice = null;
        let crit2 = null;
        if (art2.html && art2.valid !== false) {
          const r2Html = join(turnDir, 'r2.html');
          const r2Png = join(turnDir, 'r2.png');
          const r2StatsPath = join(turnDir, 'r2.stats.json');
          writeFileSync(r2Html, art2.html, 'utf8');
          const stats2 = await renderPool.render(r2Html, r2Png, r2StatsPath);
          const phys2 = evaluatePrepressPhysics(stats2, briefSpec.medium);
          const [crit2Raw, cmpRaw] = await Promise.all([
            chatCompletion(
              judge,
              JUDGE_SYSTEM,
              buildJudgePrompt(briefSpec.topic, briefSpec.medium, art2.html, { ...stats2, physicsOk: phys2.ok, reasons: phys2.reasons }),
              summaryState.telemetry,
              { maxTokens: opts.judgeMaxTokens, temperature: 0.2, jsonMode: true, enableThinking: true },
            ),
            (async () => {
              const blind = makeBlindPair(art1.html, art2.html, turn, 1);
              const res = await chatCompletion(
                judge,
                JUDGE_SYSTEM,
                buildBlindComparePrompt(briefSpec.topic, briefSpec.medium, blind.candidateX, blind.candidateY, blind.order.X === 'r1' ? stats1 : stats2, blind.order.Y === 'r1' ? stats1 : stats2,),
                summaryState.telemetry,
                { maxTokens: 1536, temperature: 0.1, jsonMode: true },
              );
              return { blind, res };
            })(),
          ]);
          crit2 = parseJudgeJson(crit2Raw.text);
          blindOrder = cmpRaw.blind.order;
          const cmpJson = extractBalancedJson(cmpRaw.res.text);
          let cmpObj = {};
          if (cmpJson) {
            try {
              cmpObj = JSON.parse(cmpJson);
            } catch { cmpObj = {}; }
          }
          blindChoice = String(cmpObj.winner || 'TIE').toUpperCase();
          const winnerVar = resolveBlindWinner(blindChoice, blindOrder);
          if (winnerVar === 'r2' && phys2.ok) {
            finalVariant = 'r2';
            finalScore = crit2 ? crit2.composite : crit1.composite;
            finalAxes = crit2 ? crit2.axes : crit1.axes;
            finalPhysics = phys2;
          } else if (winnerVar === 'tie' && crit2 && crit2.composite > crit1.composite && phys2.ok) {
            finalVariant = 'r2';
            finalScore = crit2.composite;
            finalAxes = crit2.axes;
            finalPhysics = phys2;
          }
        }
        row.status = 'ok';
        row.repaired = repaired;
        row.r1_score = crit1.composite;
        row.r2_score = crit2 ? crit2.composite : null;
        row.winner = finalVariant;
        row.blind_order = blindOrder;
        row.blind_choice = blindChoice;
        row.composite = finalScore;
        row.axes = finalAxes;
        row.physics = finalPhysics;
        row.render_png = join('turns', turnName, `${finalVariant}.png`);
        row.elapsed_s = Math.round((Date.now() - t0) / 100) / 10;
        const ctrlMean = meanOf(ledger.arms.control);
        ledger = updateSeedAttribution(ledger, arm === 'seeded' ? seedIds : [], finalScore, ctrlMean);
        writeFileSync(attrPath, JSON.stringify(ledger, null, 2), 'utf8');
        const prevBest = bestByDomain[briefSpec.medium];
        if (finalPhysics.ok && (!prevBest || finalScore > prevBest.composite)) {
          bestByDomain[briefSpec.medium] = {
            medium: briefSpec.medium,
            turn,
            winner: finalVariant,
            composite: finalScore,
            axes: finalAxes,
            arm,
            generator: generator.id,
            judge: judge.id,
            render_png: row.render_png,
            updated_at: row.ts,
          };
          writeFileSync(bestPath, JSON.stringify(bestByDomain, null, 2), 'utf8');
        }
        if (!finalPhysics.ok || finalScore < 6.0) {
          row.composted_failure = true;
          writeCompostFailure(opts.project, turnName, {
            medium: briefSpec.medium,
            arm,
            generator: generator.id,
            judge: judge.id,
            composite: finalScore,
            reasons: finalPhysics.reasons,
            seedIds,
            brief: briefSpec.topic,
            notes: crit1.directives,
          });
        }
        summaryState.turnsOk += 1;
        console.log(
          `[kiln-loop] ${turnName} DONE winner=${finalVariant} score=${finalScore} ` +
          `(r1=${crit1.composite}${crit2 ? ` r2=${crit2.composite}` : ''}) ` +
          `physics=${finalPhysics.ok ? 'PASS' : finalPhysics.reasons.join('|')} elapsed=${row.elapsed_s}s`
        );
      } catch (err) {
        row.status = 'error';
        row.error = String(err?.message || err).slice(0, 400);
        row.elapsed_s = Math.round((Date.now() - t0) / 100) / 10;
        summaryState.turnsError += 1;
        writeCompostFailure(opts.project, turnName, { medium: briefSpec.medium, arm, generator: generator.id, judge: judge.id, composite: null, reasons: ['turn_exception'], seedIds, brief: briefSpec.topic, notes: [row.error], });
        console.error(`[kiln-loop] ${turnName} ERROR: ${row.error}`);
      }
      summaryState.turnsCompleted += 1;
      appendFileSync(trendPath, `${JSON.stringify(row)}\n`, 'utf8');
      writeFileSync(join(turnDir, 'receipt.json'), JSON.stringify(row, null, 2), 'utf8');
      if (summaryState.turnsCompleted % 2 === 0 || summaryState.turnsCompleted === summaryState.turnsPlanned) { writeReports(opts.out, summaryState, slotStats, ledger, startMs, concurrency, slotsA, slotsB); }
    });
  } finally {
    polling = false;
    clearInterval(poller);
    writeReports(opts.out, summaryState, slotStats, ledger, startMs, concurrency, slotsA, slotsB);
    await renderPool.close();
  }
}
const isEntrypoint = isMainModule(import.meta.url, process.argv[1]);
if (isEntrypoint) {
  run().catch((err) => {
    console.error(`[kiln-loop] FATAL: ${err?.stack || err}`);
    process.exit(1);
  });
}
