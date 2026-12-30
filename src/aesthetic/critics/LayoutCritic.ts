import type { AestheticReport, AestheticViolation, DesignConstraints, PerceptualFrameInput, PerceptualMediaInput } from '../types.js';
import type { LIRCodeToken } from '../../core/lir/types.js';
import type { VisualMappingParams } from '../../audio/types.js';
import { decodePngSync } from '../../render/RenderedIntricacy.js';

interface CanvasDimensions { width: number; height: number; }
function extractCanvasDimensions(code: string): CanvasDimensions | null {
  const match = code.match(/createCanvas\s*\(\s*(\d+)\s*,\s*(\d+)\s*\)/);
  if (match) return { width: parseInt(match[1], 10), height: parseInt(match[2], 10) };
  return null;
}

interface Position { x: number; y: number; context: string; }
function extractPositions(code: string, _dims: CanvasDimensions): Position[] {
  const positions: Position[] = [];
  const shapeRe = /\b(rect|ellipse|circle|arc)\s*\(\s*([\d.]+)\s*,\s*([\d.]+)/g;
  for (const m of code.matchAll(shapeRe)) positions.push({ x: parseFloat(m[2]), y: parseFloat(m[3]), context: m[1] });
  const translateRe = /\btranslate\s*\(\s*([\d.]+)\s*,\s*([\d.]+)\s*\)/g;
  for (const m of code.matchAll(translateRe)) positions.push({ x: parseFloat(m[1]), y: parseFloat(m[2]), context: 'translate' });
  const textRe = /\btext\s*\([^,]+,\s*([\d.]+)\s*,\s*([\d.]+)\s*\)/g;
  for (const m of code.matchAll(textRe)) positions.push({ x: parseFloat(m[1]), y: parseFloat(m[2]), context: 'text' });
  const lineRe = /\bline\s*\(\s*([\d.]+)\s*,\s*([\d.]+)\s*,\s*([\d.]+)\s*,\s*([\d.]+)\s*\)/g;
  for (const m of code.matchAll(lineRe)) {
    positions.push({ x: parseFloat(m[1]), y: parseFloat(m[2]), context: 'line-start' });
    positions.push({ x: parseFloat(m[3]), y: parseFloat(m[4]), context: 'line-end' });
  }
  return positions;
}

function hasAsymmetricThirdsComposition(code: string, dims: CanvasDimensions, positions: readonly Position[]): boolean {
  // Reward intentional off-center focal placement (rule-of-thirds / golden ratio), never dead-center lock.
  if (/(?:width|height)\s*\*\s*(?:0?\.(?:1[5-9]|[23]\d|4[0-4]|5[6-9]|[67]\d|8[0-4]))/.test(code)) return true;
  if (positions.length === 0) return false;
  return positions.some((p) => {
    if (p.x < 0 || p.y < 0 || p.x > dims.width || p.y > dims.height) return false;
    const nx = p.x / dims.width;
    const ny = p.y / dims.height;
    const inThirdX = (nx >= 0.16 && nx <= 0.44) || (nx >= 0.56 && nx <= 0.84);
    const inThirdY = (ny >= 0.16 && ny <= 0.44) || (ny >= 0.56 && ny <= 0.84);
    return inThirdX && inThirdY;
  });
}

function analyzePerceptualFramesLayout(
  frames: readonly PerceptualFrameInput[],
): { score: number; violations: AestheticViolation[] } | null {
  let framesEvaluated = 0;
  let scoreTotal = 0;
  const violations: AestheticViolation[] = [];
  for (const frame of frames) {
    const img = frame.rgba && frame.width && frame.height && frame.rgba.length >= frame.width * frame.height * 4
      ? { width: frame.width, height: frame.height, data: frame.rgba }
      : frame.pngBuffer ? decodePngSync(frame.pngBuffer) : null;
    if (!img || img.width < 4 || img.height < 4) continue;
    framesEvaluated += 1;
    const targetStep = Math.max(1, Math.floor(Math.sqrt((img.width * img.height) / 4096)));
    const stepX = Math.max(1, Math.min(Math.floor(img.width / 4), Math.max(targetStep, Math.ceil(img.width / 128))));
    const stepY = Math.max(1, Math.min(Math.floor(img.height / 4), Math.max(targetStep, Math.ceil(img.height / 128))));
    const gw = Math.max(4, Math.floor(img.width / stepX));
    const gh = Math.max(4, Math.floor(img.height / stepY));
    const lum = new Float32Array(gw * gh);
    let lumSum = 0;
    for (let gy = 0; gy < gh; gy++) {
      for (let gx = 0; gx < gw; gx++) {
        const idx = (Math.min(img.height - 1, gy * stepY) * img.width + Math.min(img.width - 1, gx * stepX)) * 4;
        const l = (0.2126 * img.data[idx]! + 0.7152 * img.data[idx + 1]! + 0.0722 * img.data[idx + 2]!) / 255;
        lum[gy * gw + gx] = l;
        lumSum += l;
      }
    }
    const meanLum = lumSum / (gw * gh);
    let score = 0.65;
    if (meanLum < 0.03) {
      violations.push({ rule: 'frame-blackout', severity: 'warning', message: `Frame mean luminance ${meanLum.toFixed(3)} indicates blackout` });
      score -= 0.4;
    } else if (meanLum > 0.97) {
      violations.push({ rule: 'frame-washout', severity: 'warning', message: `Frame mean luminance ${meanLum.toFixed(3)} indicates washout` });
      score -= 0.35;
    }
    let salTotal = 0;
    let activeCells = 0;
    let borderSal = 0;
    let wx = 0;
    let wy = 0;
    const marginX = Math.max(1, Math.floor(gw * 0.03));
    const marginY = Math.max(1, Math.floor(gh * 0.03));
    for (let gy = 1; gy < gh - 1; gy++) {
      for (let gx = 1; gx < gw - 1; gx++) {
        const dx = Math.abs(lum[gy * gw + gx + 1]! - lum[gy * gw + gx - 1]!);
        const dy = Math.abs(lum[(gy + 1) * gw + gx]! - lum[(gy - 1) * gw + gx]!);
        const dev = Math.abs(lum[gy * gw + gx]! - meanLum);
        const s = dx + dy + dev * 0.5;
        salTotal += s;
        if (s > 0.12) activeCells += 1;
        wx += (gx / gw) * s;
        wy += (gy / gh) * s;
        if (gx <= marginX || gx >= gw - 1 - marginX || gy <= marginY || gy >= gh - 1 - marginY) borderSal += s;
      }
    }
    const interiorCount = Math.max(1, (gw - 2) * (gh - 2));
    const coverage = activeCells / interiorCount;
    if (coverage >= 0.15 && coverage <= 0.88) score += 0.18;
    else if (coverage < 0.05) {
      violations.push({ rule: 'empty-frame', severity: 'warning', message: `Active saliency coverage ${(coverage * 100).toFixed(1)}% is sparse` });
      score -= 0.25;
    }

    // Fine-resolution edge-clipping strip check catches glyphs/subjects sliced at the outer 1.5% border.
    let fineEdgeClipHits = 0;
    let fineEdgeClipTotal = 0;
    let blownCollisionHits = 0;
    if (img.width >= 128 && img.height >= 128) {
      const stripX = Math.max(2, Math.floor(img.width * 0.012));
      const stripY = Math.max(2, Math.floor(img.height * 0.012));
      const sampleLum = (x: number, y: number): number => {
        const i = (y * img.width + x) * 4;
        return (0.2126 * img.data[i]! + 0.7152 * img.data[i + 1]! + 0.0722 * img.data[i + 2]!) / 255;
      };
      for (let y = 2; y < img.height - 2; y += 2) {
        const lx = sampleLum(img.width - stripX, y);
        const rx = sampleLum(img.width - 1, y);
        const dy = Math.abs(sampleLum(img.width - 2, y) - sampleLum(img.width - 2, Math.min(img.height - 1, y + 2)));
        if (dy > 0.35 || Math.abs(rx - lx) > 0.4) fineEdgeClipHits += 1;
        fineEdgeClipTotal += 1;
      }
      for (let x = 2; x < img.width - 2; x += 2) {
        const ty = sampleLum(x, 1);
        const innerTop = sampleLum(x, stripY);
        const by = sampleLum(x, img.height - 1);
        const innerBottom = sampleLum(x, img.height - stripY);
        const dx = Math.abs(sampleLum(x, img.height - 2) - sampleLum(Math.min(img.width - 1, x + 2), img.height - 2));
        if (dx > 0.35 || Math.abs(by - innerBottom) > 0.4 || (Math.abs(by - ty) > 0.65 && (by > 0.9 || by < 0.05))) {
          // Bottom-edge high-contrast cuts only (avoid simple gradient top/bottom difference).
          if (dx > 0.35 || Math.abs(by - innerBottom) > 0.4) fineEdgeClipHits += 1;
        }
        if (Math.abs(sampleLum(x, 1) - sampleLum(Math.min(img.width - 1, x + 2), 1)) > 0.35 || Math.abs(ty - innerTop) > 0.4) {
          fineEdgeClipHits += 1;
        }
        fineEdgeClipTotal += 2;
      }
      // Check bright blown-out patches directly adjacent to sharp edges on dark/midtone grounds (visual collision / glare behind labels).
      const cs = Math.max(2, Math.floor(img.width / 160));
      const bgSamples: number[] = [];
      let blownTotal = 0;
      for (let y = cs; y < img.height - cs; y += cs) {
        for (let x = cs; x < img.width - cs; x += cs) {
          const l = sampleLum(x, y);
          bgSamples.push(l);
          const dx = Math.abs(sampleLum(x + cs, y) - sampleLum(x - cs, y));
          const dy = Math.abs(sampleLum(x, y + cs) - sampleLum(x, y - cs));
          if (l > 0.85 && (dx > 0.22 || dy > 0.22)) blownCollisionHits += 1;
          blownTotal += 1;
        }
      }
      bgSamples.sort((a, b) => a - b);
      const medianL = bgSamples[bgSamples.length >> 1] ?? 0;
      const blownRatio = medianL < 0.55 && blownTotal > 0 ? blownCollisionHits / blownTotal : 0;
      if (blownRatio > 0.018) {
        violations.push({ rule: 'visual-collision', severity: 'warning', message: `High-contrast blown highlights (${(blownRatio * 100).toFixed(1)}%) on dark ground suggest glare or overlapping elements` });
        score -= 0.16;
      }
    }
    let partialRightEdgeSlice = false;
    if (img.width >= 120 && img.height >= 120) {
      const rightLum = (x: number, y: number): number => {
        const i = (y * img.width + x) * 4;
        return (0.2126 * img.data[i]! + 0.7152 * img.data[i + 1]! + 0.0722 * img.data[i + 2]!) / 255;
      };
      const rightCol: number[] = [];
      let rHorizDisc = 0;
      for (let y = 4; y < img.height - 4; y += 1) {
        const edge = rightLum(img.width - 2, y);
        rightCol.push(edge);
        if (Math.abs(edge - rightLum(img.width - 10, y)) > 0.16 || Math.abs(edge - rightLum(img.width - 14, y)) > 0.16) {
          rHorizDisc += 1;
        }
      }
      const sortedR = [...rightCol].sort((a, b) => a - b);
      const rMed = sortedR[sortedR.length >> 1] ?? 0;
      const rDev = rightCol.filter((v) => Math.abs(v - rMed) > 0.20).length / Math.max(1, rightCol.length);
      let rJumps = 0;
      for (let i = 1; i < rightCol.length; i += 1) {
        if (Math.abs(rightCol[i]! - rightCol[i - 1]!) > 0.14) rJumps += 1;
      }
      const rHorizRatio = rHorizDisc / Math.max(1, rightCol.length);
      partialRightEdgeSlice = rDev >= 0.03 && rDev <= 0.45 && rJumps >= 2 && rHorizRatio >= 0.025;
    }
    const fineEdgeRatio = fineEdgeClipTotal > 0 ? fineEdgeClipHits / fineEdgeClipTotal : 0;
    const canMeasureBorder = img.width >= 32 && img.height >= 32 && gw >= 16 && gh >= 16;
    const innerW = Math.max(0, gw - 2 - 2 * marginX);
    const innerH = Math.max(0, gh - 2 - 2 * marginY);
    const borderCellFraction = 1 - (innerW * innerH) / interiorCount;
    const borderThreshold = Math.max(0.28, borderCellFraction + 0.12);
    const borderRatio = canMeasureBorder && salTotal > 0 ? borderSal / salTotal : 0;
    if ((canMeasureBorder && borderRatio > borderThreshold) || fineEdgeRatio > 0.06 || partialRightEdgeSlice) {
      violations.push({ rule: 'edge-clipping', severity: 'warning', message: `Border saliency ${(borderRatio * 100).toFixed(1)}% / cut ratio ${(fineEdgeRatio * 100).toFixed(1)}% suggests edge clipping` });
      score -= 0.22;
    }
    if (salTotal > 0) {
      const cx = wx / salTotal;
      const cy = wy / salTotal;
      const balanceOffset = Math.hypot(cx - 0.5, cy - 0.5);
      // Intentional asymmetric focal offset (0.05..0.34) scores highest; dead-center monotony earns no bonus.
      if (balanceOffset >= 0.05 && balanceOffset <= 0.34) score += 0.15;
      else if (balanceOffset > 0.36) {
        violations.push({ rule: 'off-balance-layout', severity: 'warning', message: `Focal mass offset ${(balanceOffset * 100).toFixed(1)}% pulls too close to one edge` });
        score -= 0.15;
      }
    }
    scoreTotal += Math.max(0, Math.min(1, score));
  }
  if (framesEvaluated === 0) return null;
  return { score: scoreTotal / framesEvaluated, violations };
}

function analyzeNonP5StaticLayout(code: string): { score: number; violations: AestheticViolation[] } | null {
  if (/<svg[^>]*\bviewBox\s*=\s*["']\s*[\d.-]+\s+[\d.-]+\s+([\d.]+)\s+([\d.]+)/i.test(code)) {
    const hasGroups = /<g[\s>]/i.test(code);
    const hasDefs = /<defs[\s>]/i.test(code);
    return { score: Math.min(1, 0.55 + (hasGroups ? 0.15 : 0) + (hasDefs ? 0.1 : 0)), violations: [] };
  }
  if (/THREE\.(?:Perspective|Orthographic)Camera\b/.test(code)) {
    const hasResize = /resize|setSize/.test(code);
    const hasPos = /camera\.position/.test(code);
    return { score: Math.min(1, 0.5 + (hasResize ? 0.15 : 0) + (hasPos ? 0.15 : 0)), violations: [] };
  }
  if (/\bu_resolution\b/.test(code) && /\bgl_FragCoord\b/.test(code)) {
    const aspectCorrected = /u_resolution\.y/.test(code);
    return { score: aspectCorrected ? 0.8 : 0.6, violations: [] };
  }
  if (/\bSinterCinema\.create\s*\(/.test(code)) {
    const hasLayers = /s\.layers\.(?:bg|mid|fg|hud)/.test(code);
    const hasActs = (code.match(/stage\.act\s*\(/g) ?? []).length >= 3;
    return { score: Math.min(1, 0.55 + (hasLayers ? 0.2 : 0) + (hasActs ? 0.15 : 0)), violations: [] };
  }
  return null;
}

export function analyzeLayout(
  code: string, constraints: DesignConstraints, media?: PerceptualMediaInput,
): AestheticReport {
  const pixelLayout = media?.frames?.length ? analyzePerceptualFramesLayout(media.frames) : null;
  const violations: AestheticViolation[] = [];
  const dims = extractCanvasDimensions(code);
  if (!dims) {
    if (pixelLayout) {
      const score = Math.round(pixelLayout.score * 1000) / 1000;
      const passed = pixelLayout.violations.every(v => v.severity !== 'error') && score >= constraints.general.minAestheticScore;
      return { score, violations: pixelLayout.violations, passed, timestamp: Date.now() };
    }
    const nonP5 = analyzeNonP5StaticLayout(code);
    if (nonP5) {
      const score = Math.round(nonP5.score * 1000) / 1000;
      const passed = nonP5.violations.every(v => v.severity !== 'error') && score >= constraints.general.minAestheticScore;
      return { score, violations: nonP5.violations, passed, timestamp: Date.now() };
    }
    return { score: 0.5, violations: [], passed: true, timestamp: Date.now(), applicable: false };
  }
  let score = 0.5;
  const positions = extractPositions(code, dims);
  const outOfBounds = positions.filter(p => p.x > dims.width || p.y > dims.height);
  if (outOfBounds.length > 0) {
    violations.push({
      rule: 'out-of-bounds',
      severity: 'warning',
      message: `${outOfBounds.length} position(s) exceed canvas bounds (${dims.width}x${dims.height})`,
    });
    score -= 0.15 * Math.min(outOfBounds.length, 3);
  }
  if (outOfBounds.length === 0 && hasAsymmetricThirdsComposition(code, dims, positions)) {
    score += 0.15;
  }
  if (pixelLayout) {
    score = score * 0.35 + pixelLayout.score * 0.65;
    violations.push(...pixelLayout.violations);
  }
  score = Math.max(0, Math.min(1, score));
  const passed = violations.every(v => v.severity !== 'error') && score >= constraints.general.minAestheticScore;
  return { score: Math.round(score * 1000) / 1000, violations, passed, timestamp: Date.now() };
}

export function analyzeLayoutLIR(
  tokens: LIRCodeToken[], constraints: DesignConstraints, visualIntent?: VisualMappingParams,
): AestheticReport {
  const violations: AestheticViolation[] = [];
  const setupToken = tokens.find(t => t.name === 'setup');
  let dims: CanvasDimensions | null = null;
  if (setupToken) dims = extractCanvasDimensions(setupToken.source);
  if (!dims) {
    for (const token of tokens) {
      dims = extractCanvasDimensions(token.source);
      if (dims) break;
    }
  }
  if (!dims) return { score: 0.5, violations: [], passed: true, timestamp: Date.now(), applicable: false };
  let score = 0.5;
  const drawToken = tokens.find(t => t.name === 'draw');
  const analysisSource = drawToken?.source ?? tokens.map(t => t.source).join('\n');
  const positions = extractPositions(analysisSource, dims);
  const outOfBounds = positions.filter(p => p.x > dims!.width || p.y > dims!.height);
  if (outOfBounds.length > 0) {
    violations.push({
      rule: 'out-of-bounds',
      severity: 'warning',
      message: `${outOfBounds.length} position(s) exceed canvas bounds (${dims!.width}x${dims!.height})`,
    });
    score -= 0.15 * Math.min(outOfBounds.length, 3);
  }
  if (outOfBounds.length === 0 && hasAsymmetricThirdsComposition(analysisSource, dims, positions)) {
    score += 0.15;
  }
  const maxNesting = Math.max(...tokens.map(t => t.metrics.nestingDepth));
  if (maxNesting >= 2 && maxNesting <= 5) score += 0.05;
  else if (maxNesting > 8) score -= 0.05;
  if (visualIntent?.composition?.balance !== undefined && positions.length > 1) {
    const inBounds = positions.filter(p => p.x <= dims!.width && p.y <= dims!.height);
    if (inBounds.length > 0) {
      const avgX = inBounds.reduce((s, p) => s + p.x, 0) / inBounds.length;
      const balanceDiff = Math.abs(avgX / dims!.width - visualIntent.composition.balance);
      if (balanceDiff < 0.2) score += 0.05;
    }
  }
  score = Math.max(0, Math.min(1, score));
  const passed = violations.every(v => v.severity !== 'error') && score >= constraints.general.minAestheticScore;
  return { score: Math.round(score * 1000) / 1000, violations, passed, timestamp: Date.now() };
}
