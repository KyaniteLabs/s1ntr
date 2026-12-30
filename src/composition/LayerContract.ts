import type { DomainType } from './types.js';
import { creativeThesisPromptContext, type CreativeThesis } from '../creative-intelligence/CreativeIntelligence.js';
export interface CompositionPeer { domain: DomainType; prompt: string; }
const MAX_PEER_PROMPT_CHARS = 170;
export function buildCompositionBrief(layers: CompositionPeer[]): string {
  if (layers.length < 2) return '';
  const layerPlan = layers.map((layer, index) => {
    const prompt = layer.prompt.trim().replace(/\s+/g, ' ').slice(0, MAX_PEER_PROMPT_CHARS);
    return `${index + 1}. ${layer.domain}: ${prompt}`;
  });
  return [
    'COMPOSITION WHOLE-WORK CONTEXT: one part of a layered work.',
    ...layerPlan,
    'Coordinate pacing, density, palette, and rhythm with siblings. Keep your domain responsibility; ' + 'do not duplicate another layer.',
    'COUPLING CRAFT: shared 45-second temporal arc with beginning, development, and release; ' + 'interaction changes the whole composition.',
    'SHARED RUNTIME: consume window.sinterCompositionState (time, sequence, pointer.x/y/down) or ' +
      'the sinter:state CustomEvent. Use that shared state to causally drive this layer; do not create ' +
      'an unrelated private clock or interaction model.',
    'RUNTIME FLOOR: stable built-in APIs only; no assets, AudioWorklet, secure-context features, or ' +
      'unchecked options. Tone filter rolloff must be -12, -24, -48, or -96. Never shadow ' +
      'initialized globals, including p5.Color values passed to lerpColor.',
    'VISUAL FLOOR: focal subject visible against the stage background; ' + 'never produce dark-on-dark, light-on-light, or low-contrast output.',
  ].join('\n');
}
export const FOREGROUND_TRANSPARENCY_CONTRACT =
  'COMPOSITION FOREGROUND LAYER: this renders ABOVE other layers, so draw ONLY your subject on a ' +
  'FULLY TRANSPARENT canvas — the layers beneath must show through. Do NOT paint an opaque or ' +
  'full-canvas background: no solid background() fill, no full-size background rectangle, no opaque ' +
  'gradient sky. Any full-canvas fill creates a visible horizontal seam in the composite.';
const DOMAIN_TRANSPARENCY_HINT: Partial<Record<DomainType, string>> = {
  p5: ' For p5: call clear() each frame instead of background(); if you want fading trails use ' +
      'background() WITH a low alpha (e.g. background(0, 0, 0, 20)), never an opaque background().',
  shader: ' For shaders: output alpha 0 (or discard) for non-subject fragments; never write a fully ' + 'opaque full-screen color.',
  hydra: ' For hydra: keep the output transparent where there is no subject (do not fill the frame ' + 'with a solid source).',
  three: ' For three.js: use an alpha-enabled renderer with a transparent clear color ' +
         '(renderer.setClearColor(color, 0)); do not add an opaque full-screen background mesh.',
};
/**
 * Background contract for the BASE layer (audit F18): the base is the only
 * layer licensed to paint an opaque full-stage background, but the composition
 * spec already declared what that background should be — without this line the
 * generator never hears it, and the rendered composite inverts the spec
 * (paper-white spec'd → dark base painted, and vice versa).
 */
export function baseBackgroundContract(stageBackground: string): string {
  return 'COMPOSITION BASE LAYER: this is the bottom layer of a layered composite whose declared ' +
    `background color is ${stageBackground}. Paint your full-stage background at or visibly near ` +
    'that color — do not invert its lightness. Draw your subject so it reads against it.';
}
export function buildLayerPrompt(
  basePrompt: string, opts: { isBase: boolean; domain: DomainType; stageBackground?: string; compositionBrief?: string; creativeThesis?: CreativeThesis; },
): string {
  const intelligence = opts.creativeThesis ? `\n\n${creativeThesisPromptContext(opts.creativeThesis)}` : '';
  const shared = opts.compositionBrief ? `\n\n${opts.compositionBrief}` : '';
  if (opts.isBase) {
    if (!opts.stageBackground) return `${basePrompt}${intelligence}${shared}`;
    return `${basePrompt}\n\n${baseBackgroundContract(opts.stageBackground)}${intelligence}${shared}`;
  }
  const hint = DOMAIN_TRANSPARENCY_HINT[opts.domain] ?? '';
  return `${basePrompt}\n\n${FOREGROUND_TRANSPARENCY_CONTRACT}${hint}${intelligence}${shared}`;
}
export function paintsOpaqueBackground(code: string, domain: DomainType): boolean {
  if (domain !== 'p5') return false;
  const bgCalls = code.match(/\bbackground\s*\(([^)]*)\)/g) ?? [];
  const hasOpaqueBackground = bgCalls.some((call) => {
    const inner = call.slice(call.indexOf('(') + 1, call.lastIndexOf(')'));
    const args = inner.split(',').map((s) => s.trim()).filter((s) => s.length > 0);
    return args.length === 1 || args.length === 3;
  });
  const hasFullWidthBand = /\b(?:rect|line)\s*\(\s*0\s*,[^,)]+,\s*(?:width|windowWidth)\b/.test(code);
  return hasOpaqueBackground || hasFullWidthBand;
}
