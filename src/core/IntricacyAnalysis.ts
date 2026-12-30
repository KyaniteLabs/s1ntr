import { stripJsCommentsSafe } from './validators/types.js';

export interface IntricacyReport {
  readonly domain: string;
  readonly score: number;
  readonly passed: boolean;
  readonly threshold: number;
  readonly lineCount: number;
  readonly layerSignals: number;
  readonly temporalSignals: number;
  readonly microDetailSignals: number;
  readonly colorSignals: number;
  readonly deficits: readonly string[];
  readonly elevationDirective: string;
}

const DOMAIN_THRESHOLDS: Readonly<Record<string, number>> = Object.freeze({
  cinema: 0.62,
  p5: 0.50,
  three: 0.52,
  shader: 0.48,
  glsl: 0.48,
  hydra: 0.45,
  svg: 0.42,
  kinetic: 0.46,
  html: 0.46,
  freeform: 0.48,
  custom: 0.48,
});

function countMatches(text: string, pattern: RegExp): number {
  return (text.match(pattern) ?? []).length;
}

function stripPythonComments(source: string): string {
  let out = '';
  let i = 0;
  while (i < source.length) {
    const ch = source[i]!;
    if (source.startsWith('"""', i) || source.startsWith("'''", i)) {
      const q = source.slice(i, i + 3);
      out += q;
      i += 3;
      while (i < source.length && !source.startsWith(q, i)) {
        if (source[i] === '\\' && i + 1 < source.length) { out += source.slice(i, i + 2); i += 2; continue; }
        out += source[i]!;
        i += 1;
      }
      if (source.startsWith(q, i)) { out += q; i += 3; }
      continue;
    }
    if (ch === '"' || ch === "'") {
      out += ch;
      i += 1;
      while (i < source.length && source[i] !== ch) {
        if (source[i] === '\\' && i + 1 < source.length) { out += source.slice(i, i + 2); i += 2; continue; }
        if (source[i] === '\n') break;
        out += source[i]!;
        i += 1;
      }
      if (source[i] === ch) { out += ch; i += 1; }
      continue;
    }
    if (ch === '#') {
      while (i < source.length && source[i] !== '\n') i += 1;
      continue;
    }
    out += ch;
    i += 1;
  }
  return out;
}

function stripSourceComments(source: string, domain: string): string {
  if (domain === 'blender') return stripPythonComments(source);
  if (domain === 'svg' || domain === 'html' || domain === 'kinetic' || /^\s*(?:<!doctype|<html|<svg)/i.test(source)) {
    return source
      .replace(/<!--[\s\S]*?-->/g, ' ')
      .replace(/(<script\b[^>]*>)([\s\S]*?)(<\/script>)/gi, (_m, open: string, body: string, close: string) => `${open}${stripJsCommentsSafe(body)}${close}`)
      .replace(/(<style\b[^>]*>)([\s\S]*?)(<\/style>)/gi, (_m, open: string, body: string, close: string) => `${open}${body.replace(/\/\*[\s\S]*?\*\//g, ' ')}${close}`);
  }
  return stripJsCommentsSafe(source);
}

