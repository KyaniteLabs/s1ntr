import type { GeneratorResult } from '../GeneratorRegistry.js';
import { scriptString } from '../../utils/scriptEmbed.js';
import { engineLayerCss, engineRuntimeScript } from '../engine/EngineRuntime.js';
import { parseJsFast } from '../../core/validators/types.js';
export interface NbeCascadeLayer { freq: number; amp: number; phaseX: number; phaseY: number; speed: number; }
export type NbeCascadeWeights = NbeCascadeLayer[];
export type NbeWeightPreset = | 'aurora' | 'magma' | 'abyss' | 'parchment' | 'glacier' | 'cobalt' | 'vermilion' | 'moss';
export interface NbePalette { id: string; stops: Array<[number, [number, number, number]]>; }
export interface NbeWeightSet { weights: NbeCascadeWeights; palette: NbePalette; }
const AURORA: NbeWeightSet = { weights: [ { freq: 0.6, amp: 0.9, phaseX: 0.0, phaseY: 0.5, speed: 0.15 }, { freq: 1.3, amp: 0.6, phaseX: 1.1, phaseY: 2.0, speed: 0.27 }, { freq: 2.7, amp: 0.35, phaseX: 2.4, phaseY: 0.8, speed: 0.41 }, { freq: 5.1, amp: 0.18, phaseX: 3.3, phaseY: 4.1, speed: 0.63 }, ], palette: { id: 'aurora', stops: [[0.0, [3, 10, 24]], [0.35, [8, 48, 64]], [0.6, [18, 120, 110]], [0.82, [120, 230, 170]], [1.0, [220, 255, 235]],], }, };
const MAGMA: NbeWeightSet = { weights: [ { freq: 0.5, amp: 1.0, phaseX: 0.4, phaseY: 1.2, speed: 0.12 }, { freq: 1.1, amp: 0.7, phaseX: 2.2, phaseY: 0.3, speed: 0.24 }, { freq: 2.3, amp: 0.4, phaseX: 0.9, phaseY: 3.1, speed: 0.39 }, { freq: 4.4, amp: 0.2, phaseX: 5.0, phaseY: 1.7, speed: 0.58 }, ], palette: { id: 'magma', stops: [[0.0, [12, 4, 8]], [0.35, [70, 14, 22]], [0.6, [190, 54, 28]], [0.82, [240, 160, 48]], [1.0, [255, 240, 180]],], }, };
const ABYSS: NbeWeightSet = { weights: [ { freq: 0.7, amp: 0.85, phaseX: 1.5, phaseY: 0.2, speed: 0.1 }, { freq: 1.6, amp: 0.55, phaseX: 0.6, phaseY: 2.8, speed: 0.22 }, { freq: 3.0, amp: 0.3, phaseX: 3.7, phaseY: 1.0, speed: 0.37 }, { freq: 5.8, amp: 0.15, phaseX: 2.1, phaseY: 5.2, speed: 0.55 }, ], palette: { id: 'abyss', stops: [[0.0, [2, 2, 12]], [0.35, [16, 12, 60]], [0.6, [60, 40, 150]], [0.82, [150, 90, 220]], [1.0, [220, 200, 255]],], }, };
const PARCHMENT: NbeWeightSet = { weights: [ { freq: 0.55, amp: 0.8, phaseX: 0.3, phaseY: 1.4, speed: 0.11 }, { freq: 1.25, amp: 0.5, phaseX: 1.9, phaseY: 0.7, speed: 0.21 }, { freq: 2.5, amp: 0.28, phaseX: 3.1, phaseY: 2.2, speed: 0.34 }, { freq: 4.8, amp: 0.14, phaseX: 0.8, phaseY: 4.5, speed: 0.5 }, ], palette: { id: 'parchment', stops: [[0.0, [244, 238, 224]], [0.35, [202, 182, 148]], [0.62, [132, 92, 62]], [0.84, [64, 42, 34]], [1.0, [20, 16, 18]],], }, };
const GLACIER: NbeWeightSet = { weights: [ { freq: 0.65, amp: 0.85, phaseX: 0.9, phaseY: 0.2, speed: 0.12 }, { freq: 1.4, amp: 0.52, phaseX: 2.5, phaseY: 1.6, speed: 0.23 }, { freq: 2.9, amp: 0.29, phaseX: 0.4, phaseY: 3.8, speed: 0.36 }, { freq: 5.4, amp: 0.15, phaseX: 4.2, phaseY: 1.1, speed: 0.52 }, ], palette: { id: 'glacier', stops: [[0.0, [8, 20, 36]], [0.35, [22, 68, 108]], [0.62, [74, 152, 198]], [0.84, [176, 226, 246]], [1.0, [242, 252, 255]],], }, };
const COBALT: NbeWeightSet = { weights: [ { freq: 0.52, amp: 0.95, phaseX: 1.2, phaseY: 0.8, speed: 0.16 }, { freq: 1.18, amp: 0.62, phaseX: 0.5, phaseY: 2.7, speed: 0.29 }, { freq: 2.45, amp: 0.34, phaseX: 3.9, phaseY: 1.4, speed: 0.43 }, { freq: 4.9, amp: 0.17, phaseX: 2.0, phaseY: 4.8, speed: 0.61 }, ], palette: { id: 'cobalt', stops: [[0.0, [4, 10, 30]], [0.35, [14, 38, 118]], [0.62, [34, 96, 214]], [0.84, [96, 186, 252]], [1.0, [224, 244, 255]],], }, };
const VERMILION: NbeWeightSet = { weights: [ { freq: 0.58, amp: 0.92, phaseX: 0.7, phaseY: 1.8, speed: 0.14 }, { freq: 1.32, amp: 0.64, phaseX: 2.8, phaseY: 0.6, speed: 0.26 }, { freq: 2.65, amp: 0.36, phaseX: 1.5, phaseY: 3.4, speed: 0.4 }, { freq: 5.0, amp: 0.19, phaseX: 4.7, phaseY: 2.1, speed: 0.57 }, ], palette: { id: 'vermilion', stops: [[0.0, [18, 6, 14]], [0.35, [104, 20, 42]], [0.62, [214, 58, 52]], [0.84, [252, 148, 92]], [1.0, [255, 232, 208]],], }, };
const MOSS: NbeWeightSet = { weights: [ { freq: 0.62, amp: 0.88, phaseX: 1.8, phaseY: 0.4, speed: 0.13 }, { freq: 1.38, amp: 0.56, phaseX: 0.9, phaseY: 2.3, speed: 0.24 }, { freq: 2.8, amp: 0.31, phaseX: 3.2, phaseY: 1.2, speed: 0.38 }, { freq: 5.3, amp: 0.16, phaseX: 1.4, phaseY: 4.9, speed: 0.54 }, ], palette: { id: 'moss', stops: [[0.0, [6, 16, 12]], [0.35, [18, 58, 42]], [0.62, [46, 128, 76]], [0.84, [138, 208, 126]], [1.0, [228, 248, 212]],], }, };
const PRESETS: Record<NbeWeightPreset, NbeWeightSet> = { aurora: AURORA, magma: MAGMA, abyss: ABYSS, parchment: PARCHMENT, glacier: GLACIER, cobalt: COBALT, vermilion: VERMILION, moss: MOSS, };
function selectPresetFromPrompt(prompt: string): NbeWeightPreset {
  if (/\b(?:magma|lava|ember|fire|flame|volcan\w*|molten|furnace|inferno)\b/i.test(prompt)) return 'magma';
  if (/\b(?:abyss|void|midnight|cosmos|nebula|violet|amethyst|deep\s+space)\b/i.test(prompt)) return 'abyss';
  if (/\b(?:parchment|paper|sumi|calligraph\w*|ivory|cream|high[- ]key|daylight|sand)\b/i.test(prompt)) return 'parchment';
  if (/\b(?:glacier|ice|frost|arctic|snow|crystal|winter|frozen)\b/i.test(prompt)) return 'glacier';
  if (/\b(?:cobalt|ocean|sea|tide|marine|sapphire|indigo|wave|current)\b/i.test(prompt)) return 'cobalt';
  if (/\b(?:vermilion|crimson|scarlet|sunset|coral|rose|blossom|ruby)\b/i.test(prompt)) return 'vermilion';
  if (/\b(?:moss|forest|jade|emerald|fern|botanical|canopy|lichen|grove)\b/i.test(prompt)) return 'moss';
  if (/\b(?:aurora|polar|boreal|neon)\b/i.test(prompt)) return 'aurora';
  // Hash unmatched prompts across distinct mineral/ink presets instead of always aurora-on-#030a18.
  const fallbackPool: readonly NbeWeightPreset[] = ['parchment', 'cobalt', 'glacier', 'vermilion', 'moss', 'magma'];
  let h = 2166136261;
  for (let i = 0; i < prompt.length; i++) { h ^= prompt.charCodeAt(i); h = Math.imul(h, 16777619); }
  return fallbackPool[(h >>> 0) % fallbackPool.length]!;
}
export interface NbeInitialParams { gridWidth: number; gridHeight: number; damping: number; inject: number; seed: number; }
export interface NbeLook { emitters: Array<[number, number]>; swirl: number; glow: number; speed: number; }
export interface NbeGeneratorParams {
  weights?: NbeWeightPreset | NbeWeightSet;
  initialParams?: Partial<NbeInitialParams>;
  convergenceSteps?: number;
  look?: Partial<NbeLook>;
  fieldLaw?: string;
  reason?: string;
}
const ALLOWED_FIELD_VARS = new Set(['nx', 'ny', 't', 'r', 'theta', 'dens', 'Math']);
const ALLOWED_MATH_CONSTANTS = new Set(['PI', 'E', 'SQRT2']);
const ALLOWED_MATH_FUNCTIONS = new Set(['sin', 'cos', 'tan', 'asin', 'acos', 'atan', 'atan2', 'sinh', 'cosh', 'tanh', 'exp', 'log', 'sqrt', 'cbrt', 'abs', 'pow', 'min', 'max', 'floor', 'ceil', 'round', 'sign', 'hypot']);
const ALLOWED_FIELD_NODES = new Set(['NumericLiteral', 'Identifier', 'BinaryExpression', 'LogicalExpression', 'UnaryExpression', 'ConditionalExpression', 'ArrayExpression', 'CallExpression', 'MemberExpression',]);
const ALLOWED_BINARY_OPS = new Set(['+', '-', '*', '/', '%', '**', '<', '<=', '>', '>=', '==', '!=', '===', '!==', '&', '|', '^', '<<', '>>', '>>>']);
const ALLOWED_LOGICAL_OPS = new Set(['&&', '||', '??']);
const ALLOWED_UNARY_OPS = new Set(['+', '-', '!', '~']);
export function validateNbeFieldLaw(expr: string): { valid: true; normalized: string } | { valid: false; error: string } {
  const trimmed = String(expr ?? '').trim();
  if (!trimmed) return { valid: false, error: 'fieldLaw is empty' };
  if (trimmed.length > 600) return { valid: false, error: 'fieldLaw exceeds 600 characters' };
  if (/\/\*|\*\/|\/\/|<!--|-->|<\/script/i.test(trimmed)) {
    return { valid: false, error: 'fieldLaw disallows comments and script-closing sequences' };
  }
  let ast: ReturnType<typeof parseJsFast>;
  try {
    ast = parseJsFast(`(${trimmed})`, { sourceType: 'script' });
  } catch (err) {
    return { valid: false, error: `fieldLaw parse error: ${err instanceof Error ? err.message : String(err)}` };
  }
  if (Array.isArray((ast as { comments?: unknown[] }).comments) && ((ast as { comments?: unknown[] }).comments?.length ?? 0) > 0) {
    return { valid: false, error: 'fieldLaw disallows comments' };
  }
  const body = ast.program.body;
  if (body.length !== 1 || body[0].type !== 'ExpressionStatement' || body[0].expression.type !== 'ArrayExpression' || body[0].expression.elements.length !== 2) { return { valid: false, error: 'fieldLaw must be a 2-element array expression [dvx, dvy]' }; }
  const stack: Array<Record<string, unknown>> = [body[0].expression as unknown as Record<string, unknown>];
  while (stack.length > 0) {
    const node = stack.pop()!;
    const type = String(node.type ?? '');
    if (!ALLOWED_FIELD_NODES.has(type)) {
      return { valid: false, error: `fieldLaw disallows AST node "${type}"` };
    }
    if (type === 'Identifier') {
      const name = String(node.name ?? '');
      if (!ALLOWED_FIELD_VARS.has(name)) {
        return { valid: false, error: `fieldLaw disallows identifier "${name}"` };
      }
      continue;
    }
    if (type === 'MemberExpression') {
      const obj = node.object as Record<string, unknown> | undefined;
      const prop = node.property as Record<string, unknown> | undefined;
      const propName = String(prop?.name ?? '');
      if (node.computed || obj?.type !== 'Identifier' || obj?.name !== 'Math' || prop?.type !== 'Identifier' || (!ALLOWED_MATH_CONSTANTS.has(propName) && !ALLOWED_MATH_FUNCTIONS.has(propName))) { return { valid: false, error: 'fieldLaw only permits Math.<function|constant> member access' }; }
      continue;
    }
    if (type === 'CallExpression') {
      const callee = node.callee as Record<string, unknown> | undefined;
      const calleeObj = callee?.object as Record<string, unknown> | undefined;
      const calleeProp = callee?.property as Record<string, unknown> | undefined;
      if (callee?.type !== 'MemberExpression' || callee.computed || calleeObj?.type !== 'Identifier' || calleeObj?.name !== 'Math' || calleeProp?.type !== 'Identifier' || !ALLOWED_MATH_FUNCTIONS.has(String(calleeProp?.name ?? ''))) { return { valid: false, error: 'fieldLaw only permits calling Math.* functions (constants like Math.PI cannot be called)' }; }
      stack.push(callee);
      for (const arg of (node.arguments as Array<Record<string, unknown>>) ?? []) stack.push(arg);
      continue;
    }
    if (type === 'BinaryExpression') {
      const op = String(node.operator ?? '');
      if (!ALLOWED_BINARY_OPS.has(op)) return { valid: false, error: `fieldLaw disallows binary operator "${op}"` };
      stack.push(node.left as Record<string, unknown>, node.right as Record<string, unknown>);
      continue;
    }
    if (type === 'LogicalExpression') {
      const op = String(node.operator ?? '');
      if (!ALLOWED_LOGICAL_OPS.has(op)) return { valid: false, error: `fieldLaw disallows logical operator "${op}"` };
      stack.push(node.left as Record<string, unknown>, node.right as Record<string, unknown>);
      continue;
    }
    if (type === 'UnaryExpression') {
      const op = String(node.operator ?? '');
      if (!ALLOWED_UNARY_OPS.has(op)) return { valid: false, error: `fieldLaw disallows unary operator "${op}"` };
      stack.push(node.argument as Record<string, unknown>);
      continue;
    }
    if (type === 'ArrayExpression') {
      for (const el of (node.elements as Array<Record<string, unknown> | null>) ?? []) {
        if (!el) return { valid: false, error: 'fieldLaw disallows sparse array holes' };
        stack.push(el);
      }
      continue;
    }
    for (const key of ['left', 'right', 'test', 'consequent', 'alternate']) {
      const child = node[key];
      if (child && typeof child === 'object') stack.push(child as Record<string, unknown>);
    }
  }
  return { valid: true, normalized: trimmed };
}
const DEFAULT_INITIAL: NbeInitialParams = { gridWidth: 288, gridHeight: 180, damping: 0.992, inject: 0.28, seed: 1337, };
const DEFAULT_LOOK: NbeLook = { emitters: [[0.28, 0.42], [0.72, 0.58], [0.52, 0.26], [0.46, 0.74]], swirl: 0.52, glow: 0.66, speed: 1.15 };
const DEFAULT_CONVERGENCE_STEPS = 600;
const MIN_CONVERGENCE_STEPS = 1;
const MAX_CONVERGENCE_STEPS = 10_000;
function clampConvergenceSteps(n: number): number {
  if (!Number.isFinite(n)) return DEFAULT_CONVERGENCE_STEPS;
  return Math.min(MAX_CONVERGENCE_STEPS, Math.max(MIN_CONVERGENCE_STEPS, Math.trunc(n)));
}
function resolveWeightSet(weights?: NbeWeightPreset | NbeWeightSet, prompt = ''): NbeWeightSet {
  if (!weights) return PRESETS[selectPresetFromPrompt(prompt)];
  if (typeof weights === 'string') return Object.hasOwn(PRESETS, weights) ? PRESETS[weights] : PRESETS.aurora;
  return { weights: weights.weights, palette: weights.palette ?? PRESETS.aurora.palette, };
}
export class NbeGenerator {
  readonly domain = 'nbe' as const;
  generate(prompt: string, params: NbeGeneratorParams = {}): GeneratorResult {
    const weightSet = resolveWeightSet(params.weights, prompt);
    const initial: NbeInitialParams = { ...DEFAULT_INITIAL, ...params.initialParams };
    const convergenceSteps = clampConvergenceSteps(params.convergenceSteps ?? DEFAULT_CONVERGENCE_STEPS,);
    const look: NbeLook = { ...DEFAULT_LOOK, ...params.look };
    const checkedLaw = params.fieldLaw ? validateNbeFieldLaw(params.fieldLaw) : null;
    const fieldLaw = checkedLaw?.valid ? checkedLaw.normalized : undefined;
    const code = this.renderHtml({ prompt, weightSet, initial, convergenceSteps, look, fieldLaw, });
    return {
      code,
      model: fieldLaw ? 'nbe-neural-field+llm-law' : 'nbe-neural-field',
      thinking: [
        `NBE render for prompt: "${prompt.slice(0, 120)}".`,
        `cascade preset="${weightSet.palette.id}" (${weightSet.weights.length} layers),`,
        `grid=${initial.gridWidth}x${initial.gridHeight}, damping=${initial.damping},`,
        `${look.emitters.length} emitter(s), swirl=${look.swirl}, glow=${look.glow},`,
        fieldLaw ? `fieldLaw="${fieldLaw}",` : 'fieldLaw=none,',
        `convergence after ${convergenceSteps} steps.`,
        params.reason ? `Chosen because: ${params.reason}` : 'Settings not model-chosen (library defaults).',
      ].join(' '),
    };
  }
  private renderHtml(args: { prompt: string; weightSet: NbeWeightSet; initial: NbeInitialParams; convergenceSteps: number; look: NbeLook; fieldLaw?: string; }): string {
    const { prompt, weightSet, initial, convergenceSteps, look, fieldLaw } = args;
    const safeScriptJson = (v: unknown): string => JSON.stringify(v).replace(/</g, '\\u003c').replace(/\u2028/g, '\\u2028').replace(/\u2029/g, '\\u2029');
    const cascadeJson = safeScriptJson(weightSet.weights);
    const paletteJson = safeScriptJson(weightSet.palette);
    const initialJson = safeScriptJson(initial);
    const lookJson = safeScriptJson(look);
    const baseRgb = weightSet.palette.stops[0]?.[1] ?? [4, 6, 10];
    const baseBg = `rgb(${baseRgb[0]}, ${baseRgb[1]}, ${baseRgb[2]})`;
    return `<!DOCTYPE html>
<html lang="en" data-sinter-engine="nbe">
<head>
<meta charset="utf-8" />
<meta name="viewport" content="width=device-width, initial-scale=1" />
<title>S1NTR nbe</title>
<style>
  html, body { margin: 0; padding: 0; height: 100%; background: ${baseBg}; overflow: hidden; }
  #stage { display: block; width: 100vw; height: 100vh; image-rendering: auto; }
  ${engineLayerCss()}
</style>
</head>
<body>
<canvas id="stage"></canvas>
<!--
  nbe_render.html — produced by NbeGenerator (domain: 'nbe').
  Prompt: ${prompt.replace(/--!?>/g, '--&gt;')}
  Convergence contract: posts window.postMessage('nbe:converged', '*') once after
  ${convergenceSteps} simulation steps, and sets window.sinterEngine.state = 'ready'.
-->
<script>${engineRuntimeScript({ id: 'nbe', readyMessage: null })}</script>
<script>
(function () {
  'use strict';
  // --- Embedded cascade neural-field weights (parameterize the velocity field) ---
  var CASCADE = ${cascadeJson};
  var PALETTE = ${paletteJson};
  var INITIAL = ${initialJson};
  var CONVERGENCE_STEPS = ${convergenceSteps};
  var PROMPT = ${scriptString(prompt)};
  var LOOK = ${lookJson};
  var FIELD_LAW = ${fieldLaw ? `function (nx, ny, t, r, theta, dens) { return (${fieldLaw}); }` : 'null'};
  var E = window.sinterEngine;

  var W = INITIAL.gridWidth, H = INITIAL.gridHeight;
  var canvas = document.getElementById('stage');
  canvas.width = W; canvas.height = H;
  var ctx = canvas.getContext('2d');
  if (!ctx) { E.fail('2d canvas context unavailable'); return; }
  var img = ctx.createImageData(W, H);

  // Density + scratch buffers and the per-step velocity field.
  var dens = new Float32Array(W * H);
  var next = new Float32Array(W * H);
  var VX = new Float32Array(W * H);
  var VY = new Float32Array(W * H);

  // Seeded PRNG (mulberry32) for deterministic initial noise.
  function rng(seed) {
    return function () {
      seed |= 0; seed = (seed + 0x6D2B79F5) | 0;
      var t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
      t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
  }
  var rand = rng(INITIAL.seed >>> 0);
  for (var i = 0; i < dens.length; i++) dens[i] = rand() * 0.12;

  // Precompute palette LUT (1024 entries) via perceptual OKLab interpolation
  // so midtones between distant hues stay clean instead of turning muddy grey.
  var LUT_SIZE = 1024;
  var lut = new Uint8Array(LUT_SIZE * 3);
  (function buildLut() {
    function srgbToLin(c) {
      var v = c / 255;
      return v <= 0.04045 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4);
    }
    function linToSrgb(v) {
      var clamped = v <= 0 ? 0 : (v >= 1 ? 1 : v);
      var s = clamped <= 0.0031308 ? 12.92 * clamped : 1.055 * Math.pow(clamped, 1 / 2.4) - 0.055;
      return Math.round(Math.min(255, Math.max(0, s * 255)));
    }
    function rgbToOklab(rgb) {
      var r = srgbToLin(rgb[0]), g = srgbToLin(rgb[1]), b = srgbToLin(rgb[2]);
      var l = Math.cbrt(0.4122214708 * r + 0.5363325363 * g + 0.0514459929 * b);
      var m = Math.cbrt(0.2119034982 * r + 0.6806995451 * g + 0.1073969566 * b);
      var s = Math.cbrt(0.0883024619 * r + 0.2817188376 * g + 0.6299787005 * b);
      return [
        0.2104542553 * l + 0.7936177850 * m - 0.0040720468 * s,
        1.9779984951 * l - 2.4285922050 * m + 0.4505937099 * s,
        0.0259040371 * l + 0.7827717662 * m - 0.8086757660 * s
      ];
    }
    function oklabToRgb(L, A, B) {
      var l_ = L + 0.3963377774 * A + 0.2158037573 * B;
      var m_ = L - 0.1055613458 * A - 0.0638541728 * B;
      var s_ = L - 0.0894841775 * A - 1.2914855480 * B;
      var l = l_ * l_ * l_, m = m_ * m_ * m_, s = s_ * s_ * s_;
      return [
        linToSrgb(+4.0767416621 * l - 3.3077115913 * m + 0.2309699292 * s),
        linToSrgb(-1.2684380046 * l + 2.6097574011 * m - 0.3413193965 * s),
        linToSrgb(-0.0041960863 * l - 0.7034186147 * m + 1.7076147010 * s)
      ];
    }
    var stops = PALETTE.stops;
    var labStops = [];
    for (var idx = 0; idx < stops.length; idx++) {
      labStops.push([stops[idx][0], rgbToOklab(stops[idx][1])]);
    }
    for (var k = 0; k < LUT_SIZE; k++) {
      var t = k / (LUT_SIZE - 1);
      var a = labStops[0], b = labStops[labStops.length - 1];
      for (var s = 0; s < labStops.length - 1; s++) {
        if (t >= labStops[s][0] && t <= labStops[s + 1][0]) { a = labStops[s]; b = labStops[s + 1]; break; }
      }
      var span = Math.max(1e-6, b[0] - a[0]);
      var f = Math.min(1, Math.max(0, (t - a[0]) / span));
      var rgb = oklabToRgb(
        a[1][0] + (b[1][0] - a[1][0]) * f,
        a[1][1] + (b[1][1] - a[1][1]) * f,
        a[1][2] + (b[1][2] - a[1][2]) * f
      );
      lut[k * 3]     = rgb[0];
      lut[k * 3 + 1] = rgb[1];
      lut[k * 3 + 2] = rgb[2];
    }
  })();

  var TAU = Math.PI * 2;
  var time = 0;
  var gain = 1.5 + 4.5 * LOOK.glow;
  var toneNorm = 1 / (1 - Math.exp(-gain));

  // Precompute time-invariant emitter vortices once and 1D spatial trig tables per cascade layer.
  var VORTEX_X = new Float32Array(W * H);
  var VORTEX_Y = new Float32Array(W * H);
  if (LOOK.swirl > 0) {
    for (var ve = 0; ve < LOOK.emitters.length; ve++) {
      var vex = LOOK.emitters[ve][0] * W, vey = LOOK.emitters[ve][1] * H;
      var vdir = (ve % 2 === 0 ? 1 : -1) * LOOK.swirl * 2.2;
      for (var vy = 0; vy < H; vy++) {
        var vdy = vy - vey;
        var vrow = vy * W;
        for (var vx = 0; vx < W; vx++) {
          var vdx = vx - vex;
          var vr = Math.sqrt(vdx * vdx + vdy * vdy) + 2;
          var vw = vdir * Math.exp(-vr / (0.22 * W)) / vr * 6;
          VORTEX_X[vrow + vx] += -vdy * vw;
          VORTEX_Y[vrow + vx] += vdx * vw;
        }
      }
    }
  }
  var LAYER_TRIG = [];
  for (var tl = 0; tl < CASCADE.length; tl++) {
    var tL = CASCADE[tl];
    var th = tL.phaseX + tl * 0.9;
    var c1 = Math.cos(th), s1 = Math.sin(th), c2 = Math.cos(th + 1.7), s2 = Math.sin(th + 1.7);
    var f = tL.freq * TAU;
    var sin1x = new Float32Array(W), cos1x = new Float32Array(W);
    var sin2x = new Float32Array(W), cos2x = new Float32Array(W);
    for (var tx = 0; tx < W; tx++) {
      var nx0 = tx / W;
      var a1x = f * nx0 * c1, a2x = f * nx0 * c2;
      sin1x[tx] = Math.sin(a1x); cos1x[tx] = Math.cos(a1x);
      sin2x[tx] = Math.sin(a2x); cos2x[tx] = Math.cos(a2x);
    }
    var a1y = new Float32Array(H), a2y = new Float32Array(H);
    for (var ty = 0; ty < H; ty++) {
      var ny0 = ty / H;
      a1y[ty] = f * ny0 * s1;
      a2y[ty] = f * ny0 * s2;
    }
    LAYER_TRIG.push({
      amp: tL.amp, phaseX: tL.phaseX, phaseY: tL.phaseY, speed: tL.speed,
      sin1x: sin1x, cos1x: cos1x, sin2x: sin2x, cos2x: cos2x, a1y: a1y, a2y: a2y,
    });
  }

  // Cascade neural-field velocity for the whole grid at time t using separable trig addition.
  function buildField(t) {
    VX.set(VORTEX_X);
    VY.set(VORTEX_Y);
    for (var l = 0; l < LAYER_TRIG.length; l++) {
      var L = LAYER_TRIG[l];
      var amp = L.amp;
      var ox = L.phaseX + t * L.speed, oy = L.phaseY + t * L.speed * 0.83;
      var sin1x = L.sin1x, cos1x = L.cos1x, sin2x = L.sin2x, cos2x = L.cos2x;
      var a1y = L.a1y, a2y = L.a2y;
      for (var y = 0; y < H; y++) {
        var phi1 = a1y[y] + ox, phi2 = a2y[y] + oy;
        var sPhi1 = Math.sin(phi1) * amp, cPhi1 = Math.cos(phi1) * amp;
        var sPhi2 = Math.sin(phi2) * amp, cPhi2 = Math.cos(phi2) * amp;
        var row = y * W;
        for (var x = 0; x < W; x++) {
          var p = row + x;
          VX[p] += sin1x[x] * cPhi1 + cos1x[x] * sPhi1;
          VY[p] += cos2x[x] * cPhi2 - sin2x[x] * sPhi2;
        }
      }
    }
    // Optional LLM-authored vector-field equation blended cleanly into the cascade.
    if (FIELD_LAW) {
      for (var fy = 0; fy < H; fy++) {
        var fny = fy / H;
        for (var fx = 0; fx < W; fx++) {
          var fnx = fx / W, fp = fy * W + fx;
          var dx0 = fnx - 0.5, dy0 = fny - 0.5;
          var fr = Math.sqrt(dx0 * dx0 + dy0 * dy0);
          var fth = Math.atan2(dy0, dx0);
          var out = FIELD_LAW(fnx, fny, time, fr, fth, dens[fp]);
          if (out && Number.isFinite(out[0]) && Number.isFinite(out[1])) {
            VX[fp] += Math.max(-6, Math.min(6, out[0]));
            VY[fp] += Math.max(-6, Math.min(6, out[1]));
          }
        }
      }
    }
  }

  function inject() {
    var amt = INITIAL.inject;
    for (var e = 0; e < LOOK.emitters.length; e++) {
      var cx = Math.round(LOOK.emitters[e][0] * (W - 1)), cy = Math.round(LOOK.emitters[e][1] * (H - 1));
      for (var dy = -5; dy <= 5; dy++) {
        for (var dx = -5; dx <= 5; dx++) {
          var xi = cx + dx, yi = cy + dy;
          if (xi >= 0 && xi < W && yi >= 0 && yi < H) {
            var fall = Math.exp(-(dx * dx + dy * dy) / 9);
            var ii = yi * W + xi;
            dens[ii] = Math.min(1, dens[ii] + amt * fall * (0.5 + 0.5 * rand()) * (1 + E.input));
          }
        }
      }
    }
  }

  function sampleBilinear(field, px, py) {
    var x0 = px < 0 ? 0 : px > W - 1 ? W - 1 : px;
    var y0 = py < 0 ? 0 : py > H - 1 ? H - 1 : py;
    var xf = x0 | 0, yf = y0 | 0;
    var x1 = xf + 1 < W ? xf + 1 : W - 1;
    var y1 = yf + 1 < H ? yf + 1 : H - 1;
    var fx = x0 - xf, fy = y0 - yf;
    var top = field[yf * W + xf] + (field[yf * W + x1] - field[yf * W + xf]) * fx;
    var bot = field[y1 * W + xf] + (field[y1 * W + x1] - field[y1 * W + xf]) * fx;
    return top + (bot - top) * fy;
  }

  var tmpFwd = new Float32Array(W * H);
  function step() {
    time += 0.05 * LOOK.speed;
    inject();
    buildField(time);
    var damping = INITIAL.damping;
    // MacCormack second-order error-compensated advection with local extrema clamping keeps crisp glaze filaments.
    for (var y = 0; y < H; y++) {
      for (var x = 0; x < W; x++) {
        var p = y * W + x;
        tmpFwd[p] = sampleBilinear(dens, x - VX[p] * 0.68, y - VY[p] * 0.68);
      }
    }
    for (var y2 = 0; y2 < H; y2++) {
      for (var x2 = 0; x2 < W; x2++) {
        var p2 = y2 * W + x2;
        var vx = VX[p2] * 0.68, vy = VY[p2] * 0.68;
        var back = sampleBilinear(tmpFwd, x2 + vx, y2 + vy);
        var corrected = tmpFwd[p2] + 0.48 * (dens[p2] - back);
        var bx = Math.max(0, Math.min(W - 1.001, x2 - vx));
        var by = Math.max(0, Math.min(H - 1.001, y2 - vy));
        var sx = bx | 0, sy = by | 0;
        var sx1 = sx + 1 < W ? sx + 1 : W - 1;
        var sy1 = sy + 1 < H ? sy + 1 : H - 1;
        var d00 = dens[sy * W + sx], d10 = dens[sy * W + sx1], d01 = dens[sy1 * W + sx], d11 = dens[sy1 * W + sx1];
        var dMin = Math.min(d00, d10, d01, d11);
        var dMax = Math.max(d00, d10, d01, d11);
        var adv = (corrected < dMin ? dMin : corrected > dMax ? dMax : corrected) * damping;
        var vort = 0;
        if (x2 > 0 && x2 < W - 1 && y2 > 0 && y2 < H - 1) {
          var curl = (VY[p2 + 1] - VY[p2 - 1]) - (VX[p2 + W] - VX[p2 - W]);
          vort = Math.min(0.055, Math.abs(curl) * 0.008 * LOOK.swirl);
        }
        next[p2] = Math.min(1.6, adv + vort * adv);
      }
    }
    var tmp = dens; dens = next; next = tmp;
  }

  function draw() {
    var data = img.data;
    var layer = E.layer;
    for (var y = 0; y < H; y++) {
      for (var x = 0; x < W; x++) {
        var p = y * W + x;
        var d = dens[p] < 0 ? 0 : dens[p];
        var baseTone = (1 - Math.exp(-d * gain)) * toneNorm;
        if (baseTone > 1) baseTone = 1;
        // Subtle filament ridge boost sharpens glaze contours instead of soft Gaussian blobs.
        var ridgeBoost = 0;
        var rimLight = 0;
        if (x > 0 && x < W - 1 && y > 0 && y < H - 1) {
          var gx = dens[p + 1] - dens[p - 1];
          var gy = dens[p + W] - dens[p - W];
          var gMag = Math.sqrt(gx * gx + gy * gy);
          ridgeBoost = Math.min(0.28, gMag * 0.95);
          var ndotl = (-gx * 0.7 - gy * 0.7 + 0.22) / Math.sqrt(gMag * gMag + 0.025);
          rimLight = Math.max(0, ndotl) * 42 * LOOK.glow * Math.max(baseTone, ridgeBoost);
        }
        var striation = 0.045 * Math.sin(baseTone * 28.0);
        var tone = Math.max(0, Math.min(1, baseTone * 0.88 + ridgeBoost * 0.65 + striation * (baseTone > 0.06 ? 1 : 0)));
        var li = ((tone * (LUT_SIZE - 1)) | 0) * 3;
        var o = p * 4;
        if (layer === 'mask') {
          var g = (tone * 255) | 0;
          data[o] = g; data[o + 1] = g; data[o + 2] = g; data[o + 3] = 255;
        } else {
          data[o] = Math.min(255, (lut[li] + rimLight) | 0);
          data[o + 1] = Math.min(255, (lut[li + 1] + rimLight * 0.94) | 0);
          data[o + 2] = Math.min(255, (lut[li + 2] + rimLight * 0.88) | 0);
          data[o + 3] = layer === 'overlay' ? (tone * 255) | 0 : 255;
        }
      }
    }
    ctx.putImageData(img, 0, 0);
  }

  var converged = false;
  E.run({
    step: function () {
      step();
      if (!converged && E.steps + 1 >= CONVERGENCE_STEPS) {
        converged = true;
        // Convergence signal — the legacy contract; E.ready() raises the same state for capture.
        window.postMessage('nbe:converged', '*');
      }
    },
    draw: draw,
    readyAfter: CONVERGENCE_STEPS,
    warmSteps: 220,
    stepsPerFrame: 6
  });
})();
</script>
</body>
</html>`;
  }
}
