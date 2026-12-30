import { writeFileSync } from 'node:fs';
import path from 'node:path';
import { resolveActiveHauteAtelierTheme } from '../config/HauteAtelierThemes.js';
export interface CardInput { domain: string; title: string; credits: string[]; video?: string; audio?: string; still?: string; note?: string; requireCredits?: boolean; }
const esc = (s: string): string => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&#39;');
export function buildCardHtml(card: CardInput): string {
  const active = resolveActiveHauteAtelierTheme();
  const t = active.tokens;
  const spec = active.spec;
  const media: string[] = [];
  if (card.video) media.push(`<video src="${esc(card.video)}"${card.still ? ` poster="${esc(card.still)}"` : ''} controls loop muted autoplay playsinline></video>`);
  if (card.audio) media.push(`<audio src="${esc(card.audio)}" controls loop></audio>`);
  if (!card.video && card.still) media.push(`<img src="${esc(card.still)}" alt="${esc(card.title)}">`);
  const credits = card.credits.map((c) => `<li>${esc(c)}</li>`).join('');
  return `<!doctype html><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${esc(card.title)}</title>`
    + `<style>:root{color-scheme:${active.polarity}}*{box-sizing:border-box}`
    + `body{margin:0;background:${t.bgVoid};color:${t.text};font:14px/1.5 ${spec.fontMono};display:grid;place-items:center;min-height:100vh;padding:20px}`
    + `main{width:min(100%,960px);padding:20px;background:${t.slab1};border:1px solid ${t.lineStrong};border-bottom:2px solid ${t.collarBottomAccent};border-radius:${spec.radiusPanelPx}px;box-shadow:${t.rabbetShadow}}`
    + `video,img{width:100%;display:block;border-radius:${spec.radiusControlPx}px;background:${t.bgDeep}}audio{width:100%;margin-top:10px}`
    + `ul{padding-left:18px;color:${t.muted}}h1{margin:0 0 12px;font-family:${spec.fontDisplay};font-size:1.25rem;font-weight:600;letter-spacing:-0.015em}small{color:${t.muted};font-family:${spec.fontMono};font-size:.8em}`
    + `@media (forced-colors:active){main{background:Canvas;color:CanvasText;border-color:CanvasText;box-shadow:none}}</style>`
    + `<main><h1>${esc(card.title)} <small>(${esc(card.domain)})</small></h1>${media.join('')}`
    + `${card.note ? `<p>${esc(card.note)}</p>` : ''}${credits ? `<ul class="credits">${credits}</ul>` : ''}</main>`;
}
export function writeWallCard(dir: string, card: CardInput): { htmlPath: string; jsonPath: string } {
  if (card.requireCredits && card.credits.length === 0) throw new Error(`card for ${card.domain} needs a credit line: outside footage must be credited`);
  const htmlPath = path.join(dir, 'preview.html');
  const jsonPath = path.join(dir, 'card.json');
  writeFileSync(htmlPath, buildCardHtml(card));
  writeFileSync(jsonPath, `${JSON.stringify({ domain: card.domain, title: card.title, credits: card.credits, note: card.note, media: { video: card.video, audio: card.audio, still: card.still } }, null, 2)}\n`);
  return { htmlPath, jsonPath };
}