export function analyzeCodeIntricacy(code: string, rawDomain: string): IntricacyReport {
  const domain = String(rawDomain ?? '').trim().toLowerCase() || 'unknown';
  const threshold = DOMAIN_THRESHOLDS[domain] ?? 0.45;
  const source = typeof code === 'string' ? code : '';
  // Strip comments before counting lines or signals so comment stuffing cannot inflate scores.
  const executable = stripSourceComments(source, domain);
  const nonEmptyLines = executable
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter((l) => l.length > 0 && !l.startsWith('*'));
  const lineCount = nonEmptyLines.length;

  if (lineCount === 0) {
    return {
      domain,
      score: 0,
      passed: false,
      threshold,
      lineCount: 0,
      layerSignals: 0,
      temporalSignals: 0,
      microDetailSignals: 0,
      colorSignals: 0,
      deficits: ['empty source artifact'],
      elevationDirective: 'Write a complete, runnable artifact with Macro/Meso/Micro spatial layers and phased motion.',
    };
  }

  const layerSignals = countMatches(
    executable,
    /\blayers?\.(?:bg|mid|fg|hud)\b|\b(?:push|pop|save|restore)\s*\(|\bbeginGroup\b|\bcreateGraphics\b|\b<g\b|\b<defs\b|\b<clipPath\b|\b<filter\b|\bMesh(?:Standard|Physical)Material\b|\bInstancedMesh\b|\bShaderMaterial\b|\b\.layer\s*\(|\b\.mask\s*\(|\bstage\.act\s*\(/gi,
  );
  const temporalSignals = countMatches(
    executable,
    /\bstage\.act\s*\(|\bstage\.optics\s*\(|\bease\.\w+|\bMath\.(?:sin|cos)\s*\(|\bu_time\b|\bmillis\s*\(|\bframeCount\b|\brequestAnimationFrame\b|\b@keyframes\b|\bs\.p\b|\bstate\.p\b|\blocalT\b|\bbeatPhase\b|\btransition\s*:|\beuclid\s*:|\barcSwell\b|\b\.every\s*\(|\b\.slow\s*\(/gi,
  );
  const microDetailSignals = countMatches(
    executable,
    /\b(?:circle|rect|line|arc|point|curveVertex|bezierVertex|beginShape)\s*\(|\bnoise\s*\(|\bfbm\s*\(|\bridge\s*\(|\bcurl\s*\(|\bdraw\.(?:cutoutPolygon|phosphorPath|lissajous|bauhausGrid|swissTitle|blueprintDimension|crossHatch|reticle|halftoneField|scanimateRibbon|copperBars|starfield3D|perspectiveGrid|ornamentGuilloche|contourLines|fieldStreamlines|project3D|wireframeSolid|layeredPlate|kineticType)\b|\bSinterFlow\b|\bSinterLook\b|\bSinterMusic\b|\bshadowBlur\b|\bsetLineDash\b|\bstrokeWeight\b|\bcreateLinearGradient\b|\bcreateRadialGradient\b|\b<linearGradient\b|\b<radialGradient\b|\bsmoothstep\b|\bfract\b|\b(?:Directional|Point|Spot|Hemisphere)Light\b|\b(?:fm|pluck|warm-pad|bell)\b/gi,
  );
  const colorSignals = countMatches(
    executable,
    /#[0-9a-fA-F]{3,8}\b|\brgba?\s*\(|\bhsla?\s*\(|\boklch\s*\(|\bpaletteTools\b|\bculori\b|\b0x[0-9a-fA-F]{6}\b|\bcolorama\b|\b\.color\s*\(/gi,
  );

  const actCount = countMatches(executable, /\.act\s*\(/g);
  const hasAudioScore = /\bstage\.score\s*\(|\b__sinterRenderWav\b/.test(executable);

  const lengthScore = Math.min(1, lineCount / (domain === 'cinema' ? 95 : domain === 'svg' ? 28 : 55));
  const layerScore = Math.min(1, layerSignals / (domain === 'cinema' ? 8 : 4));
  const temporalScore = domain === 'svg'
    ? 1
    : Math.min(1, (temporalSignals + (domain === 'cinema' ? actCount * 2 : 0)) / (domain === 'cinema' ? 12 : 5));
  const microScore = Math.min(1, microDetailSignals / (domain === 'cinema' ? 8 : 5));
  const colorScore = Math.min(1, colorSignals / 5);
  const bonus = domain === 'cinema' && hasAudioScore ? 0.08 : 0;

  const rawScore = lengthScore * 0.20 + layerScore * 0.25 + temporalScore * 0.20 + microScore * 0.25 + colorScore * 0.10 + bonus;
  const score = Math.round(Math.min(1, rawScore) * 1000) / 1000;

  const deficits: string[] = [];
  if (layerScore < 0.65) {
    deficits.push(domain === 'cinema'
      ? 'add distinct bg, mid, fg, and hud layer drawing across every act'
      : 'add at least 3 distinct depth/composition layers (ground, structural mid-layer, hero foreground)');
  }
  if (domain !== 'svg' && temporalScore < 0.6) {
    deficits.push(domain === 'cinema'
      ? 'add 3+ distinct acts with eased transitions and multi-rate secondary motion'
      : 'add multi-rate phased/eased motion (distinct primary, secondary, and micro cadences)');
  }
  if (microScore < 0.6) {
    deficits.push('add fine micro-detail craftsmanship (secondary geometry, procedural texture/noise, ticks, hatching, gradients, or specular rim highlights)');
  }
  if (colorScore < 0.6) {
    deficits.push('commit to a richer controlled palette (3 related hues + 1 high-contrast accent with stops/gradients)');
  }
  if (domain === 'cinema' && actCount < 3) {
    deficits.push(`expand from ${actCount} act(s) to 3+ distinct narrative acts (Establish -> Development -> Climax/Resolution)`);
  }
  if (domain === 'cinema' && !hasAudioScore) {
    deficits.push('add a declarative stage.score({...}) soundtrack so the rendered MP4 includes procedural audio');
  }
  if (lengthScore < 0.55) {
    deficits.push('deepen structural geometry and secondary articulation instead of a sparse minimal sketch');
  }

  const passed = score >= threshold && (domain !== 'cinema' || actCount >= 2);
  const elevationDirective = passed
    ? (deficits.length === 0
      ? 'Craft intricacy meets the multi-scale bar.'
      : `Craft intricacy passed (${score.toFixed(2)} >= ${threshold.toFixed(2)}); optional refinements: ${deficits.join('; ')}.`)
    : `CRAFT ELEVATION NEEDED (intricacy ${score.toFixed(2)} < ${threshold.toFixed(2)}): ${deficits.join('; ')}.`;

  return {
    domain,
    score,
    passed,
    threshold,
    lineCount,
    layerSignals,
    temporalSignals,
    microDetailSignals,
    colorSignals,
    deficits,
    elevationDirective,
  };
}
