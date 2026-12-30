import type { AestheticReport, AestheticViolation, DesignConstraints, PerceptualMediaInput, TypographyConstraints } from '../types.js';
import type { LIRCodeToken } from '../../core/lir/types.js';
import { decodePngSync } from '../../render/RenderedIntricacy.js';

const MIN_FONT_SIZE = 8;
const MAX_FONT_SIZE = 72;

function extractTextSizes(code: string): number[] {
  const re = /\btextSize\s*\(\s*([\d.]+)\s*\)/g;
  return [...code.matchAll(re)].map(m => parseFloat(m[1]));
}
function extractFontNames(code: string): string[] {
  const re = /\btextFont\s*\(\s*['"]([^'"]+)['"]\s*\)/g;
  return [...code.matchAll(re)].map(m => m[1]);
}
function extractLoadedFonts(code: string): string[] {
  const re = /\bloadFont\s*\(\s*['"]([^'"]+)['"]\s*\)/g;
  return [...code.matchAll(re)].map(m => m[1]);
}
function hasTextUsage(code: string): boolean {
  return /\btext\s*\(/.test(code);
}
function hasExtendedTypography(code: string): boolean {
  return /<text[\s>]/i.test(code)
    || /\b(?:fillText|strokeText)\s*\(/.test(code)
    || /(?:swissTitle|kineticType|\.type\.)/.test(code)
    || (/font-size\s*:/i.test(code) && /<(?:h[1-6]|p)\b|@keyframes/i.test(code));
}
function extractExtendedSizes(code: string): number[] {
  const sizes: number[] = [];
  for (const m of code.matchAll(/font-size\s*[:=]\s*["']?([\d.]+)\s*(?:px|rem)?/gi)) sizes.push(parseFloat(m[1]));
  for (const m of code.matchAll(/\.font\s*=\s*["'][^"']*?([\d.]+)\s*px/gi)) sizes.push(parseFloat(m[1]));
  return sizes.filter(n => Number.isFinite(n) && n > 0);
}

interface FrameTypographyMetrics {
  readonly contrastP75: number;
  readonly crowdedTileRatio: number;
  readonly clippedEdgeGlyphs: boolean;
}

function analyzeFrameTypography(media?: PerceptualMediaInput): FrameTypographyMetrics | null {
  const frame = media?.frames?.[0];
  if (!frame) return null;
  const img = frame.rgba && frame.width && frame.height && frame.rgba.length >= frame.width * frame.height * 4
    ? { width: frame.width, height: frame.height, data: frame.rgba }
    : frame.pngBuffer ? decodePngSync(frame.pngBuffer) : null;
  if (!img || img.width < 8 || img.height < 8) return null;

  const w = img.width;
  const h = img.height;
  const lum = (x: number, y: number): number => {
    const i = (y * w + x) * 4;
    return (0.2126 * img.data[i]! + 0.7152 * img.data[i + 1]! + 0.0722 * img.data[i + 2]!) / 255;
  };

  // Partition into 16x16 tiles so one isolated high-contrast pixel cannot mask unreadable/colliding text elsewhere.
  const tile = Math.max(8, Math.min(24, Math.floor(Math.min(w, h) / 24)));
  const tileContrasts: number[] = [];
  let activeTextLikeTiles = 0;
  let crowdedTiles = 0;

  for (let ty = 0; ty + tile <= h; ty += tile) {
    for (let tx = 0; tx + tile <= w; tx += tile) {
      let minL = 1;
      let maxL = 0;
      let horizFlips = 0;
      let vertFlips = 0;
      const sampleCount = Math.ceil(tile / 2) * Math.ceil(tile / 2);

      for (let y = ty; y < ty + tile; y += 2) {
        let prev = lum(tx, y);
        for (let x = tx; x < tx + tile; x += 2) {
          const cur = lum(x, y);
          if (cur < minL) minL = cur;
          if (cur > maxL) maxL = cur;
          if (x > tx && Math.abs(cur - prev) > 0.12) horizFlips += 1;
          if (y > ty && Math.abs(cur - lum(x, y - 2)) > 0.12) vertFlips += 1;
          prev = cur;
        }
      }

      const span = maxL - minL;
      const isEdgeTile = span >= 0.08 && (horizFlips >= 2 || vertFlips >= 2);
      if (!isEdgeTile) continue;

      activeTextLikeTiles += 1;
      tileContrasts.push(span);
      // Very dense bidirectional stroke crossings indicate overlap/collision without false-flagging light-paper type.
      const totalFlips = horizFlips + vertFlips;
      if (horizFlips >= 10 && vertFlips >= 10 && totalFlips >= Math.max(28, sampleCount * 0.55)) {
        crowdedTiles += 1;
      }
    }
  }

  // 1px-stride 12x12 micro-crowding pass catches overlapping labels/ticks/legend text.
  let active12Count = 0;
  let dense12Count = 0;
  if (w >= 120 && h >= 120) {
    for (let ty = 0; ty + 12 <= h; ty += 12) {
      for (let tx = 0; tx + 12 <= w; tx += 12) {
        let hf = 0;
        let vf = 0;
        let minL = 1;
        let maxL = 0;
        for (let y = ty; y < ty + 12; y += 1) {
          for (let x = tx; x < tx + 12; x += 1) {
            const c = lum(x, y);
            if (c < minL) minL = c;
            if (c > maxL) maxL = c;
            if (x > tx && Math.abs(c - lum(x - 1, y)) > 0.12) hf += 1;
            if (y > ty && Math.abs(c - lum(x, y - 1)) > 0.12) vf += 1;
          }
        }
        if (maxL - minL >= 0.15 && (hf >= 4 || vf >= 4)) {
          active12Count += 1;
          if (hf >= 24 && vf >= 24) dense12Count += 1;
        }
      }
    }
  }
  const dense12Ratio = active12Count > 0 ? dense12Count / active12Count : 0;

  // Right/bottom edge clipping probe (catches cut-off letters like "PIMRS" / "93 BPM").
  let clippedHits = 0;
  let clippedTotal = 0;
  let partialEdgeSlice = false;
  if (w >= 120 && h >= 120) {
    const rightCol: number[] = [];
    let rHorizDisc = 0;
    for (let y = 4; y < h - 4; y += 1) {
      const edge = lum(w - 2, y);
      rightCol.push(edge);
      if (Math.abs(edge - lum(w - 10, y)) > 0.16 || Math.abs(edge - lum(w - 14, y)) > 0.16) rHorizDisc += 1;
    }
    const sortedR = [...rightCol].sort((a, b) => a - b);
    const rMed = sortedR[sortedR.length >> 1] ?? 0;
    const rDev = rightCol.filter((v) => Math.abs(v - rMed) > 0.20).length / Math.max(1, rightCol.length);
    let rJumps = 0;
    for (let i = 1; i < rightCol.length; i += 1) {
      if (Math.abs(rightCol[i]! - rightCol[i - 1]!) > 0.14) rJumps += 1;
    }
    const rHorizRatio = rHorizDisc / Math.max(1, rightCol.length);
    const botRow: number[] = [];
    let bVertDisc = 0;
    for (let x = 4; x < w - 4; x += 1) {
      const edge = lum(x, h - 2);
      botRow.push(edge);
      if (Math.abs(edge - lum(x, h - 10)) > 0.16 || Math.abs(edge - lum(x, h - 14)) > 0.16) bVertDisc += 1;
    }
    const sortedB = [...botRow].sort((a, b) => a - b);
    const bMed = sortedB[sortedB.length >> 1] ?? 0;
    const bDev = botRow.filter((v) => Math.abs(v - bMed) > 0.20).length / Math.max(1, botRow.length);
    let bJumps = 0;
    for (let i = 1; i < botRow.length; i += 1) {
      if (Math.abs(botRow[i]! - botRow[i - 1]!) > 0.14) bJumps += 1;
    }
    const bVertRatio = bVertDisc / Math.max(1, botRow.length);
    if ((rDev >= 0.03 && rDev <= 0.45 && rJumps >= 2 && rHorizRatio >= 0.025) || (bDev >= 0.03 && bDev <= 0.45 && bJumps >= 2 && bVertRatio >= 0.025)) {
      partialEdgeSlice = true;
    }
    for (let y = 4; y < h - 4; y += 2) {
      const d = Math.abs(lum(w - 2, y) - lum(w - 2, y + 2));
      if (d > 0.35) clippedHits += 1;
      clippedTotal += 1;
    }
    for (let x = 4; x < w - 4; x += 2) {
      const d = Math.abs(lum(x, h - 2) - lum(x + 2, h - 2));
      if (d > 0.35) clippedHits += 1;
      clippedTotal += 1;
    }
  }

  if (tileContrasts.length === 0) {
    return { contrastP75: 0, crowdedTileRatio: dense12Ratio > 0.155 ? 0.25 : 0, clippedEdgeGlyphs: partialEdgeSlice };
  }
  tileContrasts.sort((a, b) => a - b);
  const p75Idx = Math.min(tileContrasts.length - 1, Math.floor(tileContrasts.length * 0.75));
  const tileCrowdedRatio = activeTextLikeTiles > 0 ? crowdedTiles / activeTextLikeTiles : 0;
  return {
    contrastP75: tileContrasts[p75Idx]!,
    crowdedTileRatio: Math.max(tileCrowdedRatio, dense12Ratio > 0.155 ? 0.25 : 0),
    clippedEdgeGlyphs: partialEdgeSlice || (clippedTotal > 0 && clippedHits / clippedTotal > 0.045),
  };
}

export function analyzeTypography(
  code: string, constraints: DesignConstraints, media?: PerceptualMediaInput,
): AestheticReport {
  const violations: AestheticViolation[] = [];
  const typoConstraints: TypographyConstraints = constraints.typography;
  const isP5Text = hasTextUsage(code);
  const isExtended = !isP5Text && hasExtendedTypography(code);
  const hasFrameOnly = !isP5Text && !isExtended && Boolean(media?.frames?.length) && code.trim().length < 24;
  if (!isP5Text && !isExtended && !hasFrameOnly) {
    return { score: 0.5, violations: [], passed: true, timestamp: Date.now(), applicable: false };
  }

  let score = hasFrameOnly ? 0.65 : 0.7;
  const sizes = isP5Text ? extractTextSizes(code) : isExtended ? extractExtendedSizes(code) : [];
  if (isExtended && sizes.length >= 2) {
    const minS = Math.min(...sizes);
    const maxS = Math.max(...sizes);
    if (minS > 0 && maxS / minS >= 1.25) score += 0.12;
  }

  const metrics = analyzeFrameTypography(media);
  if (metrics) {
    if (metrics.contrastP75 < 0.25) {
      violations.push({
        rule: 'low-text-contrast',
        severity: 'warning',
        message: `Local tile p75 luminance contrast ${metrics.contrastP75.toFixed(2)} is below 0.25 readability floor`,
      });
      score -= 0.28;
    }
    if (metrics.crowdedTileRatio > 0.22) {
      violations.push({
        rule: 'text-collision-crowding',
        severity: 'warning',
        message: `Crowded/overlapping stroke tiles ${(metrics.crowdedTileRatio * 100).toFixed(1)}% exceed 22% readability ceiling`,
      });
      score -= 0.25;
    }
    if (metrics.clippedEdgeGlyphs) {
      violations.push({
        rule: 'text-edge-clipped',
        severity: 'warning',
        message: 'High-contrast strokes terminate at the right or bottom canvas boundary (clipped glyph/label)',
      });
      score -= 0.25;
    }
  }

  if (isP5Text) {
    for (const size of sizes) {
      if (size > MAX_FONT_SIZE) {
        violations.push({ rule: 'max-font-size', severity: 'warning', message: `textSize(${size}) exceeds reasonable maximum of ${MAX_FONT_SIZE}`, location: `textSize(${size})` });
      }
      if (size < MIN_FONT_SIZE) {
        violations.push({ rule: 'min-font-size', severity: 'warning', message: `textSize(${size}) is below reasonable minimum of ${MIN_FONT_SIZE}`, location: `textSize(${size})` });
      }
    }
    const fontNames = extractFontNames(code);
    const uniqueFonts = [...new Set(fontNames)];
    const loadedFonts = extractLoadedFonts(code);
    const unloadedFonts = uniqueFonts.filter(
      fn => !loadedFonts.some(lf => lf.toLowerCase().includes(fn.toLowerCase()) || fn.toLowerCase() === 'monospace' || fn.toLowerCase() === 'serif' || fn.toLowerCase() === 'sans-serif'),
    );
    if (unloadedFonts.length > 0) {
      violations.push({ rule: 'unloaded-font', severity: 'warning', message: `Font(s) used without loadFont(): ${unloadedFonts.join(', ')}` });
    }
    if (uniqueFonts.length > typoConstraints.maxFonts) {
      violations.push({ rule: 'max-fonts', severity: 'warning', message: `${uniqueFonts.length} fonts used, exceeding max of ${typoConstraints.maxFonts}` });
    }
    if (sizes.length > 0) {
      if (sizes.every(s => s >= MIN_FONT_SIZE && s <= MAX_FONT_SIZE)) score += 0.1;
      else score -= 0.15;
    }
    if (unloadedFonts.length > 0) score -= 0.1;
    if (uniqueFonts.length > typoConstraints.maxFonts) score -= 0.1;
  }

  score = Math.max(0, Math.min(1, score));
  const passed = violations.every(v => v.severity !== 'error') && score >= constraints.general.minAestheticScore;
  return { score: Math.round(score * 1000) / 1000, violations, passed, timestamp: Date.now() };
}

export function analyzeTypographyLIR(
  tokens: LIRCodeToken[], constraints: DesignConstraints,
): AestheticReport {
  const violations: AestheticViolation[] = [];
  const typoConstraints: TypographyConstraints = constraints.typography;
  const textTokens = tokens.filter(t => t.relationships.calls.some(c => ['text', 'textSize', 'textFont', 'loadFont'].includes(c)));
  if (textTokens.length === 0) return { score: 0.5, violations: [], passed: true, timestamp: Date.now(), applicable: false };
  const combinedSource = textTokens.map(t => t.source).join('\n');
  let score = 0.7;
  const sizes = extractTextSizes(combinedSource);
  for (const size of sizes) {
    if (size > MAX_FONT_SIZE) {
      violations.push({ rule: 'max-font-size', severity: 'warning', message: `textSize(${size}) exceeds reasonable maximum of ${MAX_FONT_SIZE}`, location: `textSize(${size})` });
    }
    if (size < MIN_FONT_SIZE) {
      violations.push({ rule: 'min-font-size', severity: 'warning', message: `textSize(${size}) is below reasonable minimum of ${MIN_FONT_SIZE}`, location: `textSize(${size})` });
    }
  }
  const fontNames = extractFontNames(combinedSource);
  const uniqueFonts = [...new Set(fontNames)];
  const loadedFonts = extractLoadedFonts(combinedSource);
  const importedModules = new Set(textTokens.flatMap(t => t.relationships.imports));
  const hasFontImport = importedModules.has('p5') || textTokens.some(t => t.relationships.importGraph.some(ig => ig.callee === 'loadFont'));
  const unloadedFonts = uniqueFonts.filter(
    fn => !loadedFonts.some(lf => lf.toLowerCase().includes(fn.toLowerCase()) || fn.toLowerCase() === 'monospace' || fn.toLowerCase() === 'serif' || fn.toLowerCase() === 'sans-serif'),
  );
  if (unloadedFonts.length > 0 && !hasFontImport) {
    violations.push({ rule: 'unloaded-font', severity: 'warning', message: `Font(s) used without loadFont(): ${unloadedFonts.join(', ')}` });
  }
  if (uniqueFonts.length > typoConstraints.maxFonts) {
    violations.push({ rule: 'max-fonts', severity: 'warning', message: `${uniqueFonts.length} fonts used, exceeding max of ${typoConstraints.maxFonts}` });
  }
  if (sizes.length > 0) {
    if (sizes.every(s => s >= MIN_FONT_SIZE && s <= MAX_FONT_SIZE)) score += 0.1;
    else score -= 0.15;
  }
  if (unloadedFonts.length > 0 && !hasFontImport) score -= 0.1;
  if (uniqueFonts.length > typoConstraints.maxFonts) score -= 0.1;
  score = Math.max(0, Math.min(1, score));
  const passed = violations.every(v => v.severity !== 'error') && score >= constraints.general.minAestheticScore;
  return { score: Math.round(score * 1000) / 1000, violations, passed, timestamp: Date.now() };
}
