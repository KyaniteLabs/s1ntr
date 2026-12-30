import { CodeValidator } from '../core/CodeValidator.js';
import { Domain } from '../types/domains.js';
import type { Domain as PreviewDomain } from '../utils/htmlWrapper.js';
const VISUAL_FALLBACKS: Domain[] = [Domain.THREE, Domain.P5, Domain.HYDRA, Domain.GLSL];
const SVG_CUE = /\bsvg\b|\bvector\b|\blogo\b|\bicon\b|\bdiagram\b|\bcutfile\b|\bcnc\b|\bsticker\b/;
const BLENDER_CUE = /\bblender\b|\bbpy\b/;
const DATAVIZ_CUE = /\bd3(?:\.js)?\b|\bdata\s*viz(?:ualization|ualisation)?\b|\bdata\s+visuali[sz]ation\b/;
const NBE_CUE = /\bnbe\b|\bneural\s+bloom\b/;
const DATAMOSH_CUE = /\bdatamosh(?:ing|ed)?\b|\bi[-\s]?frame\s+strip|\bp[-\s]?frame\s+(?:bloom|smear|repeat|hold)\b|\bcodec\s+glitch\b/;
const CINEMA_CUE = /\bcode[\s-]+cinema\b|\bcode[\s-]+only\s+video\b|\bvideo\s+made\s+(?:entirely\s+)?(?:of|with)\s+code\b|\btitle\s+sequence\b|\bmotion\s+graphics\s+video\b|\bretro\s+video\b|\bcrt\s+video\b|\bvhs\s+video\b|\bsaul\s+bass\b|\bscanimate\b|\bdemoscene\b|\b16mm\s+film\b|\bsilent\s+film\b/;
export function hasExplicitCreativeDomainCue(prompt: string): boolean {
  const lower = prompt.toLowerCase();
  return /\bp5\.?js\b|\bp5js\b|\bp5\s+(sketch|code)\b|\bprocessing\b/.test(lower)
    || /\bthree\.js\b|\bthreejs\b|\bthree\s*js\b/.test(lower)
    || /\bshader\b|\bglsl\b|\bfragment\s+shader\b/.test(lower)
    || /\bstrudel\b|\btidal\b|\blive\s+coding\s+music\b/.test(lower)
    || /\bhydra\b|\bvideo\s+synth\b/.test(lower)
    || /\btone\.?js\b|\btonejs\b|\bweb\s*audio\b/.test(lower)
    || /\bkinetic\s+(typography|type|text|css)\b|\bcss\s+kinetic\b/.test(lower)
    || /\bascii\b|\btext\s*art\b/.test(lower)
    || SVG_CUE.test(lower) || BLENDER_CUE.test(lower) || DATAVIZ_CUE.test(lower) || NBE_CUE.test(lower) || DATAMOSH_CUE.test(lower) || CINEMA_CUE.test(lower);
}
export interface CreativeDomainRouteTruth { requestedDomain: Domain; selectedDomain: Domain; domains: Domain[]; promptDomainLocked: boolean; source: 'prompt' | 'inferred'; }
export function inferCreativeDomain(prompt: string): Domain {
  const lower = prompt.toLowerCase();
  const hasExplicitFrameworkCue = /\bthree\.js\b|\bthreejs\b|\b3d\b|\bwebgl\b|\bscene\b|\bcamera\b|\bmesh\b|\bgeometry\b|\bshader\b|\bglsl\b|\bstrudel\b|\bhydra\b|\btone\.?js\b|\btonejs\b|\bweb\s*audio\b/.test(lower);
  if (/\bp5\.?js\b|\bp5js\b|\bp5\s+sketch\b|\bp5\s+code\b/.test(lower)) return Domain.P5;
  if (BLENDER_CUE.test(lower)) return Domain.BLENDER;
  if (DATAMOSH_CUE.test(lower)) return Domain.DATAMOSH;
  if (CINEMA_CUE.test(lower)) return Domain.CINEMA;
  if (NBE_CUE.test(lower)) return Domain.NBE;
  if (DATAVIZ_CUE.test(lower)) return Domain.DATAVIZ;
  if (/\bsvg\b/.test(lower) || (!hasExplicitFrameworkCue && SVG_CUE.test(lower))) return Domain.SVG;
  if (!hasExplicitFrameworkCue && /\bkinetic\s+(typography|type|text|css)\b|\bcss\s+kinetic\b|\b(animated|moving|orbiting|spinning|pulsing)\s+(words?|letters?|typography|text|type)\b|\b(typography|text|type)\b.*\b(animated|moving|kinetic|orbiting|spinning|pulsing)\b/.test(lower)) { return Domain.KINETIC; }
  if (/\bshader\b|\bglsl\b|\bfragment\b|\bray\s*march\b|\bsdf\b/.test(lower)) return Domain.GLSL;
  if (/\bthree\.js\b|\bthreejs\b|\bthree\b|\b3d\b|\bwebgl\b|\bscene\b|\bcamera\b|\bmesh\b|\bgeometry\b|\borbit(?:ing)?\b/.test(lower)) { return Domain.THREE; }
  if (/\bstrudel\b|\btidal\b|\blive\s*coding\s*music\b/.test(lower)) return Domain.STRUDEL;
  if (/\bhydra\b|\bvideo\s*synth\b|\bkaleid\b/.test(lower)) return Domain.HYDRA;
  if (/\btone\.?js\b|\btonejs\b|\bweb\s*audio\b|\bsynth\b|\bdrone\b|\bsequencer\b/.test(lower)) return Domain.TONE;
  if (/\boscillator\b/.test(lower)) return Domain.HYDRA;
  if (/\bascii\b|\btext\s*art\b/.test(lower)) return Domain.ASCII;
  return Domain.P5;
}
export function buildCreativeDomainPlan(prompt: string): Domain[] {
  const primary = inferCreativeDomain(prompt);
  if (primary !== Domain.GENERIC && hasExplicitCreativeDomainCue(prompt)) { return [primary]; }
  const primaryPlan = primary === Domain.GENERIC ? VISUAL_FALLBACKS : [primary, ...VISUAL_FALLBACKS];
  return primaryPlan.filter((domain, index, all) => all.indexOf(domain) === index);
}
export function buildCreativeDomainRouteTruth(prompt: string): CreativeDomainRouteTruth {
  const requestedDomain = inferCreativeDomain(prompt);
  const domains = buildCreativeDomainPlan(prompt);
  const promptDomainLocked = requestedDomain !== Domain.GENERIC && hasExplicitCreativeDomainCue(prompt);
  return { requestedDomain, selectedDomain: domains[0] ?? requestedDomain, domains, promptDomainLocked, source: promptDomainLocked ? 'prompt' : 'inferred', };
}
const PREVIEW_TONE_PATTERN = /\bTone\.|tone(?:\.js|@|\.min\.js)|Tone\.Transport/i;
const PREVIEW_STRUDEL_PATTERN = /\bstrudel\b|\bsound\(|\bnote\(/i;
const PREVIEW_HYDRA_PATTERN = /\bosc\(|\bsrc\(|\bout\(/i;
const PREVIEW_THREE_PATTERN = /\bTHREE\.|import\s+.*\bthree\b|new\s+THREE\./;
const PREVIEW_P5_PATTERN = /\b(?:createCanvas|function\s+setup\s*\(|function\s+draw\s*\(|new\s+p5\s*\()/i;
const PREVIEW_GLSL_VOID_MAIN_PATTERN = /void\s+main\s*\(/;
const PREVIEW_GLSL_MAIN_IMAGE_PATTERN = /void\s+mainImage\s*\(/;
const PREVIEW_GLSL_FRAG_COLOR_PATTERN = /gl_FragColor|out\s+vec4\s+fragColor/;
const PREVIEW_GLSL_UNIFORM_PATTERN = /uniform\s+(vec2|vec3|vec4|float|int|mat)/;
const PREVIEW_GLSL_PRECISION_PATTERN = /\bprecision\s+(?:lowp|mediump|highp)\s+float\s*;/;
const PREVIEW_GLSL_BUILTIN_PATTERN = /\b(?:gl_FragCoord|iResolution|iTime|fragCoord|fragColor)\b/;
function isGlslPreviewCode(code: string): boolean {
  if (code.includes('function setup()') || code.includes('function draw()')) return false;
  let glslSignalCount = 0;
  if (code.includes('void main') || PREVIEW_GLSL_VOID_MAIN_PATTERN.test(code)) glslSignalCount += 1;
  if (code.includes('mainImage') || PREVIEW_GLSL_MAIN_IMAGE_PATTERN.test(code)) glslSignalCount += 1;
  if (code.includes('gl_FragColor') || code.includes('fragColor') || PREVIEW_GLSL_FRAG_COLOR_PATTERN.test(code)) glslSignalCount += 1;
  if (code.includes('uniform ') || PREVIEW_GLSL_UNIFORM_PATTERN.test(code)) glslSignalCount += 1;
  if ((code.includes('precision ') && code.includes(' float')) || PREVIEW_GLSL_PRECISION_PATTERN.test(code)) glslSignalCount += 1;
  if (code.includes('gl_FragCoord') || code.includes('iResolution') || code.includes('iTime') || PREVIEW_GLSL_BUILTIN_PATTERN.test(code)) glslSignalCount += 1;
  return glslSignalCount >= 2;
}
export function detectPreviewDomainForCode(code: string): PreviewDomain | undefined {
  if (PREVIEW_TONE_PATTERN.test(code)) return 'tone';
  if (PREVIEW_STRUDEL_PATTERN.test(code)) return 'strudel';
  if (PREVIEW_HYDRA_PATTERN.test(code)) return 'hydra';
  if (PREVIEW_THREE_PATTERN.test(code)) return 'three';
  if (PREVIEW_P5_PATTERN.test(code)) return 'p5';
  if (isGlslPreviewCode(code)) return 'shader';
  if (/\bSinterCinema\s*\.\s*create\s*\(|\b__sinterStep\b/.test(code)) return 'cinema';
  const detected = CodeValidator.detectDomain(code);
  if (detected === 'shader' || detected === 'three' || detected === 'hydra' || detected === 'tone' || detected === 'strudel' || detected === 'ascii' || detected === 'html' || detected === 'cinema' || detected === 'revideo' || detected === 'hyperframes') { return detected; }
  return undefined;
}
export function previewDomainForCode(code: string, requestedDomain: Domain): PreviewDomain {
  const detected = detectPreviewDomainForCode(code);
  if (detected) return detected;
  if (requestedDomain === Domain.THREE) return 'three';
  if (requestedDomain === Domain.GLSL || requestedDomain === Domain.SHADER || requestedDomain === Domain.WEBGL) return 'shader';
  if (requestedDomain === Domain.HYDRA) return 'hydra';
  if (requestedDomain === Domain.TONE) return 'tone';
  if (requestedDomain === Domain.KINETIC) return 'html';
  if (requestedDomain === Domain.STRUDEL || requestedDomain === Domain.MUSIC) return 'strudel';
  if (requestedDomain === Domain.ASCII) return 'ascii';
  if (requestedDomain === Domain.CINEMA) return 'cinema';
  return 'p5';
}
export interface GeneratedDomainValidation { ok: boolean; requested: Domain; detected: PreviewDomain; expected: PreviewDomain[]; message?: string; }
export function expectedPreviewDomainsForCreativeDomain(domain: Domain): PreviewDomain[] {
  if (domain === Domain.THREE) return ['three'];
  if (domain === Domain.GLSL || domain === Domain.SHADER || domain === Domain.WEBGL) return ['shader'];
  if (domain === Domain.HYDRA) return ['hydra'];
  if (domain === Domain.TONE) return ['tone'];
  if (domain === Domain.STRUDEL || domain === Domain.MUSIC) return ['strudel'];
  if (domain === Domain.KINETIC) return ['html'];
  if (domain === Domain.ASCII) return ['ascii'];
  if (domain === Domain.CINEMA) return ['cinema'];
  if (domain === Domain.P5) return ['p5'];
  return ['p5', 'three', 'shader', 'hydra', 'tone', 'strudel', 'ascii', 'html'];
}
export function validateGeneratedDomainForRequest(code: string, requestedDomain: Domain): GeneratedDomainValidation {
  const detected = previewDomainForCode(code, requestedDomain);
  const expected = expectedPreviewDomainsForCreativeDomain(requestedDomain);
  const ok = expected.includes(detected);
  return {
    ok,
    requested: requestedDomain,
    detected,
    expected,
    message: ok
      ? undefined
      : `Domain mismatch: requested ${requestedDomain}, generated ${detected}; expected ${expected.join(' or ')}`,
  };
}
